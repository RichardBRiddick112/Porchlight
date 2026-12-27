/*
OpenGarage
Version 1.0.0

For the OpenGarage opener from opengarage.io. The app talks to it directly.

## How to connect
1. Set the OpenGarage up on your Wi-Fi first, the way its own page shows.
2. Find its address in your router’s list of devices.
3. Type the address and the device key here. The key is “opendoor” unless you changed it.
4. Choose Connect.

## Good to know
- The door asks before it opens, and automations and scenes can only close it.
- On openers with Security+ (OpenGarage 2), the light of the opener comes along.
- This was tested against a simulated OpenGarage, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const ask = ({ host, port, key }, what) => getJson(`http://${host}${port ? `:${port}` : ''}/${what ? `cc?dkey=${encodeURIComponent(key)}&${what}` : 'jc'}`);

export default {
  type: 'opengarage', name: 'OpenGarage', category: 'other',
  blurb: 'The OpenGarage garage door opener.',
  fields: [{ key: 'host', label: 'OpenGarage address', type: 'address', required: true }, { key: 'key', label: 'Device key', type: 'password', required: true, help: 'It’s “opendoor” unless you changed it.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, key: String(input.key) };
    let about;
    try { about = await ask(config); if (about.door === undefined) throw new Error('Not an OpenGarage'); } catch { throw new UserError('No OpenGarage answered there. Check the address.'); }
    // Asking for nothing at all shows whether the key is right, without moving the door.
    if ((await ask(config, '').then(() => getJson(`http://${config.host}${config.port ? `:${config.port}` : ''}/cc?dkey=${encodeURIComponent(config.key)}`))).result === 2) throw new UserError('That device key isn’t right. It’s “opendoor” unless you changed it on the OpenGarage’s own page.');
    return { uid: about.mac ?? '', name: about.name || 'Garage door', config: { ...config, name: about.name || 'Garage door' } };
  },

  connect(ctx) {
    const { config } = ctx;
    let shown = '';
    let light;
    const poll = poller(ctx, async () => {
      const s = await ask(config);
      const lamp = s.light !== undefined;
      if (shown !== String(lamp)) {
        shown = String(lamp);
        ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'cover', model: 'OpenGarage', caps: ['coverMove'], meta: { garage: true } }, ...(lamp ? [{ nativeId: 'light', name: `${config.name} light`, kind: 'light', model: 'OpenGarage', caps: ['on'] }] : [])]);
      }
      ctx.setState('main', { position: s.door === 0 ? 0 : s.door === 5 ? undefined : 100 }); // stopped halfway and moving count as open
      light = Boolean(Number(s.light));
      if (lamp) ctx.setState('light', { on: light });
    });
    return {
      async command(id, set) {
        if (id === 'light') { if (set.on === light) return; }
        else if (set.move === 'stop') throw new UserError('This opener can’t stop the door on its way.');
        const a = await ask(config, id === 'light' ? 'light=toggle' : `${set.move}=1`);
        if (a.result !== 1) throw new UserError(a.result === 2 ? 'The OpenGarage no longer accepts the device key. Connect it again with the new one.' : 'The OpenGarage didn’t do that. Try again in a moment.');
        poll.soon(id === 'light' ? 700 : 4000);
      },
      close: poll.close,
    };
  },
};
