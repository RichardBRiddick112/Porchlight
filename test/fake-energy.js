// Simulated meters, a solar inverter, a backup battery, a printer, a tablet and a sprinkler account.
import { site, wire } from './fake-lights.js';

export async function homewizard({ model = 'HWE-P1', on = true, locked = false } = {}) {
  const s = { got: [], on: true, busy: 0, most: 0, watt: -543.2 };
  const data = {
    'HWE-P1': () => ({ smr_version: 50, active_power_w: s.watt, total_power_import_kwh: 13779.338, total_gas_m3: 2569.646, external: [{ unique_id: '4730', type: 'gas_meter', timestamp: 210606140010, value: 111.111, unit: 'm3' }, { unique_id: '4731', type: 'water_meter', value: 222.2, unit: 'm3' }] }),
    'HWE-SKT': () => ({ total_power_import_kwh: 30.5, active_power_w: 12.4 }), 'HWE-WTR': () => ({ total_liter_m3: 100.123, active_liter_lpm: 7.24, total_liter_offset_m3: 1 }),
  }[model];
  const device = await site(async ({ method, path, body }) => {
    s.busy += 1;
    s.most = Math.max(s.most, s.busy);
    await new Promise((r) => { setTimeout(r, 5); });
    s.busy -= 1;
    if (path === '/api') return [200, { product_type: model, product_name: 'My device', serial: '3c39e7aabbcc', firmware_version: '5.18', api_version: 'v1' }];
    if (!on) return [403, { error: { id: 202, description: 'API not enabled' } }];
    if (path === '/api/v1/data' && data) return [200, data()];
    if (path !== '/api/v1/state' || model !== 'HWE-SKT') return [404, ''];
    if (method === 'PUT') { s.got.push(body); s.on = body.power_on; }
    return [200, { power_on: s.on, switch_lock: locked, brightness: 255 }];
  });
  return { ...device, state: s };
}

export async function fronius({ api = true, meter = true } = {}) {
  const s = { pv: 3200.4, night: false };
  const say = (Data) => [200, { Head: { Status: { Code: 0, Reason: '' } }, Body: { Data } }];
  const device = await site(({ path }) => {
    if (!api) return [404, 'Not found'];
    if (path === '/solar_api/GetAPIVersion.cgi') return [200, { APIVersion: 1, BaseURL: '/solar_api/v1/' }];
    if (path === '/solar_api/v1/GetInverterInfo.cgi') return say({ 1: { CustomName: '&#82;oof', DT: 1, UniqueID: '29301000987160033' } });
    if (path !== '/solar_api/v1/GetPowerFlowRealtimeData.fcgi') return undefined;
    return say({ Inverters: { 1: { P: 3000, ...(meter && { SOC: 71.6 }) } }, Site: { E_Day: s.night ? null : 8340, P_PV: s.night ? null : s.pv, P_Grid: meter ? -1200.6 : null, P_Load: meter ? -999.8 : null, P_Akku: meter ? -1000.2 : null } });
  });
  return { ...device, state: s };
}

export async function nut({ allowed = true, batteries = ['ups'] } = {}) {
  const s = { status: 'OL CHRG', charge: 100, runtime: 2580, lost: false, got: [] };
  const device = await wire((d, answer) => {
    for (const line of d.toString().split('\n').filter(Boolean)) {
      s.got.push(line);
      if (!allowed) answer('ERR ACCESS-DENIED\n');
      else if (line === 'LIST UPS') answer(`BEGIN LIST UPS\n${batteries.map((b) => `UPS ${b} "${b === 'ups' ? 'Rack \\"A\\"' : 'Description unavailable'}"\n`).join('')}END LIST UPS\n`);
      else if (line.startsWith('LIST VAR ')) {
        const name = line.slice(9);
        if (s.lost) { answer('ERR DATA-STALE\n'); continue; }
        const vars = { 'battery.charge': s.charge, 'battery.runtime': s.runtime, 'device.mfr': 'APC', 'device.model': 'Back-UPS 900', 'ups.realpower': 87, 'ups.status': s.status };
        // In two pieces, the way a slow line delivers it.
        const text = `BEGIN LIST VAR ${name}\n${Object.entries(vars).map(([k, v]) => `VAR ${name} ${k} "${v}"\n`).join('')}END LIST VAR ${name}\n`;
        answer(text.slice(0, 40));
        setTimeout(() => answer(text.slice(40)), 5);
      } else answer('ERR UNKNOWN-COMMAND\n');
    }
  });
  return { ...device, state: s };
}

