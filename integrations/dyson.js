/*
Dyson
Version 1.0.0

For Dyson purifiers and fans with Wi-Fi: Pure Cool, Hot+Cool, Humidify+Cool and their Link models. The app talks to them directly, without your Dyson account.

## How to connect
1. Set the Dyson up in the MyDyson app first, on your Wi-Fi.
2. Find the sticker with its Wi-Fi name and password. It’s on the manual, and on most models also under the filter or on the bottom. The name looks like DYSON-AB1-EU-ABC1234D-438.
3. Find the Dyson’s address in your router’s list of devices.
4. Type the address, the Wi-Fi name and the password from the sticker here. That’s not the password of your own Wi-Fi.
5. Choose Connect.

## Good to know
- Models since 2023, and some that updated themselves, no longer accept what’s on the sticker and need a key from Dyson’s service. The app tells you if yours does. There’s no way to add those yet.
- Its lowest speed is 10% and each step is 10%.
- Hot+Cool models show a thermostat too. Its heat only comes on in Heat.
- Dyson’s robot vacuums aren’t supported yet.
- This was tested against a simulated Dyson, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash } from 'node:crypto';
import mqtt from 'mqtt';
import { UserError } from '../server/core/errors.js';
import { homeHost, portOpen } from '../server/lib/net.js';

const HEATS = /^(455|527)/;
const now = () => `${new Date().toISOString().slice(0, 19)}Z`;
const open = (c, options = {}) => mqtt.connect(`mqtt://${c.host}:${c.port ?? 1883}`, { username: c.serial, password: c.key, protocolId: 'MQIsdp', protocolVersion: 3, clientId: `pl${c.serial.replace(/\W/g, '').slice(-8)}${Math.random().toString(36).slice(2, 6)}`, connectTimeout: 6000, reconnectPeriod: 15_000, ...options });
const number = (v) => (/^\d+$/.test(v ?? '') ? Number(v) : undefined);
const newest = (v) => (Array.isArray(v) ? v[1] : v); // a change comes as [before, after]

export default {
  type: 'dyson', name: 'Dyson', category: 'fans',
  blurb: 'Dyson purifiers, fans and heaters with Wi-Fi, without an account.',
  note: 'You need the sticker with the Dyson’s own Wi-Fi name and password. The instructions below say where it is.',
  fields: [
    { key: 'host', label: 'Dyson address', type: 'address', required: true },
    { key: 'ssid', label: 'Wi-Fi name on the sticker', type: 'text', required: true, placeholder: 'DYSON-AB1-EU-ABC1234D-438' },
    { key: 'password', label: 'Password on the sticker', type: 'password', required: true },
  ],

  async setup(input) {
    const said = /^(?:DYSON-)?([0-9A-Z]{3}-[A-Z]{2}-[0-9A-Z]{8,})-(\d{3}[A-Z]?)$/.exec(String(input.ssid).trim().toUpperCase());
    if (!said) throw new UserError('That Wi-Fi name isn’t complete. It looks like DYSON-AB1-EU-ABC1234D-438, with the number at the end.');
    const c = { host: await homeHost(input.host), port: input.port, serial: said[1], model: said[2] === '455A' ? '455' : said[2], key: createHash('sha512').update(String(input.password).trim()).digest('base64') };
    if (!(await portOpen(c.host, c.port ?? 1883))) throw new UserError('No Dyson answered there. Check the address, and that the Dyson works in the MyDyson app.');
    await new Promise((resolve, reject) => {
      const client = open(c, { reconnectPeriod: 0 });
      const done = (finish, value) => { client.end(true); finish(value); };
      client.on('connect', () => done(resolve));
      client.on('error', (e) => done(reject, /not auth|bad user|refused: [45]/i.test(e.message) || [4, 5].includes(e.code) ? new UserError('The Dyson didn’t accept that password. Check the sticker again. If it’s right, this Dyson needs a key from Dyson’s service, and can’t be added yet.') : e));
      client.on('close', () => done(reject, new UserError('The Dyson hung up. Close the MyDyson app on every phone, wait a minute, and try again.')));
    });
    return { uid: c.serial, name: 'Dyson', config: c };
  },

  connect(ctx) {
    const { config } = ctx;
    const base = `${config.model}/${config.serial}`;
    const heats = HEATS.test(config.model);
    const extras = [{ id: 'auto', name: 'Auto' }, { id: 'swing', name: 'Turn side to side' }, { id: 'night', name: 'Night' }];
    ctx.setDevices([
      { nativeId: 'main', name: 'Dyson', kind: 'fan', model: 'Dyson', caps: ['on', 'speed'], meta: { speeds: 10, extraKeys: extras } },
      ...(heats ? [{ nativeId: 'heat', name: 'Dyson heat', kind: 'climate', model: 'Dyson', caps: ['target', 'mode'], meta: { min: 1, max: 37, modes: ['off', 'heat'] } }] : []),
      { nativeId: 'air', name: 'Dyson air quality', kind: 'sensor', model: 'Dyson', caps: [], meta: { unit: 'µg/m³ PM2.5' } },
    ]);
    const state = {};
    const client = open(config);
    const send = (message) => client.publishAsync(`${base}/command`, JSON.stringify({ time: now(), ...message }));
    const ask = async () => { await send({ msg: 'REQUEST-CURRENT-STATE' }); await send({ msg: 'REQUEST-PRODUCT-ENVIRONMENT-CURRENT-SENSOR-DATA' }); };
    let later;
    const timer = setInterval(() => { if (client.connected) ask().catch(() => {}); }, 30_000);
    const isOn = () => (state.fpwr !== undefined ? state.fpwr === 'ON' : state.fmod !== 'OFF');
    const isAuto = () => (state.auto !== undefined ? state.auto === 'ON' : state.fmod === 'AUTO');
    const swings = () => ['ON', 'OION'].includes(state.oson);
    const show = () => {
      const speed = number(state.fnsp);
      ctx.setState('main', { on: isOn(), speed: speed ? speed * 10 : undefined, active: [isAuto() && 'auto', swings() && 'swing', state.nmod === 'ON' && 'night'].filter(Boolean) });
      if (heats) ctx.setState('heat', { mode: isOn() && state.hmod === 'HEAT' ? 'heat' : 'off', target: number(state.hmax) ? Math.round(Number(state.hmax) - 2731.5) / 10 : null });
    };
    client.on('connect', () => { client.subscribe([`${base}/status/current`, `${base}/status/fault`], () => { ask().catch(() => {}); }); ctx.ok(); });
    client.on('error', (e) => ctx.fail(e));
    client.on('close', () => ctx.fail(new Error('The Dyson hung up')));
    client.on('message', (_, raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      if (m.msg === 'CURRENT-STATE' || m.msg === 'STATE-CHANGE') { for (const [k, v] of Object.entries(m['product-state'] ?? {})) state[k] = newest(v); show(); }
      if (m.msg === 'ENVIRONMENTAL-CURRENT-SENSOR-DATA') {
        const d = m.data ?? {};
        const inside = { temperature: number(d.tact) ? Math.round(Number(d.tact) - 2731.5) / 10 : undefined, humidity: number(d.hact) };
        ctx.setState('air', { ...inside, value: number(d.p25r) ?? number(d.pm25) });
        if (heats) ctx.setState('heat', inside);
      }
    });
    return {
      async command(id, set) {
        const older = state.fpwr === undefined;
        const power = (on) => (older ? { fmod: on ? 'FAN' : 'OFF' } : { fpwr: on ? 'ON' : 'OFF' });
        const data = {};
        if (id === 'heat') {
          if (set.mode) Object.assign(data, { hmod: set.mode === 'heat' ? 'HEAT' : 'OFF', ...(set.mode === 'heat' ? power(true) : {}) });
          if (set.target !== undefined) data.hmax = String(Math.round((set.target + 273.15) * 10)).padStart(4, '0');
        } else if (set.speed) Object.assign(data, power(true), { fnsp: String(Math.max(1, Math.round(set.speed / 10))).padStart(4, '0'), ...(older ? {} : { auto: 'OFF' }) });
        else if (set.key === 'auto') Object.assign(data, older ? { fmod: isAuto() ? 'FAN' : 'AUTO' } : { ...power(true), auto: isAuto() ? 'OFF' : 'ON' });
        else if (set.key === 'swing') { const newer = state.oson?.startsWith('OI'); Object.assign(data, older ? {} : power(true), { oson: swings() ? (newer ? 'OIOF' : 'OFF') : (newer ? 'OION' : 'ON') }); }
        else if (set.key === 'night') data.nmod = state.nmod === 'ON' ? 'OFF' : 'ON';
        else if ('on' in set) Object.assign(data, power(set.on));
        if (!client.connected) throw new Error('Not connected');
        await send({ msg: 'STATE-SET', 'mode-reason': 'LAPP', data });
        clearTimeout(later);
        later = setTimeout(() => { if (client.connected) ask().catch(() => {}); }, 1500);
      },
      close() { clearInterval(timer); clearTimeout(later); client.end(true); },
    };
  },
};
