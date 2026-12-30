// Talks to an Apple TV the way Apple's own remote app does ("Companion link").
// Pairing shows a number on the TV once. After that both sides know each other by their keys.
// HomeKit pairs in the same way, so homekit.js uses the pairing, keys and network question from here.
// Worked out with the help of pyatv by Pierre Ståhl (MIT License), https://pyatv.dev
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, getDiffieHellman, hkdfSync, randomBytes, randomInt, randomUUID, sign, verify } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';

// ---- OPACK, Apple's compact way of writing data --------------------------

/** Marks a number that has to be sent as a decimal, even when it's whole. */
export class Decimal { constructor(value) { this.value = value; } }

const little = (value, size) => {
  const b = Buffer.alloc(size);
  let v = BigInt(value);
  for (let i = 0; i < size; i++) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
};
const readLittle = (b) => {
  let v = 0n;
  for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) | BigInt(b[i]);
  return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v;
};
const sized = (tag, size, body) => Buffer.concat([Buffer.from([tag]), little(body.length, size), body]);

export function pack(data, seen = []) {
  let out;
  if (data === null || data === undefined) out = Buffer.from([4]);
  else if (typeof data === 'boolean') out = Buffer.from([data ? 1 : 2]);
  else if (data instanceof Decimal) { out = Buffer.alloc(9); out[0] = 0x36; out.writeDoubleLE(data.value, 1); }
  else if (typeof data === 'number' || typeof data === 'bigint') {
    const n = BigInt(data);
    if (n < 0x28n) out = Buffer.from([Number(n) + 8]);
    else {
      const power = n <= 0xffn ? 0 : n <= 0xffffn ? 1 : n <= 0xffffffffn ? 2 : 3;
      out = Buffer.concat([Buffer.from([0x30 + power]), little(n, 2 ** power)]);
    }
  } else if (typeof data === 'string') {
    const b = Buffer.from(data);
    out = b.length <= 0x20 ? Buffer.concat([Buffer.from([0x40 + b.length]), b]) : b.length <= 0xff ? sized(0x61, 1, b) : sized(0x62, 2, b);
  } else if (Buffer.isBuffer(data)) {
    out = data.length <= 0x20 ? Buffer.concat([Buffer.from([0x70 + data.length]), data]) : data.length <= 0xff ? sized(0x91, 1, data) : data.length <= 0xffff ? sized(0x92, 2, data) : sized(0x93, 4, data);
  } else {
    const list = Array.isArray(data);
    const parts = list ? data : Object.entries(data).flat();
    const count = list ? data.length : parts.length / 2;
    // Whole lists are never pointed back at, only the values inside them.
    return Buffer.concat([Buffer.from([(list ? 0xd0 : 0xe0) + Math.min(count, 15)]), ...parts.map((p) => pack(p, seen)), ...(count >= 15 ? [Buffer.from([3])] : [])]);
  }
  // Anything said before is only pointed at the second time.
  const at = seen.findIndex((s) => s.equals(out));
  if (at >= 0) return at < 0x21 ? Buffer.from([0xa0 + at]) : at <= 0xff ? Buffer.from([0xc1, at]) : Buffer.concat([Buffer.from([0xc2]), little(at, 2)]);
  if (out.length > 1) seen.push(out);
  return out;
}

