// Everything a HomeKit accessory has, as devices, for the integrations that connect through HomeKit: homekit.js for any brand, and
// aqara.js, which has the words and steps for that one. The connection itself is in homekit.js next to this file.
import { UserError } from '../core/errors.js';
import { miredToKelvin, kelvinToMired } from './color.js';
import { WrongPin } from './companion.js';
import { Accessory, lookUpAccessory, setupCode } from './homekit.js';
import { keepLink } from './link.js';
import { homeHost } from './net.js';
import { pairings } from './pairings.js';

const REFRESH = 5 * 60_000; // for what an accessory doesn't report by itself
// Apple's short numbers for readings.
const C = {
  on: '25', brightness: '8', hue: '13', saturation: '2F', ct: 'CE', speed: '29', running: 'B0', position: '6D', to: '7C', hold: '6F', door: 'E', doorTo: '32', blocked: '24',
  lock: '1D', lockTo: '1E', mode: '33', target: '35', temperature: '11', humidity: '10', heat: '12', cool: 'D', motion: '22', occupied: '71', contact: '6A', leak: '70', smoke: '76', battery: '68', active: '75', name: '23', model: '21', label: 'E3',
  light: '6B', air: '95', press: '73', index: 'CB', alarm: '66', alarmTo: '67',
};
const LAMP = '43';
const SENSORS = { '8A': 'temperature', 82: 'humidity', 85: 'motion', 86: 'occupied', 80: 'contact', 83: 'leak', 87: 'smoke', 84: 'light', '8D': 'air' };
const BUTTON = '89';
const ALARM = '7E';
const PRESSES = ['single', 'double', 'long'];
const PRESSED_FOR = 1000; // a press has no end of its own, so this is how long it shows
const AIR = ['', 'Excellent', 'Good', 'Fair', 'Not good', 'Poor'];
/** By Apple's number: at home, away, for the night, off. The last number of all, 4, is an alarm that's going off. */
const GUARDS = [['home', 'Home'], ['away', 'Away'], ['night', 'Night'], ['off', 'Off']];
const GOING_OFF = 4;
const SILENT = -70402; // a hub says this about something behind it that it can't reach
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
      const more = []; // such as every zone of a presence sensor
      for (const s of senses) {
        const k = SENSORS[s.type];
        if (chars[k] && get(s, C[k])) more.push([s, k]); else chars[k] ??= get(s, C[k]);
        chars.active ??= get(s, C.active);
      }
      if (!useful.some((s) => s.type === '4A') || chars.motion || chars.contact) out.push({ chars, device: { nativeId: `${aid}.sensor`, name: useful.length ? `${name} sensor` : name, kind: 'sensor', model, caps: [], meta: chars.light ? { unit: 'lux' } : {} } });
      const labels = named(more.map(([s]) => s), get, name, '');
      more.forEach(([s, k], i) => out.push({ chars: { [k]: get(s, C[k]), active: get(s, C.active) }, device: { nativeId: `${aid}.${s.iid}`, name: labels[i], kind: 'sensor', model, caps: [], meta: k === 'light' ? { unit: 'lux' } : {} } }));
    }
    const buttons = services.filter((s) => s.type === BUTTON && get(s, C.press));
    const labels = named(buttons, get, name, 'button ');
    buttons.forEach((s, i) => {
      const press = get(s, C.press);
      const allowed = press['valid-values'];
      // One battery for all of them, so an empty one is mentioned once.
      out.push({ chars: { press, ...(i === 0 && { battery }) }, device: { nativeId: `${aid}.${s.iid}`, name: buttons.length > 1 ? labels[i] : useful.length ? `${name} button` : name, kind: 'sensor', model, caps: [], meta: { icon: 'button', presses: PRESSES.filter((_, n) => (allowed ? allowed.includes(n) : n <= (press.maxValue ?? 2))) } } });
    });
    for (const s of services.filter((x) => x.type === ALARM && get(x, C.alarm) && get(x, C.alarmTo))) {
      const [alarm, alarmTo] = [get(s, C.alarm), get(s, C.alarmTo)];
      const own = String(get(s, C.name)?.value ?? '');
      const guards = GUARDS.filter((_, n) => !alarmTo['valid-values'] || alarmTo['valid-values'].includes(n));
      // Switching an alarm off lets someone in, so that's never done by voice.
      const extraKeys = [...guards.filter(([id]) => id === 'off'), ...guards.filter(([id]) => id !== 'off')].map(([id, label]) => ({ id, name: label, ...(id === 'off' && { byHand: true }) }));
      out.push({ chars: { alarm, alarmTo }, device: { nativeId: `${aid}.${s.iid}`, name: own && !/^security system$/i.test(own) ? own : 'Alarm', kind: 'switch', model, caps: [], meta: { icon: 'alarm', extraKeys, modes: extraKeys.map((k) => k.id) } } });
    }
  }
  return out;
}
/** Names for several of the same: their own when those tell them apart, otherwise the name of the accessory and a number. */
function named(list, get, name, word) {
  const own = list.map((s) => String(get(s, C.label)?.value || get(s, C.name)?.value || ''));
  const apart = own.every(Boolean) && new Set(own).size === own.length && !own.includes(name);
  return list.map((s, i) => (apart ? (own[i].includes(name) ? own[i] : `${name} ${own[i]}`) : `${name} ${word}${get(s, C.index)?.value ?? (word ? i + 1 : i + 2)}`));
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
  if (chars.press) return battery; // what was pressed is only told at that moment
  if (chars.alarm) {
    const [now, to] = [v.alarm, v.alarmTo];
    const [id, name] = GUARDS[now === GOING_OFF ? to : now] ?? [];
    const next = now !== GOING_OFF && to !== undefined && to !== now && GUARDS[to];
    return id ? { mode: id, active: [id], alarm: now === GOING_OFF, text: next ? `${name}, ${next[1]} comes next` : '' } : {};
  }
  switch (device.kind) {
    case 'light': return { on, brightness: v.brightness, ...(chars.hue ? { color: { h: Math.round(v.hue ?? 0), s: Math.round(v.saturation ?? 0) } } : {}), ...(v.ct ? { ct: miredToKelvin(v.ct) } : {}), ...battery };
    case 'fan': return { on, speed: v.speed, ...battery };
    case 'cover': return device.meta.garage ? { position: { 0: 100, 1: 0 }[v.door] ?? 50, text: yes(v.blocked) ? 'Something is in the way' : '' } : { position: v.position, ...battery };
    case 'lock': return { locked: { 0: false, 1: true }[v.lock], text: v.lock === 2 ? 'Jammed' : '', ...battery };
    case 'climate': { const mode = MODES[v.mode]; const two = mode === 'auto' && device.caps.includes('range'); return { mode, temperature: round(v.temperature), humidity: round(v.humidity), target: two || mode === 'off' ? null : round(v.target), heatTo: two ? round(v.heat) : null, coolTo: two ? round(v.cool) : null }; }
    case 'sensor': return { temperature: round(v.temperature), humidity: round(v.humidity), motion: yes(v.motion ?? v.occupied), contact: v.contact == null ? undefined : Number(v.contact) === 0, leak: yes(v.leak), smoke: yes(v.smoke), value: round(v.light), ...(v.air ? { airQuality: AIR[v.air] } : {}), ...battery };
    default: return { on, ...battery };
  }
}

