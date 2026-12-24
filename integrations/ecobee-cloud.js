/*
ecobee Cloud
Version 1.0.0

For ecobee thermostats and their room sensors, through your ecobee account and the internet. All thermostats in the account show up by themselves.

## How to connect
1. Type the email address and password you use at ecobee.com. Leave the developer key empty.
2. Choose Connect.
3. If your account asks for a code when you sign in, ecobee texts it to you, or your authenticator app shows it. Type it here.

## How to connect with a developer key
ecobee doesn’t give out new keys. If you already have one:
1. Type the key, and leave the email address and password empty.
2. Choose Connect. You get a short code.
3. Sign in at ecobee.com on your phone or computer, open My Apps, choose Add Application, and type that code. Choose Validate, then Add Application.
4. Come back here and choose Connect again.

## Good to know
- “ecobee Local” reacts right away and works without the internet. This one adds what Apple HomeKit leaves out: comfort settings you made yourself, and whether a vacation is running.
- Both can be used at the same time, but then each thermostat is listed twice. You can hide one of the two under its “Name and room”.
- Your password goes only to ecobee, and isn’t saved. The app keeps the token ecobee gives it in return.
- Signing in by email and password works the way ecobee’s own website does it. ecobee doesn’t describe this for other apps, so a change on their side can make it stop working.
- Codes by email, or by a notification on your phone, don’t work here. Use text messages or an authenticator app.
- ecobee asks apps not to look more often than every 3 minutes. A change made on the thermostat takes that long to show here.
- Changing the temperature, the comfort setting or the fan puts the schedule on hold. How long is up to the Hold Action in the thermostat’s own settings. “Back to the schedule” ends it.
- During a vacation you can only change the mode here. End the vacation in the ecobee app.
- Emergency or auxiliary heat shows as Heat, and can’t be switched on here.
- Movement from ecobee’s sensors means someone was there in the last half hour or so.
- Door and window sensors only show with ecobee Local.
- Changed your password? Choose Add a device, ecobee Cloud, and sign in again. Everything keeps its room.
- One ecobee account can be connected.
- This was tested against a simulated ecobee account, not a real one.

## Version history
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { Account, bothTo, linkKey, signIn } from '../server/lib/ecobee.js';
import { poller } from '../server/lib/poll.js';

const EVERY = 3 * 60_000;
const SETTLE = 6000; // it takes the thermostat a moment to hear about a change and report back
const MODELS = { idtSmart: 'Smart', idtEms: 'EMS', siSmart: 'Smart Si', siEms: 'EMS Si', athenaSmart: 'ecobee3', athenaEms: 'ecobee3 EMS', nikeSmart: 'ecobee3 lite', nikeEms: 'ecobee3 lite EMS', apolloSmart: 'ecobee4', vulcanSmart: 'SmartThermostat' };

// People in the middle of signing in: waiting for a code, or for a developer key to be approved.
const asking = new Map();
const forget = (who) => { clearTimeout(asking.get(who)?.timer); asking.delete(who); };
const remember = (who, step, minutes) => { forget(who); const timer = setTimeout(() => asking.delete(who), minutes * 60_000); timer.unref?.(); asking.set(who, { ...step, timer }); };

// ecobee counts in tenths of a degree Fahrenheit, and so do the calculations here.
const celsius = (t) => (Number.isFinite(t) && t > -4000 ? Math.round((t / 10 - 32) * 50 / 9) / 10 : undefined);
const fahrenheit = (c) => Math.round((c * 9 / 5 + 32) * 2) / 2; // half degrees, as on the thermostat
const range = (low, high) => ({ minValue: low / 10, maxValue: high / 10 });

/** What we need to know about one thermostat. */
export function understand(t) {
  const { settings: s = {}, runtime: r = {}, program: p = {} } = t;
  const id = String(t.identifier);
  const name = String(t.name || 'ecobee');
  const limits = { heat: range(s.heatRangeLow ?? 450, s.heatRangeHigh ?? 790), cool: range(s.coolRangeLow ?? 650, s.coolRangeHigh ?? 920) };
  const heats = s.hasHeatPump || s.heatStages > 0;
  const cools = s.hasHeatPump || s.coolStages > 0;
  const all = !heats && !cools; // it doesn't say
  const modes = ['off', (heats || all) && 'heat', (cools || all) && 'cool', ((heats && cools) || all) && s.autoHeatCoolFeatureEnabled !== false && 'auto'].filter(Boolean);
  const mode = s.hvacMode === 'auxHeatOnly' ? 'heat' : s.hvacMode;
  const comfort = (p.climates ?? []).map((c) => ({ id: `comfort:${c.climateRef}`, name: String(c.name), group: 'Comfort' }));
  const event = (t.events ?? []).find((e) => e.running);
  const following = !event ? p.currentClimateRef : { autoAway: 'away', autoHome: 'home' }[event.type] ?? event.holdClimateRef;
  const vacation = event?.type === 'vacation';
  const heat = celsius(r.desiredHeat);
  const cool = celsius(r.desiredCool);
  const auto = mode === 'auto';
  const parts = [{
    device: {
      nativeId: id, name: /ecobee|thermostat/i.test(name) ? name : `${name} thermostat`, kind: 'climate', model: MODELS[t.modelNumber] ?? 'ecobee', caps: ['target', 'range', 'mode'],
      meta: { min: celsius(limits.heat.minValue * 10), max: celsius(limits.cool.maxValue * 10), modes: modes.includes(mode) || !mode ? modes : [...modes, mode], extraKeys: [...comfort, { id: 'fan:auto', name: 'Automatic', group: 'Fan' }, { id: 'fan:on', name: 'On', group: 'Fan' }, { id: 'resume', name: 'Back to the schedule' }] },
    },
    state: {
      mode, temperature: celsius(r.actualTemperature), humidity: r.actualHumidity,
      target: mode === 'heat' ? heat : mode === 'cool' ? cool : null, heatTo: auto ? heat : null, coolTo: auto ? cool : null,
      active: [!vacation && comfort.some((c) => c.id === `comfort:${following}`) && `comfort:${following}`, ['on', 'auto'].includes(r.desiredFanMode) && `fan:${r.desiredFanMode}`].filter(Boolean),
      note: vacation ? 'on vacation' : event?.type === 'hold' ? 'on hold' : '',
    },
  }];
  for (const x of t.remoteSensors ?? []) {
    const value = (type) => { const v = x.capability?.find((c) => c.type === type)?.value; return v === undefined || v === '' || v === 'unknown' ? undefined : v; };
    const has = (type) => x.capability?.some((c) => c.type === type);
    const own = x.type === 'thermostat';
    if (own ? !has('occupancy') : !has('occupancy') && !has('temperature')) continue;
    const occupied = value('occupancy');
    const damp = Number(value('humidity') ?? NaN);
    parts.push({
      device: { nativeId: `${id}-${x.id}`, name: own ? `${name} movement` : /sensor/i.test(x.name) ? x.name : `${x.name} sensor`, kind: 'sensor', model: own ? 'In the thermostat' : 'ecobee SmartSensor', caps: [], ...(own ? {} : { roomHint: x.name }) },
      state: { motion: occupied === undefined ? undefined : occupied === 'true', ...(own ? {} : { temperature: celsius(Number(value('temperature') ?? NaN)), humidity: Number.isFinite(damp) ? damp : undefined }) },
    });
  }
  const hold = { useEndTime2hour: { holdType: 'holdHours', holdHours: 2 }, useEndTime4hour: { holdType: 'holdHours', holdHours: 4 }, indefinite: { holdType: 'indefinite' } }[s.holdAction] ?? { holdType: 'nextTransition' };
  return { id, parts, online: r.connected !== false, limits, gap: (s.heatCoolMinDelta ?? 50) / 10, heat: r.desiredHeat / 10, cool: r.desiredCool / 10, mode, vacation, hold };
}

