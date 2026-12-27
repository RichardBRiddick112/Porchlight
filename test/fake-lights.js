// Simulated lights, one per brand, that answer the way the makers' own lights do.
import { createHmac } from 'node:crypto';
import dgram from 'node:dgram';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import { lutronKeys } from './fakes.js';

const listen = (server, port = 0) => new Promise((r) => { server.listen(port, () => r(server.address().port)); });

/** A device that answers over UDP. `lose` drops the first messages, like a busy network. */
export async function udp(answer, { lose = 0 } = {}) {
  const socket = dgram.createSocket('udp4');
  let left = lose;
  socket.on('message', (m, from) => { if (left-- > 0) return; for (const a of [answer(m)].flat().filter(Boolean)) socket.send(a, from.port, from.address); });
  await new Promise((r) => { socket.bind(0, r); });
  return { port: socket.address().port, close: () => socket.close() };
}
/** A device with a small web server. `answer` gives [status, body]. */
export async function site(answer) {
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', async () => {
      let body = text;
      try { body = JSON.parse(text); } catch { /* not everything is JSON */ }
      const [status, data, headers = {}] = (await answer({ method: req.method, path: decodeURIComponent(req.url), body, headers: req.headers })) ?? [404, ''];
      res.writeHead(status, headers);
      res.end(typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    });
  });
  const port = await listen(server);
  return { port, close: () => { server.closeAllConnections(); server.close(); } };
}
/** A device with a lasting connection. `onData` gets every piece and a way to answer. */
export async function wire(onData, onOpen = (_socket) => {}) {
  const open = new Set();
  const server = net.createServer((socket) => {
    open.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => open.delete(socket));
    socket.on('data', (d) => onData(d, (a) => socket.write(a), socket));
    onOpen(socket);
  });
  const port = await listen(server);
  return { port, tell: (a) => { for (const s of open) s.write(a); }, drop: () => { for (const s of open) s.destroy(); }, close: () => { for (const s of open) s.destroy(); server.close(); } };
}

export async function wiz({ key, model = 'ESP01_SHRGB1C_31', lose } = {}) {
  const s = { state: true, dimming: 40, temp: 2700 };
  const got = [];
  const device = await udp((m) => {
    const { method, params = {}, hmac } = JSON.parse(m);
    const env = key ? { env: 'pro' } : {};
    const say = (extra) => JSON.stringify({ method, ...env, ...extra });
    if (method === 'getSystemConfig') return say({ result: { mac: 'a8bb50aabbcc', moduleName: model, fwVersion: '1.33.0' } });
    if (method === 'getModelConfig') return say({ result: { cctRange: [2200, 2700, 6500, 6500] } });
    if (method === 'getPilot') return say({ result: { mac: 'a8bb50aabbcc', rssi: -60, ...s } });
    if (key && !hmac) return say({ error: { code: -32602, message: 'Invalid params' } });
    if (key && createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(params)).digest('base64') !== hmac) return say({ error: { code: -32605, message: 'Security error' } });
    const { sigTs, ...pilot } = params;
    got.push(pilot);
    if ('temp' in pilot) { delete s.r; delete s.g; delete s.b; }
    if ('r' in pilot) delete s.temp;
    Object.assign(s, pilot);
    return say({ result: { success: true } });
  }, { lose });
  return { ...device, state: s, got };
}

