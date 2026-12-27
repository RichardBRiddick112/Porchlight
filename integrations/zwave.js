/*
Z-Wave JS
Version 1.0.0

For Z-Wave plugs, switches, dimmers, lamps, blinds, locks, garage doors, thermostats and sensors of any brand. The program Z-Wave JS UI looks after the Z-Wave stick, and this app connects to it. If Home Assistant uses that same program, both can use it side by side.

## How to connect
1. You need a Z-Wave stick, such as one from Aeotec, Zooz or Silicon Labs, and Z-Wave JS UI running on the computer it’s plugged in to. It’s free, and there’s a Docker container for it at zwave-js.github.io/zwave-js-ui.
2. In Z-Wave JS UI, open Settings, Home Assistant, turn on WS Server, and save.
3. Add your Z-Wave devices there, and give them names and locations.
4. Type the address of that computer here and choose Connect.

## Good to know
- Unlocking and opening a garage door asks first. Automations and scenes can only lock and close.
- The WS Server has no password, so anyone on your home network can reach it. Keep it inside your home.
- Is Z-Wave JS running in Home Assistant itself? Its add-on “Z-Wave JS UI” can share port 3000 on its Configuration page. The plain “Z-Wave JS” add-on doesn’t by default.
- Battery sensors only talk when something happens, so a new one can take a while to show its state.
- This was tested against a simulated server, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import WebSocket from 'ws';
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 3000;
const SCHEMA = 35; // how the server writes things down. It keeps older ways working.
const CC = { onOff: 37, level: 38, color: 51, lock: 98, barrier: 102, mode: 64, setpoint: 67, sensor: 49, binary: 48, notice: 113, battery: 128 };
const FAN = 8;
const MOTORS = [3, 5, 6, 7]; // what kind of dimmer it is
const MODES = { 0: 'off', 1: 'heat', 2: 'cool', 3: 'auto' };
const keyOf = (v) => [v.commandClass, v.endpoint ?? 0, v.property, v.propertyKey ?? ''].join('|');
const round = (n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : undefined);
const toC = (n, unit) => (typeof n !== 'number' ? undefined : /F/.test(unit ?? '') ? (n - 32) * 5 / 9 : n);
const fromC = (n, unit) => (/F/.test(unit ?? '') ? Math.round(n * 9 / 5 + 32) : Math.round(n * 2) / 2);

async function open({ host, port }) {
  const ws = new WebSocket(`ws://${host}:${port || PORT}`, { handshakeTimeout: 6000, maxPayload: 64 * 1024 * 1024 });
  const waiting = new Map();
  let count = 0;
  const hello = new Promise((resolve, reject) => { ws.once('message', (m) => { try { resolve(JSON.parse(String(m))); } catch (e) { reject(e); } }); ws.once('error', reject); ws.once('close', () => reject(new Error('Hung up'))); setTimeout(() => reject(new Error('No answer')), 8000).unref(); });
  hello.catch(() => ws.terminate());
  const about = await hello;
  if (about.type !== 'version') { ws.terminate(); throw new Error('Not a Z-Wave JS server'); }
  const link = {
    about, onEvent: (_event) => {}, close: () => ws.terminate(),
    done: new Promise((r) => { ws.once('close', () => { for (const w of waiting.values()) w(new Error('Connection lost')); r(undefined); }); }),
    ask(command, params = {}) {
      return new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(new Error('Not connected')); return; }
        const messageId = String(count += 1);
        const timer = setTimeout(() => waiting.get(messageId)?.(new Error(`No answer to ${command}`)), 15_000);
        waiting.set(messageId, (a) => { clearTimeout(timer); waiting.delete(messageId); if (a instanceof Error) reject(a); else if (a.success === false) reject(new Error(`Z-Wave JS said ${a.errorCode} ${a.zwaveErrorMessage ?? a.message ?? ''}`)); else resolve(a.result ?? {}); });
        ws.send(JSON.stringify({ command, messageId, ...params }));
      });
    },
  };
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type === 'result') waiting.get(m.messageId)?.(m);
    if (m.type === 'event' && m.event) link.onEvent(m.event);
  });
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
  link.done.then(() => clearInterval(beat));
  try { await link.ask('initialize', { schemaVersion: Math.max(about.minSchemaVersion ?? 0, Math.min(about.maxSchemaVersion ?? 0, SCHEMA)) }); } catch (e) { ws.terminate(); throw e; }
  return link;
}

/** One Z-Wave node as devices. Each knows how to read its state and what to write for a command. */
export function describe(node, all) {
  const name = node.name || node.deviceConfig?.description || node.deviceConfig?.label || `Z-Wave ${node.nodeId}`;
  const model = `${node.deviceConfig?.manufacturer ?? ''} ${node.deviceConfig?.label ?? ''}`.trim() || 'Z-Wave';
  const values = [...all.values()];
  const find = (commandClass, property, propertyKey, endpoint = 0) => all.get(keyOf({ commandClass, endpoint, property, propertyKey }));
  const now = (...where) => find(...where)?.value;
  const battery = () => { const n = now(CC.battery, 'level'); return typeof n === 'number' ? { battery: n } : {}; };
  const out = [];
  const add = (id, title, kind, caps, meta, read, write) => out.push({ device: { nativeId: `${node.nodeId}${id ? `-${id}` : ''}`, name: title, kind, model, caps, meta, roomHint: node.location || undefined }, read, write });
  const put = (commandClass, endpoint, property, value, propertyKey) => ({ valueId: { commandClass, endpoint, property, ...(propertyKey === undefined ? {} : { propertyKey }) }, value });
  const specific = node.deviceClass?.specific?.key;
  const generic = node.deviceClass?.generic?.key;

  const lock = find(CC.lock, 'currentMode');
  if (lock) add('', name, 'lock', ['locked'], {}, () => { const m = now(CC.lock, 'currentMode'); return { locked: m === 255 ? true : typeof m === 'number' && m < 254 ? false : undefined, ...battery() }; }, (set) => [put(CC.lock, 0, 'targetMode', set.locked ? 255 : 0)]);

  if (find(CC.barrier, 'currentState')) {
    add('', name, 'cover', ['coverMove'], { garage: true }, () => ({ position: { 0: 0, 255: 100 }[now(CC.barrier, 'currentState')] ?? 50 }), (set) => { if (set.move === 'stop') throw new UserError('This door can’t be stopped from here.'); return [put(CC.barrier, 0, 'targetState', set.move === 'open' ? 255 : 0)]; });
  }

  // A plug strip repeats its first outlet as the whole thing, so then only the outlets count.
  const ends = (cc) => { const e = [...new Set(values.filter((v) => v.commandClass === cc && v.property === 'currentValue').map((v) => v.endpoint ?? 0))]; return e.length > 1 ? e.filter((n) => n > 0) : e; };
  const dimmers = ends(CC.level);
  for (const e of dimmers) {
    const title = dimmers.length > 1 ? `${name} ${e}` : name;
    const read = () => now(CC.level, 'currentValue', undefined, e);
    const percent = () => { const v = read(); return typeof v === 'number' ? Math.min(100, Math.round(v / 0.99)) : undefined; };
    const to = (p) => put(CC.level, e, 'targetValue', Math.round(p * 0.99));
    if (generic === 17 && MOTORS.includes(specific)) {
      const stop = ['Open', 'Up', 'On', 'Close', 'Down', 'Off'].find((p) => find(CC.level, p, undefined, e));
      add(e ? `e${e}` : '', title, 'cover', ['position', 'coverMove'], {}, () => ({ position: percent(), ...battery() }), (set) => (set.move === 'stop' ? stop ? [put(CC.level, e, stop, false)] : [] : [to(set.position ?? (set.move === 'open' ? 100 : 0))]));
    } else if (generic === 17 && specific === FAN) {
      add(e ? `e${e}` : '', title, 'fan', ['on', 'speed'], {}, () => ({ on: read() === undefined ? undefined : read() > 0, speed: read() ? percent() : undefined }), (set) => [set.speed ? to(set.speed) : put(CC.level, e, 'targetValue', set.on ? 255 : 0)]);
    } else {
      const has = (k) => Boolean(find(CC.color, 'currentColor', k, e));
      const rgb = has(2) && has(3) && has(4);
      const white = has(0) && has(1);
      add(e ? `e${e}` : '', title, 'light', ['on', 'brightness', ...(rgb ? ['color'] : []), ...(white ? ['ct'] : [])], white ? { ctRange: [2700, 6500] } : {}, () => {
        const c = [2, 3, 4].map((k) => now(CC.color, 'currentColor', k, e) ?? 0);
        const [warm, cold] = [0, 1].map((k) => now(CC.color, 'currentColor', k, e) ?? 0);
        const colored = c.some(Boolean);
        return { on: read() === undefined ? undefined : read() > 0, ...(read() ? { brightness: percent() } : {}), ...(rgb && colored ? { color: rgbToHs(...c) } : {}), ...(white && warm + cold ? { ct: Math.round(2700 + 3800 * cold / (warm + cold)) } : {}), ...(rgb ? { colorMode: colored ? 'color' : 'white' } : {}) };
      }, (set) => {
        const list = [];
        const none = { ...(rgb ? { red: 0, green: 0, blue: 0 } : {}), ...(white ? { warmWhite: 0, coldWhite: 0 } : has(0) ? { warmWhite: 0 } : {}) };
        if (set.color) { const [red, green, blue] = hsToRgb(set.color); list.push(put(CC.color, e, 'targetColor', { ...none, red, green, blue })); }
        if (set.ct) { const cold = Math.round(255 * (set.ct - 2700) / 3800); list.push(put(CC.color, e, 'targetColor', { ...none, warmWhite: 255 - cold, coldWhite: cold })); }
        if (set.brightness) list.push(to(set.brightness)); else if (set.on === false || !read()) list.push(put(CC.level, e, 'targetValue', set.on === false ? 0 : 255)); // 255 is what it was before
        return list;
      });
    }
  }
  const switches = ends(CC.onOff);
  if (!dimmers.length && !lock) for (const e of switches) add(e ? `e${e}` : '', switches.length > 1 ? `${name} ${e}` : name, 'switch', ['on'], {}, () => ({ on: now(CC.onOff, 'currentValue', undefined, e) }), (set) => [put(CC.onOff, e, 'targetValue', set.on)]);

  const air = () => { const t = find(CC.sensor, 'Air temperature'); return { temperature: round(toC(t?.value, t?.metadata?.unit)), humidity: round(now(CC.sensor, 'Humidity')) }; };
  const heat = find(CC.setpoint, 'setpoint', 1);
  const cool = find(CC.setpoint, 'setpoint', 2);
  const thermostat = heat || cool;
  if (thermostat) {
    const unit = thermostat.metadata?.unit;
    const mode = find(CC.mode, 'mode');
    const modes = mode ? Object.entries(MODES).filter(([n]) => !mode.metadata?.states || n in mode.metadata.states).map(([, m]) => m) : ['heat'];
    const point = (k) => round(toC(now(CC.setpoint, 'setpoint', k), unit));
    const nowMode = () => (mode ? MODES[now(CC.mode, 'mode')] : 'heat');
    add('', name, 'climate', ['target', ...(heat && cool ? ['range'] : []), 'mode'], { min: 5, max: 35, modes }, () => {
      const m = nowMode();
      const two = m === 'auto' && heat && cool;
      return { mode: m, target: two || m === 'off' ? null : point(m === 'cool' ? 2 : heat ? 1 : 2), heatTo: two ? point(1) : null, coolTo: two ? point(2) : null, ...air(), ...battery() };
    }, (set) => {
      const to = (k, v) => put(CC.setpoint, 0, 'setpoint', fromC(v, unit), k);
      const m = set.mode ?? nowMode();
      return [
        ...(set.mode && mode ? [put(CC.mode, 0, 'mode', Number(Object.keys(MODES).find((n) => MODES[n] === set.mode)))] : []),
        ...(set.heatTo === undefined ? [] : [to(1, set.heatTo)]), ...(set.coolTo === undefined ? [] : [to(2, set.coolTo)]),
        ...(set.target === undefined ? [] : [to(m === 'cool' || !heat ? 2 : 1, set.target)]),
      ];
    });
  }

  // Everything a sensor can notice, in the newer way of saying it and the older one.
  const notice = (property, propertyKey) => find(CC.notice, property, propertyKey);
  const door = notice('Access Control', 'Door state (simple)') ?? notice('Access Control', 'Door state');
  const senses = {
    motion: [notice('Home Security', 'Motion sensor status'), (v) => v === 7 || v === 8, find(CC.binary, 'Motion')],
    contact: [door, (v) => (v === 22 ? false : v === 23 ? true : undefined), find(CC.binary, 'Door/Window'), (v) => !v],
    leak: [notice('Water Alarm', 'Sensor status'), (v) => v === 1 || v === 2, find(CC.binary, 'Water')],
    smoke: [notice('Smoke Alarm', 'Sensor status'), (v) => v === 1 || v === 2, find(CC.binary, 'Smoke')],
  };
  const has = Object.entries(senses).filter(([, [a, , b]]) => a || b);
  const measures = find(CC.sensor, 'Air temperature') || find(CC.sensor, 'Humidity');
  if (has.length || (measures && !thermostat)) {
    add('sensor', out.length ? `${name} sensor` : name, 'sensor', [], {}, () => {
      const state = { ...(thermostat ? {} : air()), ...battery() };
      for (const [k, [a, read, b, older = Boolean]] of has) { const v = a ? now(CC.notice, a.property, a.propertyKey) : now(CC.binary, b.property); state[k] = v === undefined || v === null ? undefined : a ? read(v) : older(v); }
      return state;
    });
  }
  return out;
}

