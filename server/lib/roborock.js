// Roborock's own way of writing things down: messages to a robot through Roborock's computers, and proof of who is asking.
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, randomInt } from 'node:crypto';
import { crc32 } from 'node:zlib';

export const md5 = (...parts) => { const h = createHash('md5'); for (const p of parts) h.update(p); return h.digest(); };
export const md5hex = (text) => md5(text).toString('hex');
const SALT = 'TXdfu$jyZ#TZHsg4';
/** Every message has a key of its own, made from its time and the robot's key. */
const keyOf = (time, robotKey) => { const h = time.toString(16).padStart(8, '0'); return md5([5, 6, 3, 7, 1, 2, 0, 4].map((i) => h[i]).join(''), robotKey, SALT); };

/** Packs a message. 101 is a question to the robot, 102 its answer. */
export function pack(robotKey, protocol, payload, time = Math.floor(Date.now() / 1000)) {
  const c = createCipheriv('aes-128-ecb', keyOf(time, robotKey), null);
  const body = Buffer.concat([c.update(payload), c.final()]);
  const head = Buffer.alloc(19);
  head.write('1.0');
  head.writeUInt32BE(randomInt(100_000, 999_999), 3);
  head.writeUInt32BE(randomInt(10_000, 99_999), 7);
  head.writeUInt32BE(time, 11);
  head.writeUInt16BE(protocol, 15);
  head.writeUInt16BE(body.length, 17);
  const all = Buffer.concat([head, body]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(all));
  return Buffer.concat([all, sum]);
}

/** Unpacks everything in one delivery: [{ protocol, payload }]. Leaves out what's damaged or in another version. */
export function unpack(robotKey, data) {
  const out = [];
  for (let at = 0; at + 19 <= data.length;) {
    const size = data.readUInt16BE(at + 17);
    const end = at + 19 + size;
    if (end > data.length) break;
    if (data.toString('latin1', at, at + 3) === '1.0' && size && end + 4 <= data.length && data.readUInt32BE(end) === crc32(data.subarray(at, end))) {
      const d = createDecipheriv('aes-128-ecb', keyOf(data.readUInt32BE(at + 11), robotKey), null);
      try { out.push({ protocol: data.readUInt16BE(at + 15), payload: Buffer.concat([d.update(data.subarray(at + 19, end)), d.final()]) }); } catch { /* not for this key */ }
    }
    at = end + 4;
  }
  return out;
}

/** The header that proves a question comes from this account. */
export function prove({ u, s, h }, path, now = Math.floor(Date.now() / 1000), nonce = randomBytes(6).toString('base64url')) {
  const mac = createHmac('sha256', h).update([u, s, nonce, now, md5hex(path), '', ''].join(':')).digest('base64');
  return `Hawk id="${u}",s="${s}",ts="${now}",nonce="${nonce}",mac="${mac}"`;
}
/** How to sign in where the robots' messages go. */
export const mailbox = ({ u, s, k }) => ({ username: md5hex(`${u}:${k}`).slice(2, 10), password: md5hex(`${s}:${k}`).slice(16) });
