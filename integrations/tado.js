/*
tado°
Version 1.0.1

For tado° smart thermostats, radiator thermostats and air conditioning controls, generations V2 to V3+. It goes through your tado° account, so it needs the internet.

## How to connect
1. Choose Connect. The app shows a button that opens tado°’s own page.
2. Sign in there and check that the code is the same one.
3. Come back here and choose Connect again. Every room comes along.

## Good to know
- This app never sees your password.
- tado° only answers other apps 100 times a day, unless you have their Auto-Assist subscription. That’s why a change made in the tado° app takes up to 20 minutes to show here. What you change here shows at once.
- A temperature you set here stays until the next change in the schedule. “Back to the schedule” ends it earlier.
- tado° X, the newest generation, doesn’t work this way. It’s a Matter device that uses Thread: see Matter for what that needs.
- This was tested against a simulated tado° account, not a real one.

## Version history
- 1.0.1 (2026-12-30): Says how tado° X can come in.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { pairings } from '../server/lib/pairings.js';
import { poller } from '../server/lib/poll.js';
import { SignedIn, tokensOf } from '../server/lib/signed-in.js';

const LOGIN = 'https://login.tado.com/oauth2';
const API = 'https://my.tado.com/api/v2';
const CLIENT = '1bb50063-6b0c-4d11-bd99-387f4a91cc46'; // tado°'s own number for apps like this one
const asking = pairings(10);

const account = (saved, save) => new SignedIn('tado°', saved, { save, again: 'tado° no longer accepts this sign-in. Choose Add a device, then tado°, and sign in again. Your rooms keep their names.', renew: (s) => cloud('tado°', `${LOGIN}/token`, { form: { client_id: CLIENT, grant_type: 'refresh_token', refresh_token: s.refresh } }) });

export default {
  type: 'tado', name: 'tado°', category: 'climate',
  blurb: 'tado° thermostats, radiator thermostats and air conditioning controls.',
  note: 'You sign in on tado°’s own page. This app doesn’t see your password.',
  fields: [],

  async setup() {
    let step = asking.get('tado');
    let tokens;
    if (step) {
      const { body } = await cloud('tado°', `${LOGIN}/token`, { form: { client_id: CLIENT, device_code: step.device_code, grant_type: 'urn:ietf:params:oauth:grant-type:device_code' } });
      if (body?.access_token) tokens = tokensOf(body);
      else if (body?.error !== 'authorization_pending' && body?.error !== 'slow_down') step = null;
    }
    if (!tokens) {
      const waited = Boolean(step);
      if (!step) {
        const { body } = await cloud('tado°', `${LOGIN}/device_authorize`, { form: { client_id: CLIENT, scope: 'offline_access' } });
        if (!body?.device_code) throw new UserError('tado° didn’t start the sign-in. Try again in a few minutes.');
        step = body;
        asking.keep('tado', step);
      }
      return { ask: { title: `Your code is ${step.user_code}`, text: `${waited ? 'tado° hasn’t seen it yet. ' : ''}Open tado°’s page, sign in, and check that it shows this code. Then come back and choose Connect.`, link: { url: step.verification_uri_complete, name: 'Open tado°’s page' }, fields: [] } };
    }
    asking.forget('tado');
    const home = (await account(tokens).call(`${API}/me`)).homes?.[0];
    if (!home) throw new UserError('That worked, but there’s no home in this tado° account. Set yours up in the tado° app first.');
    const { generation } = await account(tokens).call(`${API}/homes/${home.id}`);
    if (generation === 'LINE_X') throw new UserError('This home has tado° X, which isn’t supported yet. Older generations are.');
    return { uid: `tado-${home.id}`, name: home.name || 'tado°', config: { ...tokens, home: home.id } };
  },

  connect(ctx) {
    const me = account({ ...ctx.config }, (tokens) => ctx.saveConfig(tokens));
    const home = `${API}/homes/${ctx.config.home}`;
    let zones = null;
    let states = {};
    const show = () => {
      for (const z of zones) {
        const s = states[z.id];
        if (!s) continue;
        const on = s.setting?.power === 'ON';
        ctx.setOnline(String(z.id), s.link?.state !== 'OFFLINE');
        ctx.setState(String(z.id), { mode: !on ? 'off' : z.type === 'HEATING' ? 'heat' : String(s.setting.mode ?? 'auto').toLowerCase(), target: on ? s.setting.temperature?.celsius ?? null : null, temperature: s.sensorDataPoints?.insideTemperature?.celsius, humidity: s.sensorDataPoints?.humidity?.percentage, note: s.overlay ? 'on hold' : '' });
      }
    };
    const poll = poller(ctx, async () => {
      if (!zones) {
        zones = (await me.call(`${home}/zones`)).filter((z) => ['HEATING', 'AIR_CONDITIONING'].includes(z.type));
        for (const z of zones) if (z.type === 'AIR_CONDITIONING') z.can = await me.call(`${home}/zones/${z.id}/capabilities`);
        ctx.setDevices(zones.map((z) => ({ nativeId: String(z.id), name: z.name || 'Thermostat', kind: 'climate', model: 'tado°', roomHint: z.name, caps: ['target', 'mode'], meta: { min: z.can ? 16 : 5, max: z.can ? 30 : 25, modes: ['off', ...(z.can ? ['auto', 'cool', 'heat', 'dry', 'fan'].filter((m) => z.can[m.toUpperCase()]) : ['heat'])], extraKeys: [{ id: 'resume', name: 'Back to the schedule' }] } })));
      }
      states = (await me.call(`${home}/zoneStates`)).zoneStates ?? {};
      show();
    }, { every: 20 * 60_000 });
    return {
      async command(id, set) {
        const z = zones?.find((x) => String(x.id) === id);
        if (!z) throw new Error('Not found yet');
        const at = `${home}/zones/${id}/overlay`;
        if (set.key === 'resume') { await me.call(at, { method: 'DELETE' }); poll.soon(1000); return; }
        const old = states[id]?.setting ?? {};
        const setting = { type: z.type, power: set.mode === 'off' ? 'OFF' : 'ON' };
        if (setting.power === 'ON') {
          const mode = z.can ? (set.mode ?? (old.mode ? old.mode.toLowerCase() : 'cool')).toUpperCase() : '';
          const can = z.can ? z.can[mode] ?? {} : { temperatures: { celsius: { min: 5, max: 25 } } };
          const limits = can.temperatures?.celsius;
          if (mode) setting.mode = mode;
          if (set.target !== undefined && !limits) throw new UserError('This mode has no temperature. Choose another mode first.');
          if (limits) { const t = set.target ?? old.temperature?.celsius ?? 21; setting.temperature = { celsius: Math.min(limits.max, Math.max(limits.min, z.can ? Math.round(t) : t)) }; }
          // An air conditioner's settings only count when everything that mode has comes along.
          for (const k of ['fanLevel', 'fanSpeeds', 'verticalSwing', 'horizontalSwing', 'swings']) { const name = { fanSpeeds: 'fanSpeed', swings: 'swing' }[k] ?? k; if (can[k]?.length) setting[name] = can[k].includes(old[name]) ? old[name] : can[k][0]; }
        }
        const done = await me.call(at, { method: 'PUT', json: { setting, termination: { typeSkillBasedApp: 'NEXT_TIME_BLOCK' } } });
        states[id] = { ...states[id], setting: done?.setting ?? setting, overlay: true };
        show();
      },
      async close() { poll.close(); await me.close(); },
    };
  },
};
