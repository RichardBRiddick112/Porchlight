import http from 'node:http';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import tzLookup from '@photostructure/tz-lookup';
import { Cloud } from './cloud.js';
import { Accounts, publicUser } from './accounts.js';
import { createApi } from './core/api.js';
import { showCamera } from './camera.js';
import { UserError } from './core/errors.js';
import { createEsphome } from './core/esphome.js';
import { pagesFor } from './core/pages.js';
import { emptyData, Hub } from './core/hub.js';
import { cleanNetwork, createDiscovery } from './discovery.js';
import { createAddons } from './lib/addons.js';
import { createReleases } from './lib/releases.js';
import { createBuilder } from './lib/esphome-builder.js';
import { homeHost, request } from './lib/net.js';
import { deliver } from './lib/smtp.js';
import { deliver as sendPush, isDevice, isPushService, makeKeys } from './lib/webpush.js';
import { cleanAddress } from './core/mail.js';
import { Homes } from './homes.js';
import { Integrations } from './integrations.js';
import { Invites } from './invites.js';
import { isNear } from './near.js';
import { Resets } from './resets.js';
import { Secure } from './secure.js';
import { pictureFrom } from './snapshot.js';
import { talkAt } from './talk.js';
import { liveCall } from './live-call.js';
import { codes } from './ir-codes.js';
import { searchCities } from './cities.js';
import { Spoken } from './spoken.js';
import { Store } from './store.js';
import { voiceAi } from './lib/voice-ai.js';

const WEB = fileURLToPath(new URL('../web/dist', import.meta.url));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const COOKIE = 'porchlight';
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
};

const log = (...a) => console.log(new Date().toISOString(), ...a);
const debug = process.env.PORCHLIGHT_DEBUG === '1' ? log : () => {};
const cookie = (req) => new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`).exec(req.headers.cookie ?? '')?.[1];
const address = (req) => (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '');

/** The address in the browser that sent this. `sameSite` has checked it. */
const browserAt = (req) => req.headers.origin ?? `${req.socket.encrypted ? 'https' : 'http'}://${req.headers.host}`;

/** Requests that come from another website's page are refused, so a bad link can't switch things in your home. */
function sameSite(req) {
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; } catch { return false; }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => { size += c.length; if (size > 5_000_000) { reject(new UserError('That file is too big.')); req.destroy(); } else chunks.push(c); });
    req.on('error', reject);
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks)) : {}); } catch { reject(new UserError("That couldn't be read.")); } });
  });
}

