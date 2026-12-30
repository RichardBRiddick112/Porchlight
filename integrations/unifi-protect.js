/*
UniFi Protect
Version 1.1.0

For UniFi doorbells, such as the G4 Doorbell, G4 Doorbell Pro, G6 Entry and Doorbell Lite, and all other cameras in UniFi Protect. Shows who’s at the door, lets you talk to them, and can start automations when someone rings. Protect’s floodlights, sensors and sirens come along. Everything stays inside your home.

## How to connect
1. You need Protect 6.0 or newer on your UniFi console, such as a Dream Machine, Cloud Gateway or Network Video Recorder.
2. Open your console’s own page or unifi.ui.com, and go to Settings, Control Plane, Integrations. Choose “Create API Key”, give it a name such as Porchlight, and copy the key. It’s only shown once.
3. Type the console’s address and the key here. The address is often your router’s, such as 192.168.1.1.

## Good to know
- Every camera in Protect shows up, also ones you add later. Give each one its room, and hide the ones you don’t need.
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- For live video, the app switches on sharing (RTSPS) for a camera the first time someone watches it. You can see that in Protect, in the camera’s settings under Advanced.
- If you only see one picture a second, the camera records in H.265, which many phones can’t play. In Protect, under the camera’s settings, set the encoding to Standard.
- You can talk through every camera with a speaker. Your voice goes straight to the address UniFi gives for that camera, over UDP port 7004. If they can’t hear you, a firewall between this app and your cameras may be in the way.
- If you can speak but not hear, the camera’s microphone is off in Protect, or it sends its sound as AAC, which this app can’t play yet.
- A camera that turns (PTZ) can go to its home view and the views saved in Protect, also in an automation. UniFi doesn’t tell other apps which views there are or what they’re called, so you see nine numbers, and steering by hand isn’t possible.
- A floodlight has six levels. Switching it off here doesn’t stop it from coming on when it sees movement. You set that in Protect.
- A sensor shows what it’s set up for in Protect: open or closed, movement, water, temperature, humidity and light.
- Sensors that listen for alarms report smoke for two minutes each time they hear one. That’s extra: keep relying on the smoke alarms themselves, and on Protect.
- Choose Alarm on a siren and it sounds for 30 seconds, the longest UniFi allows. Stop ends it sooner. It never sounds along when someone switches everything on.
- Chimes, relays and alarm hubs don’t show up here. A relay may open a door, and this app can’t tell.
- The key can do more than looking, so keep it to yourself. Remove it on the same page to shut this app out.
- Give the console a fixed address, so it stays reachable.
- This was tested against a simulated console, not a real one.

## Version history
- 1.1.0 (2026-12-30): Talk and listen through cameras, go to saved views, and Protect’s floodlights, sensors and sirens. A camera that lost its connection says so.
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { doorTalk } from '../server/lib/door-talk.js';
import { keepOpen } from '../server/lib/http-stream.js';
import { request } from '../server/lib/net.js';
import { opusEar, opusMouth } from '../server/lib/opus-talk.js';
import { poller } from '../server/lib/poll.js';
import { openRtsp } from '../server/lib/rtsp.js';
import { openSocket } from '../server/lib/socket.js';

const REFUSED = 'The console refused the key. Make a new one under Settings, Control Plane, Integrations, and copy all of it.';
const API = '/proxy/protect/integration/v1';
const SIGN_OF_LIFE = 30_000;
const TALK_PORT = 7004;
const LEVELS = 6; // of a floodlight
const ALARM = 2 * 60_000; // how long an alarm counts after a sensor heard it, because nobody says when it's over
const ALARMS = { smoke: 'smoke', CO: 'carbonMonoxide' };
const LISTS = ['cameras', 'lights', 'sensors', 'sirens'];
const VIEWS = [{ id: 'preset:-1', name: 'Go to home view' }, ...Array.from({ length: 9 }, (_, slot) => ({ id: `preset:${slot}`, name: `Go to view ${slot + 1}` }))];
const SIREN = [{ id: 'play', name: 'Alarm' }, { id: 'stop', name: 'Stop' }];

const at = (c) => `${c.host}${c.port ? `:${c.port}` : ''}${API}`;

async function call(c, path, { method = 'GET', body, picture = false, timeout = 8000 } = {}) {
  const r = await request(`https://${at(c)}${path}`, { method, body, raw: true, timeout, headers: { 'X-API-KEY': c.key, Accept: picture ? 'image/jpeg' : 'application/json', ...(body && { 'Content-Type': 'application/json' }) } });
  if (r.status === 401 || r.status === 403) throw new UserError(REFUSED, 'password');
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`The console answered ${path} with ${r.status}`), { status: r.status });
  if (picture) return r.body;
  if (!r.body.length) return null;
  try { return JSON.parse(r.body.toString('utf8')); } catch { throw Object.assign(new Error('The console sent something odd'), { status: 0 }); }
}

const SMART = { person: 'person', face: 'person', vehicle: 'vehicle', licensePlate: 'vehicle', animal: 'animal' };
const isDoorbell = (camera) => /doorbell|entry/i.test(`${camera.type ?? ''} ${camera.name ?? ''}`) || Boolean(camera.lcdMessage && Object.keys(camera.lcdMessage).length) || Boolean(camera.hasPackageCamera);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
/** An update only holds what changed, also inside its parts. */
const merge = (old, news) => ({ ...old, ...Object.fromEntries(Object.entries(news).map(([k, v]) => [k, isPlain(v) && isPlain(old?.[k]) ? merge(old[k], v) : v])) });

