/*
ecobee
Version 1.0.0

For ecobee thermostats that work with Apple HomeKit: ecobee3 (after its HomeKit update), ecobee3 lite, ecobee4, SmartThermostat, Enhanced, Essential and Premium. You don’t need an iPhone, an ecobee account or the internet.

## How to connect
1. Make sure the thermostat is on your home Wi-Fi, the same network as this app.
2. Is it in Apple’s Home app, or another app that uses HomeKit? Remove it there first. It only accepts one at a time.
3. On the thermostat, open the menu, then Settings, HomeKit, and choose Enable Pairing. The words can differ a little between models. It shows an 8-digit code, perhaps next to a square QR code.
4. In this app, choose the thermostat if it was found, or type its address. On the thermostat, that’s under Settings, Wi-Fi, or look in your router’s list of devices.
5. Choose Connect, and type the 8 digits the thermostat shows.

## Good to know
- It doesn’t need to stay the only app: ecobee’s own app, Alexa and Google keep working next to this one. Only Apple’s Home app has to give up its place.
- In Auto, the thermostat has two temperatures: one to heat to, and one to cool to. If you bring them too close together, the other one moves along.
- Changing the temperature, or choosing Home, Sleep, Away or Fan on, puts the schedule on hold. How long is up to the Hold Action in the thermostat’s own settings. “Back to the schedule” ends it.
- Comfort settings you made yourself aren’t in the list, because HomeKit doesn’t pass them on. If none of the three is lit, one of those is active, or a hold.
- Room sensors appear as devices of their own, with temperature and movement. Door and window sensors show whether they’re open.
- The temperature shows changes right away. The comfort setting can take up to 5 minutes if you change it somewhere else.
- “Already paired”, but not in any app? On the thermostat, look for Reset HomeKit under Settings, Reset, or Disable Pairing under HomeKit. Resetting HomeKit doesn’t touch your schedule.
- Removing the thermostat from this app also frees it for another one, if it’s switched on at that moment.
- ecobee no longer gives new keys to people who want to connect through its website, so this uses HomeKit.
- This was tested against a simulated thermostat, not a real one.

## Version history
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { WrongPin } from '../server/lib/companion.js';
import { Accessory, lookUpAccessory, setupCode } from '../server/lib/homekit.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 1200;
const REFRESH = 5 * 60_000; // for what the thermostat doesn't report by itself. Asking more often makes some drop the connection.
const THERMOSTAT = 9;
const MODES = ['off', 'heat', 'cool', 'auto'];
const GAP = 2.8; // the 5 °F that ecobee keeps between heating and cooling, unless someone chose less

// Apple's short numbers for services and readings, and ecobee's own long ones.
const SERVICE = { thermostat: '4A', temperature: '8A', motion: '85', occupancy: '86', contact: '80' };
const C = {
  name: '23', model: '21', mode: '33', target: '35', cool: 'D', heat: '12', temperature: '11', humidity: '10', fan: 'BF', motion: '22', occupied: '71', contact: '6A', active: '75',
  comfort: 'B7DDB9A3-54BB-4572-91D2-F1F5B0510F8C', setComfort: '1B300BC2-CFFC-47FF-89F9-BD6CCF5F2853', resume: 'FA128DE6-9D7D-49A4-B6D8-4E4E234DEE38',
};
const COMFORT = ['home', 'sleep', 'away'];

// Thermostats waiting for someone to type their code.
const asking = new Map();
const forget = (host) => { const a = asking.get(host); asking.delete(host); clearTimeout(a?.timer); a?.link.close(); };

const TAKEN = 'This thermostat is already paired with another app, such as Apple’s Home app. Remove it there first, or choose Reset HomeKit in the thermostat’s settings. Then try again.';
const round = (n) => Math.round(n * 10) / 10;
const clamp = (n, c) => round(Math.min(c?.maxValue ?? 40, Math.max(c?.minValue ?? 0, n)));

/** The thermostat says which port it uses. If it doesn't answer that question, use the one ecobee normally has. */
async function reach({ host, findPort }, timeout = 4000) {
  const found = await lookUpAccessory(host, { port: findPort, timeout });
  return { found, link: await Accessory.open(host, found?.port ?? PORT) };
}

