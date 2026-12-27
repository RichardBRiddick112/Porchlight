/*
SwitchBot
Version 1.0.0

For SwitchBot locks, curtains, blinds, Bots, plugs, lights, fans, sensors and robot vacuums, and for remote controls learned by a SwitchBot Hub. The app goes through your SwitchBot account.

## How to connect
1. In the SwitchBot app, open each device’s settings and turn on Cloud Services. Devices that only use Bluetooth need a SwitchBot Hub for that.
2. In the same app, go to Profile, Preferences, About, and tap App Version ten times. Developer Options appears.
3. Open Developer Options and copy the token and the secret key.
4. Paste both here and choose Connect. All your devices come along.

## Good to know
- Unlocking asks first, and automations and scenes can only lock.
- This needs the internet. SwitchBot limits how often an app may ask, so a change made somewhere else can take a few minutes to show here.
- Devices in a remote control learned by a Hub are only told what to do. They can’t say if they’re really on.
- Cameras and keypads aren’t supported.
- This was tested against a simulated SwitchBot, not the real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHmac, randomUUID } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { poller } from '../server/lib/poll.js';

const API = 'https://api.switch-bot.com/v1.1/';
const EVERY = 120_000;
const AT_ONCE = 10; // SwitchBot allows 10,000 questions a day, so a big home takes turns

async function ask({ token, secret }, path, json) {
  const t = String(Date.now());
  const nonce = randomUUID();
  const sign = createHmac('sha256', secret).update(token + t + nonce).digest('base64');
  const { status, body } = await cloud('SwitchBot', API + path, { json, headers: { Authorization: token, sign, t, nonce } });
  if (status === 401) throw new UserError('SwitchBot didn’t accept that token and secret key. Copy both again from Developer Options in the SwitchBot app.', 'refused');
  if (status === 429) throw new UserError('SwitchBot got too many questions today. It works again tomorrow.', 'refused');
  if (status !== 200) throw new Error(`SwitchBot answered with ${status}`);
  if (body?.statusCode === 100) return body.body ?? {};
  if (body?.statusCode === 161) throw new UserError('This device isn’t reachable. Check that it has power and Wi-Fi.', 'offline');
  if (body?.statusCode === 171) throw new UserError('The SwitchBot Hub isn’t reachable. Check that it has power and Wi-Fi.', 'offline');
  throw new Error(`SwitchBot said ${body?.statusCode}: ${body?.message ?? ''}`);
}

const say = (command, parameter = 'default') => ({ commandType: 'command', command, parameter });
const power = (set) => [say(set.on ? 'turnOn' : 'turnOff')];
const onOff = (s) => String(s.power ?? '').toLowerCase() === 'on';
const cover = { kind: 'cover', caps: ['position', 'coverMove'] };
const light = (color, warm = [2700, 6500]) => ({
  kind: 'light', caps: ['on', 'brightness', ...(color ? ['color'] : []), ...(warm ? ['ct'] : [])], meta: warm ? { ctRange: warm } : {},
  read: (s) => {
    const [r, g, b] = String(s.color ?? '').split(':').map(Number);
    return { on: onOff(s), brightness: s.brightness, ...(color && Number.isFinite(b) ? { color: rgbToHs(r, g, b), colorMode: s.colorTemperature ? 'white' : 'color' } : {}), ...(warm && s.colorTemperature ? { ct: s.colorTemperature } : {}) };
  },
  write: (set) => [
    ...('on' in set && !('brightness' in set || set.color || set.ct) ? power(set) : []),
    ...('brightness' in set ? (set.brightness ? [say('setBrightness', set.brightness)] : [say('turnOff')]) : []),
    ...(set.color ? [say('setColor', hsToRgb(set.color).join(':'))] : []),
    ...(set.ct ? [say('setColorTemperature', set.ct)] : []),
  ],
});
const plug = { kind: 'switch', caps: ['on'], read: (s) => ({ on: onOff(s) }), write: power };
const relay = { kind: 'switch', caps: ['on'], read: (s) => ({ on: Number(s.switchStatus) === 1 }), write: power };
const shade = (read, move) => ({
  ...cover, read,
  write: (set) => ('position' in set ? move(set.position) : set.move === 'stop' ? [say('pause')] : move(set.move === 'open' ? 100 : 0)),
});
const air = (s) => ({ temperature: s.temperature, humidity: s.humidity });
const CLEANING = { Clearing: 'cleaning', Paused: 'paused', GotoChargeBase: 'returning', Charging: 'docked', ChargeDone: 'docked', Dormant: 'docked', InDustCollecting: 'docked', StandBy: 'stopped', InTrouble: 'stuck', InRemoteControl: 'cleaning' };
const vacuum = (start, stop) => ({
  kind: 'vacuum', caps: ['clean'], read: (s) => ({ cleaning: CLEANING[s.workingStatus], text: s.onlineStatus === 'offline' ? 'Not connected' : '' }),
  write: (set) => [{ start, pause: say(stop), dock: say('dock') }[set.clean]],
});

/** What each kind of SwitchBot is, by the name SwitchBot gives it. */
const KINDS = [
  [/^Smart Lock/, {
    kind: 'lock', caps: ['locked'],
    read: (s) => ({ locked: s.lockState === 'locked' ? true : /^unlock|latch/i.test(s.lockState ?? '') ? false : undefined, text: s.lockState === 'jammed' ? 'Jammed' : '' }),
    write: (set) => [say(set.locked ? 'lock' : 'unlock')],
  }],
  [/^Curtain/, shade((s) => ({ position: 100 - s.slidePosition }), (p) => [say('setPosition', `0,ff,${100 - p}`)])],
  [/^Roller Shade/, shade((s) => ({ position: 100 - s.slidePosition }), (p) => [say('setPosition', String(100 - p))])],
  // The slats are open in the middle, and closed all the way up or down.
  [/^Blind Tilt/, { ...cover, read: (s) => ({ position: Math.max(0, 100 - Math.abs(s.slidePosition - 50) * 2) }), write: (set) => { if (set.move === 'stop') throw new UserError('This one can’t stop halfway by itself. Choose how far to open it instead.'); const p = set.position ?? (set.move === 'open' ? 100 : 0); return [p >= 98 ? say('fullyOpen') : p <= 2 ? say('closeDown') : say('setPosition', `down;${Math.floor(p / 2) * 2}`)]; } }],
  [/^Garage Door Opener$/, { kind: 'cover', caps: ['coverMove'], meta: { garage: true }, read: (s) => ({ position: Number(s.doorStatus) === 0 ? 100 : 0 }), write: (set) => { if (set.move === 'stop') throw new UserError('SwitchBot can’t stop this door halfway.'); return [say(set.move === 'open' ? 'turnOn' : 'turnOff')]; } }],
  [/^Bot$/, { kind: 'switch', caps: ['on'], meta: { extraKeys: [{ id: 'press', name: 'Press' }] }, read: (s) => ({ on: onOff(s) }), write: (set) => (set.key === 'press' ? [say('press')] : power(set)) }],
  [/^Relay Switch 2PM$/, null],
  [/^(Relay Switch|Plug Mini \(EU\))/, relay],
  [/^Plug/, plug],
  [/^(Ceiling Light)/, light(false)],
  [/^(Color Bulb|Strip Light 3|Floor Lamp|RGBICWW)/, light(true)],
  [/^(Strip Light|RGBIC|Candle Warmer)/, light(true, null)],
  [/Fan$/, { kind: 'fan', caps: ['on', 'speed'], read: (s) => ({ on: onOff(s), speed: s.fanSpeed }), write: (set) => ('speed' in set ? (set.speed ? [...(set.wasOn ? [] : [say('turnOn')]), say('setWindSpeed', set.speed)] : [say('turnOff')]) : power(set)) }],
  [/^(Robot Vacuum Cleaner S1|K10\+|K10\+ Pro)/i, { ...vacuum(say('start'), 'stop'), meta: { extraKeys: ['Quiet', 'Standard', 'Strong', 'Max'].map((name, i) => ({ id: `suction:${i}`, name, group: 'Suction' })) } }],
  [/^(Robot Vacuum|K\d\d|S\d\d)/i, vacuum(say('startClean', { action: 'sweep', param: { fanLevel: 2, waterLevel: 1, times: 1 } }), 'pause')],
  [/^(Meter|WoIOSensor|Hub 2|Hub 3|Outdoor Meter|Home Climate Panel)/, { kind: 'sensor', caps: [], meta: {}, read: (s) => ({ ...air(s), ...(s.CO2 ? { value: s.CO2 } : {}) }) }],
  [/^Motion Sensor|^Presence Sensor/, { kind: 'sensor', caps: [], read: (s) => ({ motion: Boolean(s.moveDetected ?? s.detected) }) }],
  [/^Contact Sensor/, { kind: 'sensor', caps: [], read: (s) => ({ contact: s.openState === 'close' }) }],
  [/^Water Detector/, { kind: 'sensor', caps: [], read: (s) => ({ leak: Number(s.status) === 1 }) }],
];
/** Remotes a Hub learned. SwitchBot never knows if they're really on. */
const REMOTE = { 'Air Conditioner': 'climate', TV: 'tv', Light: 'light', Fan: 'fan', 'DIY Air Conditioner': 'climate', 'DIY TV': 'tv', 'DIY Light': 'light', 'DIY Fan': 'fan' };
const AC = ['auto', 'cool', 'dry', 'fan', 'heat'];
const about = (type) => KINDS.find(([match]) => match.test(type ?? ''))?.[1];

