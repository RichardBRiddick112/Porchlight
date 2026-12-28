/*
Fronius
Version 1.0.0

For Fronius solar inverters, such as Gen24, Symo, Primo and Galvo, with their meter and battery. The app talks to the inverter directly inside your home.

## How to connect
1. Make sure the inverter is on your network, by Wi-Fi or with a cable.
2. On a Gen24, Tauro or Verto, open the inverter’s own page, choose Communication, then Solar API, and switch it on. Older ones have it on already.
3. Search for it here, or type its address. Your router’s list of devices shows it.
4. Choose Connect.

## Good to know
- It shows what the panels make now and made today, what the home uses, what goes to or comes from the grid, and how full the battery is. The home, grid and battery need a Fronius meter or battery.
- For the grid, a number below zero means that you send power back.
- The Gen24 doesn’t tell how much it made today.
- An older inverter without a meter may stop answering at night, because it switches itself off when the sun is down.
- The app only reads. It changes nothing on the inverter.
- This was tested against a simulated inverter, not a real one.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, unescapeXml } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const at = ({ host, port }) => `http://${host}${port ? `:${port}` : ''}`;
async function ask(config, what) {
  const a = await getJson(`${at(config)}/solar_api/v1/${what}`, { timeout: 8000 });
  if (a.Head?.Status?.Code) throw new Error(`The inverter answered ${a.Head.Status.Code}`);
  return a.Body?.Data ?? {};
}
const watts = (v) => (typeof v === 'number' ? Math.round(v) + 0 : undefined);
const sensor = (nativeId, name, meta = { icon: 'meter' }) => ({ nativeId, name, kind: 'sensor', model: 'Fronius', caps: [], meta });

export default {
  type: 'fronius', name: 'Fronius', category: 'energy', ports: [80],
  blurb: 'Solar inverters, with their meter and battery.',
  fields: [{ key: 'host', label: 'Address of the inverter', type: 'address', required: true }],

  async probe({ host, port }) {
    const v = await getJson(`http://${host}:${port}/solar_api/GetAPIVersion.cgi`, { timeout: 2500 });
    return v.BaseURL?.includes('/solar_api/v1') ? { uid: '', name: 'Fronius inverter', config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let version;
    try { version = await getJson(`${at(config)}/solar_api/GetAPIVersion.cgi`); } catch (e) {
      throw new UserError(e.status ? 'The inverter doesn’t share its readings yet. On its own page, open Communication, Solar API and switch it on.' : 'No Fronius inverter answered there. Check the address, and that it’s on. An older one may be off at night.');
    }
    if (!version.BaseURL?.includes('/solar_api/v1')) throw new UserError('This inverter’s software is too old for this. Update it on its own page first.');
    const [inverters] = await Promise.all([ask(config, 'GetInverterInfo.cgi').catch(() => ({})), ask(config, 'GetPowerFlowRealtimeData.fcgi')]);
    const first = inverters[Object.keys(inverters).sort()[0]] ?? {};
    return { uid: String(first.UniqueID ?? ''), name: unescapeXml(first.CustomName ?? '').trim() || 'Fronius inverter', config };
  },

  connect(ctx) {
    // Once seen, a part stays: at night, or while starting up, the inverter leaves some of them empty.
    const has = new Set(['solar']);
    let shown = 0;
    const poll = poller(ctx, async () => {
      const { Site: site = {}, Inverters: inverters = {} } = await ask(ctx.config, 'GetPowerFlowRealtimeData.fcgi');
      const full = Object.values(inverters).find((i) => typeof i.SOC === 'number')?.SOC;
      if (typeof site.P_Grid === 'number') has.add('grid');
      if (typeof site.P_Load === 'number') has.add('home');
      if (full !== undefined) has.add('battery');
      if (shown !== has.size) {
        shown = has.size;
        ctx.setDevices([sensor('solar', 'Solar panels', { icon: 'solar', unit: 'kWh today' }), sensor('home', 'Home’s power use'), sensor('grid', 'Power from the grid'), sensor('battery', 'Home battery', { icon: 'meter', unit: '%' })].filter((d) => has.has(d.nativeId)));
      }
      ctx.setState('solar', { power: watts(site.P_PV) ?? 0, value: typeof site.E_Day === 'number' ? Math.round(site.E_Day / 100) / 10 : undefined });
      if (has.has('home')) ctx.setState('home', { power: typeof site.P_Load === 'number' ? watts(Math.abs(site.P_Load)) : undefined });
      if (has.has('grid')) ctx.setState('grid', { power: watts(site.P_Grid) });
      // Above zero, the battery gives power.
      if (has.has('battery')) ctx.setState('battery', { value: full === undefined ? undefined : Math.round(full), text: Math.abs(site.P_Akku ?? 0) < 10 ? 'Resting' : `${site.P_Akku > 0 ? 'Giving' : 'Charging with'} ${watts(Math.abs(site.P_Akku))} W` });
    }, { every: 10_000 });
    return { command() {}, close: poll.close };
  },
};
