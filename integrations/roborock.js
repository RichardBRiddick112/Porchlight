/*
Roborock
Version 1.0.0

For Roborock robot vacuums, such as the S5, S6, S7, S8, Q5, Q7 Max, Q Revo, Qrevo and Saros, with their docks. The app goes through your Roborock account.

## How to connect
1. Set the robot up in the Roborock app first, not in the Mi Home app. Check that you can start it there.
2. Type the email address of your Roborock account here and choose Connect.
3. Roborock sends you an email with a code. Type that code here. All your robots come along.

## Good to know
- The rooms you named in the Roborock app each get a button to clean only that room.
- This needs the internet, like the Roborock app itself. There’s no password to keep: the code is used once.
- The Q7 L5, Q7 M5, Q10 and the wet and dry cleaners (Dyad and Zeo) speak another language and aren’t supported yet.
- A robot in the Mi Home app has to be removed there and added to the Roborock app.
- A robot with Valetudo on it uses the Valetudo integration instead, without the internet.
- Roborock doesn’t offer this officially, so it can stop working when they change something.
- This was tested against a simulated Roborock, not the real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { randomBytes, randomInt } from 'node:crypto';
import mqtt from 'mqtt';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { keepLink } from '../server/lib/link.js';
import { pairings } from '../server/lib/pairings.js';
import { mailbox, md5, pack, prove, unpack } from '../server/lib/roborock.js';

const PLACES = ['https://usiot.roborock.com', 'https://euiot.roborock.com', 'https://cniot.roborock.com', 'https://ruiot.roborock.com'];
const FRESH = 6 * 3_600_000; // Roborock only lets an app ask for the list of robots a few dozen times a day
const CLEANING = { 1: 'cleaning', 2: 'stopped', 3: 'stopped', 4: 'cleaning', 5: 'cleaning', 6: 'returning', 7: 'cleaning', 8: 'docked', 9: 'stuck', 10: 'paused', 11: 'cleaning', 12: 'stuck', 13: 'stopped', 14: 'docked', 15: 'returning', 16: 'cleaning', 17: 'cleaning', 18: 'cleaning', 22: 'docked', 23: 'docked', 25: 'docked', 26: 'returning', 29: 'cleaning', 100: 'docked' };
const DOING = { 14: 'Updating its software', 22: 'Emptying the bin', 23: 'Washing the mop', 25: 'Washing the mop', 26: 'On its way to wash the mop', 29: 'Making a map' };
const WRONG = {
  1: 'Its eye on top is blocked', 2: 'The bumper is stuck', 3: 'The wheels are off the floor', 4: 'Clean the edge sensors', 5: 'The main brush is stuck', 6: 'The side brush is stuck', 7: 'A wheel is stuck', 8: 'It’s stuck. Move it to an open spot', 9: 'The dustbin is missing', 10: 'Clean or dry the filter', 11: 'It’s near something magnetic', 12: 'The battery is almost empty',
  13: 'It can’t charge. Clean the contacts', 14: 'The battery needs a look', 15: 'Clean the wall sensor', 16: 'It’s tilted. Put it on a flat floor', 17: 'The side brush needs a look', 18: 'The fan needs a look', 19: 'The dock has no power', 21: 'The bumper on top is pressed', 22: 'Clean the dock’s signal window', 23: 'It can’t find the dock', 24: 'It’s in a no-go zone', 27: 'The mop is stuck', 28: 'It’s on carpet', 29: 'The filter is blocked', 34: 'Clean the dock that empties the bin', 38: 'Check the clean water tank', 39: 'Check the dirty water tank', 41: 'The clean water tank is empty', 44: 'Clean the dock’s water filter',
};
const NEWER = [[101, 'Quiet'], [102, 'Balanced'], [103, 'Turbo'], [104, 'Max']];
const OLDER = [[38, 'Quiet'], [60, 'Balanced'], [75, 'Turbo'], [100, 'Max']];
const asking = pairings(10);
/** Only ever goes to Roborock itself, whatever an answer says. */
const theirs = (url) => { const u = new URL(url); if (!/(^|\.)roborock\.com$/.test(u.hostname)) throw new Error('Not an address of Roborock'); return u; };

