// Simulated robot vacuums, and the computers behind them.
import { createHash } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import tls from 'node:tls';
import { Aedes } from 'aedes';
import { makeOwn } from '../server/lib/certificate.js';
import { mailbox, pack, prove, unpack } from '../server/lib/roborock.js';
import { site } from './fake-lights.js';

const listen = (server) => new Promise((r) => { server.listen(0, () => r(server.address().port)); });

/** A Roomba. Someone holds its Home button with `held`, and some never tell their password. */
export async function roomba({ held = true, cloudOnly = false } = {}) {
  const s = { got: [] };
  const broker = await Aedes.createBroker({ authenticate: (c, user, pass, done) => done(null, c.id === 'B1' && user === 'B1' && String(pass) === ':1:secret'), authorizePublish: (c, p, done) => done(null) });
  // It tells whoever is connected, without being asked.
  s.tell = (reported) => s.app.publish({ topic: '$aws/things/B1/shadow/update', payload: JSON.stringify({ state: { reported } }), qos: 0 }, () => {});
  broker.on('client', (c) => { s.app = c; setTimeout(() => c.publish({ topic: 'wifistat', payload: JSON.stringify({ state: { reported: { batPct: 91, bin: { present: true, full: false }, cleanMissionStatus: { cycle: 'none', phase: 'charge', error: 0 } } } }), qos: 0 }, () => {}), 20); });
  broker.on('publish', (p, c) => { if (c && p.topic === 'cmd') s.got.push(JSON.parse(String(p.payload)).command); });
  const server = tls.createServer(makeOwn('Roomba'), (socket) => {
    socket.on('error', () => {});
    socket.once('data', (d) => {
      if (d[0] !== 0xf0) { socket.pause(); broker.handle(socket); socket.unshift(d); socket.resume(); return; }
      if (!held) { socket.end(); return; }
      if (cloudOnly) { socket.write(Buffer.from('f005efcc3b2903', 'hex')); return; }
      const key = Buffer.from(':1:secret\0');
      const all = Buffer.concat([Buffer.from([0xf0, key.length + 5, 0xef, 0xcc, 0x3b, 0x29, 0]), key]);
      socket.write(all.subarray(0, 2));
      setTimeout(() => socket.write(all.subarray(2)), 5);
    });
  });
  const port = await listen(server);
  const finder = dgram.createSocket('udp4');
  finder.on('message', (m, from) => { if (String(m) === 'irobotmcs') finder.send(JSON.stringify({ hostname: 'iRobot-B1', robotname: 'Dusty', sku: 'i755840' }), from.port, from.address); });
  await new Promise((r) => { finder.bind(0, r); });
  return { port, findPort: finder.address().port, state: s, close: () => { broker.close(); server.close(); finder.close(); } };
}

export async function valetudo() {
  const s = { got: [], status: { value: 'docked', flag: 'none' } };
  const device = await site(({ method, path, body }) => {
    const at = path.replace('/api/v2/', '');
    if (method === 'PUT') { s.got.push([at.split('capabilities/')[1], body.action ?? body.name, body.segment_ids]); return [200, 'OK']; }
    return [200, {
      robot: { manufacturer: 'Dreame', modelName: 'L10S Ultra' }, valetudo: { systemId: 'abc' }, 'robot/capabilities': ['BasicControlCapability', 'FanSpeedControlCapability', 'MapSegmentationCapability', 'LocateCapability'],
      'robot/capabilities/FanSpeedControlCapability/presets': ['low', 'max'], 'robot/capabilities/MapSegmentationCapability': [{ id: '3', name: 'Kitchen' }, { id: '4' }],
      'robot/state/attributes': [{ __class: 'StatusStateAttribute', ...s.status }, { __class: 'BatteryStateAttribute', level: 77, flag: 'charging' }, { __class: 'PresetSelectionStateAttribute', type: 'fan_speed', value: 'low' }],
    }[at]];
  });
  return { ...device, state: s };
}

