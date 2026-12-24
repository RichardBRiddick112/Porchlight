// The two local languages TP-Link devices speak: the original one on port 9999, and the newer encrypted "KLAP".
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';
import { UserError } from '../core/errors.js';
import { request } from './net.js';

export function scramble(data) {
  let key = 171;
  return Buffer.from(data.map((b) => { key ^= b; return key; }));
}
export function unscramble(data) {
  let key = 171;
  return Buffer.from(data.map((b) => { const out = key ^ b; key = b; return out; }));
}

export function legacyRequest({ host, port = 9999 }, payload, timeout = 4000) {
  return new Promise((resolve, reject) => {
    const s = net.connect({ host, port });
    const chunks = [];
    const timer = setTimeout(() => s.destroy(new Error('Timed out')), timeout);
    s.once('error', (e) => { clearTimeout(timer); reject(e); });
    s.once('close', () => { clearTimeout(timer); reject(new Error('Connection closed')); });
    s.once('connect', () => {
      const body = scramble(Buffer.from(JSON.stringify(payload)));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(body.length);
      s.write(Buffer.concat([head, body]));
    });
    s.on('data', (c) => {
      chunks.push(c);
      const all = Buffer.concat(chunks);
      if (all.length < 4 || all.length < 4 + all.readUInt32BE(0)) return;
      clearTimeout(timer);
      try { resolve(JSON.parse(unscramble(all.subarray(4, 4 + all.readUInt32BE(0))))); } catch (e) { reject(e); }
      s.destroy();
    });
  });
}

const hash = (type, ...parts) => createHash(type).update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const versions = [
  { id: 2, auth: (u, p) => hash('sha256', hash('sha1', u), hash('sha1', p)), one: (l, r, a) => hash('sha256', l, r, a), two: (l, r, a) => hash('sha256', r, l, a) },
  { id: 1, auth: (u, p) => hash('md5', hash('md5', u), hash('md5', p)), one: (l, r, a) => hash('sha256', l, a), two: (l, r, a) => hash('sha256', r, a) },
];
const web = (c) => `http://${c.host}${c.port ? `:${c.port}` : ''}/app`;

export async function speaksKlap(config, timeout) {
  const r = await request(`${web(config)}/handshake1`, { method: 'POST', body: randomBytes(16), raw: true, timeout });
  return r.status === 200 && r.body.length === 48;
}

export class KlapSession {
  constructor(config) { this.config = config; this.queue = Promise.resolve(); }

  async handshake() {
    const { email = '', password = '' } = this.config;
    const local = randomBytes(16);
    const first = await request(`${web(this.config)}/handshake1`, { method: 'POST', body: local, raw: true });
    if (first.status !== 200 || first.body.length !== 48) throw new Error('Unexpected handshake reply');
    const remote = first.body.subarray(0, 16);
    const proof = first.body.subarray(16);
    const cookies = (first.headers['set-cookie'] ?? []).join(';');
    this.cookie = /TP_SESSIONID=[^;]+/.exec(cookies)?.[0] ?? '';
    const lifetime = Number(/TIMEOUT=(\d+)/.exec(cookies)?.[1] ?? 86400);
    // A device that was never linked to an account has an empty login.
    const match = [[email, password], ['', '']]
      .flatMap(([u, p]) => versions.map((v) => ({ v, auth: v.auth(u, p) })))
      .find(({ v, auth }) => timingSafeEqual(v.one(local, remote, auth), proof));
    if (!match) {
      throw new UserError(email
        ? "That TP-Link email or password didn't work. Use the same ones as in the Kasa or Tapo app. Capital letters matter, even in the email."
        : 'This device needs your TP-Link account, the one you use in the Kasa or Tapo app.', 'password');
    }
    const second = await request(`${web(this.config)}/handshake2`, { method: 'POST', body: match.v.two(local, remote, match.auth), headers: { Cookie: this.cookie }, raw: true });
    if (second.status !== 200) throw new Error(`Handshake refused (${second.status})`);
    const mix = (label) => hash('sha256', label, local, remote, match.auth);
    this.key = mix('lsk').subarray(0, 16);
    const iv = mix('iv');
    this.iv = iv.subarray(0, 12);
    this.seq = iv.readInt32BE(28);
    this.sig = mix('ldk').subarray(0, 28);
    this.expires = Date.now() + Math.max(60, lifetime - 1200) * 1000;
  }

  send(payload) {
    const job = this.queue.then(async () => {
      for (let attempt = 0; ; attempt++) {
        if (!this.key || Date.now() > this.expires) await this.handshake();
        this.seq = (this.seq + 1) | 0;
        const n = Buffer.alloc(4);
        n.writeInt32BE(this.seq);
        const iv = Buffer.concat([this.iv, n]);
        const c = createCipheriv('aes-128-cbc', this.key, iv);
        const secret = Buffer.concat([c.update(JSON.stringify(payload)), c.final()]);
        const r = await request(`${web(this.config)}/request?seq=${this.seq}`, { method: 'POST', body: Buffer.concat([hash('sha256', this.sig, n, secret), secret]), headers: { Cookie: this.cookie }, raw: true });
        if (r.status === 200) {
          const d = createDecipheriv('aes-128-cbc', this.key, iv);
          return JSON.parse(Buffer.concat([d.update(r.body.subarray(32)), d.final()]));
        }
        this.key = null; // the device dropped our session, so sign in again once
        if (attempt) throw new Error(`Request refused (${r.status})`);
      }
    });
    this.queue = job.catch(() => {});
    return job;
  }
}
