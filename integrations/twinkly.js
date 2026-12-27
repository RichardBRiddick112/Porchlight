/*
Twinkly
Version 1.0.0

For Twinkly string lights, curtains, trees and light strips. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the lights up in the Twinkly app first, on your home’s Wi-Fi.
2. Find their address in the Twinkly app, in the settings of the device under Network, or in your router’s list of devices.
3. Type the address here and choose Connect.

## Good to know
- Turning the lights on shows the effect that was last chosen in the Twinkly app.
- Choosing a color here makes all the lights that color. To get an effect back, choose it in the Twinkly app.
- Lights that are joined into one group in the Twinkly app are added one by one here.
- Reserve the address in your router, so it stays the same.
- This was tested against simulated lights, not real ones.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

/** Asks for what's needed, signing in first whenever the last sign-in has run out. */
function client({ host, port }) {
  const base = `http://${host}${port ? `:${port}` : ''}/xled/v1/`;
  let token = '';
  const plain = (path, body) => getJson(base + path, { timeout: 10_000, ...(body ? { method: 'POST', body } : {}), ...(token ? { headers: { 'X-Auth-Token': token } } : {}) });
  const signIn = async () => {
    token = '';
    const a = await plain('login', { challenge: randomBytes(32).toString('base64') });
    token = a.authentication_token;
    await plain('verify', { 'challenge-response': a['challenge-response'] });
  };
  return {
    about: () => plain('gestalt'),
    async ask(path, body) {
      if (!token) await signIn();
      const a = await plain(path, body).catch(async (e) => { if (e.status !== 401) throw e; await signIn(); return plain(path, body); });
      if (a.code && a.code !== 1000) throw new Error(`Twinkly answered ${a.code}`);
      return a;
    },
  };
}

export default {
  type: 'twinkly', name: 'Twinkly', category: 'lights', ports: [80],
  blurb: 'Twinkly string lights, curtains and light strips, without an account.',
  fields: [{ key: 'host', label: 'Lights address', type: 'address', required: true }],

  async probe({ host, port }) {
    const a = await client({ host, port }).about();
    return a.product_name === 'Twinkly' || a.number_of_led ? { uid: a.mac ?? a.hw_id, name: a.device_name || 'Twinkly lights', config: { host, port, profile: a.led_profile } } : null;
  },
  async setup(input) {
    const found = await this.probe({ host: await homeHost(input.host), port: input.port }).catch(() => null);
    if (!found) throw new UserError('There are no Twinkly lights at that address.');
    return found;
  },

  connect(ctx) {
    const { ask } = client(ctx.config);
    const colored = ctx.config.profile !== 'AWW'; // those only have amber, warm and cool white
    let back = 'movie'; // what it showed before it went off
    ctx.setDevices([{ nativeId: 'main', name: 'Twinkly lights', kind: 'light', model: 'Twinkly', caps: ['on', 'brightness', ...(colored ? ['color'] : [])] }]);
    const poll = poller(ctx, async () => {
      const { mode } = await ask('led/mode');
      const bright = await ask('led/out/brightness');
      const c = colored && mode === 'color' ? await ask('led/color').catch(() => null) : null;
      if (mode !== 'off') back = mode;
      ctx.setState('main', { on: mode !== 'off', brightness: bright.mode === 'disabled' ? 100 : bright.value || undefined, ...(c ? { color: rgbToHs(c.red, c.green, c.blue), colorMode: 'color' } : {}) });
    }, { every: 10_000 });
    return {
      async command(_, set) {
        if (set.brightness) await ask('led/out/brightness', { mode: 'enabled', type: 'A', value: set.brightness });
        if (set.color) {
          const [red, green, blue] = hsToRgb(set.color);
          await ask('led/mode', { mode: 'color' });
          await ask('led/color', { red, green, blue });
          back = 'color';
        } else if ('on' in set) {
          // Without an effect of its own, "movie" is refused. One of the built-in effects always works.
          if (!set.on) await ask('led/mode', { mode: 'off' });
          else await ask('led/mode', { mode: back }).catch(() => ask('led/mode', { mode: 'effect' }));
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
