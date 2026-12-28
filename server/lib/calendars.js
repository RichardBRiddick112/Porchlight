// Fetches calendars from addresses that people type.
import { UserError } from '../core/errors.js';
import { cloud } from './cloud.js';
import { homeHost, request } from './net.js';

const DAY = 86_400_000;
/** How much of a calendar the app keeps: enough to look at last month, and a year ahead. */
export const SPAN = { before: 70 * DAY, after: 405 * DAY };
const MOST_JUMPS = 5;

/** Whether a password that was meant for one address may also go to another. iCloud sends everyone on to a computer of their own. */
const together = (a, b) => a.host === b.host || (a.protocol === 'https:' && b.protocol === 'https:' && [a, b].every((u) => u.hostname.endsWith('.icloud.com')));

/**
 * Opens an address, and follows it when it moved. Outside the home that's only over https with a certificate that's right, so nobody can use
 * a link to reach into the home network. A server in the home itself is only for who may set up the home.
 * @param {string} link
 * @param {{ inside?: boolean, method?: string, headers?: Record<string, string>, body?: string }} [options]
 * @returns {Promise<{ status: number, headers: Record<string, string>, bytes: Buffer, url: string }>}
 */
export async function openLink(link, { inside = false, method = 'GET', headers = {}, body } = {}) {
  let url;
  try { url = new URL(String(link).trim().replace(/^webcals?:\/\//i, 'https://')); } catch { throw new UserError('Please paste the whole link. It starts with https://.'); }
  const first = url;
  for (let jump = 0; jump <= MOST_JUMPS; jump++) {
    if (!['http:', 'https:'].includes(url.protocol)) throw new UserError('Please paste the whole link. It starts with https://.');
    const { Authorization, ...rest } = headers;
    const send = Authorization && together(first, url) ? headers : rest;
    const home = inside && await homeHost(url.hostname).then(() => true, () => false);
    if (!home && url.protocol !== 'https:') throw new UserError(inside ? 'That link isn’t safe to use outside your home. Use one that starts with https://.' : 'The link should start with https://.');
    let res;
    if (home) {
      try { const r = await request(url.href, { method, headers: send, body, timeout: 20_000, raw: true }); res = { status: r.status, headers: r.headers, bytes: r.body }; } catch { throw new UserError(`${url.hostname} didn’t answer. Check that it’s switched on.`, 'offline'); }
    } else {
      const r = await cloud(url.hostname, url.href, { method, headers: send, body });
      res = { status: r.status, headers: Object.fromEntries(r.headers), bytes: r.bytes };
    }
    if (![301, 302, 303, 307, 308].includes(res.status) || !res.headers.location) return { ...res, url: url.href };
    url = new URL(res.headers.location, url);
  }
  throw new UserError('That link keeps sending the app somewhere else. Copy it again from your calendar.');
}
