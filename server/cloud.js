// Porchlight Cloud: opens this home from the phone app, also from elsewhere, without changing anything on the router.
//
// Nothing goes there until someone in the home signs in with their email address (Settings, Homes). Then this home makes a key for itself
// and keeps one connection open to the cloud. When a phone wants in, the cloud asks for a second connection over that one, and passes on
// what goes through. That's the home's own secure address (secure.js) all the way: the phone checks the certificate of this home, so the
// cloud can't read it. The phone then comes in with a ticket, like from any other home that has the account, see homes.js.
//
// data.cloud: { id, key, links }. `links` are the accounts the cloud knows about. A link that isn't in someone's `linked` any more
// is taken off the account there, as soon as the cloud can be reached.
import { randomBytes } from 'node:crypto';
import { Duplex } from 'node:stream';
import WebSocket from 'ws';
import { UserError } from './core/errors.js';
import { atHome } from './lib/certificate.js';

/** Someone with their own copy of the website can use that instead. */
const SITE = (process.env.PORCHLIGHT_CLOUD || 'https://users.porchlightha.com').replace(/\/+$/, '');
const BEAT = 30_000;
const PIECE = 64 * 1024;
const WINDOW = 256 * 1024; // how much may be on its way before the other side says it has it
const SLOWEST = 5 * 60_000;
const random = () => randomBytes(24).toString('base64url');
const OFFLINE = 'Porchlight Cloud can’t be reached. Check that your home has internet, then try again.';

/** One connection of a phone, as an ordinary stream. */
class Tunnel extends Duplex {
  constructor(ws) {
    super();
    Object.assign(this, { ws, sent: 0, confirmed: 0, taken: 0, told: 0, waiting: null });
    ws.on('message', (data, binary) => {
      if (binary) { this.taken += data.length; if (this.push(data)) this.tell(); return; }
      try { const { got } = JSON.parse(data); if (got > this.confirmed) this.confirmed = Math.min(got, this.sent); } catch { return; }
      this.go();
    });
    ws.on('close', () => { this.push(null); this.destroy(); });
    ws.on('error', () => this.destroy());
  }

  tell() { if (this.taken - this.told >= PIECE && this.ws.readyState === 1) { this.told = this.taken; this.ws.send(JSON.stringify({ got: this.taken })); } }
  _read() { this.tell(); }
  go() {
    const w = this.waiting;
    if (!w) return;
    while (w.data.length && this.sent - this.confirmed < WINDOW) {
      if (this.ws.readyState !== 1) { this.waiting = null; w.done(new Error('closed')); return; }
      const piece = w.data.subarray(0, Math.min(PIECE, WINDOW - (this.sent - this.confirmed)));
      w.data = w.data.subarray(piece.length);
      this.sent += piece.length;
      this.ws.send(piece);
    }
    if (!w.data.length) { this.waiting = null; w.done(); }
  }

  _write(data, _, done) { this.waiting = { data, done }; this.go(); }
  _final(done) { this.ws.close(); done(); }
  _destroy(error, done) { this.waiting = null; this.ws.close(); done(error); }
}

export class Cloud {
  /** @param options.serve takes a stream and answers it as the secure address @param options.plain the port of the ordinary address */
  constructor({ store, homes, secure, hub, serve, plain, log = () => {}, site = SITE, retry = 2000 }) {
    Object.assign(this, { store, homes, secure, hub, serve, plain, log, site, retry, wait: retry, connected: false, closed: false, tunnels: new Set() });
  }

  get own() { return this.store.data.cloud; }
  links() { return this.store.data.users.flatMap((u) => (u.linked ?? []).filter((l) => l.cloud).map((l) => l.link)); }

  /** For the screens of this person. */
  view(user) {
    const l = user.linked?.find((x) => x.cloud);
    return { site: new URL(this.site).host, email: l?.email ?? '', attached: Boolean(l), connected: Boolean(l) && this.connected };
  }

