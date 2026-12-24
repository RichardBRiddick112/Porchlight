// A pretend 2N intercom, on top of the live video of the pretend Hikvision camera.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { hikvision } from './fake-camera.js';

const md5 = (s) => createHash('md5').update(s).digest('hex');

export async function intercom({ off = [], switches = [{ switch: 1, enabled: true, mode: 'monostable', switchOnDuration: 5, type: 'normal' }, { switch: 2, enabled: false }], mac = '7C-1E-B3-00-00-05' } = {}) {
  const video = await hikvision();
  Object.assign(video, { speaker: true, talking: 0, spoken: [] });
  const cam = { video, off, password: 'secret1', wrong: 0, active: new Set(), actions: [], channels: new Set(), stills: 0, stuck: false };
  let pull = null;
  let round = 0;
  /** Something happens at the door. */
  cam.event = (event, params) => { const p = pull; pull = null; p?.([{ id: 1, utcTime: 1, upTime: 1, event, params }]); };
  const press = (id, on) => { if (on) cam.active.add(id); else cam.active.delete(id); cam.event('SwitchStateChanged', { switch: id, state: on }); };
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const q = Object.fromEntries(u.searchParams);
    const json = (body, status = 200, headers = {}) => { if (!res.writableEnded) res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(body)); };
    const ok = (result) => json({ success: true, ...(result && { result }) });
    const no = (code, description, status, headers) => json({ success: false, error: { code, description } }, status, headers);
    if (u.pathname === '/api/system/info') { ok({ variant: '2N IP Verso', serialNumber: '00-0000-0005', macAddr: mac, swVersion: '2.50.0.76.2', firmwarePackage: 'verso', deviceName: 'Side gate' }); return; }
    const service = u.pathname.split('/')[2];
    if (cam.off.includes(service)) { no(4, 'function is disabled'); return; }
    const f = (k) => new RegExp(`\\b${k}="?([^",]+)`).exec(req.headers.authorization ?? '')?.[1];
    const good = md5(`${md5(`app:${f('realm')}:${cam.password}`)}:${f('nonce')}:${f('nc')}:${f('cnonce')}:auth:${md5(`GET:${req.url}`)}`) === f('response');
    if (!good) { if (req.headers.authorization) cam.wrong += 1; round += 1; no(9, 'authorization required', 401, { 'WWW-Authenticate': `Digest realm="HIP", nonce="n${round}", qop="auth", algorithm=MD5` }); return; }
    if (u.pathname === '/api/switch/caps') ok({ switches });
    else if (u.pathname === '/api/switch/status') ok({ switches: switches.map((s) => ({ switch: s.switch, active: cam.active.has(s.switch), locked: false, held: false })) });
    else if (u.pathname === '/api/switch/ctrl') {
      if (cam.stuck) { no(14, 'action failed'); return; }
      cam.actions.push([Number(q.switch), q.action]);
      ok();
      press(Number(q.switch), q.action !== 'off');
    } else if (u.pathname === '/api/camera/caps') ok({ jpegResolution: [[160, 120], [640, 480], [1280, 960], [1920, 1080]].map(([width, height]) => ({ width, height })), sources: [{ source: 'internal' }] });
    else if (u.pathname === '/api/camera/snapshot') { cam.stills += 1; cam.size = [q.width, q.height].join('x'); res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(Buffer.from([0xff, 0xd8, 0xff, 0xd9])); }
    else if (u.pathname === '/api/log/caps') ok({ events: ['DeviceState', 'KeyPressed', 'CallStateChanged', 'MotionDetected', 'SwitchStateChanged', 'DoorStateChanged'] });
    else if (u.pathname === '/api/log/subscribe') { cam.filter = q.filter; round += 1; cam.channels.add(String(round)); ok({ id: round }); }
    else if (u.pathname === '/api/log/unsubscribe') { cam.channels.delete(q.id); ok(); }
    else if (u.pathname === '/api/log/pull') { if (!cam.channels.has(q.id)) no(12, 'invalid parameter value'); else pull = (events) => ok({ events }); }
    else no(2, 'invalid request path');
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  Object.defineProperty(cam, 'waiting', { get: () => Boolean(pull) });
  return Object.assign(cam, { port: server.address().port, forget() { pull = null; cam.channels.clear(); server.closeAllConnections(); }, async close() { server.closeAllConnections(); await Promise.all([video.close(), new Promise((r) => { server.close(r); })]); } });
}