/** Signs in with keys from an earlier pairing. */
async function signedIn(config) {
  const { link } = await reach(config);
  try { await link.signIn(config.keys); return link; } catch (e) { link.close(); throw e; }
}

const ASK = (again) => ({ ask: { title: 'Type the code on the thermostat', text: `${again ? 'That took too long, so please start with a fresh code. ' : ''}The thermostat shows 8 digits, such as 123-45-678. No code? Open its menu, then Settings, HomeKit, and choose Enable Pairing.`, fields: [{ key: 'pin', label: 'Code on the thermostat', type: 'code', required: true }] } });

/** Every sensor and thermostat the ecobee passes on, as devices, and where to find their readings. */
export function describe(accessories, fallback) {
  const out = [];
  for (const { aid, services } of accessories) {
    const service = (type) => services.find((s) => s.type === type);
    const get = (s, type) => { const c = s?.characteristics.find((x) => x.type === type); return c && { ...c, aid }; };
    const name = String(get(service('3E'), C.name)?.value ?? '') || fallback;
    const model = String(get(service('3E'), C.model)?.value ?? '');
    const t = service(SERVICE.thermostat);
    const motion = get(service(SERVICE.motion), C.motion) ?? get(service(SERVICE.occupancy), C.occupied);
    if (t) {
      const chars = Object.fromEntries(['mode', 'target', 'cool', 'heat', 'temperature', 'humidity', 'fan', 'comfort', 'setComfort', 'resume'].map((k) => [k, get(t, C[k])]));
      const allowed = chars.mode?.['valid-values'];
      const range = Boolean(chars.heat && chars.cool);
      out.push({ chars, device: {
        nativeId: `${aid}`, name: /ecobee/i.test(name) ? name : `${name} thermostat`, kind: 'climate', model: `ecobee ${model.replace(/^ecobee\s*/i, '')}`.trim(), caps: ['target', ...(range ? ['range'] : []), 'mode'],
        meta: {
          min: chars.target?.minValue ?? 7.2, max: chars.target?.maxValue ?? 33.3, modes: MODES.filter((_, i) => !allowed || allowed.includes(i)),
          extraKeys: [
            ...(chars.setComfort ? [['home', 'Home'], ['sleep', 'Sleep'], ['away', 'Away']].map(([id, label]) => ({ id: `comfort:${id}`, name: label, group: 'Comfort' })) : []),
            ...(chars.fan ? [{ id: 'fan:auto', name: 'Automatic', group: 'Fan' }, { id: 'fan:on', name: 'On', group: 'Fan' }] : []),
            ...(chars.resume ? [{ id: 'resume', name: 'Back to the schedule' }] : []),
          ],
        },
      } });
      if (motion) out.push({ chars: { motion }, device: { nativeId: `${aid}-motion`, name: `${name} movement`, kind: 'sensor', model: 'In the thermostat', caps: [] } });
      continue;
    }
    const chars = { motion, temperature: get(service(SERVICE.temperature), C.temperature), contact: get(service(SERVICE.contact), C.contact) };
    if (!chars.motion && !chars.temperature && !chars.contact) continue;
    chars.active = services.flatMap((s) => (Object.values(SERVICE).includes(s.type) ? [get(s, C.active)] : [])).find(Boolean);
    out.push({ chars, device: { nativeId: `${aid}`, name: /sensor/i.test(name) ? name : `${name} sensor`, kind: 'sensor', model: 'ecobee SmartSensor', caps: [], roomHint: name } });
  }
  return out;
}

