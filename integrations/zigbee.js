/*
Zigbee2MQTT
Version 1.0.0

For Zigbee bulbs, sensors, locks, blinds and thermostats, through a Zigbee2MQTT hub you already run.

## How to connect
1. Pair your Zigbee devices in Zigbee2MQTT first.
2. Type the address of your MQTT server. It’s in the settings of Zigbee2MQTT, under MQTT.
3. Type its user name and password if it needs them.
4. Leave the main topic empty, unless you changed it in Zigbee2MQTT.
5. Choose Connect. All devices appear by themselves.

## Good to know
- Rename devices in Zigbee2MQTT before connecting, so they arrive here with good names.
- This isn’t for a Zigbee USB stick alone. Zigbee2MQTT has to run somewhere.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { fromByte, kelvinToMired, miredToKelvin, toByte, xyToHs } from '../server/lib/color.js';

const open = (c, extra) => mqtt.connect({ protocol: 'mqtt', host: c.host, port: Number(c.port) || 1883, username: c.username || undefined, password: c.password || undefined, connectTimeout: 6000, reconnectPeriod: 5000, clientId: `porchlight_${randomUUID().slice(0, 8)}`, ...extra });
const loginRefused = (e) => [4, 5, 134, 135].includes(e.code);
const READINGS = { temperature: 'temperature', local_temperature: 'temperature', humidity: 'humidity', battery: 'battery', power: 'power', occupancy: 'motion', presence: 'motion', contact: 'contact', water_leak: 'leak', smoke: 'smoke' };
const CONTROLS = ['light', 'switch', 'fan', 'cover', 'lock', 'climate'];

/** Turns one Zigbee device's own description of itself into the devices people see, plus how to read and write each. */
export function describe(z) {
  const exposes = z.definition?.exposes ?? [];
  const model = [z.definition?.vendor, z.definition?.model].filter(Boolean).join(' ');
  const readings = exposes.filter((e) => READINGS[e.property]).map((e) => [e.property, READINGS[e.property]]);
  const readSensors = (s) => Object.fromEntries(readings.map(([p, key]) => [key, s[p] ?? undefined]));
  const main = exposes.filter((e) => CONTROLS.includes(e.type));
  const out = [];

  for (const e of main) {
    const f = Object.fromEntries((e.features ?? []).map((x) => [x.name, x]));
    const suffix = e.endpoint ? `@${e.endpoint}` : '';
    const d = { model, nativeId: z.ieee_address + suffix, name: z.friendly_name + (e.endpoint ? ` ${e.endpoint}` : ''), kind: e.type, caps: [], meta: {} };
    const readers = e.endpoint ? [] : [readSensors];
    const writers = [];
    // Links one ability to one Zigbee property: how to read it, and how to write it.
    const link = (cap, feature, read, write) => {
      d.caps.push(cap);
      readers.push((s) => (s[feature.property] === undefined || s[feature.property] === null ? {} : read(s[feature.property])));
      writers.push((set) => { const v = write(set); return v === undefined ? {} : { [feature.property]: v }; });
    };
    if (e.type === 'cover') {
      if (f.position) link('position', f.position, (v) => ({ position: v }), (set) => set.position);
      if (f.state) link('coverMove', f.state, () => ({}), (set) => ({ open: 'OPEN', close: 'CLOSE', stop: 'STOP' })[set.move]);
    } else if (e.type === 'lock') {
      const [yes, no] = [f.state?.value_on ?? 'LOCK', f.state?.value_off ?? 'UNLOCK'];
      if (f.state) link('locked', f.state, (v) => ({ locked: v === yes }), (set) => ('locked' in set ? (set.locked ? yes : no) : undefined));
    } else if (e.type === 'climate') {
      const target = f.occupied_heating_setpoint ?? f.current_heating_setpoint;
      if (target) {
        link('target', target, (v) => ({ target: v }), (set) => set.target);
        Object.assign(d.meta, { min: target.value_min ?? 5, max: target.value_max ?? 30 });
      }
      if (f.system_mode) {
        link('mode', f.system_mode, (v) => ({ mode: v }), (set) => set.mode);
        d.meta.modes = f.system_mode.values;
      }
      if (f.local_temperature) readers.push((s) => ({ temperature: s[f.local_temperature.property] ?? undefined }));
    } else {
      const [yes, no] = [f.state?.value_on ?? 'ON', f.state?.value_off ?? 'OFF'];
      if (f.state) link('on', f.state, (v) => ({ on: v === yes }), (set) => ('on' in set ? (set.on ? yes : no) : undefined));
      if (f.brightness) {
        const max = f.brightness.value_max ?? 254;
        link('brightness', f.brightness, (v) => ({ brightness: v ? fromByte(v, max) : undefined }), (set) => (set.brightness ? toByte(set.brightness, max) : undefined));
      }
      if (f.color_temp) {
        link('ct', f.color_temp, (v) => ({ ct: miredToKelvin(v) }), (set) => (set.ct ? kelvinToMired(set.ct) : undefined));
        d.meta.ctRange = [miredToKelvin(f.color_temp.value_max ?? 454), miredToKelvin(f.color_temp.value_min ?? 153)];
      }
      const color = f.color_hs ?? f.color_xy;
      if (color) {
        link('color', color, (v) => ({ color: v.hue !== undefined ? { h: Math.round(v.hue) % 360, s: Math.round(v.saturation) } : xyToHs(v.x, v.y) }), (set) => (set.color ? { hue: set.color.h, saturation: set.color.s } : undefined));
        readers.push((s) => (s.color_mode ? { colorMode: s.color_mode === 'color_temp' ? 'white' : 'color' } : {}));
      }
      if (e.type === 'fan') {
        const steps = (f.mode?.values ?? []).filter((v) => ['low', 'medium', 'high'].includes(v));
        if (f.speed) {
          const max = f.speed.value_max ?? 254;
          link('speed', f.speed, (v) => ({ speed: v ? fromByte(v, max) : undefined }), (set) => (set.speed ? toByte(set.speed, max) : undefined));
        } else if (steps.length) {
          link('speed', f.mode, (v) => (steps.includes(v) ? { speed: Math.round((steps.indexOf(v) + 1) / steps.length * 100) } : {}),
            (set) => (set.speed ? steps[Math.max(1, Math.round(set.speed / 100 * steps.length)) - 1] : undefined));
          d.meta.speeds = steps.length;
        }
      }
    }
    if (d.caps.length) out.push({ device: d, read: (s) => Object.assign({}, ...readers.map((fn) => fn(s))), write: (set) => Object.assign({}, ...writers.map((fn) => fn(set))) });
  }
  if (!main.length && readings.length) out.push({ device: { model, nativeId: z.ieee_address, name: z.friendly_name, kind: 'sensor', caps: [] }, read: readSensors, write: () => ({}) });
  return out;
}

