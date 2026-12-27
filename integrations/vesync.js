/*
VeSync (Levoit)
Version 1.0.0

For Levoit air purifiers and fans, and other fans and purifiers in the VeSync app. It goes through your VeSync account, so it needs the internet.

## How to connect
1. Set the device up in the VeSync app first.
2. Type the email address and password you use in the VeSync app, and where you live.
3. Choose Connect. All your fans and purifiers come along.

## Good to know
- If you signed in to VeSync with Google or Apple, set a password in the VeSync app first.
- Your password itself isn’t kept, only the scrambled form that VeSync asks for.
- VeSync lets one app in at a time in some cases. If the VeSync app keeps signing you out, make a second VeSync account, share your devices with it, and use that one here.
- Levoit humidifiers, and VeSync’s plugs, lamps and air fryers, aren’t supported yet.
- This was tested against a simulated VeSync account, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const PHONE = { acceptLanguage: 'en', timeZone: 'America/New_York', debugMode: false };
const APP = '5.6.60';
const word = { manual: 'Manual', auto: 'Auto', sleep: 'Sleep', pet: 'Pet', turbo: 'Turbo', normal: 'Normal', advancedSleep: 'Sleep', eco: 'Eco' };

/** What a model can do, from its number. */
function about(type) {
  if (/^LTF-/.test(type)) return { read: 'getTowerFanStatus', mode: 'setTowerFanMode', speeds: 12, modes: ['auto', 'advancedSleep', 'turbo'], swing: true, plain: 'normal' };
  if (/^LPF-/.test(type)) return { read: 'getFanStatus', mode: 'setFanMode', speeds: 12, modes: ['eco', 'advancedSleep', 'turbo'], plain: 'normal' };
  if (/^(Core\d|LAP-C[2346]0\d)/.test(type)) return { read: 'getPurifierStatus', mode: 'setPurifierMode', older: true, speeds: /[46]0\dS/.test(type) ? 4 : 3, modes: /20\dS/.test(type) ? ['sleep'] : ['auto', 'sleep'], plain: 'manual', air: !/20\dS/.test(type) };
  if (/^LAP-(V|EL|B|P)/.test(type)) return { read: 'getPurifierStatus', mode: 'setPurifierMode', speeds: /^LAP-V/.test(type) ? 4 : 3, modes: ['auto', 'sleep', ...(/^LAP-(V|P)/.test(type) ? ['pet'] : /^LAP-EL/.test(type) ? ['turbo'] : [])], plain: 'manual', air: true };
  return null;
}

class VeSync {
  constructor(saved, save = () => {}) { this.saved = saved; this.save = save; this.entering = null; }
  async post(path, json) {
    const { status, body } = await cloud('VeSync', `https://smartapi.vesync.${this.saved.region === 'EU' ? 'eu' : 'com'}${path}`, { json: { ...PHONE, traceId: String(Date.now()), ...json } });
    if (status !== 200 || !body) throw new Error(`VeSync answered with ${status}`);
    return body;
  }
  async enter() {
    const { email, hash, terminal } = this.saved;
    const country = this.saved.country ?? (this.saved.region === 'EU' ? 'GB' : 'US');
    const me = { accountID: '', token: '', clientInfo: 'Porchlight', clientType: 'vesyncApp', clientVersion: `VeSync ${APP}`, osInfo: 'Android', terminalId: terminal, userCountryCode: country };
    const first = await this.post('/globalPlatform/api/accountAuth/v1/authByPWDOrOTM', { ...me, method: 'authByPWDOrOTM', email, password: hash, authProtocolType: 'generic', appID: 'eldodkfj', sourceAppID: 'eldodkfj' });
    if (first.code !== 0 || !first.result?.authorizeCode) throw new UserError('VeSync didn’t accept that email address and password. Try them in the VeSync app first.', 'refused');
    const second = (more = {}) => this.post('/user/api/accountManage/v1/loginByAuthorizeCode4Vesync', { ...me, method: 'loginByAuthorizeCode4Vesync', authorizeCode: first.result.authorizeCode, emailSubscriptions: false, ...more });
    let a = await second();
    if (a.code === -11260022 && a.result?.bizToken) {
      this.saved.region = a.result.currentRegion;
      this.saved.country = a.result.countryCode;
      a = await second({ userCountryCode: a.result.countryCode, bizToken: a.result.bizToken, regionChange: 'lastRegion' });
    }
    if (a.code !== 0 || !a.result?.token) throw new UserError('VeSync let you in, but not into your devices. Check that you chose the right place to live, then try again.', 'refused');
    Object.assign(this.saved, { token: a.result.token, account: a.result.accountID, country: a.result.countryCode ?? country });
    this.save({ ...this.saved });
  }
  async ask(path, more, again = true) {
    const { saved } = this;
    if (saved.token) {
      const a = await this.post(path, { accountID: saved.account, token: saved.token, appVersion: APP, phoneBrand: 'Porchlight', phoneOS: 'Android', userCountryCode: saved.country, ...more });
      if (a.code === 0) return a.result;
      if (!again || !/token|login/i.test(a.msg ?? '')) throw Object.assign(new Error(`VeSync answered ${a.code}: ${a.msg}`), { answer: a.code });
    }
    this.entering ??= this.enter().finally(() => { this.entering = null; });
    await this.entering;
    return this.ask(path, more, false);
  }
  async devices() { return ((await this.ask('/cloud/v1/deviceManaged/devices', { method: 'devices', pageNo: 1, pageSize: 100 }))?.list ?? []).map((d) => ({ d, can: about(d.deviceType) })).filter((x) => x.can); }
  async run({ d }, method, data = {}) {
    const a = await this.ask('/cloud/v2/deviceManaged/bypassV2', { method: 'bypassV2', cid: d.cid, deviceId: d.cid, configModule: d.configModule, configModel: d.configModule, payload: { method, source: 'APP', data } });
    if (a?.code) throw Object.assign(new Error(`The device answered ${a.code}`), { answer: a.code });
    return a?.result ?? {};
  }
}

