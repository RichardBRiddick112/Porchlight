/*
Honeywell Home
Version 1.0.0

For Honeywell Home thermostats that use the Total Connect Comfort app or website in North America, such as the RTH and TH series with Wi-Fi, VisionPRO and Prestige. It goes through your account, so it needs the internet.

## How to connect
1. Check that you can sign in at mytotalconnectcomfort.com and see your thermostat there.
2. Type the same email address and password here, and choose Connect. All your thermostats come along.

## Good to know
- Honeywell gives other apps no key of their own, so the password is saved on this computer. It’s only sent to Honeywell, and never shown.
- Changes made on the thermostat itself show here within two minutes.
- A temperature you set here stays until the next change in the schedule. Choose “Hold” to keep it, or “Back to the schedule”.
- Too many wrong passwords in a row lock the account for a while.
- The T5, T6, T9 and T10 use the Resideo app (“First Alert” or “Honeywell Home”) and aren’t supported yet.
- This was tested against a simulated account, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const SITE = 'https://www.mytotalconnectcomfort.com/portal';
const MODES = ['heat', 'heat', 'off', 'cool', 'auto', 'auto']; // the first is emergency heat
const FANS = ['Automatic', 'On', 'Circulate', 'Follow the schedule'];
const [SCHEDULE, TEMPORARY, PERMANENT] = [0, 1, 2];

class Site {
  constructor(email, password) { this.email = email; this.password = password; this.cookies = new Map(); this.entering = null; }
  async send(path, options = {}) {
    const r = await cloud('Honeywell', path.startsWith('http') ? path : `${SITE}${path}`, { ...options, headers: { 'X-Requested-With': 'XMLHttpRequest', Accept: '*/*', Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } });
    for (const c of r.headers.getSetCookie()) { const [pair] = c.split(';'); const at = pair.indexOf('='); const [k, v] = [pair.slice(0, at), pair.slice(at + 1)]; if (v) this.cookies.set(k, v); else this.cookies.delete(k); }
    return r;
  }
  async enter() {
    this.cookies.clear();
    let r = await this.send('', { form: { timeOffset: '480', UserName: this.email, Password: this.password, RememberMe: 'false' } });
    for (let i = 0; i < 4 && r.status >= 300 && r.status < 400; i++) r = await this.send(new URL(r.headers.get('location'), `${SITE}/`).href);
    if (r.status >= 500) throw new Error(`Honeywell answered with ${r.status}`);
    if (![...this.cookies.keys()].some((k) => k.startsWith('.ASPXAUTH'))) throw new UserError('Honeywell didn’t accept that email address and password. Try them at mytotalconnectcomfort.com first.', 'refused');
  }
  async ask(path, options, again = true) {
    const r = await this.send(path, options);
    if (r.status === 200 && r.body) return r.body;
    if (r.status >= 500 || !again) throw new Error(`Honeywell answered with ${r.status}`);
    this.entering ??= this.enter().finally(() => { this.entering = null; });
    await this.entering;
    return this.ask(path, options, false);
  }
  async thermostats() { return ((await this.ask('/Location/GetLocationListData/?page=1&filter=', { method: 'POST' })) ?? []).flatMap((l) => (l.Devices ?? []).map((d) => ({ id: String(d.DeviceID), name: d.Name || 'Thermostat' }))); }
}

