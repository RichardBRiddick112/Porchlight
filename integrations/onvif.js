/*
ONVIF cameras
Version 1.0.4

For network cameras and recorders of any brand that speak ONVIF, such as many from Dahua, Amcrest, Reolink, Axis, Uniview and TP-Link. Shows the live picture, can start automations when the camera sees something, and moves cameras that can turn or zoom.

## How to connect
1. In the camera’s own app or web page, look for ONVIF and switch it on. It’s often under Network, Advanced or Integration.
2. Many cameras want a separate name and password for ONVIF, which you make in that same place. Give it the role Administrator or Operator if it asks. If there’s no such list, use the name and password of the camera itself.
3. Type the camera’s address. Its own app and your router’s list of devices show it. It looks like 192.168.1.64.
4. Type that name and password, and choose Connect. You can leave the port empty: the app tries the usual ones.

## A security camera activity
1. Tick “Security camera” right after connecting. You can also do it later: open the camera under Settings, Devices, and tick where it shows. A video doorbell usually gets its own by itself once it has a room, called “Entry”.
2. Its button is in the bar at the bottom, and opens the live picture.

## When the camera sees something
1. Open Automations and add one. Under “When”, choose a device, and then the camera.
2. Pick what it should react to, such as “Sees movement”. Which ones you can pick depends on the camera, and on what’s switched on in its own app.

## Good to know
- For a Hikvision camera, use the Hikvision integration instead. It needs less setting up.
- Most browsers can’t play H.265 video. If the picture only changes once a second, set the camera’s second stream (“sub stream”) to H.264 in its own app. Then choose Configuration here and save.
- If it still changes only once a second, the ONVIF user may not be allowed to watch video. Under Configuration, try the name and password of the camera itself.
- A recorder shows every camera connected to it, as long as it passes them on over ONVIF.
- For a camera that can turn, each tap on an arrow is one step. Views you saved on the camera itself can be picked too, also in an activity or automation.
- Cameras that run on a battery usually don’t have ONVIF.
- There’s no sound, and this app doesn’t record.
- If the camera refuses the password, the app stops trying for half an hour, because some cameras lock themselves after a few tries. Correct it under Configuration.
- Give the camera a fixed address in your router, so it stays reachable.
- This was tested against a simulated camera, not a real one.

## Version history
- 1.0.4 (2026-12-29): Explains how to choose where the camera shows.
- 1.0.3 (2026-12-29): Entry is there by itself once the video doorbell has a room.
- 1.0.2 (2026-12-26): The instructions use the new name of the Activities page in Settings.
- 1.0.1 (2026-12-24): Explains the Entry activity for video doorbells.
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { escapeXml, portOpen } from '../server/lib/net.js';
import { attr, element, elements, followEvents, onvif, value } from '../server/lib/onvif.js';
import { poller } from '../server/lib/poll.js';

const PORTS = [80, 8000, 2020, 8080, 8899, 8081, 5000];
const REFUSED = 'The camera refused the name or password. Some cameras want a separate one for ONVIF, which you make in the camera’s own app.';
const DEVICE = 'http://www.onvif.org/ver10/device/wsdl';
const MEDIA = 'http://www.onvif.org/ver10/media/wsdl';
const MOVE = 'http://www.onvif.org/ver20/ptz/wsdl';
const TYPES = 'http://www.onvif.org/ver10/schema';
const NO_PICTURE = 'The camera accepts this name and password for ONVIF, but not for its picture. Try the camera’s own name and password under Configuration.';
const TRY_AGAIN = 30 * 60_000;
const STEP = 400; // how long the camera moves per tap, in milliseconds
const CLEAR = 480; // the narrowest picture that still looks good on a phone

/** Every brand names its events a little differently. The first match counts. */
const WORDS = [
  ['tamper', /tamper/i], ['visitor', /visitor|doorbell/i], ['line', /line_?cross|cross_?line|linedetector/i], ['vehicle', /vehicle|cardetect/i],
  ['person', /people|person|human|facedetect/i], ['animal', /dogcat|ispet|petdetect|animal/i], ['area', /fielddetector|intrusion|isinside/i],
  ['motion', /cellmotion|motionalarm|motionregion|motiondetect|ismotion/i],
];
const meaning = (words) => WORDS.find(([, test]) => test.test(words))?.[0];
const yes = (v) => /^(true|1)$/i.test(v ?? '');
const isSwitch = (v) => /^(true|false|0|1)$/i.test(v ?? '');

