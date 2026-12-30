// Simulated hubs: HomeKit accessories, Z-Wave JS, Harmony, FRITZ!Box, IKEA and Broadlink.
import { createCipheriv, createDecipheriv, createHash } from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import { WebSocketServer } from 'ws';
import { ecobee } from './fake-ecobee.js';
import { makeOwn } from '../server/lib/certificate.js';
import { site, udp } from './fake-lights.js';

const c = (iid, type, value, perms = ['pr', 'pw', 'ev'], more = {}) => ({ iid, type, value, perms, ...more });
const about = (name, model) => ({ iid: 1, type: '3E', characteristics: [c(2, '23', name, ['pr']), c(3, '21', model, ['pr'])] });
export async function homekit() {
  const fake = await ecobee({ model: 'Bridge', kind: 2 });
  fake.state.home = [
    { aid: 1, services: [about('Bridge', 'Hub'), { iid: 4, type: 'A2', characteristics: [] }] },
    { aid: 2, services: [about('Strip', 'Four plugs'), { iid: 100, type: '47', characteristics: [c(101, '25', false), c(102, '23', 'Left', ['pr'])] }, { iid: 110, type: '47', characteristics: [c(111, '25', true), c(112, '23', 'Right', ['pr'])] }] },
    { aid: 3, services: [about('Lamp', 'Bulb'), { iid: 100, type: '43', characteristics: [c(121, '25', true), c(122, '8', 60), c(123, 'CE', 250, undefined, { minValue: 140, maxValue: 500 }), c(124, '13', 0), c(125, '2F', 0)] }] },
    { aid: 4, services: [about('Garage', 'Opener'), { iid: 100, type: '41', characteristics: [c(131, 'E', 1, ['pr', 'ev']), c(132, '32', 1), c(133, '24', false, ['pr', 'ev'])] }] },
    { aid: 5, services: [about('Front door', 'Lock'), { iid: 100, type: '45', characteristics: [c(141, '1D', 1, ['pr', 'ev']), c(142, '1E', 1)] }, { iid: 150, type: '96', characteristics: [c(151, '68', 44, ['pr'])] }] },
    { aid: 6, services: [about('Shade', 'Blind'), { iid: 100, type: '8C', characteristics: [c(161, '6D', 30, ['pr', 'ev']), c(162, '7C', 30)] }] },
    { aid: 7, services: [about('Hall', 'Multi'), { iid: 100, type: '8A', characteristics: [c(171, '11', 20.44, ['pr', 'ev'])] }, { iid: 104, type: '82', characteristics: [c(172, '10', 51, ['pr', 'ev'])] }, { iid: 106, type: '83', characteristics: [c(173, '70', 0, ['pr', 'ev'])] }] },
  ];
  return fake;
}

