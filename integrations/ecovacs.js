/*
Ecovacs
Version 1.0.0

For Ecovacs Deebot robot vacuums and mops with Wi-Fi. The app goes through your Ecovacs account.

## How to connect
1. Set the robot up in the ECOVACS HOME app first, and check that you can start it there.
2. Type the email address and password of your Ecovacs account here.
3. Type the country you chose when you made the account, as two letters, such as US or DE.
4. Choose Connect. All your robots come along.

## Good to know
- This needs the internet. A change made somewhere else can take up to half a minute to show here.
- Ecovacs wants the password again every week, so a scrambled copy of it stays on this server. It isn’t shown anywhere.
- Some very old models, such as the Deebot 900 and Ozmo 930, speak another language and aren’t supported. Neither are accounts made in China.
- Cleaning one room isn’t possible from here yet. Use the Ecovacs app for that.
- Ecovacs doesn’t offer this officially, so it can stop working when they change something.
- This was tested against a simulated Ecovacs, not the real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const md5 = (t) => createHash('md5').update(t).digest('hex');
const EUROPE = 'AD AL AT AX BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SJ SK SM UA VA';
const ASIA = 'AE AF AM AZ BD BH BN BT CC CX GE HK ID IL IN IO IQ IR JO JP KG KH KP KR KW KZ LA LB LK MM MN MO MV MY NP OM PH PK PS QA SA SG SY TH TJ TM TR TW UZ VN YE';
const AMERICA = 'AG AI AW BB BL BM BQ BS BZ CA CR CU CW DM DO GD GL GP GT HN HT JM KN KY LC MF MQ MS MX NI PA PM PR SV SX TC TT US VC VG VI';
const area = (land) => (EUROPE.split(' ').includes(land) ? 'eu' : ASIA.split(' ').includes(land) ? 'as' : AMERICA.split(' ').includes(land) ? 'na' : 'ww');
// The same in every copy of the Ecovacs app.
const APP = { key: '1520391301804', secret: '6c319b2a5cd3e66e39159c2e28f2fce9' };
const AUTH = { key: '1520391491841', secret: '77ef58ce3afbe337da74aa8c5ab963a9' };
const REALM = 'ecouser.net';
const SUCTION = [[1000, 'Quiet'], [0, 'Standard'], [1, 'Max'], [2, 'Max+']];
const WRONG = { 101: 'The battery is almost empty', 102: 'It’s off the floor', 103: 'A wheel needs a look', 104: 'Clean the edge sensors', 105: 'It’s stuck', 106: 'The side brushes are worn', 108: 'A side brush is stuck', 109: 'The main brush is stuck', 110: 'The dustbin is missing', 111: 'The bumper is stuck', 112: 'Clean the sensor on top', 114: 'The dustbin is full', 116: 'A wheel is stuck', 117: 'It can’t find the dock' };

/** Signs what's asked, the way the Ecovacs app does. */
const signed = (params, more, { key, secret }) => { const all = { ...more, ...params }; return { ...params, authSign: md5(key + Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join('') + secret), authAppkey: key }; };

