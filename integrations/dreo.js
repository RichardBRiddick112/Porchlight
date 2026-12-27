/*
Dreo
Version 1.0.0

For Dreo tower fans, standing fans, ceiling fans, air circulators, air purifiers and heaters. It goes through your Dreo account, so it needs the internet.

## How to connect
1. Set the device up in the Dreo app first.
2. Type the email address and password you use in the Dreo app, and choose Connect. All your Dreos come along.

## Good to know
- If you signed in to Dreo with Google or Apple, set a password in the Dreo app first.
- Your password itself isn’t kept, only the scrambled form that Dreo asks for.
- A heater shows as a fan with its heat levels as speeds. Never leave it on without anyone home.
- Dreo humidifiers, air conditioners and cookers aren’t supported yet.
- This was tested against a simulated Dreo account, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash } from 'node:crypto';
import WebSocket from 'ws';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { keepLink } from '../server/lib/link.js';
import { poller } from '../server/lib/poll.js';

// The same in every copy of the Dreo app.
const APP = { client_id: '7de37c362ee54dcf9c4561812309347a', client_secret: '32dfa0764f25451d99f94e1693498791', himei: 'faede31549d649f58864093158787ec9' };
const KNOWN = /^DR-H(AF|TF|PF|BF|CF|AP|SH)/;

class Dreo {
  constructor(saved, save = () => {}) { this.saved = saved; this.save = save; this.entering = null; }
  async send(path, { json, params } = {}) {
    const { status, body } = await cloud('Dreo', `https://app-api-${this.saved.region ?? 'us'}.dreo-tech.com${path}?${new URLSearchParams({ ...params, timestamp: Date.now() })}`, { json, headers: { ua: 'dreo/2.8.2', lang: 'en', 'User-Agent': 'okhttp/4.9.1', ...(this.saved.token && { Authorization: `Bearer ${this.saved.token}` }) } });
    return { status, body };
  }
  async enter(again = true) {
    this.saved.token = '';
    const { status, body } = await this.send('/api/oauth/login', { json: { acceptLanguage: 'en', ...APP, email: this.saved.email, password: this.saved.hash, encrypt: 'ciphertext', grant_type: 'email-password', scope: 'all' } });
    if (status >= 500) throw new Error(`Dreo answered with ${status}`);
    if (body?.code !== 0 || !body.data) throw new UserError('Dreo didn’t accept that email address and password. Try them in the Dreo app first.', 'refused');
    const region = body.data.region === 'EU' ? 'eu' : 'us';
    if (region !== (this.saved.region ?? 'us') && again) { this.saved.region = region; await this.enter(false); return; }
    Object.assign(this.saved, { region, token: body.data.access_token });
    this.save({ ...this.saved });
  }
  /** Signs in again, once, however many are waiting for it. */
  renew() { this.entering ??= this.enter().finally(() => { this.entering = null; }); return this.entering; }
  async ask(path, params, again = true) {
    if (!this.saved.token) await this.renew();
    const { status, body } = await this.send(path, { params });
    if (status === 401 && again) { await this.renew(); return this.ask(path, params, false); }
    if (status !== 200 || body?.code !== 0) throw new Error(`Dreo answered with ${status}: ${body?.msg ?? ''}`);
    return body.data;
  }
  async devices() { return ((await this.ask('/api/v2/user-device/device/list', { acceptLanguage: 'en', method: 'devices', pageNo: 1, pageSize: 100 }))?.list ?? []).filter((d) => KNOWN.test(d.model)); }
  async state(d) { return Object.fromEntries(Object.entries((await this.ask('/api/user-device/device/state', { deviceSn: d.deviceSn }))?.mixed ?? {}).map(([k, v]) => [k, v && typeof v === 'object' && 'state' in v ? v.state : v])); }
}

/** The highest speed, as Dreo describes its own controls. */
function top(d) {
  const conf = d.controlsConf ?? {};
  const lists = [...(conf.extraConfigs ?? []).filter((e) => e.key === 'control').map((e) => e.value), conf.control].filter(Array.isArray);
  for (const list of lists) for (const c of list) if (c?.type === 'Speed') { const high = c.items?.[1]?.value; if (Number.isInteger(high)) return high; }
  return /^DR-HTF|^DR-HAF|^DR-HPF|^DR-HBF/.test(d.model) ? 9 : /^DR-HSH/.test(d.model) ? 3 : /^DR-HCF/.test(d.model) ? 12 : 4;
}
/** Which of a Dreo's words mean what depends on what it is. */
function words(d, s) {
  const ceiling = /^DR-HCF/.test(d.model);
  return { ceiling, power: ceiling ? 'fanon' : 'poweron', speed: /^DR-HSH/.test(d.model) ? 'htalevel' : 'windlevel', swing: ['shakehorizon', 'hoscon', 'oscon'].find((k) => typeof s[k] === 'boolean') ?? (typeof s.oscmode === 'number' ? 'oscmode' : null), light: ceiling && 'lighton' in s };
}