/** An Aqara hub. Its services are in the order and with the limits that the real Hub E1, its contact sensor and a wireless button have, and the rest is made to match. */
export async function aqara() {
  const fake = await ecobee({ model: 'Aqara-Hub-E1-00A0', kind: 2, code: '031-45-154' });
  const seen = ['pr', 'ev'];
  const battery = (iid, value = 100) => ({ iid: 5, type: '96', characteristics: [c(iid, '68', value, seen), c(iid + 1, '79', 0, seen)] });
  const button = (iid, value, n) => ({ iid, type: '89', characteristics: [c(iid + 1, '23', 'Programmable Switch', ['pr']), c(iid + 2, '73', null, seen, { minValue: 0, maxValue: 2, 'valid-values': value }), c(iid + 3, 'CB', n, ['pr'])] });
  fake.state.lost = new Set();
  fake.state.home = [
    { aid: 1, services: [about('Aqara-Hub-E1-00A0', 'HE1-G01'), { iid: 9, type: 'A2', characteristics: [] },
      { iid: 16, type: '7E', characteristics: [c(1602, '23', 'Security System', ['pr']), c(1603, '66', 3, seen, { 'valid-values': [0, 1, 2, 3, 4] }), c(1604, '67', 3, undefined, { 'valid-values': [0, 1, 2, 3] })] },
      { iid: 17, type: '9715BF53-AB63-4449-8DC7-2785D617390A', characteristics: [c(1702, '23', 'Gateway', ['pr']), c(1703, 'B1C09E4C-E202-4827-B863-B0F32F727CFF', 0)] }] },
    { aid: 33, services: [about('Contact Sensor', 'AS006'), { iid: 4, type: '80', characteristics: [c(3301, '23', 'Contact Sensor', ['pr']), c(3302, '6A', 0, seen)] }, battery(3305, 90)] },
    { aid: 34, services: [about('Programmable Switch', 'AR004'), button(3400, [0, 1, 2], 1), battery(3405)] },
    { aid: 35, services: [about('Remote', 'WXKG'), button(3510, [0], 1), button(3520, [0], 2), battery(3505)] },
    { aid: 36, services: [about('Presence Sensor', 'PS-S02D'), ...['Everywhere', 'Sofa', 'Desk'].map((name, i) => ({ iid: 10 + i, type: '86', characteristics: [c(3610 + i, '23', name, ['pr']), c(3620 + i, '71', i === 1 ? 1 : 0, seen)] })), { iid: 20, type: '84', characteristics: [c(3630, '6B', 312.04, seen)] }] },
    { aid: 37, services: [about('Air Monitor', 'AAQS-S01'), { iid: 4, type: '8D', characteristics: [c(3701, '95', 2, seen)] }, { iid: 5, type: '8A', characteristics: [c(3702, '11', 21, seen)] }] },
  ];
  return fake;
}

