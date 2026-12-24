// ecobee's computers, in place of `fetch`: the sign-in pages of its website, developer keys, and the thermostats.
import { createHash } from 'node:crypto';

const LOGIN = 'https://auth.ecobee.com';
const API = 'https://api.ecobee.com';
const cap = (type, value) => ({ type, value });
const climates = [['home', 'Home'], ['away', 'Away'], ['sleep', 'Sleep'], ['smart1', 'Movie night']].map(([climateRef, name]) => ({ climateRef, name }));

export function ecobeeCloud({ step = '', key = 'KEY-1234567890' } = {}) {
  const s = {
    step, code: '246810', email: 'alex@example.com', password: 'open sesame', key, approved: false, status: 200, refuse: false, posts: [], visits: [], renewals: 0, access: 'A1', token: 'R1', expires: 3600,
    list: [
      { identifier: '311', name: 'Upstairs', modelNumber: 'nikeSmart', settings: { hvacMode: 'auto', heatStages: 1, coolStages: 1, heatCoolMinDelta: 50, autoHeatCoolFeatureEnabled: true, holdAction: 'useEndTime4hour', heatRangeHigh: 790, heatRangeLow: 450, coolRangeHigh: 920, coolRangeLow: 650 },
        runtime: { connected: true, actualTemperature: 712, actualHumidity: 41, desiredHeat: 680, desiredCool: 750, desiredFanMode: 'auto' }, program: { currentClimateRef: 'smart1', climates }, events: [],
        remoteSensors: [{ id: 'ei:0', name: 'Upstairs', type: 'thermostat', capability: [cap('temperature', '712'), cap('humidity', '41'), cap('occupancy', 'true')] }, { id: 'rs:100', name: 'Bedroom', type: 'ecobee3_remote_sensor', capability: [cap('temperature', '698'), cap('occupancy', 'false')] }, { id: 'rs:101', name: 'Attic', type: 'ecobee3_remote_sensor', capability: [cap('temperature', 'unknown'), cap('occupancy', 'unknown')] }] },
      { identifier: 312, name: 'Cabin', modelNumber: 'aNewOne', settings: { hvacMode: 'auxHeatOnly', heatStages: 1, coolStages: 0, holdAction: 'nextPeriod' }, runtime: { connected: false, actualTemperature: 600, desiredHeat: 620, desiredCool: 800, desiredFanMode: 'on' }, program: { currentClimateRef: 'home', climates }, events: [{ type: 'vacation', name: 'Ski trip', running: true }], remoteSensors: [] },
    ],
  };
  let challenge;
  const say = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const page = (status = 200) => new Response('<html></html>', { status });
  const send = (to, cookie) => new Response(null, { status: 302, headers: { Location: to, ...(cookie && { 'Set-Cookie': cookie }) } });
  const tokens = () => { s.renewals += 1; s.access = `A${s.renewals + 1}`; s.token = `R${s.renewals + 1}`; return say({ access_token: s.access, refresh_token: s.token, expires_in: s.expires }); };

  const login = (url, method, data, cookie) => {
    const { pathname: path, searchParams: q } = url;
    if (path === '/oauth/token') {
      if (data.grant_type === 'refresh_token') return data.refresh_token === s.token ? tokens() : say({ error: 'invalid_grant' }, 400);
      return data.code === 'THE-CODE' && createHash('sha256').update(data.code_verifier).digest('base64url') === challenge ? tokens() : say({ error: 'invalid_grant' }, 403);
    }
    if (path === '/authorize') { challenge = q.get('code_challenge'); return send('/u/login/identifier?state=S1', 'session=abc; Path=/; HttpOnly'); }
    if (!/session=abc/.test(cookie ?? '')) return page(400);
    const done = () => send('/authorize/resume?state=S9');
    if (path === '/authorize/resume') return send(s.step && !s.passed ? `/u/${s.step}?state=S3` : 'https://www.ecobee.com/home/authCallback?code=THE-CODE');
    if (method === 'GET') return page();
    if (path === '/u/login/identifier') return data.state === 'S1' && data.username === s.email ? send('/u/login/password?state=S2') : page(400);
    if (path === '/u/login/password') return data.state === 'S2' && data.password === s.password ? done() : page(400);
    if (path.startsWith('/u/mfa-') && data.code === s.code) { s.passed = true; return done(); }
    return path.includes('otp') ? send(`${path}?state=S3`) : page(400); // the two kinds say no in different ways
  };

  const api = (url, method, headers, body) => {
    const q = Object.fromEntries(url.searchParams);
    if (url.pathname === '/authorize') return q.client_id === s.key ? say({ ecobeePin: 'ABCD-EFGH', code: 'K1', expires_in: 9 }) : say({ error: 'invalid_client' }, 400);
    if (url.pathname === '/token') {
      if (q.grant_type === 'refresh_token') return q.refresh_token === s.token && q.client_id === s.key ? tokens() : say({ error: 'invalid_grant' }, 400);
      return s.approved ? tokens() : say({ error: 'authorization_pending' }, 401);
    }
    if (headers.Authorization !== `Bearer ${s.access}`) return say({ status: { code: 14, message: 'Authentication token has expired.' } }, 500);
    if (s.status !== 200) return say({}, s.status);
    if (method === 'GET') return JSON.parse(q.json).selection.includeSensors ? say({ thermostatList: s.list, status: { code: 0, message: '' } }) : say({}, 500);
    const { selection, ...change } = JSON.parse(body);
    const t = s.list.find((x) => String(x.identifier) === selection.selectionMatch);
    if (s.refuse || !t) return say({ status: { code: 9, message: 'Invalid' } }, 500);
    s.posts.push(change.functions ? [change.functions[0].type, change.functions[0].params] : change.thermostat.settings);
    if (change.thermostat) Object.assign(t.settings, change.thermostat.settings);
    for (const { type, params: p } of change.functions ?? []) {
      if (type === 'resumeProgram') t.events = [];
      else { t.events = [{ type: 'hold', running: true, holdClimateRef: p.holdClimateRef ?? '' }]; if (p.fan) t.runtime.desiredFanMode = p.fan; if (p.heatHoldTemp) Object.assign(t.runtime, { desiredHeat: p.heatHoldTemp, desiredCool: p.coolHoldTemp }); }
    }
    return say({ status: { code: 0, message: '' } });
  };

  const real = globalThis.fetch;
  globalThis.fetch = async (where, { method = 'GET', headers = {}, body, redirect } = {}) => {
    const url = new URL(where);
    if (redirect !== 'manual') throw new Error('Would follow links by itself');
    s.visits.push(url.origin);
    if (url.origin === LOGIN) return login(url, method, Object.fromEntries(new URLSearchParams(body)), headers.Cookie);
    if (url.origin === API) return api(url, method, headers, body);
    throw new Error(`Not ecobee: ${url.origin}`);
  };
  return { state: s, close() { globalThis.fetch = real; } };
}
