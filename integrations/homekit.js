/*
Apple HomeKit accessories
Version 1.0.1

For things that carry the “Works with Apple Home” label and use Wi-Fi or a network cable, whatever the brand: lights, plugs, switches, fans, blinds, garage doors, locks, thermostats and sensors, and hubs such as Aqara’s with everything behind them. You don’t need an iPhone.

## How to connect
1. Put the accessory on your Wi-Fi first, with its own app or an iPhone.
2. Is it in Apple’s Home app, or another app that uses HomeKit? Remove it there first. It only accepts one at a time.
3. Find its 8-digit HomeKit code. It’s on the accessory, its box or its manual, next to a small house.
4. Look up the accessory’s address in your router’s list of devices, type it here and choose Connect.
5. Type the 8 digits.

## Good to know
- Accessories that use Bluetooth or Thread don’t work this way, and neither do cameras.
- A code with 11 digits is a Matter code. Choose Matter instead of this for it. Some accessories have both codes.
- Unlocking and opening a garage door asks first. Automations and scenes can only lock and close.
- For an ecobee thermostat, choose ecobee Local instead. It knows more of what an ecobee can do.
- Removing the accessory here also frees it for another app, if it’s switched on at that moment.
- “Already paired”, but not in any app? Reset the accessory the way its manual says.
- This was tested against a simulated accessory, not a real one.

## Version history
- 1.0.1 (2026-12-30): Says where a Matter code goes.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { miredToKelvin, kelvinToMired } from '../server/lib/color.js';
import { WrongPin } from '../server/lib/companion.js';
import { Accessory, lookUpAccessory, setupCode } from '../server/lib/homekit.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';
import { pairings } from '../server/lib/pairings.js';

const REFRESH = 5 * 60_000; // for what an accessory doesn't report by itself
// Apple's short numbers for readings.
const C = {
  on: '25', brightness: '8', hue: '13', saturation: '2F', ct: 'CE', speed: '29', running: 'B0', position: '6D', to: '7C', hold: '6F', door: 'E', doorTo: '32', blocked: '24',
  lock: '1D', lockTo: '1E', mode: '33', target: '35', temperature: '11', humidity: '10', heat: '12', cool: 'D', motion: '22', occupied: '71', contact: '6A', leak: '70', smoke: '76', battery: '68', active: '75', name: '23', model: '21', label: 'E3',
};
const LAMP = '43';
const SENSORS = { '8A': 'temperature', 82: 'humidity', 85: 'motion', 86: 'occupied', 80: 'contact', 83: 'leak', 87: 'smoke' };
const MODES = ['off', 'heat', 'cool', 'auto'];
const round = (n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : undefined);
const asking = pairings(5);

/** Every service that can be used, as devices, and where to find their readings. */
export function describe(accessories, fallback) {
  const out = [];
  for (const { aid, services } of accessories) {
    const get = (s, type) => { const c = s?.characteristics.find((x) => x.type === type); return c && { ...c, aid }; };
    const about = services.find((s) => s.type === '3E');
    const name = String(get(about, C.name)?.value ?? '') || fallback;
    const model = String(get(about, C.model)?.value ?? '') || 'HomeKit accessory';
    const battery = get(services.find((s) => s.type === '96'), C.battery);
    const useful = services.filter((s) => [LAMP, '49', '47', '40', 'B7', '8C', '41', '45', '4A'].includes(s.type));
    const many = useful.length > 1;
    for (const s of useful) {
      const own = String(get(s, C.label)?.value || get(s, C.name)?.value || '');
      const all = Object.fromEntries(Object.entries(C).map(([k, type]) => [k, get(s, type)]).filter(([, c]) => c));
      const [kind, caps, meta] = kindOf(s.type, all);
      out.push({ chars: { ...all, battery }, device: { nativeId: `${aid}.${s.iid}`, name: many && own && own !== name ? (own.includes(name) ? own : `${name} ${own}`) : name, kind, model, caps, meta } });
    }
    const senses = services.filter((s) => SENSORS[s.type]);
    if (senses.length) {
      const chars = { battery };
      for (const s of senses) { const k = SENSORS[s.type]; chars[k] ??= get(s, C[k]); chars.active ??= get(s, C.active); }
      if (!useful.some((s) => s.type === '4A') || chars.motion || chars.contact) out.push({ chars, device: { nativeId: `${aid}.sensor`, name: useful.length ? `${name} sensor` : name, kind: 'sensor', model, caps: [], meta: {} } });
    }
  }
  return out;
}
function kindOf(type, c) {
  if (type === LAMP) return ['light', ['on', ...(c.brightness ? ['brightness'] : []), ...(c.hue && c.saturation ? ['color'] : []), ...(c.ct ? ['ct'] : [])], c.ct ? { ctRange: [miredToKelvin(c.ct.maxValue ?? 454), miredToKelvin(c.ct.minValue ?? 153)] } : {}];
  if (type === '40' || type === 'B7') return ['fan', ['on', ...(c.speed ? ['speed'] : [])], c.speed?.minStep > 1 ? { speeds: Math.round(100 / c.speed.minStep) } : {}];
  if (type === '8C') return ['cover', ['position', 'coverMove'], {}];
  if (type === '41') return ['cover', ['coverMove'], { garage: true }];
  if (type === '45') return ['lock', ['locked'], {}];
  if (type === '4A') { const allowed = c.mode?.['valid-values']; return ['climate', ['target', ...(c.heat && c.cool ? ['range'] : []), 'mode'], { min: c.target?.minValue ?? 10, max: c.target?.maxValue ?? 38, modes: MODES.filter((_, i) => !allowed || allowed.includes(i)) }]; }
  return ['switch', ['on'], {}];
}

