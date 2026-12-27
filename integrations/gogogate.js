/*
iSmartGate and Gogogate2
Version 1.0.0

For iSmartGate Pro and Lite, and the older Gogogate2, for garage doors and gates. The app talks to them directly.

## How to connect
1. Set the opener up in its own app first.
2. Find its address in your router’s list of devices.
3. Type the address here, with the username and password you use for it, and choose which one it is.
4. Choose Connect. Each door that’s set up comes along.

## Good to know
- The username is often “admin”. It has to be a user who may open the doors.
- A door asks before it opens, and automations and scenes can only close it.
- These openers have one button for open, close and stop, so the app looks where the door is first.
- This was tested against a simulated opener, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const sha = (t) => createHash('sha1').update(t).digest('hex');
export function secrets({ model, user, password }) {
  if (model === 'gogogate2') return { key: '0e3b7%i1X9@54cAf', extra: {} };
  const h = sha(user.toLowerCase() + password);
  return { key: `${h.slice(32, 36)}a${h.slice(7, 10)}!${h.slice(18, 21)}*#${h.slice(24, 26)}`, extra: { t: String(randomInt(1, 100_000_000)), token: sha(`${user.toLowerCase()}@ismartgate`) } };
}
export const lock = (key, text) => { const iv = randomBytes(8).toString('hex'); const c = createCipheriv('aes-128-cbc', key, iv); return iv + Buffer.concat([c.update(text), c.final()]).toString('base64'); };
export const unlock = (key, text) => { const c = createDecipheriv('aes-128-cbc', key, text.slice(0, 16)); return Buffer.concat([c.update(Buffer.from(text.slice(16), 'base64')), c.final()]).toString('utf8'); };

async function ask(config, what, a = '', b = '') {
  const { key, extra } = secrets(config);
  const text = await request(`http://${config.host}${config.port ? `:${config.port}` : ''}/api.php?${new URLSearchParams({ data: lock(key, JSON.stringify([config.user, config.password, what, a, b])), ...extra })}`, { timeout: 15_000 });
  let xml = text;
  try { xml = unlock(key, text.trim()); } catch { /* it doesn't lock what went wrong */ }
  const error = xmlValue(xml, 'error');
  if (error) { const code = Number(xmlValue(error, 'errorcode')); throw Object.assign(new Error(`The opener answered ${code}: ${xmlValue(error, 'errormsg') ?? ''}`), { answer: code }); }
  return xml;
}
const doorsIn = (xml) => [1, 2, 3].map((id) => ({ id, xml: xmlValue(xml, `door${id}`) ?? '' })).filter((d) => d.xml && xmlValue(d.xml, 'name') && xmlValue(d.xml, 'permission') !== 'no' && xmlValue(d.xml, 'enabled') !== 'no')
  .map((d) => ({ id: d.id, name: xmlValue(d.xml, 'name'), gate: xmlValue(d.xml, 'gate') === 'yes', open: xmlValue(d.xml, 'status') === 'opened', sensor: xmlValue(d.xml, 'sensor') === 'yes', code: xmlValue(d.xml, 'apicode') ?? xmlValue(xml, 'apicode') ?? '' }));

export default {
  type: 'gogogate', name: 'iSmartGate', category: 'other',
  blurb: 'iSmartGate and Gogogate2 openers for garage doors and gates.',
  fields: [
    { key: 'host', label: 'Opener address', type: 'address', required: true },
    { key: 'model', label: 'Which one', type: 'choice', value: 'ismartgate', options: [{ value: 'ismartgate', name: 'iSmartGate' }, { value: 'gogogate2', name: 'Gogogate2' }] },
    { key: 'user', label: 'Username', type: 'text', required: true, placeholder: 'admin' }, { key: 'password', label: 'Password', type: 'password', required: true },
  ],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, model: input.model === 'gogogate2' ? 'gogogate2' : 'ismartgate', user: String(input.user).trim(), password: String(input.password) };
    let xml;
    try { xml = await ask(config, 'info'); } catch (e) {
      if (e.answer) throw new UserError('The opener didn’t accept that username and password. Check them, and which of the two you have.');
      throw new UserError('No opener answered there. Check the address, and which of the two you have.');
    }
    if (!doorsIn(xml).length) throw new UserError('That worked, but this user has no doors yet. Set them up in the opener’s own app first.');
    return { uid: xmlValue(xml, 'remoteaccess') ?? '', name: xmlValue(xml, 'ismartgatename') || xmlValue(xml, 'gogogatename') || 'iSmartGate', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const read = async () => doorsIn(await ask(config, 'info'));
    let moved = 0;
    const poll = poller(ctx, async () => {
      const doors = await read();
      ctx.setDevices(doors.map((d) => ({ nativeId: String(d.id), name: d.name, kind: 'cover', model: 'iSmartGate', caps: ['coverMove'], meta: { garage: true } })));
      for (const d of doors) ctx.setState(String(d.id), { position: d.sensor ? (d.open ? 100 : 0) : undefined });
    }, { every: 10_000 });
    return {
      async command(id, set) {
        const d = (await read()).find((x) => String(x.id) === id);
        if (!d) throw new Error('Not found yet');
        if (set.move !== 'stop') {
          if (d.sensor && d.open === (set.move === 'open')) return; // pressing its one button now would do the opposite
          if (!d.sensor && Date.now() - moved < 20_000) throw new UserError('The door may still be moving. Wait a moment, then try again.');
        }
        await ask(config, 'activate', id, d.code);
        moved = Date.now();
        poll.soon(8000);
      },
      close: poll.close,
    };
  },
};
