// Pretend doorbells of several brands, on top of the live video of the pretend Hikvision camera.
import { createHash } from 'node:crypto';
import { createSocket } from 'node:dgram';
import http from 'node:http';
import https from 'node:https';
import { WebSocketServer } from 'ws';
import { hikvision } from './fake-camera.js';
import { onvifCamera } from './fake-onvif.js';

const { makeAuthority, makeCertificate } = await import('../server/lib/certificate.js');
const certificate = () => makeCertificate(makeAuthority(), ['localhost']);
const md5 = (s) => createHash('md5').update(s).digest('hex');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const listening = (server) => new Promise((r) => { server.listen(0, '127.0.0.1', () => r(server.address().port)); });
const closing = (bell, server) => async () => { server.closeAllConnections(); await Promise.all([bell.video.close(), new Promise((r) => { server.close(r); })]); };

/** Checks a digest or basic sign-in, and asks for one otherwise. */
function guard(bell, realm) {
  let round = 0;
  return (req, res) => {
    const header = req.headers.authorization ?? '';
    const f = (k) => { const m = new RegExp(`\\b${k}=(?:"([^"]*)"|([^,]+))`).exec(header); return m?.[1] ?? m?.[2]; };
    const good = header.startsWith('Basic ') ? Buffer.from(header.slice(6), 'base64').toString() === `${bell.user}:${bell.password}`
      : header && f('uri') === req.url && md5(`${md5(`${bell.user}:${realm}:${bell.password}`)}:${f('nonce')}:${f('nc')}:${f('cnonce')}:auth:${md5(`${req.method}:${req.url}`)}`) === f('response');
    if (good) return true;
    if (header) bell.wrong += 1;
    round += 1;
    res.writeHead(401, { 'WWW-Authenticate': `Digest realm="${realm}", nonce="n${round}", qop="auth", algorithm=MD5` }).end();
    return false;
  };
}

export async function doorbird({ relays = ['1', '2'], mayWatch = true, mayListen = true } = {}) {
  const video = await hikvision();
  video.videoPath = /mpeg\/media\.amp/;
  const bell = { video, user: 'admin', password: 'secret1', wrong: 0, opened: [], listeners: new Set(), heard: [], mayWatch, mayListen };
  const allowed = guard(bell, 'DoorBird');
  bell.tell = (line) => { for (const res of bell.listeners) res.write(`--ioboundary\r\nContent-Type: text/plain\r\n\r\n${line}\r\n\r\n`); };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (!u.pathname.startsWith('/bha-api/')) { res.writeHead(404).end(); return; }
    if (!allowed(req, res)) return;
    const what = u.pathname.slice(9);
    if (what === 'info.cgi') res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ BHA: { RETURNCODE: '1', VERSION: [{ FIRMWARE: '000125', BUILD_NUMBER: '15870439', WIFI_MAC_ADDR: '1CCAE3700000', RELAYS: relays, 'DEVICE-TYPE': 'DoorBird D2101V' }] } }));
    else if (what === 'image.cgi') { if (bell.mayWatch) res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG); else res.writeHead(204).end(); }
    else if (what === 'open-door.cgi') { bell.opened.push(u.searchParams.get('r')); res.writeHead(200).end('{}'); }
    else if (what === 'monitor.cgi') {
      if (!bell.mayListen) { res.writeHead(204).end(); return; }
      res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=--ioboundary' });
      bell.listeners.add(res);
      res.on('close', () => bell.listeners.delete(res));
      bell.tell('doorbell:L');
    } else if (what === 'audio-receive.cgi') {
      res.writeHead(200, { 'Content-Type': 'audio/basic' });
      const t = setInterval(() => res.write(Buffer.alloc(160, 0x55)), 20);
      res.on('close', () => clearInterval(t));
    } else if (what === 'audio-transmit.cgi' && req.method === 'POST') { bell.talking = true; req.on('data', (d) => bell.heard.push(d)); req.on('close', () => { bell.talking = false; }); req.on('error', () => {}); }
    else res.writeHead(404).end();
  });
  const port = await listening(server);
  return Object.assign(bell, { port, close: closing(bell, server) });
}