  async ask(name, args, headers = {}) {
    let res;
    try { res = await fetch(`${this.site}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(args), signal: AbortSignal.timeout(20_000) }); } catch { throw new UserError(OFFLINE, 'offline'); }
    const body = await res.json().catch(() => null);
    if (!res.ok) throw Object.assign(new UserError(body?.error ?? 'Porchlight Cloud has a problem right now. Try again in a few minutes.'), { status: res.status });
    return body;
  }
  get pass() { return { Authorization: `House ${this.own.id}.${this.own.key}` }; }

  /** How a phone on this Wi-Fi gets here, without the cloud. */
  about() {
    const { data } = this.store;
    const hosts = [data.home.address, ...data.addresses].flatMap((a) => { try { return [new URL(a).hostname.replace(/^\[|\]$/g, '')]; } catch { return []; } });
    const local = [...new Set([...hosts, ...this.secure.names()])].filter((h) => atHome(h) && !/^(localhost|127\..*|::1)$/.test(h)).slice(0, 20);
    const plain = [data.home.address, ...data.addresses].find((a) => /^https?:/.test(a ?? ''));
    return { url: plain ?? `http://${local[0]?.includes(':') ? `[${local[0]}]` : local[0] ?? '127.0.0.1'}:${this.plain()}`, local, port: this.secure.port ?? 0, certificate: this.secure.saved.authority.cert };
  }

  // ---- someone signs in, in Settings ----------------------------------------

  async code({ email }, user) {
    if (user.local) throw new UserError('A local account only works in this home. Sign in here with your own account first.');
    await this.ask('code.send', { email: String(email ?? '') });
  }

  async attach({ email, code }, user) {
    if (user.local) throw new UserError('A local account only works in this home. Sign in here with your own account first.');
    const own = this.own ?? { id: random(), key: random(), links: [] };
    const link = random();
    const secret = random();
    const at = await this.ask('house.attach', { email: String(email ?? ''), code: String(code ?? ''), person: user.name, name: this.store.data.home.name, id: this.homes.id, house: own.id, key: own.key, link, secret, ...this.about() });
    this.store.data.cloud = { ...own, links: [...own.links, link] };
    user.linked = [...(user.linked ?? []).filter((l) => l.id !== at.id && !l.cloud), { link, secret, id: at.id, name: at.name, url: this.site, homes: [], email: at.email, cloud: true }];
    this.hub.note(`${user.name} can now open this home from anywhere, with Porchlight Cloud`, { icon: 'check' });
    this.hub.changed();
    this.check();
    this.connect();
  }

  // ---- staying connected ------------------------------------------------------

  /** After anything that may have taken away someone's account. */
  async check() {
    if (!this.own || this.checking) return;
    this.checking = true;
    try {
      const now = this.links();
      for (const link of this.own.links.filter((l) => !now.includes(l))) {
        try { await this.ask('house.detach', { link }, this.pass); } catch (e) { if (e.status !== 401) return; } // again after connecting
        if (!this.own) return;
        this.own.links = this.own.links.filter((l) => l !== link);
        this.store.save();
      }
      if (!this.own.links.length && !this.links().length) this.end();
    } finally { this.checking = false; }
  }

  end() {
    this.store.data.cloud = null;
    this.store.save();
    this.stop();
    this.hub.changed();
  }

  /** The cloud doesn't know this home any more, because the people took it off their accounts there. */
  forgotten() {
    for (const u of this.store.data.users) if (u.linked) u.linked = u.linked.filter((l) => !l.cloud);
    this.hub.note('This home is no longer connected to Porchlight Cloud. Sign in again in Settings, Homes to use it from elsewhere', { icon: 'alert' });
    this.end();
  }

  connect() {
    if (!this.own || this.ws || this.closed) return;
    clearTimeout(this.timer);
    const ws = new WebSocket(`${this.site.replace(/^http/, 'ws')}/api/house.connect`, { headers: this.pass, handshakeTimeout: 15_000, maxPayload: 4096 });
    this.ws = ws;
    let beat;
    let heard = true;
    let lost = false;
    const change = (connected) => { if (this.connected !== connected) { this.connected = connected; this.hub.changed(); } };
    ws.on('open', () => {
      change(true);
      beat = setInterval(() => { if (!heard) { ws.terminate(); return; } heard = false; ws.send('ping'); }, BEAT);
      beat.unref();
      ws.send('ping');
      this.told = '';
      this.tell();
      this.check();
    });
    ws.on('unexpected-response', (_, res) => { lost = res.statusCode === 401; res.resume(); ws.terminate(); });
    ws.on('message', (data) => {
      heard = true;
      if (String(data) === 'pong') { this.wait = this.retry; this.tell(); return; }
      try { const { open } = JSON.parse(data); if (open) this.open(open); } catch { /* something newer than this version */ }
    });
    ws.on('error', () => {});
    ws.on('close', (code) => {
      clearInterval(beat);
      if (this.ws !== ws) return;
      this.ws = null;
      change(false);
      if (this.closed || !this.own) return;
      if (lost) { this.forgotten(); return; }
      // 4409: another copy of this home connected, such as one started from a backup. They shouldn't keep pushing each other out.
      const wait = code === 4409 ? SLOWEST : this.wait * (0.7 + Math.random() * 0.6);
      this.wait = Math.min(this.wait * 2, SLOWEST);
      this.timer = setTimeout(() => this.connect(), wait);
      this.timer.unref();
    });
  }

  /** Tells the cloud where this home is on its Wi-Fi, when that changed. */
  tell() {
    const about = this.about();
    const text = JSON.stringify(about);
    if (text === this.told) return;
    this.told = text;
    this.ask('house.about', about, this.pass).catch((e) => { this.told = ''; this.log('Porchlight Cloud:', e.message); });
  }

  /** A phone wants in. */
  open(id) {
    if (this.tunnels.size >= 60) return;
    const ws = new WebSocket(`${this.site.replace(/^http/, 'ws')}/api/house.stream?id=${encodeURIComponent(id)}`, { headers: this.pass, handshakeTimeout: 15_000, maxPayload: 1024 * 1024, perMessageDeflate: false });
    this.tunnels.add(ws);
    ws.on('close', () => this.tunnels.delete(ws));
    ws.on('error', () => {});
    // Made right away, so nothing the phone sends is missed.
    const tunnel = new Tunnel(ws);
    tunnel.on('error', () => {});
    ws.on('open', () => this.serve(tunnel));
  }

  stop() {
    clearTimeout(this.timer);
    const { ws } = this;
    this.ws = null;
    this.connected = false;
    ws?.terminate();
    for (const t of this.tunnels) t.terminate();
  }

  close() { this.closed = true; this.stop(); }
}
