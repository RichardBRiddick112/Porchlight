/*
Vera
Version 1.1.0

For Vera Z-Wave hubs, such as the VeraEdge, VeraPlus, VeraSecure and VeraLite. Everything you added to the Vera shows up here.

## How to connect
1. Add your lights, locks and sensors to the Vera first, in the Vera app or on its website.
2. On the Vera’s website, open Users & Account Info, then Security. Make sure “Secure your Vera” is not ticked. With it on, the Vera refuses other apps in your home.
3. Choose the Vera if it was found, or type its address. It’s in your router’s list of devices, and looks like 192.168.1.20.
4. Choose Connect.

## Good to know
- The app talks to the Vera directly, inside your home. It doesn’t need a Vera account or the internet.
- It works with lights, dimmers, color bulbs, plugs, fan controllers, shades, locks, thermostats, garage doors, and sensors for doors, motion, water, smoke, temperature and humidity.
- A dimmer with “fan” in its name is shown as a fan. Change the name on the Vera if that’s wrong.
- Your Vera scenes are in one device called “Vera scenes”, with a button for each. Activities, scenes and automations here can use those buttons too.
- Garage doors are left alone when you open or close all shades, and they can have a Garage activity. The app shows what the door reports, so it says “Closed” only once it is.
- A sensor or alarm zone that the Vera doesn’t describe, such as “Zone 2”, says “Open” when it’s tripped and “Closed” when it isn’t. Water, smoke or movement is recognized by its name.
- Sirens, cameras and carbon monoxide alarms aren’t shown. Keep using the Vera for those.
- With “Secure your Vera” off, any device on your home network can control the Vera. Keep guests on a separate Wi-Fi network.
- A Vera that was changed to the newer Ezlo Linux software works in another way and isn’t supported yet.
- The Vera restarts itself after you add or change something on it. Its devices may be unavailable here for a minute.
- This was tested against a simulated Vera, not a real one.

## Version history
- 1.1.0 (2026-12-26): Lists alarm zones and other sensors when the Vera doesn’t say what kind they are. They read “Open” or “Closed”.
- 1.0.1 (2026-12-24): Explained the Garage activity in these notes.
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { getJson, homeHost, portOpen, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 3480;
const EZLO_PORT = 17000; // only open on the newer Ezlo Linux software
const WAIT = 20; // seconds the Vera may take to answer when nothing changes

const SWITCH = ['urn:upnp-org:serviceId:SwitchPower1', 'SetTarget', 'newTargetValue'];
const LEVEL = ['urn:upnp-org:serviceId:Dimming1', 'SetLoadLevelTarget', 'newLoadlevelTarget'];
const LOCK = ['urn:micasaverde-com:serviceId:DoorLock1', 'SetTarget', 'newTargetValue'];
const COLOR = ['urn:micasaverde-com:serviceId:Color1', 'SetColorRGB', 'newColorRGBTarget'];
const STOP = ['urn:upnp-org:serviceId:WindowCovering1', 'Stop'];
const MODE = ['urn:upnp-org:serviceId:HVAC_UserOperatingMode1', 'SetModeTarget', 'NewModeTarget'];
const SETPOINT = { setpoint: '', heatsp: '_Heat', coolsp: '_Cool' };
const MODES = { off: 'Off', heat: 'HeatOn', cool: 'CoolOn', auto: 'AutoChangeOver' };

const url = (c, query) => `http://${c.host}:${c.port ?? PORT}/data_request?${new URLSearchParams({ output_format: 'json', ...query })}`;
const number = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : undefined; };
const percent = (v) => { const n = number(v); return n === undefined ? undefined : Math.min(100, Math.max(0, Math.round(n))); };
const yes = (v) => (v === undefined || v === '' ? undefined : String(v) === '1');

/** Resolves to the Vera's description of itself, or null if something else answers. */
async function hello(config) {
  const about = await getJson(url(config, { id: 'sdata' }), { timeout: 8000 });
  return Array.isArray(about?.devices) && about.serial_number ? about : null;
}
const nameOf = (about) => (/^vera/i.test(about.model ?? '') ? about.model : 'Vera');

/** What a sensor's "tripped" means depends on what kind of sensor it is. */
function sensed(d) {
  const tripped = yes(d.tripped);
  if (tripped === undefined) return null;
  const sort = Number(d.subcategory);
  const called = (re) => !sort && re.test(d.name);
  if (sort === 1 || called(/door|window|gate/i)) return { contact: !tripped };
  if (sort === 2 || called(/leak|water|flood/i)) return { leak: tripped };
  if (sort === 3 || called(/motion/i)) return { motion: tripped };
  if (sort === 4 || called(/smoke/i)) return { smoke: tripped };
  if (called(/carbon|\bco\b/i)) return null;
  return sort ? null : { contact: !tripped }; // such as the zones of an alarm panel
}

