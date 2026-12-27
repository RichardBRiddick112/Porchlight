/*
Nanoleaf
Version 1.0.0

For Nanoleaf Shapes, Canvas, Elements, Lines, Light Panels and Skylight. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the panels up in the Nanoleaf app first, on your home’s Wi-Fi.
2. Find their address in your router’s list of devices.
3. Hold the power button on the panels’ controller for 5 to 7 seconds, until its light flashes.
4. Within 30 seconds, type the address here and choose Connect.

## Good to know
- Your scenes show up as sources, so you can choose them and use them in activities, scenes and automations.
- Lines and some others have no power button to hold. In the Nanoleaf app, open the device’s settings and choose “Connect to API” instead of step 3.
- Nanoleaf’s single bulbs and light strips use Thread or Bluetooth, and don’t work this way.
- Reserve the address in your router, so it stays the same.
- This was tested against simulated panels, not real ones.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const url = ({ host, port = 16021, token }, path = '') => `http://${host}:${port}/api/v1/${token ? `${token}/` : ''}${path}`;

export default {
  type: 'nanoleaf', name: 'Nanoleaf', category: 'lights',
  blurb: 'Nanoleaf light panels, lines and their scenes.',
  note: 'Hold the power button on the panels for 5 to 7 seconds until it flashes, then choose Connect within 30 seconds.',
  fields: [{ key: 'host', label: 'Panels address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, token: input.token };
    try {
      if (!config.token) config.token = (await getJson(url({ ...config, token: '' }, 'new'), { method: 'POST' })).auth_token;
      const about = await getJson(url(config));
      return { uid: about.serialNo, name: about.name || 'Nanoleaf', config };
    } catch (e) {
      if ([401, 403].includes(e.status)) throw new UserError('The panels aren’t ready to connect. Hold their power button for 5 to 7 seconds until it flashes, then choose Connect again within 30 seconds.');
      throw new UserError('No Nanoleaf panels answered there. Check the address, and that the panels are on your Wi-Fi.');
    }
  },

  connect(ctx) {
    const poll = poller(ctx, async () => {
      const a = await getJson(url(ctx.config)).catch((e) => { throw e.status === 401 ? new UserError('The panels no longer know this app. Hold their power button until it flashes, then connect again.') : e; });
      const { on, brightness, hue, sat, ct, colorMode } = a.state;
      const effects = a.effects?.effectsList ?? [];
      ctx.setDevices([{ nativeId: 'main', name: a.name || 'Nanoleaf', kind: 'light', model: `Nanoleaf ${a.model ?? ''}`.trim(), caps: ['on', 'brightness', 'color', 'ct', ...(effects.length ? ['source'] : [])], meta: { ctRange: [ct?.min ?? 1200, ct?.max ?? 6500], ...(effects.length ? { sources: effects.map((e) => ({ id: e, name: e })) } : {}) } }]);
      ctx.setState('main', { on: on.value, brightness: brightness.value || undefined, colorMode: colorMode === 'ct' ? 'white' : 'color', color: { h: hue.value, s: sat.value }, ct: ct.value, source: colorMode === 'effect' && effects.includes(a.effects.select) ? a.effects.select : null });
    });
    const put = (path, body) => request(url(ctx.config, path), { method: 'PUT', body });
    return {
      async command(_, set) {
        const body = {};
        if ('on' in set) body.on = { value: set.on };
        if (set.color) Object.assign(body, { hue: { value: set.color.h }, sat: { value: set.color.s } });
        if (set.ct) body.ct = { value: set.ct };
        if (set.brightness) body.brightness = { value: set.brightness };
        if (set.source) await put('effects', { select: set.source });
        if (Object.keys(body).length) await put('state', body);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
