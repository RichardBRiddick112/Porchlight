/*
Daikin
Version 1.0.0

For Daikin air conditioners with a Wi-Fi adapter that listens inside your home. The app talks to the adapter directly, without an account.

## How to connect
1. Set the air conditioner up in the Daikin app first, so that it’s on your Wi-Fi.
2. Find the adapter’s address in your router’s list of devices, where it’s often called “DaikinAP” and a number.
3. Type the address here and choose Connect. Add each indoor unit by itself.

## Good to know
- Works with the BRP069A and BRP069B adapters, and with BRP069C and BRP084 adapters from version 2.8.0. The version is in the Onecta app, under the gateway of your unit. Update it there first.
- Newer units with Wi-Fi built in and version 2.6 or lower only listen to Daikin’s own service. Those can’t be added yet. The same goes for the Daikin One thermostat in North America, and for adapters that need a printed key (BRP072C) or a password (SkyFi).
- If you have a remote with a receiver on Global Caché, the infrared way works with every Daikin.
- This was tested against simulated adapters, not real ones.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const base = ({ host, port }) => `http://${host}${port ? `:${port}` : ''}`;
const temp = (v) => (v !== undefined && Number.isFinite(Number(v)) && v !== '' ? Number(v) : undefined);

/** Adapters that talk in lines such as ret=OK,pow=1,mode=3. */
const older = {
  modes: { 0: 'auto', 1: 'auto', 7: 'auto', 2: 'dry', 3: 'cool', 4: 'heat', 6: 'fan' },
  numbers: { auto: '1', dry: '2', cool: '3', heat: '4', fan: '6' },
  fans: [['A', 'Automatic'], ['B', 'Quiet'], ['3', '1'], ['4', '2'], ['5', '3'], ['6', '4'], ['7', '5']],
  async ask(config, path, params) {
    const text = await request(`${base(config)}/${path}${params ? `?${new URLSearchParams(params)}` : ''}`);
    const said = Object.fromEntries(String(text).split(',').map((p) => { const at = p.indexOf('='); return [p.slice(0, at), p.slice(at + 1)]; }));
    if (said.ret !== 'OK') throw new Error(`The adapter answered ${said.ret ?? text}`);
    return said;
  },
  async about(config) { const a = await this.ask(config, 'common/basic_info'); let name = ''; try { name = decodeURIComponent(a.name ?? ''); } catch { /* no name then */ } return { uid: a.mac ?? '', name }; },
  async read(config) {
    const c = await this.ask(config, 'aircon/get_control_info');
    const s = await this.ask(config, 'aircon/get_sensor_info');
    return { raw: c, on: c.pow === '1', mode: this.modes[c.mode] ?? 'auto', target: temp(c.stemp), fan: c.f_rate, temperature: temp(s.htemp), humidity: temp(s.hhum) };
  },
  async write(config, now, want) {
    const { raw } = now;
    const mode = want.mode ? this.numbers[want.mode] : raw.mode;
    // It remembers a temperature and a fan speed for each mode, in fields named after its number.
    const own = (field, key) => (want.mode && raw[`${key}${mode}`] !== undefined ? raw[`${key}${mode}`] : raw[field]);
    await this.ask(config, 'aircon/set_control_info', { pow: (want.on ?? now.on) ? 1 : 0, mode, stemp: want.target !== undefined ? want.target.toFixed(1) : own('stemp', 'dt') ?? '--', shum: own('shum', 'dh') ?? '0', ...(raw.f_rate !== undefined ? { f_rate: want.fan ?? own('f_rate', 'dfr') } : {}), ...(raw.f_dir !== undefined ? { f_dir: raw.f_dir } : {}) });
  },
};

