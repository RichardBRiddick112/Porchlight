// A pretend home that runs entirely in the page, using the same hub code as the real app.
import demo from '../../integrations/demo.js';
import { adapter, cableBox, lighting, receiver } from './preview-equipment.js';
import { Hub, emptyData, newId } from '../../server/core/hub.js';
import { cleanAddress } from '../../server/core/mail.js';
import { createApi } from '../../server/core/api.js';
import { pagesFor } from '../../server/core/pages.js';
import { UserError } from '../../server/core/errors.js';
import { DEFAULTS } from '../../server/core/day-curve.js';
import { createEsphome } from '../../server/core/esphome.js';
import { pretendBuilder, thingsIn } from './preview-esphome.js';
import { pretendMusic } from './preview-music.js';
import { online } from './preview-online.js';
import { pretendTalker, voice } from './preview-voice.js';
import { zigbee } from './preview-zigbee.js';

const CITIES = [['Chicago, IL, United States', 41.85, -87.65, 'America/Chicago'], ['New York City, NY, United States', 40.71, -74.01, 'America/New_York'], ['Los Angeles, CA, United States', 34.05, -118.24, 'America/Los_Angeles'], ['London, United Kingdom', 51.51, -0.13, 'Europe/London'], ['Sydney, Australia', -33.87, 151.21, 'Australia/Sydney']];

const store = { data: emptyData(), save() {} };
Object.assign(store.data, {
  setupDone: true,
  voice: { ai: 'openai', key: 'pretend', model: 'gpt-6-luna', voice: 'marin' },
  voiceGuide: { notes: '“The big light” is the ceiling light in the living room.', keep: true, missed: [
    { id: 'm1', at: Date.now() - 3 * 3_600_000, said: 'Is my security system armed?', why: ['There is no alarm in this home that says if it’s armed.'], reply: 'I can’t see your alarm, but the front door is locked and the garage door is closed.' },
    { id: 'm2', at: Date.now() - 26 * 3_600_000, said: 'Turn on the porch lights', why: ['No device or room is called porch.'], reply: 'I can’t find porch lights. Which lights do you mean?' },
  ] },
  home: { ...store.data.home, name: 'Maple Street', city: CITIES[0][0], lat: CITIES[0][1], lon: CITIES[0][2], tz: Intl.DateTimeFormat().resolvedOptions().timeZone },
  rooms: [['Living room', 'sofa'], ['Kitchen', 'utensils'], ['Bedroom', 'bed'], ['Hallway', 'door'], ['Garage', 'car']].map(([name, icon]) => ({ id: newId(), name, icon })),
  connections: [{ id: 'demo', type: 'demo', name: 'Demo home', uid: 'demo', config: {} }],
});
const roomId = (name) => store.data.rooms.find((r) => r.name === name).id;
store.data.equipmentZones = [{ id: 'closet', name: 'Media closet' }, { id: 'panel', name: 'Garage panel' }];
store.data.connections.push(
  { id: 'avr', type: 'denon', name: 'AV receiver', uid: 'avr', config: { host: '192.168.1.30' }, shared: true, zoneId: 'closet', parts: [{ id: 'Z2', name: 'Kitchen ceiling speakers', kind: '', roomId: roomId('Kitchen') }] },
  { id: 'ra2', type: 'lutron', name: 'RadioRA 2', uid: 'ra2', config: { host: '192.168.1.15', user: 'lutron', password: 'integration' }, shared: true, zoneId: 'panel', parts: [{ id: '4', name: 'Pendants', kind: 'dimmer', roomId: roomId('Kitchen') }, { id: '9', name: 'Wall sconces', kind: 'dimmer', roomId: roomId('Hallway') }] },
);
// The pretend devices come from the demo home, but look like they're connected the way real ones would be.
const PRETEND = [
  ['hue', 'hue', 'Hue Bridge', ['ceiling', 'corner', 'counter', 'bedside'], { host: '192.168.1.12' }],
  ['tv', 'lg', 'Living room TV', ['tv'], { host: '192.168.1.31' }],
  ['appletv', 'appletv', 'Apple TV', ['appletv'], { host: '192.168.1.32' }],
  ['bond', 'bond', 'Bond', ['fan', 'bedfan', 'bedfanlight', 'blinds'], { host: '192.168.1.14', token: 'pretend' }],
  ['coffee', 'tplink', 'Coffee maker', ['coffee'], { host: '192.168.1.45', email: 'alex@example.com', password: 'pretend' }],
  ['speaker', 'sonos', 'Kitchen speaker', ['speaker'], { host: '192.168.1.50' }],
  ['heos', 'heos', 'HEOS speakers', [], { host: '192.168.1.52', email: 'alex@example.com', password: 'pretend' }],
  ['kitchentv', 'samsung', 'Kitchen TV', ['kitchentv'], { host: '192.168.1.33' }],
  ['bedtv', 'roku', 'Bedroom TV', ['bedtv'], { host: '192.168.1.34' }],
  ['bedappletv', 'appletv', 'Bedroom Apple TV', ['bedappletv'], { host: '192.168.1.35' }],
  ['eye1', 'hikvision', 'Front door', [], { host: '192.168.1.64', user: 'admin', password: 'pretend' }],
  ['bell', '2n', 'Side gate', [], { host: '192.168.1.66', user: 'porchlight', password: 'pretend' }],
  ['eye2', 'onvif', 'Backyard', [], { host: '192.168.1.65', user: 'viewer', password: 'pretend', port: '80' }],
  ['vera', 'vera', 'Vera', ['garage'], { host: '192.168.1.17' }],
  ['zigbee', 'smlight', 'Zigbee', ['leak', 'door', 'lock', 'motion'], {}],
  ['vacuum', 'switchbot', 'SwitchBot', ['vacuum'], { token: 'pretend', secret: 'pretend' }],
];
store.data.connections.push(...PRETEND.map(([id, type, name, , config]) => ({ id, type, name, uid: id, config })));
store.data.connections.push({ id: 'gc', type: 'globalcache', name: 'Global Caché', uid: 'gc', config: { host: '192.168.1.16' }, shared: true, zoneId: 'closet', parts: [cableBox(roomId('Bedroom'))] });
store.data.connections.push({ id: 'esp', type: 'esphome', name: 'Freezer alarm', uid: 'freezer-alarm', config: { host: '192.168.1.90', node: 'freezer-alarm', key: '' } });
store.data.connections.push({ id: 'talker', type: 'esphome', name: 'Kitchen voice', uid: 'talker', config: { host: '192.168.1.92', node: 'talker', key: 'pretend' } });
const user = { id: 'you', name: 'Alex', role: 'owner', email: 'alex@example.com', hasPassword: true };
export { pretendCamera } from './preview-camera.js';
export { pretendVoice } from './preview-voice.js';
const people = [user, { id: 'sam', name: 'Sam', role: 'member', email: 'sam@example.com', hasPassword: true, from: [{ id: 'cloud', name: 'Porchlight Cloud', email: 'sam@example.com' }] }, { id: 'ipad', name: 'Kitchen iPad', role: 'member', email: '', hasPassword: true, local: true }];
store.data.users = people;

