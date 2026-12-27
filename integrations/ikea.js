/*
IKEA Home smart
Version 1.0.0

For the IKEA DIRIGERA hub, the round white one, with its lamps, plugs, blinds, air purifiers and sensors. The app talks to the hub directly.

## How to connect
1. Set the hub and your devices up in the IKEA Home smart app first.
2. Look up the hub’s address in your router’s list of devices, and type it here.
3. Choose Connect.
4. Press the round button on the bottom of the hub within a minute.

## Good to know
- Changes show right away, also when someone uses a remote control or the IKEA app.
- The older TRÅDFRI gateway, the square one, isn’t supported. Its lamps work with a DIRIGERA or with Zigbee.
- Remote controls and scenes from IKEA stay in the IKEA app.
- To take this app’s access away, remove it in the IKEA app under Settings, Integrations.
- This was tested against a simulated hub, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, randomBytes } from 'node:crypto';
import WebSocket from 'ws';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, portOpen, request } from '../server/lib/net.js';

const PORT = 8443;
const REFRESH = 5 * 60_000;
const at = ({ host, port = PORT }) => `https://${host}:${port}/v1`;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const ask = async (config, path, { method, body } = {}) => { const text = await request(at(config) + path, { method, body, timeout: 8000, headers: { Authorization: `Bearer ${config.token}` } }); return text ? JSON.parse(text) : null; };
/** Some lamps give their limits in Kelvin, others in mireds. */
const kelvin = (n) => (n > 0 && n < 1000 ? Math.round(1e6 / n) : n);

/** What the hub says about one thing, as a device. */
function understand(d) {
  const a = d.attributes ?? {};
  const can = (k) => (d.capabilities?.canReceive ?? []).includes(k);
  const name = a.customName || a.model || 'IKEA device';
  const base = { nativeId: d.id, name, model: `IKEA ${a.model ?? ''}`.trim(), roomHint: d.room?.name };
  switch (d.deviceType) {
    case 'light': {
      const range = [kelvin(a.colorTemperatureMin), kelvin(a.colorTemperatureMax)].filter(Boolean).sort((x, y) => x - y);
      return { ...base, kind: 'light', caps: ['on', ...(can('lightLevel') ? ['brightness'] : []), ...(can('colorHue') ? ['color'] : []), ...(can('colorTemperature') ? ['ct'] : [])], meta: range.length === 2 ? { ctRange: range } : {} };
    }
    case 'outlet': return { ...base, kind: 'switch', caps: ['on'], meta: {} };
    case 'blinds': return { ...base, kind: 'cover', caps: ['position', 'coverMove'], meta: {} };
    case 'airPurifier': return { ...base, kind: 'fan', caps: ['on', 'speed'], meta: { extraKeys: [{ id: 'auto', name: 'Auto' }] } };
    case 'environmentSensor': return { ...base, kind: 'sensor', caps: [], meta: { unit: a.currentCO2 === undefined ? 'µg/m³ PM2.5' : 'ppm CO₂' } };
    case 'motionSensor': case 'occupancySensor': case 'openCloseSensor': case 'waterSensor': return { ...base, kind: 'sensor', caps: [], meta: {} };
    default: return null;
  }
}
const PRESETS = { low: 10, medium: 25, high: 50 };
function stateOf(d) {
  const a = d.attributes ?? {};
  const battery = a.batteryPercentage === undefined ? {} : { battery: a.batteryPercentage };
  switch (d.deviceType) {
    case 'light': return { on: a.isOn, brightness: a.lightLevel, ct: a.colorTemperature, ...(a.colorHue === undefined ? {} : { color: { h: Math.round(a.colorHue), s: Math.round((a.colorSaturation ?? 0) * 100) }, colorMode: a.colorMode === 'color' ? 'color' : 'white' }) };
    case 'outlet': return { on: a.isOn };
    case 'blinds': return { position: a.blindsCurrentLevel === undefined ? undefined : 100 - a.blindsCurrentLevel, ...battery }; // the hub counts how far it's closed
    case 'airPurifier': return { on: a.fanMode !== 'off', speed: a.motorState ? Math.min(100, a.motorState * 2) : PRESETS[a.fanMode] * 2 || undefined, active: a.fanMode === 'auto' ? ['auto'] : [], text: a.filterAlarmStatus ? 'Time for a new filter' : '' };
    case 'environmentSensor': return { temperature: a.currentTemperature, humidity: a.currentRH, value: a.currentCO2 ?? a.currentPM25, ...battery };
    case 'openCloseSensor': return { contact: !a.isOpen, ...battery };
    case 'waterSensor': return { leak: Boolean(a.waterLeakDetected), ...battery };
    default: return { motion: Boolean(a.isDetected), ...battery };
  }
}