/** Everything about the camera that can change: where its services are, and the pictures of each lens. */
async function explore(camera) {
  const can = await camera.device(`<GetCapabilities xmlns="${DEVICE}"><Category>All</Category></GetCapabilities>`);
  const service = (name) => value(element(can, name), 'XAddr');
  const [media, events, ptz] = [service('Media'), service('Events'), service('PTZ')];
  if (!media) throw new UserError('This device speaks ONVIF, but has no camera.');
  const ask = (body) => camera.call(camera.near(media), body);
  const lenses = new Map();
  for (const { attrs, inner } of elements(await ask(`<GetProfiles xmlns="${MEDIA}"/>`), 'Profiles')) {
    const [source] = elements(inner, 'VideoSourceConfiguration');
    const [encoder] = elements(inner, 'VideoEncoderConfiguration');
    if (!source || !encoder) continue;
    const id = value(source.inner, 'SourceToken') ?? 'main';
    const [move] = elements(inner, 'PTZConfiguration');
    const lens = lenses.get(id) ?? { id, also: new Set(), profiles: [] };
    lens.also.add(attr(source.attrs, 'token'));
    lens.profiles.push({ token: attr(attrs, 'token'), h264: /^H264$/i.test(value(encoder.inner, 'Encoding') ?? ''), width: Number(value(encoder.inner, 'Width')) || 0,
      pan: Boolean(move && element(move.inner, 'DefaultContinuousPanTiltVelocitySpace')), zoom: Boolean(move && element(move.inner, 'DefaultContinuousZoomVelocitySpace')) });
    lenses.set(id, lens);
  }
  const cameras = [];
  for (const { id, also, profiles } of lenses.values()) {
    const video = profiles.filter((p) => p.h264).sort((a, b) => a.width - b.width);
    const small = video.find((p) => p.width >= CLEAR) ?? video.at(-1);
    const large = video.at(-1);
    const from = async (p) => {
      const uri = value(await ask(`<GetStreamUri xmlns="${MEDIA}"><StreamSetup><Stream xmlns="${TYPES}">RTP-Unicast</Stream><Transport xmlns="${TYPES}"><Protocol>RTSP</Protocol></Transport></StreamSetup><ProfileToken>${escapeXml(p.token)}</ProfileToken></GetStreamUri>`), 'Uri');
      const [, port, path] = /^rtsp:\/\/[^/]*?(?::(\d+))?(\/.*)?$/i.exec(uri ?? '') ?? [];
      return { port: Number(port) || 554, path: path ?? '/' };
    };
    const photo = await ask(`<GetSnapshotUri xmlns="${MEDIA}"><ProfileToken>${escapeXml((small ?? profiles[0]).token)}</ProfileToken></GetSnapshotUri>`).then((x) => value(x, 'Uri'), () => undefined);
    const mover = profiles.find((p) => p.pan || p.zoom);
    let views = [];
    if (ptz && mover) {
      const list = await camera.call(camera.near(ptz), `<GetPresets xmlns="${MOVE}"><ProfileToken>${escapeXml(mover.token)}</ProfileToken></GetPresets>`).catch(() => '');
      // Some cameras list hundreds of empty places. Only the ones that hold a view say where it points.
      const all = elements(list, 'Preset').map(({ attrs, inner }) => ({ id: attr(attrs, 'token'), name: value(inner, 'Name'), set: element(inner, 'PTZPosition') !== undefined }));
      views = (all.some((v) => v.set) ? all.filter((v) => v.set) : all).filter((v) => v.id).slice(0, 20).map((v) => ({ id: v.id, name: v.name || `View ${v.id}` }));
    }
    if (!small && !photo) continue;
    cameras.push({ id, also: [...also].filter(Boolean), small: small && await from(small), sharp: large && large !== small ? await from(large) : null, photo, move: ptz && mover ? { token: mover.token, pan: mover.pan, zoom: mover.zoom, views } : null });
  }
  if (!cameras.length) throw new UserError('The camera doesn’t offer a picture that this app can show. In the camera’s own app, set one of its streams to H.264, then try again.');
  return { events, ptz, cameras };
}

