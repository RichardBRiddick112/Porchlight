// Talks to HomeKit accessories over the home network, the way Apple's Home app does.
// Pairing uses the code from the accessory's screen or label once. After that both sides know each other by their keys.
import net from 'node:net';
import { askService, derive, introduce, readTags, recognize, seal, unseal, writeTags } from './companion.js';

const PIECE = 1024;
/** HomeKit counts its messages in the last 8 of these 12 bytes. The Apple TV starts at the first. */
export const counter = (n) => { const b = Buffer.alloc(12); b.writeBigUInt64LE(BigInt(n), 4); return b; };
const TAGS = 'application/pairing+tlv8';
const JSON_TYPE = 'application/hap+json';
const APPLE = /^0*([0-9A-F]+)-0000-1000-8000-0026BB765291$/;
/** Apple's own types are short, such as "4A". Others keep their full id. */
export const shortType = (type) => { const t = String(type).toUpperCase(); return APPLE.exec(t)?.[1] ?? t.replace(/^0+(?=[0-9A-F]+$)/, ''); };

/** "12345678" becomes "123-45-678". Returns an empty string for anything else. */
export const setupCode = (text) => { const d = String(text ?? '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}` : ''; };

/** What's at this address: `kind` is Apple's number for the type of accessory (9 is a thermostat), and `free` means it can be paired. */
export async function lookUpAccessory(host, options) {
  const a = await askService(host, '_hap._tcp.local', options);
  return a && { name: a.name, port: a.port, uid: (a.info.id ?? '').toUpperCase(), model: a.info.md ?? '', kind: Number(a.info.ci), free: (Number(a.info.sf) & 1) === 1 };
}

/** Takes whole HTTP answers and events out of a stream. */
export function httpReader(onMessage) {
  let buffer = Buffer.alloc(0);
  const one = () => {
    const end = buffer.indexOf('\r\n\r\n');
    if (end < 0) return false;
    const [first, ...lines] = buffer.toString('latin1', 0, end).split('\r\n');
    const head = Object.fromEntries(lines.map((l) => [l.slice(0, l.indexOf(':')).toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]));
    let at = end + 4;
    const parts = [];
    if (/chunked/i.test(head['transfer-encoding'] ?? '')) {
      for (;;) {
        const line = buffer.indexOf('\r\n', at);
        if (line < 0) return false;
        const size = parseInt(buffer.toString('latin1', at, line), 16);
        if (Number.isNaN(size)) throw new Error('Bad answer');
        if (buffer.length < line + 2 + size + 2) return false;
        parts.push(buffer.subarray(line + 2, line + 2 + size));
        at = line + 2 + size + 2;
        if (!size) break;
      }
    } else {
      const size = Number(head['content-length'] ?? 0);
      if (buffer.length < at + size) return false;
      parts.push(buffer.subarray(at, at + size));
      at += size;
    }
    const [protocol, status] = first.split(' ');
    const message = { event: protocol.startsWith('EVENT'), status: Number(status), body: Buffer.concat(parts) };
    buffer = buffer.subarray(at);
    onMessage(message);
    return true;
  };
  return (chunk) => { buffer = Buffer.concat([buffer, chunk]); while (one()); };
}

export class Accessory {
  static open(host, port, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const socket = net.connect({ host, port });
      const timer = setTimeout(() => socket.destroy(new Error('Timed out')), timeout);
      socket.once('error', (e) => { clearTimeout(timer); reject(e); });
      socket.once('connect', () => { clearTimeout(timer); socket.on('error', () => {}); resolve(new Accessory(socket, `${host}:${port}`)); });
    });
  }

  constructor(socket, host) {
    this.socket = socket;
    this.host = host;
    this.keys = null;
    this.queue = Promise.resolve();
    this.waiting = null;
    this.onEvent = () => {};
    this.done = new Promise((resolve) => { socket.once('close', () => { this.settle(new Error('The connection was closed')); resolve(); }); });
    socket.setKeepAlive(true, 30_000);
    socket.setNoDelay(true);
    const read = httpReader((m) => {
      if (!m.event) return this.settle(m);
      return this.onEvent(JSON.parse(m.body.toString()).characteristics ?? []);
    });
    let sealed = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      try {
        if (!this.keys) return read(chunk);
        sealed = Buffer.concat([sealed, chunk]);
        while (sealed.length >= 2 && sealed.length >= 2 + sealed.readUInt16LE(0) + 16) {
          const end = 2 + sealed.readUInt16LE(0) + 16;
          const open = unseal(this.keys.read, counter(this.keys.got++), sealed.subarray(2, end), sealed.subarray(0, 2));
          sealed = sealed.subarray(end);
          read(open);
        }
      } catch { socket.destroy(); }
      return undefined;
    });
  }

  settle(answer) { const w = this.waiting; this.waiting = null; w?.(answer); }
  close() { this.socket.destroy(); }

  /** One question at a time: accessories answer in order and don't say which question it was. */
  request(method, path, body, type = JSON_TYPE) {
    const turn = this.queue.then(() => new Promise((resolve, reject) => {
      if (this.socket.destroyed) { reject(new Error('The connection was closed')); return; }
      // Without an answer it's unclear what a later one would belong to, so start over.
      const timer = setTimeout(() => { this.settle(new Error(`No reply to ${path.split('?')[0]}`)); this.close(); }, 10_000);
      this.waiting = (m) => { clearTimeout(timer); if (m instanceof Error) reject(m); else resolve(m); };
      const data = body ?? Buffer.alloc(0);
      const head = `${method} ${path} HTTP/1.1\r\nHost: ${this.host}\r\n${body ? `Content-Type: ${type}\r\nContent-Length: ${data.length}\r\n` : ''}\r\n`;
      this.write(Buffer.concat([Buffer.from(head), data]));
    }));
    this.queue = turn.catch(() => {});
    return turn;
  }

  write(data) {
    if (!this.keys) { this.socket.write(data); return; }
    const out = [];
    for (let i = 0; i < data.length; i += PIECE) {
      const piece = data.subarray(i, i + PIECE);
      const size = Buffer.alloc(2);
      size.writeUInt16LE(piece.length);
      out.push(size, seal(this.keys.write, counter(this.keys.sent++), piece, size));
    }
    this.socket.write(Buffer.concat(out));
  }

  async tags(path, tags) {
    const { body } = await this.request('POST', path, writeTags(tags), TAGS);
    const reply = readTags(body);
    if (reply.error) throw Object.assign(new Error('Pairing refused'), { refused: reply.error[0] });
    if (!reply.step) throw new Error('Not a HomeKit accessory');
    return reply;
  }

  /** Starts pairing, which makes some accessories show their code. Call the result with that code to get the keys to keep. */
  async pair() {
    const start = await this.tags('/pair-setup', { step: Buffer.from([1]), method: Buffer.from([0]) });
    return (code) => introduce((tags) => this.tags('/pair-setup', tags), start, code);
  }

  /** Proves who we are with the keys from pairing, then turns on encryption. */
  async signIn(keys) {
    const shared = await recognize((tags) => this.tags('/pair-verify', tags), keys);
    this.keys = { write: derive(shared, 'Control-Salt', 'Control-Write-Encryption-Key'), read: derive(shared, 'Control-Salt', 'Control-Read-Encryption-Key'), sent: 0, got: 0 };
  }

  /** Makes the accessory forget us, so it can be paired again. */
  unpair(keys) { return this.tags('/pairings', { step: Buffer.from([1]), method: Buffer.from([4]), id: Buffer.from(keys.id) }); }

  async json(method, path, data) {
    const m = await this.request(method, path, data && Buffer.from(JSON.stringify(data)));
    if (m.status >= 400) throw Object.assign(new Error(`${path.split('?')[0]} answered ${m.status}`), { status: m.status });
    return m.body.length ? JSON.parse(m.body.toString()) : {};
  }

  /** Everything the accessory has, with short types: [{ aid, services: [{ type, characteristics: [{ iid, type, value, perms }] }] }] */
  async accessories() {
    const { accessories } = await this.json('GET', '/accessories');
    return accessories.map((a) => ({ ...a, services: a.services.map((s) => ({ ...s, type: shortType(s.type), characteristics: s.characteristics.map((c) => ({ ...c, type: shortType(c.type) })) })) }));
  }

  /** @param ids such as ["1.17", "2.2064"] */
  async read(ids) { return (await this.json('GET', `/characteristics?id=${ids.join()}`)).characteristics ?? []; }

  /** @param list [{ aid, iid, value }], or `ev: true` to hear about changes. Resolves to the ones that were refused. */
  async put(list) {
    const { characteristics = [] } = await this.json('PUT', '/characteristics', { characteristics: list });
    return characteristics.filter((c) => c.status);
  }
}