export default {
  type: 'ikea', name: 'IKEA Home smart', category: 'hubs', ports: [PORT],
  blurb: 'IKEA lamps, plugs, blinds, air purifiers and sensors on a DIRIGERA hub.',
  fields: [{ key: 'host', label: 'Hub address', type: 'address', required: true }],
  pairing: { title: 'Press the button on the hub', text: 'Choose Connect, then press the round button on the bottom of the hub within a minute.' },

  async probe({ host, port }) {
    const a = JSON.parse(await request(`${at({ host, port })}/oauth/authorize?${new URLSearchParams({ audience: 'homesmart.local', response_type: 'code', code_challenge: 'x'.repeat(43), code_challenge_method: 'S256' })}`, { timeout: 2500 }));
    return a.code ? { uid: host, name: 'IKEA DIRIGERA hub', config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    if (!(await portOpen(config.host, config.port ?? PORT))) throw new UserError('No DIRIGERA hub answered there. Check the address, and that the hub’s light is on. The older square gateway isn’t supported.');
    const secret = randomBytes(64).toString('hex');
    let code;
    try { ({ code } = JSON.parse(await request(`${at(config)}/oauth/authorize?${new URLSearchParams({ audience: 'homesmart.local', response_type: 'code', code_challenge: createHash('sha256').update(secret).digest('base64url'), code_challenge_method: 'S256' })}`))); } catch { throw new UserError('That address belongs to something else, not a DIRIGERA hub.'); }
    // Until someone presses the button, the hub says no.
    for (const end = Date.now() + (input.patience ?? 60_000); !config.token;) {
      try {
        config.token = JSON.parse(await request(`${at(config)}/oauth/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code, name: 'Porchlight', grant_type: 'authorization_code', code_verifier: secret }).toString() })).access_token;
      } catch { if (Date.now() > end) throw new UserError('Nobody pressed the button on the hub in time. Choose Connect, then press the round button on its bottom.'); await wait(1000); }
    }
    const list = await ask(config, '/devices');
    const hub = list.find((d) => d.deviceType === 'gateway');
    return { uid: hub?.attributes?.serialNumber || hub?.id || config.host, name: hub?.attributes?.customName || 'IKEA', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const all = new Map();
    const show = (d) => { ctx.setOnline(d.id, d.isReachable !== false); ctx.setState(d.id, stateOf(d)); };
    const readAll = async () => {
      const list = await ask(config, '/devices');
      all.clear();
      for (const d of list) if (understand(d)) all.set(d.id, d);
      ctx.setDevices([...all.values()].map(understand));
      for (const d of all.values()) show(d);
    };
    const link = keepLink(ctx, async () => {
      const ws = new WebSocket(at(config).replace('https', 'wss'), { rejectUnauthorized: false, handshakeTimeout: 8000, headers: { Authorization: `Bearer ${config.token}` } });
      const refused = await new Promise((resolve, reject) => { ws.once('open', () => resolve(false)); ws.once('unexpected-response', (_q, res) => { resolve(res.statusCode === 401 || res.statusCode === 403); ws.terminate(); }); ws.once('error', reject); });
      ws.on('error', () => {});
      if (refused) throw new UserError('The hub no longer accepts this app. Open Configuration and choose Pair again.');
      const l = { close: () => ws.terminate(), done: new Promise((r) => { ws.once('close', r); }) };
      ws.on('message', (raw) => {
        let m;
        try { m = JSON.parse(String(raw)); } catch { return; }
        const d = all.get(m.data?.id);
        if (m.type === 'deviceStateChanged' && d) { Object.assign(d.attributes, m.data.attributes); if ('isReachable' in m.data) d.isReachable = m.data.isReachable; show(d); }
        if (['deviceAdded', 'deviceRemoved', 'deviceConfigurationChanged'].includes(m.type)) readAll().catch((e) => ctx.log(e.message));
      });
      try { await readAll(); } catch (e) { l.close(); throw e; }
      let alive = true;
      ws.on('pong', () => { alive = true; });
      const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
      const again = setInterval(() => readAll().catch(() => ws.terminate()), REFRESH);
      l.done.then(() => { clearInterval(beat); clearInterval(again); });
      return l;
    });
    return {
      async command(id, set) {
        await link.need();
        const d = all.get(id);
        if (!d) throw new Error('Not found yet');
        const steps = [];
        if (d.deviceType === 'blinds') steps.push(set.move === 'stop' ? { blindsState: 'stopped' } : { blindsTargetLevel: 100 - (set.position ?? (set.move === 'open' ? 100 : 0)) });
        else if (d.deviceType === 'airPurifier') steps.push(set.key === 'auto' || (set.on && !set.speed) ? { fanMode: 'auto' } : set.speed ? { motorState: Math.max(1, Math.round(set.speed / 2)) } : { fanMode: 'off' });
        else {
          if ('on' in set) steps.push({ isOn: set.on });
          if (set.brightness) steps.push({ lightLevel: set.brightness });
          if (set.color) steps.push({ colorHue: set.color.h, colorSaturation: set.color.s / 100 });
          if (set.ct) steps.push({ colorTemperature: set.ct });
        }
        // One at a time: some lamps drop what comes together.
        for (const attributes of steps) await ask(config, `/devices/${encodeURIComponent(id)}`, { method: 'PATCH', body: [{ attributes }] });
      },
      close: link.close,
    };
  },
};
