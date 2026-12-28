// Simulated TVs, one per brand.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import https from 'node:https';
import tls from 'node:tls';
import { secretFor } from '../server/lib/android-tv.js';
import { makeOwn } from '../server/lib/certificate.js';
import { framed, frame, pack, unpack } from '../server/lib/protobuf.js';
import { site } from './fake-lights.js';

const listen = (server, port = 0) => new Promise((r) => { server.listen(port, () => r(server.address().port)); });
/** The same as `site`, over https. */
export async function safeSite(answer) {
  const own = makeOwn('TV');
  const server = https.createServer(own, (req, res) => {
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', async () => {
      const [status, data, headers = {}] = (await answer({ method: req.method, path: decodeURIComponent(req.url), body: text ? JSON.parse(text) : undefined, headers: req.headers })) ?? [404, ''];
      res.writeHead(status, headers);
      res.end(typeof data === 'string' ? data : JSON.stringify(data));
    });
  });
  const port = await listen(server);
  return { port, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function androidTv() {
  const own = makeOwn('atvremote/darcy/darcy/Sony BRAVIA 4K/00:04:4B:00:00:01');
  const s = { on: true, app: 'com.netflix.ninja', known: new Set(), code: '', got: [], opened: [], pongs: 0 };
  const lines = new Set();
  const start = (onLine) => tls.createServer({ ...own, requestCert: true, rejectUnauthorized: false }, (socket) => {
    const print = socket.getPeerX509Certificate()?.fingerprint256;
    lines.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => lines.delete(socket));
    const send = (fields) => { const b = frame(pack(fields)); socket.write(b.subarray(0, 1)); socket.write(b.subarray(1)); };
    const read = onLine({ socket, print, send });
    socket.on('data', framed((m) => read(unpack(m))));
  });
  const pairing = start(({ socket, print, send }) => (m) => {
    const ok = (field, value = []) => send([[1, 2], [2, 200], [field, value]]);
    if (m[10]) ok(11, [[1, 'TV']]);
    else if (m[20]) ok(20, [[2, [[1, 3], [2, 6]]], [3, 2]]);
    else if (m[30]) {
      const nonce = randomBytes(2).toString('hex');
      s.code = `${secretFor(socket.getPeerX509Certificate().raw, own.cert, `00${nonce}`).toString('hex', 0, 1)}${nonce}`.toUpperCase();
      ok(31);
    } else if (m[40]) {
      const good = unpack(m[40])[1].equals(secretFor(socket.getPeerX509Certificate().raw, own.cert, s.code));
      if (good) { s.known.add(print); ok(41, [[1, Buffer.from('x')]]); } else send([[1, 2], [2, 402]]);
    }
  });
  const tells = new Set();
  const remote = start(({ socket, print, send }) => {
    if (!s.known.has(print)) { socket.destroy(); return () => {}; }
    tells.add(send);
    socket.on('close', () => tells.delete(send));
    send([[1, [[1, 639], [2, [[1, 'BRAVIA 4K'], [2, 'Sony']]]]]]);
    return (m) => {
      if (m[1]) send([[2, []]]);
      else if (m[2]) { send([[40, [[1, s.on]]]]); send([[20, [[1, [[1, 5], [12, s.app]]]]]]); send([[50, [[6, 50], [7, 10], [8, false]]]]); send([[8, [[1, 77]]]]); } else if (m[9]) { if (unpack(m[9])[1] === 77) s.pongs += 1; } else if (m[10]) { const { 1: code, 2: how } = unpack(m[10]); s.got.push([code, how]); if (code === 26) { s.on = !s.on; send([[40, [[1, s.on]]]]); } } else if (m[90]) { s.opened.push(String(unpack(m[90])[1])); }
    };
  });
  const [port, pairingPort] = [await listen(remote), await listen(pairing)];
  return { port, pairingPort, state: s, drop: () => { for (const l of lines) l.destroy(); }, close: () => { for (const l of lines) l.destroy(); remote.close(); pairing.close(); } };
}