export default {
  type: 'ecobee-cloud', name: 'ecobee Cloud', category: 'climate',
  blurb: 'ecobee thermostats and room sensors, through your ecobee account.',
  note: 'Sign in with your ecobee email address and password. The password only goes to ecobee, and isn’t saved.',
  fields: [
    { key: 'email', label: 'ecobee email address', type: 'email' },
    { key: 'password', label: 'ecobee password', type: 'password' },
    { key: 'key', label: 'Developer key', type: 'text', secret: true, help: 'Only if you already have one. Then leave the email address and password empty.' },
  ],

  async setup(input) {
    const [email, key, password] = [String(input.email ?? '').trim(), String(input.key ?? '').trim(), input.password || ''];
    const withKey = Boolean(key) && !password;
    if (!withKey && (!email || !password)) throw new UserError('Please type your ecobee email address and password.');
    const who = withKey ? `key ${key}` : email.toLowerCase();
    const finish = async (tokens) => {
      const saved = { ...(withKey ? { key } : { email }), ...tokens };
      if (!(await new Account(saved, (t) => Object.assign(saved, t)).thermostats()).length) throw new UserError('That worked, but there are no thermostats in this ecobee account. Add yours in the ecobee app first.');
      return { uid: 'ecobee-cloud', name: 'ecobee Cloud', config: saved };
    };

    if (withKey) {
      const pending = asking.get(who);
      const tokens = await pending?.check();
      if (tokens) { forget(who); return finish(tokens); }
      const step = pending ?? await linkKey(key);
      if (!pending) remember(who, step, step.minutes);
      return { ask: { title: `Your code is ${step.pin}`, text: `${pending ? 'ecobee hasn’t seen the code yet. ' : ''}Sign in at ecobee.com, open My Apps, choose Add Application, and type this code. When you’ve added it, come back and choose Connect.`, fields: [] } };
    }

    const pin = String(input.pin ?? '').replace(/\s/g, '');
    const pending = asking.get(who);
    // A different password than before means starting over.
    const go = pin && pending?.password === password ? await pending.next(pin) : await signIn(email, password);
    if (go.tokens) { forget(who); return finish(go.tokens); }
    remember(who, { next: go.next, password }, 10);
    const wrong = pin ? (pending ? 'That code wasn’t right. ' : 'That took too long, so here’s a new one. ') : '';
    return { ask: { title: 'Type the code from ecobee', text: `${wrong}${go.code === 'sms' ? 'ecobee sent a code to your phone in a text message.' : 'Open your authenticator app and type the 6-digit code for ecobee.'}`, fields: [{ key: 'pin', label: 'Code', type: 'code', required: true }] } };
  },

  connect(ctx) {
    const account = new Account(ctx.config, (tokens) => { Object.assign(ctx.config, tokens); ctx.saveConfig(tokens); });
    let known = [];
    let changed = 0;
    let closed = false;
    const poll = poller(ctx, async () => {
      const asked = Date.now();
      const list = (await account.thermostats()).map(understand);
      if (closed || asked < changed) return; // something was changed while this was on its way
      known = list;
      ctx.setDevices(known.flatMap((t) => t.parts.map((p) => p.device)));
      for (const t of known) for (const p of t.parts) { ctx.setOnline(p.device.nativeId, t.online); ctx.setState(p.device.nativeId, p.state); }
    }, { every: EVERY });

    return {
      async command(nativeId, set) {
        const t = known.find((x) => x.id === nativeId);
        if (!t) throw new Error('Not found yet');
        const send = async (change) => {
          try { await account.change(t.id, change); } catch (e) {
            if (e.answered) { ctx.log(e.message); throw new UserError('ecobee didn’t accept that. Check whether it’s allowed in the thermostat’s own settings.'); }
            throw e;
          } finally { changed = Date.now(); poll.soon(SETTLE); }
        };
        const run = (type, params) => send({ functions: [{ type, params }] });
        const temps = () => ({ heatHoldTemp: Math.round(t.heat * 10), coolHoldTemp: Math.round(t.cool * 10) });
        if (set.mode) { await send({ thermostat: { settings: { hvacMode: set.mode } } }); t.mode = set.mode; ctx.setState(nativeId, { target: { heat: celsius(t.heat * 10), cool: celsius(t.cool * 10) }[t.mode] ?? null, heatTo: t.mode === 'auto' ? celsius(t.heat * 10) : null, coolTo: t.mode === 'auto' ? celsius(t.cool * 10) : null }); }
        const moves = ['target', 'heatTo', 'coolTo'].filter((k) => set[k] !== undefined);
        if (!moves.length && !set.key) return;
        if (t.vacation) throw new UserError('A vacation is running on this thermostat. End it in the ecobee app first.');
        if (moves.length) {
          const want = Object.fromEntries(moves.map((k) => [k, fahrenheit(set[k])]));
          // Outside of Auto there's one temperature, but ecobee always wants both.
          if (t.mode === 'heat') { want.heatTo ??= want.target ?? want.coolTo; delete want.coolTo; } else if (t.mode === 'cool') { want.coolTo ??= want.target ?? want.heatTo; delete want.heatTo; }
          if (t.mode !== 'auto' && t.mode !== 'off') delete want.target;
          const both = bothTo(t, want, t.limits, t.gap);
          await run('setHold', { ...t.hold, heatHoldTemp: Math.round(both.heat * 10), coolHoldTemp: Math.round(both.cool * 10) });
          Object.assign(t, both);
          const [heat, cool] = [celsius(t.heat * 10), celsius(t.cool * 10)];
          ctx.setState(nativeId, { ...(t.mode === 'auto' ? { target: null, heatTo: heat, coolTo: cool } : { target: { heat, cool }[t.mode] ?? null }), note: 'on hold' });
        }
        const active = (group, id) => [...t.parts[0].state.active.filter((k) => !k.startsWith(group)), ...(id ? [id] : [])];
        const light = (list) => { t.parts[0].state.active = list; ctx.setState(nativeId, { active: list }); };
        if (moves.length) light(active('comfort:'));
        if (set.key === 'resume') { await run('resumeProgram', { resumeAll: false }); ctx.setState(nativeId, { note: '' }); }
        else if (set.key?.startsWith('comfort:')) { await run('setHold', { ...t.hold, holdClimateRef: set.key.slice(8) }); light(active('comfort:', set.key)); ctx.setState(nativeId, { note: 'on hold' }); }
        // The fan only listens when the temperatures come along. They stay as they are.
        else if (set.key?.startsWith('fan:')) { await run('setHold', { ...t.hold, fan: set.key.slice(4), ...temps() }); light(active('fan:', set.key)); }
      },
      // Each token works once, so a renewal that's under way has to finish before anyone uses the old one.
      async close() { closed = true; poll.close(); await account.renewing?.catch(() => {}); },
    };
  },
};