/** Roborock's computers, and one robot that talks through them. */
export async function roborock() {
  const keys = { u: 'u1', s: 's1', h: 'h1', k: 'k1' };
  const s = { got: [], status: { state: 8, battery: 100, error_code: 0, fan_power: 102, in_cleaning: 0 }, sent: 0 };
  const me = mailbox(keys);
  const broker = await Aedes.createBroker({ authenticate: (c, user, pass, done) => done(null, user === me.username && String(pass) === me.password) });
  const say = (dps) => broker.publish({ topic: `rr/m/o/u1/${me.username}/d1`, payload: pack('localkey12345678', 102, JSON.stringify({ dps, t: 1 })), qos: 0 }, () => {});
  s.news = (dps) => say(dps);
  broker.on('publish', (p, c) => {
    if (!c || p.topic !== `rr/m/i/u1/${me.username}/d1`) return;
    const [m] = unpack('localkey12345678', p.payload);
    const { id, method, params } = JSON.parse(JSON.parse(String(m.payload)).dps[101]);
    const result = { get_status: [s.status], get_room_mapping: [[16, '900'], [17, '901']] }[method] ?? ['ok'];
    if (!method.startsWith('get')) s.got.push([method, ...params]);
    say({ 102: JSON.stringify({ id, result }) });
  });
  const server = net.createServer(broker.handle);
  const port = await listen(server);
  s.answer = (url, { method, form, headers }) => {
    const u = new URL(url);
    const eu = u.hostname === 'euiot.roborock.com';
    if (u.pathname === '/api/v1/getUrlByEmail') return { code: 200, data: eu && u.searchParams.get('email') === 'a@b.c' ? { url: 'https://euiot.roborock.com', country: 'DE', countrycode: '49' } : { url: '', country: null, countrycode: null } };
    if (!eu && u.hostname !== 'api-eu.roborock.com') return [404, {}];
    if (u.pathname === '/api/v4/email/code/send') { s.sent += 1; return { code: 200 }; }
    if (u.pathname === '/api/v3/key/sign') return method === 'POST' ? { code: 200, data: { k: `signed-${u.searchParams.get('s')}` } } : [405, {}];
    if (u.pathname === '/api/v3/app/agreement/latest') return { code: 200, data: { majorVersion: 15, minorVersion: 1 } };
    if (u.pathname === '/api/v4/auth/email/login/code') {
      if (headers['x-mercy-k'] !== `signed-${headers['x-mercy-ks']}` || form.majorVersion !== '15') return { code: 3006 };
      return form.code === '123456' && form.countryCode === '49' ? { code: 200, data: { token: 'tok', rriot: { ...keys, r: { a: 'https://api-eu.roborock.com', m: `tcp://127.0.0.1:${port}` } } } } : { code: 2018 };
    }
    if (u.pathname === '/api/v1/getHomeDetail') return headers.authorization === 'tok' ? { code: 200, data: { rrHomeId: 5 } } : { code: 2010 };
    const [, time, nonce] = /ts="(\d+)",nonce="([^"]+)"/.exec(headers.authorization ?? '') ?? [];
    if (headers.authorization !== prove(keys, u.pathname, Number(time), nonce)) return [401, {}];
    return { success: true, result: { devices: [{ duid: 'd1', name: 'Rocky', localKey: 'localkey12345678', productId: 'p', pv: '1.0' }, { duid: 'd2', name: 'Washer', localKey: 'x', productId: 'w', pv: 'A01' }], products: [{ id: 'p', name: 'Roborock S7', category: 'robot.vacuum.cleaner' }, { id: 'w', category: 'roborock.wm' }], rooms: [{ id: 900, name: 'Kitchen' }, { id: 901, name: 'Hall' }] } };
  };
  return { state: s, close: () => { broker.close(); server.close(); } };
}

/** `older` robots only know the first way to say "clean". */
export function ecovacs({ older = false } = {}) {
  const md5 = (t) => createHash('md5').update(t).digest('hex');
  const s = { got: [], tokens: 0, clean: { state: 'idle' }, charging: 1, error: [0] };
  const fair = (q, more, key, secret) => { const { authSign, authAppkey, ...rest } = q; const all = { ...rest, ...more }; return authAppkey === key && authSign === md5(key + Object.keys(all).sort().map((k) => `${k}=${all[k]}`).join('') + secret); };
  s.answer = (url, { json }) => {
    const u = new URL(url);
    const q = Object.fromEntries(u.searchParams);
    if (u.hostname === 'gl-uk-api.ecovacs.com') {
      const [, , , country, lang, deviceId, appCode, appVersion, channel, deviceType] = u.pathname.split('/');
      if (!fair(q, { country, lang, deviceId, appCode, appVersion, channel, deviceType }, '1520391301804', '6c319b2a5cd3e66e39159c2e28f2fce9')) return { code: '9' };
      return q.password === md5('right') ? { code: '0000', data: { uid: 'long', accessToken: 'at' } } : { code: '1010' };
    }
    if (u.hostname === 'gl-uk-openapi.ecovacs.com') return fair(q, { openId: 'global' }, '1520391491841', '77ef58ce3afbe337da74aa8c5ab963a9') ? { code: '0000', data: { authCode: 'code' } } : { code: '9' };
    if (u.hostname !== 'portal-eu.ecouser.net') return [404, {}];
    if (json.todo === 'loginByItToken') { s.tokens += 1; return json.token === 'code' && json.country === 'UK' ? { result: 'ok', userId: 'short', token: `t${s.tokens}`, last: 604800000 } : { result: 'fail', errno: 1 }; }
    if (json.auth.token !== `t${s.tokens}` || json.auth.userid !== 'short') return { ret: 'fail', errno: 3 };
    if (json.todo === 'GetDeviceList') return { devices: [{ did: 'r1', class: 'abc', resource: 'res', nick: 'Deebs', deviceName: 'DEEBOT T20', company: 'eco-ng' }, { did: 'r2', company: 'eco-legacy' }] };
    if (json.todo) return { devices: [] };
    const ok = (data) => ({ ret: 'ok', resp: { body: { code: 0, msg: 'ok', data } } });
    if (older && json.cmdName.endsWith('_V2')) return { ret: 'fail', errno: 500, debug: 'wait for response timed out' };
    const said = { getCleanInfo: s.clean, getCleanInfo_V2: s.clean, getChargeState: { isCharging: s.charging }, getBattery: { value: 64 }, getSpeed: { speed: 0 }, getError: { code: s.error } }[json.cmdName];
    if (!said) s.got.push([json.cmdName, json.payload.body.data]);
    return ok(said ?? {});
  };
  return s;
}
