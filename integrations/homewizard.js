/*
HomeWizard
Version 1.0.0

For HomeWizard Energy: the P1 meter, the kWh meters, the Energy Socket and the Watermeter. The app talks to them directly inside your home.

## How to connect
1. Set the device up in the HomeWizard Energy app first.
2. In that app, open Settings, Meters, choose the device and switch on Local API.
3. Search for it here, or type its address. The HomeWizard Energy app shows it with the device.
4. Choose Connect. Do this for each device.

## Good to know
- A P1 meter shows your electricity, and also the gas, water or heat meters that send their readings through it.
- A number below zero means that you send power back to the grid.
- A socket that’s locked in the HomeWizard Energy app can’t be switched here either.
- The Watermeter only answers while it gets its power from a USB cable. On batteries it can’t be reached.
- The Plug-In Battery and the Energy Display aren’t supported yet.
- This was tested against simulated devices, not real ones.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const NAMES = { 'HWE-P1': 'Electricity', 'HWE-KWH1': 'kWh meter', 'HWE-KWH3': 'kWh meter', 'SDM230-wifi': 'kWh meter', 'SDM630-wifi': 'kWh meter', 'HWE-SKT': 'Energy Socket', 'HWE-WTR': 'Water' };
/** Meters that send their readings through the P1 meter. */
const BEHIND = { gas_meter: 'Gas', heat_meter: 'Heat', warm_water_meter: 'Warm water', water_meter: 'Water' };
const OFF = 'Switch on Local API for this device first: in the HomeWizard Energy app, open Settings, Meters and choose it.';

const ask = async ({ host, port }, path, options) => {
  try { return await getJson(`http://${host}${port ? `:${port}` : ''}/api${path}`, options); } catch (e) {
    if (e.status === 403) throw new UserError(OFF);
    throw e;
  }
};
const round = (v, digits) => Math.round(v * 10 ** digits) / 10 ** digits;
const sensor = (nativeId, name, model, unit) => ({ nativeId, name, kind: 'sensor', model, caps: [], meta: { icon: 'meter', ...(unit && { unit }) } });

export default {
  type: 'homewizard', name: 'HomeWizard', category: 'energy', ports: [80],
  blurb: 'Energy meters for electricity, gas and water, and energy plugs.',
  fields: [{ key: 'host', label: 'Address of the device', type: 'address', required: true, help: 'The HomeWizard Energy app shows it with the device.' }],

  async probe({ host, port }) {
    const info = await getJson(`http://${host}:${port}/api`, { timeout: 2500 });
    return NAMES[info.product_type] ? { uid: info.serial, name: info.product_name || NAMES[info.product_type], config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let info;
    try { info = await ask(config, ''); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No HomeWizard device answered there. Check the address, and that Local API is on in the HomeWizard Energy app.');
    }
    if (!NAMES[info.product_type]) throw new UserError(info.product_type ? 'This HomeWizard device isn’t supported yet.' : 'That isn’t a HomeWizard device. Check the address.');
    await ask(config, '/v1/data');
    const name = info.product_name || NAMES[info.product_type];
    return { uid: info.serial ?? '', name, config: { ...config, model: info.product_type, name } };
  },

  connect(ctx) {
    const { config } = ctx;
    const { model } = config;
    const socket = model === 'HWE-SKT';
    let shown = '';
    let last = Promise.resolve();
    let locked = false;
    // These devices answer one question at a time.
    const next = (path, options) => { const p = last.then(() => ask(config, path, options)); last = p.catch(() => {}); return p; };
    const poll = poller(ctx, async () => {
      const d = await next('/v1/data');
      const states = {};
      const devices = [];
      const add = (device, state) => { devices.push(device); states[device.nativeId] = state; };
      const energy = { power: d.active_power_w ?? undefined, value: d.total_power_import_kwh == null ? undefined : round(d.total_power_import_kwh, 1) };
      if (socket) {
        const s = await next('/v1/state');
        locked = Boolean(s.switch_lock);
        add({ nativeId: 'main', name: config.name, kind: 'switch', model: 'Energy Socket', caps: ['on'], meta: {} }, { on: Boolean(s.power_on), power: energy.power });
      } else if (model === 'HWE-WTR') {
        add(sensor('main', 'Water', 'Watermeter', 'L/min'), { value: d.active_liter_lpm == null ? undefined : round(d.active_liter_lpm, 1), text: d.total_liter_m3 == null ? '' : `${round(d.total_liter_m3 + (d.total_liter_offset_m3 ?? 0), 2)} m³ in total` });
      } else {
        add(sensor('main', NAMES[model] === 'Electricity' ? 'Electricity' : config.name, model, 'kWh'), energy);
        // The serial numbers of these meters are their only lasting names.
        const meters = (d.external ?? []).filter((m) => BEHIND[m.type] && m.value != null);
        for (const m of meters) add(sensor(`meter-${m.unique_id}`, BEHIND[m.type], 'Through the P1 meter', { m3: 'm³' }[m.unit] ?? m.unit), { value: round(m.value, 2) });
        if (!meters.some((m) => m.type === 'gas_meter') && d.total_gas_m3 != null) add(sensor('gas', 'Gas', 'Through the P1 meter', 'm³'), { value: round(d.total_gas_m3, 2) });
      }
      if (shown !== JSON.stringify(devices)) { shown = JSON.stringify(devices); ctx.setDevices(devices); }
      for (const [id, state] of Object.entries(states)) ctx.setState(id, state);
    }, { every: socket ? 5000 : 10_000 });
    return {
      async command(id, set) {
        if (locked) throw new UserError('This socket is locked in the HomeWizard Energy app. Switch the lock off there first.');
        await next('/v1/state', { method: 'PUT', body: { power_on: set.on } });
        poll.soon();
      },
      close: poll.close,
    };
  },
};