export async function bravia() {
  const s = { key: 'sesame', on: true, volume: 30, mute: false, uri: 'extInput:hdmi?port=1', got: [], pressed: [] };
  const device = await site(({ path, body, headers }) => {
    if (headers['x-auth-psk'] !== s.key) return [403, { error: [403, 'Forbidden'], id: 1 }];
    if (path === '/sony/ircc') { s.pressed.push(/<IRCCCode>(.+)<\/IRCCCode>/.exec(body)[1]); return [200, '<ok/>']; }
    const { method, params } = body;
    const say = (...result) => [200, { result, id: 1 }];
    if (method.startsWith('set')) s.got.push([method, params[0]]);
    switch (method) {
      case 'getSystemInformation': return say({ model: 'XR-65A80J', serial: '5001234', macAddr: '' });
      case 'getPowerStatus': return say({ status: s.on ? 'active' : 'standby' });
      case 'getRemoteControllerInfo': return say({ bundled: true }, ['Up', 'Confirm', 'Play', 'Pause', 'Netflix', 'Num1', 'GGuide', 'EPG'].map((name) => ({ name, value: `code-${name}` })));
      case 'getCurrentExternalInputsStatus': return say([{ uri: 'extInput:hdmi?port=1', title: 'HDMI 1', label: 'Xbox' }, { uri: 'extInput:hdmi?port=2', title: 'HDMI 2', label: '' }]);
      case 'getApplicationList': return say([{ title: 'YouTube', uri: 'com.sony.dtv.com.google.android.youtube.tv' }]);
      case 'getVolumeInformation': return say([{ target: 'headphone', volume: 5, maxVolume: 100 }, { target: 'speaker', volume: s.volume, mute: s.mute, maxVolume: 60, minVolume: 0 }]);
      case 'getPlayingContentInfo': return s.uri.startsWith('ext') ? say({ uri: s.uri, title: 'HDMI 1' }) : [200, { error: [7, 'Illegal State'], id: 1 }];
      case 'setPowerStatus': s.on = params[0].status; return say();
      case 'setAudioVolume': s.volume = Number(params[0].volume); return say(0);
      case 'setAudioMute': s.mute = params[0].status; return say(0);
      case 'setPlayContent': case 'setActiveApp': s.uri = params[0].uri; return say();
      default: return [200, { error: [12, 'No Such Method'], id: 1 }];
    }
  });
  return { ...device, state: s };
}

export async function vizio() {
  const s = { on: 1, volume: 20, mute: 'Off', input: 'HDMI-1', keys: [], cancelled: 0, hash: 100 };
  const device = await safeSite(({ method, path, body, headers }) => {
    const say = (more) => [200, { STATUS: { RESULT: 'SUCCESS', DETAIL: 'Success' }, ...more }];
    if (path === '/pairing/cancel') { s.cancelled += 1; return say({}); }
    if (path === '/pairing/start') return say({ ITEM: { PAIRING_REQ_TOKEN: 4242, CHALLENGE_TYPE: 1 } });
    if (path === '/pairing/pair') return body.RESPONSE_VALUE === '0815' && body.PAIRING_REQ_TOKEN === 4242 ? say({ ITEM: { AUTH_TOKEN: 'Ztoken' } }) : [200, { STATUS: { RESULT: 'CHALLENGE_INCORRECT' } }];
    if (path === '/state/device/deviceinfo') return say({ ITEMS: [{ VALUE: { MODEL_NAME: 'M65Q7', SYSTEM_INFO: { SERIAL_NUMBER: 'LVZ1' } } }] });
    if (headers.auth !== 'Ztoken') return [200, { STATUS: { RESULT: 'REQUIRES_PAIRING' } }];
    if (path === '/state/device/power_mode') return say({ ITEMS: [{ CNAME: 'power_mode', VALUE: s.on }] });
    if (path === '/key_command/') { const { CODESET: a, CODE: b } = body.KEYLIST[0]; s.keys.push([a, b]); if (a === 11) s.on = b; if (a === 5 && b > 1) s.mute = b === 3 ? 'On' : 'Off'; return say({}); }
    const items = path.includes('/audio') ? [{ CNAME: 'volume', VALUE: s.volume, HASHVAL: s.hash }, { CNAME: 'mute', VALUE: s.mute, HASHVAL: 5 }]
      : path.includes('name_input') ? [{ CNAME: 'hdmi1', NAME: 'HDMI-1', VALUE: { NAME: 'Cable box' } }, { CNAME: 'hdmi2', NAME: 'HDMI-2', VALUE: { NAME: '' } }] : [{ CNAME: 'current_input', VALUE: s.input, HASHVAL: s.hash }];
    if (method === 'PUT') { if (body.HASHVAL !== s.hash || body.REQUEST !== 'MODIFY') return [200, { STATUS: { RESULT: 'INVALID_PARAMETER' } }]; s.hash += 1; if (path.endsWith('/volume')) s.volume = body.VALUE; else s.input = body.VALUE; return say({}); }
    return say({ ITEMS: items });
  });
  return { ...device, state: s };
}

