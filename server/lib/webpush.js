// Sends a notification to a phone or a browser through its maker's push service, such as Google's for Android and Chrome.
// It's the open Web Push standard (RFC 8030, 8291 and 8292): no account anywhere, and the message is encrypted for that one device,
// so the push service passes on something it can't read. This home signs what it sends with a key of its own.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';

/** The only places a notification may go to. The address comes from a screen, and this home shouldn't call just anything someone types. */
const SERVICES = [/^fcm\.googleapis\.com$/, /^([\w-]+\.)*push\.services\.mozilla\.com$/, /^([\w-]+\.)*push\.apple\.com$/, /^([\w-]+\.)*notify\.windows\.com$/];
const SITE = 'https://github.com/RichardBRiddick112/porchlight'; // push services want to know which app this is
const MOST = 3000; // bytes. Every service takes at least 4096, encrypted
const b64 = (bytes) => Buffer.from(bytes).toString('base64url');
const bytes = (text) => Buffer.from(String(text ?? ''), 'base64url');

export function isPushService(address) {
  let url;
  try { url = new URL(address); } catch { return false; }
  return url.protocol === 'https:' && !url.port && !url.username && SERVICES.some((s) => s.test(url.hostname));
}

/** The key of this home. Phones and browsers only accept notifications that are signed with it. */
export function makeKeys() {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const { x, y, d } = privateKey.export({ format: 'jwk' });
  return { publicKey: b64(Buffer.concat([Buffer.from([4]), bytes(x), bytes(y)])), privateKey: d };
}

function signature({ publicKey, privateKey }, origin, now) {
  const point = bytes(publicKey);
  const key = createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)), d: privateKey } });
  const text = [{ typ: 'JWT', alg: 'ES256' }, { aud: origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SITE }].map((x) => b64(JSON.stringify(x))).join('.');
  return `vapid t=${text}.${b64(sign('sha256', Buffer.from(text), { key, dsaEncoding: 'ieee-p1363' }))}, k=${publicKey}`;
}

/** @param own the keys and salt for this one message; only tests give them */
export function encrypt(message, { p256dh, auth }, own = {}) {
  const theirs = bytes(p256dh);
  const ecdh = createECDH('prime256v1');
  if (own.privateKey) ecdh.setPrivateKey(bytes(own.privateKey)); else ecdh.generateKeys();
  const mine = ecdh.getPublicKey();
  const salt = own.salt ? bytes(own.salt) : randomBytes(16);
  const secret = hkdfSync('sha256', ecdh.computeSecret(theirs), bytes(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const key = hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12);
  const cipher = createCipheriv('aes-128-gcm', Buffer.from(key), Buffer.from(nonce));
  const size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([salt, size, Buffer.from([mine.length]), mine, cipher.update(Buffer.concat([Buffer.from(message), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

/** Whether these are the keys of a phone or browser, before they're saved. */
export function isDevice({ p256dh, auth }) {
  if (bytes(auth).length !== 16 || bytes(p256dh).length !== 65) return false;
  try { encrypt('', { p256dh, auth }); return true; } catch { return false; }
}

/**
 * Sends one message. Its errors have `reason`: "gone" (that device doesn't want them any more), "refused" (no use trying again), or
 * "busy" for trouble that may pass.
 * @param options.urgent also wakes a phone that's asleep @param options.keep how long the service holds on to it for a phone that's off, in seconds
 */
export async function deliver(keys, device, payload, { urgent = true, keep = 4 * 3600 } = {}) {
  let { body } = payload;
  let text = JSON.stringify(payload);
  while (Buffer.byteLength(text) > MOST) { body = body.slice(0, Math.floor(body.length * 0.8)); text = JSON.stringify({ ...payload, body: `${body}…` }); }
  let res;
  try {
    res = await fetch(device.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body: encrypt(text, device),
      headers: { Authorization: signature(keys, new URL(device.endpoint).origin, Date.now()), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(keep), Urgency: urgent ? 'high' : 'normal' } });
  } catch (e) { throw Object.assign(new Error(`no answer: ${e.cause?.message ?? e.message}`), { reason: 'busy' }); }
  const said = await res.text().catch(() => '');
  if (res.ok) return;
  throw Object.assign(new Error(`${res.status} ${said.slice(0, 200)}`), { reason: [404, 410].includes(res.status) ? 'gone' : res.status === 429 || res.status >= 500 ? 'busy' : 'refused' });
}