/** What a thermostat or sensor is doing, from its readings. */
export function stateOf({ device, chars }, value) {
  const v = Object.fromEntries(Object.entries(chars).filter(([, c]) => c).map(([k, c]) => [k, value(c)]));
  const number = (n) => (typeof n === 'number' ? round(n) : undefined);
  if (device.kind === 'sensor') return { temperature: number(v.temperature), motion: v.motion == null ? undefined : Boolean(Number(v.motion)), contact: v.contact == null ? undefined : Number(v.contact) === 0 };
  const mode = MODES[v.mode];
  const two = mode === 'auto' && device.caps.includes('range');
  return {
    mode, temperature: number(v.temperature), humidity: number(v.humidity),
    target: two || mode === 'off' ? null : number(v.target), heatTo: two ? number(v.heat) : null, coolTo: two ? number(v.cool) : null,
    active: [COMFORT[v.comfort] && `comfort:${COMFORT[v.comfort]}`, v.fan === 0 && 'fan:on', v.fan === 1 && 'fan:auto'].filter(Boolean),
  };
}

/** The two temperatures for Auto after a change, never closer together than the thermostat allows. */
export function bothTo({ heat, cool }, set, limits = {}) {
  const gap = Math.min(GAP, Math.max(0, cool - heat));
  if (set.target !== undefined) { const by = set.target - (heat + cool) / 2; return { heat: clamp(heat + by, limits.heat), cool: clamp(cool + by, limits.cool) }; }
  let h = clamp(set.heatTo ?? heat, limits.heat);
  let c = clamp(set.coolTo ?? cool, limits.cool);
  if (c - h < gap - 0.05) {
    if (set.coolTo === undefined) { c = clamp(h + gap, limits.cool); h = Math.min(h, round(c - gap)); } else { h = clamp(c - gap, limits.heat); c = Math.max(c, round(h + gap)); }
  }
  return { heat: h, cool: c };
}

