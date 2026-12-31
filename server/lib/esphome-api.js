// Talks to a device that runs ESPHome, over the lasting connection its makers call the "native API".
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { UserError } from '../core/errors.js';
import { decode, encode, readVarint, varint } from './esphome-messages.js';
import { Handshake } from './noise.js';

export const PORT = 6053;
const NOTHING = Buffer.alloc(0);
const LIMIT = 256 * 1024;
const QUIET = 20_000; // after this long without hearing anything, ask if it's still there
const NEEDS_KEY = 'This device uses an encryption key. You’ll find it in ESPHome, in the device’s menu under “Show API key”.';
const WRONG_KEY = 'That encryption key isn’t the right one for this device.';

/** The 32 bytes of a key, or null if this isn't one. Older devices can have an ordinary password instead. */
export function readKey(text) {
  const t = String(text ?? '').trim();
  return /^[A-Za-z0-9+/]{43}=$/.test(t) ? Buffer.from(t, 'base64') : null;
}

/** Opens the line to a device that never got a key, so its first one can go over encrypted. */
export const NO_KEY = Buffer.alloc(32).toString('base64');

/**
 * Gives a device a new key, or with an empty one makes it forget the one it has. From then on it only talks to whoever knows the key.
 * @returns {Promise<string>} the key, or nothing if the device didn't take it
 */
export async function giveKey(config, key = randomBytes(32).toString('base64')) {
  let say;
  const answer = new Promise((r) => { say = r; });
  const line = await openEsphome(config, { onMessage: (m) => { if (m.message === 'key:answer') say(m.done); } });
  const late = setTimeout(() => say(false), 5000);
  line.done.then(() => say(false));
  line.send('key:set', { key });
  const done = await answer;
  clearTimeout(late);
  line.close();
  return done ? key : '';
}

/** Without a key: 0, the length and the number of the message, and the message. */
const plain = {
  write: (n, body) => Buffer.concat([Buffer.from([0]), varint(body.length), varint(n), body]),
  read(b) {
    if (!b.length) return null;
    if (b[0] === 1) throw new UserError(NEEDS_KEY, 'password');
    if (b[0] !== 0) throw new UserError('That’s not an ESPHome device.');
    const size = readVarint(b, 1);
    const number = size && readVarint(b, size[1]);
    if (!number) return null;
    if (size[0] > LIMIT) throw new Error('Message too long');
    const end = number[1] + size[0];
    return b.length < end ? null : { size: end, number: number[0], body: b.subarray(number[1], end) };
  },
};
const frame = (body) => Buffer.concat([Buffer.from([1, body.length >> 8, body.length & 255]), body]);
/** With a key: 1 and the length, and then something only the two of us can read. */
function readFrame(b) {
  if (!b.length) return null;
  if (b[0] === 0) throw new UserError('This device doesn’t use a key. Leave the key empty to connect.', 'password');
  if (b[0] !== 1) throw new UserError('That’s not an ESPHome device.');
  if (b.length < 3) return null;
  const end = 3 + b.readUInt16BE(1);
  return b.length < end ? null : { size: end, body: b.subarray(3, end) };
}
const sealed = ({ out, in: inwards }) => ({
  write(n, body) { const head = Buffer.alloc(4); head.writeUInt16BE(n, 0); head.writeUInt16BE(body.length, 2); return frame(out.encrypt(Buffer.concat([head, body]))); },
  read(b) {
    const f = readFrame(b);
    if (!f) return null;
    const text = inwards.decrypt(f.body);
    if (text.length < 4) throw new Error('Too short');
    return { size: f.size, number: text.readUInt16BE(0), body: text.subarray(4) };
  },
});

/** Agrees on the keys for this connection. Returns how to read and write from then on. */
export function secureLine(key) {
  const shake = new Handshake(key, Buffer.from('NoiseAPIInit\0\0'));
  const start = Buffer.concat([frame(NOTHING), frame(Buffer.concat([Buffer.from([0]), shake.write()]))]);
  let greeted = false;
  return {
    start,
    /** @returns {{ size: number, codec?: any, name?: string } | null} */
    read(b) {
      const f = readFrame(b);
      if (!f) return null;
      if (!greeted) {
        if (f.body[0] !== 1) throw new UserError('This device uses a newer kind of encryption than this app knows.');
        greeted = true;
        return { size: f.size };
      }
      if (f.body[0] !== 0) throw new UserError(/MAC/.test(f.body.toString()) ? WRONG_KEY : NEEDS_KEY, 'password');
      try { shake.read(f.body.subarray(1)); } catch { throw new UserError(WRONG_KEY, 'password'); }
      return { size: f.size, codec: sealed(shake.split()) };
    },
  };
}

