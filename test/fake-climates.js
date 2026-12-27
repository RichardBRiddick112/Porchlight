// Simulated air conditioners, and the computers behind thermostats that need an account.
import { lock, unlock } from '../integrations/gree.js';
import { site, udp } from './fake-lights.js';

export async function daikinOld() {
  const s = { pow: '1', mode: '3', stemp: '23.0', shum: '0', f_rate: 'A', f_dir: '0', dt4: '21.0', dfr4: '5', got: [] };
  const device = await site(({ path }) => {
    const [where, query] = path.split('?');
    if (where === '/common/basic_info') return [200, 'ret=OK,type=aircon,mac=AABBCC,name=%42%65%64'];
    if (where === '/aircon/get_control_info') return [200, `ret=OK,${Object.entries(s).filter(([k]) => k !== 'got').map(([k, v]) => `${k}=${v}`).join(',')}`];
    if (where === '/aircon/get_sensor_info') return [200, 'ret=OK,htemp=22.5,hhum=-,otemp=9.0'];
    if (where === '/aircon/set_control_info') { const set = Object.fromEntries(new URLSearchParams(query)); s.got.push(set); Object.assign(s, set); return [200, 'ret=OK']; }
    return [404, ''];
  });
  return { ...device, state: s };
}
export async function daikinNew() {
  const s = { power: '00', mode: '0200', p_02: '2E', p_03: '2A', p_09: '0A00', got: [] };
  const leaf = (pn, pv) => ({ pn, pt: 3, pv });
  const device = await site(({ path, method, body }) => {
    if (path !== '/dsiot/multireq') return [404, ''];
    const [r] = body.requests;
    if (r.to === '/dsiot/edge.adp_i') return [200, { responses: [{ fr: r.to, rsc: 2000, pc: { pn: 'adp_i', pch: [leaf('mac', 'aabbcc1')] } }] }];
    if (method === 'PUT') { s.got.push(r.pc.pch[0].pch); for (const g of r.pc.pch[0].pch) for (const p of g.pch) s[g.pn === 'e_A002' ? 'power' : p.pn === 'p_01' ? 'mode' : p.pn] = p.pv; return [200, { responses: [{ fr: r.to, rsc: 2004 }] }]; }
    return [200, { responses: [{ fr: '/dsiot/edge/adr_0100.dgc_status', rsc: 2000, pc: { pn: 'dgc_status', pch: [{ pn: 'e_1002', pch: [{ pn: 'e_A002', pch: [leaf('p_01', s.power)] }, { pn: 'e_A00B', pch: [leaf('p_01', '15'), leaf('p_02', '32')] }, { pn: 'e_3001', pch: [leaf('p_01', s.mode), leaf('p_02', s.p_02), leaf('p_03', s.p_03), leaf('p_09', s.p_09)] }] }] } }] }];
  });
  return { ...device, state: s };
}

export async function gree({ version = 1 } = {}) {
  const first = { 1: 'a3K8Bx%2r8Y7#xDh', 2: '{yxAHAY_Lm6pbC/<' }[version];
  const own = '0123456789abcdef';
  const s = { Pow: 1, Mod: 1, SetTem: 24, TemSen: 63, WdSpd: 0, Quiet: 0, Tur: 0, SwUpDn: 0, Lig: 1 };
  const device = await udp((m) => {
    const a = JSON.parse(m);
    const say = (data, key) => JSON.stringify({ t: 'pack', i: 0, cid: 'mac1', ...lock(version, key, data) });
    if (a.t === 'scan') return say({ t: 'dev', cid: 'mac1', mac: 'mac1', name: 'Den' }, first);
    let p;
    try { p = unlock(a, a.i === 1 ? first : own); } catch { return null; } // the wrong key: it says nothing
    if (p.t === 'bind') return say({ t: 'bindok', mac: 'mac1', key: own, r: 200 }, first);
    if (p.t === 'status') return say({ t: 'dat', cols: p.cols, dat: p.cols.map((c) => s[c]) }, own);
    p.opt.forEach((k, i) => { s[k] = p.p[i]; });
    return say({ t: 'res', r: 200, opt: p.opt, p: p.p }, own);
  });
  return { ...device, state: s };
}

export function sensibo() {
  const s = { pod: { id: 'p1', room: { name: 'Bedroom' }, acState: { on: true, mode: 'cool', targetTemperature: 72, temperatureUnit: 'F', fanLevel: 'medium_high' }, measurements: { temperature: 23.4, humidity: 40 }, connectionStatus: { isAlive: true }, remoteCapabilities: { modes: { cool: { temperatures: { C: { values: [18, 19, 20, 21, 22] }, F: { values: [66, 68, 70, 72] } }, fanLevels: ['low', 'medium_high'] }, fan: { temperatures: {}, fanLevels: ['low'] } } } }, got: [] };
  s.answer = (url, { method, json }) => {
    if (!url.includes('apiKey=good')) return [403, {}];
    if (method === 'GET') return { result: [s.pod] };
    s.got.push(json.acState);
    s.pod.acState = json.acState;
    return { result: {} };
  };
  return s;
}