export default {
  type: 'vesync', name: 'VeSync', category: 'fans',
  blurb: 'Levoit air purifiers and fans in the VeSync app.',
  fields: [
    { key: 'email', label: 'Email address', type: 'email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true },
    { key: 'region', label: 'Where you live', type: 'choice', value: 'US', options: [{ value: 'US', name: 'America, Asia or Australia' }, { value: 'EU', name: 'Europe' }] },
  ],

  async setup(input) {
    const saved = { email: String(input.email).trim(), hash: createHash('md5').update(String(input.password)).digest('hex'), region: input.region === 'EU' ? 'EU' : 'US', terminal: `2${randomBytes(16).toString('hex')}` };
    const me = new VeSync(saved);
    if (!(await me.devices()).length) throw new UserError('That worked, but there’s no fan or air purifier in this VeSync account that this app knows.');
    return { uid: `vesync-${saved.account}`, name: 'VeSync', config: saved };
  },

  connect(ctx) {
    const me = new VeSync({ ...ctx.config }, (saved) => ctx.saveConfig(saved));
    let known = [];
    let listed = 0;
    const last = new Map();
    const show = (x, s) => {
      last.set(x.d.cid, s);
      const level = (x.can.older ? s.level : s.manualSpeedLevel > 0 && s.manualSpeedLevel < 255 ? s.manualSpeedLevel : s.fanSpeedLevel) || 0;
      const mode = x.can.older ? s.mode : s.workMode;
      const swing = s.oscillationSwitch ?? s.oscillationState;
      ctx.setState(x.d.cid, { on: x.can.older ? Boolean(s.enabled) : s.powerSwitch === 1, speed: level > 0 && level <= x.can.speeds ? Math.round((level / x.can.speeds) * 100) : undefined, active: [mode, swing === 1 && 'swing'].filter(Boolean) });
      const pm = s.air_quality_value ?? s.PM25;
      if (x.can.air) ctx.setState(`${x.d.cid}-air`, { value: typeof pm === 'number' && pm >= 0 ? pm : undefined });
    };
    const poll = poller(ctx, async () => {
      if (Date.now() - listed > 10 * 60_000) {
        known = await me.devices();
        listed = Date.now();
        ctx.setDevices(known.flatMap(({ d, can }) => [
          { nativeId: d.cid, name: d.deviceName, kind: 'fan', model: `Levoit ${d.deviceType}`, roomHint: d.deviceName, caps: ['on', 'speed'], meta: { speeds: can.speeds, extraKeys: [...can.modes.map((id) => ({ id, name: word[id] })), ...(can.swing ? [{ id: 'swing', name: 'Turn side to side' }] : [])] } },
          ...(can.air ? [{ nativeId: `${d.cid}-air`, name: `${d.deviceName} air quality`, kind: 'sensor', caps: [], meta: { unit: 'µg/m³ PM2.5' } }] : []),
        ]));
      }
      for (const x of known) {
        try { show(x, await me.run(x, x.can.read)); ctx.setOnline(x.d.cid, true); } catch (e) { if (e.answer === undefined) throw e; ctx.setOnline(x.d.cid, false); }
      }
    }, { every: 45_000 });
    return {
      async command(id, set) {
        const x = known.find((k) => k.d.cid === id);
        if (!x) throw new Error('Not found yet');
        const { can } = x;
        const s = { ...last.get(id) };
        const power = async (on) => { await me.run(x, 'setSwitch', can.older ? { enabled: on, id: 0 } : { powerSwitch: on ? 1 : 0, switchIdx: 0 }); Object.assign(s, can.older ? { enabled: on } : { powerSwitch: on ? 1 : 0 }); };
        const on = can.older ? Boolean(s.enabled) : s.powerSwitch === 1;
        if (set.on === false) await power(false);
        else if ((set.on || set.speed || can.modes.includes(set.key)) && !on) await power(true);
        if (set.speed) {
          const level = Math.max(1, Math.round((set.speed / 100) * can.speeds));
          await me.run(x, 'setLevel', can.older ? { id: 0, level, type: 'wind', mode: 'manual' } : { levelIdx: 0, manualSpeedLevel: level, levelType: 'wind' });
          Object.assign(s, can.older ? { level, mode: 'manual' } : { manualSpeedLevel: level, workMode: can.plain });
        }
        if (can.modes.includes(set.key)) {
          const now = can.older ? s.mode : s.workMode;
          const next = now === set.key ? can.plain : set.key; // the same button again goes back to a fixed speed
          await me.run(x, can.mode, can.older ? { mode: next } : { workMode: next });
          Object.assign(s, can.older ? { mode: next } : { workMode: next });
        }
        if (set.key === 'swing') { const v = s.oscillationSwitch === 1 ? 0 : 1; await me.run(x, 'setOscillationSwitch', { oscillationSwitch: v }); s.oscillationSwitch = v; }
        show(x, s);
        poll.soon(4000);
      },
      close: poll.close,
    };
  },
};
