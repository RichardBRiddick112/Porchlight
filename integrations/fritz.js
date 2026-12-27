/*
FRITZ!Box smart home
Version 1.0.0

For smart home devices on a FRITZ!Box or FRITZ!Smart Gateway: FRITZ!DECT plugs, radiator thermostats, lamps and buttons’ sensors, and blinds and sensors from others that use DECT ULE. The app talks to the FRITZ!Box directly.

## How to connect
1. Add your devices to the FRITZ!Box first, on its own page under Smart Home.
2. On that page, open System, FRITZ!Box Users, and add a user for this app. Give it a password, and tick only Smart Home.
3. Type that user name and password here. The address is usually fritz.box or 192.168.178.1.
4. Choose Connect. All devices come along.

## Good to know
- With a radiator thermostat, Heat goes back to the comfort temperature you set in the FRITZ!Box.
- Radiator thermostats only listen every few minutes, so they can take up to 15 minutes to follow.
- A change made somewhere else shows here within about 15 seconds.
- This was tested against a simulated FRITZ!Box, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, pbkdf2 } from 'node:crypto';
import { promisify } from 'node:util';
import { UserError } from '../server/core/errors.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const stretch = promisify(pbkdf2);
const NOBODY = '0000000000000000';
const HAS = { lamp: 2, alarm: 4, thermostat: 6, temperature: 8, plug: 9, switchable: 15, level: 16, color: 17, blind: 18, humidity: 20 };
const REFUSED = 'The FRITZ!Box didn’t accept that user name and password. Check them on the FRITZ!Box under System, FRITZ!Box Users, and that the user may use Smart Home.';

/** Answers the FRITZ!Box's question in a way that proves we know the password. Older ones ask in an older way. */
export async function reply(challenge, password) {
  const [kind, once, salt, again, fresh] = challenge.split('$');
  if (kind !== '2') return `${challenge}-${createHash('md5').update(Buffer.from(`${challenge}-${password}`, 'utf16le')).digest('hex')}`;
  const first = await stretch(password, Buffer.from(salt, 'hex'), Number(once), 32, 'sha256');
  return `${fresh}$${(await stretch(first, Buffer.from(fresh, 'hex'), Number(again), 32, 'sha256')).toString('hex')}`;
}

class Box {
  constructor(config) { this.config = config; this.sid = null; this.signing = null; }
  get base() { return `http://${this.config.host}${this.config.port ? `:${this.config.port}` : ''}`; }
  async signIn() {
    const url = `${this.base}/login_sid.lua?version=2`;
    const first = await request(url);
    const wait = Number(xmlValue(first, 'BlockTime')) || 0;
    if (wait > 0) throw new UserError(`The FRITZ!Box wants a pause of ${wait} seconds after a wrong password. Wait a moment, then try again.`);
    const answer = await request(`${url}&${new URLSearchParams({ username: this.config.user, response: await reply(xmlValue(first, 'Challenge') ?? '', this.config.password) })}`);
    const sid = xmlValue(answer, 'SID');
    if (!sid || sid === NOBODY) throw new UserError(REFUSED, 'refused');
    this.sid = sid;
  }
  async ask(what, params = {}, again = true) {
    if (!this.sid) { this.signing ??= this.signIn().finally(() => { this.signing = null; }); await this.signing; }
    const mine = this.sid;
    let answer;
    try { answer = (await request(`${this.base}/webservices/homeautoswitch.lua?${new URLSearchParams({ switchcmd: what, sid: mine, ...params })}`, { timeout: 10_000 })).trim(); } catch (e) {
      if (e.status !== 403) throw e;
      if (this.sid === mine) this.sid = null;
      if (again) return this.ask(what, params, false); // signed out after a while without questions
      throw new UserError('This FRITZ!Box user may not use Smart Home. On the FRITZ!Box, open System, FRITZ!Box Users, and tick Smart Home for it.', 'refused');
    }
    if (answer === 'inval') throw new Error('The FRITZ!Box doesn’t know that device or command');
    return answer;
  }
  bye() { if (this.sid) request(`${this.base}/login_sid.lua?${new URLSearchParams({ logout: '1', sid: this.sid })}`).catch(() => {}); }
}

const number = (xml, tag) => { const v = xmlValue(xml, tag); return v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? undefined : Number(v); };
const part = (xml, tag) => new RegExp(`<${tag}[ >][\\s\\S]*?</${tag}>`).exec(xml)?.[0] ?? '';
/** The FRITZ!Box counts in halves of a degree. 253 is off, and 254 fully on. */
const degrees = (n) => (n >= 16 && n <= 56 ? n / 2 : null);