export async function yeelight({ color = true } = {}) {
  const s = { power: 'off', bright: '80', ct: '4000', rgb: color ? '16711680' : '', hue: color ? '0' : '', sat: color ? '100' : '', color_mode: '2' };
  const got = [];
  const device = await wire((d, reply) => {
    for (const line of d.toString().split('\r\n').filter(Boolean)) {
      const { id, method, params } = JSON.parse(line);
      const say = (m) => reply(`${JSON.stringify(m)}\r\n`);
      if (method === 'get_prop') { say({ id, result: params.map((p) => s[p] ?? '') }); continue; }
      got.push([method, params[0], params[1]]);
      if (method !== 'set_power' && s.power !== 'on') { say({ id, error: { code: -1, message: 'client quota exceeded' } }); continue; }
      const change = { set_power: { power: params[0] }, set_bright: { bright: String(params[0]) }, set_ct_abx: { ct: String(params[0]), color_mode: '2' }, set_hsv: { hue: String(params[0]), sat: String(params[1]), color_mode: '3' } }[method];
      Object.assign(s, change);
      say({ id, result: ['ok'] });
      say({ method: 'props', params: change });
    }
  });
  return { ...device, state: s, got, change: (news) => { Object.assign(s, news); device.tell(`${JSON.stringify({ method: 'props', params: news })}\r\n`); } };
}

const summed = (b) => Buffer.from([...b, b.reduce((x, y) => x + y, 0) & 255]);
export async function magicHome({ model = 0x35 } = {}) {
  const wrapped = [0xa3].includes(model);
  const s = { on: false, r: 255, g: 0, b: 0, w: 0, c: 0 };
  const got = [];
  const device = await wire((data, reply, socket) => {
    let m = data;
    while (m.length) {
      if (wrapped !== (m[0] === 0xb0)) return; // it doesn't understand the other way of asking
      const length = wrapped ? 10 + m.readUInt16BE(8) + 1 : { 0x81: 4, 0x71: 4, 0x31: [0x07, 0x0e, 0x25, 0x35].includes(model) ? 9 : 8, 0x41: 13 }[m[0]];
      if (!length) throw new Error(`Unknown message ${m.toString('hex')}`);
      const whole = m.subarray(0, length);
      if (!summed([...whole.subarray(0, -1)]).equals(whole)) throw new Error('Wrong sum');
      const one = wrapped ? whole.subarray(10, -1) : whole;
      m = m.subarray(length);
      if (one[0] === 0x81) {
        const state = summed([0x81, model, s.on ? 0x23 : 0x24, 0x61, 0, 0x10, s.r, s.g, s.b, s.w, 0x09, s.c, 0xf0]);
        const answer = wrapped ? summed([0xb0, 0xb1, 0xb2, 0xb3, 0, 1, 1, 7, 0, state.length, ...state]) : state;
        reply(answer.subarray(0, 5)); // in two pieces, like on a real network
        setTimeout(() => { if (!socket.destroyed) reply(answer.subarray(5)); }, 5);
        continue;
      }
      got.push(one.toString('hex'));
      if (one[0] === 0x71) s.on = one[1] === 0x23;
      if (one[0] === 0x41) [s.r, s.g, s.b] = one.subarray(2, 5);
      if (one[0] === 0x31 && length === 9) { if (one[6] === 0x0f) Object.assign(s, { r: 0, g: 0, b: 0, w: one[4], c: one[5] }); else Object.assign(s, { r: one[1], g: one[2], b: one[3], w: 0, c: 0 }); }
      if (one[0] === 0x31 && length === 8) Object.assign(s, { r: one[1], g: one[2], b: one[3], w: one[4] });
    }
  });
  return { ...device, state: s, got };
}

