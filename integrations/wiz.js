/*
WiZ
Version 1.0.0

For WiZ lights and plugs, and Philips lights that use the WiZ app. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the light up in the WiZ app first, on your 2.4 GHz Wi-Fi.
2. In the WiZ app, open Settings, then Security, and turn on “Allow local communication”.
3. Find the light’s address in your router’s list of devices. It looks like 192.168.1.20.
4. Type the address here and choose Connect.

## Good to know
- Add each light by itself, and give it a name afterwards. A light doesn’t tell its name.
- Reserve the light’s address in your router, so it stays the same.
- Some lights with newer software only listen to apps that have a key. The WiZ app can export your home for local integration as a file. In that file, copy what’s after “udp_signing_key” and paste it here as the key.
- WiZ scenes are still started in the WiZ app. Fans with a WiZ light only show the light.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHmac } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { askUdp } from '../server/lib/udp.js';

const PORT = 38899;
const KEY_NEEDED = 'This light only listens to apps that have a key. Export your home for local integration in the WiZ app, and paste the “udp_signing_key” from that file under Configuration.';

async function ask({ host, port = PORT, key }, method, params = {}) {
  let message = { method, params };
  if (key) {
    const signed = { ...params, sigTs: Math.floor(Date.now() / 1000) };
    message = { method, env: 'pro', params: signed, hmac: createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(signed)).digest('base64') };
  }
  const answer = await askUdp(host, port, JSON.stringify(message), (b) => { const m = JSON.parse(b.toString()); return m.method === method ? m : undefined; });
  if (!answer.error) return answer.result ?? {};
  if (answer.error.code === -32605) throw new UserError('The light didn’t accept the key. Export your home again in the WiZ app and paste the new “udp_signing_key”. Also check that this computer’s clock is right.');
  if (method === 'setPilot' && answer.env === 'pro' && !key) throw new UserError(KEY_NEEDED);
  throw new Error(`The light answered: ${answer.error.message ?? answer.error.code}`);
}
/** What a model can do is in its technical name, such as ESP01_SHRGB1C_31. */
const typeOf = (name = '') => (/SOCKET/.test(name) ? 'plug' : /RGB/.test(name) ? 'color' : /TW/.test(name) ? 'white' : 'dimmer');
const CAPS = { plug: ['on'], dimmer: ['on', 'brightness'], white: ['on', 'brightness', 'ct'], color: ['on', 'brightness', 'color', 'ct'] };

export default {
  type: 'wiz', name: 'WiZ', category: 'lights',
  blurb: 'WiZ and Philips WiZ lights and plugs, directly and without an account.',
  note: 'Turn on “Allow local communication” in the WiZ app first, under Settings, Security.',
  fields: [
    { key: 'host', label: 'Light address', type: 'address', required: true, help: 'It’s in your router’s list of devices.' },
    { key: 'key', label: 'Key', type: 'password', help: 'Only for lights that ask for one. Leave it empty otherwise.' },
  ],

  async setup(input) {
    const key = String(input.key ?? '').trim();
    if (key && !/^([0-9a-f]{2})+$/i.test(key)) throw new UserError('That key doesn’t look right. It has only the letters a to f and numbers.');
    const config = { host: await homeHost(input.host), port: input.port, key };
    let about;
    try { about = await ask(config, 'getSystemConfig'); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No WiZ light answered there. Check the address, and that “Allow local communication” is on in the WiZ app under Settings, Security.');
    }
    const range = await ask(config, 'getModelConfig').catch(() => ask(config, 'getUserConfig')).catch(() => ({}));
    const kelvin = [range.cctRange, range.extRange].find((r) => Array.isArray(r) && r.length > 1);
    const type = typeOf(about.moduleName);
    return { uid: about.mac ?? '', name: type === 'plug' ? 'WiZ plug' : 'WiZ light', config: { ...config, type, model: about.moduleName, range: kelvin ? [Math.min(...kelvin), Math.max(...kelvin)] : [2700, 6500] } };
  },

  connect(ctx) {
    const { type = 'color', range, model } = ctx.config;
    ctx.setDevices([{ nativeId: 'main', name: type === 'plug' ? 'WiZ plug' : 'WiZ light', kind: type === 'plug' ? 'switch' : 'light', model, caps: CAPS[type], ...(CAPS[type].includes('ct') ? { meta: { ctRange: range } } : {}) }]);
    const poll = poller(ctx, async () => {
      const s = await ask(ctx.config, 'getPilot');
      const color = s.r !== undefined && s.temp === undefined;
      ctx.setState('main', {
        on: Boolean(s.state),
        ...(type === 'plug' ? {} : { brightness: s.dimming }),
        ...(type === 'color' ? { colorMode: color ? 'color' : 'white', ...(color ? { color: rgbToHs(s.r, s.g, s.b) } : {}) } : {}),
        ...(s.temp ? { ct: s.temp } : {}),
      });
    });
    return {
      async command(_, set) {
        const pilot = {};
        if ('on' in set) pilot.state = set.on;
        if (set.brightness) Object.assign(pilot, { state: true, dimming: Math.max(10, set.brightness) }); // it can't go lower than 10
        if (set.color) { const [r, g, b] = hsToRgb(set.color); Object.assign(pilot, { state: true, r, g, b }); }
        if (set.ct) Object.assign(pilot, { state: true, temp: set.ct });
        await ask(ctx.config, 'setPilot', pilot);
        poll.soon(300);
      },
      close: poll.close,
    };
  },
};
