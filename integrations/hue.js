/*
Philips Hue
Version 1.0.0

For bulbs, light strips, plugs and motion sensors on a Hue Bridge.

## How to connect
1. Add your lights in the Hue app first.
2. Choose the bridge if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
3. Press the round button in the middle of the bridge once.
4. Choose Connect within 30 seconds.

## Good to know
- New bulbs you add in the Hue app show up here by themselves.
- Bulbs that are connected by Bluetooth, without a bridge, aren’t supported.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { fromByte, kelvinToMired, miredToKelvin, toByte, xyToHs } from '../server/lib/color.js';

// Newer bridges only answer on HTTPS and older ones only on HTTP, so remember whichever works.
const base = (c) => `${c.scheme ?? 'https'}://${c.host}${c.port ? `:${c.port}` : ''}/api`;

async function readConfig(config) {
  for (const scheme of config.scheme ? [config.scheme] : ['https', 'http']) {
    try {
      const info = await getJson(`${base({ ...config, scheme })}/config`, { timeout: 3000 });
      if (info.bridgeid) return { info, scheme };
    } catch { /* try the other way */ }
  }
  return null;
}

const lightKind = (type) => (/plug|on\/off/i.test(type) ? 'switch' : 'light');

export default {
  type: 'hue', name: 'Philips Hue', category: 'lights', ports: [443, 80],
  blurb: 'Bulbs, light strips, plugs and motion sensors on a Hue Bridge.',
  fields: [{ key: 'host', label: 'Bridge address', type: 'address', required: true }],
  pairing: { title: 'Press the round button on your Hue Bridge', text: 'It’s the big button in the middle of the bridge. Press it once, then choose Connect within 30 seconds.' },

  async probe({ host, port }) {
    const found = await readConfig({ host, port: [80, 443].includes(port) ? undefined : port });
    return found && { uid: found.info.bridgeid, name: found.info.name || 'Hue Bridge', config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const found = await readConfig(config);
    if (!found) throw new UserError('There is no Hue Bridge at that address.');
    config.scheme = found.scheme;
    const [reply] = await getJson(base(config), { method: 'POST', body: { devicetype: 'porchlight#home' } });
    if (reply?.error?.type === 101) throw new UserError('Press the round button on the bridge first, then choose Connect again.', 'press-button');
    if (!reply?.success?.username) throw new UserError("The Hue Bridge wouldn't connect. Please try again.");
    config.username = reply.success.username;
    return { uid: found.info.bridgeid, name: found.info.name || 'Hue Bridge', config };
  },

  connect(ctx) {
    const root = () => `${base(ctx.config)}/${ctx.config.username}`;
    const poll = poller(ctx, async () => {
      const [lights, sensors] = await Promise.all([getJson(`${root()}/lights`), getJson(`${root()}/sensors`)]);
      if (Array.isArray(lights)) throw new UserError('The Hue Bridge forgot this app. Remove it here, then add it again.');
      const devices = [];
      const states = [];
      for (const [id, l] of Object.entries(lights)) {
        const s = l.state;
        const caps = ['on'];
        if (s.bri !== undefined) caps.push('brightness');
        if (s.hue !== undefined || s.xy) caps.push('color');
        const range = l.capabilities?.control?.ct;
        if (s.ct !== undefined) caps.push('ct');
        devices.push({ nativeId: `light-${id}`, name: l.name, kind: lightKind(l.type), model: l.productname ?? l.modelid, caps, meta: range?.max ? { ctRange: [miredToKelvin(Math.min(range.max, 500)), miredToKelvin(range.min)] } : {} });
        states.push([`light-${id}`, {
          on: s.on, brightness: s.bri === undefined ? undefined : fromByte(s.bri, 254),
          ct: s.ct ? miredToKelvin(s.ct) : undefined,
          color: s.hue !== undefined ? { h: Math.round(s.hue / 65535 * 360) % 360, s: Math.round(s.sat / 254 * 100) } : s.xy ? xyToHs(...s.xy) : undefined,
          colorMode: s.colormode ? (s.colormode === 'ct' ? 'white' : 'color') : undefined,
        }, s.reachable !== false]);
      }
      for (const [id, s] of Object.entries(sensors)) {
        const reading = s.type === 'ZLLPresence' ? { motion: s.state.presence } : s.type === 'ZLLTemperature' ? { temperature: s.state.temperature / 100 } : null;
        if (!reading) continue;
        devices.push({ nativeId: `sensor-${id}`, name: s.name, kind: 'sensor', model: s.productname ?? s.modelid, caps: [] });
        states.push([`sensor-${id}`, { ...reading, battery: s.config?.battery ?? undefined }, s.config?.reachable !== false]);
      }
      ctx.setDevices(devices);
      for (const [id, state, online] of states) { ctx.setState(id, state); ctx.setOnline(id, online); }
    }, { every: 3000 });

    return {
      async command(nativeId, set) {
        const body = {};
        if ('on' in set) body.on = set.on;
        if (set.brightness) body.bri = toByte(set.brightness, 254);
        if (set.color) { body.hue = Math.round(set.color.h / 360 * 65535); body.sat = Math.round(set.color.s / 100 * 254); }
        if (set.ct) body.ct = kelvinToMired(set.ct);
        const reply = await getJson(`${root()}/lights/${nativeId.slice(6)}/state`, { method: 'PUT', body });
        const error = reply.find?.((r) => r.error)?.error;
        if (error) throw new Error(error.description);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
