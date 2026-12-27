/*
Nuki
Version 1.0.0

For Nuki Smart Locks with a Nuki Bridge. The app talks to the bridge directly.

## How to connect
1. Set the lock and the bridge up in the Nuki app first. In that app, open the bridge’s settings and turn on HTTP API.
2. Find the bridge’s address in your router’s list of devices.
3. Type the address here and choose Connect. The bridge’s light comes on.
4. Press the button on the bridge within 30 seconds.

## Good to know
- Unlocking asks first, and automations and scenes can only lock.
- A door sensor shows too, if the lock has one.
- Unlocking turns the lock back. It never pulls the latch, so a door without a handle on the outside stays shut.
- The Nuki Opener isn’t supported.
- Locks with their own Wi-Fi, without a bridge, can’t be reached this way.
- This was tested against a simulated bridge, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, randomInt } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 8080;
const LOCKS = [0, 3, 4, 5]; // 2 is the Opener
const base = ({ host, port = PORT }) => `http://${host}:${port}`;

/** The bridge does one thing at a time, so everything waits for its turn. */
function talker(config) {
  let turn = Promise.resolve();
  return (path, params = {}, timeout = 10_000) => {
    const job = turn.then(() => {
      const ts = `${new Date().toISOString().slice(0, 19)}Z`;
      const rnr = randomInt(65_536);
      const hash = createHash('sha256').update(`${ts},${rnr},${config.token}`).digest('hex');
      return getJson(`${base(config)}/${path}?${Object.entries({ ...params, ts, rnr, hash }).map(([k, v]) => `${k}=${v}`).join('&')}`, { timeout });
    });
    turn = job.then(() => {}, () => {});
    return job;
  };
}

export default {
  type: 'nuki', name: 'Nuki', category: 'other',
  blurb: 'Nuki Smart Locks with a Nuki Bridge, directly and without the cloud.',
  fields: [{ key: 'host', label: 'Bridge address', type: 'address', required: true }],
  pairing: { title: 'Press the button on the bridge', text: 'Choose Connect. When the light on the bridge comes on, press its button within 30 seconds.' },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let answer;
    try { answer = await getJson(`${base(config)}/auth`, { timeout: 35_000 }); } catch (e) {
      if (e.status === 403) throw new UserError('The bridge doesn’t let new apps in. In the Nuki app, open the bridge’s settings and turn on HTTP API.');
      throw new UserError('No Nuki Bridge answered there. Check the address, and that HTTP API is on for the bridge in the Nuki app.');
    }
    if (!answer.success || !answer.token) throw new UserError('Nobody pressed the button on the bridge in time. Choose Connect, then press it within 30 seconds.');
    config.token = answer.token;
    const ask = talker(config);
    if (!(await ask('list')).some((d) => LOCKS.includes(d.deviceType))) throw new UserError('The bridge answered, but has no lock yet. Add your lock to the bridge in the Nuki app first.');
    const { ids } = await ask('info');
    return { uid: String(ids?.hardwareId ?? ids?.serverId ?? ''), name: 'Nuki', config };
  },

  connect(ctx) {
    const ask = talker(ctx.config);
    let locks = [];
    const poll = poller(ctx, async () => {
      locks = (await ask('list')).filter((d) => LOCKS.includes(d.deviceType));
      const senses = (d) => [2, 3].includes(d.lastKnownState?.doorsensorState);
      ctx.setDevices(locks.flatMap((d) => [
        { nativeId: String(d.nukiId), name: d.name, kind: 'lock', model: 'Nuki Smart Lock', caps: ['locked'] },
        ...(senses(d) ? [{ nativeId: `${d.nukiId}-door`, name: `${d.name} sensor`, kind: 'sensor', model: 'Nuki Door Sensor', caps: [] }] : []),
      ]));
      for (const d of locks) {
        const s = d.lastKnownState ?? {};
        // Halfway, stuck or not set up: only say what's certain.
        ctx.setState(String(d.nukiId), { locked: s.state === 1 ? true : [3, 5, 6, 7].includes(s.state) ? false : undefined, battery: s.batteryChargeState, text: s.state === 254 ? 'Jammed' : s.batteryCritical ? 'Battery almost empty' : '' });
        if (senses(d)) ctx.setState(`${d.nukiId}-door`, { contact: s.doorsensorState === 2 });
      }
    }, { every: 10_000 });
    return {
      async command(id, set) {
        const d = locks.find((x) => String(x.nukiId) === id);
        if (!d) throw new Error('Not found yet');
        const a = await ask('lockAction', { nukiId: d.nukiId, deviceType: d.deviceType, action: set.locked ? 2 : 1, noWait: 1 });
        if (!a.success) throw new UserError('The lock didn’t answer the bridge. Check its batteries, then try again.');
        poll.soon(4000);
      },
      close: poll.close,
    };
  },
};
