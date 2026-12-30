/*
UniFi Protect
Version 1.0.1

For UniFi doorbells, such as the G4 Doorbell, G4 Doorbell Pro, G6 Entry and Doorbell Lite, and all other cameras in UniFi Protect. Shows who’s at the door, and can start automations when someone rings. Everything stays inside your home.

## How to connect
1. You need Protect 6.0 or newer on your UniFi console, such as a Dream Machine, Cloud Gateway or Network Video Recorder.
2. Open your console’s own page or unifi.ui.com, and go to Settings, Control Plane, Integrations. Choose “Create API Key”, give it a name such as Porchlight, and copy the key. It’s only shown once.
3. Type the console’s address and the key here. The address is often your router’s, such as 192.168.1.1.

## Good to know
- Every camera in Protect shows up, also ones you add later. Give each one its room, and hide the ones you don’t need.
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- For live video, the app switches on sharing (RTSPS) for a camera the first time someone watches it. You can see that in Protect, in the camera’s settings under Advanced.
- If you only see one picture a second, the camera records in H.265, which many phones can’t play. In Protect, under the camera’s settings, set the encoding to Standard.
- Talking isn’t possible from here. UniFi only takes a kind of sound this app can’t make yet. Use the Protect app for that.
- The key can do more than looking, so keep it to yourself. Remove it on the same page to shut this app out.
- Give the console a fixed address, so it stays reachable.
- This was tested against a simulated console, not a real one.

## Version history
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { keepOpen } from '../server/lib/http-stream.js';
import { request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { openRtsp } from '../server/lib/rtsp.js';
import { openSocket } from '../server/lib/socket.js';

const REFUSED = 'The console refused the key. Make a new one under Settings, Control Plane, Integrations, and copy all of it.';
const API = '/proxy/protect/integration/v1';
const SIGN_OF_LIFE = 30_000;

const at = (c) => `${c.host}${c.port ? `:${c.port}` : ''}${API}`;

async function call(c, path, { method = 'GET', body, picture = false, timeout = 8000 } = {}) {
  const r = await request(`https://${at(c)}${path}`, { method, body, raw: true, timeout, headers: { 'X-API-KEY': c.key, Accept: picture ? 'image/jpeg' : 'application/json', ...(body && { 'Content-Type': 'application/json' }) } });
  if (r.status === 401 || r.status === 403) throw new UserError(REFUSED, 'password');
  if (r.status !== 200) throw Object.assign(new Error(`The console answered ${path} with ${r.status}`), { status: r.status });
  if (picture) return r.body;
  try { return JSON.parse(r.body.toString('utf8')); } catch { throw Object.assign(new Error('The console sent something odd'), { status: 0 }); }
}

const SMART = { person: 'person', face: 'person', vehicle: 'vehicle', licensePlate: 'vehicle', animal: 'animal' };
const isDoorbell = (camera) => /doorbell|entry/i.test(`${camera.type ?? ''} ${camera.name ?? ''}`) || Boolean(camera.lcdMessage && Object.keys(camera.lcdMessage).length) || Boolean(camera.hasPackageCamera);

export default {
  type: 'unifi-protect', name: 'UniFi Protect', category: 'cameras', ports: [443],
  blurb: 'All your UniFi cameras and doorbells, and automations when someone rings or walks by.',
  note: 'You need a key from your UniFi console, under Settings, Control Plane, Integrations.',
  fields: [
    { key: 'host', label: 'Console address', type: 'address', required: true, placeholder: '192.168.1.1' },
    { key: 'key', label: 'API key', type: 'password', required: true },
  ],

  async probe({ host, port }) {
    const about = JSON.parse(await request(`https://${host}:${port}/api/system`, { timeout: 2000 }));
    if (!about?.hardware?.shortname) return null;
    const r = await request(`https://${host}:${port}${API}/meta/info`, { raw: true, timeout: 2000 });
    return r.status === 401 ? { uid: '', name: about.name ? `UniFi Protect, ${about.name}` : 'UniFi Protect', config: { host }, ask: ['key'] } : null;
  },

  async setup(input) {
    const c = { host: input.host, port: input.port, key: input.key.trim() };
    let nvr;
    let cameras;
    try { [nvr, cameras] = [await call(c, '/nvrs'), await call(c, '/cameras')]; } catch (e) {
      if (e.status !== undefined) throw new UserError('Something answered at that address, but without UniFi Protect. Check that it’s the console that runs Protect, and that Protect is version 6.0 or newer.');
      throw e;
    }
    if (!Array.isArray(cameras) || !cameras.length) throw new UserError('There are no cameras in Protect yet. Add them there first, then try again.');
    return { uid: String(nvr?.id ?? ''), name: 'UniFi Protect', config: { ...c, rtsp: input.rtsp } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const ask = (path, options) => guard.run(() => call(config, path, options));
    const cameras = new Map(); // id -> what the console says about it
    const bells = new Set(config.bells ?? []); // cameras that rang once, whatever they're called
    const feeds = new Map(); // "id quality" -> its picture

    const show = () => ctx.setDevices([...cameras.values()].map((c) => ({ nativeId: c.id, name: c.name || c.type || 'Camera', kind: 'camera', caps: [], model: c.type ?? 'UniFi camera',
      meta: { video: true, sharp: true, talk: false, ...((bells.has(c.id) || isDoorbell(c)) && { doorbell: true }) } })));

    /** Where a camera's video is. Someone has to switch that on first, so the app does. */
    async function streamOf(id, wanted) {
      let have = await ask(`/cameras/${id}/rtsps-stream`);
      if (!have?.[wanted]) {
        const made = await ask(`/cameras/${id}/rtsps-stream`, { method: 'POST', body: { qualities: [wanted] } }).catch((e) => { if (e.status === undefined) throw e; return null; });
        have = { ...have, ...made };
      }
      const address = have[wanted] ?? have.high ?? have.medium ?? have.low;
      if (!address) throw new Error('This camera doesn’t share its video');
      const u = new URL(address.replace(/^rtsps/, 'https')); // so its parts can be told apart
      return { host: config.host, port: config.rtsp ?? Number(u.port || 7441), path: u.pathname, secure: true };
    }
    function feed(id, quality) {
      const key = `${id} ${quality}`;
      if (!feeds.has(key)) {
        feeds.set(key, quality === 'stills' ? stillsFeed(() => ask(`/cameras/${id}/snapshot`, { picture: true, timeout: 10_000 }))
          : videoFeed(async (onPicture) => openRtsp({ ...await streamOf(id, quality === 'sharp' ? 'high' : 'medium'), onPicture })));
      }
      return feeds.get(key);
    }

    const rung = new Set(); // rings already told about
    const going = new Map(); // events that aren't over yet, because an update only says what changed
    function onEvent({ item: news }) {
      if (!news?.id) return;
      const item = { ...going.get(news.id), ...news };
      if (item.end) going.delete(item.id); else going.set(item.id, item);
      if (going.size > 200) going.delete(going.keys().next().value);
      if (!cameras.has(item.device)) return;
      const { device: id, type } = item;
      const over = Boolean(item.end);
      if (type === 'ring') {
        if (!bells.has(id)) { bells.add(id); ctx.saveConfig({ bells: [...bells] }); show(); }
        if (!rung.has(item.id)) { rung.add(item.id); seen.report(id, 'visitor', true, { brief: true }); }
        if (over) rung.delete(item.id);
      } else if (type === 'motion') seen.report(id, 'motion', !over);
      else if (/^smartDetect(Zone|Line|LoiterZone)$/.test(type)) {
        if (type === 'smartDetectLine' && !over) seen.report(id, 'line', true, { brief: true });
        for (const what of new Set((item.smartDetectTypes ?? []).map((t) => SMART[t]).filter(Boolean))) seen.report(id, what, !over);
      }
    }

    let follow = null;
    let closed = false;
    const listen = () => keepOpen(async () => {
      if (guard.refused) throw new Error('The key isn’t right yet');
      let alive = true;
      const ws = await openSocket(`wss://${at(config)}/subscribe/events`, { headers: { 'X-API-KEY': config.key }, onMessage(raw) { try { onEvent(JSON.parse(raw)); } catch { /* not for us */ } } });
      ws.on('pong', () => { alive = true; });
      const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, SIGN_OF_LIFE);
      const done = new Promise((resolve) => { ws.once('close', () => { clearInterval(beat); resolve(); }); });
      return { done, close() { clearInterval(beat); ws.terminate(); } };
    }, { onEnd: () => seen.clear(), onFail: (e) => ctx.log('no news from the console:', e.message) });

    let shown = '';
    const poll = poller(ctx, async () => {
      const list = await ask('/cameras');
      if (closed) return;
      cameras.clear();
      for (const c of list) cameras.set(c.id, c);
      const now = JSON.stringify(list.map((c) => [c.id, c.name, c.type, isDoorbell(c)]));
      if (now !== shown) { shown = now; show(); }
      for (const c of list) {
        const smart = c.featureFlags?.smartDetectTypes ?? [];
        seen.offers(c.id, [...(bells.has(c.id) || isDoorbell(c) ? ['visitor'] : []), 'motion', ...new Set(smart.map((t) => SMART[t]).filter(Boolean))]);
      }
      follow ??= listen();
    }, { every: 60_000 });

    return {
      async command() {},
      watch: (nativeId, quality, viewer) => guard.watch(feed(nativeId, quality), viewer),
      close() { closed = true; poll.close(); follow?.close(); seen.close(); for (const f of feeds.values()) f.close(); },
    };
  },
};