/** A Broadlink that gives a key of its own and understands nothing without it. */
export async function broadlink({ type = 0x51da, locked = false } = {}) {
  const s = { sent: [], learned: null, learning: false, key: Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex') };
  const iv = Buffer.from('562e17996d093d28ddb3ba695a2e6f58', 'hex');
  const first = Buffer.from('097628343fe99e23765c1513accf8b02', 'hex');
  const run = (make, key, data) => { const c = make('aes-128-cbc', key, iv).setAutoPadding(false); return Buffer.concat([c.update(data), c.final()]); };
  const sum = (b) => b.reduce((a, x) => a + x, 0xbeaf) & 0xffff;
  const newer = type > 0x3000;
  const device = await udp((m) => {
    if (m.length === 0x30) { const a = Buffer.alloc(0x80); a.writeUInt16LE(type, 0x34); Buffer.from('a1b2c3d4e5f6', 'hex').copy(a, 0x3a); a.write('Den remote', 0x40); a[0x7f] = locked ? 1 : 0; return a; }
    const claimed = m.readUInt16LE(0x20);
    const bare = Buffer.from(m);
    bare.writeUInt16LE(0, 0x20);
    if (sum(bare) !== claimed) return null;
    const reply = (key, body, error = 0) => { const h = Buffer.alloc(0x38); h.writeUInt16LE(error, 0x22); return Buffer.concat([h, run(createCipheriv, key, Buffer.concat([body, Buffer.alloc((16 - body.length % 16) % 16)]))]); };
    if (m.readUInt16LE(0x26) === 0x65) { const id = Buffer.alloc(4); id.writeUInt32LE(7); return reply(first, Buffer.concat([id, s.key])); }
    const body = run(createDecipheriv, s.key, m.subarray(0x38));
    if (m.readUInt32LE(0x30) !== 7 || sum(body) !== m.readUInt16LE(0x34)) return reply(s.key, Buffer.alloc(16), 0xfff9);
    const [command, data] = newer ? [body.readUInt32LE(2), body.subarray(6, body.readUInt16LE(0) + 2)] : [body.readUInt32LE(0), body.subarray(4)];
    const say = (d) => { const h = Buffer.alloc(newer ? 6 : 4); if (newer) h.writeUInt16LE(d.length + 4, 0); return reply(s.key, Buffer.concat([h, d])); };
    if (command === 2) s.sent.push(data.subarray(0, 4 + data.readUInt16LE(2)));
    if (command === 3) s.learning = true;
    if (command === 4) return s.learned ? say(s.learned) : reply(s.key, Buffer.alloc(16), 0xfffb);
    return say(Buffer.alloc(0));
  });
  return { ...device, state: s };
}

/** A Harmony Hub with two activities, a TV and an amplifier. */
export async function harmony() {
  const s = { got: [], now: '-1', config: { activity: [{ id: '-1', label: 'PowerOff' }, { id: '222', label: 'Music', activityOrder: 1 }, { id: '111', label: 'Watch TV', activityOrder: 0 }], device: [{ id: '5', label: 'LG TV', type: 'Television', manufacturer: 'LG', model: 'OLED', controlGroup: [{ name: 'NavigationBasic', function: ['DirectionUp', 'Select'].map((c2) => ({ action: `{"command":"${c2}","type":"IRCommand","deviceId":"5"}`, name: c2, label: c2 })) }, { name: 'Misc', function: [{ action: '{"command":"InputHdmi1","type":"IRCommand","deviceId":"5"}', name: 'InputHdmi1', label: 'HDMI 1' }] }] }, { id: '6', label: 'Nothing', controlGroup: [] }] } };
  const server = http.createServer((req, res) => { req.resume(); res.end(req.headers.origin === 'http://sl.dhg.myharmony.com' ? JSON.stringify({ code: 200, data: { activeRemoteId: 987, discoveryServer: 'https://svcs.myharmony.com/Discovery/Discovery.svc' } }) : '{}'); });
  const wss = new WebSocketServer({ server, verifyClient: ({ req }) => req.url === '/?domain=svcs.myharmony.com&hubId=987' });
  s.tell = (m) => { for (const x of wss.clients) x.send(JSON.stringify(m)); };
  wss.on('connection', (ws) => ws.on('message', (raw) => {
    const { hbus } = JSON.parse(raw);
    const say = (data) => ws.send(JSON.stringify({ cmd: hbus.cmd, code: 200, id: hbus.id, msg: 'OK', data }));
    const what = hbus.cmd.split('?')[1];
    if (what === 'config') say(s.config);
    if (what === 'getCurrentActivity') say({ result: s.now });
    if (what === 'holdAction') s.got.push([hbus.params.status, JSON.parse(hbus.params.action.replaceAll('::', ':'))]);
    if (what === 'runactivity') { s.got.push(hbus.params.activityId); s.now = hbus.params.activityId; s.tell({ type: 'harmony.engine?startActivityFinished', data: { activityId: s.now, errorCode: '200' } }); }
  }));
  await new Promise((r) => { server.listen(0, r); });
  return { port: server.address().port, state: s, close: () => { for (const x of wss.clients) x.terminate(); server.close(); } };
}

/** `old` asks its question the way boxes did before FRITZ!OS 7.24. */
export async function fritz({ old = false } = {}) {
  const s = { got: [], sid: 0, wants: 42 };
  const challenge = old ? '1234567z' : '2$1000$0102$500$0a0b';
  // Worked out separately, for the password “pässword”.
  const answer = old ? '1234567z-581c451017489bfb430caf451208f024' : '0a0b$f58d50f86242c12d3b803c28222e9021a6209dce48ba6afe3f6b74260ffd5cec';
  const xml = () => `<?xml version="1.0"?><devicelist version="1">
    <device identifier="08761 0000434" id="17" functionbitmask="35712" fwversion="04.16" manufacturer="AVM" productname="FRITZ!DECT 200"><present>1</present><name>Heater plug</name><switch><state>1</state><mode>manuell</mode></switch><simpleonoff><state>1</state></simpleonoff><temperature><celsius>215</celsius><offset>0</offset></temperature></device>
    <device identifier="09995 0000001" id="18" functionbitmask="320" manufacturer="AVM" productname="FRITZ!DECT 301"><present>1</present><name>Bath &amp; hall</name><battery>70</battery><temperature><celsius>205</celsius></temperature><hkr><tist>41</tist><tsoll>${s.wants}</tsoll><absenk>32</absenk><komfort>44</komfort><windowopenactiv>0</windowopenactiv></hkr></device>
    <device identifier="13077 0000002" id="19" functionbitmask="237572" manufacturer="AVM" productname="FRITZ!DECT 500"><present>1</present><name>Lamp</name><simpleonoff><state>1</state></simpleonoff><levelcontrol><level>128</level><levelpercentage>50</levelpercentage></levelcontrol><colorcontrol supported_modes="5" current_mode="1" fullcolorsupport="1" mapped="0"><hue>120</hue><saturation>255</saturation><unmapped_hue>121</unmapped_hue><unmapped_saturation>255</unmapped_saturation><temperature></temperature></colorcontrol></device>
    <device identifier="14276 1" id="20" functionbitmask="335888" manufacturer="0x37c4" productname="Rollotron"><present>1</present><name>Shutter</name><blind><mode>manuell</mode></blind><levelcontrol><level>51</level><levelpercentage>20</levelpercentage></levelcontrol></device>
    <device identifier="11324 1" id="21" functionbitmask="8208" manufacturer="0x0feb" productname="HAN-FUN"><present>0</present><name>Window</name><alert><state></state></alert></device></devicelist>`;
  const device = await site(({ path }) => {
    const u = new URL(path.replaceAll(' ', '%20'), 'http://x');
    const q = Object.fromEntries(u.searchParams);
    if (u.pathname === '/login_sid.lua') {
      if (q.username === 'app' && q.response === answer) s.sid += 1; else if (q.username) return [200, `<SessionInfo><SID>0000000000000000</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`];
      return [200, `<SessionInfo><SID>${q.username ? `sid${s.sid}` : '0000000000000000'}</SID><Challenge>${challenge}</Challenge><BlockTime>0</BlockTime></SessionInfo>`];
    }
    if (q.sid !== `sid${s.sid}`) return [403, ''];
    if (q.switchcmd === 'getdevicelistinfos') return [200, xml()];
    const { switchcmd, sid, ain, ...rest } = q;
    s.got.push([ain, switchcmd, rest]);
    return [200, '1\n'];
  });
  return { ...device, state: s };
}

/** A DIRIGERA hub. `pressed` says when its button is pressed: after so many tries. */
export async function ikea({ pressed = 1 } = {}) {
  const s = { got: [], tries: 0, challenge: '', list: [
    { id: 'gw', deviceType: 'gateway', attributes: { customName: 'Our hub', serialNumber: 'SN1' } },
    { id: 'l', deviceType: 'light', isReachable: true, room: { name: 'Den' }, attributes: { customName: 'Shelf', model: 'TRADFRI bulb', isOn: true, lightLevel: 40, colorTemperature: 2700, colorTemperatureMin: 6536, colorTemperatureMax: 2202, colorHue: 20, colorSaturation: 0.5, colorMode: 'temperature' }, capabilities: { canReceive: ['isOn', 'lightLevel', 'colorTemperature', 'colorHue', 'colorSaturation'] } },
    { id: 'b', deviceType: 'blinds', isReachable: true, attributes: { customName: 'Blind', blindsCurrentLevel: 30, batteryPercentage: 60 }, capabilities: { canReceive: [] } },
    { id: 'p', deviceType: 'airPurifier', isReachable: true, attributes: { customName: 'Purifier', fanMode: 'auto', motorState: 15 } },
    { id: 'd', deviceType: 'openCloseSensor', isReachable: false, attributes: { customName: 'Window', isOpen: false } },
    { id: 'r', deviceType: 'lightController', isReachable: true, attributes: { customName: 'Remote' } },
  ] };
  const server = https.createServer(makeOwn('hub'), (req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', () => {
      const u = new URL(req.url, 'https://x');
      const say = (status, body) => { res.statusCode = status; res.end(JSON.stringify(body)); };
      if (u.pathname === '/v1/oauth/authorize') { s.challenge = u.searchParams.get('code_challenge'); return say(200, { code: 'c1' }); }
      if (u.pathname === '/v1/oauth/token') { const f = new URLSearchParams(text); s.tries += 1; return s.tries > pressed && createHash('sha256').update(f.get('code_verifier')).digest('base64url') === s.challenge ? say(200, { access_token: 'tok' }) : say(403, { error: 'Button not pressed' }); }
      if (req.headers.authorization !== 'Bearer tok') return say(401, {});
      if (req.method === 'PATCH') { s.got.push([u.pathname.split('/').at(-1), JSON.parse(text)[0].attributes]); res.statusCode = 202; return res.end(); }
      return say(200, s.list);
    });
  });
  const wss = new WebSocketServer({ server, verifyClient: ({ req }) => req.headers.authorization === 'Bearer tok' });
  s.tell = (m) => { for (const x of wss.clients) x.send(JSON.stringify(m)); };
  await new Promise((r) => { server.listen(0, r); });
  return { port: server.address().port, state: s, close: () => { for (const x of wss.clients) x.terminate(); server.close(); } };
}