export default {
  type: 'onvif', name: 'Other cameras (ONVIF)', category: 'cameras', ports: PORTS,
  blurb: 'Security cameras of many brands, such as Dahua, Amcrest, Reolink and TP-Link.',
  note: 'Switch on ONVIF in the camera’s own app or web page first. Many cameras also want a separate name and password for it.',
  fields: [
    { key: 'host', label: 'Camera address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', required: true, placeholder: 'admin', help: 'The one for ONVIF, if the camera has a separate one.' },
    { key: 'password', label: 'Password', type: 'password', required: true },
    { key: 'port', label: 'Port', type: 'text', placeholder: '80', help: 'Leave it empty unless the camera’s settings show an ONVIF port.' },
  ],

  async probe({ host, port }) {
    try { await onvif({ host, port }).time(); } catch { return null; }
    return { uid: '', name: 'Security camera', config: { host, port: String(port) }, ask: ['user', 'password'] };
  },

  async setup(input) {
    const { host, user, password } = input;
    const given = Number(input.port) || null;
    let camera = null;
    for (const port of [...new Set([...(given ? [given] : []), ...PORTS])]) {
      if (!await portOpen(host, port, 1500)) continue;
      const c = onvif({ host, port, user, password });
      if (await c.time().then(() => true, (e) => e.code === 'password')) { camera = { c, port }; break; }
    }
    if (!camera) throw new UserError('No camera answered there over ONVIF. Check the address, and that ONVIF is switched on in the camera’s own app.');
    try {
      const about = await camera.c.device(`<GetDeviceInformation xmlns="${DEVICE}"/>`);
      const found = await explore(camera.c);
      const [maker, model] = [value(about, 'Manufacturer') ?? '', value(about, 'Model') ?? ''];
      const network = await camera.c.device(`<GetNetworkInterfaces xmlns="${DEVICE}"/>`).catch(() => '');
      // Cheap cameras often all have the same serial number, but never the same hardware address.
      const uid = value(network, 'HwAddress')?.toLowerCase().replace(/[^0-9a-f]/g, '') || value(about, 'SerialNumber') || '';
      const full = model.toLowerCase().startsWith(maker.toLowerCase()) ? model : `${maker} ${model}`.trim();
      const name = /^[\w -]{2,20}$/.test(maker) && !/^(onvif|ip ?cam\w*|general|unknown)$/i.test(maker) ? `${maker} camera` : 'Camera';
      return { uid, name, config: { host, name, port: String(camera.port), user, password, model: full.slice(0, 60), ...found } };
    } catch (e) {
      if (e.code === 'password') throw new UserError(REFUSED, 'password');
      throw e;
    }
  },

  connect(ctx) {
    const { config } = ctx;
    const camera = onvif({ host: config.host, port: Number(config.port), user: config.user, password: config.password });
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const feeds = new Map(); // where a picture comes from -> its feed
    const refused = new Map(); // the feeds that didn't take the password, and when
    let deaf = '';
    const lens = (id) => config.cameras.find((c) => c.id === id);

    const show = () => ctx.setDevices(config.cameras.map((c, i) => ({
      nativeId: c.id, name: config.cameras.length > 1 ? `Camera ${i + 1}` : config.name, kind: 'camera', model: config.model,
      caps: c.move?.pan ? ['keys'] : [],
      meta: { video: Boolean(c.small), sharp: Boolean(c.sharp), ...(deaf && { deaf }), ...(c.move && {
        ...(c.move.pan && { keys: ['up', 'down', 'left', 'right'] }),
        extraKeys: [...(c.move.zoom ? [{ id: 'zoomIn', name: 'Zoom in' }, { id: 'zoomOut', name: 'Zoom out' }] : []), ...c.move.views.map((v) => ({ id: `preset:${v.id}`, name: `Go to ${v.name}` }))],
      }) },
    })));
    show();

    function feed(id, quality) {
      const c = lens(id);
      const from = quality === 'stills' ? c?.photo : c?.[quality];
      if (!from) return null;
      const key = JSON.stringify([quality === 'stills', from]);
      if (!feeds.has(key)) feeds.set(key, quality === 'stills' ? stillsFeed(() => camera.photo(from)) : videoFeed({ host: config.host, ...from, user: config.user, password: config.password }));
      return feeds.get(key);
    }

    function onEvent({ topic, source, data }) {
      const names = Object.values(source);
      const who = config.cameras.length === 1 ? config.cameras[0] : config.cameras.find((c) => names.some((n) => n === c.id || c.also.includes(n)));
      if (!who) return;
      const switches = Object.entries(data).filter(([, v]) => isSwitch(v));
      for (const [name, v] of switches) {
        const what = meaning(name) ?? meaning(topic);
        if (what) seen.report(who.id, what, yes(v), { brief: what === 'visitor' || what === 'line' });
      }
      const what = !switches.length && meaning(topic); // it only says that it happened
      if (what) seen.report(who.id, what, true, { brief: true });
    }

    let line = null;
    let timer;
    let closed = false;
    let misses = 0;
    async function follow() {
      const began = Date.now();
      let wait = 0;
      try {
        if (!config.events) throw Object.assign(new Error('It has no events'), { code: 'fault' });
        const about = await guard.run(() => camera.call(camera.near(config.events), '<GetEventProperties xmlns="http://www.onvif.org/ver10/events/wsdl"/>', { action: 'http://www.onvif.org/ver10/events/wsdl/EventPortType/GetEventPropertiesRequest' }).catch((e) => { if (e.code === 'password') throw e; return ''; }));
        if (closed) return;
        const topics = element(about, 'TopicSet') ?? '';
        const mine = await guard.run(() => followEvents(camera, config.events, onEvent));
        if (closed) { mine.close(); return; }
        line = mine;
        if (deaf) { deaf = ''; show(); }
        for (const c of config.cameras) seen.offers(c.id, WORDS.filter(([, test]) => test.test(topics)).map(([what]) => what));
        await line.done;
      } catch (e) {
        ctx.log('no events from the camera:', e.message);
        if (e.code === 'fault' && !line) { wait = 30 * 60_000; if (!deaf) { deaf = 'This camera doesn’t tell the app about movement.'; show(); } }
      }
      misses = line && Date.now() - began > 60_000 ? 1 : misses + 1;
      wait ||= Math.min(300_000, 2500 * 2 ** misses); // soon at first, and then less and less often
      line = null;
      seen.clear();
      if (!closed) timer = setTimeout(follow, wait);
    }

    let round = 0;
    const poll = poller(ctx, () => guard.run(async () => {
      if (round % 10 === 0) { // someone may have changed its pictures or saved views
        await camera.time();
        const now = await explore(camera);
        if (closed) return;
        if (JSON.stringify(now) !== JSON.stringify({ events: config.events, ptz: config.ptz, cameras: config.cameras })) { ctx.saveConfig(now); show(); }
        if (round === 0) follow();
      } else await camera.device(`<GetDeviceInformation xmlns="${DEVICE}"/>`);
      round += 1;
    }), { every: 60_000 });

    let queue = Promise.resolve();
    const move = (body) => camera.call(camera.near(config.ptz), body);
    async function press(c, key) {
      const token = `<ProfileToken>${escapeXml(c.move.token)}</ProfileToken>`;
      if (key.startsWith('preset:')) {
        const view = c.move.views.find((v) => `preset:${v.id}` === key);
        await move(`<GotoPreset xmlns="${MOVE}">${token}<PresetToken>${escapeXml(view.id)}</PresetToken></GotoPreset>`);
        return;
      }
      const [x, y, z] = { left: [-0.5, 0], right: [0.5, 0], up: [0, 0.5], down: [0, -0.5], zoomIn: [0, 0, 0.5], zoomOut: [0, 0, -0.5] }[key] ?? [];
      if (x === undefined) throw new UserError('That camera can’t do that.');
      await move(`<ContinuousMove xmlns="${MOVE}">${token}<Velocity>${z ? `<Zoom xmlns="${TYPES}" x="${z}"/>` : `<PanTilt xmlns="${TYPES}" x="${x}" y="${y}"/>`}</Velocity></ContinuousMove>`);
      await new Promise((r) => { setTimeout(r, STEP); });
      const stop = () => move(`<Stop xmlns="${MOVE}">${token}<PanTilt>${!z}</PanTilt><Zoom>${Boolean(z)}</Zoom></Stop>`);
      await stop().catch(stop); // it would keep turning
    }

    return {
      command(nativeId, { key }) {
        const c = lens(nativeId);
        if (!c?.move || !key) throw new UserError('This camera can’t move.');
        const mine = queue.then(() => guard.run(() => press(c, key)));
        queue = mine.catch(() => {});
        return mine;
      },
      watch(nativeId, quality, viewer) {
        const from = feed(nativeId, quality);
        if (!from) { viewer.end(new UserError('The camera isn’t sending video right now, and it can’t send photos instead.')); return () => {}; }
        // Some cameras have other names and passwords for their picture than for ONVIF, so the rest goes on when it's refused.
        const no = () => (quality === 'stills' ? new UserError(NO_PICTURE, 'password') : new UserError(NO_PICTURE));
        if (Date.now() - (refused.get(from) ?? 0) < TRY_AGAIN) { viewer.end(no()); return () => {}; }
        return from.watch({ ...viewer, end(e) { if (e?.code === 'password') refused.set(from, Date.now()); viewer.end(e?.code === 'password' ? no() : e); } });
      },
      close() { closed = true; clearTimeout(timer); line?.close(); seen.close(); poll.close(); for (const f of feeds.values()) f.close(); },
    };
  },
};
