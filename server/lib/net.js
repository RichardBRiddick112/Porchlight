import http from 'node:http';
import https from 'node:https';
import dgram from 'node:dgram';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { UserError } from '../core/errors.js';

const MAX_BODY = 4 * 1024 * 1024;

const ranges = new net.BlockList();
ranges.addSubnet('10.0.0.0', 8);
ranges.addSubnet('172.16.0.0', 12);
ranges.addSubnet('192.168.0.0', 16);
if (process.env.PORCHLIGHT_ALLOW_LOOPBACK === '1') ranges.addSubnet('127.0.0.0', 8);
export const isPrivate = (ip) => net.isIPv4(ip) && ranges.check(ip);

/** Accepts what people paste ("http://192.168.1.20/") and refuses anything outside the home network. */
export async function homeHost(input) {
  const host = String(input ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/:].*$/, '');
  if (!/^[\w.-]+$/.test(host)) throw new UserError("That address doesn't look right. It should look like 192.168.1.20.");
  let ip = host;
  if (!net.isIP(host)) {
    try { ip = (await lookup(host, { family: 4 })).address; } catch { throw new UserError(`Couldn't find "${host}" on your network. Try its number address, like 192.168.1.20.`); }
  }
  if (!isPrivate(ip)) throw new UserError('That address is not on your home network.');
  return host;
}

export class HttpError extends Error {
  constructor(status, body) { super(`HTTP ${status}`); this.status = status; this.body = body; }
}

/**
 * Small HTTP client for talking to devices. Home gadgets use self-signed certificates, so HTTPS is not verified here;
 * only ever use it for addresses inside the home. Redirects are not followed.
 * Resolves to the text of the answer, or with `raw` to { status, headers, body }. An error status rejects with `error.status`.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, any>, body?: any, timeout?: number, raw?: boolean }} [options] an object as `body` is sent as JSON
 * @returns {Promise<any>}
 */
export function request(url, { method = 'GET', headers = {}, body, timeout = 5000, raw = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const payload = body === undefined ? undefined : Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body);
    const h = { ...headers };
    if (payload !== undefined) {
      h['Content-Length'] = Buffer.byteLength(payload);
      if (typeof body === 'object' && !Buffer.isBuffer(body)) h['Content-Type'] ??= 'application/json';
    }
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(u, { method, headers: h, agent: false, rejectUnauthorized: false }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > MAX_BODY) req.destroy(new Error('Response too large'));
        else chunks.push(c);
      });
      res.on('error', reject);
      res.on('end', () => {
        clearTimeout(timer);
        const data = Buffer.concat(chunks);
        if (raw) return resolve({ status: res.statusCode, headers: res.headers, body: data });
        const s = data.toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) return reject(Object.assign(new HttpError(res.statusCode, s), { headers: res.headers }));
        resolve(s);
      });
    });
    const timer = setTimeout(() => req.destroy(new Error('Timed out')), timeout);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end(payload);
  });
}

/**
 * Like `request`, for answers in JSON.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, any>, body?: any, timeout?: number }} [options]
 * @returns {Promise<any>}
 */
export const getJson = async (url, options) => JSON.parse(await request(url, options));

/**
 * Knocks on one port. `closed` means something is at that address, but doesn't listen there; `silent` that nothing answered at all.
 * @returns {Promise<'open' | 'closed' | 'silent'>}
 */
export function knock(host, port, timeout = 700) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (what) => { s.destroy(); resolve(what); };
    s.setTimeout(timeout, () => done('silent'));
    s.once('connect', () => done('open'));
    s.once('error', (e) => done(/** @type {any} */ (e).code === 'ECONNREFUSED' ? 'closed' : 'silent'));
  });
}
export const portOpen = async (host, port, timeout) => await knock(host, port, timeout) === 'open';

/**
 * Wakes a sleeping device by its hardware (MAC) address.
 * @param {string} mac
 * @param {string} [host] its network address, which helps the signal get there
 * @returns {Promise<void>}
 */
export function wakeOnLan(mac, host) {
  const bytes = Buffer.from(String(mac).replace(/[^0-9a-f]/gi, ''), 'hex');
  if (bytes.length !== 6) return Promise.reject(new Error('Bad hardware address'));
  const packet = Buffer.concat([Buffer.alloc(6, 0xff), ...Array(16).fill(bytes)]);
  const targets = ['255.255.255.255'];
  if (net.isIPv4(host)) targets.push(host.replace(/\d+$/, '255'), host);
  return new Promise((resolve) => {
    const s = dgram.createSocket('udp4');
    s.on('error', () => { s.close(); resolve(); });
    s.bind(() => {
      s.setBroadcast(true);
      let left = targets.length;
      for (const t of targets) s.send(packet, 9, t, () => { if (--left === 0) { s.close(); resolve(); } });
    });
  });
}

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
export const unescapeXml = (s = '') => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, e) => {
  if (e[0] !== '#') return entities[e] ?? all;
  const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
export const escapeXml = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c]);
/** First value of a simple XML element. Enough for the small documents devices send. */
export const xmlValue = (xml, tag) => {
  const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`).exec(xml);
  return m ? unescapeXml(m[1].trim()) : undefined;
};