export default {
  type: 'switchbot', name: 'SwitchBot', category: 'other',
  blurb: 'SwitchBot locks, blinds, plugs, lights, sensors and robot vacuums, and remotes learned by a SwitchBot Hub.',
  note: 'This goes through your SwitchBot account, so it needs the internet.',
  fields: [
    { key: 'token', label: 'Token', type: 'password', required: true, help: 'From Developer Options in the SwitchBot app.' },
    { key: 'secret', label: 'Secret key', type: 'password', required: true },
  ],

  async setup(input) {
    const config = { token: String(input.token).trim(), secret: String(input.secret).trim() };
    const { deviceList = [], infraredRemoteList = [] } = await ask(config, 'devices');
    if (![...deviceList.map((d) => about(d.deviceType)), ...infraredRemoteList.map((d) => REMOTE[d.remoteType])].some(Boolean)) throw new UserError('That worked, but there’s nothing here that this app can use yet. In the SwitchBot app, turn on Cloud Services for each device, then try again.');
    return { uid: 'switchbot', name: 'SwitchBot', config };
  },

  connect(ctx) {
    const all = new Map(); // native id → { type, known, remote }
    const guess = new Map(); // what was last sent to an air conditioner
    let next = 0;
    let listed = 0;
    const list = async () => {
      const { deviceList = [], infraredRemoteList = [] } = await ask(ctx.config, 'devices');
      all.clear();
      const out = [];
      for (const d of deviceList) {
        const known = about(d.deviceType);
        // The second of a pair of curtains follows the first.
        if (!known || (d.master === false && d.group)) continue;
        all.set(d.deviceId, known);
        out.push({ nativeId: d.deviceId, name: d.deviceName, kind: known.kind, model: `SwitchBot ${d.deviceType}`, caps: known.caps, meta: { ...known.meta, ...(/CO2/.test(d.deviceType) ? { unit: 'ppm CO₂' } : {}) } });
      }
      for (const d of infraredRemoteList) {
        const kind = REMOTE[d.remoteType];
        if (!kind) continue;
        all.set(d.deviceId, { remote: kind });
        out.push({ nativeId: d.deviceId, name: d.deviceName, kind, model: 'SwitchBot remote control', caps: kind === 'climate' ? ['target', 'mode'] : ['on'], meta: kind === 'climate' ? { min: 16, max: 30, modes: ['off', ...AC] } : {} });
      }
      ctx.setDevices(out);
      listed = Date.now();
    };
    const read = async (id) => {
      const known = all.get(id);
      try {
        const s = await ask(ctx.config, `devices/${id}/status`);
        ctx.setOnline(id, true);
        ctx.setState(id, { ...known.read(s), ...(s.battery === undefined ? {} : { battery: s.battery }) });
      } catch (e) {
        if (e.code !== 'offline' || !/isn’t reachable/.test(e.message)) throw e;
        ctx.setOnline(id, false);
      }
    };
    let again = new Set();
    const poll = poller(ctx, async () => {
      if (Date.now() - listed > 3_600_000) await list();
      if (again.size) {
        const now = again;
        again = new Set();
        for (const id of now) if (all.has(id)) await read(id);
        return;
      }
      const ids = [...all].filter(([, k]) => k.read).map(([id]) => id);
      // A home with more devices than may be asked at once takes turns. Locks always come first.
      const locks = ids.filter((id) => all.get(id).kind === 'lock');
      const rest = ids.filter((id) => !locks.includes(id));
      const n = Math.min(rest.length, Math.max(1, AT_ONCE - locks.length));
      const turn = Array.from({ length: n }, (_, i) => rest[(next + i) % rest.length]);
      next = rest.length ? (next + n) % rest.length : 0;
      for (const id of [...locks, ...turn]) await read(id);
    }, { every: EVERY });
    const tell = (id, json) => ask(ctx.config, `devices/${id}/commands`, json);
    return {
      async command(id, set, dev) {
        const known = all.get(id);
        if (!known) throw new Error('Not found yet');
        if (known.remote === 'climate') {
          const now = { mode: 'cool', target: 24, ...guess.get(id) };
          if (set.mode && set.mode !== 'off') now.mode = set.mode;
          if (set.target !== undefined) now.target = Math.round(set.target);
          const off = set.mode === 'off';
          await tell(id, say('setAll', `${now.target},${AC.indexOf(now.mode) + 1},1,${off ? 'off' : 'on'}`));
          guess.set(id, now);
          ctx.setState(id, { mode: off ? 'off' : now.mode, target: now.target });
          return;
        }
        if (known.remote) { await tell(id, power(set)[0]); ctx.setState(id, { on: set.on }); return; }
        const messages = set.key?.startsWith('suction:') ? [say('PowLevel', Number(set.key.slice(8)))] : known.write({ ...set, wasOn: dev?.state?.on });
        for (const m of messages) await tell(id, m);
        again.add(id);
        poll.soon(5000);
      },
      close: poll.close,
    };
  },
};