/** Hands out a new long key every time, and only the newest works. */
export function tado() {
  const s = { allowed: false, refresh: 1, got: [], zone: { setting: { type: 'HEATING', power: 'ON', temperature: { celsius: 20 } }, overlay: null, sensorDataPoints: { insideTemperature: { celsius: 19.4 }, humidity: { percentage: 51 } }, link: { state: 'ONLINE' } } };
  s.answer = (url, { method, json, form, headers }) => {
    if (url.endsWith('/device_authorize')) return { device_code: 'd', user_code: 'ABC123', verification_uri_complete: 'https://login.tado.com/x' };
    if (url.endsWith('/token')) {
      if (form.grant_type === 'refresh_token' && form.refresh_token !== `r${s.refresh}`) return [400, { error: 'invalid_grant' }];
      if (!s.allowed) return [400, { error: 'authorization_pending' }];
      s.refresh += 1;
      return { access_token: `a${s.refresh}`, refresh_token: `r${s.refresh}`, expires_in: s.short ? 0 : 600 };
    }
    if (headers.authorization !== `Bearer a${s.refresh}`) return [401, {}];
    if (url.endsWith('/me')) return { homes: [{ id: 7, name: 'Cabin' }] };
    if (url.endsWith('/homes/7')) return { generation: 'PRE_LINE_X' };
    if (url.endsWith('/zones')) return [{ id: 1, name: 'Hall', type: 'HEATING' }, { id: 0, name: 'Hot water', type: 'HOT_WATER' }, { id: 2, name: 'Office', type: 'AIR_CONDITIONING' }];
    if (url.endsWith('/capabilities')) return { type: 'AIR_CONDITIONING', COOL: { temperatures: { celsius: { min: 16, max: 30 } }, fanLevel: ['LEVEL1', 'AUTO'] }, FAN: { fanLevel: ['LEVEL1'] } };
    if (url.endsWith('/zoneStates')) return { zoneStates: { 1: s.zone, 2: { setting: { type: 'AIR_CONDITIONING', power: 'OFF' } } } };
    s.got.push([method, url.split('/').at(-2), json]);
    if (method === 'DELETE') { s.zone.overlay = null; return [204]; }
    if (json.setting.type === 'HEATING') Object.assign(s.zone, { setting: json.setting, overlay: {} });
    return json;
  };
  return s;
}

export function netatmo() {
  const s = { got: [], target: 19 };
  s.answer = (url, { form, headers }) => {
    if (url.endsWith('/token')) return form.client_secret === 'shh' && form.refresh_token === 'long' ? { access_token: 'a', refresh_token: 'long', expires_in: 10800 } : [400, { error: 'invalid_grant' }];
    if (headers.authorization !== 'Bearer a') return [403, { error: { code: 3 } }];
    if (url.includes('getstationsdata')) return { body: { devices: [{ _id: 'm', type: 'NAMain', module_name: 'Living', dashboard_data: { Temperature: 21, CO2: 640, Humidity: 45 }, modules: [{ _id: 'o', type: 'NAModule1', module_name: 'Garden', reachable: false }, { _id: 'r', type: 'NAModule3', module_name: 'Rain', reachable: true, dashboard_data: { sum_rain_24: 3.2 } }] }] } };
    if (url.includes('gethomecoachsdata')) return [403, { error: { code: 13 } }];
    if (url.includes('homesdata')) return { body: { homes: [{ id: 'h', rooms: [{ id: '5', name: 'Bath', module_ids: ['v'] }, { id: '6', name: 'Attic' }], modules: [{ id: 'v', type: 'NRV' }] }] } };
    if (url.includes('homestatus')) return { body: { home: { rooms: [{ id: '5', reachable: true, therm_measured_temperature: 18.5, therm_setpoint_temperature: s.target, therm_setpoint_mode: s.target === 19 ? 'schedule' : 'manual' }] } } };
    s.got.push([url.split('/').at(-1), form]);
    if (form.temp) s.target = Number(form.temp);
    return { status: 'ok' };
  };
  return s;
}

export function honeywell() {
  const s = { session: 0, got: [], uiData: { DisplayUnits: 'F', DispTemperature: 70, SystemSwitchPosition: 4, HeatSetpoint: 66, CoolSetpoint: 74, Deadband: 3, StatusHeat: 0, StatusCool: 0, SwitchAutoAllowed: true, HeatLowerSetptLimit: 40, CoolUpperSetptLimit: 99, IndoorHumidity: 128 } };
  s.answer = (url, { form, json, headers }) => {
    const inside = headers.cookie?.includes(`.ASPXAUTH_TRUEHOME=s${s.session}`) && s.session;
    if (url.endsWith('/portal') && form.UserName) { if (form.Password !== 'right') return [200, '<html>', { 'Set-Cookie': '.ASPXAUTH_TRUEHOME=; path=/' }]; s.session += 1; return [302, '', { Location: '/portal/7/Zones', 'Set-Cookie': `.ASPXAUTH_TRUEHOME=s${s.session}; expires=bad; path=/` }]; }
    if (!inside) return [401, ''];
    if (url.includes('GetLocationListData')) return [{ LocationID: 7, Devices: [{ DeviceID: 42, Name: 'HALL' }] }];
    if (url.includes('CheckDataSession/42')) return { success: true, deviceLive: true, latestData: { uiData: s.uiData, fanData: { fanMode: 0, fanModeAutoAllowed: true, fanModeOnAllowed: true }, hasFan: true } };
    if (url.includes('Submit')) { s.got.push(Object.fromEntries(Object.entries(json).filter(([, v]) => v !== null))); return { success: 1 }; }
    return [200, '<html>'];
  };
  return s;
}