export function unpack(data) {
  const seen = [];
  let at = 0;
  const take = (n) => {
    if (at + n > data.length) throw new Error('Message ended early');
    const b = data.subarray(at, at + n);
    at += n;
    return b;
  };
  const keep = (value) => {
    const same = (x) => x === value || (Buffer.isBuffer(x) && Buffer.isBuffer(value) && x.equals(value));
    if (!seen.some(same)) seen.push(value);
    return value;
  };
  const one = () => {
    const tag = take(1)[0];
    if (tag === 1) return true;
    if (tag === 2) return false;
    if (tag === 4) return null;
    if (tag === 5) return keep(take(16).toString('hex'));
    if (tag === 6) return keep(readLittle(take(8)));
    if (tag >= 0x08 && tag <= 0x2f) return tag - 8;
    if (tag === 0x35) return keep(take(4).readFloatLE());
    if (tag === 0x36) return keep(take(8).readDoubleLE());
    if (tag >= 0x30 && tag <= 0x34) return keep(readLittle(take(2 ** (tag & 0xf))));
    if (tag >= 0x40 && tag <= 0x60) return keep(take(tag - 0x40).toString());
    if (tag >= 0x61 && tag <= 0x64) return keep(take(readLittle(take(tag & 0xf))).toString());
    if (tag >= 0x70 && tag <= 0x90) return keep(Buffer.from(take(tag - 0x70)));
    if (tag >= 0x91 && tag <= 0x94) return keep(Buffer.from(take(readLittle(take(1 << ((tag & 0xf) - 1))))));
    if (tag >= 0xa0 && tag <= 0xc0) return seen[tag - 0xa0];
    if (tag >= 0xc1 && tag <= 0xc4) return seen[readLittle(take(tag - 0xc0))];
    if (tag >= 0xd0) {
      const list = tag < 0xe0;
      const count = tag & 0xf;
      const out = list ? [] : Object.create(null);
      for (let i = 0; count === 0xf ? data[at] !== 3 : i < count; i++) {
        if (at >= data.length) throw new Error('Message ended early');
        if (list) out.push(one()); else { const k = one(); out[k] = one(); }
      }
      if (count === 0xf) at += 1;
      return out;
    }
    throw new Error(`Unknown data type ${tag}`);
  };
  return one();
}

// ---- the little tagged lists used while pairing ---------------------------

export const TAG = { method: 0, id: 1, salt: 2, key: 3, proof: 4, sealed: 5, step: 6, error: 7, signature: 10, name: 17 };
export function writeTags(entries) {
  return Buffer.concat(Object.entries(entries).flatMap(([name, value]) => {
    const parts = [];
    for (let i = 0; i < value.length; i += 255) { const part = value.subarray(i, i + 255); parts.push(Buffer.from([TAG[name], part.length]), part); }
    return parts;
  }));
}
export function readTags(data) {
  const out = {};
  for (let i = 0; i + 2 <= data.length;) {
    const name = Object.keys(TAG).find((k) => TAG[k] === data[i]) ?? data[i];
    const value = data.subarray(i + 2, i + 2 + data[i + 1]);
    out[name] = out[name] ? Buffer.concat([out[name], value]) : value;
    i += 2 + data[i + 1];
  }
  return out;
}

// ---- keys and secrets -----------------------------------------------------

const PRIVATE = { ed25519: '302e020100300506032b657004220420', x25519: '302e020100300506032b656e04220420' };
const PUBLIC = { ed25519: '302a300506032b6570032100', x25519: '302a300506032b656e032100' };
export const privateKey = (type, raw) => createPrivateKey({ key: Buffer.concat([Buffer.from(PRIVATE[type], 'hex'), raw]), format: 'der', type: 'pkcs8' });
export const publicKey = (type, raw) => createPublicKey({ key: Buffer.concat([Buffer.from(PUBLIC[type], 'hex'), raw]), format: 'der', type: 'spki' });
export const rawPublic = (key) => createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
const rawPrivate = (key) => key.export({ format: 'der', type: 'pkcs8' }).subarray(-32);
export const derive = (secret, salt, info) => Buffer.from(hkdfSync('sha512', secret, salt, info, 32));
const nonceOf = (n) => (Buffer.isBuffer(n) ? n : typeof n === 'string' ? Buffer.concat([Buffer.alloc(12 - n.length), Buffer.from(n)]) : little(n, 12));
export function seal(key, nonce, data, aad) {
  const c = createCipheriv('chacha20-poly1305', key, nonceOf(nonce), { authTagLength: 16 });
  if (aad) c.setAAD(aad, { plaintextLength: data.length });
  return Buffer.concat([c.update(data), c.final(), c.getAuthTag()]);
}
export function unseal(key, nonce, data, aad) {
  const body = data.subarray(0, -16);
  const d = createDecipheriv('chacha20-poly1305', key, nonceOf(nonce), { authTagLength: 16 });
  if (aad) d.setAAD(aad, { plaintextLength: body.length });
  d.setAuthTag(data.subarray(-16));
  return Buffer.concat([d.update(body), d.final()]);
}