/** Lets an activity reach anything else in the home that listens for web requests. Never anything outside it. */
async function web({ method, url, body }) {
  const { hostname } = new URL(url);
  await homeHost(hostname);
  try {
    await request(url, { method, timeout: 8000, ...(method === 'GET' ? {} : { body, headers: { 'Content-Type': /^\s*[[{]/.test(body) ? 'application/json' : 'text/plain' } }) });
  } catch (e) { throw new UserError(e.status ? `${hostname} answered with an error (${e.status}).` : `${hostname} didn't answer.`); }
}

/**
 * @param options.integrations the brand files, already loaded with Integrations.open().
 * @param options.esphomeAt { url, user, password } of ESPHome's Device Builder, for whoever starts it by themselves
 * @param options.cloudAt { site, retry } of another Porchlight Cloud, for tests
 * @param options.pushAt replaces parts of lib/webpush.js, for tests
 * @param options.addons installs add-ons, from lib/addons.js
 * @param options.releases knows the newest version, from lib/releases.js
 */
export function createServer({ dataDir, integrations, checkEvery, esphomeAt = null, addons = createAddons(), releases = createReleases(), cloudAt = {}, pushAt = {} }) {
  const store = new Store(dataDir);
  const accounts = new Accounts(store);
  const secure = new Secure(dataDir);
  accounts.applyReset(join(dataDir, 'password-reset.json'));
  const photo = join(dataDir, 'background.jpg');
  let discovery;
  const spoken = new Spoken({ store, port: () => server.address()?.port ?? 8300 });
  const hub = new Hub({ store, handOut: (...file) => spoken.handOut(...file), drivers: integrations.drivers, log: debug, web, mail: { deliver, picture: (id) => pictureFrom(hub, id) }, push: { deliver: sendPush, makeKeys, isPushService, isDevice, ...pushAt }, relocate: (c) => discovery.relocate(c) });
  discovery = createDiscovery(hub);
  const invites = new Invites({ store, accounts, hub });
  const resets = new Resets({ store, accounts, hub });
  /**
   * The address to give to others: in an email, or to another home. The secure address only works without a warning in the phone app and
   * where someone trusted its certificate, so whoever uses it hands out the plain one of the same computer.
   */
  const originOf = (req) => {
    const at = browserAt(req);
    if (!req.socket.encrypted) return at;
    const { hostname } = new URL(at);
    const plain = [store.data.home.address, ...store.data.addresses].find((a) => a?.startsWith('http:') && new URL(a).hostname === hostname);
    return plain ?? `http://${hostname}:${server.address()?.port ?? 8300}`;
  };
  /** Who is signed in on the screen that sent this. A local account counts as signed out anywhere else than at home. */
  const who = (req) => { const user = accounts.bySession(cookie(req)); return user?.local && !isNear(req) ? null : user; };
  const homes = new Homes({ store, accounts, invites, hub });

  const cloud = new Cloud({ store, homes, secure, hub, log: debug, serve: (stream) => secure.take(stream), plain: () => server.address()?.port ?? 8300, ...cloudAt });

  const builder = createBuilder({ saved: () => store.data.esphome, given: async () => esphomeAt ?? { url: await addons.url('esphome') } });
  const esphome = createEsphome(hub, { builder, find: () => discovery.only('esphome') });
  const api = createApi(hub, {
    codes, esphome, addons, releases, voice: voiceAi,
    cleanNetwork, searchCities, homeHost, timeZone: (lat, lon) => tzLookup(lat, lon),
    discover: (args, req) => discovery.discover(args, [address(req), (req.headers.host ?? '').replace(/:\d+$/, '')]),
  });

  const applyIntegrations = () => hub.setDrivers(integrations.drivers);
  const ownerOnly = (user) => { if (user.role !== 'owner') throw new UserError('Only the owner of this home can change that.', 'forbidden'); };
  const socketsOf = (test) => [...sockets.clients, ...cameras.clients].filter((c) => test(c.userId));

  // Actions about people and backups, which only make sense on the server.
  const local = {
    'user.list': (_, user) => { ownerOnly(user); return accounts.users.map((u) => ({ ...publicUser(u), from: homes.from(u) })); },
    'user.add': async (args, user) => { ownerOnly(user); return publicUser(await accounts.create(args)); },
    'invite.list': (_, user) => { ownerOnly(user); return invites.list(); },
    'invite.send': (args, user, req) => { ownerOnly(user); return args.id ? invites.again(args.id, user.name, originOf(req)) : invites.send(args, user.name, originOf(req)); },
    'invite.remove': ({ id }, user) => { ownerOnly(user); invites.remove(id); },
    'home.add': (args, user, req) => homes.begin(args, user, originOf(req)),
    'home.added': (args, user) => homes.finish(args, user),
    'home.open': (args, user, req) => homes.open(args, user, originOf(req)),
    'home.move': (args, user) => homes.move(args, user),
    'home.forget': (args, user) => { homes.forget(args, user); cloud.check(); },
    'cloud.code': (args, user) => cloud.code(args, user),
    'cloud.attach': (args, user) => cloud.attach(args, user),
    'user.remove': ({ id }, user) => {
      ownerOnly(user);
      if (id === user.id) throw new UserError("You can't remove yourself.");
      accounts.remove(id);
      cloud.check();
      hub.notifications.forgetPerson(id);
      hub.services.forgetPerson(id).catch((e) => log('Removing calendars failed:', e));
      for (const c of socketsOf((u) => u === id)) c.close();
    },
    /** Stops an account from Porchlight Cloud, or from another home. */
    'user.unlink': (args, user) => {
      ownerOnly(user);
      homes.unlink(args);
      hub.notifications.signedOut(args.id);
      cloud.check();
      for (const c of socketsOf((u) => u === args.id)) c.close();
    },
    'user.password': async ({ id, current, password }, user) => {
      const target = accounts.users.find((u) => u.id === (id ?? user.id));
      if (!target) throw new UserError('That person no longer has an account.', 'missing');
      if (target.id !== user.id || user.local) ownerOnly(user);
      else if (user.password && !(await accounts.check(user, current))) throw new UserError('Your current password isn’t right.');
      target.password = await accounts.hash(password);
      resets.forget(target.id);
      accounts.signOutEverywhere(target.id);
      hub.notifications.signedOut(target.id);
      for (const c of socketsOf((u) => u === target.id)) c.close();
      return { signInAgain: target.id === user.id };
    },
    /** Where automations can email someone. Empty for nowhere. */
    'user.email': ({ id, email }, user) => {
      const target = accounts.users.find((u) => u.id === (id ?? user.id));
      if (!target) throw new UserError('That person no longer has an account.', 'missing');
      if (target.id !== user.id) ownerOnly(user);
      if (target.local) throw new UserError('A local account has no email address. Invite this person by email instead.');
      resets.forget(target.id);
      if (String(email ?? '').trim()) target.email = cleanAddress(email); else delete target.email;
      hub.changed();
    },
    'integration.list': async (_, user) => {
      ownerOnly(user);
      if (await integrations.scan()) await applyIntegrations();
      return integrations.list(store.data.connections);
    },
    'photo.save': async ({ image }, user) => {
      ownerOnly(user);
      // Always a JPEG that the settings screen has already shrunk, so check it really is one.
      const bytes = Buffer.from(String(image ?? '').replace(/^data:image\/jpeg;base64,/, ''), 'base64');
      if (bytes.length < 100 || bytes.length > 3_000_000 || bytes.readUIntBE(0, 3) !== 0xffd8ff) throw new UserError("That picture couldn't be used. Please try another one.");
      await writeFile(`${photo}.tmp`, bytes);
      await rename(`${photo}.tmp`, photo);
      store.data.home.photo = Date.now();
      hub.changed();
    },
    'photo.remove': async (_, user) => {
      ownerOnly(user);
      await rm(photo, { force: true });
      store.data.home.photo = 0;
      hub.changed();
    },
    'backup.save': (_, user) => {
      ownerOnly(user);
      const { sessions, ...rest } = store.data;
      // What people said to the voice stays here, and goes after 30 days. A backup would keep it.
      return { app: 'porchlight', savedAt: new Date().toISOString(), data: { ...rest, voiceGuide: { ...rest.voiceGuide, missed: [] }, invites: [], cloud: null } };
    },
    /** Browsers only let a page use the microphone on a secure address. Says where that is for whoever asks. */
    'secure.prepare': (args, user, req) => secure.prepare(req.headers.host ?? ''),
    'backup.restore': async ({ backup }, user) => {
      ownerOnly(user);
      const d = backup?.data;
      const lists = ['users', 'rooms', 'connections', 'scenes', 'automations', 'activity'];
      if (backup?.app !== 'porchlight' || d?.version !== 1 || !lists.every((k) => Array.isArray(d[k])) || typeof d.devices !== 'object' || !d.users.some((u) => u.role === 'owner' && u.password)) {
        throw new UserError("That file isn't a Porchlight backup.");
      }
      await hub.stop();
      const base = emptyData();
      const own = store.data.cloud; // belongs to this computer, not to the backup
      store.data = { ...base, ...Object.fromEntries(Object.keys(base).filter((k) => k in d).map((k) => [k, d[k]])), home: { ...base.home, ...d.home, photo: 0 }, homeId: d.homeId || homes.id, sessions: [], cloud: own };
      hub.states.clear();
      hub.online.clear();
      store.flush();
      hub.start();
      cloud.check();
      for (const c of [...sockets.clients, ...cameras.clients]) c.close();
      return { signInAgain: true };
    },
  };

  // What someone can do before they're signed in. Those with `signs` sign them in.
  const outside = {
    'invite.look': ({ token }) => invites.look(token),
    'home.knows': (args) => homes.knows(args),
    'password.forgot': (args, req) => resets.ask(args, originOf(req)),
    'password.look': ({ token }) => resets.look(token),
  };
  const signs = {
    claim: async (args) => ({ user: await accounts.create({ ...args, role: 'owner' }, { first: true }) }),
    'sign-in': async (args, req) => {
      const user = await accounts.signIn(args, address(req));
      if (user.local && !isNear(req)) throw new UserError('This account only works at home. Connect to the home’s Wi-Fi, and open Porchlight at its address there, such as http://192.168.1.20:8300.', 'sign-in');
      return { user };
    },
    'password.reset': async (args) => {
      const user = await resets.finish(args);
      hub.notifications.signedOut(user.id);
      for (const c of socketsOf((u) => u === user.id)) c.close();
      return { user };
    },
    'invite.accept': async (args) => ({ user: await invites.accept(args) }),
    'home.link': async (args, req) => { const r = await homes.link(args, address(req)); cloud.check(); return r; },
    'home.arrive': (args) => homes.arrive(args),
  };

  const setCookie = (res, token) => res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${token ? 90 * 86400 : 0}`);

  async function handleApi(req, res, name) {
    if (req.method !== 'POST' || !sameSite(req) || !/^application\/json/.test(req.headers['content-type'] ?? '')) throw new UserError('Request refused.', 'forbidden');
    const args = await readBody(req);
    if (name === 'hello') {
      const user = who(req);
      return { needsOwner: !store.data.users.length, user: user && publicUser(user), homeName: store.data.users.length ? store.data.home.name : '', homeId: homes.id, resets: resets.works, address: originOf(req), secure: secure.port };
    }
    if (Object.hasOwn(outside, name)) return outside[name](args, req);
    if (Object.hasOwn(signs, name)) {
      const { user, ...rest } = await signs[name](args, req);
      if (cookie(req)) accounts.endSession(cookie(req)); // whoever was signed in here before
      setCookie(res, accounts.startSession(user));
      return { ...publicUser(user), ...rest };
    }
    if (name === 'sign-out') { accounts.endSession(cookie(req)); setCookie(res, ''); return null; }
    const user = who(req);
    if (!user) throw new UserError('Please sign in again.', 'sign-in');
    if (user.role === 'owner') resets.remember(originOf(req));
    if (name === 'snapshot') return { ...hub.snapshot(), ...hub.services.view(user), notifications: hub.notifications.view(user), user: publicUser(user), pages: pagesFor(store.data, user), homes: homes.list(user), cloud: cloud.view(user), setupDone: store.data.setupDone, version: releases.version, problem: store.problem ?? '' };
    if (Object.hasOwn(local, name)) return local[name](args, user, req);
    return api.call(name, args, user, req);
  }

  async function handleFile(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
    let file = normalize(join(WEB, path));
    if (!file.startsWith(WEB + sep)) file = join(WEB, 'index.html');
    if (!(await stat(file).catch(() => null))?.isFile()) {
      if (extname(file)) { res.writeHead(404).end('Not found'); return; }
      file = join(WEB, 'index.html');
    }
    const body = await readFile(file);
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  }

  const onRequest = async (req, res) => {
    for (const [k, v] of Object.entries(HEADERS)) res.setHeader(k, v);
    let path;
    try { path = decodeURIComponent(new URL(req.url, 'http://home').pathname); } catch { res.writeHead(400).end(); return; }
    if (path === '/health') { res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok'); return; }
    // For phones that should trust the secure address. There's nothing private in it.
    if (path === '/porchlight.crt') { res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="porchlight.crt"' }).end(secure.saved.authority.cert); return; }
    if (path.startsWith('/spoken/')) { if (isNear(req)) spoken.answer(req, res, path); else res.writeHead(404).end(); return; }
    const isApi = path.startsWith('/api/');
    try {
      if (path === '/photo.jpg') {
        const picture = who(req) && await readFile(photo).catch(() => null);
        if (!picture) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000' }).end(picture);
        return;
      }
      if (path.startsWith('/esphome/')) {
        const user = who(req);
        if (!user) throw new UserError('Please sign in again.', 'sign-in');
        ownerOnly(user);
        const { name, bytes } = await esphome.firmware(path.slice(9));
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' }).end(bytes);
        return;
      }
      if (!isApi) return await handleFile(req, res, path);
      const result = await handleApi(req, res, path.slice(5));
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(result ?? null));
    } catch (e) {
      const known = e instanceof UserError;
      if (!known) log('Request failed:', path, e);
      if (res.headersSent) { res.end(); return; }
      res.writeHead(!known ? 500 : e.code === 'sign-in' ? 401 : e.code === 'forbidden' ? 403 : 400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: known ? e.message : 'Something went wrong. Please try again.', code: known ? e.code : 'failed' }));
    }
  };
  const server = http.createServer(onRequest);

  // One live connection per open screen, so a light switched on the wall shows up everywhere at once.
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const cameras = new WebSocketServer({ noServer: true, maxPayload: 80_000 }); // each screen that shows a camera or talks at the door has one more. A call starts with a long message
  const onUpgrade = (req, socket, head) => {
    const user = who(req);
    const url = URL.parse(req.url, 'http://home');
    if (!user || !sameSite(req) || !['/live', '/camera', '/talk', '/call'].includes(url?.pathname)) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
    if (url.pathname !== '/live') {
      cameras.handleUpgrade(req, socket, head, (ws) => { ws.userId = user.id; ({ '/talk': talkAt, '/call': liveCall }[url.pathname] ?? showCamera)(ws, hub, url.searchParams); });
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      ws.userId = user.id;
      ws.alive = true;
      ws.on('pong', () => { ws.alive = true; });
      ws.on('error', () => {});
    });
  };
  server.on('upgrade', onUpgrade);
  const beat = setInterval(() => {
    for (const ws of [...sockets.clients, ...cameras.clients]) { if (!ws.alive) ws.terminate(); else { ws.alive = false; ws.ping(); } }
  }, 30_000);
  beat.unref();
  let pending = null;
  const broadcast = (message) => { const text = JSON.stringify(message); for (const ws of sockets.clients) if (ws.readyState === 1) ws.send(text); };
  hub.on((event) => {
    if (event.type !== 'data') return broadcast(event);
    // A burst of changes only needs one refresh.
    pending ??= setTimeout(() => { pending = null; broadcast({ type: 'data' }); }, 60);
  });

  hub.start();
  cloud.connect();
  const stopWatching = integrations.watch(applyIntegrations, checkEvery);
  return {
    server, hub, store, accounts, secure,
    listenSecurely: (port) => secure.listen(port, onRequest, onUpgrade),
    async close() {
      stopWatching();
      cloud.close();
      builder.close();
      secure.close();
      clearInterval(beat);
      clearTimeout(pending);
      for (const ws of [...sockets.clients, ...cameras.clients]) ws.terminate();
      await new Promise((r) => { server.close(r); server.closeAllConnections(); });
      await hub.stop();
      store.flush();
    },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const integrations = await Integrations.open(process.env.INTEGRATIONS_DIR);
  for (const f of integrations.list()) if (f.problem) log(`Integration ${f.file}: ${f.problem}`);
  const esphomeAt = process.env.ESPHOME_URL ? { url: process.env.ESPHOME_URL, user: process.env.ESPHOME_USERNAME ?? '', password: process.env.ESPHOME_PASSWORD ?? '' } : null;
  const app = createServer({ dataDir: process.env.DATA_DIR ?? './data', integrations, esphomeAt });
  const port = Number(process.env.PORT) || 8300;
  app.server.listen(port, () => log(`Porchlight is running. Open http://localhost:${port}`));
  // Everything but the microphone works without it.
  const securePort = Number(process.env.SECURE_PORT) || 8343;
  app.listenSecurely(securePort).catch((e) => log(`No secure address on port ${securePort}, so the microphone can't be used: ${e.message}`));
  app.server.on('error', (e) => { log(`Couldn't start: ${e.message}`); process.exit(1); });
  // A mistake in one brand's file shouldn't switch off the whole home.
  process.on('uncaughtException', (e) => log('Unexpected error:', e));
  process.on('unhandledRejection', (e) => log('Unhandled:', e));
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { setTimeout(() => process.exit(0), 5000).unref(); app.close().then(() => process.exit(0)); });
}