/** A Z-Wave JS server with one of everything. */
export async function zwave() {
  const v = (commandClass, property, value, more = {}) => ({ commandClass, endpoint: 0, property, value, metadata: {}, ...more });
  const s = { got: [], schema: 0, status: 255, nodes: [
    { nodeId: 1, isControllerNode: true, values: [] },
    { nodeId: 2, name: 'Dimmer', location: 'Hall', status: 4, deviceConfig: { manufacturer: 'Zooz', label: 'ZEN72' }, deviceClass: { generic: { key: 17 }, specific: { key: 1 } }, values: [v(38, 'currentValue', 50), v(38, 'targetValue', 50)] },
    { nodeId: 3, name: 'Strip', status: 4, values: [0, 1, 2].flatMap((endpoint) => [v(37, 'currentValue', endpoint === 1, { endpoint })]) },
    { nodeId: 4, name: 'Back door', status: 1, values: [v(98, 'currentMode', 255), v(128, 'level', 80), v(113, 'Access Control', 23, { propertyKey: 'Door state (simple)' })] },
    { nodeId: 5, name: 'Shade', status: 4, deviceClass: { generic: { key: 17 }, specific: { key: 6 } }, values: [v(38, 'currentValue', 0), v(38, 'Open', undefined)] },
    { nodeId: 6, name: 'Heating', status: 4, values: [v(64, 'mode', 1, { metadata: { states: { 0: 'Off', 1: 'Heat', 2: 'Cool' } } }), v(67, 'setpoint', 68, { propertyKey: 1, metadata: { unit: '°F' } }), v(67, 'setpoint', 77, { propertyKey: 2, metadata: { unit: '°F' } }), v(49, 'Air temperature', 70, { metadata: { unit: '°F' } })] },
    { nodeId: 7, name: 'Cellar', status: 3, values: [v(113, 'Water Alarm', 0, { propertyKey: 'Sensor status' }), v(49, 'Air temperature', 12.34, { metadata: { unit: '°C' } })] },
    { nodeId: 8, name: 'Garage', status: 4, values: [v(102, 'currentState', 0)] },
    { nodeId: 9, name: 'Lamp', status: 4, values: [v(38, 'currentValue', 99), ...[0, 1, 2, 3, 4].map((propertyKey) => v(51, 'currentColor', propertyKey ? 0 : 255, { propertyKey }))] },
  ] };
  const wss = new WebSocketServer({ port: 0 });
  await new Promise((r) => { wss.once('listening', r); });
  s.event = (event) => { for (const x of wss.clients) x.send(JSON.stringify({ type: 'event', event })); };
  s.change = (nodeId, commandClass, property, newValue, more = {}) => s.event({ source: 'node', event: 'value updated', nodeId, args: { commandClass, endpoint: 0, property, newValue, ...more } });
  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'version', driverVersion: '15', serverVersion: '3', homeId: 77, minSchemaVersion: 0, maxSchemaVersion: 44 }));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      const say = (result) => ws.send(JSON.stringify({ type: 'result', messageId: m.messageId, success: true, result }));
      if (m.command === 'initialize') { s.schema = m.schemaVersion; return say({}); }
      if (m.command === 'start_listening') return say({ state: { nodes: s.nodes } });
      s.got.push([m.nodeId, m.valueId, m.value]);
      return say({ result: { status: s.status } });
    });
  });
  return { port: wss.address().port, state: s, close: () => { for (const x of wss.clients) x.terminate(); wss.close(); } };
}