/** Which of a thermostat's settings the target changes. Some have one, and some have one for heating and one for cooling. */
function setpointOf(d) {
  if (d.setpoint || !d.heatsp || !d.coolsp) return 'setpoint';
  return d.mode === 'CoolOn' || (d.mode !== 'HeatOn' && d.hvacstate === 'Cooling') ? 'coolsp' : 'heatsp';
}

/** Turns one of the Vera's devices into one of ours, or null for what the app has no use for. */
function understand(d, fahrenheit) {
  const celsius = (v) => { const n = number(v); return n === undefined ? undefined : Math.round((fahrenheit ? (n - 32) / 1.8 : n) * 10) / 10; };
  const level = percent(d.level);
  switch (Number(d.category)) {
    case 2: {
      const on = yes(d.status) ?? (level === undefined ? undefined : level > 0);
      if (/\bfan\b/i.test(d.name) && !/light|lamp/i.test(d.name)) return { kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 3 }, state: { on, speed: level || undefined, power: number(d.watts) } };
      return { kind: 'light', caps: ['on', 'brightness', ...(Number(d.subcategory) === 4 ? ['color'] : [])], state: { on, brightness: level || undefined, power: number(d.watts) } };
    }
    case 3: return { kind: 'switch', caps: ['on'], state: { on: yes(d.status), power: number(d.watts) } };
    case 4: { const state = sensed(d); return state && { kind: 'sensor', caps: [], state }; }
    case 5: return { kind: 'climate', caps: ['target', 'mode'], meta: { min: 7, max: 32, modes: Object.keys(MODES) },
      state: { target: celsius(d[setpointOf(d)]), temperature: celsius(d.temperature), mode: Object.keys(MODES).find((m) => MODES[m] === d.mode) } };
    case 7: return { kind: 'lock', caps: ['locked'], state: { locked: yes(d.locked) } };
    case 8: return { kind: 'cover', caps: ['position', 'coverMove'], state: { position: level } };
    case 16: return { kind: 'sensor', caps: [], state: { humidity: number(d.humidity) } };
    case 17: return { kind: 'sensor', caps: [], state: { temperature: celsius(d.temperature) } };
    case 32: return { kind: 'cover', caps: ['coverMove'], meta: { garage: true }, state: { position: yes(d.status) === undefined ? undefined : yes(d.status) ? 100 : 0 } };
    default: return null;
  }
}

