// Porchlight Cloud: attaching a home, coming in from elsewhere, and what happens when either side goes away.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import https from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Duplex } from 'node:stream';
import tls from 'node:tls';
import { after, test } from 'node:test';
import WebSocket from 'ws';
import { CODE, fakeCloud } from './fake-cloud.js';

const { createServer } = await import('../server/index.js');
const { Integrations } = await import('../server/integrations.js');
const open = [];
after(async () => { for (const c of open.reverse()) await c(); });
const until = async (check, what) => { for (let i = 0; i < 300; i += 1) { if (await check()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error(`Never happened: ${what}`); };

async function start(site) {
  const dataDir = mkdtempSync(join(tmpdir(), 'cloud-'));
  const it = createServer({ dataDir, integrations: await Integrations.open(), cloudAt: { site, retry: 20 } });
  await new Promise((r) => { it.server.listen(0, '127.0.0.1', r); });
  await it.listenSecurely(0);
  open.push(async () => { await it.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const url = `http://127.0.0.1:${it.server.address().port}`;
  const browser = () => {
    let cookie = '';
    return async (action, args = {}) => {
      const r = await fetch(`${url}/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, origin: url }, body: JSON.stringify(args) });
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const body = await r.json();
      if (!r.ok) throw Object.assign(new Error(body.error), { code: body.code });
      return body;
    };
  };
  const owner = browser();
  await owner('claim', { name: 'Nick', password: 'long enough' });
  await owner('home.update', { name: 'Maple Street' });
  return { ...it, url, browser, owner, data: it.store.data };
}

/** The phone's side: TLS to the home, through the cloud. `got` is how it says what it has taken. */
async function phone(cloud, { ca, reads = true } = {}) {
  const ws = await cloud.phone();
  let taken = 0;
  const seen = [];
  const pipe = new Duplex({
    read() {},
    write(chunk, _, done) { ws.send(chunk); done(); },
    destroy(e, done) { ws.close(); done(e); },
  });
  ws.on('message', (data, binary) => { if (!binary) return; seen.push(data); taken += data.length; if (reads) { pipe.push(data); ws.send(JSON.stringify({ got: taken })); } });
  ws.on('close', () => pipe.destroy());
  pipe.on('error', () => {});
  return { ws, pipe, seen, taken: () => taken, secure: () => new Promise((resolve, reject) => { const s = tls.connect({ socket: pipe, ca, checkServerIdentity: () => undefined }, () => resolve(s)); s.on('error', reject); }) };
}
const HOST = '192.168.1.20:8343';
/** One request over a connection of its own, like the app. */
async function away(cloud, ca, path, { cookie = '', body, raw } = {}) {
  const socket = await (await phone(cloud, { ca })).secure();
  return new Promise((resolve, reject) => {
    const req = https.request({ createConnection: () => socket, method: body ? 'POST' : 'GET', path, headers: { Host: HOST, cookie, ...(body && { 'Content-Type': 'application/json' }) } }, (res) => {
      const parts = [];
      res.on('data', (d) => parts.push(d));
      res.on('end', () => { socket.destroy(); const all = Buffer.concat(parts); resolve({ status: res.statusCode, cookie: res.headers['set-cookie']?.[0].split(';')[0], body: raw ? all : JSON.parse(all) }); });
    });
    req.on('error', reject);
    req.end(body && JSON.stringify(body));
  });
}

test('someone signs in once, and the phone opens the home from anywhere', async () => {
  const cloud = await fakeCloud();
  open.push(cloud.close);
  const h = await start(cloud.url);
  assert.deepEqual([(await h.owner('snapshot')).cloud.attached, cloud.asked], [false, []], 'nothing goes there before someone signs in');
  await h.owner('cloud.code', { email: 'nick@example.com' });
  await assert.rejects(h.owner('cloud.attach', { email: 'nick@example.com', code: '000000' }), /isn’t right/);
  assert.equal(h.data.cloud, null);
  await h.owner('cloud.attach', { email: 'nick@example.com', code: CODE });
  await until(() => cloud.online && cloud.about, 'the home connects by itself');
  const [home] = cloud.homes;
  assert.deepEqual([home.name, home.person, home.port], ['Maple Street', 'Nick', h.secure.port]);
  assert.ok(!home.local.some((l) => /^(localhost|127\.)/.test(l)));
  const snapshot = await h.owner('snapshot');
  assert.deepEqual([snapshot.cloud.email, snapshot.cloud.connected], ['nick@example.com', true]);
  const backup = await h.owner('backup.save');
  assert.equal(backup.data.cloud, null);
  assert.ok(![h.data.cloud.key, home.secret].some((s) => JSON.stringify(snapshot).includes(s)), 'keys never go to the screens');

  // In from elsewhere, with the ticket the cloud signs.
  const ca = home.certificate;
  assert.equal((await away(cloud, ca, '/api/snapshot', { body: {} })).status, 401);
  const came = await away(cloud, ca, '/api/home.arrive', { body: { ticket: cloud.ticket(home) } });
  assert.deepEqual([came.status, came.body.name], [200, 'Nick']);
  const there = await away(cloud, ca, '/api/snapshot', { body: {}, cookie: came.cookie });
  assert.equal(there.body.home.name, 'Maple Street');

  // The live connection works too, and what passes can't be read on the way.
  const p = await phone(cloud, { ca });
  const live = new WebSocket(`wss://${HOST}/live`, { createConnection: () => p.pipe && tls.connect({ socket: p.pipe, ca, checkServerIdentity: () => undefined }), headers: { cookie: came.cookie } });
  await new Promise((r, no) => { live.on('open', r); live.on('error', no); });
  const said = new Promise((r) => { live.on('message', (m) => r(JSON.parse(m))); });
  await h.owner('home.update', { name: 'Maple Street 2' });
  assert.equal((await said).type, 'data');
  assert.ok(!Buffer.concat(p.seen).includes('"data"'));
  live.terminate();

  // Local accounts only work at home, also when the address looks like one at home.
  await h.owner('user.add', { name: 'Kitchen iPad', password: 'long enough', local: true });
  assert.equal((await away(cloud, ca, '/api/sign-in', { body: { name: 'Kitchen iPad', password: 'long enough' } })).status, 401);
  const tablet = h.browser();
  await tablet('sign-in', { name: 'Kitchen iPad', password: 'long enough' });
  await assert.rejects(tablet('cloud.code', { email: 'a@example.com' }), /only works in this home/);
});

test('a slow phone makes the home wait, and nothing gets lost', async () => {
  const cloud = await fakeCloud();
  open.push(cloud.close);
  const h = await start(cloud.url);
  await h.owner('cloud.attach', { email: 'nick@example.com', code: CODE });
  await until(() => cloud.online, 'connected');
  const ca = cloud.homes[0].certificate;
  const { cookie } = await away(cloud, ca, '/api/home.arrive', { body: { ticket: cloud.ticket(cloud.homes[0]) } });
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1_500_000, 'porchlight')]);
  await h.owner('photo.save', { image: jpeg.toString('base64') });
  assert.ok((await away(cloud, ca, '/photo.jpg', { cookie, raw: true })).body.equals(jpeg));
  // This phone never says it has anything.
  const ws = await cloud.phone();
  const pipe = new Duplex({ read() {}, write(c, _, done) { ws.send(c); done(); } });
  let sent = 0;
  ws.on('message', (d, binary) => { if (binary) { sent += d.length; pipe.push(d); } });
  const s = tls.connect({ socket: pipe, ca, checkServerIdentity: () => undefined }, () => s.write(`GET /photo.jpg HTTP/1.1\r\nHost: ${HOST}\r\nCookie: ${cookie}\r\n\r\n`));
  s.resume();
  await until(() => sent >= 256 * 1024, 'it sends as much as it may');
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(sent, 256 * 1024);
  ws.close();
});

test('it connects again by itself, and goes away when nobody uses it', async () => {
  const cloud = await fakeCloud();
  open.push(cloud.close);
  const h = await start(cloud.url);
  await h.owner('cloud.attach', { email: 'nick@example.com', code: CODE });
  await until(() => cloud.online, 'connected');
  const first = cloud.online;
  first.terminate();
  await until(() => cloud.online && cloud.online !== first, 'connected again');

  // Sam signs in too, and the owner takes that away while the cloud can't be reached.
  await h.owner('user.add', { name: 'Sam', password: 'long enough' });
  const sam = h.browser();
  await sam('sign-in', { name: 'Sam', password: 'long enough' });
  await sam('cloud.attach', { email: 'sam@example.com', code: CODE });
  assert.equal(cloud.homes.length, 2);
  assert.equal(cloud.houses.size, 1);
  const person = (await h.owner('user.list')).find((u) => u.name === 'Sam');
  assert.equal(person.from[0].email, 'sam@example.com');
  cloud.down = true;
  await h.owner('user.unlink', { id: person.id, from: person.from[0].id });
  assert.equal((await away(cloud, cloud.homes[0].certificate, '/api/home.arrive', { body: { ticket: cloud.ticket(cloud.homes[1]) } })).status, 401, 'kept out right away');
  cloud.down = false;
  cloud.online.terminate();
  await until(() => cloud.homes.length === 1, 'the cloud hears it later');

  // The last one leaves.
  const { id } = (await h.owner('snapshot')).homes[0];
  await h.owner('home.forget', { id });
  await until(() => !h.store.data.cloud && !cloud.online, 'no connection any more');
  assert.equal(cloud.homes.length, 0);

  // Taken off the account on the website instead.
  await h.owner('cloud.attach', { email: 'nick@example.com', code: CODE });
  await until(() => cloud.online, 'connected');
  cloud.houses.clear();
  cloud.online.terminate();
  await until(() => !h.store.data.cloud, 'the home notices');
  assert.equal((await h.owner('snapshot')).cloud.attached, false);
});
