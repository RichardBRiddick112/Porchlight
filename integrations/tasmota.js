/*
Tasmota
Version 1.0.0

For plugs, bulbs and fan controllers that run Tasmota.

## How to connect
1. Choose the device if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
2. Type the password only if you set a web password on the device.
3. Choose Connect.

## Good to know
- This is for devices that already run Tasmota. It doesn’t install Tasmota on anything.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { kelvinToMired, miredToKelvin } from '../server/lib/color.js';

function send(config, command, timeout) {
  const q = new URLSearchParams({ ...(config.password ? { user: 'admin', password: config.password } : {}), cmnd: command });
  return getJson(`http://${config.host}${config.port ? `:${config.port}` : ''}/cm?${q}`, { timeout });
}

export default {
  type: 'tasmota', name: 'Tasmota', category: 'switches', ports: [80],
  blurb: 'Plugs, bulbs and fan controllers that run Tasmota.',
  fields: [
    { key: 'host', label: 'Device address', type: 'address', required: true },
    { key: 'password', label: 'Password', type: 'password', help: 'Only if you set a web password on the device.' },
  ],

  async probe({ host, port }) {
    const reply = await send({ host, port }, 'Status 0', 2500);
    if (reply.WARNING) return { uid: '', name: 'Tasmota device', config: { host } };
    if (!reply.StatusNET?.Mac) return null;
    return { uid: reply.StatusNET.Mac, name: reply.Status.DeviceName || reply.Status.FriendlyName?.[0] || 'Tasmota device', config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, password: input.password || undefined };
    const reply = await send(config, 'Status 0').catch(() => null);
    if (reply?.WARNING) throw new UserError('This device has a password. Please check it and try again.', 'password');
    if (!reply?.StatusNET) throw new UserError('There is no Tasmota device at that address.');
    return { uid: reply.StatusNET.Mac, name: reply.Status.DeviceName || reply.Status.FriendlyName?.[0] || 'Tasmota device', config };
  },

  connect(ctx) {
    const poll = poller(ctx, async () => {
      const { Status, StatusSTS: s } = await send(ctx.config, 'Status 0');
      if (!s) throw new Error('No status in reply');
      const found = [];
      const names = Status.FriendlyName ?? [];
      const isLight = s.Dimmer !== undefined;
      const relays = Object.keys(s).filter((k) => /^POWER\d*$/.test(k));
      for (const key of relays) {
        const n = Number(key.slice(5) || 1);
        const name = names[n - 1] || Status.DeviceName || `Tasmota ${n}`;
        const caps = ['on'];
        const state = { on: s[key] === 'ON' };
        if (isLight && n === relays.length) { // Tasmota puts the light on the last channel
          caps.push('brightness');
          state.brightness = s.Dimmer || undefined;
          if (s.HSBColor) { const [h, sat] = s.HSBColor.split(',').map(Number); caps.push('color'); state.color = { h, s: sat }; state.colorMode = sat ? 'color' : 'white'; }
          if (s.CT) { caps.push('ct'); state.ct = miredToKelvin(s.CT); }
          found.push([{ nativeId: key, name, kind: 'light', caps, meta: s.CT ? { ctRange: [2000, 6500] } : {} }, state]);
        } else found.push([{ nativeId: key, name, kind: 'switch', caps }, state]);
      }
      if (s.FanSpeed !== undefined) found.push([{ nativeId: 'fan', name: `${Status.DeviceName || 'Tasmota'} fan`, kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 3 } }, { on: s.FanSpeed > 0, speed: s.FanSpeed ? Math.round(s.FanSpeed / 3 * 100) : undefined }]);
      ctx.setDevices(found.map(([d]) => ({ ...d, model: 'Tasmota' })));
      for (const [d, state] of found) ctx.setState(d.nativeId, state);
    });
    return {
      async command(nativeId, set, device) {
        const steps = [];
        if (nativeId === 'fan') {
          const pct = set.on === false ? 0 : set.speed ?? device.state.speed ?? 34;
          steps.push(`FanSpeed ${pct ? Math.max(1, Math.round(pct / 100 * 3)) : 0}`);
        } else {
          if (set.color) steps.push(`HSBColor1 ${set.color.h}`, `HSBColor2 ${set.color.s}`);
          if (set.ct) steps.push(`CT ${Math.min(500, Math.max(153, kelvinToMired(set.ct)))}`);
          if (set.brightness) steps.push(`Dimmer ${set.brightness}`);
          if ('on' in set) steps.push(`Power${nativeId.slice(5)} ${set.on ? 'ON' : 'OFF'}`);
        }
        for (const s of steps) if ((await send(ctx.config, s)).Command === 'Error') throw new Error(`Rejected: ${s}`);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