/** Signing in with a code by email, where this account lives. */
class Account {
  constructor(email) { this.email = email; this.id = md5(email, randomBytes(16)).toString('base64'); this.place = null; }
  async ask(path, { params, form, headers = {} } = {}, base = this.place.url) {
    const { body } = await cloud('Roborock', `${base}${path}${params ? `?${new URLSearchParams(params)}` : ''}`, { method: form || params?.s || path.includes('ByEmail') ? 'POST' : 'GET', form, headers: { header_clientid: this.id, header_clientlang: 'en', ...headers } });
    return body ?? {};
  }
  /** Asks each of Roborock's regions for the account, and then for a code. */
  async sendCode() {
    for (const base of PLACES) {
      const a = await this.ask('/api/v1/getUrlByEmail', { params: { email: this.email, needtwostepauth: 'false' } }, base);
      if (a.code === 2003) throw new UserError('That email address doesn’t look right. Please check it.');
      if (a.code !== 200 || !a.data?.countrycode) continue;
      this.place = { url: theirs(a.data.url).origin, country: a.data.country, code: a.data.countrycode };
      const sent = await this.ask('/api/v4/email/code/send', { form: { email: this.email, type: 'login', platform: '' } });
      if (sent.code === 200) return;
      if (sent.code === 9002) throw new UserError('Roborock sent too many codes already. Wait an hour, then try again.');
      if (sent.code !== 3030 && sent.code !== 2008) throw new Error(`Roborock answered ${sent.code} ${sent.msg ?? ''}`);
    }
    throw new UserError('Roborock doesn’t know that email address. Use the one from the Roborock app. An account of the Mi Home app doesn’t work.');
  }
  async signIn(code) {
    const s = randomBytes(8).toString('hex');
    const { data: signed } = await this.ask('/api/v3/key/sign', { params: { s } });
    const agreed = (await this.ask('/api/v3/app/agreement/latest', { params: { country: this.place.country } })).data ?? {};
    const a = await this.ask('/api/v4/auth/email/login/code', {
      headers: { 'x-mercy-ks': s, 'x-mercy-k': signed?.k ?? '', header_appversion: '4.54.02', header_phonesystem: 'iOS', header_phonemodel: 'iPhone16,1' },
      form: { country: this.place.country, countryCode: String(this.place.code), email: this.email, code, majorVersion: String(agreed.majorVersion ?? 14), minorVersion: String(agreed.minorVersion ?? 0) },
    });
    if (a.code === 2018) throw new UserError('That code isn’t right. Check the newest email from Roborock and try again.');
    if (a.code === 3009 || a.code === 3006) throw new UserError('Roborock has new terms to agree to. Open the Roborock app, accept them, then try again.');
    if (a.code !== 200 || !a.data?.rriot) throw new Error(`Roborock answered ${a.code} ${a.msg ?? ''}`);
    const { u, s: secret, h, k, r } = a.data.rriot;
    const home = await this.ask('/api/v1/getHomeDetail', { headers: { Authorization: a.data.token } });
    if (!home.data?.rrHomeId) throw new UserError('There’s no home in this Roborock account yet. Add your robot in the Roborock app first.');
    return { u, s: secret, h, k, api: r.a, mqtt: r.m, home: home.data.rrHomeId };
  }
}

async function readHome(c) {
  const path = `/v3/user/homes/${c.home}`;
  const { status, body } = await cloud('Roborock', theirs(c.api).origin + path, { headers: { Authorization: prove(c, path) } });
  if (status === 401 || status === 403) throw new UserError('Roborock no longer accepts the sign-in. Open Configuration and choose Pair again.', 'refused');
  if (!body?.success || !body.result) throw new Error(`Roborock answered ${status}`);
  const { devices = [], receivedDevices = [], products = [], rooms = [] } = body.result;
  const robots = [...devices, ...receivedDevices].map((d) => ({ ...d, product: products.find((p) => p.id === d.productId) })).filter((d) => d.localKey && /vacuum/.test(d.product?.category ?? '') && (d.pv ?? '1.0') === '1.0');
  return { robots, rooms: new Map(rooms.map((r) => [String(r.id), r.name])) };
}
const ask = (email, again) => ({ ask: { title: 'Type the code from the email', text: `${again ? 'That took too long, so here’s a new one. ' : ''}Roborock sent a code to ${email}. It can take a minute, and may be with the spam.`, fields: [{ key: 'pin', label: 'Code from Roborock', type: 'code', required: true }] } });