/** What to write for a command, as pairs of a reading and its new value. */
function writes({ device, chars }, set, now) {
  const power = (on) => (chars.on ? [['on', on]] : [['running', on ? 1 : 0]]);
  if (chars.alarmTo) return [['alarmTo', GUARDS.findIndex(([id]) => id === set.key)]];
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

async function reach({ host, findPort, port }, words) {
  const found = await lookUpAccessory(host, { port: findPort, timeout: 4000 });
  if (!found && !port) throw new UserError(words.silent);
  return { found, link: await Accessory.open(host, found?.port ?? port) };
}
async function signedIn(config, words) {
  const { link } = await reach(config, words);
  try { await link.signIn(config.keys); return link; } catch (e) { link.close(); throw e; }
}

/** What people read. A brand with accessories of one kind can say it more precisely. */
const WORDS = {
  it: 'The accessory',
  silent: 'No HomeKit accessory answered at that address. Check that it’s switched on and on your Wi-Fi, then try again.',
  closed: 'The accessory didn’t answer. Check that it’s switched on and on your Wi-Fi, then try again.',
  taken: 'This accessory is already paired with another app, such as Apple’s Home app. Remove it there first, or reset it the way its manual says. Then try again.',
  code: 'It has 8 digits, such as 123-45-678, and is on the accessory, its box or its manual, next to a small house. Some show it on their own screen.',
  empty: 'This accessory has nothing this app can use yet. Cameras and televisions need their own integration.',
  name: 'HomeKit accessory',
};

/**
 * `setup`, `forget` and `connect` for an integration that connects through HomeKit.
 * @param own the words in `WORDS` that are different for this brand
 * @param usual the port to try when the accessory doesn't say which one it uses
 */
export function throughHomeKit(own = {}, usual) {
  const words = { ...WORDS, ...own };
  const ask = () => ({ ask: { title: 'Type the HomeKit code', text: words.code, fields: [{ key: 'pin', label: 'HomeKit code', type: 'code', required: true }] } });
  return {
    async setup(input) {
      const host = await homeHost(input.host);
      const { findPort } = input;
      if (input.keys) { // it still knows us, and wouldn't pair twice
        const link = await signedIn({ host, findPort, port: input.port, keys: input.keys }, words).catch(() => null);
        link?.close();
        if (link) return { uid: input.uid, name: input.name, config: { host, findPort, port: input.port, keys: input.keys, uid: input.uid, name: input.name } };
      }
      const pin = setupCode(input.pin);
      if (input.pin && !pin) throw new UserError('The code has 8 digits, such as 123-45-678. A longer one is a Matter code: go back and choose Matter for it.');
      if (!pin || !asking.get(host)) {
        let link;
        try {
          const place = await reach({ host, findPort, port: input.port ?? usual }, words);
          ({ link } = place);
          const finish = await link.pair();
          asking.keep(host, { finish, found: place.found }, () => link.close());
          link.done.then(() => { if (asking.get(host)?.finish === finish) asking.forget(host); });
        } catch (e) {
          link?.close();
          if (e instanceof UserError) throw e;
          if (e.refused === 6) throw new UserError(words.taken);
          if (e.refused === 5) throw new UserError(`${words.it} got too many wrong codes. Unplug it for a moment, then try again.`);
          if (e.refused !== undefined) throw new UserError(`${words.it} isn’t accepting anyone right now. Wait a minute, then try again.`);
          throw new UserError(words.closed);
        }
        if (!pin) return ask();
      }
      const { finish, found } = asking.get(host);
      try {
        const keys = await finish(pin);
        const uid = Buffer.from(keys.tvId, 'hex').toString().toUpperCase();
        const name = found?.name || words.name;
        return { uid, name, config: { host, findPort, port: found?.port ?? input.port ?? usual, keys, uid, name } };
      } catch (e) {
        if (e instanceof WrongPin) throw new UserError('That code didn’t match. Check it, and choose Connect to try again.', 'start-over');
        if (e.refused === 6) throw new UserError(words.taken);
        throw e;
      } finally { asking.forget(host); }
    },

    async forget(config) {
      if (!config.keys) return;
      const link = await signedIn(config, words);
      try { await link.unpair(config.keys); } finally { link.close(); }
    },

    connect(ctx) {
      let items = [];
      const values = new Map();
      const at = (c) => `${c.aid}.${c.iid}`;
      const silent = new Set(); // readings the accessory can't get, from something behind it that doesn't answer
      const learn = (list) => {
        for (const c of list) {
          if (c.status === SILENT) silent.add(at(c)); else silent.delete(at(c));
          if ('value' in c && !c.status) values.set(at(c), c.value);
        }
      };
      /** Its battery may still say what it was, so that doesn't count. */
      const answers = ({ chars: { active, battery, ...rest } }) => {
        const live = Object.values(rest).filter((c) => c?.perms?.includes('ev'));
        return (!active || values.get(at(active)) !== false) && !(live.length && live.every((c) => silent.has(at(c))));
      };
      const show = () => {
        for (const item of items) {
          ctx.setState(item.device.nativeId, stateOf(item, (c) => values.get(at(c))));
          ctx.setOnline(item.device.nativeId, answers(item));
        }
      };
      const ends = new Map(); // button -> when it's no longer pressed
      const pressed = (list) => {
        for (const c of list) {
          const { device } = items.find((i) => i.chars.press && at(i.chars.press) === at(c)) ?? {};
          if (!device || !PRESSES[c.value]) continue;
          clearTimeout(ends.get(device.nativeId));
          ctx.setState(device.nativeId, { press: '' }); // twice the same in a row is still twice
          ctx.setState(device.nativeId, { press: PRESSES[c.value] });
          ends.set(device.nativeId, setTimeout(() => ctx.setState(device.nativeId, { press: '' }), PRESSED_FOR));
        }
      };
      const readable = () => [...new Map(items.flatMap((i) => Object.values(i.chars)).filter((c) => c?.perms?.includes('pr')).map((c) => [at(c), c])).values()];
      /** Small accessories can't answer about a whole hub's worth at once. */
      const refresh = async (link) => { const ids = readable().map(at); for (let i = 0; i < ids.length; i += 40) learn(await link.read(ids.slice(i, i + 40))); show(); };
      const link = keepLink(ctx, async () => {
        let home;
        try { home = await signedIn(ctx.config, words); } catch (e) { throw e.refused === undefined ? e : new UserError(`${words.it} no longer recognizes this app. Open Configuration and choose Pair again.`); }
        try {
          const heard = new Set();
          const readAll = async () => {
            items = describe(await home.accessories(), ctx.config.name);
            if (!items.length) throw new UserError(words.empty);
            ctx.setDevices(items.map((i) => i.device));
            for (const i of items) if (i.chars.press && !ends.has(i.device.nativeId)) ctx.setState(i.device.nativeId, { press: '' });
            await refresh(home);
            const loud = readable().filter((c) => c.perms.includes('ev') && !heard.has(at(c)));
            for (let i = 0; i < loud.length; i += 40) await home.put(loud.slice(i, i + 40).map(({ aid, iid }) => ({ aid, iid, ev: true })));
            for (const c of loud) heard.add(at(c));
          };
          home.onEvent = (list) => { learn(list); show(); pressed(list); };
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
          if (refused.length) { refresh(home).catch(() => {}); throw new UserError(`${words.it} didn’t accept that. Check that nothing is blocked or switched off, then try again.`); }
          learn(puts);
          if (item.device.kind !== 'cover' && item.device.kind !== 'lock') show();
          clearTimeout(soon);
          soon = setTimeout(() => refresh(home).catch((e) => ctx.log(e.message)), 1500);
        },
        close() { clearTimeout(soon); for (const t of ends.values()) clearTimeout(t); link.close(); },
      };
    },
  };
}