export default {
  type: 'zwave', name: 'Z-Wave JS', category: 'hubs', ports: [PORT],
  blurb: 'Z-Wave switches, dimmers, locks, blinds, thermostats and sensors of any brand, through Z-Wave JS UI.',
  note: 'Turn on “WS Server” in Z-Wave JS UI first, under Settings, Home Assistant.',
  fields: [
    { key: 'host', label: 'Address of Z-Wave JS UI', type: 'address', required: true },
    { key: 'port', label: 'Port', type: 'text', placeholder: '3000', help: 'Only if you changed it.' },
  ],

  async probe({ host, port }) { const l = await open({ host, port }); l.close(); return { uid: String(l.about.homeId ?? host), name: 'Z-Wave', config: { host } }; },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: Number(input.port) || undefined };
    let l;
    try { l = await open(config); } catch { throw new UserError('Z-Wave JS didn’t answer there. Check the address, and that “WS Server” is on in Z-Wave JS UI under Settings, Home Assistant.'); }
    l.close();
    return { uid: String(l.about.homeId ?? config.host), name: 'Z-Wave', config };
  },

  connect(ctx) {
    const nodes = new Map(); // number → { node, values, items }
    const show = (n) => { for (const i of n.items) ctx.setState(i.device.nativeId, i.read()); };
    const alive = (n, on) => { for (const i of n.items) ctx.setOnline(i.device.nativeId, on); };
    const tellAll = () => ctx.setDevices([...nodes.values()].flatMap((n) => n.items.map((i) => i.device)));
    const take = (node) => {
      if (node.isControllerNode) return;
      const values = new Map((node.values ?? []).map((v) => [keyOf(v), v]));
      nodes.set(node.nodeId, { node, values, items: describe(node, values) });
    };
    const link = keepLink(ctx, async () => {
      const l = await open(ctx.config);
      try {
        let soon;
        const again = () => { clearTimeout(soon); soon = setTimeout(() => readAll().catch((e) => { ctx.log(e.message); l.close(); }), 1000); };
        const readAll = async () => {
          const { state } = await l.ask('start_listening');
          nodes.clear();
          for (const node of state?.nodes ?? []) take(node);
          tellAll();
          for (const n of nodes.values()) { alive(n, n.node.status !== 3); show(n); }
        };
        l.onEvent = (e) => {
          const n = nodes.get(e.nodeId);
          if (e.source === 'controller' && /^node (added|removed)$/.test(e.event)) { again(); return; }
          if (!n) return;
          if (e.event === 'dead') alive(n, false);
          else if (e.event === 'alive') alive(n, true);
          else if (/^value (updated|notification)$/.test(e.event) && e.args) {
            const known = n.values.get(keyOf(e.args));
            if (known) { known.value = e.args.newValue ?? e.args.value; show(n); }
          } else if (['value added', 'interview completed', 'ready'].includes(e.event)) again(); // it can do more than we knew
        };
        l.done.then(() => clearTimeout(soon));
        await readAll();
      } catch (e) { l.close(); throw e; }
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        const nodeId = Number(id.split('-')[0]);
        const item = nodes.get(nodeId)?.items.find((i) => i.device.nativeId === id);
        if (!item) throw new Error('Not found yet');
        for (const { valueId, value } of item.write(set)) {
          const a = await l.ask('node.set_value', { nodeId, valueId, value });
          const status = a.result?.status ?? (a.success === false ? 2 : 255);
          if ([0, 2, 3, 4, 5].includes(status)) throw new UserError('The device didn’t accept that. Check that it has power and is within reach of the others.');
        }
      },
      close: link.close,
    };
  },
};