class Ecovacs {
  constructor(config) { Object.assign(this, { config, land: config.country === 'GB' ? 'UK' : config.country, token: null, signing: null }); }
  async page(url, params) {
    const { body } = await cloud('Ecovacs', `${url}?${new URLSearchParams(params)}`);
    if (body?.code === '0000') return body.data;
    if (['1005', '1010'].includes(body?.code)) throw new UserError('Ecovacs didn’t accept that email address and password. Check them, and that the country is the one of your account.', 'refused');
    throw new Error(`Ecovacs answered ${body?.code} ${body?.msg ?? ''}`);
  }
  async portal(path, json, params) {
    const { status, body } = await cloud('Ecovacs', `https://portal-${area(this.config.country)}.ecouser.net/api/${path}${params ? `?${new URLSearchParams(params)}` : ''}`, { json });
    if (status !== 200 || !body) throw new Error(`Ecovacs answered ${status}`);
    return body;
  }
  async signIn() {
    const { config: { email, hash, device }, land } = this;
    const lower = land.toLowerCase();
    const about = { country: lower, lang: 'EN', deviceId: device, appCode: 'global_e', appVersion: '1.6.3', channel: 'google_play', deviceType: '1' };
    const me = await this.page(`https://gl-${lower}-api.ecovacs.com/v1/private/${Object.values(about).join('/')}/user/login`, signed({ account: email, password: hash, requestId: md5(String(Date.now())), authTimespan: String(Date.now()), authTimeZone: 'GMT-8' }, about, APP));
    const { authCode } = await this.page(`https://gl-${lower}-openapi.ecovacs.com/v1/global/auth/getAuthCode`, signed({ uid: me.uid, accessToken: me.accessToken, bizType: 'ECOVACS_IOT', deviceId: device, authTimespan: String(Date.now()) }, { openId: 'global' }, AUTH));
    for (let left = 3; ; left--) {
      const a = await this.portal('users/user.do', { edition: 'ECOGLOBLE', userId: me.uid, token: authCode, realm: REALM, resource: device, org: 'ECOWW', last: '', country: land, todo: 'loginByItToken' });
      if (a.result === 'ok') { this.token = { user: a.userId, token: a.token, until: Date.now() + (Number(a.last) || 604_800_000) * 0.95 }; return; }
      if (left <= 1 || a.error !== 'set token error.') throw new Error(`Ecovacs answered ${a.errno} ${a.error}`);
    }
  }
  async ask(path, json, params, again = true) {
    if (!this.token || Date.now() > this.token.until) { this.signing ??= this.signIn().finally(() => { this.signing = null; }); await this.signing; }
    const { user, token } = this.token;
    const a = await this.portal(path, { ...json, ...(json.todo && { userid: user }), auth: { with: 'users', userid: user, realm: REALM, token, resource: this.config.device } }, params && { ...params, u: user });
    if (Number(a.errno) === 3 && again) { this.token = null; return this.ask(path, json, params, false); } // the sign-in ran out early
    return a;
  }
  async robots() {
    const lists = [await this.ask('users/user.do', { todo: 'GetDeviceList' }), await this.ask('appsvr/app.do', { todo: 'GetGlobalDeviceList' })];
    return [...new Map(lists.flatMap((l) => l.devices ?? []).map((d) => [d.did, d])).values()].filter((d) => d.company === 'eco-ng');
  }
  /** One question or command to a robot. Resolves to what it answers, or throws `code: 'offline'` when it doesn't. */
  async tell(d, name, data) {
    const a = await this.ask('iot/devmanager.do', { cmdName: name, payload: { header: { pri: '1', ts: String(Date.now()), tzm: 480, ver: '0.0.50' }, ...(data && { body: { data } }) }, payloadType: 'j', td: 'q', toId: d.did, toRes: d.resource, toType: d.class }, { mid: d.class, did: d.did, td: 'q', cv: '1.67.3', t: 'a', av: '1.3.1' });
    if (a.ret !== 'ok') throw new UserError('The robot didn’t answer. Check that it’s switched on and has Wi-Fi.', 'offline');
    return a.resp?.body ?? {};
  }
}

/** What a robot is doing, from its answers. */
export function stateOf({ clean = {}, charge = {}, battery, speed, error }) {
  const motion = clean.cleanState?.motionState;
  let cleaning = { goCharging: 'returning', idle: 'stopped' }[clean.state] ?? { working: 'cleaning', pause: 'paused', goCharging: 'returning' }[motion];
  if (charge.isCharging === 1 && cleaning !== 'cleaning') cleaning = 'docked';
  const wrong = (error ?? []).filter((c) => c !== 0 && c !== 100).at(-1);
  if ((wrong || clean.trigger === 'alert') && cleaning !== 'docked') cleaning = 'stuck';
  return { cleaning, battery: battery?.value, active: speed?.speed === undefined ? [] : [`suction:${speed.speed}`], text: wrong ? WRONG[wrong] ?? `Something’s wrong (error ${wrong})` : clean.state === 'washing' ? 'Washing the mop' : '' };
}