/** What a device is doing, from its readings. */
export function stateOf({ device, chars }, value) {
  const v = Object.fromEntries(Object.entries(chars).filter(([, c]) => c).map(([k, c]) => [k, value(c)]));
  const yes = (n) => (n == null ? undefined : Boolean(Number(n)));
  const battery = v.battery == null ? {} : { battery: v.battery };
  const on = yes(v.on ?? v.running);
  switch (device.kind) {
    case 'light': return { on, brightness: v.brightness, ...(chars.hue ? { color: { h: Math.round(v.hue ?? 0), s: Math.round(v.saturation ?? 0) } } : {}), ...(v.ct ? { ct: miredToKelvin(v.ct) } : {}), ...battery };
    case 'fan': return { on, speed: v.speed, ...battery };
    case 'cover': return device.meta.garage ? { position: { 0: 100, 1: 0 }[v.door] ?? 50, text: yes(v.blocked) ? 'Something is in the way' : '' } : { position: v.position, ...battery };
    case 'lock': return { locked: { 0: false, 1: true }[v.lock], text: v.lock === 2 ? 'Jammed' : '', ...battery };
    case 'climate': { const mode = MODES[v.mode]; const two = mode === 'auto' && device.caps.includes('range'); return { mode, temperature: round(v.temperature), humidity: round(v.humidity), target: two || mode === 'off' ? null : round(v.target), heatTo: two ? round(v.heat) : null, coolTo: two ? round(v.cool) : null }; }
    case 'sensor': return { temperature: round(v.temperature), humidity: round(v.humidity), motion: yes(v.motion ?? v.occupied), contact: v.contact == null ? undefined : Number(v.contact) === 0, leak: yes(v.leak), smoke: yes(v.smoke), ...battery };
    default: return { on, ...battery };
  }
}

