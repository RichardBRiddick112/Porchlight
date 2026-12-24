// What Zigbee devices can do, for the integrations that use Zigbee. The descriptions look the same with and without Zigbee2MQTT.
import { fromByte, kelvinToMired, miredToKelvin, toByte, xyToHs } from './color.js';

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
  if (!main.length && readings.length) out.push({ device: { model, nativeId: z.ieee_address, name: z.friendly_name, kind: 'sensor', caps: [] }, read: readSensors, write: () => ({}), readings: readings.map(([, key]) => key) });
  return out;
}
