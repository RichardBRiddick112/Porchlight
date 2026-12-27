/*
Netatmo
Version 1.0.0

For Netatmo weather stations, air quality monitors, thermostats and radiator valves. It goes through your Netatmo account, so it needs the internet.

## How to connect
1. Open dev.netatmo.com/apps on a computer, sign in with your Netatmo account, and choose Create.
2. Give the app a name such as Porchlight, fill in a short description and your email address, and save.
3. Copy the client ID and the client secret.
4. On the same page, under Token generator, tick read_station, read_homecoach, read_thermostat and write_thermostat. Choose Generate Token and allow it.
5. Copy the refresh token. It’s the second of the two.
6. Fill in all three here and choose Connect.

## Good to know
- Weather stations measure every 10 minutes, so that’s how often the numbers change.
- Every rain and wind meter shows its number as a sensor. Netatmo always counts in millimeters and kilometers per hour.
- A temperature you set here stays for three hours, or as long as your own setting in the Netatmo app says. “Back to the schedule” ends it earlier.
- Netatmo cameras and doorbells aren’t supported yet.
- The refresh token can only be used by one app at a time. Make a separate app for each.
- This was tested against a simulated Netatmo account, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';
import { SignedIn } from '../server/lib/signed-in.js';

const API = 'https://api.netatmo.com';
const MODELS = { NAMain: 'Netatmo Weather Station', NAModule1: 'Netatmo outdoor module', NAModule4: 'Netatmo indoor module', NAModule2: 'Netatmo wind meter', NAModule3: 'Netatmo rain meter', NHC: 'Netatmo air monitor' };

const account = (saved, save) => new SignedIn('Netatmo', saved, { save, again: 'Netatmo no longer accepts this refresh token. Generate a new one at dev.netatmo.com/apps, then choose Add a device, Netatmo, and fill everything in again. Your devices keep their rooms.', renew: (s) => cloud('Netatmo', `${API}/oauth2/token`, { form: { grant_type: 'refresh_token', refresh_token: s.refresh, client_id: s.client, client_secret: s.secret } }) });

/** Netatmo refuses the parts of an account that weren't ticked, or that don't exist. */
const maybe = async (me, path, params = {}) => {
  try { return (await me.call(`${API}/api/${path}?${new URLSearchParams(params)}`))?.body; } catch (e) { if (e.status === 403 || e.status === 404) return null; throw e; }
};
async function everything(me) {
  const [stations, coaches, homes] = [await maybe(me, 'getstationsdata'), await maybe(me, 'gethomecoachsdata'), await maybe(me, 'homesdata')];
  return { sensors: [...stations?.devices ?? [], ...coaches?.devices ?? []].flatMap((d) => [d, ...d.modules ?? []]), homes: (homes?.homes ?? []).filter((h) => h.modules?.some((m) => ['NATherm1', 'NRV', 'OTM', 'BNS'].includes(m.type))) };
}
const hasHeat = (home, room) => home.modules.some((m) => ['NATherm1', 'NRV', 'OTM', 'BNS'].includes(m.type) && room.module_ids?.includes(m.id));