export async function lifx({ product = 27, lose } = {}) {
  const s = { hue: 0, sat: 0, bri: 32768, kelvin: 3500, power: 0 };
  const got = [];
  const device = await udp((m) => {
    if (m.length !== m.readUInt16LE(0) || (m.readUInt16LE(2) & 0xfff) !== 1024) throw new Error('Not a LIFX message');
    const type = m.readUInt16LE(32);
    const say = (kind, payload) => { const h = Buffer.from(m.subarray(0, 36)); Buffer.from('d073d5aabbcc', 'hex').copy(h, 8); h.writeUInt16LE(kind, 32); h.writeUInt16LE(36 + payload.length, 0); return Buffer.concat([h, payload]); };
    const d = m.subarray(36);
    const label = Buffer.alloc(32); label.write('Bookshelf');
    if (type === 2) return [say(3, Buffer.from([5, 0, 0, 0, 0])), say(3, Buffer.from([1, 0, 0, 0, 0]))];
    if (m.toString('hex', 8, 14) !== 'd073d5aabbcc') return null;
    if (type === 32) { const v = Buffer.alloc(12); v.writeUInt32LE(1, 0); v.writeUInt32LE(product, 4); return say(33, v); }
    if (type === 23) return say(25, label);
    if (type === 101) { const l = Buffer.alloc(52); [s.hue, s.sat, s.bri, s.kelvin].forEach((v, i) => l.writeUInt16LE(v, i * 2)); l.writeUInt16LE(s.power, 10); label.copy(l, 12); return say(107, l); }
    if (type === 102) { got.push('color'); Object.assign(s, { hue: d.readUInt16LE(1), sat: d.readUInt16LE(3), bri: d.readUInt16LE(5), kelvin: d.readUInt16LE(7) }); return say(45, Buffer.alloc(0)); }
    if (type === 117) { got.push('power'); s.power = d.readUInt16LE(0); return say(45, Buffer.alloc(0)); }
    if (type === 816 || type === 817) { if (type === 817) s.power = d.readUInt16LE(1); const r = Buffer.alloc(3); r.writeUInt16LE(s.power, 1); return say(818, r); }
    return null;
  }, { lose });
  return { ...device, state: s, got };
}

export async function twinkly() {
  const s = { mode: 'movie', value: 60, color: { red: 0, green: 0, blue: 255 }, signIns: 0, token: null, verified: false };
  const device = await site(({ method, path, body, headers }) => {
    const p = path.replace('/xled/v1/', '');
    if (p === 'gestalt') return [200, { product_name: 'Twinkly', device_name: 'Tree', mac: '98:f4:ab:00:11:22', led_profile: 'RGB', number_of_led: 250, code: 1000 }];
    if (p === 'login') { s.token = `t${s.signIns += 1}`; s.verified = false; return [200, { authentication_token: s.token, authentication_token_expires_in: 14400, 'challenge-response': 'abc', code: 1000 }]; }
    if (headers['x-auth-token'] !== s.token) return [401, 'Invalid Token.'];
    if (p === 'verify') { s.verified = body['challenge-response'] === 'abc'; return [200, { code: 1000 }]; }
    if (!s.verified) return [401, 'Invalid Token.'];
    if (method === 'GET') return { 'led/mode': [200, { mode: s.mode, code: 1000 }], 'led/out/brightness': [200, { mode: 'enabled', value: s.value, code: 1000 }], 'led/color': [200, { ...s.color, code: 1000 }] }[p];
    if (p === 'led/mode') s.mode = body.mode;
    if (p === 'led/out/brightness') s.value = body.value;
    if (p === 'led/color') s.color = body;
    return [200, { code: 1000 }];
  });
  return { ...device, state: s };
}

export async function elgato({ strip = false } = {}) {
  const s = { on: 0, brightness: 20, ...(strip ? { hue: 120, saturation: 80 } : { temperature: 200 }) };
  const device = await site(({ method, path, body }) => {
    if (path === '/elgato/accessory-info') return [200, { productName: strip ? 'Elgato Light Strip' : 'Elgato Key Light', serialNumber: 'CN11A1A00001', displayName: 'Desk' }];
    if (method === 'PUT') { const l = body.lights[0]; if (l.temperature) { delete s.hue; delete s.saturation; } if ('hue' in l) delete s.temperature; Object.assign(s, l); }
    return [200, { numberOfLights: 1, lights: [s] }];
  });
  return { ...device, state: s };
}