// What a search finds here, and what each one brings along when it's added.
const lamp = (nativeId, name) => ({ nativeId, name, kind: 'light', caps: ['on', 'brightness'], model: 'Hue bulb' });
const FRESH = {
  '192.168.1.18': { name: 'Upstairs Hue Bridge', devices: [lamp('a', 'Hue lamp 1'), lamp('b', 'Hue lamp 2'), lamp('c', 'Hue lamp 3'), lamp('d', 'Hue lamp 4'), lamp('e', 'Hue lamp 5')], state: { on: false, brightness: 60 } },
  '192.168.1.40': { name: 'Den TV', devices: [{ nativeId: 'main', name: 'Den TV', kind: 'tv', caps: ['on', 'source', 'keys', 'mute'], model: 'Roku TV', meta: { sources: [{ id: 'hdmi1', name: 'HDMI 1' }, { id: 'netflix', name: 'Netflix' }] } }], state: { on: false } },
  '192.168.1.51': { name: 'Patio speaker', devices: [{ nativeId: 'main', name: 'Patio speaker', kind: 'media', caps: ['playback', 'skip', 'volume', 'mute'], model: 'Sonos Move', meta: { music: true, sources: [] } }], state: { playback: 'idle', volume: 20, muted: false } },
};
let changing = false; // someone is changing a device that's already there, which works here
const stubs = Object.fromEntries(__DRIVERS__.filter((d) => d.type !== 'demo').map((d) => [d.type, { ...d, async setup(config) { if (changing) return { uid: '', config }; if (FRESH[config.host]) return { uid: config.host, name: FRESH[config.host].name, config: { ...config, fresh: true } }; throw new UserError("This preview can't reach your home. Run the real app to connect your devices."); } }]));
online(stubs, store.data);
stubs.denon.connect = receiver;
stubs.lutron.connect = lighting;
stubs.globalcache.connect = adapter;
const part = (test) => (ctx) => demo.connect({ ...ctx, setDevices: (list) => ctx.setDevices(list.filter((d) => test(d.nativeId))) });
const connect = (ctx) => {
  const { id } = store.data.connections.find((c) => c.config === ctx.config);
  return part((n) => PRETEND.find((p) => p[0] === id)[3].includes(n))(ctx);
};
for (const [, type] of PRETEND) stubs[type].connect = connect;
stubs.sonos.connect = (ctx) => Object.assign(connect({ ...ctx, config: ctx.config, setDevices: (list) => ctx.setDevices(list.map((d) => ({ ...d, meta: { ...d.meta, browse: true } }))) }), pretendMusic((s) => ctx.setState('speaker', s), 'sonos'));
stubs.heos.connect = (ctx) => {
  const sources = ['Morning Jazz', 'Indie Radio'].map((name, i) => ({ id: `fav:${i + 1}`, name }));
  ctx.setDevices([{ nativeId: 'main', name: 'Bedroom speaker', kind: 'media', model: 'Denon Home 150', roomHint: 'Bedroom', caps: ['playback', 'skip', 'volume', 'mute', 'source'], meta: { music: true, browse: true, sources } }]);
  ctx.setState('main', { playback: 'idle', volume: 25, muted: false, title: '', artist: '' });
  ctx.ok();
  return {
    command(_, set) { const s = sources.find((x) => x.id === set.source); if (s) ctx.setState('main', { playback: 'playing', title: s.name, artist: '', source: s.id }); if (set.playback) ctx.setState('main', { playback: set.playback === 'pause' ? 'paused' : 'playing' }); for (const k of ['volume', 'muted']) if (k in set) ctx.setState('main', { [k]: set[k] }); },
    close() {}, ...pretendMusic((s) => ctx.setState('main', s), 'heos'),
  };
};
// The garage has a sensor on the door too, which can be linked to it.
stubs.vera.connect = (ctx) => {
  const zone = { nativeId: 'zone', name: 'Alarm zone 2', kind: 'sensor', room: 'Garage', roomHint: 'Garage', caps: [] };
  const api = connect({ ...ctx, config: ctx.config, setDevices: (list) => ctx.setDevices([...list, zone]), setState: (n, patch) => { ctx.setState(n, patch); if (patch.position != null) ctx.setState('zone', { contact: patch.position === 0 }); } });
  return { ...api, command(n, set, d) { if (n === 'garage' && set.move === 'open') setTimeout(() => ctx.setState('zone', { contact: false }), 1000); return api.command(n, set, d); } };
};
const camera = (model, about, state) => (ctx) => {
  ctx.setDevices([{ nativeId: 'main', name: store.data.connections.find((c) => c.config === ctx.config).name, kind: 'camera', caps: about.keys ? ['keys'] : [], model, meta: { video: true, sharp: true, ...about } }]);
  ctx.setState('main', state);
  ctx.ok();
  // The cat walks by now and then.
  const timer = setInterval(() => { ctx.setState('main', { motion: true }); setTimeout(() => ctx.setState('main', { motion: false }), 8000); }, 20_000);
  return { command() {}, close() { clearInterval(timer); } };
};
stubs.hikvision.connect = camera('Hikvision DS-2CD1347G2-LUF', {}, { motion: false, person: false, vehicle: false, line: false });
stubs.onvif.connect = camera('Amcrest IP4M-1041', { keys: ['up', 'down', 'left', 'right'], extraKeys: [{ id: 'zoomIn', name: 'Zoom in' }, { id: 'zoomOut', name: 'Zoom out' }, { id: 'preset:1', name: 'Go to Gate' }, { id: 'preset:2', name: 'Go to Patio' }] }, { motion: false, person: false });
stubs['2n'].connect = (ctx) => {
  ctx.setDevices([{ nativeId: 'main', name: 'Side gate', kind: 'camera', caps: [], model: '2N IP Verso', meta: { video: true, sharp: false, doorbell: true, talk: true } }, { nativeId: 'switch-1', name: 'Side gate lock', kind: 'lock', caps: ['locked'], model: '2N IP Verso' }]);
  ctx.setState('main', { visitor: false, motion: false, tamper: false });
  ctx.setState('switch-1', { locked: true });
  ctx.ok();
  // Someone rings soon after the page opens, and then every two minutes.
  const ring = () => { ctx.setState('main', { visitor: true }); setTimeout(() => ctx.setState('main', { visitor: false }), 10_000); };
  const first = setTimeout(ring, 15_000);
  const timer = setInterval(ring, 120_000);
  return { command(id, { locked }) { ctx.setState(id, { locked }); if (!locked) setTimeout(() => ctx.setState(id, { locked: true }), 5000); }, close() { clearTimeout(first); clearInterval(timer); } };
};
stubs.smlight.connect = (ctx) => zigbee(ctx, connect);
// A Roku only knows louder and quieter, so its activity has buttons where others have a slider.
const roku = stubs.roku.connect;
stubs.roku.connect = (ctx) => roku({ ...ctx, config: ctx.config, setDevices: (list) => ctx.setDevices(list.map((d) => ({ ...d, caps: d.caps.filter((c) => c !== 'volume') }))) });
// The Hue scenes of a room, and of a zone that isn't a room here.
const hueLights = stubs.hue.connect;
const hueScenes = [['Kitchen', 'Kitchen'], ['Gazebo']].map(([name, roomHint]) => ({ nativeId: `scenes-${name}`, name: `${name} scenes`, kind: 'switch', caps: [], model: 'Hue scenes', roomHint, meta: { scenes: true, extraKeys: ['Bright', 'Concentrate', 'Dimmed', 'Energize', 'Nightlight', 'Relax'].map((s) => ({ id: s, name: s })) } }));
stubs.hue.connect = (ctx) => hueLights({ ...ctx, config: ctx.config, setDevices: (list) => ctx.setDevices([...list, ...hueScenes]) });
for (const type of ['hue', 'roku', 'sonos']) {
  const known = stubs[type].connect;
  stubs[type].connect = (ctx) => {
    if (!ctx.config.fresh) return known(ctx);
    const { devices, state } = FRESH[ctx.config.host];
    ctx.setDevices(devices);
    for (const d of devices) ctx.setState(d.nativeId, state);
    ctx.ok();
    return { command: (n, set) => ctx.setState(n, { ...set, ...(set.playback && { playback: set.playback === 'pause' ? 'paused' : 'playing' }) }), close() {} };
  };
}
// Devices this household made with ESPHome. Whatever gets installed on a pretend board shows up as a device.
const wake = new Map();
const builder = pretendBuilder({
  devices: [
    { name: 'freezer-alarm', title: 'Freezer alarm', boardId: 'd1_mini', runtime: '2026.10.1', parts: [['sensor.dht', { pin: 14, model: 'DHT22', temperature: { name: 'Freezer' }, humidity: { name: 'Freezer humidity' } }], ['binary_sensor.gpio', { name: 'Freezer door', device_class: 'door', pin: { number: 4, mode: { input: true, pullup: true } } }]] },
    { name: 'garden-lights', title: 'Garden lights', boardId: 'generic-esp32', parts: [['switch.gpio', { name: 'Garden lights', pin: 26 }]] },
  ],
  installed: (d) => wake.get(d.name)?.(),
});
const MADE = { switch: ['switch', ['on'], { on: false }], light: ['light', ['on', 'brightness'], { on: false, brightness: 70 }], fan: ['fan', ['on', 'speed'], { on: false, speed: 50 }], button: ['switch', ['press'], {}] };
stubs.esphome.setup = async (config) => ({ uid: config.node, name: builder.kept.get(`${config.node}.yaml`)?.title ?? 'ESPHome', config });
stubs.esphome.connect = (ctx) => {
  const { node } = ctx.config;
  if (node === 'talker') return pretendTalker(ctx);
  const look = () => {
    const things = thingsIn(builder.kept.get(`${node}.yaml`)?.on ?? '').filter(([, name]) => !/ humidity$/.test(name));
    const rows = things.map(([kind, name, about]) => [name, ...(kind === 'sensor' ? ['sensor', [], { temperature: -18, humidity: 41 }] : kind !== 'binary_sensor' ? MADE[kind] : ['sensor', [], about === 'motion' ? { motion: false } : about === 'moisture' ? { leak: false } : { contact: false }])]);
    ctx.setDevices(rows.map(([name, kind, caps]) => ({ nativeId: name, name, kind, caps: caps.includes('press') ? [] : caps, model: 'ESPHome', ...(caps.includes('press') && { meta: { extraKeys: [{ id: 'press', name: 'Press' }] } }) })));
    for (const [name, , , state] of rows) ctx.setState(name, state);
    ctx.ok();
  };
  wake.set(node, look);
  look();
  return { command: (name, set) => ctx.setState(name, set), close() { wake.delete(node); } };
};
// The receiver is shared equipment here, so the demo home leaves its own one out.
const { version, notes } = __DRIVERS__.find((d) => d.type === 'demo');
const without = { ...demo, version, notes, connect: part((n) => n !== 'receiver' && !PRETEND.some((p) => p[3].includes(n))) };
const hub = new Hub({ store, drivers: { ...stubs, demo: without }, push: { deliver: async () => {}, makeKeys: () => ({ publicKey: 'preview' }), isPushService: () => true, isDevice: () => true }, mail: { deliver: async () => { await new Promise((r) => { setTimeout(r, 800); }); } } });
// Only a few brands' infrared codes fit in here. The real app has over 900.
const FILES = import.meta.glob('../../ir-codes/{tv,receiver,box,player,hdmi}/{Samsung,LG,Sony,Vizio,Denon,Yamaha,Xfinity,Microsoft,Binary}-*.json', { eager: true, import: 'default' });
const brandOf = (f) => f.split('/').pop().split('-')[0];
const codes = {
  brands: async (kind) => [...new Set(Object.keys(FILES).filter((f) => f.includes(`/${kind}/`)).map(brandOf))].sort(),
  sets: async (kind, brand) => Object.entries(FILES).filter(([f]) => f.includes(`/${kind}/`) && brandOf(f) === brand).map(([f, set]) => ({ ...set, file: f.slice(16, -5) })),
};
// The add-on is installed here. Removing and installing it again shows how that goes.
const addon = { id: 'esphome', state: 'running', doing: '', percent: null, problem: '', version: '2026.12.2', update: false, url: '' };
const installed = [addon, { ...addon, id: 'eufy', state: 'absent', version: '' }];
const addons = {
  list: async () => ({ helper: true, addons: installed.map((a) => ({ ...a })) }),
  async act({ id, action }) {
    const it = installed.find((a) => a.id === id);
    it.doing = action;
    const end = () => Object.assign(it, { doing: '', percent: null, state: { stop: 'stopped', remove: 'absent' }[action] ?? 'running', version: action === 'remove' || id !== 'esphome' ? '' : '2026.12.2' });
    if (action !== 'install') { setTimeout(end, 1200); return; }
    it.percent = 0;
    const timer = setInterval(() => { it.percent += 7; if (it.percent > 99) { clearInterval(timer); end(); } }, 400);
  },
};
// There's a newer version here, and updating goes through its steps without changing anything.
const release = { version: '1.69.0', newest: '1.70.0', update: true, reached: true, changes: [{ version: '1.70.0', text: 'An example of what a new version brings' }] };
let going = '';
addons.updating = async () => ({ step: going, problem: '', kept: false });
addons.update = async () => {
  ['download', 'build', 'save', 'restart', ''].forEach((s, i) => setTimeout(() => {
    going = s;
    if (!s) Object.assign(release, { version: release.newest, update: false, changes: [] });
  }, i * 2500));
};
const releases = { look: async () => ({ ...release }) };
const builderAbout = builder.about;
builder.about = async () => (addon.state === 'running' ? builderAbout() : { url: '', state: 'missing' });
const api = createApi(hub, {
  addons,
  releases,
  codes,
  voice,
  esphome: createEsphome(hub, { builder, find: async () => [...builder.kept.values()].filter((d) => d.version || d.built).map((d) => { if (d.built) Object.assign(d, { on: d.built, built: null, version: '2026.12.2' }); return d; }).map((d) => ({ config: { host: '192.168.1.91', node: d.name } })) }),
  cleanNetwork: (v) => v,
  homeHost: async (v) => v,
  searchCities: (q) => CITIES.filter((c) => c[0].toLowerCase().includes(q.toLowerCase())).map(([label, lat, lon]) => ({ label, lat, lon })),
  timeZone: (lat) => CITIES.find((c) => c[1] === lat)?.[3] ?? 'UTC',
  discover: async ({ network } = {}) => {
    await new Promise((r) => { setTimeout(r, 1800); });
    const known = (f) => hub.data.connections.some((c) => c.config.fresh && c.type === f.type);
    return { networks: ['192.168.1'], found: [
      { type: 'hue', brand: 'Philips Hue', category: 'lights', name: 'Upstairs Hue Bridge', config: { host: '192.168.1.18' }, ask: [], added: false },
      { type: 'roku', brand: 'Roku', category: 'tv', name: 'Den TV', config: { host: '192.168.1.40' }, ask: [], added: false },
      { type: 'sonos', brand: 'Sonos', category: 'media', name: 'Patio speaker', config: { host: '192.168.1.51' }, ask: [], added: false },
      ...(network === '192.168.1.62' ? [{ type: 'roku', brand: 'Roku', category: 'streamers', name: 'Roku Ultra', config: { host: '192.168.1.62' }, ask: [], added: false }] : []),
    ].map((f) => ({ ...f, added: known(f) })), ...(network ? { device: { host: network, state: network === '192.168.1.62' ? 'found' : 'silent' } } : {}) };
  },
});
hub.start();
const id = (n) => (n === 'receiver' ? 'avr:main' : `${PRETEND.find((p) => p[3].includes(n))?.[0] ?? 'demo'}:${n}`);
const scene = (name, icon, items) => { const s = { id: newId(), name, icon, items: items.map(([d, set]) => ({ deviceId: id(d), set })) }; store.data.scenes.push(s); return s; };
const inDays = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
Object.assign(store.data.reminders, { people: ['you'], list: [
  { id: 'air', name: 'Replace the air filter', icon: 'air', note: 'Size 20 × 25 × 1. New ones are in the garage.', every: { n: 3, unit: 'months' }, due: inDays(-1), done: { at: Date.now() - 92 * 86_400_000, by: 'Sam' } },
  { id: 'smoke', name: 'Test the smoke detectors', icon: 'smoke', note: 'Hold the test button until it beeps.', every: { n: 1, unit: 'months' }, due: inDays(12), done: null },
] });
store.data.naturalLight = { on: true, holds: {}, asleep: {}, groups: [
  { id: 'nl1', name: 'Living spaces', ...DEFAULTS, min: 10, earliest: 18 * 60, deviceIds: ['ceiling', 'corner', 'counter'].map(id) },
  { id: 'nl2', name: 'Bedroom', ...DEFAULTS, max: 80, warm: 2200, deviceIds: [id('bedside')] },
] };
scene('Good morning', 'sun', [['counter', { on: true, brightness: 100 }], ['blinds', { position: 100 }], ['ceiling', { on: true, brightness: 70 }]]);
scene('Movie night', 'film', [['ceiling', { on: false }], ['corner', { on: true, brightness: 20, color: { h: 265, s: 70 } }], ['blinds', { position: 0 }], ['tv', { on: true }]]);
const night = scene('Bedtime', 'moon', [['ceiling', { on: false }], ['corner', { on: false }], ['counter', { on: false }], ['tv', { on: false }], ['bedside', { on: true, brightness: 25 }], ['lock', { locked: true }]]);
Object.assign(scene('Arriving home', 'door', [['ceiling', { on: true, brightness: 60 }], ['lock', { locked: false }]]), { opensDoors: true });
const rule = (r) => store.data.automations.push({ id: newId(), enabled: true, condition: { type: 'always' }, lastRun: null, ...r });
rule({ name: 'Lamp on at sunset', trigger: { type: 'sunset', offset: -15, days: [] }, actions: [{ type: 'device', deviceId: id('corner'), set: { on: true, brightness: 60 } }] });
rule({ name: 'Hallway light when someone walks by', trigger: { type: 'device', deviceId: id('motion'), prop: 'motion', op: 'is', value: true, minutes: 0 }, condition: { type: 'dark' }, actions: [{ type: 'device', deviceId: id('counter'), set: { on: true } }] });
rule({ name: 'Bring the plants inside', trigger: { type: 'weather', event: 'below', value: 0 }, actions: [{ type: 'device', deviceId: id('corner'), set: { on: true, color: { h: 232, s: 90 } } }] });
rule({ name: 'Weeknight bedtime', enabled: false, trigger: { type: 'time', at: '22:30', days: [0, 1, 2, 3, 4] }, actions: [{ type: 'scene', sceneId: night.id }] });

