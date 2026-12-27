/*
Elgato lights
Version 1.0.0

For Elgato Key Light, Key Light Air, Key Light Mini, Ring Light and Light Strip. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the light up in Elgato’s Control Center first, on your 2.4 GHz Wi-Fi.
2. Find its address in Control Center, in the light’s settings, or in your router’s list of devices.
3. Type the address here and choose Connect. There’s nothing to accept on the light.

## Good to know
- Reserve the light’s address in your router, so it stays the same.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { kelvinToMired, miredToKelvin } from '../server/lib/color.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const url = ({ host, port = 9123 }, path) => `http://${host}:${port}/elgato/${path}`;

export default {
  type: 'elgato', name: 'Elgato lights', category: 'lights', ports: [9123],
  blurb: 'Elgato Key Light, Ring Light and Light Strip.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true }],

  async probe({ host, port }) {
    const a = await getJson(url({ host, port }, 'accessory-info'), { timeout: 2500 });
    if (!/elgato/i.test(a.productName ?? '')) return null;
    const { lights = [] } = await getJson(url({ host, port }, 'lights'));
    return { uid: a.serialNumber, name: a.displayName || a.productName, config: { host, port, model: a.productName, color: 'hue' in (lights[0] ?? {}) || /strip/i.test(a.productName) } };
  },
  async setup(input) {
    const found = await this.probe({ host: await homeHost(input.host), port: input.port }).catch(() => null);
    if (!found) throw new UserError('There is no Elgato light at that address.');
    return found;
  },

  connect(ctx) {
    const { color, model } = ctx.config;
    ctx.setDevices([{ nativeId: 'main', name: model ?? 'Elgato light', kind: 'light', model, caps: ['on', 'brightness', ...(color ? ['color'] : []), 'ct'], meta: { ctRange: color ? [3500, 6500] : [2900, 7000] } }]);
    const poll = poller(ctx, async () => {
      const l = (await getJson(url(ctx.config, 'lights'))).lights[0];
      const colored = l.hue !== undefined && l.temperature === undefined;
      ctx.setState('main', { on: Boolean(l.on), brightness: l.brightness || undefined, ...(color ? { colorMode: colored ? 'color' : 'white' } : {}), ...(colored ? { color: { h: Math.round(l.hue), s: Math.round(l.saturation) } } : l.temperature ? { ct: miredToKelvin(l.temperature) } : {}) });
    });
    return {
      async command(_, set) {
        const light = {};
        if ('on' in set) light.on = set.on ? 1 : 0;
        if (set.brightness) Object.assign(light, { on: 1, brightness: set.brightness });
        if (set.color) Object.assign(light, { on: 1, hue: set.color.h, saturation: set.color.s });
        if (set.ct) Object.assign(light, { on: 1, temperature: Math.min(344, Math.max(143, kelvinToMired(set.ct))) });
        await getJson(url(ctx.config, 'lights'), { method: 'PUT', body: { numberOfLights: 1, lights: [light] } });
        poll.soon();
      },
      close: poll.close,
    };
  },
};