const SHARED = Buffer.from('ZmVay1EQVFOaZhwQ4Kv81ypLAZNczV9sG4KkseXWn1NEk6cXmPKO/MCa9sryslvLCFMnNe4Z4CPXzToowvhHvA==', 'base64');
export async function philips({ modern = true } = {}) {
  const s = { power: 'On', current: 15, muted: false, source: 'hdmi1', keys: [], launched: [], user: '', key: 'abc123', granted: false };
  const md5 = (t) => createHash('md5').update(t).digest('hex');
  const answer = ({ method, path, body, headers }) => {
    const [, api, ...rest] = path.split('/');
    const what = rest.join('/');
    if (what === 'system') return [200, modern ? { name: 'TV', model: '55OLED806', api_version: { Major: 6 }, featuring: { systemfeatures: { secured_transport: 'true' } } } : { name: 'Kitchen TV', model: '', api_version: { Major: 1 } }];
    if (api !== (modern ? '6' : '1')) return [404, ''];
    if (what === 'pair/request') { s.user = body.device.id; return [200, { error_id: 'SUCCESS', auth_key: s.key, timestamp: 4711 }]; }
    if (modern) {
      const auth = headers.authorization ?? '';
      const part = (k) => new RegExp(`\\b${k}="?([^",]+)`).exec(auth)?.[1];
      const right = md5(`${md5(`${s.user}:XTV:${s.key}`)}:n1:${part('nc')}:${part('cnonce')}:auth:${md5(`${method}:${path}`)}`);
      if (part('response') !== right || (!s.granted && what !== 'pair/grant')) return [401, '', { 'WWW-Authenticate': 'Digest realm="XTV", nonce="n1", qop="auth"' }];
      if (what === 'pair/grant') { s.granted = body.auth.pin === '1234' && body.auth.auth_signature === createHmac('sha1', SHARED).update('47111234').digest('base64'); return [200, { error_id: s.granted ? 'SUCCESS' : 'INVALID_PIN' }]; }
    }
    if (method === 'GET') {
      return { 'audio/volume': [200, { current: s.current, muted: s.muted, min: 0, max: 60 }], ...(modern ? { powerstate: [200, { powerstate: s.power }], applications: [200, { applications: [{ id: 'yt', label: 'YouTube', intent: { component: { packageName: 'com.google.android.youtube.tv', className: 'Main' } } }] }], 'activities/current': [200, { component: { packageName: 'com.google.android.youtube.tv', className: 'Shell' } }] } : { sources: [200, { hdmi1: { name: 'Console' }, tv: { name: 'Watch TV' } }], 'sources/current': [200, { id: s.source }] }) }[what];
    }
    if (what === 'audio/volume') Object.assign(s, body);
    else if (what === 'input/key') { s.keys.push(body.key); if (body.key === 'Standby') s.power = 'Standby'; } else if (what === 'powerstate') s.power = body.powerstate;
    else if (what === 'activities/launch') s.launched.push(body.intent.component.packageName);
    else if (what === 'sources/current') s.source = body.id;
    return [200, ''];
  };
  const device = await (modern ? safeSite(answer) : site(answer));
  return { ...device, state: s };
}