const notice = (by, n, step) => store.data.notices.push({ id: newId(), userId: by, name: step.title, enabled: true, condition: { type: 'always' }, every: 0, muted: [], lastRun: null, ...n, actions: [{ type: 'notify', people: ['you'], quiet: false, ...step }] });
notice('you', { trigger: { type: 'device', deviceId: id('garage'), prop: 'position', op: 'above', value: 0, minutes: 15 }, lastRun: Date.now() - 26 * 3_600_000 }, { title: '', message: 'The {device} has been open for 15 minutes. Did someone forget it?' });
notice('you', { trigger: { type: 'device', deviceId: id('climate'), prop: 'temperature', op: 'below', value: 15, minutes: 0 }, condition: { type: 'between', from: '08:00', to: '22:00' }, every: 1440 }, { title: 'Chilly at home', message: 'It’s {value} inside.' });
store.data.pushDevices.push({ id: 'pretend-phone-0001', userId: 'you', name: 'Pixel 9', kind: 'app', at: Date.now() - 50 * 3_600_000 });

const on = (d) => ({ type: 'device', deviceId: id(d), set: { on: true } });
const input = (d, source) => ({ type: 'device', deviceId: id(d), set: { source } });
const activity = (a) => store.data.activities.push({ id: newId(), roomId: store.data.rooms[0].id, volumeId: id('receiver'), endSteps: [], ...a });
// What's plugged into what. The kitchen TV has nothing plugged in, so it's an endpoint by itself. The living room TV is one
// because this household also wants its own apps.
const plug = (d, to, source) => { store.data.devices[id(d)].out = { to: id(to), source }; };
plug('appletv', 'receiver', 'apple');
plug('receiver', 'tv', 'hdmi1');
plug('bedappletv', 'bedtv', 'hdmi1');
const kitchen = store.data.rooms[1].id;
const bedroom = store.data.rooms[2].id;
activity({ name: 'Watch Apple TV', icon: 'apple', endpoint: { deviceId: id('appletv') }, deviceIds: [id('tv'), id('receiver'), id('appletv')], controlId: id('appletv'), steps: [on('tv'), on('receiver'), on('appletv'), input('tv', 'hdmi1'), input('receiver', 'apple'), { type: 'device', deviceId: id('receiver'), set: { key: 'movie' } }] });
activity({ name: 'Watch Apple TV', icon: 'apple', roomId: bedroom, endpoint: { deviceId: id('bedappletv') }, volumeId: id('bedtv'), deviceIds: [id('bedtv'), id('bedappletv')], controlId: id('bedappletv'), steps: [on('bedtv'), on('bedappletv'), input('bedtv', 'hdmi1')] });
activity({ name: 'PlayStation', icon: 'game', endpoint: { name: 'PlayStation', out: { to: id('receiver'), source: 'game' } }, deviceIds: [id('tv'), id('receiver')], controlId: null, steps: [on('tv'), on('receiver'), input('tv', 'hdmi1'), input('receiver', 'game')] });
activity({ name: 'Watch TV', icon: 'tv', endpoint: { deviceId: id('tv') }, volumeId: id('tv'), deviceIds: [id('tv')], controlId: id('tv'), steps: [on('tv'), input('tv', 'netflix')] });
activity({ name: 'Watch TV', icon: 'tv', roomId: kitchen, endpoint: { deviceId: id('kitchentv') }, volumeId: id('kitchentv'), deviceIds: [id('kitchentv')], controlId: id('kitchentv'), steps: [on('kitchentv')] });
for (const d of hub.devices().filter((x) => x.connId === 'esp')) store.data.devices[d.id].roomId = roomId('Garage');
// These two are shared by rooms, so they can be added to more than one room's pages.
for (const d of [id('climate'), 'eye2:main']) Object.assign(store.data.devices[d], { roomId: null, shared: true });
// And only these rooms can use the camera.
store.data.devices['eye2:main'].rooms = ['Living room', 'Kitchen', 'Hallway'].map(roomId);
store.data.devices['eye1:main'].roomId = store.data.rooms.find((r) => r.name === 'Hallway').id;
activity({ name: 'Security camera', icon: 'camera', roomId: store.data.devices['eye1:main'].roomId, endpoint: { deviceId: 'eye1:main' }, volumeId: null, deviceIds: ['eye1:main', 'eye2:main'], controlId: 'eye1:main', steps: [] });
store.data.devices['bell:main'].roomId = store.data.devices['bell:switch-1'].roomId = store.data.devices['eye1:main'].roomId;
activity({ name: 'Entry', icon: 'entry', roomId: store.data.devices['bell:main'].roomId, endpoint: { deviceId: 'bell:main' }, volumeId: null, deviceIds: ['bell:main'], controlId: 'bell:main', steps: [], subsystem: true, items: [
  { id: 'lock', type: 'device', deviceId: id('lock'), show: 'lock', wide: false }, { id: 'motion', type: 'device', deviceId: id('motion'), show: 'read:motion', wide: false }] });