export async function amcrest({ model = 'AD410', small = 'H.264', main = 'H.265' } = {}) {
  const video = await hikvision();
  Object.assign(video, { speaker: true, talking: 0, spoken: [], law: 8, videoPath: /realmonitor/, soundPath: /proto=Onvif/ });
  const bell = { video, user: 'admin', password: 'secret1', wrong: 0, opened: 0, listeners: new Set(), small, main };
  const allowed = guard(bell, 'Login to AMC0001234567');
  bell.tell = (code, action = 'Start', data = undefined) => {
    const text = `Code=${code};action=${action};index=0${data ? `;data=${JSON.stringify(data, null, 3)}\n` : ''}`;
    const part = `--myboundary\r\nContent-Type: text/plain\r\nContent-Length:${Buffer.byteLength(text)}\r\n\r\n${text}\r\n\r\n`;
    for (const res of bell.listeners) { res.write(part.slice(0, 40)); setTimeout(() => res.write(part.slice(40)), 5); } // it doesn't always arrive in one piece
  };
  const server = http.createServer((req, res) => {
    if (!req.url.startsWith('/cgi-bin/')) { res.writeHead(404).end(); return; }
    if (!allowed(req, res)) return;
    const ok = (text) => res.writeHead(200, { 'Content-Type': 'text/plain' }).end(`${text}\r\n`);
    if (/getDeviceType/.test(req.url)) ok(`type=${model}`);
    else if (/getSerialNo/.test(req.url)) ok('sn=AMC0001234567');
    else if (/getMachineName/.test(req.url)) ok('name=AMC0001234567');
    else if (/name=Encode/.test(req.url)) ok(`table.Encode[0].MainFormat[0].Video.Compression=${bell.main}\r\ntable.Encode[0].ExtraFormat[0].Video.Compression=${bell.small}`);
    else if (/snapshot/.test(req.url)) res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG);
    else if (/openDoor/.test(req.url)) { bell.opened += 1; ok('OK'); }
    else if (/eventManager/.test(req.url)) { res.writeHead(200, { 'Content-Type': 'multipart/x-mixed-replace; boundary=myboundary' }); res.flushHeaders(); bell.listeners.add(res); res.on('close', () => bell.listeners.delete(res)); }
    else res.writeHead(400).end('Error');
  });
  const port = await listening(server);
  return Object.assign(bell, { port, close: closing(bell, server) });
}

export async function reolink({ model = 'Reolink Video Doorbell PoE', withOnvif = false, rtspOn = true, main = 'h264' } = {}) {
  const video = await hikvision();
  Object.assign(video, { speaker: true, talking: 0, spoken: [], videoPath: /h264Preview_01_(sub|main)/, soundPath: /h264Preview_01_sub/ });
  const events = withOnvif ? await onvifCamera({}) : null;
  if (events) events.user = 'viewer';
  const bell = { video, events, user: 'admin', password: 'secret1', wrong: 0, tokens: new Set(), signIns: 0, asked: 0, now: { visitor: 0, md: 0, people: 0 } };
  const server = https.createServer(certificate(), (req, res) => {
    const u = new URL(req.url, 'https://x');
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const json = (list) => res.writeHead(200, { 'Content-Type': 'text/html' }).end(JSON.stringify(list));
      const no = (cmd, rspCode, detail) => ({ cmd, code: 1, error: { rspCode, detail } });
      const cmds = body ? JSON.parse(body) : [{ cmd: u.searchParams.get('cmd') }];
      if (cmds[0].cmd === 'Login') {
        const { userName, password } = cmds[0].param.User;
        if (userName !== bell.user || password !== bell.password) { bell.wrong += 1; json([no('Login', -7, 'login failed')]); return; }
        bell.signIns += 1;
        const name = `t${bell.signIns}`;
        bell.tokens.add(name);
        json([{ cmd: 'Login', code: 0, value: { Token: { leaseTime: 3600, name } } }]);
        return;
      }
      const token = u.searchParams.get('token');
      if (!bell.tokens.has(token)) { json([no(cmds[0].cmd, -6, 'please login first')]); return; }
      const on = (k) => ({ alarm_state: bell.now[k], support: 1 });
      const say = {
        GetDevInfo: () => ({ DevInfo: { model, channelNum: 1, name: 'Reolink', serial: '0' } }),
        GetNetPort: () => ({ NetPort: { rtspEnable: rtspOn ? 1 : 0, rtspPort: video.rtsp, onvifEnable: events ? 1 : 0, onvifPort: events?.port } }),
        GetEnc: () => ({ Enc: { mainStream: { vType: main }, subStream: { vType: 'h264' } } }),
        GetLocalLink: () => ({ LocalLink: { mac: 'EC:71:DB:00:00:01' } }),
        GetDevName: () => ({ DevName: { name: 'Garden gate' } }),
        GetEvents: () => { bell.asked += 1; return { channel: 0, visitor: on('visitor'), md: { alarm_state: bell.now.md }, ai: { people: on('people'), vehicle: { alarm_state: 0, support: 0 }, other: [] } }; },
        Logout: () => { bell.tokens.delete(token); return {}; },
      };
      if (cmds[0].cmd === 'Snap') { res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG); return; }
      json(cmds.map(({ cmd }) => (say[cmd] ? { cmd, code: 0, value: say[cmd]() } : no(cmd, -9, 'not support'))));
    });
  });
  const port = await listening(server);
  const close = closing(bell, server);
  return Object.assign(bell, { port, async close() { await close(); await events?.close(); } });
}

