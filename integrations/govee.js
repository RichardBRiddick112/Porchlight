/*
Govee Cloud
Version 1.0.1

For Govee lights, plugs, fans, air purifiers, heaters, humidifiers and thermometers, through your Govee account. Everything Govee shares about your account shows up by itself, with the names you gave it.

## How to connect
1. Add your devices in the Govee Home app first, and connect them to your Wi-Fi.
2. In the Govee Home app, tap the person icon, then the gear at the top right, then “Apply for API Key”.
3. Type your name, and “Home automation” as the reason. Accept the terms and choose Submit.
4. Govee emails you a key, usually within minutes. Copy it from the email and paste it here.
5. Choose Connect.

## Good to know
- This goes over the internet, through Govee’s computers. It doesn’t work while your internet or Govee is down, and it reacts a little slower than devices in your home.
- For a light with “LAN Control”, “Govee Local” is faster and works without the internet.
- Govee gives you one key at a time. Applying again stops the old one. Then type the new key here, under Configuration.
- Govee allows 10,000 requests a day. That’s why the app only looks every 30 seconds, and less often if you have more than two devices. A change made in the Govee app or with a button takes that long to show here.
- “Snapshots” you saved for a light in the Govee Home app are buttons here. Save a scene as a snapshot to use it. A new one shows up within ten minutes.
- A power strip shows each outlet by itself.
- Devices that only have Bluetooth can’t be controlled this way, and neither can groups you made in the Govee app. Use rooms and scenes here instead.
- Look around a heater before you switch it on from somewhere else.
- One Govee account can be connected.
- This was tested against a simulated Govee account, not a real one.

## Version history
- 1.0.1 (2026-12-24): Renamed from “Govee”.
- 1.0.0 (2026-12-24): First version.
*/
import { randomUUID } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { poller } from '../server/lib/poll.js';

const API = 'https://openapi.api.govee.com/router/api/v1';
const EVERY = 30_000;
const LIST_EVERY = 10 * 60_000;
const SETTLE = 4000; // Govee can report the old state for a moment after a change
const BUSY = 'Govee says it got too many requests. Wait a while, then try again.';

/** This leaves the home, so unlike `request` it checks who's answering. */
async function call(key, path, payload) {
  let res;
  try {
    res = await fetch(`${API}/${path}`, {
      method: payload ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10_000),
      headers: { 'Govee-API-Key': key, 'Content-Type': 'application/json' },
      ...(payload ? { body: JSON.stringify({ requestId: randomUUID(), payload }) } : {}),
    });
  } catch { throw new UserError('Couldn’t reach Govee. Check your internet connection, then try again.', 'offline'); }
  const answer = await res.json().catch(() => ({}));
  // Problems also come with a normal status and the real one inside.
  const code = res.ok ? answer.code ?? 200 : res.status;
  if (code === 200) return answer;
  if (code === 401 || code === 403) throw new UserError('Govee doesn’t accept this key. Copy it again from the newest email Govee sent you.', 'refused');
  if (code === 429) throw new UserError(BUSY, 'busy');
  throw Object.assign(new Error(`Govee: ${code} ${answer.msg ?? answer.message ?? ''}`), { refused: true });
}

const celsius = (f) => Math.round((f - 32) * 50 / 9) / 10;
const isGroup = (d) => /group|dreamview/i.test(d.sku ?? '');
const cut = (list, name) => list?.find((x) => x.fieldName === name);

/** The speeds and other modes of a fan or purifier: `gear` is the mode whose value is the speed. */
function modesOf(cap) {
  const fields = cap?.parameters?.fields;
  const modes = cut(fields, 'workMode')?.options ?? [];
  const values = cut(fields, 'modeValue')?.options ?? [];
  const gear = modes.find((m) => /gear|speed|manual/i.test(m.name));
  const about = gear && values.find((v) => v.name === gear.name);
  const range = about?.range;
  const speeds = about?.options?.map((o) => o.value).filter(Number.isFinite).sort((a, b) => a - b)
    ?? (range ? Array.from({ length: Math.min(100, range.max - range.min + 1) }, (_, i) => range.min + i) : []);
  const other = modes.filter((m) => m !== gear && !/custom/i.test(m.name)).map((m) => ({ ...m, start: values.find((v) => v.name === m.name)?.defaultValue ?? 0 }));
  return { gear: speeds.length ? gear : undefined, speeds, other };
}