activity({ name: 'Garage', icon: 'garage', roomId: roomId('Garage'), endpoint: { deviceId: id('garage') }, volumeId: null, deviceIds: [id('garage')], controlId: id('garage'), steps: [] });

// A page of this household's own, with buttons for a party.
const own = (name, icon, tone, steps, extra) => ({ id: newId(), type: 'button', name, icon, tone, steps, lit: '', small: false, wide: false, ...extra });
const sound = (key) => ({ type: 'device', deviceId: id('receiver'), set: { key } });
store.data.customPages.push({ id: 'party', name: 'Party', icon: 'party', items: [
  own('Start the party', 'party', 'amber', [on('ceiling'), { type: 'device', deviceId: id('corner'), set: { color: { h: 275, s: 90 } } }, on('receiver'), sound('music')], { wide: true, lit: id('receiver') }),
  own('Movie sound', 'film', 'plain', [sound('movie')], { small: true }), own('Music sound', 'music', 'plain', [sound('music')], { small: true }), own('Mute', 'speaker', 'red', [{ type: 'device', deviceId: id('receiver'), set: { muted: true } }], { small: true }),
  own('Next song', 'music', 'green', [{ type: 'device', deviceId: id('speaker'), set: { playback: 'next' } }], { wide: true, lit: 'never', text: [{ deviceId: id('speaker'), key: 'title' }, ' by ', { deviceId: id('speaker'), key: 'artist' }], only: false }),
  { id: 'vol', type: 'device', deviceId: id('receiver'), show: 'volume', wide: true },
  own('Purple lamp', 'lamp', 'blue', [{ type: 'device', deviceId: id('corner'), set: { color: { h: 275, s: 90 } } }], { lit: id('corner') }), own('Garage is open', 'garage', 'red', [{ type: 'device', deviceId: id('garage'), set: { move: 'close' } }], { lit: id('garage') }),
  { id: 'say', type: 'text', wide: true, text: ['It’s ', { deviceId: id('climate'), key: 'temperature' }, ' inside. The garage door: ', { deviceId: id('garage'), key: 'status' }, '.'] },
] });