const forLeaks = (s) => s.mountType === 'leak';
const hearsAlarms = (s) => !forLeaks(s) && Boolean(s.alarmSettings?.isEnabled || s.featureFlags?.smoke);
/** What a sensor says, with only what it's set up for. Next to water, it doesn't look at anything else. */
function readings(s) {
  const number = (what) => (!forLeaks(s) && s[`${what}Settings`]?.isEnabled !== false ? s.stats?.[what]?.value ?? undefined : undefined);
  const water = forLeaks(s) || Boolean((s.featureFlags?.waterLeak ?? s.featureFlags?.water_leak) && (s.leakSettings?.isInternalEnabled || s.leakSettings?.isExternalEnabled));
  return {
    contact: ['door', 'window', 'garage'].includes(s.mountType) && typeof s.isOpened === 'boolean' ? !s.isOpened : undefined,
    motion: !forLeaks(s) && s.motionSettings?.isEnabled ? Boolean(s.isMotionDetected) : undefined,
    leak: water ? Boolean(s.leakDetectedAt ?? s.externalLeakDetectedAt) : undefined,
    temperature: number('temperature'), humidity: number('humidity'), value: number('light'),
    tamper: s.tamperingDetectedAt === undefined ? undefined : Boolean(s.tamperingDetectedAt),
    battery: s.wirelessConnectionState?.batteryStatus?.percentage ?? s.batteryStatus?.percentage ?? undefined,
  };
}