export default {
  type: 'netatmo', name: 'Netatmo', category: 'climate',
  blurb: 'Netatmo weather stations, air quality sensors, thermostats and radiator valves.',
  note: 'You make your own key at Netatmo first. It’s free, and the instructions below go through it.',
  fields: [
    { key: 'client', label: 'Client ID', type: 'text', required: true }, { key: 'secret', label: 'Client secret', type: 'password', required: true },
    { key: 'refresh', label: 'Refresh token', type: 'password', required: true, help: 'From the Token generator on the same page.' },
  ],

  async setup(input) {
    const saved = Object.fromEntries(['client', 'secret', 'refresh'].map((k) => [k, String(input[k] ?? '').trim()]));
    let found;
    try { found = await everything(account(saved)); } catch (e) {
      if (e.code === 'refused') throw new UserError('Netatmo didn’t accept that. Copy the client ID and secret again, then generate a new token and copy the refresh token, the second one.');
      throw e;
    }
    if (!found.sensors.length && !found.homes.length) throw new UserError('That worked, but Netatmo shared no devices. Tick all four boxes in the Token generator, generate a new token, and use that one.');
    return { uid: `netatmo-${saved.client}`, name: 'Netatmo', config: saved };
  },

  connect(ctx) {
    const me = account({ ...ctx.config }, (tokens) => ctx.saveConfig(tokens));
    let homes = [];
    const rooms = new Map(); // room -> its home
    const poll = poller(ctx, async () => {
      const now = await everything(me);
      homes = now.homes;
      const devices = [];
      const states = [];
      for (const m of now.sensors) {
        const d = m.dashboard_data ?? {};
        const name = m.module_name || m.station_name || 'Netatmo';
        const base = { kind: 'sensor', caps: [], model: MODELS[m.type] ?? 'Netatmo', roomHint: name };
        const online = m.reachable !== false && Boolean(m.dashboard_data);
        const add = (id, title, state, meta = {}) => { devices.push({ ...base, nativeId: id, name: title, meta }); states.push([id, state, online]); };
        if (m.type === 'NAModule3') add(m._id, name, { value: d.sum_rain_24 }, { unit: 'mm today' });
        else if (m.type === 'NAModule2') add(m._id, name, { value: d.WindStrength }, { unit: 'km/h' });
        else {
          const air = m.type !== 'NAModule1';
          add(m._id, name, { temperature: d.Temperature, humidity: d.Humidity, ...(air ? { value: d.CO2 } : {}) }, air ? { unit: 'ppm' } : {});
        }
      }
      rooms.clear();
      for (const h of homes) {
        const status = (await maybe(me, 'homestatus', { home_id: h.id }))?.home?.rooms ?? [];
        for (const r of (h.rooms ?? []).filter((x) => hasHeat(h, x))) {
          rooms.set(r.id, h.id);
          const s = status.find((x) => x.id === r.id) ?? {};
          const mode = { away: 'away', hg: 'frost guard', manual: 'on hold', max: 'on hold', off: 'off' }[s.therm_setpoint_mode] ?? '';
          devices.push({ nativeId: `room-${r.id}`, name: `${r.name} thermostat`, kind: 'climate', caps: ['target'], model: 'Netatmo', roomHint: r.name, meta: { min: 7, max: 30, extraKeys: [{ id: 'resume', name: 'Back to the schedule' }, { id: 'home:schedule', name: 'Schedule', group: 'Whole home' }, { id: 'home:away', name: 'Away', group: 'Whole home' }, { id: 'home:hg', name: 'Frost guard', group: 'Whole home' }] } });
          states.push([`room-${r.id}`, { target: s.therm_setpoint_temperature ?? null, temperature: s.therm_measured_temperature, note: mode, active: [`home:${['away', 'hg'].includes(s.therm_setpoint_mode) ? s.therm_setpoint_mode : 'schedule'}`] }, s.reachable !== false]);
        }
      }
      ctx.setDevices(devices);
      for (const [id, state, online] of states) { ctx.setOnline(id, online); ctx.setState(id, state); }
    }, { every: 5 * 60_000 });
    return {
      async command(id, set) {
        const room = id.replace(/^room-/, '');
        const home = rooms.get(room);
        if (!home) throw new Error('Not found yet');
        const post = (path, form) => me.call(`${API}/api/${path}`, { form: { home_id: home, ...form } });
        if (set.key?.startsWith('home:')) await post('setthermmode', { mode: set.key.slice(5) });
        else if (set.key === 'resume') await post('setroomthermpoint', { room_id: room, mode: 'home' });
        else if (set.target !== undefined) await post('setroomthermpoint', { room_id: room, mode: 'manual', temp: String(Math.round(set.target * 2) / 2) });
        poll.soon(3000);
      },
      async close() { poll.close(); await me.close(); },
    };
  },
};
