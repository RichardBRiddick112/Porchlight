// Talking to a maker's own computers, outside the home.
import { UserError } from '../core/errors.js';

/**
 * Like `fetch`, but always gives up at some point and never follows a link by itself. Resolves to { status, headers, body, bytes }, with `body` read as JSON if it is.
 * @param {string} brand for the message when it can't be reached
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, string>, json?: any, form?: Record<string, string>, signal?: AbortSignal, timeout?: number }} [options]
 */
export async function cloud(brand, url, { method, headers = {}, json, form, signal, timeout = 20_000 } = {}) {
  const limit = AbortSignal.timeout(timeout);
  let res;
  let bytes;
  try {
    res = await fetch(url, {
      method: method ?? (json || form ? 'POST' : 'GET'), redirect: 'manual', signal: signal ? AbortSignal.any([signal, limit]) : limit,
      headers: { Accept: 'application/json', ...(json && { 'Content-Type': 'application/json' }), ...(form && { 'Content-Type': 'application/x-www-form-urlencoded' }), ...headers },
      ...(json && { body: JSON.stringify(json) }), ...(form && { body: new URLSearchParams(form).toString() }),
    });
    bytes = Buffer.from(await res.arrayBuffer());
  } catch { throw new UserError(`Couldn’t reach ${brand}. Check your internet connection, then try again.`, 'offline'); }
  let body = null;
  try { body = JSON.parse(bytes.toString('utf8')); } catch { /* a picture, or nothing */ }
  return { status: res.status, headers: res.headers, body, bytes };
}