// SRP: proves both sides know the number on the TV without ever sending it.
const PRIME = getDiffieHellman('modp15').getPrime();
const N = BigInt(`0x${PRIME.toString('hex')}`);
const G = 5n;
const sha = (...parts) => { const h = createHash('sha512'); for (const p of parts) h.update(p); return h.digest(); };
export const toInt = (b) => BigInt(`0x${b.toString('hex')}`);
const bytes = (n) => { const h = n.toString(16); return Buffer.from(h.length % 2 ? `0${h}` : h, 'hex'); };
const wide = (n) => { const b = bytes(n); return Buffer.concat([Buffer.alloc(PRIME.length - b.length), b]); };
function power(base, exponent) {
  let result = 1n;
  let b = base % N;
  for (let e = exponent; e > 0n; e >>= 1n) { if (e & 1n) result = result * b % N; b = b * b % N; }
  return result;
}
const K = toInt(sha(PRIME, wide(G)));
const USER = 'Pair-Setup';
const pinSecret = (salt, pin) => toInt(sha(salt, sha(`${USER}:${pin}`)));
const proofOf = (salt, A, B, key) => {
  const a = sha(PRIME);
  const b = sha(bytes(G));
  return sha(Buffer.from(a.map((x, i) => x ^ b[i])), sha(USER), salt, bytes(A), bytes(B), key);
};
export const srp = {
  client(pin, salt, B) {
    const a = toInt(randomBytes(32));
    const A = power(G, a);
    const x = pinSecret(salt, pin);
    const u = toInt(sha(wide(A), wide(B)));
    const S = power(((B - K * power(G, x)) % N + N) % N, a + u * x);
    const key = sha(bytes(S));
    const proof = proofOf(salt, A, B, key);
    return { public: bytes(A), key, proof, answer: sha(bytes(A), proof, key) };
  },
  /** The TV's half. Only the simulated Apple TV in the tests uses it. */
  server(pin) {
    const salt = randomBytes(16);
    const v = power(G, pinSecret(salt, pin));
    const b = toInt(randomBytes(32));
    const B = (K * v + power(G, b)) % N;
    return { salt, public: bytes(B), check(clientPublic, proof) {
      const A = toInt(clientPublic);
      const u = toInt(sha(wide(A), wide(B)));
      const key = sha(bytes(power(A * power(v, u), b)));
      return proof.equals(proofOf(salt, A, B, key)) ? { key, answer: sha(bytes(A), proof, key) } : null;
    } };
  },
};

// ---- pairing --------------------------------------------------------------

export class WrongPin extends Error {}

/**
 * The rest of pairing, once the device has shown its number. Resolves to the keys to keep.
 * @param say sends tags to the device and resolves to the tags it answers with
 */
export async function introduce(say, start, pin, extra) {
  const session = srp.client(pin, start.salt, toInt(start.key));
  let reply;
  try { reply = await say({ step: Buffer.from([3]), key: session.public, proof: session.proof }); } catch (e) {
    throw e.refused === 2 ? new WrongPin() : e;
  }
  if (!reply.proof?.equals(session.answer)) throw new WrongPin();
  const id = Buffer.from(randomUUID());
  const { privateKey: mine } = generateKeyPairSync('ed25519');
  const ours = rawPublic(mine);
  const sealing = derive(session.key, 'Pair-Setup-Encrypt-Salt', 'Pair-Setup-Encrypt-Info');
  const signature = sign(null, Buffer.concat([derive(session.key, 'Pair-Setup-Controller-Sign-Salt', 'Pair-Setup-Controller-Sign-Info'), id, ours]), mine);
  const last = await say({ step: Buffer.from([5]), sealed: seal(sealing, 'PS-Msg05', writeTags({ id, key: ours, signature, ...extra })) });
  const device = readTags(unseal(sealing, 'PS-Msg06', last.sealed));
  return { id: id.toString(), secret: rawPrivate(mine).toString('hex'), tvId: device.id.toString('hex'), tvKey: Buffer.from(device.key).toString('hex') };
}