export default {
  type: 'ecovacs', name: 'Ecovacs Deebot', category: 'other',
  blurb: 'Ecovacs Deebot robot vacuums and mops.',
  note: 'This goes through your Ecovacs account, so it needs the internet.',
  fields: [
    { key: 'email', label: 'Email address', type: 'email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true },
    { key: 'country', label: 'Country of the account', type: 'text', required: true, placeholder: 'US', help: 'Two letters, such as US, GB or DE.' },
  ],

  async setup(input) {
    const country = String(input.country).trim().toUpperCase().replace(/^UK$/, 'GB');
    if (!/^[A-Z]{2}$/.test(country)) throw new UserError('Type the country as two letters, such as US, GB or DE.');
    if (country === 'CN') throw new UserError('Accounts made in China work in another way, which this app doesn’t know.');
    const email = String(input.email).trim();
    const config = { email, country, hash: md5(String(input.password)), device: md5(randomBytes(16)) };
    if (!(await new Ecovacs(config).robots()).length) throw new UserError('That worked, but there’s no robot here that this app can use. Add it in the ECOVACS HOME app first.');
    return { uid: `ecovacs-${email.toLowerCase()}`, name: 'Ecovacs', config };
  },

  connect(ctx) {
    const me = new Ecovacs(ctx.config);
    const newer = new Map(); // robot → whether it knows the newer way to say "clean"
    const last = new Map();
    let robots = [];
    let listedAt = 0;
    const look = async (d) => {
      const ask = async (name) => (await me.tell(d, name)).data;
      let clean;
      if (newer.get(d.did) !== false) {
        const a = await me.tell(d, 'getCleanInfo_V2').catch((e) => { if (e.code !== 'offline' || newer.has(d.did)) throw e; return {}; });
        if (a.data?.state) { clean = a.data; newer.set(d.did, true); }
      }
      if (!clean) { clean = await ask('getCleanInfo'); if (clean?.state) newer.set(d.did, false); }
      const [charge, battery, speed, error] = await Promise.all(['getChargeState', 'getBattery', 'getSpeed', 'getError'].map(ask));
      const s = stateOf({ clean, charge, battery, speed, error: error?.code });
      last.set(d.did, s);
      ctx.setState(d.did, s);
    };
    const poll = poller(ctx, async () => {
      if (Date.now() - listedAt > 3_600_000) {
        robots = await me.robots();
        listedAt = Date.now();
        ctx.setDevices(robots.map((d) => ({ nativeId: d.did, name: d.nick || d.deviceName || 'Deebot', kind: 'vacuum', model: `Ecovacs ${d.deviceName ?? ''}`.trim(), caps: ['clean'], meta: { extraKeys: [...SUCTION.map(([id, name]) => ({ id: `suction:${id}`, name, group: 'Suction' })), { id: 'find', name: 'Find it' }] } })));
      }
      await Promise.all(robots.map(async (d) => { try { await look(d); ctx.setOnline(d.did, true); } catch (e) { if (e.code !== 'offline') throw e; ctx.setOnline(d.did, false); } }));
    }, { every: 25_000 });
    return {
      async command(id, set) {
        const d = robots.find((x) => x.did === id);
        if (!d) throw new Error('Not found yet');
        if (set.clean === 'dock') await me.tell(d, 'charge', { act: 'go' });
        else if (set.clean) {
          const act = set.clean === 'pause' ? 'pause' : last.get(id)?.cleaning === 'paused' ? 'resume' : 'start';
          await (newer.get(id) === false ? me.tell(d, 'clean', { act, ...(act === 'start' && { type: 'auto' }) }) : me.tell(d, 'clean_V2', { act, content: act === 'start' ? { type: 'auto' } : act === 'pause' ? { type: '' } : {} }));
        } else if (set.key === 'find') await me.tell(d, 'playSound', { count: 1, sid: 30 });
        else await me.tell(d, 'setSpeed', { speed: Number(set.key.slice(8)) });
        poll.soon(3000);
      },
      close: poll.close,
    };
  },
};
