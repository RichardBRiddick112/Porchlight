import { X509Certificate, createPrivateKey } from 'node:crypto';
import tls from 'node:tls';
import { UserError } from '../core/errors.js';

// LEAP is what Lutron's hubs speak: lines of JSON over an encrypted connection, for those who hold a key from pairing.
const PORT = 8081;

/** The number at the end of an address like /zone/12. */
export const idOf = (thing) => /\/(\d+)/.exec(thing?.href ?? '')?.[1];

/** Sorts out which chosen file is which by looking inside, so their names and order don't matter. */
export function readKeys(files) {
  const all = (Array.isArray(files) ? files : [files]).join('\n');
  const key = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]+?-----END [A-Z ]*PRIVATE KEY-----/.exec(all)?.[0];
  const certs = all.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g) ?? [];
  if (!key || certs.length < 2) throw new UserError('Choose all three files from pairing together.');
  let own;
  try { const secret = createPrivateKey(key); own = certs.find((c) => new X509Certificate(c).checkPrivateKey(secret)); } catch { throw new UserError('One of those files is damaged. Pair again to get new ones.'); }
  const ca = certs.filter((c) => c !== own);
  if (!own || !ca.length) throw new UserError('Those files don’t belong together. Choose the three files that were made at the same time.');
  return { ca, cert: own, key };
}

/** One lasting encrypted connection. Every question carries a tag, and news about a subscription repeats its tag. */
export function openLeap({ host, port = PORT, ca, cert, key }, onNews) {
  return new Promise((resolve, reject) => {
    // The processor's certificate is checked against the one from pairing. It names the processor, not its address, so the address isn't compared.
    const socket = tls.connect({ host, port, ca, cert, key, minVersion: 'TLSv1.2', checkServerIdentity: () => undefined });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 8000);
    const waiting = new Map();
    let tag = 0;
    let buffer = '';
    socket.setEncoding('utf8');
    let why = new Error('Connection lost');
    socket.on('error', (e) => { why = e; reject(e); });
    const done = new Promise((r) => {
      socket.once('close', () => {
        clearTimeout(timer);
        reject(new Error('Connection closed'));
        for (const w of waiting.values()) w.fail(why);
        r();
      });
    });
    socket.on('data', (chunk) => {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop();
      if (buffer.length > 4_000_000) { socket.destroy(); return; }
      for (const l of lines) {
        let m;
        try { m = JSON.parse(l); } catch { continue; }
        const w = waiting.get(m?.Header?.ClientTag);
        if (w) { waiting.delete(m.Header.ClientTag); w.answer(m); }
        if (m?.Body) onNews(m.Body);
      }
    });
    const ask = (type, url, body) => new Promise((yes, no) => {
      if (socket.destroyed) { no(new Error('Connection lost')); return; }
      const id = `porchlight-${tag += 1}`;
      const late = setTimeout(() => { waiting.delete(id); no(new Error(`No answer to ${url}`)); }, 10_000);
      waiting.set(id, {
        fail: (e) => { clearTimeout(late); no(e); },
        answer: (m) => {
          clearTimeout(late);
          const status = String(m.Header.StatusCode ?? '');
          if (status.startsWith('2')) yes(m.Body ?? {}); else no(new Error(`${status || 'No status'} for ${url}`));
        },
      });
      socket.write(`${JSON.stringify({ CommuniqueType: type, Header: { ClientTag: id, Url: url }, ...(body ? { Body: body } : {}) })}\r\n`);
    });
    socket.once('secureConnect', () => {
      clearTimeout(timer);
      resolve({ done, close: () => socket.destroy(), read: (url) => ask('ReadRequest', url), subscribe: (url) => ask('SubscribeRequest', url), send: (url, body) => ask('CreateRequest', url, body) });
    });
  });
}