/** Proves to each other who we are with the keys from pairing. Resolves to the secret both sides now share. */
export async function recognize(say, keys) {
  const { privateKey: mine } = generateKeyPairSync('x25519');
  const ours = rawPublic(mine);
  const reply = await say({ step: Buffer.from([1]), key: ours });
  const theirs = reply.key;
  const shared = diffieHellman({ privateKey: mine, publicKey: publicKey('x25519', theirs) });
  const sealing = derive(shared, 'Pair-Verify-Encrypt-Salt', 'Pair-Verify-Encrypt-Info');
  const device = readTags(unseal(sealing, 'PV-Msg02', reply.sealed));
  const deviceId = Buffer.from(keys.tvId, 'hex');
  if (!device.id?.equals(deviceId) || !verify(null, Buffer.concat([theirs, deviceId, ours]), publicKey('ed25519', Buffer.from(keys.tvKey, 'hex')), device.signature)) {
    throw Object.assign(new Error('A different device answered'), { refused: 0 });
  }
  const id = Buffer.from(keys.id);
  const signature = sign(null, Buffer.concat([ours, id, theirs]), privateKey('ed25519', Buffer.from(keys.secret, 'hex')));
  await say({ step: Buffer.from([3]), sealed: seal(sealing, 'PV-Msg03', writeTags({ id, signature })) });
  return shared;
}

// ---- the connection -------------------------------------------------------

export const FRAME = { setupStart: 3, setupNext: 4, verifyStart: 5, verifyNext: 6, sealed: 8 };
/** Splits a stream into frames, unsealing them once both sides have agreed on keys. */
export class Frames {
  constructor(socket, onFrame, onError) {
    this.socket = socket;
    this.keys = null;
    let buffer = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUIntBE(1, 3)) {
          const head = buffer.subarray(0, 4);
          let body = buffer.subarray(4, 4 + head.readUIntBE(1, 3));
          buffer = buffer.subarray(4 + body.length);
          if (this.keys && body.length) body = unseal(this.keys.read, this.keys.got++, body, head);
          if (body.length) onFrame(head[0], unpack(body));
        }
      } catch (e) { onError(e); }
    });
  }

  secure(write, read) { this.keys = { write, read, sent: 0, got: 0 }; }

  send(type, data) {
    let body = pack(data);
    const head = Buffer.alloc(4);
    head[0] = type;
    head.writeUIntBE(body.length + (this.keys ? 16 : 0), 1, 3);
    if (this.keys) body = seal(this.keys.write, this.keys.sent++, body, head);
    this.socket.write(Buffer.concat([head, body]));
  }
}

const BUTTON = { up: 1, down: 2, left: 3, right: 4, back: 5, select: 6, home: 7, volumeUp: 8, volumeDown: 9, screensaver: 11, sleep: 12, wake: 13, playPause: 14, channelUp: 15, channelDown: 16, guide: 17, controlCenter: 19 };
const MEDIA = { play: 1, pause: 2, next: 3, previous: 4 };

