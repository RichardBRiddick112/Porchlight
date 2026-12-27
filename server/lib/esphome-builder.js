// Talks to ESPHome's Device Builder, which makes the software for a device. It's one WebSocket with numbered questions:
// { command, message_id, args } gets { message_id, result } or { message_id, error_code, details }.
import { UserError } from '../core/errors.js';
import { homeHost } from './net.js';
import { openSocket } from './socket.js';

const IDLE = 60_000;
const SLOW = 90_000; // checking a configuration loads all of ESPHome the first time
const AWAY = 'ESPHome isn’t answering. Check that its container is running.';

/** What the builder refuses, in this app's words. Its own sentence is used when it says something useful. */
function explain(code, details) {
  if (code === 'not_found') return 'That isn’t in ESPHome any more. Go back and look again.';
  if (code === 'already_exists') return 'ESPHome already has a device with that name.';
  if (code === 'precondition_failed') return 'Someone else changed this in the meantime. Open it again to see the newest version.';
  if (code === 'not_authenticated' || code === 'unauthorized') return 'ESPHome wants a name and password. Fill them in under Settings, ESPHome.';
  if (code === 'unknown_command') return 'This ESPHome is too old for that. Update it to the newest version.';
  return `ESPHome says: ${String(details || 'that didn’t work').replace(/\s+/g, ' ').slice(0, 300)}`;
}

/** @param saved gives { url, user, password } someone filled in, @param given asks for the same about the one next to this app, or null */
export function createBuilder({ saved, given }) {
  let link = null; // a promise of { ws, info, waiting }
  let idle;

  const placeOf = async (s) => (s?.url ? s : given());
  async function connect(place, own) {
    const url = new URL(place.url);
    // An address someone types has to be in the home. The one next to this app has a name only Docker knows.
    if (own) url.hostname = await homeHost(url.hostname);
    const waiting = new Map();
    let greet;
    const hello = new Promise((r) => { greet = r; });
    const ws = await openSocket(`${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}/ws`, {
      timeout: 6000,
      onMessage: (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        if (m.server_version && !m.message_id) { greet(m); return; }
        const w = waiting.get(m.message_id);
        if (!w) return;
        if (m.event) { w.heard?.(m); return; }
        waiting.delete(m.message_id);
        if (m.error_code) w.reject(Object.assign(new UserError(explain(m.error_code, m.details)), { reason: m.error_code })); else w.resolve(m.result);
      },
    });
    ws.on('close', () => { greet(null); for (const w of waiting.values()) w.reject(new UserError(AWAY, 'offline')); waiting.clear(); });
    let n = 0;
    const ask = (command, args = {}, heard = null) => new Promise((resolve, reject) => {
      if (ws.readyState !== 1) { reject(new UserError(AWAY, 'offline')); return; }
      const id = String(++n);
      const timer = setTimeout(() => { waiting.delete(id); reject(new UserError('ESPHome took too long to answer. Please try again.', 'offline')); }, SLOW);
      const end = (fn) => (v) => { clearTimeout(timer); fn(v); };
      waiting.set(id, { heard, resolve: end(resolve), reject: end(reject) });
      ws.send(JSON.stringify({ command, message_id: id, args }));
    });
    const late = setTimeout(() => greet(null), 6000);
    const info = await hello;
    clearTimeout(late);
    const fail = (code) => { ws.close(); throw new UserError(code === 'password' ? explain('unauthorized') : AWAY, code); };
    if (!info) fail('offline');
    if (info.requires_auth) await ask('auth/login', { username: place.user ?? '', password: place.password ?? '' }).catch(() => fail('password'));
    return { ws, info, ask, base: url.origin };
  }
  const close = (l) => l?.then(({ ws }) => ws.close(), () => {});

  async function open() {
    clearTimeout(idle);
    if (!link) {
      const own = saved();
      const mine = placeOf(own).then((place) => {
        if (!place?.url) throw new UserError('ESPHome isn’t installed yet. See Settings, ESPHome.', 'missing');
        return connect(place, Boolean(own?.url));
      });
      link = mine;
      mine.then(({ ws }) => ws.on('close', () => { if (link === mine) link = null; }), () => { if (link === mine) link = null; });
    }
    idle = setTimeout(() => { close(link); link = null; }, IDLE);
    idle.unref();
    try { return await link; } catch (e) { throw e instanceof UserError ? e : new UserError(AWAY, 'offline'); }
  }

  return {
    call: async (command, args) => (await open()).ask(command, JSON.parse(JSON.stringify(args ?? {}))),
    /** Everything that was said during a job that's over. ESPHome sends that line by line. */
    async log(job_id) {
      const lines = [];
      await (await open()).ask('firmware/follow_job', { job_id }, (m) => { if (m.event === 'output') lines.push(m.data); });
      return lines;
    },
    /** Whether it's there. With `place`, tries that one instead, and leaves the one in use alone. */
    async about(place) {
      const at = await placeOf(place ?? saved());
      const about = { url: at?.url ?? '' };
      if (!at?.url) return { ...about, state: 'missing' };
      try {
        const l = await (place ? connect(at, Boolean(place.url)) : open());
        if (place) l.ws.close();
        return { ...about, state: 'ready', version: l.info.esphome_version };
      } catch (e) { return { ...about, state: e.code === 'password' ? 'password' : 'offline' }; }
    },
    async download(token) {
      const { base } = await open();
      const res = await fetch(`${base}/api/firmware/download?token=${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new UserError('ESPHome couldn’t give the file. Make it again, then try once more.');
      return Buffer.from(await res.arrayBuffer());
    },
    reset() { close(link); link = null; },
    close() { clearTimeout(idle); close(link); link = null; },
  };
}
