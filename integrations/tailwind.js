/*
Tailwind
Version 1.0.0

For the Tailwind iQ3 garage door controller. The app talks to it directly.

## How to connect
1. Set the Tailwind up in its own app first, and let it update there.
2. Open web.gotailwind.com, sign in with your Tailwind account, open the menu and choose Local Control Key. It’s a code of six digits.
3. Find the Tailwind’s address in your router’s list of devices.
4. Type the address and the code here, and choose Connect. Each door comes along.

## Good to know
- A door asks before it opens, and automations and scenes can only close it.
- This was tested against a simulated Tailwind, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const ask = ({ host, port, key }, data) => getJson(`http://${host}${port ? `:${port}` : ''}/json`, { method: 'POST', headers: { TOKEN: key }, body: { product: 'iQ3', version: '0.1', data } });
const status = (config) => ask(config, { type: 'get', name: 'dev_st' });

export default {
  type: 'tailwind', name: 'Tailwind', category: 'other',
  blurb: 'The Tailwind iQ3 garage door controller, for up to three garage doors.',
  fields: [{ key: 'host', label: 'Tailwind address', type: 'address', required: true }, { key: 'key', label: 'Local control key', type: 'code', required: true, help: 'Six digits, from web.gotailwind.com.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, key: String(input.key).trim() };
    let s;
    try { s = await status(config); } catch { throw new UserError('No Tailwind answered there. Check the address, and that it’s up to date in the Tailwind app.'); }
    if (s.result !== 'OK') throw new UserError('The Tailwind didn’t accept that key. Copy it again from web.gotailwind.com.');
    return { uid: s.dev_id ?? '', name: 'Tailwind', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let doors = {};
    const poll = poller(ctx, async () => {
      const s = await status(config);
      if (s.result !== 'OK') throw new UserError('The Tailwind no longer accepts the key. Connect it again with the new one.');
      doors = s.data ?? {};
      const list = Object.entries(doors).filter(([, d]) => !d.disabled);
      ctx.setDevices(list.map(([id, d]) => ({ nativeId: id, name: list.length > 1 ? `Garage door ${d.index + 1}` : 'Garage door', kind: 'cover', model: 'Tailwind iQ3', caps: ['coverMove'], meta: { garage: true } })));
      for (const [id, d] of list) ctx.setState(id, { position: d.status === 'close' ? 0 : 100 });
    });
    return {
      async command(id, set) {
        const d = doors[id];
        if (!d) throw new Error('Not found yet');
        if (set.move === 'stop') throw new UserError('This opener can’t stop the door on its way.');
        if (d.lockup) throw new UserError('The Tailwind locked this door after something went wrong. Look at the door, then release it in the Tailwind app.');
        const a = await ask(config, { type: 'set', name: 'door_op', value: { door_idx: d.index, cmd: set.move } });
        if (a.result !== 'OK') throw new UserError('The Tailwind didn’t do that. Check the door in the Tailwind app.');
        poll.soon(5000);
      },
      close: poll.close,
    };
  },
};