/**
 * Connects and says hello.
 * @param {{ host: string, port?: string | number, key?: string }} config
 * @param {{ onMessage?: (m: any) => void, timeout?: number, quiet?: number }} [options]
 * @returns {Promise<{ about: any, server: string, local: string, ask: (name: string, until: string) => Promise<any[]>, send: (name: string, values?: any) => void, close: () => void, done: Promise<void> }>}
 */
export function openEsphome(config, { onMessage = () => {}, timeout = 8000, quiet = QUIET } = {}) {
  return new Promise((resolve, reject) => {
    const key = readKey(config.key);
    const socket = net.connect({ host: config.host, port: Number(config.port) || PORT, noDelay: true });
    let codec = key ? null : plain;
    const line = key && secureLine(key);
    let left = NOTHING;
    let greeted = false;
    let answered = false;
    let open = false;
    let server = '';
    let problem = null;
    let asking = null; // { until, got, resolve, reject }
    let beat;
    let waiting = false; // for the answer to "are you still there?"
    let finish;
    const done = new Promise((r) => { finish = r; });
    const end = (error) => { problem ??= error ?? null; socket.destroy(); };
    const late = setTimeout(() => end(new Error('It took too long to answer')), timeout);
    const send = (name, values) => { if (!socket.destroyed) { const [n, body] = encode(name, values); socket.write(codec.write(n, body)); } };
    const hello = () => { send('Hello', { client: 'Porchlight', major: 1, minor: 10 }); send('SignIn', key ? {} : { password: String(config.key ?? '').trim() }); send('AboutRequest'); };
    const heard = () => {
      waiting = false;
      clearTimeout(beat);
      const check = () => { if (waiting) end(new Error('It stopped answering')); else { waiting = true; send('Ping'); beat = setTimeout(check, quiet); } };
      if (open) beat = setTimeout(check, quiet);
    };
    const take = (m) => {
      if (m.message === 'Ping') send('PingAnswer');
      else if (m.message === 'Goodbye') { send('GoodbyeAnswer'); end(); } else if (m.message === 'TimeRequest') send('Time', { seconds: Math.floor(Date.now() / 1000) });
      else if (m.message === 'HelloAnswer') server = m.server;
      else if (m.message === 'SignInAnswer') { if (m.wrong) end(new UserError('This device has a password. Type it in the field for the key.', 'password')); } else if (m.message === 'About' && !open) {
        open = true;
        clearTimeout(late);
        resolve({
          about: m, server, send, done, local: socket.localAddress ?? '',
          /** Asks for a list, and gives everything that comes before `until`. */
          ask: (name, until) => new Promise((yes, no) => { asking = { until, got: [], resolve: yes, reject: no }; send(name); }),
          close() { if (socket.destroyed) return; send('Goodbye'); socket.end(); setTimeout(() => socket.destroy(), 500).unref(); },
        });
      } else if (asking) { if (m.message === asking.until) { asking.resolve(asking.got); asking = null; } else asking.got.push(m); } else onMessage(m);
    };
    socket.on('connect', () => { greeted = true; if (line) socket.write(line.start); else hello(); });
    socket.on('data', (chunk) => {
      answered = true;
      left = left.length ? Buffer.concat([left, chunk]) : chunk;
      try {
        while (!socket.destroyed) {
          const part = (codec ?? line).read(left);
          if (!part) break;
          left = left.subarray(part.size);
          if (part.codec) { codec = part.codec; hello(); }
          if (part.number === undefined) continue;
          const m = decode(part.number, part.body);
          if (m) take(m);
        }
        heard();
      } catch (e) { end(e); }
    });
    socket.on('error', (e) => { problem ??= e; });
    socket.on('close', () => {
      // A device that wants a key hangs up on whoever comes without one, and not every version says why.
      if (greeted && !key && !answered && (!problem || problem.code === 'ECONNRESET')) problem = new UserError(NEEDS_KEY, 'password');
      clearTimeout(late);
      clearTimeout(beat);
      const error = problem ?? new Error('The connection was closed');
      error.hungUp = greeted && !answered; // before saying anything at all
      asking?.reject(error);
      if (!open) reject(error);
      finish();
    });
  });
}
