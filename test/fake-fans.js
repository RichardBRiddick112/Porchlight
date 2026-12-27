// Simulated fans and purifiers, and the computers behind them.
import { createHash } from 'node:crypto';
import net from 'node:net';
import { Aedes } from 'aedes';
import { WebSocketServer } from 'ws';

export async function dyson({ model = '438', older = false } = {}) {
  const s = older ? { fmod: 'FAN', fnsp: '0004', oson: 'OFF', nmod: 'OFF' } : { fpwr: 'OFF', auto: 'OFF', fnsp: '0004', oson: 'OIOF', nmod: 'OFF', hmod: 'OFF', hmax: '2941' };
  const got = [];
  const broker = await Aedes.createBroker({ authenticate: (c, user, pass, done) => (user === 'AB1-EU-ABC1234D' && String(pass) === createHash('sha512').update('sticker').digest('base64') ? done(null, true) : done(Object.assign(new Error('no'), { returnCode: 4 }), false)) });
  const base = `${model}/AB1-EU-ABC1234D`;
  const say = (m) => broker.publish({ topic: `${base}/status/current`, payload: JSON.stringify(m), qos: 0 }, () => {});
  broker.on('publish', (p) => {
    if (p.topic !== `${base}/command`) return;
    const m = JSON.parse(p.payload);
    if (m.msg === 'REQUEST-CURRENT-STATE') say({ msg: 'CURRENT-STATE', 'product-state': s });
    if (m.msg.startsWith('REQUEST-PRODUCT')) say({ msg: 'ENVIRONMENTAL-CURRENT-SENSOR-DATA', data: { tact: '2951', hact: '0044', pm25: '0007', p25r: '0009' } });
    if (m.msg === 'STATE-SET') { got.push(m.data); const before = { ...s }; Object.assign(s, m.data); say({ msg: 'STATE-CHANGE', 'product-state': Object.fromEntries(Object.keys(s).map((k) => [k, [before[k], s[k]]])) }); }
  });
  const server = net.createServer(broker.handle);
  await new Promise((r) => { server.listen(0, r); });
  return { port: server.address().port, state: s, got, close: () => { broker.close(); server.close(); } };
}

export function vesync() {
  const s = { token: 0, got: [], core: { enabled: false, level: 2, mode: 'manual', air_quality_value: 5 }, tower: { powerSwitch: 1, workMode: 'normal', manualSpeedLevel: 6, oscillationSwitch: 0 } };
  s.answer = (url, { json }) => {
    if (url.includes('authByPWDOrOTM')) return json.password === createHash('md5').update('right').digest('hex') ? { code: 0, result: { accountID: '9', authorizeCode: 'x' } } : { code: -11201022, msg: 'password incorrect' };
    if (url.includes('loginByAuthorizeCode')) {
      if (!json.bizToken && !url.includes('.eu/')) return { code: -11260022, msg: 'login trigger cross region error.', result: { bizToken: 'b', countryCode: 'DE', currentRegion: 'EU' } };
      s.token += 1;
      return { code: 0, result: { token: `t${s.token}`, accountID: '9', countryCode: 'DE' } };
    }
    if (json.token !== `t${s.token}`) return { code: -11001000, msg: 'token expired' };
    if (url.endsWith('/devices')) return { code: 0, result: { list: [{ cid: 'c1', deviceName: 'Nursery', deviceType: 'Core300S', configModule: 'm' }, { cid: 'c2', deviceName: 'Tower', deviceType: 'LTF-F422S-WUSR', configModule: 'm' }, { cid: 'c3', deviceName: 'Fryer', deviceType: 'CS158-AF' }] } };
    const it = json.cid === 'c1' ? s.core : s.tower;
    const { method, data } = json.payload;
    if (method.startsWith('get')) return { code: 0, result: { code: 0, result: it } };
    s.got.push([method, data]);
    for (const k of ['enabled', 'level', 'mode', 'powerSwitch', 'manualSpeedLevel', 'workMode', 'oscillationSwitch']) if (k in data) it[k] = data[k];
    return { code: 0, result: { code: 0, result: {} } };
  };
  return s;
}

/** Commands go over a line of their own. */
export async function dreo() {
  const s = { token: 0, got: [], fan: { poweron: true, windlevel: 3, shakehorizon: false, temperature: 68, connected: true }, ceiling: { poweron: false, fanon: true, lighton: true, windlevel: 6, brightness: 40 } };
  const wss = new WebSocketServer({ port: 0, verifyClient: ({ req }, done) => done(req.url.includes(`accessToken=t${s.token}&`), 401) });
  await new Promise((r) => { wss.once('listening', r); });
  wss.on('connection', (ws) => ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.method !== 'control') return; s.got.push(m.params); Object.assign(m.devicesn === 'a' ? s.fan : s.ceiling, m.params); ws.send(JSON.stringify({ devicesn: m.devicesn, method: 'control-report', reported: m.params })); }));
  s.tell = (m) => { for (const c of wss.clients) c.send(JSON.stringify(m)); };
  s.answer = (url, { json, headers }) => {
    if (url.includes('/oauth/login')) {
      if (json.password !== createHash('md5').update('right').digest('hex')) return { code: 100205 };
      if (url.includes('-us.')) return { code: 0, data: { region: 'EU', access_token: 'wrong' } };
      s.token += 1;
      return { code: 0, data: { region: 'EU', access_token: `t${s.token}` } };
    }
    if (headers.authorization !== `Bearer t${s.token}`) return [401, {}];
    const speed = (high) => ({ control: [{ type: 'Mode' }, { type: 'Speed', items: [{ value: 1 }, { value: high }] }] });
    if (url.includes('/device/list')) return { code: 0, data: { list: [{ deviceSn: 'a', deviceName: 'Tower', model: 'DR-HTF008S', controlsConf: speed(5) }, { deviceSn: 'b', deviceName: 'Patio', model: 'DR-HCF001S', controlsConf: speed(12) }, { deviceSn: 'c', deviceName: 'Mist', model: 'DR-HHM001S' }] } };
    return { code: 0, data: { mixed: Object.fromEntries(Object.entries(url.includes('deviceSn=a') ? s.fan : s.ceiling).map(([k, state]) => [k, { state, timestamp: 1 }])) } };
  };
  s.socket = `ws://127.0.0.1:${wss.address().port}/websocket`;
  s.close = () => { for (const c of wss.clients) c.terminate(); wss.close(); };
  return s;
}