export default {
  type: 'zigbee', name: 'Zigbee (Zigbee2MQTT)', category: 'hubs', ports: [1883],
  blurb: 'Zigbee bulbs, sensors, locks, blinds and thermostats, through a Zigbee2MQTT hub.',
  note: 'This one is for people who already run Zigbee2MQTT.',
  fields: [
    { key: 'host', label: 'MQTT server address', type: 'address', required: true },
    { key: 'username', label: 'User name', type: 'text', help: 'Leave empty if your MQTT server doesn’t need one.' },
    { key: 'password', label: 'Password', type: 'password' },
    { key: 'base', label: 'Main topic', type: 'text', placeholder: 'zigbee2mqtt', help: 'Leave this alone unless you changed it in Zigbee2MQTT.' },
  ],

  probe({ host, port }) {
    return new Promise((resolve) => {
      const c = open({ host, port }, { connectTimeout: 2500, reconnectPeriod: 0 });
      const done = (v) => { clearTimeout(timer); c.end(true); resolve(v); };
      const timer = setTimeout(() => done(null), 3000);
      const found = { uid: `mqtt-${host}`, name: 'Zigbee hub (MQTT)', config: { host } };
      c.on('connect', () => done(found));
      c.on('error', (e) => done(loginRefused(e) ? { ...found, ask: ['username', 'password'] } : null));
    });
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, username: input.username || undefined, password: input.password || undefined, base: (input.base || 'zigbee2mqtt').replace(/[/#+\s]+$/g, '') };
    await new Promise((resolve, reject) => {
      const c = open(config);
      const end = (error) => { clearTimeout(timer); c.end(true); if (error) reject(error); else resolve(); };
      const unreachable = "Couldn't reach an MQTT server at that address.";
      const timer = setTimeout(() => end(new UserError(c.connected ? `Connected, but Zigbee2MQTT isn't sending anything under "${config.base}". Check that it's running.` : unreachable)), 7000);
      c.on('connect', () => c.subscribe(`${config.base}/bridge/devices`));
      c.on('message', () => end());
      c.on('error', (e) => end(loginRefused(e) ? new UserError("That user name or password didn't work.", 'password') : new UserError(unreachable)));
    });
    return { uid: `mqtt-${config.host}`, name: 'Zigbee hub', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const root = `${config.base}/`;
    const parts = new Map(); // friendly name -> described devices
    const last = new Map(); // friendly name -> latest report
    const alive = new Map(); // friendly name -> online or not
    const client = open(config);
    const apply = (name) => {
      for (const p of parts.get(name) ?? []) {
        if (last.has(name)) ctx.setState(p.device.nativeId, p.read(last.get(name)));
        if (alive.has(name)) ctx.setOnline(p.device.nativeId, alive.get(name));
      }
    };
    client.on('connect', () => { client.subscribe(`${root}#`); ctx.ok(); });
    client.on('error', (e) => ctx.fail(e));
    client.on('close', () => ctx.fail(new Error('MQTT connection closed')));
    client.on('message', (topic, raw) => {
      const name = topic.slice(root.length);
      let data;
      try { data = JSON.parse(raw); } catch { data = String(raw); }
      if (name === 'bridge/devices' && Array.isArray(data)) {
        parts.clear();
        for (const z of data) if (z.type !== 'Coordinator' && !z.disabled) parts.set(z.friendly_name, describe(z));
        ctx.setDevices([...parts.values()].flat().map((p) => p.device));
        for (const n of parts.keys()) apply(n);
      } else if (name.endsWith('/availability')) {
        const who = name.slice(0, -'/availability'.length);
        alive.set(who, (data?.state ?? data) === 'online');
        apply(who);
      } else if (!name.startsWith('bridge/') && data && typeof data === 'object' && !/\/(set|get)(\/|$)/.test(name)) {
        last.set(name, { ...last.get(name), ...data });
        apply(name);
      }
    });
    return {
      async command(id, set) {
        for (const [name, list] of parts) {
          const part = list.find((p) => p.device.nativeId === id);
          if (part) return void await client.publishAsync(`${root}${name}/set`, JSON.stringify(part.write(set)));
        }
        throw new Error('Unknown Zigbee device');
      },
      close: () => client.endAsync(true),
    };
  },
};