/** Turns what Govee tells about one device into ours: what it is, how to read its state and how to change it. */
function understand(d) {
  const caps = new Map((d.capabilities ?? []).map((c) => [c.instance, c]));
  const has = (i) => caps.has(i);
  const base = { nativeId: String(d.device).replace(/:/g, ''), name: d.deviceName || `Govee ${d.sku}`, model: d.sku };
  const type = String(d.type ?? '').split('.').pop();
  const item = (instance, value) => ({ type: caps.get(instance).type, instance, value });
  const power = (on) => item('powerSwitch', on ? 1 : 0);
  const isOn = (s) => (s.powerSwitch === undefined ? undefined : Boolean(s.powerSwitch));

  const outlets = [...caps.keys()].filter((i) => /^socketToggle\d+$/.test(i));
  if (outlets.length) {
    return outlets.map((i) => ({ device: { ...base, nativeId: `${base.nativeId}-${i}`, name: `${base.name}, outlet ${i.slice(12)}`, kind: 'switch', caps: ['on'] }, read: (s) => ({ on: s[i] === undefined ? undefined : Boolean(s[i]) }), write: (set) => [item(i, set.on ? 1 : 0)] }));
  }

  if (type === 'light' || (!d.type && has('colorRgb'))) {
    if (!has('powerSwitch')) return [];
    const level = caps.get('brightness')?.parameters?.range ?? { min: 1, max: 100 };
    const whites = caps.get('colorTemperatureK')?.parameters?.range;
    const looks = new Map((caps.get('snapshot')?.parameters?.options ?? []).map((o) => [`snapshot-${typeof o.value === 'object' ? o.name : o.value}`, o]));
    return [{
      device: { ...base, kind: 'light', caps: ['on', has('brightness') && 'brightness', has('colorRgb') && 'color', whites && 'ct'].filter(Boolean), meta: { ...(whites ? { ctRange: [whites.min, whites.max] } : {}), ...(looks.size ? { extraKeys: [...looks].map(([id, o]) => ({ id, name: o.name })) } : {}) } },
      read: (s) => {
        const white = s.colorTemperatureK > 0;
        const rgb = s.colorRgb;
        return { on: isOn(s), brightness: s.brightness ? Math.max(1, Math.round(s.brightness / level.max * 100)) : undefined, ...(white ? { ct: s.colorTemperatureK, colorMode: 'white' } : Number.isFinite(rgb) ? { color: rgbToHs(rgb >> 16 & 255, rgb >> 8 & 255, rgb & 255), colorMode: 'color' } : {}) };
      },
      write: (set, was) => {
        if (set.key) return [item('snapshot', looks.get(set.key)?.value)];
        if (set.on === false) return [power(false)];
        const out = set.on && (!was.on || Object.keys(set).length === 1) ? [power(true)] : [];
        if (set.brightness) out.push(item('brightness', Math.max(level.min, Math.round(set.brightness / 100 * level.max))));
        if (set.color) { const [r, g, b] = hsToRgb(set.color); out.push(item('colorRgb', r << 16 | g << 8 | b)); }
        if (set.ct) out.push(item('colorTemperatureK', set.ct));
        return out;
      },
    }];
  }

  if (['fan', 'air_purifier'].includes(type) && has('powerSwitch')) {
    const { gear, speeds, other } = modesOf(caps.get('workMode'));
    const modes = other.map((m) => m.name);
    return [{
      device: { ...base, kind: 'fan', caps: ['on', gear && 'speed', modes.length && 'mode'].filter(Boolean), meta: { ...(speeds.length > 1 && speeds.length < 7 ? { speeds: speeds.length } : {}), ...(modes.length ? { modes } : {}) } },
      read: (s) => {
        const { workMode, modeValue } = s.workMode ?? {};
        const at = gear && workMode === gear.value ? speeds.indexOf(modeValue) : -1;
        // `null` rather than nothing, so a mode that has ended doesn't stay on the screen.
        return { on: isOn(s), speed: at < 0 ? undefined : Math.round((at + 1) / speeds.length * 100), ...(s.workMode ? { mode: other.find((m) => m.value === workMode)?.name ?? null } : {}) };
      },
      write: (set, was) => {
        if (set.on === false) return [power(false)];
        const out = (set.on && (!was.on || Object.keys(set).length === 1)) || (set.mode && !was.on) ? [power(true)] : [];
        if (set.speed) out.push(item('workMode', { workMode: gear.value, modeValue: speeds[Math.max(0, Math.ceil(set.speed / 100 * speeds.length - 0.01) - 1)] }));
        const mode = other.find((m) => m.name === set.mode);
        if (mode) out.push(item('workMode', { workMode: mode.value, modeValue: mode.start }));
        return out;
      },
    }];
  }

  const air = (s) => {
    const damp = s.sensorHumidity?.currentHumidity ?? s.sensorHumidity;
    return { temperature: Number.isFinite(s.sensorTemperature) ? celsius(s.sensorTemperature) : undefined, humidity: Number.isFinite(damp) ? damp : undefined };
  };

  if (type === 'heater' && has('powerSwitch') && has('targetTemperature')) {
    const fields = caps.get('targetTemperature').parameters?.fields;
    const range = cut(fields, 'temperature')?.range ?? { min: 5, max: 30 };
    // Govee gives the limits in Celsius. Numbers this high can only be Fahrenheit.
    const [min, max] = range.max > 45 ? [Math.ceil(celsius(range.min)), Math.floor(celsius(range.max))] : [range.min, range.max];
    return [{
      device: { ...base, kind: 'climate', caps: ['target', 'mode'], meta: { min, max, modes: ['off', 'heat'] } },
      read: (s) => {
        const t = s.targetTemperature;
        const target = t?.temperature ?? t?.targetTemperature ?? t;
        return { mode: s.powerSwitch === undefined ? undefined : s.powerSwitch ? 'heat' : 'off', target: !Number.isFinite(target) ? undefined : /^f/i.test(t?.unit ?? '') || target > 45 ? celsius(target) : target, temperature: air(s).temperature };
      },
      write: (set) => [...(set.mode ? [power(set.mode === 'heat')] : []), ...(set.target !== undefined ? [item('targetTemperature', { temperature: Math.round(set.target), unit: 'Celsius', autoStop: 0 })] : [])],
    }];
  }

  const out = has('powerSwitch') ? [{ device: { ...base, kind: 'switch', caps: ['on'] }, read: (s) => ({ on: isOn(s) }), write: (set) => [power(set.on)] }] : [];
  if (has('sensorTemperature') || has('sensorHumidity')) {
    out.push({ device: { ...base, nativeId: `${base.nativeId}-air`, name: out.length ? `${base.name} temperature` : base.name, kind: 'sensor', caps: [] }, read: air });
  }
  return out;
}