export default {
  type: 'honeywell', name: 'Honeywell Home', category: 'climate',
  blurb: 'Honeywell thermostats that use the Total Connect Comfort app in North America.',
  fields: [{ key: 'email', label: 'Email address', type: 'email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true, help: 'Saved on this computer, because Honeywell asks for it again and again.' }],

  async setup(input) {
    const config = { email: String(input.email).trim(), password: String(input.password) };
    const site = new Site(config.email, config.password);
    await site.enter();
    if (!(await site.thermostats()).length) throw new UserError('That worked, but there’s no thermostat in this account. Add yours at mytotalconnectcomfort.com first.');
    return { uid: `honeywell-${config.email.toLowerCase()}`, name: 'Honeywell Home', config };
  },

  connect(ctx) {
    const site = new Site(ctx.config.email, ctx.config.password);
    let known = null;
    const now = new Map();
    const inC = (u, t) => (typeof t !== 'number' || t > 120 ? undefined : u.DisplayUnits === 'C' ? t : Math.round(((t - 32) * 5 / 9) * 10) / 10);
    const outC = (u, t) => (u.DisplayUnits === 'C' ? Math.round(t * 2) / 2 : Math.round(t * 9 / 5 + 32));
    const modeOf = (u) => MODES[u.SystemSwitchPosition] ?? 'off';
    const device = (t, { uiData: u, fanData: f = {}, hasFan }) => ({ nativeId: t.id, name: /thermostat/i.test(t.name) ? t.name : `${t.name} thermostat`, kind: 'climate', model: 'Honeywell', roomHint: t.name, caps: ['target', 'mode', ...(u.SwitchAutoAllowed ? ['range'] : [])], meta: {
      min: inC(u, u.HeatLowerSetptLimit) ?? 5, max: inC(u, u.CoolUpperSetptLimit) ?? 32,
      modes: ['off', u.SwitchHeatAllowed !== false && 'heat', u.SwitchCoolAllowed !== false && 'cool', u.SwitchAutoAllowed && 'auto'].filter(Boolean),
      extraKeys: [{ id: 'hold', name: 'Hold' }, { id: 'resume', name: 'Back to the schedule' }, ...(hasFan ? FANS.map((name, i) => ({ id: `fan:${i}`, name, group: 'Fan' })).filter((_, i) => f[['fanModeAutoAllowed', 'fanModeOnAllowed', 'fanModeCirculateAllowed', 'fanModeFollowScheduleAllowed'][i]]) : [])],
    } });
    const show = (id) => {
      const { uiData: u, fanData: f } = now.get(id);
      const mode = modeOf(u);
      const [heat, cool] = [inC(u, u.HeatSetpoint), inC(u, u.CoolSetpoint)];
      const hold = Math.max(u.StatusHeat ?? 0, u.StatusCool ?? 0);
      ctx.setState(id, { mode, temperature: inC(u, u.DispTemperature), humidity: u.IndoorHumiditySensorAvailable && u.IndoorHumiditySensorNotFault !== false ? u.IndoorHumidity : undefined, target: { heat, cool }[mode] ?? null, heatTo: mode === 'auto' ? heat : null, coolTo: mode === 'auto' ? cool : null, note: hold ? 'on hold' : '', active: f?.fanMode !== undefined ? [`fan:${f.fanMode}`] : [] });
    };
    const poll = poller(ctx, async () => {
      known ??= await site.thermostats();
      const online = new Map();
      for (const t of known) {
        const a = await site.ask(`/Device/CheckDataSession/${t.id}?_=${Date.now()}`);
        online.set(t.id, a.success !== false && a.deviceLive !== false);
        if (a.latestData?.uiData) now.set(t.id, a.latestData);
      }
      const list = known.filter((t) => now.has(t.id));
      ctx.setDevices(list.map((t) => device(t, now.get(t.id))));
      for (const t of list) { ctx.setOnline(t.id, online.get(t.id)); show(t.id); }
    }, { every: 2 * 60_000 });
    return {
      async command(id, set) {
        const data = now.get(id);
        if (!data) throw new Error('Not found yet');
        const { uiData: u, fanData: f } = data;
        const want = {};
        if (set.mode) want.SystemSwitch = { heat: 1, off: 2, cool: 3, auto: 4 }[set.mode];
        const mode = set.mode ?? modeOf(u);
        const [heat, cool] = [set.heatTo ?? (mode === 'heat' ? set.target : undefined), set.coolTo ?? (mode === 'cool' ? set.target : undefined)];
        if (set.target !== undefined && heat === undefined && cool === undefined) throw new UserError('Choose Heat or Cool first, then set the temperature.');
        if (heat !== undefined || cool !== undefined) {
          let [h, c] = [heat !== undefined ? outC(u, heat) : u.HeatSetpoint, cool !== undefined ? outC(u, cool) : u.CoolSetpoint];
          const gap = mode === 'auto' ? u.Deadband ?? 0 : 0; // heating and cooling may not come too close to each other
          if (c - h < gap) { if (heat !== undefined) c = h + gap; else h = c - gap; }
          Object.assign(want, { HeatSetpoint: h, CoolSetpoint: c, StatusHeat: TEMPORARY, StatusCool: TEMPORARY });
        }
        if (set.key === 'hold') Object.assign(want, { StatusHeat: PERMANENT, StatusCool: PERMANENT });
        if (set.key === 'resume') Object.assign(want, { StatusHeat: SCHEDULE, StatusCool: SCHEDULE });
        if (set.key?.startsWith('fan:')) want.FanMode = Number(set.key.slice(4));
        const a = await site.ask('/Device/SubmitControlScreenChanges', { json: { DeviceID: Number(id), SystemSwitch: null, HeatSetpoint: null, CoolSetpoint: null, HeatNextPeriod: null, CoolNextPeriod: null, StatusHeat: null, StatusCool: null, FanMode: null, ...want } });
        if (a.success !== 1) throw new UserError('Honeywell didn’t accept that. Check whether it’s allowed in the thermostat’s own settings.');
        const { SystemSwitch, FanMode, ...rest } = want;
        Object.assign(u, rest, SystemSwitch !== undefined ? { SystemSwitchPosition: SystemSwitch } : {});
        if (FanMode !== undefined && f) f.fanMode = FanMode;
        show(id);
        poll.soon(20_000);
      },
      close: poll.close,
    };
  },
};
