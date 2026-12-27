/*
Sensibo
Version 1.0.0

For Sensibo Sky, Air and Elements, the small boxes that make almost any air conditioner with a remote control smart. It goes through your Sensibo account, so it needs the internet.

## How to connect
1. Open home.sensibo.com/me/api and sign in with your Sensibo account.
2. Choose Add API key, give it a name such as Porchlight, and copy the long key.
3. Paste the key here and choose Connect. All your Sensibos come along.

## Good to know
- If you use the air conditioner’s own remote control, Sensibo notices most of the time, but not always.
- To take this app’s access away, delete the key on that same page.
- This was tested against a simulated Sensibo account, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const URL_ = 'https://home.sensibo.com/api/v2';
async function ask(key, path, { params = {}, ...options } = {}) {
  const { status, body } = await cloud('Sensibo', `${URL_}${path}?${new URLSearchParams({ ...params, apiKey: key })}`, options);
  if (status === 401 || status === 403) throw new UserError('Sensibo didn’t accept that key. Copy it again from home.sensibo.com/me/api.', 'refused');
  if (status === 429) throw new UserError('Sensibo got too many questions. Wait a minute, then try again.');
  if (status !== 200) throw new Error(`Sensibo answered with ${status}`);
  return body.result;
}
const pods = (key) => ask(key, '/users/me/pods', { params: { fields: 'id,room,productModel,acState,measurements,remoteCapabilities,connectionStatus' } });
const words = (id) => { const s = String(id).replaceAll('_', ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return s[0].toUpperCase() + s.slice(1); };
const toC = (t, unit) => (unit === 'F' ? Math.round(((t - 32) * 5 / 9) * 10) / 10 : t);

export default {
  type: 'sensibo', name: 'Sensibo', category: 'climate',
  blurb: 'Sensibo Sky, Air and Elements, for air conditioners with a remote control.',
  fields: [{ key: 'key', label: 'API key', type: 'password', required: true, help: 'From home.sensibo.com/me/api.' }],

  async setup(input) {
    const key = String(input.key).trim();
    if (!(await pods(key)).length) throw new UserError('That worked, but there’s no Sensibo in this account yet. Set yours up in the Sensibo app first.');
    return { uid: 'sensibo', name: 'Sensibo', config: { key } };
  },

  connect(ctx) {
    const { key } = ctx.config;
    let known = [];
    const modesOf = (p) => p.remoteCapabilities?.modes ?? {};
    const poll = poller(ctx, async () => {
      known = await pods(key);
      ctx.setDevices(known.map((p) => {
        const modes = Object.entries(modesOf(p));
        const temps = modes.flatMap(([, m]) => m.temperatures?.C?.values ?? []);
        const fans = [...new Set(modes.flatMap(([, m]) => m.fanLevels ?? []))];
        return { nativeId: p.id, name: p.room?.name || 'Air conditioner', kind: 'climate', model: 'Sensibo', roomHint: p.room?.name, caps: ['mode', ...(temps.length ? ['target'] : [])], meta: { min: temps.length ? Math.min(...temps) : 16, max: temps.length ? Math.max(...temps) : 30, modes: ['off', ...modes.map(([m]) => m)], extraKeys: fans.map((f) => ({ id: `fan:${f}`, name: words(f), group: 'Fan' })) } };
      }));
      for (const p of known) {
        const s = p.acState ?? {};
        ctx.setOnline(p.id, p.connectionStatus?.isAlive !== false);
        ctx.setState(p.id, { mode: s.on ? s.mode : 'off', target: s.on && typeof s.targetTemperature === 'number' ? toC(s.targetTemperature, s.temperatureUnit) : null, temperature: p.measurements?.temperature ?? undefined, humidity: p.measurements?.humidity ?? undefined, active: s.fanLevel ? [`fan:${s.fanLevel}`] : [] });
      }
    }, { every: 60_000 });
    return {
      async command(id, set) {
        const p = known.find((x) => x.id === id);
        if (!p) throw new Error('Not found yet');
        const next = { ...p.acState };
        if (set.mode === 'off') next.on = false; else if (set.mode) Object.assign(next, { on: true, mode: set.mode });
        const can = modesOf(p)[next.mode] ?? {};
        const unit = next.temperatureUnit === 'F' && can.temperatures?.F ? 'F' : 'C';
        const values = can.temperatures?.[unit]?.values ?? [];
        if (set.target !== undefined) {
          if (!values.length) throw new UserError('This mode has no temperature. Choose another mode first.');
          const want = unit === 'F' ? set.target * 9 / 5 + 32 : set.target;
          next.targetTemperature = values.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
          next.temperatureUnit = unit;
        } else if (!values.length) delete next.targetTemperature; // this mode has none, and Sensibo refuses it then
        else if (!values.includes(next.targetTemperature)) next.targetTemperature = values[Math.floor(values.length / 2)];
        if (set.key?.startsWith('fan:')) {
          const level = set.key.slice(4);
          if (!can.fanLevels?.includes(level)) throw new UserError('This mode doesn’t have that fan speed. Choose another one.');
          next.fanLevel = level;
        } else if (can.fanLevels && !can.fanLevels.includes(next.fanLevel)) [next.fanLevel] = can.fanLevels;
        await ask(key, `/pods/${encodeURIComponent(id)}/acStates`, { json: { acState: next } });
        p.acState = next;
        poll.soon(3000);
      },
      close: poll.close,
    };
  },
};