export default {
  type: 'unifi-protect', name: 'UniFi Protect', category: 'cameras', ports: [443],
  blurb: 'Cameras and doorbells: see who’s there, talk, and react when someone rings. Also lights, sensors and sirens.',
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
    let sensors;
    try { [nvr, cameras, sensors] = [await call(c, '/nvrs'), await call(c, '/cameras'), await call(c, '/sensors').catch(() => [])]; } catch (e) {
      if (e.status !== undefined) throw new UserError('Something answered at that address, but without UniFi Protect. Check that it’s the console that runs Protect, and that Protect is version 6.0 or newer.');
      throw e;
    }
    if (!Array.isArray(cameras) || (!cameras.length && !sensors?.length)) throw new UserError('There are no cameras in Protect yet. Add them there first, then try again.');
    return { uid: String(nvr?.id ?? ''), name: 'UniFi Protect', config: { ...c, rtsp: input.rtsp } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const alarms = sightings(ctx, ALARM);
    const ask = (path, options) => guard.run(() => call(config, path, options));
    const known = new Map(); // id -> { list, about }: which list it's in, and what the console says about it
    const had = new Set(config.had ?? []); // the lists that weren't empty before
    const bells = new Set(config.bells ?? []); // cameras that rang once, whatever they're called
    const feeds = new Map(); // "id quality" -> its picture

    /** What each kind of thing is in the app, and what it says now. */
    const describe = {
      cameras: (c) => ({ name: 'Camera', kind: 'camera', meta: { video: true, sharp: true, talk: Boolean(c.featureFlags?.hasSpeaker), ...((bells.has(c.id) || isDoorbell(c)) && { doorbell: true }), ...(/PTZ/i.test(c.type ?? '') && { extraKeys: VIEWS }) } }),
      lights: () => ({ name: 'Floodlight', kind: 'light', caps: ['on', 'brightness'] }),
      sensors: (s) => ({ name: 'Sensor', kind: 'sensor', ...(readings(s).value !== undefined && { meta: { unit: 'lx' } }) }),
      sirens: () => ({ name: 'Siren', kind: 'switch', meta: { icon: 'siren', extraKeys: SIREN } }),
    };
    const ends = new Map(); // siren -> when it goes quiet
    const report = {
      cameras(c) {
        seen.offers(c.id, [...(bells.has(c.id) || isDoorbell(c) ? ['visitor'] : []), 'motion', ...new Set((c.featureFlags?.smartDetectTypes ?? []).map((t) => SMART[t]).filter(Boolean))]);
      },
      lights(l) { ctx.setState(l.id, { on: Boolean(l.isLightOn), brightness: l.lightDeviceSettings?.ledLevel ? Math.round(l.lightDeviceSettings.ledLevel / LEVELS * 100) : undefined, motion: Boolean(l.isPirMotionDetected) }); },
      sensors(s) {
        ctx.setState(s.id, readings(s));
        if (hearsAlarms(s)) alarms.offers(s.id, ['smoke', 'carbonMonoxide']);
      },
      // The console doesn't say when a siren is done, only how long it takes.
      sirens({ id, sirenStatus: now = {} }) {
        clearTimeout(ends.get(id));
        const left = now.activatedAt && now.duration ? now.activatedAt + now.duration - Date.now() : Infinity;
        const sounding = Boolean(now.isActive) && left > 0;
        const say = (on) => ctx.setState(id, { sounding: on, active: on ? ['play'] : [] });
        say(sounding);
        if (sounding && left < 60_000) ends.set(id, setTimeout(say, left, false));
      },
    };
    let shown = '';
    function show(only) {
      const list = [...known.values()].map(({ list: from, about }) => {
        const { name, caps = [], meta = {}, kind } = describe[from](about);
        return { nativeId: about.id, name: about.name || about.type || name, kind, caps, meta, model: about.type || `UniFi ${name.toLowerCase()}` };
      });
      const now = JSON.stringify(list);
      if (now !== shown) { shown = now; ctx.setDevices(list); }
      for (const { list: from, about } of only ? [only] : known.values()) {
        report[from](about);
        ctx.setOnline(about.id, about.state !== 'DISCONNECTED');
      }
    }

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

    /** Speaking goes straight to the address the console names, and listening comes along with the video. */
    async function openLine(onSound, id) {
      const to = await ask(`/cameras/${id}/talkback-session`, { method: 'POST' });
      if (!/^opus$/i.test(to?.codec ?? '')) throw new UserError('This camera only takes a kind of sound that this app can’t make yet. Use the Protect app to talk.');
      const { hostname, port } = new URL(to.url);
      const about = known.get(id)?.about;
      const ear = opusEar();
      let hearing = null;
      if (about?.featureFlags?.hasMic !== false && about?.isMicEnabled !== false) {
        hearing = await streamOf(id, 'medium').then((from) => openRtsp({ ...from, onOpus(piece) { const sound = ear.hear(piece); if (sound) onSound(sound); } }))
          .catch((e) => { ctx.log('nothing to hear from the camera:', e.message); return null; }); // speaking still works
      }
      const mouth = opusMouth({ host: hostname.replace(/^\[|\]$/g, ''), port: Number(port) || TALK_PORT });
      let finish;
      const done = new Promise((resolve) => { finish = resolve; });
      const close = () => { hearing?.close(); ear.close(); mouth.close(); finish(); };
      hearing?.done.then(close);
      return { say: mouth.say, done, close };
    }
    const sound = doorTalk(ctx, openLine, { refused: REFUSED, none: 'The console didn’t open the way to this camera’s speaker. Check in the Protect app that you can talk through it.' });

    const rung = new Set(); // rings already told about
    const going = new Map(); // events that aren't over yet, because an update only says what changed
    function onEvent({ item: news }) {
      if (!news?.id) return;
      const item = { ...going.get(news.id), ...news };
      if (item.end) going.delete(item.id); else going.set(item.id, item);
      if (going.size > 200) going.delete(going.keys().next().value);
      const { device: id, type } = item;
      const from = known.get(id)?.list;
      if (from === 'sensors' && type === 'sensorAlarm') {
        const what = ALARMS[item.metadata?.alarmType?.text ?? item.metadata?.alarmType];
        if (what) alarms.report(id, what, true, { brief: true });
      }
      if (from !== 'cameras') return;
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
    /** Something about a light, a sensor or anything else changed. Only what's different comes along. */
    function onDevice({ type, item }) {
      if (!item?.id) return;
      const mine = known.get(item.id);
      if (type !== 'update') poll.soon();
      else if (mine) { mine.about = merge(mine.about, item); show(mine); }
    }

    const follows = [];
    let closed = false;
    const listen = (path, take, { onOpen = () => {}, onEnd = () => {} }) => keepOpen(async () => {
      if (guard.refused) throw new Error('The key isn’t right yet');
      let alive = true;
      const ws = await openSocket(`wss://${at(config)}/subscribe/${path}`, { headers: { 'X-API-KEY': config.key }, onMessage(raw) { try { take(JSON.parse(raw)); } catch { /* not for us */ } } });
      ws.on('pong', () => { alive = true; });
      const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, SIGN_OF_LIFE);
      const done = new Promise((resolve) => { ws.once('close', () => { clearInterval(beat); resolve(); }); });
      onOpen();
      return { done, close() { clearInterval(beat); ws.terminate(); } };
    }, { onEnd, onFail: (e) => ctx.log(`no news about ${path} from the console:`, e.message) });

    const poll = poller(ctx, async () => {
      const lists = await Promise.all(LISTS.map(async (list) => {
        try { return await ask(`/${list}`); } catch (e) {
          // An older Protect doesn't know every list. One that had something in it before is only missing for now.
          if (e.status === undefined || list === 'cameras' || had.has(list)) throw e;
          return [];
        }
      }));
      if (closed) return;
      known.clear();
      LISTS.forEach((list, i) => { for (const about of lists[i]) known.set(about.id, { list, about }); });
      const more = LISTS.filter((list, i) => lists[i].length && !had.has(list));
      if (more.length) { for (const list of more) had.add(list); ctx.saveConfig({ had: [...had] }); }
      show();
      if (!follows.length) follows.push(listen('events', onEvent, { onEnd: () => seen.clear() }), listen('devices', onDevice, { onOpen: () => { if (!closed) poll.soon(); } }));
    }, { every: 60_000 });

    return {
      async command(nativeId, set) {
        const { list, about } = known.get(nativeId) ?? {};
        if (list === 'lights') {
          const { ledLevel, ...rest } = about.lightDeviceSettings ?? {};
          await ask(`/lights/${nativeId}`, { method: 'PATCH', body: { isLightForceEnabled: set.on ?? true, ...(set.brightness && { lightDeviceSettings: { ...rest, ledLevel: Math.max(1, Math.round(set.brightness / 100 * LEVELS)) } }) } });
        } else if (list === 'sirens' && set.key) await ask(`/sirens/${nativeId}/${set.key}`, { method: 'POST', ...(set.key === 'play' && { body: { duration: 30 } }) });
        else if (list === 'cameras' && set.key?.startsWith('preset:')) {
          const slot = Number(set.key.slice(7));
          try { await ask(`/cameras/${nativeId}/ptz/goto/${slot}`, { method: 'POST' }); } catch (e) {
            if (e.status >= 400 && e.status < 500) throw new UserError(slot < 0 ? 'The camera didn’t go to its home view. Set one for it in the Protect app first.' : `The camera didn’t go to view ${slot + 1}. Save that view in the Protect app first, or choose another one.`);
            throw e;
          }
          return;
        } else throw new UserError('That isn’t possible with this device.');
        poll.soon(1500);
      },
      watch: (nativeId, quality, viewer) => guard.watch(feed(nativeId, quality), viewer),
      talk: sound.talk,
      close() { closed = true; poll.close(); for (const f of follows) f.close(); for (const t of ends.values()) clearTimeout(t); seen.close(); alarms.close(); sound.close(); for (const f of feeds.values()) f.close(); },
    };
  },
};