export class Companion {
  static open(host, port, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host, port });
      const timer = setTimeout(() => socket.destroy(new Error('Timed out')), timeout);
      socket.once('error', (e) => { clearTimeout(timer); reject(e); });
      socket.once('connect', () => { clearTimeout(timer); socket.on('error', () => {}); resolve(new Companion(socket)); });
    });
  }

  constructor(socket) {
    this.socket = socket;
    this.waiting = new Map();
    this.next = randomInt(1, 60_000);
    this.onEvent = () => {};
    this.done = new Promise((resolve) => { socket.once('close', () => { this.failAll(new Error('The Apple TV closed the connection')); resolve(); }); });
    socket.setKeepAlive(true, 30_000);
    this.frames = new Frames(socket, (type, m) => {
      if (type >= FRAME.setupStart && type <= FRAME.verifyNext) return this.settle(`frame${type}`, m);
      if (m?._t === 1) return this.onEvent(m._i, m._c ?? {});
      if (m?._t === 3) this.settle(m._x, m);
      return undefined;
    }, () => socket.destroy());
  }

  settle(id, message) { const w = this.waiting.get(id); this.waiting.delete(id); w?.(message); }
  failAll(error) { for (const w of [...this.waiting.values()]) w(error); this.waiting.clear(); }
  close() { this.socket.destroy(); }

  wait(id, what, ms = 5000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`No reply to ${what}`)); }, ms);
      this.waiting.set(id, (m) => {
        clearTimeout(timer);
        if (m instanceof Error) reject(m);
        else if (m._em) reject(new Error(`${what}: ${m._em}`));
        else resolve(m);
      });
    });
  }

  async auth(type, tags, extra) {
    const answer = this.wait(`frame${type === FRAME.setupStart || type === FRAME.setupNext ? FRAME.setupNext : FRAME.verifyNext}`, 'pairing');
    this.frames.send(type, { _pd: writeTags(tags), ...extra });
    const reply = readTags((await answer)._pd ?? Buffer.alloc(0));
    if (reply.error) throw Object.assign(new Error('Pairing refused'), { refused: reply.error[0] });
    return reply;
  }

  /** Makes the TV show its number. Call the result with what the person typed to get the keys to keep. */
  async pair(name) {
    const start = await this.auth(FRAME.setupStart, { method: Buffer.from([0]), step: Buffer.from([1]) }, { _pwTy: 1 });
    return (pin) => introduce((tags) => this.auth(FRAME.setupNext, tags, { _pwTy: 1 }), start, pin, { name: pack({ name }) });
  }

  /** Proves who we are with the keys from pairing, then turns on encryption. */
  async signIn(keys) {
    const shared = await recognize((tags) => this.auth(tags.step[0] === 1 ? FRAME.verifyStart : FRAME.verifyNext, tags, tags.step[0] === 1 ? { _auTy: 4 } : {}), keys);
    this.frames.secure(derive(shared, '', 'ClientEncrypt-main'), derive(shared, '', 'ServerEncrypt-main'));
  }

  async ask(name, content = {}) {
    const x = this.next++;
    const answer = this.wait(x, name);
    this.frames.send(FRAME.sealed, { _i: name, _t: 2, _c: content, _x: x });
    return (await answer)._c ?? {};
  }

  tell(name, content) { this.frames.send(FRAME.sealed, { _i: name, _t: 1, _c: content, _x: this.next++ }); }

  /** The introductions Apple's remote app makes before the TV accepts buttons. */
  async start(keys, name) {
    await this.signIn(keys);
    const short = createHash('sha256').update(keys.id).digest('hex').slice(0, 12);
    await this.ask('_systemInfo', { _bf: 0, _cf: 512, _clFl: 128, _i: short, _idsID: Buffer.from(keys.id), _pubID: short.match(/../g).join(':').toUpperCase(), _sf: 256, _sv: '170.18', model: 'iPhone14,3', name });
    await this.ask('_touchStart', { _height: new Decimal(1000), _tFl: 0, _width: new Decimal(1000) });
    await this.ask('_sessionStart', { _srvT: 'com.apple.tvremoteservices', _sid: randomInt(0, 2 ** 32 - 1) });
    await this.ask('TVRCSessionStart', { ProtocolVersionKey: '1.2' }).catch(() => {}); // only newer Apple TVs know this one
    for (const event of ['SystemStatus', 'TVSystemStatus']) this.tell('_interest', { _regEvents: [event] });
  }

  async press(button) {
    if (MEDIA[button]) return void await this.ask('_mcc', { _mcc: MEDIA[button] });
    if (button === 'skipForward' || button === 'skipBack') return void await this.ask('_mcc', { _mcc: 7, _skpS: new Decimal(button === 'skipBack' ? -10 : 10) });
    if (button !== 'sleep' && button !== 'wake') await this.ask('_hidC', { _hBtS: 1, _hidC: BUTTON[button] });
    await this.ask('_hidC', { _hBtS: 2, _hidC: BUTTON[button] });
    return undefined;
  }

  apps() { return this.ask('FetchLaunchableApplicationsEvent'); }
  open(app) { return this.ask('_launchApp', { _bundleID: app }); }
  /** 1 is asleep; 2, 3 and 4 are kinds of awake. */
  async awake() { return (await this.ask('FetchAttentionState')).state !== 1; }
}