/** Adapters since version 2.8.0, which talk about numbered drawers in numbered cabinets. */
const newer = {
  modes: { '0300': 'auto', '0200': 'cool', '0100': 'heat', '0000': 'fan', '0500': 'dry' },
  fans: [['0A00', 'Automatic'], ['0B00', 'Quiet'], ['0300', '1'], ['0400', '2'], ['0500', '3'], ['0600', '4'], ['0700', '5']],
  targets: { cool: 'p_02', heat: 'p_03', auto: 'p_1D' },
  speeds: { auto: 'p_26', cool: 'p_09', heat: 'p_0A', fan: 'p_28' },
  unit: '/dsiot/edge/adr_0100.dgc_status',
  async ask(config, requests) { return (await getJson(`${base(config)}/dsiot/multireq`, { method: requests.some((r) => r.op === 3) ? 'PUT' : 'POST', body: { requests } })).responses ?? []; },
  find: (tree, ...path) => path.reduce((at, name) => at?.pch?.find((x) => x.pn === name), tree)?.pv,
  async about(config) {
    const [a] = await this.ask(config, [{ op: 2, to: '/dsiot/edge.adp_i' }]);
    const uid = this.find(a?.pc, 'mac');
    if (!uid) throw new Error('Not a Daikin');
    return { uid, name: this.find(a.pc, 'name') ?? '' };
  },
  async read(config) {
    const [a] = await this.ask(config, [{ op: 2, to: `${this.unit}?filter=pv,pt,md` }]);
    const get = (...path) => this.find(a?.pc, 'e_1002', ...path);
    const mode = this.modes[get('e_3001', 'p_01')];
    if (!mode) throw new Error('The adapter didn’t say how it’s set');
    const [target, inside, damp] = [get('e_3001', this.targets[mode]), get('e_A00B', 'p_01'), get('e_A00B', 'p_02')];
    return { on: get('e_A002', 'p_01') !== '00', mode, target: target ? parseInt(target.slice(0, 2), 16) / 2 : undefined, fan: get('e_3001', this.speeds[mode]), temperature: inside ? Buffer.from(inside.slice(0, 2), 'hex').readInt8() : undefined, humidity: damp ? parseInt(damp.slice(0, 2), 16) : undefined };
  },
  async write(config, now, want) {
    const mode = want.mode ?? now.mode;
    const set = [];
    if (want.mode) set.push({ pn: 'p_01', pv: Object.keys(this.modes).find((k) => this.modes[k] === mode) });
    if (want.target !== undefined && this.targets[mode]) set.push({ pn: this.targets[mode], pv: Math.round(want.target * 2).toString(16).padStart(2, '0') });
    if (want.fan && this.speeds[mode]) set.push({ pn: this.speeds[mode], pv: want.fan });
    const pch = [...(want.on !== undefined ? [{ pn: 'e_A002', pch: [{ pn: 'p_01', pv: want.on ? '01' : '00' }] }] : []), ...(set.length ? [{ pn: 'e_3001', pch: set }] : [])];
    const [a] = await this.ask(config, [{ op: 3, to: this.unit, pc: { pn: 'dgc_status', pch: [{ pn: 'e_1002', pch }] } }]);
    if (a?.rsc >= 4000) throw new Error(`The adapter answered ${a.rsc}`);
  },
};

export default {
  type: 'daikin', name: 'Daikin', category: 'climate',
  blurb: 'Daikin air conditioners with a Wi-Fi adapter, without an account.',
  note: 'This works with most adapters you can see as BRP069 in the instructions below, but not with every unit that has Wi-Fi built in.',
  fields: [{ key: 'host', label: 'Adapter address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    for (const [version, way] of [['newer', newer], ['older', older]]) {
      try {
        const { uid, name } = await way.about(config);
        await way.read(config);
        return { uid: uid.toUpperCase(), name: name || 'Daikin', config: { ...config, version, name } };
      } catch { /* then the other kind, or none */ }
    }
    throw new UserError('No Daikin adapter answered there. Check the address. If it’s right, your adapter may only listen to Daikin’s own service: the instructions say which ones do.');
  },

  connect(ctx) {
    const { config } = ctx;
    const way = config.version === 'newer' ? newer : older;
    let now = null;
    ctx.setDevices([{ nativeId: 'main', name: config.name || 'Air conditioner', kind: 'climate', model: 'Daikin', caps: ['target', 'mode'], meta: { min: 10, max: 32, modes: ['off', 'auto', 'cool', 'heat', 'dry', 'fan'], extraKeys: way.fans.map(([id, name]) => ({ id: `fan:${id}`, name, group: 'Fan' })) } }]);
    const show = () => ctx.setState('main', { mode: now.on ? now.mode : 'off', target: now.on && !['dry', 'fan'].includes(now.mode) ? now.target : null, temperature: now.temperature, humidity: now.humidity, active: now.fan ? [`fan:${now.fan}`] : [] });
    const poll = poller(ctx, async () => { now = await way.read(config); show(); }, { every: 20_000 });
    return {
      async command(_, set) {
        now = await way.read(config); // someone may have used the remote control
        const want = {};
        if (set.mode === 'off') want.on = false; else if (set.mode) Object.assign(want, { on: true, mode: set.mode });
        if (set.target !== undefined) {
          if (['dry', 'fan'].includes(want.mode ?? now.mode)) throw new UserError('This mode has no temperature. Choose Cool, Heat or Auto first.');
          want.target = Math.round(set.target * 2) / 2;
        }
        if (set.key?.startsWith('fan:')) want.fan = set.key.slice(4);
        await way.write(config, now, want);
        poll.soon(1500);
      },
      close: poll.close,
    };
  },
};