/** What to write for a command, as pairs of a reading and its new value. */
function writes({ device, chars }, set, now) {
  const power = (on) => (chars.on ? [['on', on]] : [['running', on ? 1 : 0]]);
  switch (device.kind) {
    case 'light': return [
      ...('on' in set || 'brightness' in set ? power(set.brightness === undefined ? set.on : set.brightness > 0) : []), ...(set.brightness ? [['brightness', set.brightness]] : []),
      ...(set.color ? [['hue', set.color.h], ['saturation', set.color.s]] : []),
      ...(set.ct ? [['ct', Math.min(chars.ct.maxValue ?? 454, Math.max(chars.ct.minValue ?? 153, kelvinToMired(set.ct)))]] : []),
    ];
    case 'fan': return 'speed' in set ? [...power(set.speed > 0), ...(set.speed ? [['speed', set.speed]] : [])] : power(set.on);
    case 'cover':
      if (device.meta.garage) { if (set.move === 'stop') throw new UserError('This door can’t be stopped from here.'); return [['doorTo', set.move === 'open' ? 0 : 1]]; }
      if (set.move === 'stop') return chars.hold ? [['hold', true]] : [['to', now('position')]];
      return [['to', set.position ?? (set.move === 'open' ? 100 : 0)]];
    case 'lock': return [['lockTo', set.locked ? 1 : 0]];
    case 'climate': return [
      ...(set.mode ? [['mode', MODES.indexOf(set.mode)]] : []),
      ...(set.heatTo === undefined ? [] : [['heat', set.heatTo]]), ...(set.coolTo === undefined ? [] : [['cool', set.coolTo]]),
      ...(set.target === undefined ? [] : [['target', set.target]]),
    ];
    default: return power(set.on);
  }
}

const TAKEN = 'This accessory is already paired with another app, such as Apple’s Home app. Remove it there first, or reset it the way its manual says. Then try again.';
async function reach({ host, findPort, port }, timeout = 4000) {
  const found = await lookUpAccessory(host, { port: findPort, timeout });
  if (!found && !port) throw new UserError('No HomeKit accessory answered at that address. Check that it’s switched on and on your Wi-Fi, then try again.');
  return { found, link: await Accessory.open(host, found?.port ?? port) };
}
async function signedIn(config) {
  const { link } = await reach(config);
  try { await link.signIn(config.keys); return link; } catch (e) { link.close(); throw e; }
}
const ask = () => ({ ask: { title: 'Type the HomeKit code', text: 'It has 8 digits, such as 123-45-678, and is on the accessory, its box or its manual, next to a small house. Some show it on their own screen.', fields: [{ key: 'pin', label: 'HomeKit code', type: 'code', required: true }] } });

