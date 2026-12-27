/*
myStrom
Version 1.0.0

For myStrom WiFi Switch plugs. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the plug up in the myStrom app first, on your 2.4 GHz Wi-Fi.
2. Find its address in the myStrom app, in the plug’s settings, or in your router’s list of devices.
3. Type the address here and choose Connect.
4. If you set a token for the plug’s REST API in the myStrom app, type it here too.

## Good to know
- The plug tells how much power it uses, which you can put on a button or a page.
- myStrom bulbs and buttons aren’t supported yet.
- This was tested against a simulated plug, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const options = ({ token }) => (token ? { headers: { Token: token } } : {});
const url = ({ host, port }, path) => `http://${host}${port ? `:${port}` : ''}/${path}`;

export default {
  type: 'mystrom', name: 'myStrom', category: 'switches',
  blurb: 'myStrom Wi-Fi plugs, with how much power they use.',
  fields: [{ key: 'host', label: 'Plug address', type: 'address', required: true }, { key: 'token', label: 'Token', type: 'password', help: 'Only if you set one in the myStrom app.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, token: String(input.token ?? '').trim() };
    try {
      const s = await getJson(url(config, 'report'), options(config));
      if (typeof s.relay !== 'boolean') throw new Error('Not a plug');
      const about = await getJson(url(config, 'api/v1/info'), options(config)).catch(() => getJson(url(config, 'info.json'), options(config))).catch(() => ({}));
      return { uid: about.mac ?? '', name: about.name || 'myStrom plug', config: { ...config, name: about.name || 'myStrom plug' } };
    } catch (e) {
      if (e.status === 401 || e.status === 403) throw new UserError('The plug wants a token. It’s in the myStrom app, in the plug’s settings under REST API.');
      throw new UserError('No myStrom plug answered there. Check the address, and that the plug works in the myStrom app.');
    }
  },

  connect(ctx) {
    const { config } = ctx;
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'switch', model: 'myStrom', caps: ['on'] }]);
    const poll = poller(ctx, async () => {
      const s = await getJson(url(config, 'report'), options(config));
      ctx.setState('main', { on: s.relay, ...(s.power !== undefined ? { power: Math.round(s.power * 10) / 10 } : {}), ...(s.temperature !== undefined ? { temperature: Math.round(s.temperature * 10) / 10 } : {}) });
    });
    return {
      async command(_, set) { await request(url(config, `relay?state=${set.on ? 1 : 0}`), options(config)); poll.soon(); },
      close: poll.close,
    };
  },
};