export async function nanoleaf({ ready = false } = {}) {
  const s = { ready, on: { value: true }, brightness: { value: 50, min: 0, max: 100 }, hue: { value: 0 }, sat: { value: 0 }, ct: { value: 4000, min: 1200, max: 6500 }, colorMode: 'effect', select: 'Northern Lights' };
  const device = await site(({ method, path, body }) => {
    if (path === '/api/v1/new') return s.ready ? [200, { auth_token: 'leaf' }] : [403, ''];
    if (!path.startsWith('/api/v1/leaf')) return [401, ''];
    if (method === 'GET') { const { select, colorMode, on, brightness, hue, sat, ct } = s; return [200, { name: 'Shapes 1234', serialNo: 'S20', model: 'NL42', state: { on, brightness, hue, sat, ct, colorMode }, effects: { select, effectsList: ['Northern Lights', 'Forest'] } }]; }
    if (path.endsWith('/effects')) Object.assign(s, { select: body.select, colorMode: 'effect' });
    else { for (const [k, v] of Object.entries(body)) s[k] = { ...s[k], ...v }; if (body.ct) s.colorMode = 'ct'; if (body.hue) s.colorMode = 'hs'; }
    return [204, ''];
  });
  return { ...device, state: s };
}

export async function caseta({ keys = lutronKeys(), product = 'Lutron Smart Bridge Project' } = {}) {
  const zones = { 1: { Level: 60 }, 2: { Level: 0 }, 3: { FanSpeed: 'Medium' }, 4: { Level: 100 } };
  const got = [];
  const open = new Set();
  const status = (id) => ({ ZoneStatus: { href: `/zone/${id}/status`, ...zones[id], Zone: { href: `/zone/${id}` } } });
  const device = (n, Name, DeviceType, zone, area) => ({ href: `/device/${n}`, Name, FullyQualifiedName: [Name], DeviceType, SerialNumber: 1000 + n, ...(zone ? { LocalZones: [{ href: `/zone/${zone}` }] } : {}), ...(area ? { AssociatedArea: { href: `/area/${area}` } } : {}) });
  const answers = {
    '/project': { Project: { ProductType: product } },
    '/area': { Areas: [{ href: '/area/1', Name: 'root' }, { href: '/area/2', Name: 'Kitchen', Parent: { href: '/area/1' } }] },
    '/device': { Devices: [device(1, 'Smart Bridge', 'SmartBridge'), device(2, 'Pendants', 'WallDimmer', 1, 2), device(3, 'Lamp plug', 'PlugInSwitch', 2, 2), device(4, 'Fan', 'CasetaFanSpeedController', 3), device(5, 'Shade', 'SerenaRollerShade', 4), device(6, 'Pico', 'Pico3ButtonRaiseLower')] },
    '/server/1/status/ping': { PingResponse: { LEAPVersion: 1.115 } },
  };
  const server = tls.createServer({ ...keys.server, ca: keys.ca, requestCert: true, rejectUnauthorized: true }, (socket) => {
    let buffer = '';
    open.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => open.delete(socket));
    socket.on('data', (d) => {
      const lines = (buffer + d).split('\r\n');
      buffer = lines.pop();
      for (const l of lines) {
        const { CommuniqueType, Header: { ClientTag, Url }, Body } = JSON.parse(l);
        const reply = (StatusCode, body) => socket.write(`${JSON.stringify({ CommuniqueType: CommuniqueType.replace('Request', 'Response'), Header: { ClientTag, StatusCode, Url }, ...(body ? { Body: body } : {}) })}\r\n`);
        const id = /^\/zone\/(\d+)\//.exec(Url)?.[1];
        if (id && Url.endsWith('/status')) reply('200 OK', status(id));
        else if (id) { got.push([id, Body.Command]); reply('201 Created'); } else if (answers[Url]) reply('200 OK', answers[Url]); else reply('404 NotFound');
      }
    });
  });
  server.on('tlsClientError', () => {});
  const port = await listen(server);
  return { port, keys, got, close: () => { for (const s of open) s.destroy(); server.close(); }, set(id, value) { zones[id] = value; for (const s of open) s.write(`${JSON.stringify({ CommuniqueType: 'ReadResponse', Header: { MessageBodyType: 'OneZoneStatus', StatusCode: '200 OK', Url: `/zone/${id}/status` }, Body: status(id) })}\r\n`); } };
}