export default {
  type: 'homekit', name: 'Apple HomeKit accessories', category: 'hubs',
  blurb: 'Lights, plugs, blinds, locks and sensors of any brand with the Apple Home label, on your Wi-Fi.',
  note: 'If it’s in Apple’s Home app, remove it there first. It only accepts one app of that kind at a time.',
  fields: [{ key: 'host', label: 'Accessory address', type: 'address', required: true }],
  pairing: { title: 'Have the HomeKit code ready', text: 'It has 8 digits and is on the accessory, its box or its manual, next to a small house. Then choose Connect.' },

  async setup(input) {
    const host = await homeHost(input.host);
    const { findPort } = input;
    if (input.keys) { // it still knows us, and wouldn't pair twice
      const link = await signedIn({ host, findPort, port: input.port, keys: input.keys }).catch(() => null);
      link?.close();
      if (link) return { uid: input.uid, name: input.name, config: { host, findPort, port: input.port, keys: input.keys, uid: input.uid, name: input.name } };
    }
    const pin = setupCode(input.pin);
    if (input.pin && !pin) throw new UserError('The code has 8 digits, such as 123-45-678. A longer one is a Matter code: go back and choose Matter for it.');
    if (!pin || !asking.get(host)) {
      let link;
      try {
        const place = await reach({ host, findPort, port: input.port });
        ({ link } = place);
        const finish = await link.pair();
        asking.keep(host, { finish, found: place.found }, () => link.close());
        link.done.then(() => { if (asking.get(host)?.finish === finish) asking.forget(host); });
      } catch (e) {
        link?.close();
        if (e instanceof UserError) throw e;
        if (e.refused === 6) throw new UserError(TAKEN);
        if (e.refused === 5) throw new UserError('The accessory got too many wrong codes. Unplug it for a moment, then try again.');
        if (e.refused !== undefined) throw new UserError('The accessory isn’t accepting anyone right now. Wait a minute, then try again.');
        throw new UserError('The accessory didn’t answer. Check that it’s switched on and on your Wi-Fi, then try again.');
      }
      if (!pin) return ask();
    }
    const { finish, found } = asking.get(host);
    try {
      const keys = await finish(pin);
      const uid = Buffer.from(keys.tvId, 'hex').toString().toUpperCase();
      const name = found?.name || 'HomeKit accessory';
      return { uid, name, config: { host, findPort, port: found?.port ?? input.port, keys, uid, name } };
    } catch (e) {
      if (e instanceof WrongPin) throw new UserError('That code didn’t match. Check it, and choose Connect to try again.', 'start-over');
      if (e.refused === 6) throw new UserError(TAKEN);
      throw e;
    } finally { asking.forget(host); }
  },

  async forget(config) {
    if (!config.keys) return;
    const link = await signedIn(config);
    try { await link.unpair(config.keys); } finally { link.close(); }
  },

  connect(ctx) {
    let items = [];
    const values = new Map();
    const at = (c) => `${c.aid}.${c.iid}`;
    const learn = (list) => { for (const c of list) if ('value' in c && !c.status) values.set(at(c), c.value); };
    const show = () => {
      for (const item of items) {
        ctx.setState(item.device.nativeId, stateOf(item, (c) => values.get(at(c))));
        if (item.chars.active) ctx.setOnline(item.device.nativeId, values.get(at(item.chars.active)) !== false);
      }
    };
    const readable = () => [...new Map(items.flatMap((i) => Object.values(i.chars)).filter((c) => c?.perms?.includes('pr')).map((c) => [at(c), c])).values()];
    /** Small accessories can't answer about a whole hub's worth at once. */
    const refresh = async (link) => { const ids = readable().map(at); for (let i = 0; i < ids.length; i += 40) learn(await link.read(ids.slice(i, i + 40))); show(); };
    const link = keepLink(ctx, async () => {
      let home;
      try { home = await signedIn(ctx.config); } catch (e) { throw e.refused === undefined ? e : new UserError('The accessory no longer recognizes this app. Open Configuration and choose Pair again.'); }
      try {
        const heard = new Set();
        const readAll = async () => {
          items = describe(await home.accessories(), ctx.config.name);
          if (!items.length) throw new UserError('This accessory has nothing this app can use yet. Cameras and televisions need their own integration.');
          ctx.setDevices(items.map((i) => i.device));
          await refresh(home);
          const loud = readable().filter((c) => c.perms.includes('ev') && !heard.has(at(c)));
          for (let i = 0; i < loud.length; i += 40) await home.put(loud.slice(i, i + 40).map(({ aid, iid }) => ({ aid, iid, ev: true })));
          for (const c of loud) heard.add(at(c));
        };
        home.onEvent = (list) => { learn(list); show(); };
        await readAll();
        const beat = setInterval(() => readAll().catch((e) => { ctx.log(e.message); home.close(); }), REFRESH);
        home.done.then(() => clearInterval(beat));
      } catch (e) { home.close(); throw e; }
      return home;
    });
    let soon;
    return {
      async command(nativeId, set) {
        const home = await link.need();
        const item = items.find((i) => i.device.nativeId === nativeId);
        const { chars } = item;
        const puts = writes(item, set, (k) => values.get(at(chars[k]))).filter(([k, v]) => chars[k] && v !== undefined).map(([k, value]) => ({ aid: chars[k].aid, iid: chars[k].iid, value }));
        let refused;
        try { refused = await home.put(puts); } catch (e) { if (!e.status) throw e; refused = puts; }
        if (refused.length) { refresh(home).catch(() => {}); throw new UserError('The accessory didn’t accept that. Check that it isn’t blocked or switched off, then try again.'); }
        learn(puts);
        if (item.device.kind !== 'cover' && item.device.kind !== 'lock') show();
        clearTimeout(soon);
        soon = setTimeout(() => refresh(home).catch((e) => ctx.log(e.message)), 1500);
      },
      close() { clearTimeout(soon); link.close(); },
    };
  },
};
