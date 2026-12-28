/*
Rachio
Version 1.0.0

For Rachio sprinkler controllers (Generation 1, 2, 3 and Pro). It waters one zone for as long as you choose, starts your schedules, and can skip the watering for a day.

## How to connect
1. Sign in at app.rach.io with your Rachio account.
2. Open Account Settings and choose Get API Key. Copy the key.
3. Paste the key here, and choose how long a zone should water when you switch it on.
4. Choose Connect.

## Good to know
- This goes through Rachio’s own computers, because the controller can’t be reached inside the home. Without internet, use the buttons on the controller. Your schedules keep running.
- Switching a zone on stops the zone that’s watering now. A zone stops by itself after the time you chose.
- Rachio only allows a number of questions a day. The app looks every minute and a half, so something you start in the Rachio app shows here a little later.
- Your key stays on this computer. It gives full access to your Rachio account, so don’t share it.
- The Smart Hose Timer isn’t supported yet.
- This was tested against a simulated account, not a real one.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const EVERY = 90_000; // for one controller. With more of them, each one waits its turn.
const FRESH = 30 * 60_000; // names, zones and schedules hardly ever change
const DAY = 24 * 3600;

async function ask(key, path, json) {
  const { status, body } = await cloud('Rachio', `https://api.rach.io/1/public/${path}`, { method: json ? 'PUT' : 'GET', json, headers: { Authorization: `Bearer ${key}` } });
  if (status === 401 || status === 403) throw new UserError('Rachio didn’t accept that key. Copy it again from Account Settings at app.rach.io.', 'refused');
  if (status === 429) throw new UserError('Rachio allows no more questions for now. The app tries again by itself in half an hour. The Rachio app and your schedules still work.', 'refused');
  if (status >= 300) throw new Error(`Rachio answered ${status}`);
  return body ?? {};
}
const everything = async (key) => ask(key, `person/${encodeURIComponent((await ask(key, 'person/info')).id)}`);

export default {
  type: 'rachio', name: 'Rachio', category: 'garden',
  blurb: 'Sprinkler controllers: water a zone, or skip a day.',
  fields: [
    { key: 'key', label: 'API key', type: 'password', required: true, help: 'From Account Settings at app.rach.io.' },
    { key: 'minutes', label: 'How long a zone waters when you switch it on', type: 'choice', value: '10', options: [5, 10, 15, 20, 30, 45, 60].map((n) => ({ value: String(n), name: `${n} minutes` })) },
  ],

  async setup(input) {
    const key = String(input.key).trim();
    let me;
    try { me = await everything(key); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('Rachio gave an answer this app doesn’t understand. Try again in a few minutes.');
    }
    if (!me.devices?.length) throw new UserError('There is no sprinkler controller in this Rachio account. Add it in the Rachio app first.');
    return { uid: me.id, name: 'Rachio', config: { key, minutes: Number(input.minutes) || 10 } };
  },

  connect(ctx) {
    const { key, minutes } = ctx.config;
    let controllers = [];
    let known = 0;
    let turn = 0;
    const running = new Map(); // controller → the zone it waters now
    const read = async () => {
      if (Date.now() - known > FRESH) {
        controllers = (await everything(key)).devices ?? [];
        known = Date.now();
        ctx.setDevices(controllers.flatMap((c) => [
          { nativeId: c.id, name: controllers.length > 1 ? c.name : 'Sprinklers', kind: 'switch', model: `Rachio ${c.name}`, caps: [], meta: { icon: 'sprinkler', extraKeys: [{ id: 'stop', name: 'Stop watering' }, { id: 'skip', name: 'Skip the next 24 hours' }, { id: 'resume', name: 'Water as planned again' },
            ...(c.scheduleRules ?? []).map((r) => ({ id: `schedule:${r.id}`, name: `Start ${r.name}` }))] } },
          ...(c.zones ?? []).filter((z) => z.enabled).sort((a, b) => a.zoneNumber - b.zoneNumber).map((z) => ({ nativeId: z.id, name: z.name, kind: 'switch', model: `Rachio zone ${z.zoneNumber}`, caps: ['on'], meta: { icon: 'sprinkler' } })),
        ]));
      }
      if (!controllers.length) return;
      const c = controllers[turn % controllers.length];
      turn += 1;
      const online = c.status !== 'OFFLINE';
      const zone = online ? (await ask(key, `device/${c.id}/current_schedule`)).zoneId ?? null : null;
      running.set(c.id, zone);
      ctx.setOnline(c.id, online);
      for (const z of c.zones ?? []) if (z.enabled) { ctx.setOnline(z.id, online); ctx.setState(z.id, { on: z.id === zone }); }
    };
    const poll = poller(ctx, read, { every: EVERY });
    return {
      async command(id, set) {
        const c = controllers.find((x) => x.id === id || x.zones?.some((z) => z.id === id));
        if (!c) throw new UserError('That zone isn’t in your Rachio account any more.');
        if (set.key === 'stop') await ask(key, 'device/stop_water', { id: c.id });
        else if (set.key === 'skip' || set.key === 'resume') await ask(key, 'device/rain_delay', { id: c.id, duration: set.key === 'skip' ? DAY : 0 });
        else if (set.key?.startsWith('schedule:')) await ask(key, 'schedulerule/start', { id: set.key.slice(9) });
        else if (set.on) {
          await ask(key, 'zone/start', { id, duration: minutes * 60 });
          running.set(c.id, id);
          for (const z of c.zones) if (z.enabled) ctx.setState(z.id, { on: z.id === id });
        } else if (running.get(c.id) === id) { // stopping is for the whole controller, so only when it's this zone that runs
          await ask(key, 'device/stop_water', { id: c.id });
          running.set(c.id, null);
        }
        turn = controllers.indexOf(c);
        poll.soon(5000);
      },
      close: poll.close,
    };
  },
};