// ---- finding it -----------------------------------------------------------

const SERVICE = '_companion-link._tcp.local';
export const nameBytes = (name) => Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([Buffer.byteLength(l)]), Buffer.from(l)])), Buffer.from([0])]);
const query = (service) => Buffer.concat([Buffer.from([0x35, 0xff, 0x01, 0x20, 0, 1, 0, 0, 0, 0, 0, 0]), nameBytes(service), Buffer.from([0, 12, 0x80, 1])]);

export function readName(b, from) {
  const labels = [];
  let at = from;
  let end = null;
  for (let hops = 0; hops < 64; hops++) {
    const n = b[at];
    if (n === undefined) throw new Error('Bad name');
    if (n === 0) return { labels, end: end ?? at + 1 };
    if (n >= 0xc0) { end ??= at + 2; at = b.readUInt16BE(at) & 0x3fff; } else { labels.push(b.toString('utf8', at + 1, at + 1 + n)); at += 1 + n; }
  }
  throw new Error('Bad name');
}

/** Picks a service's name, port and details out of a DNS answer. */
export function readAnswer(b, service = SERVICE) {
  const count = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10);
  let at = 12;
  for (let i = b.readUInt16BE(4); i > 0; i--) at = readName(b, at).end + 4;
  const out = { info: {} };
  for (let i = 0; i < count; i++) {
    const owner = readName(b, at);
    const type = b.readUInt16BE(owner.end);
    const size = b.readUInt16BE(owner.end + 8);
    const start = owner.end + 10;
    at = start + size;
    if (!owner.labels.slice(-3).join('.').endsWith(service) || owner.labels.length !== 4) continue;
    if (type === 33) { out.port = b.readUInt16BE(start + 4); [out.name] = owner.labels; }
    if (type === 16) for (let p = start; p < at; p += 1 + b[p]) { const [, k, v] = /^([^=]+)=(.*)$/s.exec(b.toString('utf8', p + 1, p + 1 + b[p])) ?? []; if (k) out.info[k.toLowerCase()] = v; }
  }
  return out;
}

/** Asks one address directly whether it offers a service, and on which port, since that can change with every restart. Resolves to null if not. */
export function askService(host, service, { port = 5353, timeout = 4000 } = {}) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const finish = (result) => { clearTimeout(timer); clearInterval(again); socket.close(); resolve(result); };
    const ask = () => socket.send(query(service), port, host, () => {});
    const timer = setTimeout(() => finish(null), timeout);
    const again = setInterval(ask, 1000);
    socket.on('error', () => finish(null));
    socket.on('message', (m) => {
      let a;
      try { a = readAnswer(m, service); } catch { return; }
      if (a.port) finish(a);
    });
    ask();
  });
}

/** Whether there's an Apple TV at this address, and which port it's using right now. Resolves to null when there isn't. */
export async function lookUp(host, options) {
  const a = await askService(host, SERVICE, options);
  return a && /^AppleTV/.test(a.info.rpmd ?? '') ? { name: a.name, port: a.port, model: a.info.rpmd, uid: a.info.rpmrtid ?? '' } : null;
}