const local = {
  hello: () => ({ needsOwner: false, user, homeName: store.data.home.name }),
  snapshot: () => ({ ...hub.snapshot(), ...hub.services.view(user), notifications: hub.notifications.view(user), user, homes: [{ id: 'lake', name: 'Lake House', url: 'http://192.168.7.20:8300', how: 'open' }], cloud: { site: 'users.porchlightha.com', email: '', attached: false, connected: false }, pages: pagesFor(store.data, user), setupDone: true, problem: '' }),
  'user.list': () => people,
  'invite.list': () => [{ id: 'inv', email: 'jordan@example.com', role: 'member', expires: Date.now() + 6 * 86_400_000, late: false }],
  'user.email': ({ id: who, email }) => { people.find((p) => p.id === who).email = email && cleanAddress(email); hub.changed(); },
  'integration.list': () => __DRIVERS__.map((d) => ({ file: `${d.type}.js`, name: d.name, type: d.type, version: d.version, category: d.category, problem: '', stillWorking: false, inUse: store.data.connections.filter((c) => c.type === d.type).length })).sort((a, b) => a.name.localeCompare(b.name)),
};
const blocked = ['user.add', 'invite.send', 'invite.remove', 'home.add', 'home.open', 'home.move', 'home.forget', 'cloud.code', 'cloud.attach', 'user.remove', 'user.unlink', 'user.password', 'backup.save', 'backup.restore', 'sign-out', 'photo.save', 'photo.remove'];
export async function rpc(name, args = {}) {
  await new Promise((r) => { setTimeout(r, 40); });
  if (blocked.includes(name)) throw new UserError('This is switched off in the preview.');
  if (name === 'connection.configure' && args.pair) throw new UserError('This preview has nothing to pair with. Run the real app to pair your devices.');
  changing = name === 'connection.configure';
  // Copy both ways, just like sending it over the network would.
  const result = local[name] ? local[name](args) : await api.call(name, structuredClone(args), user);
  return result === undefined ? null : structuredClone(result);
}
let listening = false;
export function live(fn) { if (!listening) { listening = true; hub.on((e) => setTimeout(() => fn(structuredClone(e)), 0)); } }
