/*
TP-Link Kasa and Tapo
Version 1.0.0

For plugs, power strips, switches, dimmers and bulbs.

## How to connect
1. Set the device up in the Kasa or Tapo app first.
2. Choose it if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
3. For newer models, type the email and password of your TP-Link account. Older Kasa devices don’t need them.
4. Choose Connect. Your account is remembered for the next device.

## Good to know
- The account is only used to talk to the device inside your home.
- The newest updates from TP-Link use an encryption called TPAP, which isn’t supported. In the Tapo app, look for “Third-Party Compatibility” and turn it on if it’s there.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { randomUUID } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost, portOpen } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { KlapSession, legacyRequest, speaksKlap } from '../server/lib/tplink.js';

// ---- original Kasa command set ("iot") ----
const iot = {
  async read(send) {
    const { system } = await send({ system: { get_sysinfo: {} } });
    const i = system?.get_sysinfo;
    if (!i?.deviceId) throw new Error('Not a Kasa reply');
    const uid = i.mac ?? i.mic_mac ?? i.deviceId;
    const bulb = i.light_state;
    if (bulb) {
      const now = bulb.on_off ? bulb : bulb.dft_on_state ?? {};
      const caps = ['on', i.is_dimmable && 'brightness', i.is_color && 'color', i.is_variable_color_temp && 'ct'].filter(Boolean);
      return { uid, name: i.alias, found: [[{ nativeId: 'main', name: i.alias, kind: 'light', caps, model: i.model, meta: { bulb: true, ctRange: [2500, 6500] } }, {
        on: Boolean(bulb.on_off), brightness: now.brightness || undefined, ct: now.color_temp || undefined,
        color: i.is_color ? { h: now.hue ?? 0, s: now.saturation ?? 0 } : undefined, colorMode: now.color_temp ? 'white' : 'color',
      }]] };
    }
    const dimmer = i.brightness !== undefined;
    const found = i.children?.length
      ? i.children.map((c) => [{ nativeId: c.id.length > 2 ? c.id : i.deviceId + c.id, name: c.alias, kind: 'switch', caps: ['on'], model: i.model }, { on: Boolean(c.state) }])
      : [[{ nativeId: 'main', name: i.alias, kind: dimmer ? 'light' : 'switch', caps: dimmer ? ['on', 'brightness'] : ['on'], model: i.model }, { on: Boolean(i.relay_state), brightness: i.brightness || undefined }]];
    return { uid, name: i.alias, found };
  },
  async write(send, id, set, device) {
    const check = (reply) => {
      const inner = Object.values(Object.values(reply)[0] ?? {})[0];
      if (inner?.err_code) throw new Error(`Refused (${inner.err_code})`);
    };
    if (device.meta.bulb) {
      const s = { on_off: set.on === false ? 0 : 1 };
      if (set.brightness) s.brightness = set.brightness;
      if (set.color) Object.assign(s, { hue: set.color.h, saturation: set.color.s, color_temp: 0 });
      if (set.ct) s.color_temp = set.ct;
      if (Object.keys(s).length > 1) s.ignore_default = 1;
      return check(await send({ 'smartlife.iot.smartbulb.lightingservice': { transition_light_state: s } }));
    }
    const context = id === 'main' ? {} : { context: { child_ids: [id] } };
    if (set.brightness) check(await send({ 'smartlife.iot.dimmer': { set_brightness: { brightness: set.brightness } } }));
    if ('on' in set) check(await send({ ...context, system: { set_relay_state: { state: set.on ? 1 : 0 } } }));
  },
};

// ---- Tapo and newer Kasa command set ("smart") ----
const terminal = randomUUID();
const smartCall = async (send, method, params) => {
  const reply = await send({ method, ...(params ? { params } : {}), request_time_milis: Date.now(), terminal_uuid: terminal });
  if (reply.error_code) throw Object.assign(new Error(`${method} refused (${reply.error_code})`), { smart: true });
  return reply.result ?? {};
};
const nickname = (d) => (d.nickname ? Buffer.from(d.nickname, 'base64').toString('utf8') : '') || d.model || 'TP-Link device';
const smartDevice = (id, d) => {
  const light = d.brightness !== undefined;
  const fan = d.fan_speed_level !== undefined;
  const range = d.color_temp_range;
  const caps = ['on', light && 'brightness', d.hue !== undefined && 'color', range && 'ct', fan && 'speed'].filter(Boolean);
  return [{ nativeId: id, name: nickname(d), kind: fan ? 'fan' : light ? 'light' : 'switch', caps, model: d.model, meta: fan ? { speeds: 4 } : range ? { ctRange: range } : {} }, {
    on: Boolean(d.device_on), brightness: d.brightness || undefined, ct: d.color_temp || undefined,
    color: d.hue !== undefined ? { h: d.hue ?? 0, s: d.saturation ?? 0 } : undefined, colorMode: d.color_temp ? 'white' : 'color',
    speed: d.fan_speed_level ? d.fan_speed_level * 25 : undefined,
  }];
};
const smart = {
  async read(send) {
    const d = await smartCall(send, 'get_device_info');
    if (!d.device_id) throw new Error('Not a Tapo reply');
    let found = [];
    // Power strips and combined fan and light switches list their parts as children.
    if (d.device_on === undefined || /P3\d\d|KS240|EP40/i.test(d.model)) {
      const { child_device_list: kids = [] } = await smartCall(send, 'get_child_device_list', { start_index: 0 }).catch((e) => { if (e.smart) return {}; throw e; });
      found = kids.filter((k) => k.device_on !== undefined).map((k) => smartDevice(k.device_id, k));
    }
    if (!found.length) found = [smartDevice('main', d)];
    return { uid: d.mac ?? d.device_id, name: nickname(d), found };
  },
  async write(send, id, set) {
    const params = {};
    if ('on' in set) params.device_on = set.on;
    if (set.brightness) params.brightness = set.brightness;
    if (set.color) Object.assign(params, { hue: set.color.h, saturation: set.color.s, color_temp: 0 });
    if (set.ct) params.color_temp = set.ct;
    if (set.speed) params.fan_speed_level = Math.max(1, Math.round(set.speed / 25));
    if (id === 'main') return smartCall(send, 'set_device_info', params);
    return smartCall(send, 'control_child', { device_id: id, requestData: { method: 'set_device_info', params } });
  },
};

const sender = (config) => {
  if (config.transport === 'legacy') return (p) => legacyRequest(config, p);
  const session = new KlapSession(config);
  return (p) => session.send(p);
};

export default {
  type: 'tplink', name: 'TP-Link Kasa & Tapo', category: 'switches', ports: [9999, 80],
  blurb: 'Plugs, power strips, switches, dimmers and bulbs.',
  note: 'Newer models ask for your TP-Link account. It’s only used to talk to the device inside your home.',
  fields: [
    { key: 'host', label: 'Device address', type: 'address', required: true },
    { key: 'email', label: 'TP-Link account email', type: 'email', help: 'Older devices don’t need this. Leave it empty if you’re not sure.' },
    { key: 'password', label: 'TP-Link account password', type: 'password' },
  ],
  share: ['email', 'password'],

  async probe({ host, port }) {
    if (port === 80) return (await speaksKlap({ host }, 2500)) ? { uid: '', name: 'TP-Link device', config: { host }, ask: ['email', 'password'] } : null;
    const about = await iot.read((p) => legacyRequest({ host, port }, p, 2500));
    return { uid: about.uid, name: about.name, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, email: input.email || undefined, password: input.password || undefined };
    if (await portOpen(config.host, config.port ?? 9999, 1500)) {
      try {
        const about = await iot.read((p) => legacyRequest(config, p));
        return { uid: about.uid, name: about.name, config: { ...config, transport: 'legacy', dialect: 'iot' } };
      } catch { /* not the original language, so try the newer one */ }
    }
    if (!(await speaksKlap(config, 4000).catch(() => false))) {
      throw new UserError("Couldn't connect to a TP-Link device there. Check the address first. Some of the newest models and updates only work with TP-Link's own app.");
    }
    config.transport = 'klap';
    const send = sender(config);
    let problem;
    for (const [dialect, lang] of Object.entries({ smart, iot })) {
      try {
        const about = await lang.read(send);
        return { uid: about.uid, name: about.name, config: { ...config, dialect } };
      } catch (e) { if (e instanceof UserError) throw e; problem = e; }
    }
    throw problem;
  },

  connect(ctx) {
    const send = sender(ctx.config);
    const lang = ctx.config.dialect === 'smart' ? smart : iot;
    const poll = poller(ctx, async () => {
      const { found } = await lang.read(send);
      ctx.setDevices(found.map(([d]) => d));
      for (const [d, state] of found) ctx.setState(d.nativeId, state);
    });
    return {
      async command(id, set, device) { await lang.write(send, id, set, device); poll.soon(); },
      close: poll.close,
    };
  },
};