/** Reads the list of devices. */
export function understand(xml) {
  return [...xml.matchAll(/<device ([^>]*)>([\s\S]*?)<\/device>/g)].flatMap(([, head, body]) => {
    const of = (k) => new RegExp(`\\b${k}="([^"]*)"`).exec(head)?.[1] ?? '';
    const bits = Number(of('functionbitmask'));
    const has = (k) => Boolean(bits >>> HAS[k] & 1);
    const kind = has('thermostat') ? 'climate' : has('blind') ? 'cover' : has('lamp') || (has('level') && has('switchable')) ? 'light' : has('plug') || has('switchable') ? 'switch' : has('alarm') || has('temperature') || has('humidity') ? 'sensor' : null;
    if (!kind) return [];
    const color = part(body, 'colorcontrol');
    const full = /fullcolorsupport="1"/.test(color);
    const temperature = number(part(body, 'temperature'), 'celsius');
    const inside = { ...(temperature === undefined ? {} : { temperature: temperature / 10 }), ...(has('humidity') ? { humidity: number(part(body, 'humidity'), 'rel_humidity') } : {}) };
    const level = number(body, 'levelpercentage');
    const caps = { climate: ['target', 'mode'], cover: ['position', 'coverMove'], light: ['on', ...(has('level') ? ['brightness'] : []), ...(has('color') ? ['ct'] : []), ...(full ? ['color'] : [])], switch: ['on'], sensor: [] }[kind];
    const heater = part(body, 'hkr');
    const want = number(heater, 'tsoll');
    const alert = part(body, 'alert');
    const model = `${of('manufacturer')} ${of('productname')}`.trim();
    const battery = number(body, 'battery');
    return [{
      id: of('identifier'), online: number(body, 'present') === 1, comfort: number(heater, 'komfort'),
      device: { name: xmlValue(body, 'name') || of('productname'), kind, model, caps, meta: { climate: { min: 8, max: 28, modes: ['off', 'heat'] }, light: { ctRange: [2700, 6500] } }[kind] ?? {} },
      state: {
        ...inside, ...(battery === undefined ? {} : { battery }),
        ...({
          climate: () => ({ mode: want === undefined ? undefined : want === 253 ? 'off' : 'heat', target: want === undefined ? null : degrees(want), text: number(heater, 'windowopenactiv') ? 'A window is open' : '' }),
          cover: () => ({ position: level === undefined ? undefined : 100 - level }), // the FRITZ!Box counts how far it's closed
          light: () => {
            const hue = number(color, 'unmapped_hue') ?? number(color, 'hue');
            const sat = number(color, 'unmapped_saturation') ?? number(color, 'saturation');
            return { on: number(part(body, 'simpleonoff'), 'state') === 1, brightness: level, ct: number(color, 'temperature'), ...(full && hue !== undefined ? { color: { h: hue, s: Math.round((sat ?? 0) / 2.55) } } : {}) };
          },
          switch: () => ({ on: (number(part(body, 'switch'), 'state') ?? number(part(body, 'simpleonoff'), 'state')) === 1 }),
          sensor: () => (has('alarm') ? { contact: number(alert, 'state') === undefined ? undefined : number(alert, 'state') === 0 } : {}),
        })[kind](),
      },
      has: { plug: has('plug') },
    }];
  });
}

export default {
  type: 'fritz', name: 'FRITZ!Box smart home', category: 'hubs',
  blurb: 'FRITZ!DECT plugs, radiator thermostats, lamps, blinds and sensors on a FRITZ!Box.',
  note: 'Add a user for this app on the FRITZ!Box first, with only Smart Home ticked. The instructions below say how.',
  fields: [
    { key: 'host', label: 'FRITZ!Box address', type: 'address', required: true, placeholder: '192.168.178.1' },
    { key: 'user', label: 'User name', type: 'text', required: true }, { key: 'password', label: 'Password', type: 'password', required: true },
  ],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, user: String(input.user).trim(), password: String(input.password) };
    const box = new Box(config);
    let list;
    try { list = understand(await box.ask('getdevicelistinfos')); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No FRITZ!Box answered there. Check the address. It’s usually 192.168.178.1.');
    }
    box.bye();
    if (!list.length) throw new UserError('That worked, but there are no smart home devices on this FRITZ!Box yet. Add them there first, under Smart Home.');
    return { uid: `fritz-${config.host}`, name: 'FRITZ!Box', config };
  },

  connect(ctx) {
    const box = new Box(ctx.config);
    let known = [];
    const poll = poller(ctx, async () => {
      known = understand(await box.ask('getdevicelistinfos'));
      ctx.setDevices(known.map((k) => ({ nativeId: k.id, ...k.device })));
      for (const k of known) { ctx.setOnline(k.id, k.online); if (k.online) ctx.setState(k.id, k.state); }
    }, { every: 15_000 });
    return {
      async command(id, set) {
        const k = known.find((x) => x.id === id);
        if (!k) throw new Error('Not found yet');
        const tell = (what, params) => box.ask(what, { ain: id, ...params });
        const { kind } = k.device;
        if (kind === 'climate') {
          const to = set.target !== undefined ? Math.round(set.target * 2) : set.mode === 'off' ? 253 : k.comfort ?? 42;
          await tell('sethkrtsoll', { param: to });
        } else if (kind === 'cover') {
          if (set.move) await tell('setblind', { target: set.move }); else await tell('setlevelpercentage', { level: 100 - set.position });
        } else if (k.has.plug) await tell(set.on ? 'setswitchon' : 'setswitchoff');
        else {
          if ('on' in set && !(set.on && set.brightness)) await tell('setsimpleonoff', { onoff: set.on ? 1 : 0 });
          if (set.brightness) await tell('setlevelpercentage', { level: set.brightness });
          if (set.color) await tell('setunmappedcolor', { hue: set.color.h, saturation: Math.round(set.color.s * 2.55), duration: 0 });
          if (set.ct) await tell('setcolortemperature', { temperature: set.ct, duration: 0 });
        }
        poll.soon(2000);
      },
      close() { poll.close(); box.bye(); },
    };
  },
};
