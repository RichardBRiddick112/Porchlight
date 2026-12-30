/*
ESPHome
Version 1.1.0

For ESP32 and ESP8266 boards that run ESPHome, and for products that come with it: relays, lights, fans, blinds, garage doors, thermostats, buttons and sensors you made yourself or bought ready-made. Also for speakers you can talk to, such as Home Assistant Voice.

## How to connect
A device you make in Settings, ESPHome is added by itself. These steps are for a device that already runs ESPHome.
1. Choose it if it was found, or type its address. It’s in your router’s list of devices, and looks like 192.168.1.20.
2. Type its encryption key. In ESPHome, open the device’s menu and choose “Show API key”. It’s also in the device’s configuration, under “api” and “encryption”, and ends with an equals sign.
3. Choose Connect. Leave the key empty only if the device has none.

## Home Assistant Voice
It works without Home Assistant. It’s made for it, so its own papers only talk about that.
1. Choose who listens and answers in Settings, Voice, if you haven’t yet.
2. Put the device on your Wi-Fi. Plug it into a computer with a USB cable that can carry data, open web.esphome.io there in Chrome or Edge, choose Connect, and then Configure Wi-Fi in the menu with three dots.
3. Add it here. It has no key yet, so leave that empty: Porchlight makes one and gives it to the device.
4. Choose its room. “Turn off the lights” then means the lights in that room.
5. Say “Okay Nabu” and what you want. You can choose another wake word on the device’s page.

If Home Assistant already uses it, it has a key that Porchlight doesn’t know. Remove it there first. Then hold its middle button for about 25 seconds, until the second sound. It forgets everything, also your Wi-Fi, so start again at step 2.

## Good to know
- Everything goes straight to the device over your own network. No account or cloud is needed, and changes show up at once.
- Settings and measurements about the device itself, such as its Wi-Fi signal, aren’t shown. In the device’s configuration those have an “entity_category”.
- A contact without a “device_class”, such as an alarm zone, counts as a door: on is open, off is closed. If it’s the other way around, set “inverted: true” on its pin.
- A lock that asks for a code, an alarm panel and a camera don’t work here.
- A device you talk to can only listen for one home system at a time: the last one that asked.
- It only sends sound after it heard its wake word. Timers don’t work on it yet.
- Talking was tested with a simulated device, not with a real Home Assistant Voice.
- Devices that sleep to save their battery show as not responding while they sleep.
- This was tested with ESPHome 2026.12 running on a computer, not on a real board.

## Version history
- 1.1.0 (2026-12-30): Talk to your home through devices with a microphone, such as Home Assistant Voice.
- 1.0.0 (2026-12-27): First version.
*/
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { hsToRgb, miredToKelvin, rgbToHs } from '../server/lib/color.js';
import { giveKey, NO_KEY, openEsphome, PORT, readKey, secureLine } from '../server/lib/esphome-api.js';
import { hasVoice, VoiceLine } from '../server/lib/esphome-voice.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const tidyMac = (mac) => String(mac ?? '').replace(/[^0-9a-f]/gi, '').toLowerCase();
/** "garage-door" becomes "Garage door". */
const tidyName = (name) => String(name).replace(/[-_]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
const round = (n, decimals = 1) => Number(n.toFixed(Math.min(Math.max(decimals, 0), 6)));
const percent = (n) => Math.min(100, Math.max(0, Math.round(n * 100)));
const celsius = (n, unit) => round(/F/.test(unit ?? '') ? (n - 32) * 5 / 9 : /^K$/.test(unit ?? '') ? n - 273.15 : n, 2);
const idOf = (e) => `${e.message.replace(':state', '')}-${e.key}${e.deviceId ? `-${e.deviceId}` : ''}`;

// What the bits of a light's color mode mean.
const [LEVEL, WARMTH, MIXED, COLOR] = [2, 8, 16, 32];
const MODES = ['off', 'auto', 'cool', 'heat', 'fan_only', 'dry', 'auto'];
const BOTH = 1; // heats and cools between two temperatures
const PRESS = { play: 0, pause: 1, mute: 3, unmute: 4 };

/** What a contact tells, by what the maker says it's for. */
function contactState(deviceClass, on) {
  if (['motion', 'occupancy', 'presence', 'moving'].includes(deviceClass)) return { motion: on };
  if (deviceClass === 'moisture') return { leak: on };
  if (['smoke', 'gas', 'carbon_monoxide', 'heat'].includes(deviceClass)) return { smoke: on };
  return { contact: !on };
}
const meterOf = (e) => (e.deviceClass === 'temperature' && /[CFK]$/.test(e.unit) ? 'temperature' : e.deviceClass === 'humidity' ? 'humidity' : e.deviceClass === 'battery' ? 'battery' : e.deviceClass === 'power' && e.unit === 'W' ? 'power' : 'value');

/** How far one press goes: a step, or enough steps to get from one end to the other in about twenty presses. */
const nudgeOf = (e) => { const step = e.step || 1; return Math.max(step, Math.round((e.max - e.min) / 20 / step) * step); };

/** Says how the app should show one thing the device has, or nothing if it has no use for it. */
function describe(e) {
  switch (e.message) {
    case 'light': {
      const can = (bit) => e.modes.some((m) => m & bit);
      return {
        kind: 'light', caps: ['on', can(LEVEL) && 'brightness', can(COLOR) && 'color', can(WARMTH | MIXED) && 'ct'].filter(Boolean),
        meta: { ...(can(WARMTH | MIXED) && e.minMireds > 0 && e.maxMireds > e.minMireds && { ctRange: [miredToKelvin(e.maxMireds), miredToKelvin(e.minMireds)] }), ...(e.effects.length && { extraKeys: e.effects.map((x) => ({ id: `effect:${x}`, name: x })) }) },
      };
    }
    case 'switch': case 'valve': return { kind: 'switch', caps: ['on'] };
    case 'fan': return { kind: 'fan', caps: ['on', ...(e.speed ? ['speed'] : [])], meta: e.speeds > 1 && e.speeds < 7 ? { speeds: e.speeds } : {} };
    case 'cover': return { kind: 'cover', caps: ['coverMove', ...(e.position ? ['position'] : [])], meta: ['garage', 'gate'].includes(e.deviceClass) ? { garage: true } : {} };
    case 'lock': return e.needsCode ? null : { kind: 'lock', caps: ['locked'] };
    case 'climate': {
      const modes = [...new Set(e.modes.map((m) => MODES[m]).filter(Boolean))];
      return { kind: 'climate', caps: ['target', ...(twoPoint(e) ? ['range'] : []), ...(modes.length > 1 ? ['mode'] : [])], meta: { min: celsius(e.min, 'C'), max: celsius(e.max, 'C'), modes } };
    }
    case 'media_player': return { kind: 'media', caps: ['playback', 'volume', 'mute'] };
    case 'button': return ['restart', 'identify', 'update'].includes(e.deviceClass) ? null : { kind: 'switch', caps: [], meta: { extraKeys: [{ id: 'press', name: 'Press' }] } };
    case 'select': return { kind: 'switch', caps: [], meta: { extraKeys: e.options.map((o) => ({ id: `option:${o}`, name: o, group: 'Choose' })) } };
    case 'number': return { kind: 'switch', caps: [], meta: { unit: e.unit, extraKeys: [{ id: 'lower', name: 'Lower' }, { id: 'higher', name: 'Higher' }] } };
    case 'binary_sensor': return { kind: 'sensor', caps: [] };
    case 'sensor': return { kind: 'sensor', caps: [], ...(meterOf(e) === 'value' && { meta: { unit: e.unit } }) };
    case 'text_sensor': return { kind: 'sensor', caps: [] };
    default: return null;
  }
}
const twoPoint = (e) => e.twoPoint || Boolean(e.features & 6);

/** Turns what the device has into the app's devices. Things that belong together, such as a plug and what it uses, become one. */
export function sortOut(entities, about) {
  const main = about.friendlyName || tidyName(about.name);
  const talks = hasVoice(about);
  // It rings for timers, which Porchlight doesn't have.
  const useful = entities.filter((e) => !(talks && e.message === 'switch' && e.name === 'Timer ringing') && !e.disabled && !e.category && !e.isStatus && !(e.message === 'sensor' && ['timestamp', 'date'].includes(e.deviceClass)));
  const only = (test) => { const all = useful.filter(test); return all.length === 1 ? all[0] : null; };
  const joined = new Map(); // what's shown as part of something else -> that
  const plug = only((e) => e.message === 'switch');
  const watts = only((e) => e.message === 'sensor' && meterOf(e) === 'power');
  if (plug && watts) joined.set(idOf(watts), idOf(plug));
  const [warmth, damp] = ['temperature', 'humidity'].map((k) => only((e) => e.message === 'sensor' && meterOf(e) === k));
  if (warmth && damp) joined.set(idOf(damp), idOf(warmth));
  const batteries = useful.filter((e) => e.message === 'sensor' && meterOf(e) === 'battery');
  const shown = useful.filter((e) => !joined.has(idOf(e)) && !batteries.includes(e)).map((e) => [e, describe(e)]).filter(([, d]) => d);
  const nameOf = (e) => (!e.name || shown.length === 1 ? main : e.name.toLowerCase().includes(main.toLowerCase()) ? e.name : `${main} ${e.name.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`);
  const model = about.project ? tidyName(about.project.split('.').at(-1)) : 'ESPHome';
  const devices = shown.map(([e, d]) => ({ nativeId: idOf(e), name: nameOf(e), model, ...(about.area && { roomHint: about.area }), meta: {}, ...d }));
  // Talking belongs to its speaker. One without a speaker of its own to control is only something to talk to.
  let voice = null;
  if (talks) {
    const speaker = shown.find(([e]) => e.message === 'media_player');
    voice = speaker ? idOf(speaker[0]) : 'voice';
    if (!speaker) devices.push({ nativeId: voice, name: shown.length ? `${main} voice` : main, model, ...(about.area && { roomHint: about.area }), kind: 'sensor', caps: [], meta: {} });
    const d = devices.find((x) => x.nativeId === voice);
    d.meta = { ...d.meta, voice: true };
  }
  return {
    voice, joined, batteries: new Set(batteries.map(idOf)),
    entities: new Map(useful.map((e) => [idOf(e), e])),
    devices,
  };
}

/** What a message says about one of them, in the app's words. */
export function readState(e, m) {
  switch (e.message) {
    case 'light': {
      const colored = Boolean(m.mode & COLOR) && m.colorBrightness > 0;
      return {
        on: m.on, ...(m.brightness > 0 && { brightness: Math.max(1, percent(m.brightness)) }), colorMode: colored ? 'color' : 'white',
        ...(m.mode & COLOR && { color: rgbToHs(m.red * 255, m.green * 255, m.blue * 255) }), ...(m.mireds > 0 && { ct: miredToKelvin(m.mireds) }),
      };
    }
    case 'switch': return m.missing ? {} : { on: m.state };
    case 'valve': return { on: m.position > 0 };
    case 'fan': return { on: m.on, ...(e.speeds > 0 && m.level > 0 && { speed: Math.round(m.level / e.speeds * 100) }) };
    case 'cover': return { position: percent(m.position) };
    // While it's turning, or stuck halfway, nobody should think the door is locked.
    case 'lock': return m.state ? { locked: m.state === 1 } : {};
    case 'climate': {
      const mode = MODES[m.mode];
      const t = (n) => (Number.isFinite(n) ? celsius(n, 'C') : null);
      const between = twoPoint(e) && mode === 'auto';
      return {
        mode, ...(t(m.now) !== null && (e.hasNow || Boolean(e.features & 1)) && { temperature: t(m.now) }),
        target: twoPoint(e) ? (between ? null : t(mode === 'cool' ? m.high : m.low)) : t(m.target),
        ...(twoPoint(e) && { heatTo: between ? t(m.low) : null, coolTo: between ? t(m.high) : null }),
        note: { 2: 'cooling', 3: 'heating', 5: 'drying', 6: 'fan on' }[m.action] ?? '',
      };
    }
    case 'media_player': return { playback: { 2: 'playing', 3: 'paused' }[m.state] ?? 'idle', volume: percent(m.volume), muted: m.muted };
    case 'binary_sensor': return m.missing ? {} : contactState(e.deviceClass, m.state);
    case 'sensor': {
      if (m.missing || !Number.isFinite(m.state)) return {};
      const what = meterOf(e);
      return { [what]: what === 'temperature' ? celsius(m.state, e.unit.slice(-1)) : round(m.state, what === 'value' ? e.decimals : 1) };
    }
    case 'text_sensor': return m.missing ? {} : { text: m.state.slice(0, 200) };
    case 'number': return m.missing || !Number.isFinite(m.state) ? {} : { value: round(m.state, 4) };
    case 'select': return m.missing ? {} : { active: [`option:${m.state}`] };
    default: return {};
  }
}

/** What to send for a command. */
export function toMessage(e, set, state) {
  const base = { key: e.key, ...(e.deviceId && { deviceId: e.deviceId }) };
  switch (e.message) {
    case 'light': {
      const out = { ...base, ...(set.on !== undefined && { hasOn: true, on: set.on }), ...(set.brightness && { hasBrightness: true, brightness: set.brightness / 100 }) };
      if (set.color) { const [r, g, b] = hsToRgb(set.color); Object.assign(out, { hasRgb: true, red: r / 255, green: g / 255, blue: b / 255, hasColorBrightness: true, colorBrightness: 1 }); }
      if (set.ct) {
        const mireds = Math.min(e.maxMireds || 500, Math.max(e.minMireds || 153, 1e6 / set.ct));
        const whites = e.modes.filter((m) => m & (WARMTH | MIXED));
        Object.assign(out, { hasMode: true, mode: whites.find((m) => !(m & COLOR)) ?? whites[0], hasMireds: true, mireds });
      }
      if (set.key) Object.assign(out, { hasOn: true, on: true, hasEffect: true, effect: set.key.slice(7) });
      return out;
    }
    case 'switch': return { ...base, state: set.on };
    case 'valve': return { ...base, hasPosition: true, position: set.on ? 1 : 0 };
    case 'fan': return { ...base, hasOn: true, on: set.on ?? true, ...(set.speed && e.speeds > 0 && { hasLevel: true, level: Math.max(1, Math.round(set.speed / 100 * e.speeds)) }) };
    case 'cover': return set.move === 'stop' ? { ...base, stop: true } : { ...base, hasPosition: true, position: set.move ? Number(set.move === 'open') : set.position / 100 };
    case 'lock': return { ...base, command: set.locked ? 1 : 0 };
    case 'climate': {
      const out = { ...base };
      if (set.mode) { const n = set.mode === 'auto' && e.modes.includes(BOTH) ? BOTH : e.modes.find((m) => MODES[m] === set.mode); Object.assign(out, { hasMode: true, mode: n }); }
      const cooling = (set.mode ?? state.mode) === 'cool';
      if (set.target !== undefined) Object.assign(out, !twoPoint(e) ? { hasTarget: true, target: set.target } : cooling ? { hasHigh: true, high: set.target } : { hasLow: true, low: set.target });
      if (set.heatTo !== undefined) Object.assign(out, { hasLow: true, low: set.heatTo });
      if (set.coolTo !== undefined) Object.assign(out, { hasHigh: true, high: set.coolTo });
      return out;
    }
    case 'media_player': {
      const press = set.playback ?? (set.muted === undefined ? null : set.muted ? 'mute' : 'unmute');
      return { ...base, ...(press in PRESS && { hasCommand: true, command: PRESS[press] }), ...(set.volume !== undefined && { hasVolume: true, volume: set.volume / 100 }) };
    }
    case 'button': return base;
    case 'select': return { ...base, state: set.key.slice(7) };
    case 'number': return { ...base, state: Math.min(e.max, Math.max(e.min, round((state.value ?? e.min) + (set.key === 'higher' ? 1 : -1) * nudgeOf(e), 4))) };
    default: throw new UserError("This device can't do that.");
  }
}

/** Asks a device with a key who it is. It says that much before it wants to know the key. */
const greet = (host, port) => new Promise((resolve) => {
  const line = secureLine(randomBytes(32));
  const socket = net.connect({ host, port });
  let got = Buffer.alloc(0);
  const end = (v) => { clearTimeout(late); socket.destroy(); resolve(v); };
  const late = setTimeout(() => end(null), 2500);
  socket.on('connect', () => socket.write(line.start));
  socket.on('error', () => end(null));
  socket.on('close', () => end(null));
  socket.on('data', (d) => {
    got = Buffer.concat([got, d]);
    if (got[0] !== 1) { end(null); return; }
    if (got.length < 3 || got.length < 3 + got.readUInt16BE(1)) return;
    const hello = got.subarray(3, 3 + got.readUInt16BE(1));
    const [name, mac = ''] = hello.subarray(1).toString().split('\0');
    end(hello[0] === 1 && name ? { name, mac } : null);
  });
});

export default {
  type: 'esphome',
  name: 'ESPHome',
  category: 'hubs',
  blurb: 'Boards and gadgets that run ESPHome: relays, lights, fans, blinds, locks, thermostats and sensors. Also Home Assistant Voice, to talk to your home.',
  note: 'Making a new device, or changing one? That’s in Settings, ESPHome.',
  fields: [
    { key: 'host', label: 'Device address', type: 'address', required: true },
    { key: 'key', label: 'Encryption key', type: 'text', secret: true, help: 'From ESPHome: the device’s menu, “Show API key”. Leave it empty if the device has none, such as a new Home Assistant Voice.' },
    { key: 'port', label: 'Port', help: 'Only if you changed it in the device’s configuration. Normally 6053.' },
  ],
  ports: [PORT],

  async probe({ host, port }) {
    let device = null;
    try {
      const l = await openEsphome({ host, port }, { timeout: 3000 });
      l.close();
      device = { name: l.about.name, mac: l.about.mac, title: l.about.friendlyName, ask: [] };
    } catch (e) {
      if (!(e instanceof UserError) || e.code !== 'password') return null;
      const hello = await greet(host, port);
      // One that never got a key doesn't need to be asked about it: it gets one when it's added.
      const fresh = hello && await openEsphome({ host, port, key: NO_KEY }, { timeout: 3000 }).then((l) => { l.close(); return l.about; }, () => null);
      if (hello) device = { ...hello, title: fresh?.friendlyName, ask: fresh ? [] : ['key'] };
    }
    return device && { uid: tidyMac(device.mac) || device.name, name: device.title || tidyName(device.name), config: { host, ...(port !== PORT && { port }), node: device.name }, ask: device.ask };
  },

  async setup(input) {
    const host = await homeHost(input.host);
    const config = { host, ...(input.port && { port: input.port }), key: String(input.key ?? '').trim() };
    // Half a key is a mistake that's easy to make when copying. Anything shorter could be an old device's password.
    if (config.key.length > 30 && !readKey(config.key)) throw new UserError('That encryption key isn’t complete. It has 44 characters and ends with an equals sign.', 'password');
    let fresh = false;
    const l = await openEsphome(config).catch(async (e) => {
      if (config.key || e.code !== 'password') throw e;
      const line = await openEsphome({ ...config, key: NO_KEY }).catch(() => { throw e; });
      fresh = true;
      return line;
    }).catch((e) => { throw config.key && e.hungUp && !(e instanceof UserError) ? new UserError('The device hung up right away. Maybe it doesn’t use a key: leave the key empty and try again.', 'password') : e; });
    l.close();
    // What people say shouldn't be readable for others on the Wi-Fi, so a device with a microphone gets a key.
    const talks = hasVoice(l.about);
    if (fresh || (talks && l.about.takesKey)) {
      config.key = await giveKey({ ...config, key: NO_KEY }).catch(() => '');
      if (!config.key) throw new UserError('The device didn’t take the key that Porchlight made for it. Unplug it, plug it in again and wait a minute. Then try once more.');
      config.ours = config.key;
      await new Promise((r) => { setTimeout(r, 500); }); // it starts using it a moment later
    } else if (input.ours && input.ours === config.key) config.ours = input.ours;
    if (talks) config.talk = input.talk ?? true;
    return { uid: tidyMac(l.about.mac) || l.about.name, name: l.about.friendlyName || tidyName(l.about.name), config: { ...config, node: l.about.name } };
  },

  /** Someone else, or Porchlight later on, can only use it when it forgets the key we made. */
  async forget(config) { if (config.ours && config.ours === config.key) await giveKey(config, ''); },

  connect(ctx) {
    let home = null;
    let voice = null; // the conversation line, while someone wants to talk through it
    let words = { words: [], active: [] };
    let problem = '';
    const last = new Map(); // what came last, for things that are shown together
    const hear = (m) => {
      if (m.message === 'voice:words') { words = m; return; }
      if (m.message.startsWith('voice:')) { voice?.hear(m); return; }
      if (!home || !m.message.endsWith(':state')) return;
      const id = idOf(m);
      const e = home.entities.get(id);
      if (!e) return;
      const state = readState(e, m);
      if (home.batteries.has(id)) { for (const d of home.devices) if (d.kind === 'sensor') ctx.setState(d.nativeId, state); return; }
      const to = home.joined.get(id) ?? id;
      last.set(to, { ...last.get(to), ...state });
      ctx.setState(to, state);
    };
    const link = keepLink(ctx, async () => {
      const l = await openEsphome(ctx.config, { onMessage: hear });
      try {
        home = sortOut(await l.ask('ListEntities', 'ListDone'), l.about);
        ctx.setDevices(home.devices);
        if (ctx.config.node !== l.about.name) ctx.saveConfig({ node: l.about.name });
        l.send('Subscribe');
        if (home.voice) {
          // One that was here before Porchlight could listen may talk to another system. Its owner decides.
          if (ctx.config.talk === undefined) ctx.saveConfig({ talk: false });
          const player = [...home.entities.values()].find((e) => idOf(e) === home.voice);
          voice = new VoiceLine({
            send: l.send, can: l.about.voice, formats: player?.formats ?? [], talk: (sound) => ctx.talk(home.voice, sound),
            handOut: (bytes, type) => ctx.handOut(bytes, type, { host: ctx.config.host, local: l.local }), trouble: (text) => { problem = text; },
          });
          l.send('voice:words?');
          if (ctx.config.talk) voice.join();
          l.done.then(() => voice?.close());
        }
      } catch (e) { l.close(); throw e; }
      return l;
    });
    return {
      async command(nativeId, set) {
        const l = await link.need();
        const e = home?.entities.get(nativeId);
        if (!e) throw new UserError('This device doesn’t have that any more. Look at its configuration in Settings, ESPHome.');
        l.send(`${e.message}:set`, toMessage(e, set, last.get(nativeId) ?? {}));
      },
      voice: () => ({ on: Boolean(ctx.config.talk), words: words.words, word: words.active[0] ?? '', problem }),
      async setVoice(_, { on, word }) {
        const l = await link.need();
        if (word !== undefined) {
          if (!words.words.some((w) => w.id === word)) throw new UserError('Please choose one of the wake words in the list.');
          l.send('voice:choose', { active: [word] });
          words = { ...words, active: [word] };
          l.send('voice:words?');
        }
        if (on !== undefined) { ctx.saveConfig({ talk: on }); problem = ''; voice?.join(on); }
      },
      close() { voice?.close(); link.close(); },
    };
  },
};