export async function protect(more = {}) {
  const video = await hikvision({ secure: certificate() });
  Object.assign(video, { anyone: true, videoPath: /\/\/[^/]+\/(medium|high)1/ });
  const camera = (id, name, type, own) => ({ id, modelKey: 'camera', state: 'CONNECTED', name, type, mac: '000000000001', hasPackageCamera: false, featureFlags: { smartDetectTypes: ['person', 'vehicle', 'package'] }, ...own });
  const bell = { video, key: 'key-1', wrong: 0, sockets: new Set(), shared: new Set(), cameras: [camera('c1', 'Front door', 'UVC G4 Doorbell Pro', { hasPackageCamera: true, lcdMessage: {}, isMicEnabled: true, featureFlags: { smartDetectTypes: ['person', 'vehicle', 'package'], hasMic: true, hasSpeaker: true } }), camera('c2', 'Driveway', 'UVC G5 Bullet')],
    lights: [], sensors: [], sirens: [], asked: [], codec: 'opus', heard: [], ...more };
  // Where a camera's speaker listens.
  const speaker = createSocket('udp4');
  speaker.on('message', (packet) => bell.heard.push(packet));
  await new Promise((r) => { speaker.bind(0, '127.0.0.1', r); });
  const server = https.createServer(certificate(), (req, res) => {
    const u = new URL(req.url, 'https://x');
    const json = (body, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (u.pathname === '/api/system') { json({ hardware: { shortname: 'UDMPRO' }, name: 'Dream Machine' }); return; }
    if (req.headers['x-api-key'] !== bell.key) { if (req.headers['x-api-key']) bell.wrong += 1; json({ error: 'Unauthorized' }, 401); return; }
    const path = u.pathname.replace('/proxy/protect/integration/v1', '');
    const [, id, what] = /^\/cameras\/(\w+)\/([\w-]+)$/.exec(path) ?? [];
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (path === '/nvrs') json({ id: 'nvr1', modelKey: 'nvr', name: 'Dream Machine' });
      else if (['/cameras', '/lights', '/sensors', '/sirens'].includes(path)) { if (bell[path.slice(1)]) json(bell[path.slice(1)]); else json({ error: 'Not found' }, 404); }
      else if (what === 'talkback-session') json({ url: `rtp://127.0.0.1:${speaker.address().port}`, codec: bell.codec, samplingRate: 24000, bitsPerSample: 16 });
      else if (/^\/(lights|sirens|cameras\/\w+\/ptz\/goto)\//.test(path)) {
        bell.asked.push([req.method, path, body ? JSON.parse(body) : null]);
        if (path.endsWith('/goto/4')) json({ error: 'No such preset' }, 400); else if (req.method === 'PATCH') json({}); else res.writeHead(204).end();
      }
      else if (what === 'snapshot') res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG);
      else if (what === 'rtsps-stream') {
        const url = (q) => `rtsps://10.9.9.9:${video.rtsp}/${q}1?enableSrtp`;
        if (req.method === 'POST') { const { qualities } = JSON.parse(body); qualities.forEach((q) => bell.shared.add(`${id} ${q}`)); json(Object.fromEntries(qualities.map((q) => [q, url(q)]))); }
        else json(Object.fromEntries(['high', 'medium', 'low'].map((q) => [q, bell.shared.has(`${id} ${q}`) ? url(q) : null])));
      } else json({ error: 'Not found' }, 404);
    });
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (req.headers['x-api-key'] !== bell.key || !/\/subscribe\/(events|devices)$/.test(req.url)) { socket.destroy(); return; }
    sockets.handleUpgrade(req, socket, head, (ws) => { ws.about = req.url.split('/').pop(); bell.sockets.add(ws); ws.on('close', () => bell.sockets.delete(ws)); });
  });
  bell.tell = (type, item) => { for (const ws of bell.sockets) if (ws.about === 'events') ws.send(JSON.stringify({ type, item: { modelKey: 'event', ...item } })); };
  bell.change = (item, type = 'update') => { for (const ws of bell.sockets) if (ws.about === 'devices') ws.send(JSON.stringify({ type, item })); };
  const port = await listening(server);
  const close = closing(bell, server);
  return Object.assign(bell, { port, async close() { for (const ws of bell.sockets) ws.terminate(); speaker.close(); await close(); } });
}
