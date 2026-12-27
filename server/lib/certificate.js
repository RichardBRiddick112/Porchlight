// Makes the certificates for the secure address. Node can read certificates but not make them, so this writes them out byte by byte (DER).
// There are two: one that a phone can be told to trust, and one for the app's addresses, which is renewed every year.
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { isIP } from 'node:net';

const der = (tag, ...parts) => {
  const body = Buffer.concat(parts);
  const n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
};
const seq = (...p) => der(0x30, ...p);
const oid = (text) => {
  const [a, b, ...rest] = text.split('.').map(Number);
  return der(0x06, Buffer.from([a * 40 + b, ...rest.flatMap((n) => { const out = [n & 127]; for (let v = n >> 7; v; v >>= 7) out.unshift((v & 127) | 128); return out; })]));
};
const octets = (b) => der(0x04, b);
const bits = (b, unused = 0) => der(0x03, Buffer.from([unused]), b);
const YES = Buffer.from([1, 1, 255]);
const time = (d) => { const t = d.toISOString().replace(/[-:T]|\.\d+/g, ''); return d.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(t.slice(2))) : der(0x18, Buffer.from(t)); };
const named = (cn) => seq(der(0x31, seq(oid('2.5.4.3'), der(0x0c, Buffer.from(cn)))));
const extension = (id, value, critical = false) => seq(oid(id), ...(critical ? [YES] : []), octets(value));

const ipBytes = (ip) => {
  if (isIP(ip) === 4) return Buffer.from(ip.split('.').map(Number));
  const [head, tail] = ip.split('::').map((s) => (s ? s.split(':') : []));
  const all = tail ? [...head, ...Array(8 - head.length - tail.length).fill('0'), ...tail] : head;
  return Buffer.from(all.flatMap((w) => { const n = parseInt(w, 16); return [n >> 8, n & 255]; }));
};
const inside = (ip, length) => { const b = ipBytes(ip); return Buffer.concat([b, Buffer.from(Array.from(b, (_, i) => 255 & ~(255 >> Math.min(8, Math.max(0, length - i * 8)))))]); };
// Whoever got hold of the key still couldn't pretend to be a bank or a shop: phones only accept it for addresses inside a home.
const HOME_NAMES = ['localhost', 'local', 'lan', 'home', 'internal', 'home.arpa'];
const HOME_ADDRESSES = [['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['169.254.0.0', 16], ['100.64.0.0', 10], ['127.0.0.0', 8], ['fc00::', 7], ['fe80::', 10], ['::1', 128]];

/** Whether a name or address is one of those. A single one that isn't would make a phone refuse the whole certificate. */
export function atHome(name) {
  if (!isIP(name)) return HOME_NAMES.some((n) => name === n || name.endsWith(`.${n}`));
  const b = ipBytes(name);
  return HOME_ADDRESSES.some(([ip, n]) => { const range = inside(ip, n); return range.length === 2 * b.length && b.every((v, i) => (v & range[b.length + i]) === range[i]); });
}

const keyId = (key) => createHash('sha1').update(createPublicKey(key).export({ type: 'spki', format: 'der' }).subarray(-65)).digest();
const newKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
const pem = (bytes) => `-----BEGIN CERTIFICATE-----\n${bytes.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`;
const ECDSA = seq(oid('1.2.840.10045.4.3.2'));
const RSA = seq(oid('1.2.840.113549.1.1.11'), Buffer.from([5, 0]));
const DAY = 86_400_000;

function certificate({ subject, issuer, key, signer, days, extensions }) {
  const serial = randomBytes(16);
  serial[0] = (serial[0] & 0x7f) | 0x40;
  const now = Date.now();
  const how = signer.asymmetricKeyType === 'rsa' ? RSA : ECDSA;
  const body = seq(der(0xa0, der(0x02, Buffer.from([2]))), der(0x02, serial), how, named(issuer),
    seq(time(new Date(now - DAY)), time(new Date(now + days * DAY))), named(subject), createPublicKey(key).export({ type: 'spki', format: 'der' }),
    der(0xa3, seq(extension('2.5.29.14', octets(keyId(key))), extension('2.5.29.35', seq(der(0x80, keyId(signer)))), ...extensions)));
  return pem(seq(body, how, bits(sign('sha256', body, signer))));
}
const saved = (key) => key.export({ type: 'pkcs8', format: 'pem' });

/** The one phones can trust: { name, cert, key }. */
export function makeAuthority() {
  const key = newKey();
  const name = `Porchlight home ${randomBytes(2).toString('hex')}`;
  const allowed = [...HOME_NAMES.map((n) => seq(der(0x82, Buffer.from(n)))), ...HOME_ADDRESSES.map(([ip, n]) => seq(der(0x87, inside(ip, n))))];
  return { name, key: saved(key), cert: certificate({ subject: name, issuer: name, key, signer: key, days: 3650, extensions: [
    extension('2.5.29.19', seq(YES, der(0x02, Buffer.from([0]))), true), extension('2.5.29.15', bits(Buffer.from([0x06]), 1), true), extension('2.5.29.30', seq(der(0xa0, ...allowed)), true)] }) };
}

/** The one for the app itself, for these names and addresses: { cert, key }. */
export function makeCertificate(authority, names) {
  const key = newKey();
  const list = names.map((n) => (isIP(n) ? der(0x87, ipBytes(n)) : der(0x82, Buffer.from(n))));
  return { key: saved(key), cert: certificate({ subject: 'Porchlight', issuer: authority.name, key, signer: createPrivateKey(authority.key), days: 397, extensions: [
    extension('2.5.29.19', seq(), true), extension('2.5.29.15', bits(Buffer.from([0x80]), 7), true), extension('2.5.29.37', seq(oid('1.3.6.1.5.5.7.3.1'))), extension('2.5.29.17', seq(...list))] }) };
}

/** One to show to a device that remembers its remotes by their certificate, such as an Android TV: { cert, key }. */
export function makeOwn(name) {
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  return { key: saved(key), cert: certificate({ subject: name, issuer: name, key, signer: key, days: 3650, extensions: [] }) };
}