export default {
  type: 'ecobee', name: 'ecobee', category: 'climate', ports: [PORT],
  blurb: 'ecobee thermostats and their room sensors, directly over your Wi-Fi.',
  note: 'If the thermostat is in Apple’s Home app, remove it there first. It only accepts one app of that kind at a time.',
  fields: [{ key: 'host', label: 'Thermostat address', type: 'address', required: true }],
  pairing: { title: 'Get the thermostat’s code', text: 'On the thermostat, open the menu, then Settings, HomeKit, and choose Enable Pairing. When you see an 8-digit code, choose Connect.' },

  async probe({ host, findPort }) {
    const found = await lookUpAccessory(host, { port: findPort, timeout: 2500 });
    return found?.kind === THERMOSTAT && /^(ecobee|ecb|eb-)/i.test(found.model) ? { uid: found.uid, name: found.name, config: { host } } : null;
  },

  async setup(input) {
    const host = await homeHost(input.host);
    const { findPort } = input;
    // Pairing again isn't needed while the thermostat still knows us, and it wouldn't let us.
    if (input.keys) {
      const link = await signedIn({ host, findPort, keys: input.keys }).catch(() => null);
      link?.close();
      if (link) return { uid: input.uid, name: input.name, config: { host, findPort, keys: input.keys, uid: input.uid, name: input.name } };
    }
    const code = setupCode(input.pin);
    if (input.pin && !code) throw new UserError('The code has 8 digits, such as 123-45-678. Please check it.');
    if (!code || !asking.has(host)) {
      forget(host);
      let link;
      try {
        const place = await reach({ host, findPort });
        ({ link } = place);
        if (place.found && place.found.kind !== THERMOSTAT) throw new UserError('That address belongs to something else, not a thermostat.');
        const finish = await link.pair();
        asking.set(host, { link, finish, found: place.found, timer: setTimeout(() => forget(host), 5 * 60_000) });
        link.done.then(() => { if (asking.get(host)?.link === link) forget(host); });
      } catch (e) {
        link?.close();
        if (e instanceof UserError) throw e;
        if (e.refused === 6) throw new UserError(TAKEN);
        if (e.refused === 5) throw new UserError('The thermostat got too many wrong codes. Restart it, then try again.');
        if (e.refused !== undefined) throw new UserError('The thermostat isn’t accepting anyone right now. Wait a minute, then try again.');
        throw new UserError('No thermostat answered at that address. Check the address, choose Enable Pairing under HomeKit on the thermostat, then try again.');
      }
      return ASK(Boolean(code));
    }
    const { link, finish, found } = asking.get(host);
    try {
      const keys = await finish(code);
      const uid = Buffer.from(keys.tvId, 'hex').toString().toUpperCase();
      const name = found?.name || 'ecobee';
      return { uid, name, config: { host, findPort, keys, uid, name } };
    } catch (e) {
      if (e instanceof WrongPin) throw new UserError('That code didn’t match. Choose Connect to try again, and check the code on the thermostat.', 'start-over');
      if (e.refused === 6) throw new UserError(TAKEN);
      throw e;
    } finally { forget(host); }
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
    const readable = () => items.flatMap((i) => Object.values(i.chars)).filter((c) => c?.perms?.includes('pr'));
    const refresh = async (link) => { learn(await link.read(readable().map(at))); show(); };
    const link = keepLink(ctx, async () => {
      let home;
      try { home = await signedIn(ctx.config); } catch (e) {
        throw e.refused === undefined ? e : new UserError('The thermostat no longer recognizes this app. Open Configuration and choose Pair again.');
      }
      try {
        /** Reads it all, so a room sensor that was added later shows up too. */
        const readAll = async () => {
          items = describe(await home.accessories(), ctx.config.name);
          if (!items.some((i) => i.device.kind === 'climate')) throw new UserError('That isn’t a thermostat.');
          ctx.setDevices(items.map((i) => i.device));
          await refresh(home);
          const loud = readable().filter((c) => c.perms.includes('ev') && !heard.has(at(c)));
          if (loud.length) await home.put(loud.map(({ aid, iid }) => ({ aid, iid, ev: true })));
          for (const c of loud) heard.add(at(c));
        };
        const heard = new Set();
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
        const { chars } = items.find((i) => i.device.nativeId === nativeId);
        const now = (k) => values.get(at(chars[k]));
        const write = async (list) => {
          const puts = list.filter(([k, v]) => chars[k] && v !== undefined).map(([k, value]) => ({ aid: chars[k].aid, iid: chars[k].iid, value }));
          let refused;
          try { refused = await home.put(puts); } catch (e) { if (!e.status) throw e; refused = puts; }
          if (refused.length) { refresh(home).catch(() => {}); throw new UserError('The thermostat didn’t accept that. Check whether it’s allowed in the thermostat’s own settings.'); }
          learn(puts);
        };
        if (set.mode) await write([['mode', MODES.indexOf(set.mode)]]);
        if (set.target !== undefined || set.heatTo !== undefined || set.coolTo !== undefined) {
          const mode = MODES[now('mode')];
          if (mode === 'auto' && chars.heat && chars.cool) {
            const { heat, cool } = bothTo({ heat: now('heat'), cool: now('cool') }, set, chars);
            await write([['heat', heat], ['cool', cool]]);
          } else {
            const limits = mode === 'heat' ? chars.heat : mode === 'cool' ? chars.cool : chars.target;
            const to = set.target ?? (mode === 'cool' ? set.coolTo ?? set.heatTo : set.heatTo ?? set.coolTo);
            await write([['target', clamp(to, limits ?? chars.target)]]);
          }
        }
        if (set.key === 'resume') await write([['resume', true]]);
        else if (set.key?.startsWith('comfort:')) { const n = COMFORT.indexOf(set.key.slice(8)); await write([['setComfort', n]]); if (chars.comfort) values.set(at(chars.comfort), n); }
        else if (set.key?.startsWith('fan:')) await write([['fan', set.key === 'fan:on' ? 0 : 1]]);
        show();
        // The thermostat works out the rest itself, such as the temperatures that go with Away.
        clearTimeout(soon);
        soon = setTimeout(() => refresh(home).catch((e) => ctx.log(e.message)), 1500);
      },
      close() { clearTimeout(soon); link.close(); },
    };
  },
};
