/*
WLED
Version 1.0.0

For color light strips and signs that run WLED.

## How to connect
1. Choose the light if it was found, or type its address. It’s in the WLED app, or in your router’s list of devices.
2. Choose Connect. There’s nothing to accept on the light.

## Good to know
- The whole strip is one light here. Effects and segments are still set in WLED itself.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { fromByte, hsToRgb, rgbToHs, toByte } from '../server/lib/color.js';

const at = (c) => `http://${c.host}${c.port ? `:${c.port}` : ''}`;

export default {
  type: 'wled', name: 'WLED', category: 'lights', ports: [80],
  blurb: 'Color light strips and signs that run WLED.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true }],

  async probe({ host, port }) {
    const info = await getJson(`${at({ host, port })}/json/info`, { timeout: 2500 });
    return info.brand === 'WLED' || (info.ver && info.leds) ? { uid: info.mac, name: info.name || 'WLED light', config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const found = await this.probe(config).catch(() => null);
    if (!found) throw new UserError('There is no WLED light at that address.');
    return { ...found, config };
  },

  connect(ctx) {
    const poll = poller(ctx, async () => {
      const { state, info } = await getJson(`${at(ctx.config)}/json`);
      ctx.setDevices([{ nativeId: 'main', name: info.name || 'WLED light', kind: 'light', model: `WLED ${info.ver}`, caps: ['on', 'brightness', 'color'] }]);
      const rgb = state.seg?.[0]?.col?.[0];
      ctx.setState('main', { on: state.on, brightness: fromByte(state.bri), color: rgb ? rgbToHs(...rgb) : undefined, colorMode: 'color' });
    });
    return {
      async command(_, set) {
        const body = {};
        if ('on' in set) body.on = set.on;
        if (set.brightness) body.bri = toByte(set.brightness);
        if (set.color) body.seg = [{ fx: 0, col: [hsToRgb(set.color)] }];
        await request(ctx.config, body);
        poll.soon();
      },
      close: poll.close,
    };
  },
};

const request = (config, body) => getJson(`${at(config)}/json/state`, { method: 'POST', body });
