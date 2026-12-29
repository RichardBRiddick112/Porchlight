// A pretend push service and the devices behind it: it takes what a home sends, checks the signature, and reads the messages like a phone would.
import { createDecipheriv, createECDH, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto';
import http from 'node:http';

const b64 = (b) => Buffer.from(b).toString('base64url');

export function decrypt(body, { ecdh, auth }) {
  const [salt, theirs, rest] = [body.subarray(0, 16), body.subarray(21, 21 + body[20]), body.subarray(21 + body[20])];
  const secret = hkdfSync('sha256', ecdh.computeSecret(theirs), auth, Buffer.concat([Buffer.from('WebPush: info\0'), ecdh.getPublicKey(), theirs]), 32);
  const key = Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: aes128gcm\0', 16));
  const d = createDecipheriv('aes-128-gcm', key, Buffer.from(hkdfSync('sha256', secret, salt, 'Content-Encoding: nonce\0', 12)));
  d.setAuthTag(rest.subarray(-16));
  const text = Buffer.concat([d.update(rest.subarray(0, -16)), d.final()]);
  return text.subarray(0, text.lastIndexOf(2)).toString();
}

export async function fakePush() {
  const devices = new Map();
  const it = { got: [], status: 201, devices };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const device = devices.get(req.url);
      const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(req.headers.authorization ?? '') ?? [];
      const [head, claims, sig] = (token ?? '..').split('.');
      const point = Buffer.from(k ?? '', 'base64url');
      const key = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(point.subarray(1, 33)), y: b64(point.subarray(33)) } });
      const { aud, exp } = JSON.parse(Buffer.from(claims, 'base64url'));
      if (!device || device.gone) { res.writeHead(410).end(); return; }
      if (k !== device.key || aud !== it.url || exp * 1000 < Date.now() || !verify('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url'))) { res.writeHead(403).end('bad signature'); return; }
      if (it.status !== 201) { res.writeHead(it.status).end('not now'); return; }
      it.got.push({ to: device.name, urgency: req.headers.urgency, ttl: Number(req.headers.ttl), ...JSON.parse(decrypt(Buffer.concat(chunks), device)) });
      res.writeHead(201).end();
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  it.url = `http://127.0.0.1:${server.address().port}`;
  /** A phone or browser that turns on notifications. `key` is the one of the home. */
  it.device = (name, key) => {
    const ecdh = createECDH('prime256v1');
    ecdh.generateKeys();
    const auth = randomBytes(16);
    const path = `/${b64(randomBytes(12))}`;
    devices.set(path, { name, key, ecdh, auth });
    return { id: b64(randomBytes(18)), name, kind: 'app', endpoint: it.url + path, p256dh: b64(ecdh.getPublicKey()), auth: b64(auth) };
  };
  it.close = () => new Promise((r) => { server.close(r); server.closeAllConnections(); });
  return it;
}
