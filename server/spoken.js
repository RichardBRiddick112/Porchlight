// Answers that a speaker in the home fetches and plays. Each has an address nobody can guess, works for a minute, and only at home.
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { UserError } from './core/errors.js';
import { atHome } from './lib/certificate.js';
import { isThisComputer } from './homes.js';

const LASTS = 60_000;
const SLOWEST = 15_000; // for a device to start fetching
const TYPES = { flac: 'audio/flac', wav: 'audio/wav' };
const area = (ip) => ip.split('.').slice(0, 3).join('.');

export class Spoken {
  /** @param port where the plain address of this home is */
  constructor({ store, port }) {
    Object.assign(this, { store, port });
    this.files = new Map(); // address -> { bytes, type, fetched, timers }
  }

  /**
   * The address at which a device finds this home. Inside Docker the app only sees Docker's own addresses, so then it's one an owner used.
   * @param at.host the device. @param at.local this end of the connection with it
   */
  base({ host = '', local = '' }) {
    const mine = local.replace(/^::ffff:/, '');
    if (isIP(mine) === 4 && isIP(host) === 4 && area(mine) === area(host)) return `http://${mine}:${this.port()}`;
    const { home, addresses } = this.store.data;
    const known = [home.address, ...addresses].filter((a) => { try { return a?.startsWith('http:') && !isThisComputer(a) && atHome(new URL(a).hostname); } catch { return false; } });
    const score = (a) => { const name = new URL(a).hostname; return isIP(name) ? (area(name) === area(host) ? 2 : 1) : 0; };
    const [best] = known.sort((a, b) => score(b) - score(a));
    if (!best) throw new UserError('The device has to fetch the answer from Porchlight, but Porchlight doesn’t know its own address yet. On your phone, open Porchlight at its address in your home, such as http://192.168.1.20:8300, and sign in as the owner. Then try again.');
    return new URL(best).origin;
  }

  /** @param type "flac" or "wav" */
  handOut(bytes, type, at) {
    const base = this.base(at);
    const path = `/spoken/${randomBytes(18).toString('base64url')}.${type}`;
    let got;
    const fetched = new Promise((r) => { got = r; });
    const timers = [setTimeout(() => got(false), SLOWEST), setTimeout(() => this.files.delete(path), LASTS)];
    timers.forEach((t) => t.unref());
    this.files.set(path, { bytes, type: TYPES[type], got });
    return { url: base + path, fetched };
  }

  answer(req, res, path) {
    const file = this.files.get(path);
    if (!file || !['GET', 'HEAD'].includes(req.method)) { res.writeHead(404).end(); return; }
    if (req.method === 'GET') file.got(true);
    res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.bytes.length, 'Cache-Control': 'no-store' }).end(req.method === 'HEAD' ? undefined : file.bytes);
  }
}