export default {
  type: 'dreo', name: 'Dreo', category: 'fans',
  blurb: 'Dreo fans, air circulators, ceiling fans, air purifiers and heaters.',
  fields: [{ key: 'email', label: 'Email address', type: 'email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true }],

  async setup(input) {
    const saved = { email: String(input.email).trim(), hash: createHash('md5').update(String(input.password)).digest('hex'), region: 'us', ...(input.socket && { socket: input.socket }) };
    if (!(await new Dreo(saved).devices()).length) throw new UserError('That worked, but there’s no Dreo in this account that this app knows. Fans, air purifiers and heaters are.');
    return { uid: `dreo-${saved.email.toLowerCase()}`, name: 'Dreo', config: saved };
  },

  connect(ctx) {
    const me = new Dreo({ ...ctx.config }, (saved) => ctx.saveConfig(saved));
    let known = [];
    let listed = 0;
    const last = new Map();
    const show = (d) => {
      const s = last.get(d.deviceSn);
      const w = words(d, s);
      const open = w.ceiling ? s.poweron !== false : true; // on a ceiling fan, this switches the fan and the light together
      const level = s[w.speed];
      ctx.setOnline(d.deviceSn, s.connected !== false);
      ctx.setState(d.deviceSn, { on: open && Boolean(s[w.power]), speed: level > 0 ? Math.min(100, Math.round((level / d.top) * 100)) : undefined, ...(typeof s.temperature === 'number' ? { temperature: Math.round(((s.temperature - 32) * 5 / 9) * 10) / 10 } : {}), active: s[w.swing] ? ['swing'] : [] });
      if (w.light) { ctx.setOnline(`${d.deviceSn}-light`, s.connected !== false); ctx.setState(`${d.deviceSn}-light`, { on: open && Boolean(s.lighton), brightness: s.brightness || undefined }); }
    };
    const poll = poller(ctx, async () => {
      const fresh = Date.now() - listed > 10 * 60_000;
      if (fresh) known = (await me.devices()).map((d) => ({ ...d, top: top(d) }));
      for (const d of known) last.set(d.deviceSn, await me.state(d));
      if (fresh) {
        listed = Date.now();
        ctx.setDevices(known.flatMap((d) => {
          const w = words(d, last.get(d.deviceSn));
          return [{ nativeId: d.deviceSn, name: d.deviceName, kind: 'fan', model: `Dreo ${d.model}`, roomHint: d.deviceName, caps: ['on', 'speed'], meta: { speeds: d.top, extraKeys: w.swing ? [{ id: 'swing', name: 'Turn side to side' }] : [] } },
            ...(w.light ? [{ nativeId: `${d.deviceSn}-light`, name: `${d.deviceName} light`, kind: 'light', model: `Dreo ${d.model}`, roomHint: d.deviceName, caps: ['on', ...('brightness' in last.get(d.deviceSn) ? ['brightness'] : [])] }] : [])];
        }));
      }
      known.forEach(show);
    }, { every: 60_000 });
    // Dreo takes commands over a line that stays open, and tells about changes there.
    const line = keepLink({ ...ctx, ok() {}, fail: (e) => ctx.log('no line to Dreo:', e.message) }, async () => {
      if (!me.saved.token) await me.renew();
      const ws = new WebSocket(`${ctx.config.socket ?? `wss://wsb-${me.saved.region}.dreo-tech.com/websocket`}?accessToken=${encodeURIComponent(me.saved.token)}&timestamp=${Date.now()}`, { handshakeTimeout: 10_000 });
      const done = new Promise((r) => { ws.once('close', r); });
      await new Promise((resolve, reject) => {
        ws.once('open', resolve);
        ws.on('error', reject);
        ws.once('unexpected-response', (_, res) => { ws.terminate(); if ([401, 403].includes(res.statusCode)) me.saved.token = ''; reject(new Error(`Dreo answered with ${res.statusCode}`)); });
      });
      ws.on('message', (raw) => {
        let m;
        try { m = JSON.parse(raw); } catch { return; }
        const s = last.get(m.devicesn);
        const d = known.find((x) => x.deviceSn === m.devicesn);
        if (s && d && m.reported) { Object.assign(s, m.reported); show(d); }
      });
      const beat = setInterval(() => ws.send('2'), 15_000);
      done.then(() => clearInterval(beat));
      return { done, close: () => { clearInterval(beat); ws.terminate(); }, send: (m) => ws.send(JSON.stringify(m)) };
    });
    return {
      async command(id, set) {
        const light = id.endsWith('-light');
        const d = known.find((x) => x.deviceSn === (light ? id.slice(0, -6) : id));
        if (!d) throw new Error('Not found yet');
        const s = last.get(d.deviceSn);
        const w = words(d, s);
        const params = {};
        if (light) { if ('on' in set) params.lighton = set.on; if (set.brightness) Object.assign(params, { lighton: true, brightness: set.brightness }); } else {
          if ('on' in set) params[w.power] = set.on;
          if (set.speed) Object.assign(params, { [w.power]: true, [w.speed]: Math.max(1, Math.round((set.speed / 100) * d.top)) });
          if (set.key === 'swing' && w.swing) params[w.swing] = w.swing === 'oscmode' ? (s.oscmode ? 0 : 1) : !s[w.swing];
        }
        if (w.ceiling && (params.fanon || params.lighton) && s.poweron === false) {
          // Opening the main switch would bring back whatever was on before.
          Object.assign(params, { poweron: true, fanon: params.fanon ?? false, ...('lighton' in s ? { lighton: params.lighton ?? false } : {}) });
        }
        (await line.need()).send({ devicesn: d.deviceSn, method: 'control', params, timestamp: Date.now() });
        Object.assign(s, params);
        show(d);
        poll.soon(4000);
      },
      close() { poll.close(); line.close(); },
    };
  },
};