export default {
  type: 'roborock', name: 'Roborock', category: 'other',
  blurb: 'Roborock robot vacuums and mops, with their docks and rooms.',
  note: 'This goes through your Roborock account, so it needs the internet.',
  fields: [{ key: 'email', label: 'Email address', type: 'email', required: true }],
  pairing: { title: 'Have your email at hand', text: 'Choose Connect, and Roborock sends you a code.' },

  async setup(input) {
    const email = String(input.email).trim();
    const pin = String(input.pin ?? '').replace(/\D/g, '');
    if (!pin || !asking.get(email)) {
      const account = new Account(email);
      await account.sendCode();
      asking.keep(email, account);
      return ask(email, Boolean(pin));
    }
    const config = { email, ...await asking.get(email).signIn(pin) };
    asking.forget(email);
    if (!(await readHome(config)).robots.length) throw new UserError('That worked, but there’s no robot here that this app can use. Check that it’s in the Roborock app, and see the instructions for which ones work.');
    return { uid: `roborock-${email.toLowerCase()}`, name: 'Roborock', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let home = null;
    let readAt = 0;
    const known = new Map(); // robot → { status, rooms }
    const about = (d) => known.get(d.duid) ?? known.set(d.duid, { status: {}, rooms: [] }).get(d.duid);
    const suction = (d) => ((about(d).status.fan_power ?? 101) > 100 ? NEWER : OLDER);
    const tellDevices = () => ctx.setDevices(home.robots.map((d) => ({
      nativeId: d.duid, name: d.name, kind: 'vacuum', model: d.product.name || 'Roborock', caps: ['clean'],
      meta: { extraKeys: [...about(d).rooms.map((r) => ({ id: `room:${r.id}`, name: r.name, group: 'Clean one room' })), ...suction(d).map(([id, name]) => ({ id: `suction:${id}`, name, group: 'Suction' })), { id: 'find', name: 'Find it' }] },
    })));
    const show = (d) => {
      const s = about(d).status;
      const wrong = s.error_code || 0;
      ctx.setState(d.duid, { cleaning: wrong && s.state !== 8 && s.state !== 100 ? 'stuck' : CLEANING[s.state], battery: s.battery, active: s.fan_power ? [`suction:${s.fan_power}`] : [], text: wrong ? WRONG[wrong] ?? `Something’s wrong (error ${wrong})` : DOING[s.state] ?? '' });
    };
    const link = keepLink(ctx, async () => {
      if (!home || Date.now() - readAt > FRESH) { home = await readHome(config); readAt = Date.now(); }
      tellDevices();
      const me = mailbox(config);
      const place = new URL(config.mqtt);
      if (place.protocol === 'ssl:') theirs(`https://${place.hostname}`);
      const client = mqtt.connect(`${place.protocol === 'ssl:' ? 'mqtts' : 'mqtt'}://${place.host}`, { ...me, protocolVersion: place.protocol === 'ssl:' ? 5 : 4, reconnectPeriod: 0, keepalive: 60, connectTimeout: 15_000 });
      await new Promise((resolve, reject) => { client.once('connect', resolve); client.once('error', reject); client.once('close', () => reject(new Error('Roborock hung up'))); });
      client.on('error', () => {});
      const waiting = new Map();
      const l = {
        close: () => client.end(true),
        done: new Promise((r) => { client.once('close', () => { for (const w of waiting.values()) w(new Error('Connection lost')); r(undefined); }); }),
        ask(d, method, params = []) {
          return new Promise((resolve, reject) => {
            const id = randomInt(10_000, 32_767);
            const timer = setTimeout(() => waiting.get(id)?.(new UserError(`${d.name} didn’t answer. Check that it’s switched on and has Wi-Fi.`, 'offline')), 12_000);
            waiting.set(id, (a) => { clearTimeout(timer); waiting.delete(id); if (a instanceof Error) reject(a); else if (a.error) reject(new Error(`Roborock said ${JSON.stringify(a.error)}`)); else resolve(a.result); });
            const t = Math.floor(Date.now() / 1000);
            client.publish(`rr/m/i/${config.u}/${me.username}/${d.duid}`, pack(d.localKey, 101, JSON.stringify({ dps: { 101: JSON.stringify({ id, method, params }) }, t }), t));
          });
        },
      };
      client.on('message', (topic, raw) => {
        const d = home.robots.find((x) => topic.endsWith(`/${x.duid}`));
        if (!d) return;
        for (const m of unpack(d.localKey, raw)) {
          let dps;
          try { ({ dps = {} } = JSON.parse(String(m.payload))); } catch { continue; }
          if (dps[102]) { try { const a = JSON.parse(dps[102]); waiting.get(a.id)?.(a); } catch { /* damaged */ } }
          // It also says by itself what changed.
          const news = Object.fromEntries([[120, 'error_code'], [121, 'state'], [122, 'battery'], [123, 'fan_power']].filter(([n]) => typeof dps[n] === 'number').map(([n, k]) => [k, dps[n]]));
          if (Object.keys(news).length) { Object.assign(about(d).status, news); show(d); }
        }
      });
      try { for (const d of home.robots) await client.subscribeAsync(`rr/m/o/${config.u}/${me.username}/${d.duid}`); } catch (e) { l.close(); throw e; }
      const look = async (d) => {
        try { const [s] = await l.ask(d, 'get_status'); Object.assign(about(d).status, s); ctx.setOnline(d.duid, true); show(d); } catch (e) { if (e.code === 'offline') ctx.setOnline(d.duid, false); else ctx.log(e.message); }
      };
      l.look = look;
      const rooms = async (d) => {
        const said = await l.ask(d, 'get_room_mapping');
        const pairs = Array.isArray(said) && said.length === 2 && !Array.isArray(said[0]) ? [said] : said;
        about(d).rooms = (Array.isArray(pairs) ? pairs : []).filter(Array.isArray).map(([id, name]) => ({ id, name: home.rooms.get(String(name)) })).filter((r) => r.name);
      };
      l.first = Promise.all(home.robots.map(async (d) => { await look(d); await rooms(d).catch((e) => ctx.log(e.message)); })).then(() => { if (client.connected) { tellDevices(); home.robots.forEach(show); } });
      const beat = setInterval(() => { for (const d of home.robots) look(d); if (Date.now() - readAt > FRESH) l.close(); }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    let soon;
    return {
      async command(id, set) {
        const l = await link.need();
        const d = home.robots.find((x) => x.duid === id);
        if (!d) throw new Error('Not found yet');
        const s = about(d).status;
        if (set.clean === 'start') await l.ask(d, s.state === 10 ? { 2: 'resume_zoned_clean', 3: 'resume_segment_clean' }[s.in_cleaning] ?? 'app_start' : 'app_start');
        else if (set.clean === 'pause') await l.ask(d, 'app_pause');
        else if (set.clean === 'dock') { if (CLEANING[s.state] === 'cleaning') await l.ask(d, 'app_pause'); await l.ask(d, 'app_charge'); } else if (set.key === 'find') await l.ask(d, 'find_me');
        else if (set.key.startsWith('suction:')) await l.ask(d, 'set_custom_mode', [Number(set.key.slice(8))]);
        else await l.ask(d, 'app_segment_clean', [{ segments: [Number(set.key.slice(5))], repeat: 1 }]);
        clearTimeout(soon);
        soon = setTimeout(() => l.look(d), 2000);
      },
      close() { clearTimeout(soon); link.close(); },
    };
  },
};
