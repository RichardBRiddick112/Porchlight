// Talking to a maker's own computers, outside the home.
import { UserError } from '../core/errors.js';

const MOST = 40 * 1024 * 1024;

/**
 * Like `fetch`, but always gives up at some point and never follows a link by itself. Resolves to { status, headers, body, bytes }, with `body` read as JSON if it is.
 * @param {string} brand for the message when it can't be reached
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, json?: any, form?: Record<string, string>, body?: string, signal?: AbortSignal, timeout?: number }} [options]
 */
export async function cloud(brand, url, { method, headers = {}, json, form, body: raw, signal, timeout = 20_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  let res;
  let bytes;
  try {
    res = await fetch(url, {
      method: method ?? (json || form || raw ? 'POST' : 'GET'), redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit]) : limit,
      headers: { Accept: 'application/json', ...(json && { 'Content-Type': 'application/json' }), ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers },
      ...(json && { body: JSON.stringify(json) }), ...(form && { body: new URLSearchParams(form).toString() }), ...(raw && { body: raw }),
    });
    const chunks = [];
    let size = 0;
    for await (const c of res.body ?? []) { size += c.length; if (size > MOST) throw new Error('Too big'); chunks.push(c); }
    bytes = Buffer.concat(chunks);
  } catch { throw new UserError(`Couldn’t reach ${brand}. Check your internet connection, then try again.`, 'offline'); }
  let body = null;
  try { body = JSON.parse(bytes.toString('utf8')); } catch { /* a picture, or nothing */ }
  return { status: res.status, headers: res.headers, body, bytes };
}