const list = async (key) => ((await call(key, 'user/devices')).data ?? []).filter((d) => d.device && !isGroup(d)).map((d) => ({ sku: d.sku, id: d.device, parts: understand(d) })).filter((d) => d.parts.length);

export default {
  type: 'govee', name: 'Govee Cloud', category: 'lights',
  blurb: 'Lights, plugs, fans, heaters and thermometers, through your Govee account.',
  note: 'You need a free key from Govee. The Govee Home app asks for it, and Govee emails it to you.',
  fields: [{ key: 'key', label: 'Govee API key', type: 'text', required: true, secret: true, help: 'In the Govee Home app: person icon, gear, “Apply for API Key”. It comes by email.' }],

  async setup(input) {
    const key = String(input.key ?? '').trim();
    if (!/^[\x21-\x7e]{8,200}$/.test(key)) throw new UserError('That doesn’t look like a Govee key. Copy the whole key from the email.');
    if (!(await list(key)).length) throw new UserError('The key works, but Govee doesn’t share any devices with it. Add them in the Govee Home app and connect them to Wi-Fi first. Devices with only Bluetooth can’t be used.');
    return { uid: 'govee', name: 'Govee Cloud', config: { key } };
  },

  connect(ctx) {
    const { key } = ctx.config;
    let known = [];
    let listed = 0;
    let closed = false;
    const notes = new Map(); // id -> when to look next, when it last changed, and what's still to be sent
    const noteOf = (id) => { if (!notes.has(id)) notes.set(id, { due: 0, changed: 0, want: new Map(), sent: [], busy: null }); return notes.get(id); };

    async function look(d) {
      const note = noteOf(d.id);
      const asked = Date.now();
      let answer;
      try { answer = await call(key, 'device/state', { sku: d.sku, device: d.id }); } catch (e) {
        if (!e.refused) throw e;
        // Govee doesn't know this one's state. It can still be switched.
        ctx.log(e.message);
        note.due = asked + LIST_EVERY;
        return;
      }
      // 10,000 requests a day, with some left for commands.
      note.due = asked + Math.max(EVERY - 1000, known.length * 11_000);
      if (asked < note.changed + SETTLE) return;
      const state = Object.fromEntries((answer.payload?.capabilities ?? []).map((c) => [c.instance, c.state?.value]).filter(([, v]) => v !== '' && v !== null && v !== undefined));
      for (const p of d.parts) {
        ctx.setOnline(p.device.nativeId, state.online !== false);
        if (state.online !== false) ctx.setState(p.device.nativeId, p.read(state));
      }
    }

    const poll = poller(ctx, async () => {
      if (Date.now() - listed > LIST_EVERY) {
        known = await list(key);
        listed = Date.now();
        ctx.setDevices(known.flatMap((d) => d.parts.map((p) => p.device)));
      }
      for (const d of known) if (!closed && noteOf(d.id).due <= Date.now()) await look(d);
    }, { every: EVERY });

    /** Sends the newest value of each setting. Dragging a slider asks for more than the two changes a second Govee allows. */
    async function flush(d, note) {
      try {
        while (note.want.size && !closed) {
          note.sent = note.sent.filter((t) => t > Date.now() - 3000);
          if (note.sent.length >= 6) { await new Promise((r) => { setTimeout(r, note.sent[0] + 3010 - Date.now()); }); continue; }
          const [[instance, capability]] = note.want;
          note.want.delete(instance);
          note.sent.push(Date.now());
          await call(key, 'device/control', { sku: d.sku, device: d.id, capability });
        }
      } finally { note.want.clear(); note.busy = null; }
    }

    return {
      async command(nativeId, set, device) {
        const d = known.find((x) => x.parts.some((p) => p.device.nativeId === nativeId));
        const part = d?.parts.find((p) => p.device.nativeId === nativeId);
        if (!part?.write) throw new Error('Not found yet');
        const note = noteOf(d.id);
        note.changed = Date.now();
        if (set.on === false) note.want.clear(); // or a color still waiting would switch it on again
        for (const c of part.write(set, device.state)) { note.want.delete(c.instance); note.want.set(c.instance, c); }
        // A color, a white and a saved look replace each other.
        const looks = ['colorRgb', 'colorTemperatureK', 'snapshot'].filter((i) => note.want.has(i));
        for (const i of looks.length > 1 ? [...note.want.keys()].filter((k) => looks.includes(k)).slice(0, -1) : []) note.want.delete(i);
        note.busy ??= flush(d, note);
        await note.busy;
        note.changed = Date.now();
        note.due = Date.now() + SETTLE;
        poll.soon(SETTLE + 200);
      },
      close() { closed = true; poll.close(); },
    };
  },
};