const field = (tag, name, value) => { const v = typeof value === 'number' ? Buffer.alloc(4) : Buffer.from(value); if (typeof value === 'number') v.writeInt32BE(value); const [n, l] = [Buffer.alloc(2), Buffer.alloc(2)]; n.writeUInt16BE(name.length); l.writeUInt16BE(v.length); return Buffer.concat([Buffer.from([tag]), n, Buffer.from(name), l, v]); };
const list = (tag, name, values) => values.map((v, i) => field(tag, i ? '' : name, v));
export async function printer({ path: place = '/ipp/print' } = {}) {
  const s = { state: 3, reasons: ['none'], levels: [80, 9, -2, 40], asked: [] };
  const device = await site(({ method, path, headers }) => {
    if (method !== 'POST' || path !== place || headers['content-type'] !== 'application/ipp') return [404, ''];
    s.asked.push(path);
    return [200, Buffer.concat([Buffer.from([2, 0, 0, 0, 0, 0, 0, 1, 1]), field(0x47, 'attributes-charset', 'utf-8'), Buffer.from([4]), field(0x41, 'printer-make-and-model', 'HP OfficeJet Pro 9010'), field(0x45, 'printer-uuid', 'urn:uuid:cfe92100-67c4-11d4-a45f-f8d027761251'),
      field(0x23, 'printer-state', s.state), ...list(0x44, 'printer-state-reasons', s.reasons), ...list(0x42, 'marker-names', ['Black ink', 'Cyan', 'Yellow', 'Waste']), ...list(0x44, 'marker-types', ['ink-cartridge', 'ink-cartridge', 'ink-cartridge', 'waste-ink']), ...list(0x21, 'marker-levels', s.levels), ...list(0x21, 'marker-high-levels', [100, 100, 100, 100]), Buffer.from([3])])];
  });
  return { ...device, state: s };
}

export async function fully({ password = 'pw' } = {}) {
  const s = { on: true, level: 255, got: [] };
  const device = await site(({ path }) => {
    const q = Object.fromEntries(new URL(path, 'http://x').searchParams);
    if (q.password !== password) return [200, { status: 'Error', statustext: 'Please login' }];
    if (q.cmd === 'deviceInfo') return [200, { deviceID: 'abc-1', deviceName: 'Hall tablet', deviceManufacturer: 'amzn', deviceModel: 'KFTRWI', batteryLevel: 88, screenOn: s.on, isInScreensaver: false }];
    if (q.cmd === 'listSettings') return [200, { screenBrightness: String(s.level), kioskMode: true }];
    s.got.push([q.cmd, q.key, q.value].filter((x) => x !== undefined).join(' '));
    if (q.cmd === 'screenOn' || q.cmd === 'screenOff') s.on = q.cmd === 'screenOn';
    if (q.cmd === 'setStringSetting') s.level = Number(q.value);
    return [200, { status: 'OK', statustext: 'Done' }];
  });
  return { ...device, state: s };
}

/** Answers for `internet`. */
export function rachio({ controllers = 1 } = {}) {
  const s = { zone: null, got: [], asked: 0, full: false };
  const devices = Array.from({ length: controllers }, (_, i) => ({ id: `d${i}`, name: `Yard ${i}`, status: 'ONLINE', on: true, scheduleRules: [{ id: 'r1', name: 'Lawn at dawn' }], zones: [{ id: `z${i}2`, zoneNumber: 2, name: `Roses ${i}`, enabled: true }, { id: `z${i}1`, zoneNumber: 1, name: `Lawn ${i}`, enabled: true }, { id: `z${i}3`, zoneNumber: 3, name: 'Zone 3', enabled: false }] }));
  const answer = (url, { method, json, headers }) => {
    const path = url.replace('https://api.rach.io/1/public/', '');
    s.asked += 1;
    if (headers.authorization !== 'Bearer good') return [401, { errors: [] }];
    if (s.full) return [429, {}];
    if (path === 'person/info') return { id: 'p1' };
    if (path === 'person/p1') return { id: 'p1', devices };
    if (path.endsWith('/current_schedule')) return s.zone && path.includes(`/d${s.zone[1]}/`) ? { status: 'PROCESSING', zoneId: s.zone } : {};
    if (method !== 'PUT') return undefined;
    s.got.push([path, json]);
    if (path === 'zone/start') s.zone = json.id;
    if (path === 'device/stop_water') s.zone = null;
    return [204];
  };
  return { answer, state: s, close() {} };
}