export default {
  type: 'vera', name: 'Vera', category: 'hubs', ports: [PORT],
  blurb: 'Z-Wave hubs such as the VeraEdge and VeraPlus, with everything connected to them.',
  note: 'On the Vera’s website, under Users & Account Info, Security, make sure “Secure your Vera” is not ticked.',
  fields: [{ key: 'host', label: 'Vera address', type: 'address', required: true }],

  async probe({ host, port }) {
    const about = await hello({ host, port });
    return about && { uid: String(about.serial_number), name: nameOf(about), config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const about = await hello(config).catch(() => null);
    if (!about) {
      if (await portOpen(config.host, EZLO_PORT, 1500)) throw new UserError('This hub runs the newer Ezlo software, which isn’t supported yet.');
      throw new UserError('No Vera answered there. Check the address, and that “Secure your Vera” is off. If the Vera just restarted, wait a minute and try again.');
    }
    return { uid: String(about.serial_number), name: nameOf(about), config };
  },

  connect(ctx) {
    const { config } = ctx;
    const known = new Map(); // the Vera's devices, by number
    const colors = new Map(); // what color bulbs last said, which isn't in the usual answer
    const holds = new Map(); // what was just asked for, until the Vera says it's done
    let rooms = new Map();
    let scenes = [];
    let fahrenheit = false;
    let last = null; // which answer we have, so the Vera only sends what changed since
    let closed = false;

    const ask = (query, timeout) => request(url(config, query), { timeout });
    async function act(id, [serviceId, action, key], value) {
      const answer = await ask({ id: 'action', ...(id ? { DeviceNum: id } : {}), serviceId, action, ...(key ? { [key]: value } : {}) }, 10_000);
      if (/^\s*error/i.test(answer)) throw new Error(answer.slice(0, 200));
    }

    /** Locks take several seconds. Until then the Vera still reports how it was, which would make the screen jump back. */
    function release(id) { clearTimeout(holds.get(id)?.timer); holds.delete(id); }
    function hold(id, want, ms) {
      release(id);
      holds.set(id, { want, timer: setTimeout(() => { holds.delete(id); report(id); }, ms) });
    }
    function report(id) {
      const d = known.get(id);
      const found = d && !closed && understand(d, fahrenheit);
      if (!found) return;
      const waiting = holds.get(id);
      if (waiting) {
        if (Object.entries(waiting.want).some(([k, v]) => found.state[k] !== v)) return;
        release(id);
      }
      ctx.setState(id, { ...found.state, ...(found.caps.includes('color') && colors.has(id) ? { color: colors.get(id), colorMode: 'color' } : {}), battery: percent(d.batterylevel) });
      ctx.setOnline(id, d.commFailure === undefined || String(d.commFailure) === '0');
    }
    /** Bulbs answer "0=0,1=0,2=255,3=140,4=0": warm white, cool white, red, green and blue. */
    async function readColor(id) {
      const text = await ask({ id: 'variableget', DeviceNum: id, serviceId: COLOR[0], Variable: 'CurrentColor' }, 5000).catch(() => '');
      const parts = Object.fromEntries([...text.matchAll(/(\d)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
      if (parts[2] || parts[3] || parts[4]) colors.set(id, rgbToHs(parts[2] ?? 0, parts[3] ?? 0, parts[4] ?? 0)); else colors.delete(id);
    }
    function list() {
      const devices = [...known].flatMap(([id, d]) => {
        const found = understand(d, fahrenheit);
        return found ? [{ nativeId: id, name: d.name || `Vera device ${id}`, kind: found.kind, caps: found.caps, meta: found.meta ?? {}, model: 'Z-Wave', roomHint: rooms.get(String(d.room)) }] : [];
      });
      if (scenes.length) devices.push({ nativeId: 'scenes', name: 'Vera scenes', kind: 'switch', caps: [], model: 'Scenes', meta: { extraKeys: scenes.map((s) => ({ id: `scene-${s.id}`, name: s.name })) } });
      ctx.setDevices(devices);
    }

    // The Vera holds its answer until something changes, so news arrives right away without asking all the time.
    const poll = poller(ctx, async () => {
      const text = await ask({ id: 'lu_sdata', ...(last ? { loadtime: last.loadtime, dataversion: last.dataversion, timeout: WAIT, minimumdelay: 200 } : {}) }, (WAIT + 10) * 1000);
      if (closed) return;
      let news;
      try { news = JSON.parse(text); } catch { last = null; throw new Error('The Vera is restarting'); }
      if (!news?.loadtime) { last = null; throw new Error('Unexpected answer'); }
      // It starts counting again after a restart, and then sends everything.
      const all = !last || Number(news.full) === 1 || news.loadtime !== last.loadtime;
      if (all) known.clear();
      const changed = (news.devices ?? []).map((d) => { const id = String(d.id); known.set(id, { ...known.get(id), ...d }); return id; });
      if (news.temperature) fahrenheit = news.temperature === 'F';
      if (all || news.rooms?.length) rooms = new Map((news.rooms ?? []).map((r) => [String(r.id), r.name]));
      if (all) scenes = (news.scenes ?? []).filter((s) => s.name);
      await Promise.all(changed.filter((id) => understand(known.get(id), fahrenheit)?.caps.includes('color')).map(readColor));
      if (closed) return;
      last = { loadtime: news.loadtime, dataversion: news.dataversion };
      if (all) list();
      changed.forEach(report);
      if (scenes.length) ctx.setOnline('scenes', true);
    }, { every: 300 });

    return {
      async command(id, set) {
        if (id === 'scenes') {
          await ask({ id: 'action', serviceId: 'urn:micasaverde-com:serviceId:HomeAutomationGateway1', action: 'RunScene', SceneNum: String(set.key).slice(6) }, 10_000)
            .then((answer) => { if (/^\s*error/i.test(answer)) throw new UserError('The Vera couldn’t run that scene. It may have been deleted there.'); });
          return;
        }
        const d = known.get(id);
        if (!d) throw new Error('The Vera no longer has this device');
        const level = set.brightness ?? set.speed;
        if ('on' in set) hold(id, { on: set.on }, 6000);
        if ('locked' in set) hold(id, { locked: set.locked }, 30_000);
        try {
          if (set.color) await act(id, COLOR, hsToRgb(set.color).map(Math.round).join(','));
          if (level) await act(id, LEVEL, level); else if ('on' in set && !(set.color && yes(d.status))) await act(id, SWITCH, set.on ? 1 : 0);
          if ('locked' in set) await act(id, LOCK, set.locked ? 1 : 0);
          if ('position' in set) await act(id, LEVEL, set.position);
          if (set.move === 'stop') await act(id, STOP);
          else if (set.move) { const open = set.move === 'open'; if (Number(d.category) === 32) await act(id, SWITCH, open ? 1 : 0); else await act(id, LEVEL, open ? 100 : 0); }
          if (set.mode) await act(id, MODE, MODES[set.mode]);
          if ('target' in set) {
            const which = setpointOf(set.mode ? { ...d, mode: MODES[set.mode] } : d);
            const value = fahrenheit ? Math.round(set.target * 1.8 + 32) : Math.round(set.target * 2) / 2;
            await act(id, [`urn:upnp-org:serviceId:TemperatureSetpoint1${SETPOINT[which]}`, 'SetCurrentSetpoint', 'NewCurrentSetpoint'], value);
          }
        } catch (e) { release(id); throw e; }
      },
      close() { closed = true; poll.close(); for (const id of [...holds.keys()]) release(id); },
    };
  },
};
