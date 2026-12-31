// Stand-ins for real devices, each speaking its brand's own protocol, so connections can be tested without the hardware.
// Also runs on its own with the real port numbers: node test/fakes.js roku
import { createCipheriv, createDecipheriv, createHash, diffieHellman, generateKeyPairSync, randomBytes, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import dgram from 'node:dgram';
import { mkdtempSync, readFileSync } from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import tls from 'node:tls';
import { WebSocketServer } from 'ws';
import { pretendBuilder } from '../web/src/preview-esphome.js';
import { derive, FRAME, Frames, publicKey, rawPublic, readTags, seal, srp, unseal, writeTags } from '../server/lib/companion.js';
import { unwrapper, wrap } from '../integrations/onkyo.js';
import { decode, encode } from '../server/lib/cast-channel.js';
import { decode as readEsp, encode as writeEsp, readVarint, varint } from '../server/lib/esphome-messages.js';
import { Handshake } from '../server/lib/noise.js';
import { scramble, unscramble } from '../server/lib/tplink.js';

const listen = (server, port) => new Promise((r) => { server.listen(port, () => r(server.address().port)); });
async function web(port, handler) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks);
      const url = new URL(req.url, 'http://x');
      const json = (data, status = 200, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(data)); };
      const send = (data, status = 200, headers = {}) => { res.writeHead(status, headers); res.end(data); };
      const parsed = () => JSON.parse(body.toString() || '{}');
      if (handler({ req, res, url, path: url.pathname, q: url.searchParams, body, parsed, json, send }) === undefined && !res.writableEnded) send('Not found', 404);
    });
  });
  return { server, port: await listen(server, port), close: () => { server.closeAllConnections(); server.close(); } };
}

export async function hue(port = 0) {
  const s = { pressed: false, user: 'secret-hue-key', lights: {
    1: { name: 'Hue bulb', type: 'Extended color light', modelid: 'LCT', state: { on: false, bri: 127, hue: 0, sat: 254, ct: 366, colormode: 'ct', reachable: true }, capabilities: { control: { ct: { min: 153, max: 500 } } } },
    2: { name: 'Hue plug', type: 'On/Off plug-in unit', modelid: 'LOM', state: { on: true, reachable: false } },
  }, sensors: { 5: { name: 'Porch sensor', type: 'ZLLPresence', state: { presence: true }, config: { battery: 80, reachable: true } }, 6: { name: 'Porch temperature', type: 'ZLLTemperature', state: { temperature: 2150 }, config: {} }, 7: { name: 'Daylight', type: 'Daylight', state: {} } } };
  const w = await web(port, ({ req, path, parsed, json }) => {
    if (path === '/api/config') return json({ name: 'Test bridge', bridgeid: 'HUE001', swversion: '1041302' }) ?? true;
    if (path === '/api' && req.method === 'POST') return json([s.pressed ? { success: { username: s.user } } : { error: { type: 101, description: 'link button not pressed' } }]) ?? true;
    const m = new RegExp(`^/api/${s.user}/(lights|sensors)(?:/(\\d+)/state)?$`).exec(path);
    if (!m) return json([{ error: { type: 1, description: 'unauthorized user' } }]) ?? true;
    if (m[2]) { const b = parsed(); Object.assign(s.lights[m[2]].state, b, b.hue !== undefined ? { colormode: 'hs' } : b.ct ? { colormode: 'ct' } : {}); return json([{ success: {} }]) ?? true; }
    return json(s[m[1]]) ?? true;
  });
  return { ...w, state: s };
}

/** A Hue Bridge with API v2: HTTPS, everything in one list, and news over a connection that stays open. */
export async function hue2(port = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'hue-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key', '-out', 'cert', '-days', '30', '-subj', '/CN=ecb5fafffe000001'], { cwd: dir, stdio: 'ignore' });
  const ref = (rid, rtype) => ({ rid, rtype });
  const device = (id, name, product_name, services, archetype = 'classic_bulb') => ({ id, type: 'device', metadata: { name, archetype }, product_data: { product_name, model_id: 'X', product_archetype: archetype }, services });
  const link = (owner, status = 'connected') => ({ id: `zb-${owner}`, type: 'zigbee_connectivity', owner: ref(owner, 'device'), status });
  const light = (id, n, owner, more = {}) => ({ id, id_v1: `/lights/${n}`, type: 'light', owner: ref(owner, 'device'), metadata: { name: 'old name' }, on: { on: false }, mode: 'normal', ...more });
  const room = (id, name, devices, type = 'room') => ({ id, type, metadata: { name }, children: devices.map((d) => ref(d, 'device')), services: [] });
  const scene = (id, name, group, type = 'scene') => ({ id, type, metadata: { name }, group: ref(group, 'room') });
  const s = {
    key: 'secret-hue-key', known: true, pressed: true, busy: 0, most: 0, now: 0, puts: [], lists: 0, listeners: new Set(),
    all: [
      { id: 'br', type: 'bridge', bridge_id: 'ecb5fafffe000001' },
      device('d1', 'Hue bulb', 'Hue color lamp'), link('d1'),
      light('l1', 1, 'd1', { dimming: { brightness: 50.2 }, color: { xy: { x: 0.17, y: 0.7 } }, color_temperature: { mirek: 366, mirek_valid: true, mirek_schema: { mirek_minimum: 153, mirek_maximum: 500 } } }),
      device('d2', 'Hue plug', 'Hue smart plug', [], 'plug'), link('d2', 'connectivity_issue'), light('l2', 2, 'd2', { on: { on: true } }),
      device('d3', 'White lamp', 'Hue white lamp'), light('l3', 3, 'd3', { dimming: { brightness: 100 } }),
      device('d5', 'Porch sensor', 'Hue motion sensor'), link('d5'), { id: 'p5', type: 'device_power', owner: ref('d5', 'device'), power_state: { battery_state: 'normal', battery_level: 80 } },
      { id: 'm5', id_v1: '/sensors/5', type: 'motion', owner: ref('d5', 'device'), enabled: true, motion: { motion: true, motion_valid: true, motion_report: { changed: 'x', motion: true } } },
      { id: 't6', id_v1: '/sensors/6', type: 'temperature', owner: ref('d5', 'device'), enabled: true, temperature: { temperature: 21.46, temperature_valid: true } },
      device('d8', 'Back door', 'Hue secure contact sensor'), { id: 'c8', type: 'contact', owner: ref('d8', 'device'), enabled: true, contact_report: { changed: 'x', state: 'no_contact' } },
      { id: 'mc', type: 'motion_area_configuration', name: 'Sofa area', group: ref('r1', 'room') }, { id: 'ma', type: 'convenience_area_motion', owner: ref('mc', 'motion_area_configuration'), enabled: true },
      device('d9', 'Dimmer switch', 'Hue dimmer switch'), { id: 'b9', type: 'button', owner: ref('d9', 'device') },
      room('r1', 'Den', ['d1', 'd3']), room('z1', 'Evening', ['d1'], 'zone'),
      scene('s2', 'Relax', 'r1'), scene('s1', 'Energize', 'r1'), scene('s3', 'Natural light', 'r1', 'smart_scene'), scene('s4', 'Movie', 'z1'),
    ],
  };
  const tell = (type, data) => { for (const l of s.listeners) l.write(`id: 1:0\ndata: ${JSON.stringify([{ creationtime: 'x', id: 'e', type, data }])}\n\n`); };
  const find = (id) => s.all.find((r) => r.id === id);
  const server = https.createServer({ key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) }, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', async () => {
      const json = (data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      if (req.url === '/api/config') return json({ name: 'New bridge', bridgeid: 'ECB5FAFFFE000001', swversion: '1967054020' });
      if (req.url === '/api' && req.method === 'POST') return json([s.pressed ? { success: { username: s.key } } : { error: { type: 101 } }]);
      if (s.old && req.url.endsWith('/lights')) return json({ 1: { name: 'Hue bulb', type: 'Dimmable light', state: { on: true, bri: 254 } } });
      if (s.old && req.url.endsWith('/sensors')) return json({});
      if (s.old) return json({}, 404);
      if (!s.known || req.headers['hue-application-key'] !== s.key) return json({ errors: [{ description: 'unauthorized' }] }, 403);
      if (req.url === '/eventstream/clip/v2') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(': hi\n\n');
        s.listeners.add(res);
        res.on('close', () => s.listeners.delete(res));
        return undefined;
      }
      s.now += 1;
      s.most = Math.max(s.most, s.now);
      await new Promise((r) => { setTimeout(r, 15); });
      s.now -= 1;
      if (s.busy > 0) { s.busy -= 1; return json({ errors: [] }, 429); }
      const [, type, id] = /^\/clip\/v2\/resource(?:\/(\w+))?(?:\/(\w+))?$/.exec(req.url) ?? [];
      if (req.method === 'GET') { if (!type) s.lists += 1; return json({ errors: [], data: s.all.filter((r) => !type || r.type === type) }); }
      if (find(id)?.type !== type) return json({ errors: [{ description: 'Not Found' }] }, 404);
      const set = JSON.parse(body);
      s.puts.push([id, set]);
      if (type === 'light') {
        // The bulb can't make every color, and the bridge says which one it became.
        const news = { ...set, ...(set.color ? { color: { xy: { x: 0.17, y: 0.69 } }, color_temperature: { mirek: null, mirek_valid: false } } : {}), ...(set.color_temperature ? { color_temperature: { ...set.color_temperature, mirek_valid: true } } : {}) };
        s.change(id, news);
      }
      return json({ errors: [], data: [ref(id, type)] });
    });
  });
  /** Changes something on the bridge and tells everyone who listens, with only the part that changed. */
  s.change = (id, news) => {
    const r = find(id);
    for (const [k, v] of Object.entries(news)) r[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...r[k], ...v } : v;
    tell('update', [{ id, type: r.type, owner: r.owner, ...news }]);
  };
  s.add = (...list) => { s.all.push(...list); tell('add', list); };
  s.remove = (id) => { const r = find(id); s.all = s.all.filter((x) => x !== r); tell('delete', [{ id, type: r.type }]); };
  s.make = { device, light };
  return { port: await listen(server, port), state: s, close: () => { server.closeAllConnections(); server.close(); } };
}

export async function wled(port = 0) {
  const s = { on: true, bri: 128, seg: [{ col: [[255, 160, 0]] }] };
  const info = { ver: '0.15.0', name: 'Shelf strip', mac: 'WLED001', brand: 'WLED', leds: { count: 30 } };
  const w = await web(port, ({ req, path, parsed, json }) => {
    if (path === '/json/info') return json(info) ?? true;
    if (path === '/json') return json({ state: s, info }) ?? true;
    if (path === '/json/state' && req.method === 'POST') { Object.assign(s, parsed()); return json({ success: true }) ?? true; }
  });
  return { ...w, state: s };
}

export async function shelly1(port = 0) {
  const s = { relays: [{ ison: false }], meters: [{ power: 12.5 }], lights: [{ ison: true, brightness: 40 }] };
  const w = await web(port, ({ path, q, json }) => {
    if (path === '/shelly') return json({ type: 'SHSW-1', mac: 'SHELLY1', auth: false }) ?? true;
    if (path === '/status') return json(s) ?? true;
    if (path === '/settings') return json({ name: 'Old Shelly', relays: [{ name: 'Heater' }], lights: [{ name: null }] }) ?? true;
    if (path === '/relay/0') { s.relays[0].ison = q.get('turn') === 'on'; return json(s.relays[0]) ?? true; }
    if (path === '/light/0') { s.lights[0].ison = q.get('turn') === 'on'; if (q.get('brightness')) s.lights[0].brightness = Number(q.get('brightness')); return json(s.lights[0]) ?? true; }
  });
  return { ...w, state: s };
}

const sha = (x) => createHash('sha256').update(x).digest('hex');
export async function shelly2(port = 0, { password } = {}) {
  const s = { 'switch:0': { output: true, apower: 60 }, 'light:0': { output: false, brightness: 30 }, 'cover:0': { state: 'stopped', current_pos: 50, pos_control: true }, 'temperature:100': { tC: 19.5 }, 'humidity:100': { rh: 44 } };
  const w = await web(port, ({ req, url, path, q, json }) => {
    if (path === '/shelly') return json({ id: 'shellyplus', gen: 2, mac: 'SHELLY2', app: 'Plus2PM', name: 'New Shelly', auth_en: Boolean(password) }) ?? true;
    if (password) {
      const h = req.headers.authorization ?? '';
      const f = (k) => new RegExp(`${k}="?([^",]+)`).exec(h)?.[1];
      const good = h && f('response') === sha(`${sha(`admin:shellyplus:${password}`)}:${f('nonce')}:${f('nc')}:${f('cnonce')}:auth:${sha(`GET:${url.pathname}${url.search}`)}`);
      if (!good) return json({}, 401, { 'WWW-Authenticate': 'Digest qop="auth", realm="shellyplus", nonce="abc123", algorithm=SHA-256' }) ?? true;
    }
    if (path === '/rpc/Shelly.GetStatus') return json(s) ?? true;
    if (path === '/rpc/Shelly.GetConfig') return json({ sys: { device: { name: 'New Shelly' } }, 'switch:0': { name: 'Pump' }, 'light:0': { name: null }, 'cover:0': { name: 'Shade' } }) ?? true;
    if (path === '/rpc/Switch.Set') { s['switch:0'].output = q.get('on') === 'true'; return json({}) ?? true; }
    if (path === '/rpc/Light.Set') { s['light:0'].output = q.get('on') === 'true'; if (q.get('brightness')) s['light:0'].brightness = Number(q.get('brightness')); return json({}) ?? true; }
    if (path === '/rpc/Cover.GoToPosition') { s['cover:0'].current_pos = Number(q.get('pos')); return json(null) ?? true; }
    if (/^\/rpc\/Cover\.(Open|Close|Stop)$/.test(path)) { s['cover:0'].current_pos = path.endsWith('Open') ? 100 : path.endsWith('Close') ? 0 : 50; return json(null) ?? true; }
  });
  return { ...w, state: s };
}

export async function tasmota(port = 0) {
  const s = { POWER1: 'OFF', POWER2: 'ON', Dimmer: 60, HSBColor: '120,100,60', CT: 300, FanSpeed: 0 };
  const w = await web(port, ({ path, q, json }) => {
    if (path !== '/cm') return undefined;
    const [cmd, arg] = q.get('cmnd').split(' ');
    if (cmd === 'Status') return json({ Status: { DeviceName: 'Bench', FriendlyName: ['Bench relay', 'Bench lamp'] }, StatusNET: { Mac: 'TASMOTA1' }, StatusSTS: s }) ?? true;
    if (/^Power\d$/.test(cmd)) s[cmd.toUpperCase()] = arg;
    else if (cmd === 'HSBColor1') s.HSBColor = `${arg},${s.HSBColor.split(',').slice(1)}`;
    else if (cmd === 'HSBColor2') { const p = s.HSBColor.split(','); s.HSBColor = `${p[0]},${arg},${p[2]}`; } else s[cmd] = Number(arg);
    return json({ [cmd]: arg }) ?? true;
  });
  return { ...w, state: s };
}

export async function bond(port = 0) {
  const s = { locked: false, token: 'bond-token', dev: { a1: { power: 0, speed: 1, light: 0, brightness: 50 }, b2: { open: 1 } } };
  const about = { a1: { name: 'Porch fan', type: 'CF', location: 'Living room', actions: ['SetSpeed', 'TurnOn', 'TurnOff', 'TurnLightOn', 'TurnLightOff', 'SetBrightness'] }, b2: { name: 'Shade', type: 'MS', actions: ['Open', 'Close', 'Hold'] } };
  const w = await web(port, ({ req, path, parsed, json }) => {
    if (path === '/v2/sys/version') return json({ bondid: 'BOND01' }) ?? true;
    if (path === '/v2/token') return json(s.locked ? { locked: 1 } : { locked: 0, token: s.token }) ?? true;
    if (req.headers['bond-token'] !== s.token) return json({}, 401) ?? true;
    if (path === '/v2/devices') return json({ _: 'x', a1: { _: '1' }, b2: { _: '2' } }) ?? true;
    const [, , , id, part, action] = path.split('/');
    const d = s.dev[id];
    if (!part) return json(about[id]) ?? true;
    if (part === 'properties') return json({ max_speed: 6 }) ?? true;
    if (part === 'state') return json(d) ?? true;
    const { argument } = parsed();
    if (action === 'SetSpeed') Object.assign(d, { speed: argument, power: 1 });
    if (action === 'SetBrightness') Object.assign(d, { brightness: argument, light: 1 });
    if (action === 'TurnOn') d.power = 1;
    if (action === 'TurnOff') d.power = 0;
    if (action === 'TurnLightOn') d.light = 1;
    if (action === 'TurnLightOff') d.light = 0;
    if (action === 'Open') d.open = 1;
    if (action === 'Close') d.open = 0;
    return json({}) ?? true;
  });
  return { ...w, state: s };
}

export async function roku(port = 0, { box = false } = {}) {
  const s = { on: true, app: '12', playing: 'pause', keys: [], limited: false, blocked: false };
  const w = await web(port, ({ req, res, path, send }) => {
    res.setHeader('Server', 'Roku/15.0.4 UPnP/1.0 Roku/15.0.4');
    if (s.blocked) return send('', 403) ?? true;
    if (s.limited && path !== '/query/device-info') return send('ECP command not allowed in Limited mode.', 403) ?? true;
    if (box && path === '/query/device-info') return send('<device-info><udn>u</udn><serial-number>ULTRA1</serial-number><device-id>D1</device-id><model-name>Roku Ultra</model-name><user-device-name>Living room Roku</user-device-name><is-tv>false</is-tv><power-mode>PowerOn</power-mode></device-info>') ?? true;
    if (path === '/query/device-info') return send(`<device-info><serial-number>ROKU01</serial-number><model-name>TCL</model-name><user-device-name>Den &amp; Office TV</user-device-name><is-tv>true</is-tv><power-mode>${s.on ? 'PowerOn' : 'Ready'}</power-mode></device-info>`) ?? true;
    if (path === '/query/apps') return send('<apps><app id="12" type="appl" version="1">Netflix</app><app id="tvinput.hdmi1" type="tvin">HDMI 1</app></apps>') ?? true;
    if (path === '/query/active-app') return send(`<active-app><app id="${s.app}">x</app></active-app>`) ?? true;
    if (path === '/query/media-player') return send(`<player error="false" state="${s.playing}"></player>`) ?? true;
    if (req.method !== 'POST') return undefined;
    const [, kind, what] = path.split('/');
    if (kind === 'launch') s.app = what;
    if (kind === 'keypress') { s.keys.push(what); if (what === 'PowerOff') s.on = false; if (what === 'PowerOn') s.on = true; if (what === 'Play') s.playing = s.playing === 'play' ? 'pause' : 'play'; }
    return send('') ?? true;
  });
  return { ...w, state: s };
}

/** A home with a soundbar in the kitchen, a speaker with a line-in in the den, a stereo pair in the office and an old bridge. */
export async function sonos(port = 0) {
  const s = { state: 'PAUSED_PLAYBACK', volume: 20, mute: 0, actions: [], eq: {}, groups: [['K'], ['D'], ['O', 'O2'], ['B']], uri: {}, data: {}, queue: {}, radio: false, refuse: '' };
  const esc = (x) => x.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const RADIO = '<DIDL-Lite><item id="F0"><dc:title>Jazz &amp; Soul</dc:title><upnp:class>object.item.audioItem.audioBroadcast</upnp:class></item></DIDL-Lite>';
  const LIST = '<DIDL-Lite><item id="1006"><dc:title>Dinner</dc:title><upnp:class>object.container.playlistContainer</upnp:class></item></DIDL-Lite>';
  const favorite = (id, title, uri, about) => `<item id="FV:2/${id}" parentID="FV:2" restricted="false"><dc:title>${esc(title)}</dc:title><upnp:class>object.itemobject.item.sonos-favorite</upnp:class>${uri && `<res protocolInfo="x:*:*:*">${esc(uri)}</res>`}<r:type>instantPlay</r:type><r:resMD>${esc(about)}</r:resMD></item>`;
  const FAVORITES = `<DIDL-Lite>${favorite(3, 'Jazz & Soul', 'x-sonosapi-stream:s1?sid=254&flags=32', RADIO)}${favorite(7, 'Dinner', 'x-rincon-cpcontainer:1006', LIST)}${favorite(9, 'A page in the app', '', '')}</DIDL-Lite>`;
  const ABOUT = { K: ['Kitchen', 'Sonos Beam', 'HTControl'], D: ['Den', 'Sonos Five', 'AudioIn'], O: ['Office', 'Sonos One', ''], O2: ['Office', 'Sonos One', ''], B: ['Bridge', 'ZoneBridge', ''] };
  const id = (k) => (k === 'K' ? 'RINCON_1' : `RINCON_${k}`);
  const at = {};
  const speaker = (me, on) => web(on, ({ req, path, body, send }) => {
    const [room, model, service] = ABOUT[me];
    if (path === '/xml/device_description.xml') return send(`<root><device><manufacturer>Sonos, Inc.</manufacturer><modelName>${model}</modelName><UDN>uuid:${id(me)}</UDN><roomName>${room}</roomName><serviceList>${service && `<service><serviceType>urn:schemas-upnp-org:service:${service}:1</serviceType></service>`}</serviceList></device></root>`) ?? true;
    const action = /#(\w+)"/.exec(req.headers.soapaction ?? '')?.[1];
    if (!action) return undefined;
    const arg = (t) => new RegExp(`<${t}>([^<]*)`).exec(body)?.[1];
    const reply = (inner) => send(`<s:Envelope><s:Body><u:${action}Response>${inner}</u:${action}Response></s:Body></s:Envelope>`) ?? true;
    const no = () => send('<s:Fault><errorCode>701</errorCode></s:Fault>', 500) ?? true;
    const mine = s.groups.find((g) => g.includes(me));
    if (action === 'GetZoneGroupState') return reply(`<ZoneGroupState>${esc(`<ZoneGroupState><ZoneGroups>${s.groups.map((g) => `<ZoneGroup Coordinator="${id(g[0])}" ID="${g[0]}">${g.map((k) => `<ZoneGroupMember UUID="${id(k)}" Location="http://127.0.0.1:${at[k] ?? 1}/xml/device_description.xml" ZoneName="${ABOUT[k][0]}"${k === 'O2' ? ' Invisible="1"' : ''}${k === 'B' ? ' IsZoneBridge="1"' : ''}/>`).join('')}</ZoneGroup>`).join('')}</ZoneGroups></ZoneGroupState>`)}</ZoneGroupState>`);
    if (action === 'Browse') {
      const [what, from, count, flag] = [arg('ObjectID').replace(/&amp;/g, '&'), Number(arg('StartingIndex')), Number(arg('RequestedCount')), arg('BrowseFlag')];
      if (what === 'FV:2') return reply(`<Result>${esc(FAVORITES)}</Result><NumberReturned>3</NumberReturned>`);
      const thing = (tag, oid, title, type, uri, by = '') => `<${tag} id="${esc(oid)}" parentID="x"><dc:title>${esc(title)}</dc:title><upnp:class>object.${type}</upnp:class>${by && `<dc:creator>${esc(by)}</dc:creator>`}${uri && `<res protocolInfo="x">${esc(uri)}</res>`}</${tag}>`;
      const song = (n) => thing('item', `S://nas/${n}.mp3`, `Song & ${n}`, 'item.audioItem.musicTrack', `x-file-cifs://nas/${n}.mp3`, 'The Fakes');
      const all = {
        'A:TRACKS': Array.from({ length: 60 }, (_, i) => song(i + 1)), 'SQ:': [thing('container', 'SQ:4', 'Road trip', 'container.playlistContainer', 'file:///jffs/settings/savedqueues.rsq#4')], 'SQ:4': [song(1), song(2)],
        'A:GENRE': [thing('container', 'A:GENRE/Jazz', 'Jazz', 'container.genre.musicGenre', '')], 'A:TRACKS:love%20%26%20peace': [song(7)], 'Q:0': (s.songs ?? []).map((n, i) => song(n).replace(/id="[^"]*"/, `id="Q:0/${i + 1}"`)),
      };
      const known = flag === 'BrowseMetadata' ? Object.values(all).flat().filter((x) => x.includes(` id="${what}"`)).slice(0, 1) : all[what];
      if (!known) return no();
      const part = known.slice(from, from + count);
      return reply(`<Result>${esc(`<DIDL-Lite>${part.join('')}</DIDL-Lite>`)}</Result><NumberReturned>${part.length}</NumberReturned><TotalMatches>${known.length}</TotalMatches>`);
    }
    if (action === 'GetHouseholdID') return reply('<CurrentHouseholdID>Sonos_home&amp;1</CurrentHouseholdID>');
    if (action === 'GetString') return reply('<StringValue>00-0E-58:1</StringValue>');
    if (action === 'ListAvailableServices') return reply(`<AvailableServiceDescriptorList>${esc(s.services ?? '<Services SchemaVersion="1"></Services>')}</AvailableServiceDescriptorList>`);
    if (action === 'GetVolume') return reply(`<CurrentVolume>${s.volume}</CurrentVolume>`);
    if (action === 'GetMute') return reply(`<CurrentMute>${s.mute}</CurrentMute>`);
    if (action === 'GetTransportInfo') return reply(`<CurrentTransportState>${s.state}</CurrentTransportState>`);
    if (action === 'GetMediaInfo') return reply(`<NrTracks>${s.queue[me] ?? 0}</NrTracks><CurrentURI>${s.uri[me] ?? ''}</CurrentURI><CurrentURIMetaData>${s.data[me] ?? ''}</CurrentURIMetaData>`);
    if (action === 'GetPositionInfo') {
      return reply(`<Track>${s.track ?? 0}</Track><TrackMetaData>${esc(/x-sonosapi-stream/.test(s.uri[me]) ? '<DIDL-Lite><item><r:streamContent>TYPE=SNG|TITLE So What|ARTIST Miles Davis|ALBUM Kind of Blue</r:streamContent><dc:title>stream?sid=254</dc:title></item></DIDL-Lite>' : '<DIDL-Lite><item><dc:title>Rock &amp; Roll</dc:title><dc:creator>The Fakes</dc:creator></item></DIDL-Lite>')}</TrackMetaData>`);
    }
    s.actions.push(`${me}:${action}`);
    if (s.refuse === action) return no();
    if (action === 'SetVolume') s.volume = Number(arg('DesiredVolume'));
    if (action === 'SetMute') s.mute = Number(arg('DesiredMute'));
    if (action === 'SetEQ') s.eq[arg('EQType')] = arg('DesiredValue');
    if (action === 'BecomeCoordinatorOfStandaloneGroup') s.groups = [...s.groups.map((g) => g.filter((k) => k !== me)).filter((g) => g.length), [me]];
    if (action === 'SetAVTransportURI') {
      const uri = arg('CurrentURI');
      if (uri.startsWith('x-rincon:')) {
        s.groups = s.groups.map((g) => g.filter((k) => k !== me)).filter((g) => g.length);
        s.groups.find((g) => id(g[0]) === uri.slice(9)).push(me);
      } else { s.uri[me] = uri; s.data[me] = arg('CurrentURIMetaData'); }
    }
    if (action === 'RemoveAllTracksFromQueue') s.queue[me] = 0;
    if (action === 'AddURIToQueue') { s.queue[me] = 12; s.added = [arg('EnqueuedURI'), arg('EnqueuedURIMetaData')]; s.place = arg('DesiredFirstTrackNumberEnqueued'); s.next = arg('EnqueueAsNext'); return reply('<FirstTrackNumberEnqueued>5</FirstTrackNumberEnqueued>'); }
    if (action === 'Seek') s.track = Number(arg('Target'));
    if (action === 'RemoveTrackFromQueue') s.removed = arg('ObjectID');
    // Only the one that leads the group takes these.
    if (['Play', 'Pause', 'Stop', 'Next', 'Previous'].includes(action) && mine[0] !== me) return no();
    if (action === 'Play') s.state = 'PLAYING';
    if (action === 'Pause') s.state = 'PAUSED_PLAYBACK';
    if (action === 'Stop') s.state = 'STOPPED';
    return reply('');
  });
  const all = [await speaker('K', port), await speaker('D', 0), await speaker('O', 0)];
  Object.assign(at, { K: all[0].port, D: all[1].port, O: all[2].port, O2: all[2].port });
  return { ...all[0], state: s, den: all[1].port, close: () => all.forEach((x) => x.close()) };
}

/** A music service the way Sonos speakers use one: someone signs in on its page, and it now and then renews the token. */
export async function sonosService() {
  const s = { signedIn: false, token: 'one', got: [], renew: false };
  const w = await web(0, ({ req, path, body, send }) => {
    if (path === '/map.xml') return send('<Presentation><PresentationMap><Match><SearchCategories><Category id="tracks" mappedId="find:track"/><Category id="albums" mappedId="find:album"/></SearchCategories></Match></PresentationMap></Presentation>') ?? true;
    const action = /#(\w+)"/.exec(req.headers.soapaction ?? '')?.[1];
    if (!action) return undefined;
    const arg = (t) => new RegExp(`<${t}>([^<]*)`).exec(body)?.[1];
    s.got.push([action, arg('id') ?? '', arg('householdId') ?? '', arg('token') ?? '']);
    const reply = (inner) => send(`<soap:Envelope><soap:Body><ns:${action}Response>${inner}</ns:${action}Response></soap:Body></soap:Envelope>`) ?? true;
    const no = (code, detail = '') => send(`<soap:Envelope><soap:Body><soap:Fault><faultcode>Client.${code}</faultcode><faultstring>${code}</faultstring><detail>${detail}</detail></soap:Fault></soap:Body></soap:Envelope>`, 500) ?? true;
    if (action === 'getAppLink') return reply('<ns:getAppLinkResult><ns:authorizeAccount><ns:deviceLink><ns:regUrl>https://music.example/link?code=AB&amp;x=1</ns:regUrl><ns:linkCode>AB12</ns:linkCode><ns:showLinkCode>true</ns:showLinkCode></ns:deviceLink></ns:authorizeAccount></ns:getAppLinkResult>');
    if (action === 'getDeviceAuthToken') return s.signedIn && arg('linkCode') === 'AB12' ? reply(`<ns:getDeviceAuthTokenResult><ns:authToken>${s.token}</ns:authToken><ns:privateKey>k</ns:privateKey></ns:getDeviceAuthTokenResult>`) : no('NOT_LINKED_RETRY');
    if (arg('token') !== s.token) return s.renew ? no('TokenRefreshRequired', `<ms:RefreshAuthTokenResult><ms:authToken>${s.token}</ms:authToken><ms:privateKey>k2</ms:privateKey></ms:RefreshAuthTokenResult>`) : no('AuthTokenExpired');
    const from = Number(arg('index'));
    const song = (n) => `<ns:mediaMetadata><ns:id>track:${n}</ns:id><ns:itemType>track</ns:itemType><ns:title>Song &amp; ${n}</ns:title><ns:mimeType>audio/flac</ns:mimeType><ns:trackMetadata><ns:artist><![CDATA[Oak & Ember]]></ns:artist><ns:canPlay>true</ns:canPlay></ns:trackMetadata></ns:mediaMetadata>`;
    if (action === 'search') return reply(`<ns:searchResult><ns:index>0</ns:index><ns:count>1</ns:count><ns:total>1</ns:total>${song(arg('term'))}</ns:searchResult>`);
    if (arg('id') === 'root') return reply('<ns:getMetadataResult><ns:index>0</ns:index><ns:count>2</ns:count><ns:total>2</ns:total><ns:mediaCollection><ns:id>ST:0:7</ns:id><ns:itemType>program</ns:itemType><ns:title>Miles Radio</ns:title><ns:canPlay>true</ns:canPlay></ns:mediaCollection><ns:mediaCollection><ns:id>album:9</ns:id><ns:itemType>album</ns:itemType><ns:title>Blue Hours</ns:title><ns:artist>Nora</ns:artist><ns:canPlay>true</ns:canPlay></ns:mediaCollection></ns:getMetadataResult>');
    const songs = Array.from({ length: 60 }, (_, i) => song(i + 1)).slice(from, from + Number(arg('count')));
    return reply(`<ns:getMetadataResult><ns:index>${from}</ns:index><ns:count>${songs.length}</ns:count><ns:total>60</ns:total>${songs.join('')}</ns:getMetadataResult>`);
  });
  const service = (id, name, auth) => `<Service Id="${id}" Name="${name}" SecureUri="http://127.0.0.1:${w.port}/smapi"><Policy Auth="${auth}" PollInterval="30"/><Presentation><PresentationMap Version="1" Uri="http://127.0.0.1:${w.port}/map.xml"/></Presentation></Service>`;
  return { ...w, state: s, list: `<Services SchemaVersion="1">${service(236, 'Pandora', 'AppLink')}${service(9, 'Spotify', 'AppLink')}${service(38, 'Old &amp; closed', 'UserId')}</Services>` };
}

/** Three speakers in one HEOS system. Like the real ones, it answers in two steps when something takes long, and sends news on its own. */
export async function heos(port = 0) {
  const player = (name, model, pid, more) => ({ name, pid, model, version: '3.34.0', ip: '127.0.0.1', network: 'wifi', lineout: 0, serial: `S${pid}`, state: 'stop', level: 20, mute: 'off', now: {}, ...more });
  const s = { got: [], account: null, players: [player('Kitchen', 'Denon Home 150', 11), player('Den %26 Bar', 'Denon Home Sound Bar 550', -22), player('Rack', 'HEOS Link', 33, { lineout: 2 })], groups: [],
    favorites: [{ container: 'no', mid: 's1', type: 'station', playable: 'yes', name: 'Jazz %26 Soul' }, { container: 'no', mid: 'cat/2', type: 'station', playable: 'yes', name: 'Dinner' }], queue: ['One', 'Two %26 a half'], refuse: '' };
  const socks = new Set();
  const tell = (command, message) => { for (const x of socks) if (x.news) x.write(`${JSON.stringify({ heos: { command: `event/${command}`, ...(message && { message }) } })}\r\n`); };
  const server = net.createServer((sock) => {
    socks.add(sock);
    sock.on('close', () => socks.delete(sock));
    sock.on('error', () => {});
    let buffer = '';
    sock.on('data', (d) => {
      const lines = (buffer + d).split('\r\n');
      buffer = lines.pop();
      for (const line of lines) {
        const [, command, query = ''] = /^heos:\/\/([\w/]+)(?:\?(.*))?$/.exec(line);
        const q = Object.fromEntries(query.split('&').filter(Boolean).map((x) => { const [k, v] = x.split('='); return [k, v.replace(/%(25|26|3D)/g, (_, c) => String.fromCharCode(parseInt(c, 16)))]; }));
        const p = s.players.find((x) => String(x.pid) === q.pid);
        const answer = (message, payload, result = 'success') => sock.write(`${JSON.stringify({ heos: { command, result, message }, ...(payload && { payload }) })}\r\n`);
        const no = (eid, text) => answer(`eid=${eid}&text=${text}&${query}`, null, 'fail');
        const at = (state) => { p.state = state; answer(query); tell('player_state_changed', `pid=${p.pid}&state=${state}`); };
        const plays = (now) => { p.now = now; answer(query); p.state = 'play'; tell('player_state_changed', `pid=${p.pid}&state=play`); tell('player_now_playing_changed', `pid=${p.pid}`); };
        if (!/get_|browse\/browse|register|heart/.test(command)) s.got.push(line.slice(7));
        if (s.refuse === command) { no(14, 'cannot play'); continue; }
        if (command === 'system/register_for_change_events') { sock.news = q.enable === 'on'; answer(query); }
        else if (command === 'system/heart_beat') answer('');
        else if (command === 'system/sign_in') {
          answer(`command under process&${query}`);
          setTimeout(() => { if (q.pw !== 'p&ss=1%') { no(6, 'Invalid Credentials.'); return; } s.account = q.un; answer(`signed_in&un=${q.un}`); }, 20);
        } else if (command === 'player/get_players') answer('', s.players.map(({ state, level, mute, now, ...x }) => x));
        else if (command === 'group/get_groups') answer('', s.groups);
        else if (command === 'player/get_play_state') answer(`pid=${q.pid}&state=${p.state}`);
        else if (command === 'player/get_volume') answer(`pid=${q.pid}&level=${p.level}`);
        else if (command === 'player/get_mute') answer(`pid=${q.pid}&state=${p.mute}`);
        else if (command === 'player/get_now_playing_media') answer(`pid=${q.pid}`, p.now);
        else if (command === 'browse/browse' && q.sid === '1028') { if (s.account) { answer(`command under process&sid=1028`); answer('sid=1028&returned=2&count=2', s.favorites); } else no(8, 'User not logged in'); }
        else if (command === 'browse/browse' && q.sid === '1027') answer('sid=1027&returned=1&count=1', [{ name: 'Den %26 Bar', sid: -22, type: 'heos_service' }]);
        else if (command === 'browse/get_music_sources' && s.old && q.refresh) no(1, 'Unrecognized Command');
        else if (command === 'browse/get_music_sources') answer('', [{ name: 'Pandora', type: 'music_service', sid: 1, available: String(Boolean(s.account)) }, { name: 'Deezer', type: 'music_service', sid: 5, available: 'false' }, ...(s.tuneIn === 'missing' ? [] : [{ name: 'TuneIn', type: 'music_service', sid: 3, available: 'false' }]), { name: 'TIDAL', type: 'music_service', sid: 10, available: String(Boolean(s.account)) }, { name: 'AUX Input', type: 'heos_service', sid: 1027, available: 'true' }, { name: 'Favorites', type: 'heos_service', sid: 1028, available: 'true' }]);
        else if (command === 'browse/get_search_criteria') { if (q.sid === '3') answer('sid=3', [{ name: 'Station', scid: 4, wildcard: 'no' }]); else if (q.sid === '10') answer('sid=10', [{ name: 'Artist', scid: 1 }, { name: 'Track', scid: 3, cid: 'SEARCHED_TRACKS-', playable: 'yes' }]); else no(4, 'unsupported'); }
        // TuneIn as Denon describes it: no parts on the first page, a length of 0 when it isn't known, and stations from a search without a place.
        else if (q.sid === '3' && command === 'browse/browse' && !q.cid) { if (q.range) no(3, 'Wrong Number of Command Arguments'); else answer('sid=3&returned=1&count=1', [{ container: 'yes', type: 'container', playable: 'no', cid: 'c%3a1%253D', name: 'Local Radio' }]); }
        else if (q.sid === '3' && command === 'browse/browse') {
          const [from, to] = q.range.split(',').map(Number);
          if (!line.includes('cid=c%3a1%253D')) { no(2, 'ID Not Valid'); continue; }
          const all = Array.from({ length: 70 }, (_, i) => ({ container: 'no', type: 'station', playable: 'yes', mid: `s${i + 1}`, name: `Station ${i + 1}` })).slice(from, to + 1);
          answer(`command under process&${query}`);
          answer(`${query}&returned=${all.length}&count=0`, all);
        } else if (q.sid === '3' && command === 'browse/search') answer(`${query}&returned=1&count=1`, [{ container: 'no', mid: 's900', type: 'station', playable: 'yes', name: 'Jazz FM' }]);
        else if (q.sid === '3' && command === 'browse/play_stream' && q.mid === 's900' && 'cid' in q) no(2, 'ID Not Valid');
        else if (q.sid === '3' && command === 'browse/play_stream' && q.mid === 's2') no(14, 'Media Can not be Played');
        else if (command === 'browse/search') { s.searched = q; answer(`command under process&${query}`); answer(`${query}&returned=1&count=1`, [{ container: 'no', mid: '77', type: 'song', artist: 'Audrey', album: 'Films', album_id: '70', playable: 'yes', name: 'Moon %26 River' }]); }
        else if (command === 'browse/browse' && q.sid === '1') answer('sid=1&returned=1&count=1', [{ container: 'no', type: 'station', playable: 'yes', mid: 'p%261', name: 'Miles Radio' }]);
        else if (command === 'browse/browse' && q.sid === '10' && !q.cid) answer('sid=10&returned=1&count=1', [{ container: 'yes', type: 'album', cid: 'LIB%3D9', playable: 'yes', name: 'Blue Hours', artist: 'Audrey' }]);
        else if (command === 'browse/browse' && q.sid === '10') {
          const [from, to] = q.range.split(',').map(Number);
          const songs = Array.from({ length: 60 }, (_, i) => ({ container: 'no', type: 'song', playable: 'yes', mid: `m${i + 1}`, name: `Song ${i + 1}`, artist: 'Audrey', album: 'Blue Hours' })).slice(from, to + 1);
          answer(`sid=10&cid=${q.cid}&returned=${songs.length}&count=60`, songs);
        } else if (command === 'player/get_queue') { const [from, to] = q.range.split(',').map(Number); answer(`pid=${q.pid}&count=${s.queue.length}`, s.queue.map((song, i) => ({ song, artist: 'Audrey', qid: i + 1 })).slice(from, to + 1)); }
        else if (command === 'browse/browse') answer(`sid=${q.sid}&returned=2&count=2`, [['inputs/hdmi_arc_1', 'HDMI ARC'], ['inputs/aux_in_1', 'AUX In']].map(([mid, name]) => ({ container: 'no', type: 'station', playable: 'yes', mid, name: `Den %26 Bar - ${name}` })));
        else if (command === 'browse/play_preset') plays(q.preset === '1' ? { type: 'station', song: 'So What', station: 'Jazz %26 Soul', artist: 'Miles Davis', mid: 's1', sid: 3 } : { type: 'station', song: 'Moon River', station: 'Dinner', artist: 'Audrey', mid: 'song-77', sid: 13 });
        else if (command === 'browse/play_input') plays({ type: 'station', station: 'whatever', mid: q.input, sid: 1027 });
        else if (command === 'player/set_play_state') { if (q.state === 'pause' && p.now.sid === 1027) no(7, 'Command not executed.'); else at(q.state); }
        else if (command === 'player/set_volume' || command === 'player/set_mute') { if (q.level) p.level = Number(q.level); if (q.state) p.mute = q.state; answer(query); tell('player_volume_changed', `pid=${p.pid}&level=${p.level}&mute=${p.mute}`); }
        else if (command === 'group/set_group') {
          const pids = q.pid.split(',').map(Number);
          // Someone who's in another group can't be taken from it.
          if (s.groups.some((g) => g.gid !== pids[0] && g.players.some((m) => pids.includes(m.pid)))) { no(3, 'busy'); continue; }
          s.groups = s.groups.filter((g) => g.gid !== pids[0]);
          if (pids.length > 1) s.groups.push({ name: 'Group', gid: pids[0], players: pids.map((pid, i) => ({ name: 'x', pid, role: i ? 'member' : 'leader' })).reverse() });
          answer(query);
          tell('groups_changed');
        } else answer(query);
      }
    });
  });
  return { state: s, tell, port: await listen(server, port), drop: () => { for (const x of socks) x.destroy(); }, close: () => { for (const x of socks) x.destroy(); server.close(); } };
}

export async function kasaOld(port = 0) {
  const s = { system: { get_sysinfo: { deviceId: 'KASA01', mac: 'AA:BB', alias: 'Desk strip', model: 'HS300', children: [{ id: '00', alias: 'Lamp', state: 0 }, { id: '01', alias: 'Printer', state: 1 }] } } };
  const server = net.createServer((sock) => {
    let all = Buffer.alloc(0);
    sock.on('error', () => {});
    sock.on('data', (c) => {
      all = Buffer.concat([all, c]);
      if (all.length < 4 || all.length < 4 + all.readUInt32BE(0)) return;
      const ask = JSON.parse(unscramble(all.subarray(4)));
      let reply = s;
      if (ask.system.set_relay_state) {
        for (const child of s.system.get_sysinfo.children) if (ask.context.child_ids.includes(`KASA01${child.id}`)) child.state = ask.system.set_relay_state.state;
        reply = { system: { set_relay_state: { err_code: 0 } } };
      }
      const out = scramble(Buffer.from(JSON.stringify(reply)));
      const head = Buffer.alloc(4);
      head.writeUInt32BE(out.length);
      // Split on purpose: real replies don't arrive in one piece either.
      sock.write(head);
      setTimeout(() => sock.write(out.subarray(0, 20)), 5);
      setTimeout(() => sock.write(out.subarray(20)), 10);
    });
  });
  return { port: await listen(server, port), state: s, close: () => server.close() };
}

export async function tapo(port = 0, { email = 'alex@example.com', password = 'hunter22' } = {}) {
  const h = (t, ...p) => createHash(t).update(Buffer.concat(p.map((x) => Buffer.from(x)))).digest();
  const auth = h('sha256', h('sha1', email), h('sha1', password));
  const s = { device_id: 'TAPO1', mac: 'CC:DD', model: 'L530', nickname: Buffer.from('Reading light').toString('base64'), device_on: false, brightness: 50, hue: 0, saturation: 100, color_temp: 2700, color_temp_range: [2500, 6500] };
  let ses;
  const w = await web(port, ({ req, path, q, body, send }) => {
    if (path === '/app/handshake1') {
      const remote = randomBytes(16);
      ses = { local: body, remote };
      return send(Buffer.concat([remote, h('sha256', body, remote, auth)]), 200, { 'Set-Cookie': 'TP_SESSIONID=abc;TIMEOUT=86400' }) ?? true;
    }
    if (!ses || req.headers.cookie !== 'TP_SESSIONID=abc') return send('', 403) ?? true;
    const { local, remote } = ses;
    if (path === '/app/handshake2') return send('', body.equals(h('sha256', remote, local, auth)) ? 200 : 403) ?? true;
    if (path === '/app/request') {
      const mix = (l) => h('sha256', l, local, remote, auth);
      const seq = Buffer.alloc(4);
      seq.writeInt32BE(Number(q.get('seq')));
      if (!body.subarray(0, 32).equals(h('sha256', mix('ldk').subarray(0, 28), seq, body.subarray(32)))) return send('', 403) ?? true;
      const iv = Buffer.concat([mix('iv').subarray(0, 12), seq]);
      const key = mix('lsk').subarray(0, 16);
      const d = createDecipheriv('aes-128-cbc', key, iv);
      const ask = JSON.parse(Buffer.concat([d.update(body.subarray(32)), d.final()]));
      if (ask.method === 'set_device_info') Object.assign(s, ask.params);
      const c = createCipheriv('aes-128-cbc', key, iv);
      const out = Buffer.concat([c.update(JSON.stringify({ error_code: 0, result: ask.method === 'get_device_info' ? s : {} })), c.final()]);
      return send(Buffer.concat([h('sha256', mix('ldk').subarray(0, 28), seq, out), out])) ?? true;
    }
  });
  return { ...w, state: s, drop: () => { ses = null; } };
}

export async function lg(port = 0) {
  const s = { accept: true, volume: 15, muted: false, app: 'netflix', calls: [], buttons: [] };
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  const subs = new Set();
  let mine;
  const tell = () => { for (const [ws, id] of subs) ws.send(JSON.stringify({ type: 'response', id, payload: { returnValue: true, volumeStatus: { volume: s.volume, muteStatus: s.muted } } })); };
  wss.on('connection', (ws, req) => {
    if (req.url === '/pointer') { ws.on('message', (m) => s.buttons.push(/name:(\w+)/.exec(m)[1])); return; }
    let known = false;
    ws.on('close', () => { for (const x of subs) if (x[0] === ws) subs.delete(x); });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      const reply = (payload, type = 'response') => ws.send(JSON.stringify({ type, id: m.id, payload }));
      if (m.type === 'hello') return reply({ deviceOS: 'webOS', deviceUUID: 'LG-UUID' }, 'hello');
      if (m.type === 'register') {
        if (m.payload['client-key'] !== 'lg-key') { reply({ pairingType: 'PROMPT' }); if (!s.accept) return ws.send(JSON.stringify({ type: 'error', id: m.id, error: '403 User denied access' })); }
        known = true;
        return reply({ 'client-key': 'lg-key' }, 'registered');
      }
      if (!known) return ws.send(JSON.stringify({ type: 'error', id: m.id, error: '401 insufficient permissions' }));
      const uri = m.uri.replace('ssap://', '');
      if (m.type === 'subscribe') { if (uri === 'audio/getVolume') { subs.add([ws, m.id]); tell(); } if (uri.endsWith('getForegroundAppInfo')) reply({ appId: s.app }); return; }
      s.calls.push(uri);
      if (uri === 'audio/setVolume') { s.volume = m.payload.volume; tell(); }
      if (uri === 'audio/setMute') { s.muted = m.payload.mute; tell(); }
      reply({ returnValue: true, ...(uri === 'system/getSystemInfo' ? { modelName: 'OLED55' } : uri.endsWith('/getinfo') ? { wiredInfo: { macAddress: '00:11:22:33:44:55' } } : uri.endsWith('listLaunchPoints') ? { launchPoints: [{ id: 'netflix', title: 'Netflix' }] } : uri.endsWith('getExternalInputList') ? { devices: [{ appId: 'com.webos.app.hdmi1', label: 'HDMI 1' }] } : uri.endsWith('getPointerInputSocket') ? { socketPath: `ws://127.0.0.1:${mine}/pointer` } : {}) });
      if (uri === 'system/turnOff') setTimeout(() => ws.close(), 20);
    });
  });
  mine = await listen(server, port);
  return { port: mine, state: s, close: () => { for (const c of wss.clients) c.terminate(); server.close(); } };
}

export async function samsung(port = 0, infoPort = 0) {
  const s = { power: 'on', sent: [] };
  const info = await web(infoPort, ({ path, json }) => (path === '/api/v2/' ? json({ device: { type: 'Samsung SmartTV', name: '[TV] Samsung 7', modelName: 'QN55', wifiMac: '00:11:22:33:44:66', PowerState: s.power } }) ?? true : undefined));
  const server = http.createServer();
  const wss = new WebSocketServer({ server });
  wss.on('connection', (ws, req) => {
    s.asked = new URL(req.url, 'http://x').searchParams;
    ws.send(JSON.stringify({ event: 'ms.channel.connect', data: { token: 'sam-token' } }));
    ws.on('message', (m) => { const p = JSON.parse(m).params; s.sent.push(p.DataOfCmd ?? p.data.appId); if (p.DataOfCmd === 'KEY_POWER') s.power = s.power === 'on' ? 'standby' : 'on'; });
  });
  return { port: await listen(server, port), infoPort: info.port, state: s, close: () => { for (const c of wss.clients) c.terminate(); server.close(); info.close(); } };
}

/** A newer Samsung TV with “IP Remote” on: JSON-RPC over HTTPS, and none of the older ports. */
export async function samsungIp(port = 0) {
  const s = { tv: { power: 'powerOn', mute: 'muteOff', inputSource: 'HDMI1', pictureMode: 'Standard' }, volume: 12, tokens: 0, token: null, allow: true, apps: true, got: [] };
  const dir = mkdtempSync(join(tmpdir(), 'tv-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'key', '-out', 'cert', '-days', '30', '-subj', '/CN=Samsung IP Control G2'], { cwd: dir, stdio: 'ignore' });
  const server = https.createServer({ key: readFileSync(join(dir, 'key')), cert: readFileSync(join(dir, 'cert')) }, (req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const { method, params: { AccessToken, ...p } = {}, id } = JSON.parse(body);
      const end = (data) => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
      const ok = (result) => end({ jsonrpc: '2.0', id, result });
      const no = (code, message) => end({ jsonrpc: '2.0', id, error: { code, message } });
      if (req.headers.accept !== 'application/json') return res.writeHead(400).end();
      if (method === 'createAccessToken') {
        if (!s.allow) return no(-32010, 'Unauthorized access');
        s.tokens += 1;
        s.token = `tv-token-${s.tokens}`;
        return ok({ AccessToken: s.token });
      }
      if (!AccessToken || AccessToken !== s.token) return end({ code: -32700, message: 'Parse error' });
      if (method === 'getTVStates') return ok(s.tv);
      if (method === 'getVideoStates') return ok({ volume: s.volume });
      s.got.push([method, ...Object.values(p)]);
      if (method === 'directAccessControl' && !s.apps) return no(-32601, 'Not supported');
      if (method === 'inputSourceControl' && p.inputSource === 'HDMI4') return no(-32000, 'Not connected');
      if (method === 'directVolumeControl') s.volume = p.volume;
      for (const k of ['power', 'mute', 'inputSource', 'pictureMode']) if (k in p) s.tv[k] = p[k];
      return ok(p);
    });
  });
  return { ipPort: await listen(server, port), state: s, close: () => { server.closeAllConnections(); server.close(); } };
}

/** A Global Caché adapter with infrared and serial outputs. `serial` answers what comes out of its serial port. */
export async function globalcache(port = 0, serialPort = 0) {
  const s = { relays: [], relay: {}, got: [], bytes: '', serial: '', learned: null, canLearn: true, busy: 0, power: 'OFF' };
  const sockets = new Set();
  const keep = (sock) => { sockets.add(sock); sock.on('error', () => {}); sock.on('close', () => sockets.delete(sock)); };
  const learners = new Set();
  const server = net.createServer((sock) => {
    keep(sock);
    sock.setEncoding('latin1');
    let buffer = '';
    const say = (l) => sock.write(`${l}\r`);
    sock.on('close', () => learners.delete(sock));
    sock.on('data', (d) => {
      const lines = (buffer + d).split('\r');
      buffer = lines.pop();
      for (const l of lines) {
        const m = /^sendir,(1:[1-3]),(\d+),(.*)$/.exec(l);
        if (l === 'getdevices') sock.write('device,0,0 MODULE\rdevice,1,3 IR\rdevice,2,1 SERIAL\rdevice,3,3 RELAY\rendlistdevices\r');
        else if (/^setstate,3:[1-3],[01]$/.test(l)) { const [, o, v] = l.split(','); s.relay[o] = v; s.relays.push(`${o},${v}`); say(l.slice(3)); } else if (/^getstate,3:[1-3]$/.test(l)) say(`state,${l.slice(9)},${s.relay[l.slice(9)] ?? 0}`);
        else if (l.startsWith('set_SERIAL,2:1,')) { s.serial = l.slice(15); say(l.slice(4)); } else if (l === 'get_IRL') { if (s.canLearn) { learners.add(sock); say('IR Learner Enabled'); } else say('unknowncommand 14'); } else if (m && s.busy) { s.busy -= 1; say(`busyIR,${m[1]},9`); } else if (m) {
          s.got.push([m[1], m[3]]);
          setTimeout(() => say(`completeir,${m[1]},${m[2]}`), 5);
        } else say('ERR_0:0,001');
      }
    });
  });
  const wire = net.createServer((sock) => {
    keep(sock);
    sock.on('data', (d) => {
      s.bytes += d.toString('latin1');
      if (/PWON\r/.test(d)) s.power = 'ON';
      if (/PWOFF\r/.test(d)) s.power = 'OFF';
      if (/PW\?\r/.test(d)) sock.write(`PW${s.power}\r`);
    });
  });
  return { port: await listen(server, port), serialPort: await listen(wire, serialPort), state: s, press: (code) => { for (const l of learners) { l.write(code.slice(0, 25)); setTimeout(() => l.write(`${code.slice(25)}\r`), 5); } return learners.size; }, drop: () => { for (const x of sockets) x.destroy(); }, close: () => { for (const x of sockets) x.destroy(); server.close(); wire.close(); } };
}

/**
 * A board that runs ESPHome, with one of everything. With a `key` it only talks encrypted, the way real ones do.
 * @param options.has [message, what it says about itself, its state], or nothing for the whole lot
 */
export async function esphome(port = 0, { key = '', fresh = false, voice = 0, version = '2026.12.2', name = 'test-board', friendlyName = 'Workshop', mac = 'A1:B2:C3:D4:E5:F6', project = '', has = null } = {}) {
  const things = (has ?? [
    ['light', { name: 'Strip', modes: [35, 11], minMireds: 153, maxMireds: 500, effects: ['Rainbow'] }, { on: true, brightness: 0.5, mode: 35, colorBrightness: 1, red: 0, green: 0, blue: 1 }],
    ['switch', { name: 'Relay' }, { state: false }],
    ['fan', { name: 'Vent', speed: true, speeds: 4 }, { on: true, level: 2 }],
    ['cover', { name: 'Big door', position: true, stop: true, deviceClass: 'garage' }, { position: 0 }],
    ['lock', { name: 'Side door' }, { state: 1 }],
    ['climate', { name: 'Heater', hasNow: true, modes: [0, 3, 2, 1], twoPoint: true, min: 7, max: 30 }, { mode: 3, now: 19.5, low: 20, high: 24, action: 3 }],
    ['media_player', { name: 'Speaker', pause: true }, { state: 1, volume: 0.3 }],
    ['button', { name: 'Chime' }, null],
    ['select', { name: 'Program', options: ['Eco', 'Fast'] }, { state: 'Eco' }],
    ['number', { name: 'Delay', min: 0, max: 60, step: 1, unit: 's' }, { state: 10 }],
    ['binary_sensor', { name: 'Window', deviceClass: 'window' }, { state: true }],
    ['binary_sensor', { name: 'Zone 2' }, { state: false }],
    ['binary_sensor', { name: 'Movement', deviceClass: 'motion' }, { state: true }],
    ['sensor', { name: 'Temperature', deviceClass: 'temperature', unit: '°F' }, { state: 68 }],
    ['sensor', { name: 'Humidity', deviceClass: 'humidity', unit: '%' }, { state: 45.4 }],
    ['sensor', { name: 'Air', deviceClass: 'carbon_dioxide', unit: 'ppm' }, { state: 612 }],
    ['sensor', { name: 'Power', deviceClass: 'power', unit: 'W' }, { state: 12.3 }],
    ['sensor', { name: 'Wi-Fi signal', unit: 'dBm', category: 2 }, { state: -60 }],
    ['text_sensor', { name: 'Washer' }, { state: 'Rinsing' }],
  ]).map(([type, about, state], i) => ({ type, about: { key: 100 + i, ...about }, state }));
  const s = { got: [], hellos: [], voice: [], key, listener: null, words: ['okay_nabu', 'hey_jarvis'], word: 'okay_nabu' };
  // A new one takes whoever comes without a key, or with one of only zeros, and a real key after that.
  const secretKey = () => s.key || (fresh ? Buffer.alloc(32).toString('base64') : '');
  const lines = new Set();
  const state = (t) => [`${t.type}:state`, { key: t.about.key, ...t.state }];
  const server = net.createServer((sock) => {
    let left = Buffer.alloc(0);
    let shake = null;
    let secret = null;
    let sealed = Boolean(s.key);
    const framed = (b) => sock.write(Buffer.concat([Buffer.from([1, b.length >> 8, b.length & 255]), b]));
    const say = (what, values) => {
      const [n, body] = writeEsp(what, values);
      if (!sealed) { sock.write(Buffer.concat([Buffer.from([0]), varint(body.length), varint(n), body])); return; }
      const head = Buffer.alloc(4);
      head.writeUInt16BE(n, 0);
      head.writeUInt16BE(body.length, 2);
      framed(secret.out.encrypt(Buffer.concat([head, body])));
    };
    const line = { say, sock, listening: false };
    lines.add(line);
    sock.on('error', () => {});
    sock.on('close', () => lines.delete(line));
    const hear = (n, body) => {
      const m = readEsp(n, body);
      if (m.message === 'Hello') { s.hellos.push(m.client); say('HelloAnswer', { major: 1, minor: 14, server: 'fake', name }); } else if (m.message === 'AboutRequest') say('About', { name, mac, friendlyName, project, version, model: 'esp32dev', voice, takesKey: fresh && !s.key });
      else if (m.message === 'ListEntities') { for (const t of things) say(t.type, t.about); say('ListDone'); } else if (m.message === 'Subscribe') { line.listening = true; for (const t of things) if (t.state) say(...state(t)); } else if (m.message === 'Ping') say('PingAnswer');
      else if (m.message === 'key:set') { s.key = m.key; say('key:answer', { done: true }); } else if (m.message === 'voice:join') s.listener = m.on ? line : null;
      else if (m.message === 'voice:words?') say('voice:words', { words: s.words.map((id) => ({ id, name: id.replace('_', ' ') })), active: [s.word] }); else if (m.message === 'voice:choose') [s.word] = m.active;
      else if (m.message.startsWith('voice:')) s.voice.push(m);
      else if (m.message === 'Goodbye') { say('GoodbyeAnswer'); sock.end(); } else if (m.message.endsWith(':set')) s.got.push(m);
    };
    sock.on('data', (d) => {
      left = Buffer.concat([left, d]);
      while (left.length > 2) {
        if (fresh && !s.key && !shake && left[0] === 1) sealed = true;
        if (left[0] !== (sealed ? 1 : 0)) { if (sealed) framed(Buffer.concat([Buffer.from([1]), Buffer.from('Bad indicator byte')])); sock.end(); return; }
        if (!sealed) {
          const [size, a] = readVarint(left, 1) ?? [];
          const [n, b] = (a && readVarint(left, a)) || [];
          if (!b || left.length < b + size) return;
          const body = left.subarray(b, b + size);
          left = left.subarray(b + size);
          hear(n, body);
          continue;
        }
        const end = 3 + left.readUInt16BE(1);
        if (left.length < end) return;
        const f = left.subarray(3, end);
        left = left.subarray(end);
        if (!shake) { shake = new Handshake(Buffer.from(secretKey(), 'base64'), Buffer.from('NoiseAPIInit\0\0'), { first: false }); framed(Buffer.from(`\x01${name}\0${mac.replace(/:/g, '').toLowerCase()}\0`)); } else if (!secret) {
          try { shake.read(f.subarray(1)); } catch { framed(Buffer.from('\x01Handshake MAC failure')); sock.end(); return; }
          framed(Buffer.concat([Buffer.from([0]), shake.write()]));
          secret = shake.split();
        } else { const text = secret.in.decrypt(f); hear(text.readUInt16BE(0), text.subarray(4)); }
      }
    });
  });
  return {
    port: await listen(server, port), state: s,
    /** Someone says something after the wake word: a tone for some seconds, and then a quiet room. */
    talk({ seconds = 1, quiet = 2, flags = 0 } = {}) {
      const l = s.listener;
      l.say('voice:ask', { start: true, flags });
      const piece = (loud) => { const b = Buffer.alloc(1024); for (let i = 0; i < 512; i += 1) b.writeInt16LE(Math.round(loud * Math.sin(i / 5)), i * 2); return b; };
      for (let i = 0; i < (seconds + quiet) * 16000 / 512; i += 1) l.say('voice:sound', { sound: piece(i < seconds * 16000 / 512 ? 9000 : 900) });
    },
    stopTalking() { s.listener.say('voice:ask', { start: false }); },
    change(what, next) { const t = things.find((x) => x.about.name === what); t.state = { ...t.state, ...next }; for (const l of lines) if (l.listening) l.say(...state(t)); },
    drop: () => { for (const l of lines) l.sock.destroy(); },
    close: () => { for (const l of lines) l.sock.destroy(); server.close(); },
  };
}

/** ESPHome's Device Builder: one WebSocket with numbered questions, and downloads next to it. */
export async function esphomeBuilder(port = 0, { password = '', ...options } = {}) {
  const pretend = pretendBuilder({ speed: 400, ...options });
  const s = { asked: [], signedIn: 0 };
  const server = http.createServer(async (req, res) => {
    const known = req.url === '/api/firmware/download?token=pretend';
    res.writeHead(known ? 200 : 403).end(known ? await pretend.download() : '');
  });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', (ws) => {
    let inside = !password;
    ws.send(JSON.stringify({ server_version: '1.0', esphome_version: '2026.12.2', requires_auth: Boolean(password) }));
    ws.on('message', async (raw) => {
      const { command, message_id, args } = JSON.parse(raw);
      const say = (m) => ws.send(JSON.stringify({ message_id, ...m }));
      if (command === 'auth/login') { inside = args.username === 'porchlight' && args.password === password; s.signedIn += inside; say(inside ? { result: {} } : { error_code: 'unauthorized', details: 'Invalid credentials' }); return; }
      if (!inside) { say({ error_code: 'not_authenticated', details: 'Authentication required' }); return; }
      s.asked.push([command, args]);
      if (command === 'firmware/follow_job') { for (const data of await pretend.log(args.job_id)) say({ event: 'output', data: `\\033[32m${data}\\033[0m\n` }); say({ event: 'result', data: {} }); say({ result: null }); return; }
      try { say({ result: await pretend.call(command, args) }); } catch (e) { say({ error_code: 'invalid_args', details: e.message }); }
    });
  });
  await new Promise((r) => { server.listen(port, '127.0.0.1', r); });
  return { state: s, kept: pretend.kept, port: server.address().port, close: () => { for (const c of wss.clients) c.terminate(); server.closeAllConnections(); server.close(); } };
}

export async function cast(port = 0, infoPort = 0) {
  const dir = mkdtempSync(join(tmpdir(), 'cast-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k'), '-out', join(dir, 'c'), '-days', '2', '-subj', '/CN=cast'], { stdio: 'ignore' });
  const s = { volume: { level: 0.3, muted: false }, player: 'PLAYING', got: [] };
  const info = await web(infoPort, ({ json }) => json({ name: 'Bedroom speaker', device_info: { mac_address: 'CAST01', model_name: 'Nest Mini', capabilities: { display_supported: false } } }) ?? true);
  const server = tls.createServer({ key: readFileSync(join(dir, 'k')), cert: readFileSync(join(dir, 'c')) }, (sock) => {
    let buffer = Buffer.alloc(0);
    const send = (namespace, source, data) => sock.write(encode({ source, destination: 'sender-0', namespace: `urn:x-cast:com.google.cast.${namespace}`, payload: JSON.stringify(data) }));
    const receiver = () => send('receiver', 'receiver-0', { type: 'RECEIVER_STATUS', status: { volume: s.volume, applications: [{ displayName: 'Music', transportId: 'app-1', namespaces: [{ name: 'urn:x-cast:com.google.cast.media' }] }] } });
    const media = () => send('media', 'app-1', { type: 'MEDIA_STATUS', status: [{ mediaSessionId: 7, playerState: s.player, media: { metadata: { title: 'Song', artist: 'Band' } } }] });
    sock.on('error', () => {});
    sock.on('data', (c) => {
      buffer = Buffer.concat([buffer, c]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
        const size = buffer.readUInt32BE(0);
        const m = decode(buffer.subarray(4, 4 + size));
        buffer = buffer.subarray(4 + size);
        const data = JSON.parse(m.payload);
        s.got.push(data.type);
        if (data.type === 'PING') send('tp.heartbeat', 'receiver-0', { type: 'PONG' });
        if (data.type === 'SET_VOLUME') { Object.assign(s.volume, data.volume); receiver(); }
        if (data.type === 'GET_STATUS') { if (m.destination === 'app-1') media(); else receiver(); }
        if (data.type === 'PAUSE' || data.type === 'PLAY') { s.player = data.type === 'PAUSE' ? 'PAUSED' : 'PLAYING'; media(); }
      }
    });
  });
  return { port: await listen(server, port), infoPort: info.port, state: s, close: () => { server.close(); info.close(); } };
}

const f = (name, more = {}) => ({ name, property: name, ...more });
export const zigbeeDevices = [
  { type: 'Coordinator', ieee_address: '0x0', friendly_name: 'Coordinator' },
  { type: 'Router', ieee_address: '0x1', friendly_name: 'lounge/lamp', definition: { vendor: 'IKEA', model: 'LED', exposes: [{ type: 'light', features: [f('state', { value_on: 'ON', value_off: 'OFF' }), f('brightness', { value_max: 254 }), f('color_temp', { value_min: 250, value_max: 454 }), { name: 'color_xy', property: 'color' }] }] } },
  { type: 'EndDevice', ieee_address: '0x2', friendly_name: 'back door', definition: { vendor: 'Aqara', model: 'MCCGQ', exposes: [{ type: 'binary', ...f('contact') }, { type: 'numeric', ...f('battery') }] } },
  { type: 'Router', ieee_address: '0x3', friendly_name: 'double plug', definition: { vendor: 'X', model: 'Y', exposes: [{ type: 'switch', endpoint: 'left', features: [{ name: 'state', property: 'state_left' }] }, { type: 'switch', endpoint: 'right', features: [{ name: 'state', property: 'state_right' }] }] } },
  { type: 'EndDevice', ieee_address: '0x4', friendly_name: 'radiator', definition: { vendor: 'X', model: 'TRV', exposes: [{ type: 'climate', features: [f('occupied_heating_setpoint', { value_min: 5, value_max: 30 }), f('local_temperature'), f('system_mode', { values: ['off', 'heat'] })] }] } },
  { type: 'EndDevice', ieee_address: '0x5', friendly_name: 'lock', definition: { vendor: 'X', model: 'L', exposes: [{ type: 'lock', features: [f('state', { value_on: 'LOCK', value_off: 'UNLOCK' })] }] } },
];
export async function zigbee(port = 0, { login } = {}) {
  const { Aedes } = await import('aedes');
  const broker = await Aedes.createBroker();
  if (login) broker.authenticate = (_, u, p, done) => (u === login[0] && String(p) === login[1] ? done(null, true) : done(Object.assign(new Error('no'), { returnCode: 5 }), false));
  const s = { sent: [] };
  const say = (topic, data) => new Promise((r) => { broker.publish({ topic: `zigbee2mqtt/${topic}`, payload: typeof data === 'string' ? data : JSON.stringify(data), qos: 0, retain: true }, r); });
  broker.on('publish', (p, client) => { if (client && p.topic.endsWith('/set')) { const name = p.topic.slice(12, -4); const data = JSON.parse(p.payload); s.sent.push([name, data]); say(name, data); } });
  const server = net.createServer(broker.handle);
  const at = await listen(server, port);
  await say('bridge/devices', zigbeeDevices);
  await say('lounge/lamp', { state: 'ON', brightness: 127, color_temp: 370, color_mode: 'color_temp' });
  await say('back door', { contact: false, battery: 55 });
  await say('radiator', { occupied_heating_setpoint: 20, local_temperature: 18.5, system_mode: 'heat' });
  await say('double plug', { state_left: 'ON', state_right: 'OFF' });
  await say('double plug/availability', { state: 'offline' });
  await say('lock', { state: 'LOCK' });
  return { port: at, state: s, say, close: () => { broker.close(); server.close(); } };
}

/** An Apple TV: answers the network question, shows a number, checks it, and then only listens to remotes it knows. */
export async function appletv(port = 0, findPort = 0, { pin = '4821' } = {}) {
  const s = { on: false, pressed: [], app: null, paired: new Map(), pin };
  const id = Buffer.from('APPLE-TV-ID');
  const tv = generateKeyPairSync('ed25519');
  const one = (n) => Buffer.from([n]);
  const clients = new Set();
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    let setup;
    let session;
    let check;
    const reply = (type, tags) => frames.send(type, { _pd: writeTags(tags) });
    const auth = (type, m) => {
      const t = readTags(m._pd);
      if (type <= FRAME.setupNext) {
        if (t.step[0] === 1) { setup = srp.server(s.pin); return reply(FRAME.setupNext, { step: one(2), salt: setup.salt, key: setup.public }); }
        if (t.step[0] === 3) { session = setup.check(t.key, t.proof); return reply(FRAME.setupNext, session ? { step: one(4), proof: session.answer } : { step: one(4), error: one(2) }); }
        const key = derive(session.key, 'Pair-Setup-Encrypt-Salt', 'Pair-Setup-Encrypt-Info');
        const them = readTags(unseal(key, 'PS-Msg05', t.sealed));
        const good = verify(null, Buffer.concat([derive(session.key, 'Pair-Setup-Controller-Sign-Salt', 'Pair-Setup-Controller-Sign-Info'), them.id, them.key]), publicKey('ed25519', them.key), them.signature);
        if (!good) return reply(FRAME.setupNext, { step: one(6), error: one(2) });
        s.paired.set(them.id.toString(), them.key);
        const ours = rawPublic(tv.privateKey);
        const signature = sign(null, Buffer.concat([derive(session.key, 'Pair-Setup-Accessory-Sign-Salt', 'Pair-Setup-Accessory-Sign-Info'), id, ours]), tv.privateKey);
        return reply(FRAME.setupNext, { step: one(6), sealed: seal(key, 'PS-Msg06', writeTags({ id, key: ours, signature })) });
      }
      if (t.step[0] === 1) {
        const mine = generateKeyPairSync('x25519');
        const ours = rawPublic(mine.privateKey);
        const shared = diffieHellman({ privateKey: mine.privateKey, publicKey: publicKey('x25519', t.key) });
        const key = derive(shared, 'Pair-Verify-Encrypt-Salt', 'Pair-Verify-Encrypt-Info');
        check = { shared, key, ours, theirs: t.key };
        return reply(FRAME.verifyNext, { step: one(2), key: ours, sealed: seal(key, 'PV-Msg02', writeTags({ id, signature: sign(null, Buffer.concat([ours, id, t.key]), tv.privateKey) })) });
      }
      const them = readTags(unseal(check.key, 'PV-Msg03', t.sealed));
      const known = s.paired.get(them.id.toString());
      if (!known || !verify(null, Buffer.concat([check.theirs, them.id, check.ours]), publicKey('ed25519', known), them.signature)) return reply(FRAME.verifyNext, { step: one(4), error: one(2) });
      reply(FRAME.verifyNext, { step: one(4) });
      frames.secure(derive(check.shared, '', 'ServerEncrypt-main'), derive(check.shared, '', 'ClientEncrypt-main'));
      clients.add(frames);
      sock.on('close', () => clients.delete(frames));
      return undefined;
    };
    const frames = new Frames(sock, (type, m) => {
      if (type <= FRAME.verifyNext) return auth(type, m);
      if (m._t !== 2) return undefined;
      const c = m._c;
      let answer = {};
      if (m._i === '_sessionStart') answer = { _sid: 7 };
      if (m._i === 'FetchAttentionState') answer = { state: s.on ? 3 : 1 };
      if (m._i === 'FetchLaunchableApplicationsEvent') answer = { 'com.netflix.Netflix': 'Netflix', 'com.apple.TVMusic': 'Music' };
      if (m._i === '_launchApp') s.app = c._bundleID;
      if (m._i === '_mcc') s.pressed.push(`media${c._mcc}`);
      if (m._i === '_hidC' && c._hBtS === 2) {
        if (c._hidC === 13) s.on = true; else if (c._hidC === 12) s.on = false; else s.pressed.push(c._hidC);
        if (c._hidC === 12 || c._hidC === 13) for (const f of clients) f.send(FRAME.sealed, { _i: 'TVSystemStatus', _t: 1, _c: { state: s.on ? 3 : 1 }, _x: 1 });
      }
      return frames.send(FRAME.sealed, { _t: 3, _x: m._x, _c: answer });
    }, () => sock.destroy());
  });
  const at = await listen(server, port);
  const finder = dgram.createSocket('udp4');
  finder.on('message', (_, from) => {
    const name = (...l) => Buffer.concat([...l.map((x) => Buffer.concat([one(x.length), Buffer.from(x)])), one(0)]);
    const service = name('_companion-link', '_tcp', 'local');
    const owner = name('Living Room TV', '_companion-link', '_tcp', 'local');
    const record = (who, type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type); h.writeUInt16BE(1, 2); h.writeUInt32BE(120, 4); h.writeUInt16BE(data.length, 8); return Buffer.concat([who, h, data]); };
    const where = Buffer.alloc(6);
    where.writeUInt16BE(at, 4);
    const text = Buffer.concat(['rpMd=AppleTV11,1', 'rpMRtID=ATV-1', 'rpFl=0x36782'].map((x) => Buffer.concat([one(x.length), Buffer.from(x)])));
    // The later names point back at the first one, as real answers do.
    finder.send(Buffer.concat([Buffer.from([0x35, 0xff, 0x84, 0, 0, 0, 0, 1, 0, 0, 0, 2]), record(service, 12, owner), record(Buffer.from([0xc0, 12 + service.length + 10]), 33, Buffer.concat([where, name('atv', 'local')])), record(owner, 16, text)]), from.port, from.address);
  });
  await new Promise((r) => { finder.bind(findPort, r); });
  return { port: at, findPort: finder.address().port, state: s, close: () => { if (!server.listening) return; server.close(); finder.close(); for (const f of clients) f.socket.destroy(); } };
}

/** A Denon receiver that needs a second to wake, and ignores an input change if asked too soon. */
export async function denon(port = 0, { deaf = 0, x4700 = false, hears = 'AUX2' } = {}) {
  const s = { on: false, volume: '455', muted: false, source: 'TV', got: [], deaf, z2: { on: false, volume: '40', muted: false, source: 'CD' } };
  const clients = new Set();
  const say = (l) => { for (const c of clients) c.write(`${l}\r`); };
  const server = net.createServer((sock) => {
    clients.add(sock);
    sock.on('error', () => {});
    sock.on('close', () => clients.delete(sock));
    let buffer = '';
    sock.on('data', (d) => {
      const lines = (buffer + d).split('\r');
      buffer = lines.pop();
      for (const l of lines) {
        if (!/\?$/.test(l)) s.got.push(l);
        if (l === 'PW?') say(s.on ? 'PWON' : 'PWSTANDBY');
        else if (l === 'ZM?') say(s.on ? 'ZMON' : 'ZMOFF');
        else if (l === 'ZMON') { s.on = true; say('PWON'); say('ZMON'); } else if (l === 'ZMOFF') { s.on = false; say('ZMOFF'); }
        else if (l === 'Z2?') { say(s.z2.on ? 'Z2ON' : 'Z2OFF'); say(`Z2${s.z2.source}`); say(`Z2${s.z2.volume}`); }
        else if (l === 'Z2MU?') say(`Z2MU${s.z2.muted ? 'ON' : 'OFF'}`);
        else if (/^Z2MU/.test(l)) { s.z2.muted = l === 'Z2MUON'; say(l); } else if (/^Z2(ON|OFF)$/.test(l)) { s.z2.on = l === 'Z2ON'; say(l); }
        else if (/^Z2\d+$/.test(l)) { s.z2.volume = l.slice(2); say(l); } else if (/^Z2/.test(l)) { s.z2.source = l.slice(2); say(l); } else if (/^Z3/.test(l)) continue;
        else if (l === 'MV?') { say(`MV${s.volume}`); say('MVMAX 80'); } else if (l === 'MU?') say(`MU${s.muted ? 'ON' : 'OFF'}`);
        else if (l === 'SI?') say(`SI${s.source}`);
        else if (l === 'MS?') say('MSDOLBY AUDIO-DD+ +DSUR'); else if (l === 'MSMOVIE') say('MSDTS SURROUND');
        else if (l === 'SSFUN ?') { for (const x of ['MPLAY Apple TV', 'GAME PlayStation', 'TV TV Audio', 'CD CD', ...(x4700 ? ['AUX1 AUX', 'AUX2 8K              '] : [])]) say(`SSFUN${x}`); say('SSFUN END'); }
        else if (x4700 && l === 'VSMONI ?') say('VSMONIAUTO');
        else if (x4700 && l === 'ECO?') say('ECOAUTO');
        else if (l === 'SSSOD ?') { say('SSSODCD DEL'); say('SSSOD END'); }
        else if (/^MV\d+$/.test(l)) { s.volume = l.slice(2); say(l); } else if (/^MU(ON|OFF)$/.test(l)) { s.muted = l === 'MUON'; say(l); }
        else if (x4700 && ['SI8K', 'SIAUX2'].includes(l) && l !== `SI${hears}`) continue;
        else if (/^SI/.test(l)) { if (s.deaf-- > 0) continue; s.source = l.slice(2); say(l); }
      }
    });
  });
  return { port: await listen(server, port), state: s, say, close: () => { for (const c of clients) c.destroy(); server.close(); } };
}

/** An Atlona matrix: prompts without a line end, `login` or not, output 5 copying output 4, and nothing said unless asked. */
export async function atlona(port = 0, { login = true, sleepy = 0 } = {}) {
  const s = { power: true, routes: { 1: 1, 2: 2, 3: 3, 4: 4, 5: 4 }, off: new Set(), mirror: 4, volume: -10, got: [], sleepy, password: 'Atlona' };
  const clients = new Set();
  const server = net.createServer((sock) => {
    clients.add(sock);
    sock.on('error', () => {});
    sock.on('close', () => clients.delete(sock));
    let stage = login ? 'user' : 'in';
    let user = '';
    let buffer = '';
    const say = (l) => sock.write(`${l}\r\n`);
    sock.write(login ? '\r\nLogin: ' : '\r\n');
    const answer = (l) => {
      let r;
      if (l === 'Type') return say('AT-UHD-PRO3-44M');
      if (l === 'PWSTA') return say(s.power ? 'PWON' : 'PWOFF');
      if (l === 'Status') return say(Object.entries(s.routes).map(([o, i]) => `x${s.off.has(o) ? 0 : i}AVx${o}`).join(','));
      if ((r = /^MirrorHdmi5 (sta|Out([1-4]))$/.exec(l))) { if (r[2]) { s.got.push(l); s.mirror = Number(r[2]); s.routes[5] = s.routes[s.mirror]; } return say(s.mirror ? `MirrorHdmi5 Out${s.mirror}` : 'MirrorHdmi5 off'); }
      if ((r = /^x([1-4])\$ sta$/.exec(l))) return say(`x${r[1]}$ ${s.off.has(r[1]) ? 'off' : 'on'}`);
      s.got.push(l);
      if (l === 'PWON' || l === 'PWOFF') s.power = l === 'PWON';
      else if ((r = /^x([1-4])\$ (on|off)$/.exec(l))) s.off[r[2] === 'off' ? 'add' : 'delete'](r[1]);
      else if (l === 'UnMirror5') s.mirror = 0;
      else if ((r = /^x([1-4])AVx([1-5])$/.exec(l))) {
        if (s.sleepy-- > 0 || (r[2] === '5' && s.mirror)) return say(`Command FAILED: (${l})`);
        s.routes[r[2]] = Number(r[1]);
        if (Number(r[2]) === s.mirror) s.routes[5] = Number(r[1]);
      } else if (!/^(RS232para\[(2400|9600|19200|38400|56000|57600|115200),[78],(0|Odd|Even),[12]\]|RS232zone[1-4]\[[^\s[\]]+\]|Recall\d+|VOUT[1-3] [+-]|VOUTMute[1-3] (on|off))$/.test(l)) return say(`Command FAILED: (${l})`);
      return say(l);
    };
    sock.on('data', (d) => {
      const lines = (buffer + d).split('\r');
      buffer = lines.pop();
      for (const l of lines) {
        if (stage === 'user') { user = l; stage = l ? 'password' : 'user'; sock.write(l ? '\r\nPassword: ' : '\r\nLogin: '); }
        else if (stage === 'password') { if (user === 'root' && l === s.password) { stage = 'in'; say(''); } else { stage = 'user'; sock.write('\r\nLogin: '); } }
        else answer(l);
      }
    });
  });
  return { port: await listen(server, port), state: s, drop: () => { for (const c of clients) c.destroy(); }, close: () => { for (const c of clients) c.destroy(); server.close(); } };
}

/** A VeraEdge: long polling with a version number, everything as text, and a restart that starts the count again. */
export async function vera(port = 0) {
  const s = { loadtime: 1000, version: 10, slowLocks: false, got: [], fail: false, color: '0=0,1=0,2=0,3=0,4=255', devices: [
    { id: 1, name: 'ZWave', category: 19 },
    { id: 4, name: 'Hall dimmer', category: 2, subcategory: 1, room: 1, status: '1', level: '40', watts: '12.5', commFailure: '0' },
    { id: 5, name: 'Den ceiling fan', category: 2, subcategory: 1, room: 0, status: '0', level: '0' },
    { id: 6, name: 'Color bulb', category: 2, subcategory: 4, room: 1, status: '1', level: '100' },
    { id: 7, name: 'Heater plug', category: 3, room: 0, status: '0', commFailure: '1' },
    { id: 8, name: 'Back door', category: 4, subcategory: 1, room: 0, tripped: '1', armed: '0', batterylevel: '80' },
    { id: 9, name: 'Laundry leak', category: 4, subcategory: 2, room: 0, tripped: '0' },
    { id: 10, name: 'Thermostat', category: 5, room: 1, temperature: '70', mode: 'HeatOn', hvacstate: 'Idle', heatsp: '68', coolsp: '77' },
    { id: 11, name: 'Front lock', category: 7, room: 1, locked: '1', batterylevel: '60' },
    { id: 12, name: 'Window shade', category: 8, room: 1, level: '30' },
    { id: 13, name: 'Attic', category: 17, room: 0, temperature: '50' },
    { id: 14, name: 'Garage', category: 32, room: 0, status: '0' },
    { id: 15, name: 'Siren', category: 24, room: 0, status: '0' },
    { id: 16, name: 'Carbon monoxide', category: 4, subcategory: 5, room: 0, tripped: '0' },
    { id: 17, name: 'Zone 2', category: 4, subcategory: 0, room: 0, tripped: '1' },
  ] };
  const versions = new Map();
  const waiting = new Set();
  const change = (id, values) => { Object.assign(s.devices.find((d) => d.id === Number(id)), values); versions.set(Number(id), ++s.version); for (const w of [...waiting]) w(); };
  const answer = (since) => ({ ...(since === null ? { full: 1, version: '1.7.5187', model: 'VeraEdge', serial_number: '45012345', temperature: 'F', rooms: [{ id: 1, name: 'Hallway' }], scenes: [{ id: 3, name: 'Good night', active: 0 }] } : {}),
    loadtime: s.loadtime, dataversion: s.version, devices: since === null ? s.devices : s.devices.filter((d) => (versions.get(d.id) ?? 0) > since) });
  const ACTIONS = {
    SetTarget: (id, q) => { const lock = q.get('serviceId').endsWith('DoorLock1'); const v = q.get('newTargetValue'); if (lock && s.slowLocks) change(id, { comment: 'Locking' }); else change(id, lock ? { locked: v } : { status: v }); },
    SetLoadLevelTarget: (id, q) => { const v = q.get('newLoadlevelTarget'); change(id, { level: v, status: v === '0' ? '0' : '1' }); },
    SetColorRGB: (id, q) => { const [r, g, b] = q.get('newColorRGBTarget').split(','); s.color = `0=0,1=0,2=${r},3=${g},4=${b}`; change(id, {}); },
    SetModeTarget: (id, q) => change(id, { mode: q.get('NewModeTarget') }),
    SetCurrentSetpoint: (id, q) => change(id, { [q.get('serviceId').endsWith('Cool') ? 'coolsp' : 'heatsp']: q.get('NewCurrentSetpoint') }),
    Stop: () => {}, RunScene: () => {},
  };
  const w = await web(port, ({ path, q, json, send }) => {
    if (path !== '/data_request') return undefined;
    const id = q.get('id');
    if (s.fail) return send('') ?? true;
    if (id === 'sdata') return json(answer(null)) ?? true;
    if (id === 'variableget') return send(s.color) ?? true;
    if (id === 'action') {
      const act = ACTIONS[q.get('action')];
      s.got.push([q.get('DeviceNum') ?? `scene ${q.get('SceneNum')}`, q.get('serviceId').split(':').pop(), q.get('action'), [...q].find(([k]) => /^new/i.test(k))?.[1]]);
      if (!act || q.get('SceneNum') === '99') return send('ERROR: No implementation') ?? true;
      act(q.get('DeviceNum'), q);
      return json({ 'u:Response': { JobID: '1' } }) ?? true;
    }
    if (id !== 'lu_sdata') return undefined;
    const since = q.get('loadtime') === String(s.loadtime) ? Number(q.get('dataversion')) : null;
    if (since === null || since < s.version) return json(answer(since)) ?? true;
    const go = () => { clearTimeout(timer); waiting.delete(go); json(answer(since)); };
    const timer = setTimeout(go, Number(q.get('timeout')) * 1000);
    waiting.add(go);
    return true;
  });
  return { ...w, state: s, change, restart: () => { s.loadtime += 1; s.version = 1; versions.clear(); for (const g of [...waiting]) g(); }, close: () => { for (const g of [...waiting]) g(); w.close(); } };
}

/** A RadioRA 2 main repeater: a telnet login, loads by number, and its setup file on a web page. */
export async function lutron(port = 0, { password = 'integration' } = {}) {
  const s = { levels: { 2: 75, 3: 0, 5: 100, 8: 25, 9: 40 }, got: [] };
  const clients = new Set();
  const say = (l) => { for (const c of clients) c.write(`${l}\r\n`); };
  const server = net.createServer((sock) => {
    let stage = 'login';
    let user = '';
    let buffer = '';
    sock.on('error', () => {});
    sock.on('close', () => clients.delete(sock));
    sock.write(Buffer.concat([Buffer.from([255, 251, 1]), Buffer.from('login: ')]));
    sock.on('data', (d) => {
      let text = '';
      for (let i = 0; i < d.length; i += 1) if (d[i] === 255) { s.refused = [d[i + 1], d[i + 2]]; i += 2; } else text += String.fromCharCode(d[i]);
      const lines = (buffer + text).split('\r\n');
      buffer = lines.pop();
      for (const l of lines) {
        if (stage === 'login') { user = l; stage = 'password'; sock.write('password: '); continue; }
        if (stage === 'password') {
          if (user === 'lutron' && l === password) { stage = 'in'; clients.add(sock); sock.write('\r\nGNET> '); } else { stage = 'login'; sock.write('bad login\r\nlogin: '); }
          continue;
        }
        const [, id, act, value] = /^[#?]OUTPUT,(\d+),(\d)(?:,([\d.]+))?/.exec(l) ?? [];
        if (l[0] === '#' && id) s.got.push(l);
        if (id && !(id in s.levels)) sock.write('~ERROR,2\r\nGNET> ');
        else if (l[0] === '?' && id) sock.write(`~OUTPUT,${id},1,${s.levels[id].toFixed(2)}\r\nGNET> `);
        else if (id && act === '1') { s.levels[id] = Number(value); say(`~OUTPUT,${id},1,${s.levels[id].toFixed(2)}`); }
      }
    });
  });
  const load = (name, id, type) => `<Output Name="${name}" UUID="${id}0" IntegrationID="${id}" OutputType="${type}" Wattage="100"/>`;
  const w = await web(0, ({ path, send }) => (path === '/DbXmlInfo.xml' ? send(`<?xml version="1.0"?><Project><ProjectName ProjectName="Home"/><Areas><Area Name="House" IntegrationID="0"><Outputs/><Areas>
    <Area Name="Kitchen" IntegrationID="1"><Outputs>${load('Pendants &amp; island', 2, 'INC')}${load('Disposal', 3, 'NON_DIM')}</Outputs></Area><Area Name="Attic" IntegrationID="4"/>
    <Area Name="Den" IntegrationID="6"><Outputs>${load('Shade', 5, 'SYSTEM_SHADE')}${load('Fan', 8, 'CEILING_FAN_TYPE')}</Outputs></Area></Areas></Area></Areas></Project>`) ?? true : undefined));
  return { port: await listen(server, port), webPort: w.port, state: s, say, close: () => { for (const c of clients) c.destroy(); server.close(); w.close(); } };
}
/** A certificate authority, a certificate for the processor and one for the app, like pairing makes them. */
export function lutronKeys() {
  const dir = mkdtempSync(join(tmpdir(), 'ra3-'));
  const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'ignore' });
  const key = (name) => ['-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', `${name}.key`];
  run('req', '-x509', ...key('ca'), '-out', 'ca.crt', '-days', '30', '-subj', '/CN=lutron-root');
  for (const name of ['processor', 'app']) {
    run('req', '-new', ...key(name), '-out', `${name}.csr`, '-subj', `/CN=${name}`);
    run('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.crt`, '-days', '30');
  }
  const read = (name) => readFileSync(join(dir, name), 'utf8');
  return { ca: read('ca.crt'), server: { cert: read('processor.crt'), key: read('processor.key') }, files: [read('app.key'), read('ca.crt'), read('app.crt')] };
}
/** A RadioRA 3 processor: JSON lines over TLS, only for apps with a certificate it signed. */
export async function lutronRa3(port = 0, { keys = lutronKeys(), product = 'Lutron RadioRA 3 Project' } = {}) {
  const s = { zones: { 11: { Level: 75 }, 12: { Level: 0, SwitchedLevel: 'Off' }, 13: { Level: 100 }, 14: { FanSpeed: 'Low' }, 15: { CCOLevel: 'Open' }, 16: { Level: 30 } }, got: [], failing: false };
  const status = (id) => ({ href: `/zone/${id}/status`, ...s.zones[id], Zone: { href: `/zone/${id}` }, StatusAccuracy: 'Good' });
  const zone = (id, Name, ControlType, IsLight = true) => ({ href: `/zone/${id}`, Name, ControlType, Category: { IsLight } });
  const followers = new Map();
  const news = (id) => { for (const [sock, tag] of followers) sock.write(`${JSON.stringify({ CommuniqueType: 'ReadResponse', Header: { ClientTag: tag, StatusCode: '200 OK', Url: '/zone/status' }, Body: { ZoneStatuses: [status(id)] } })}\r\n`); };
  const areas = { 3: [], 4: [zone(11, 'Pendants', 'Dimmed'), zone(12, 'Vent', 'Switched', false)], 5: [zone(13, 'Shade', 'Shade'), zone(14, 'Fan', 'FanSpeed'), zone(15, 'Fireplace', 'CCO', false), zone(16, 'Strip', 'SpectrumTune'), zone(17, 'Odd one', 'SomethingNew')] };
  const answers = {
    '/project': { Project: { ProductType: product } },
    '/device?where=IsThisDevice:true': { Devices: [{ SerialNumber: 12345 }] },
    '/area': { Areas: [{ href: '/area/3', Name: 'Home' }, { href: '/area/4', Name: 'Kitchen', Parent: { href: '/area/3' } }, { href: '/area/5', Name: 'Den', Parent: { href: '/area/3' } }] },
    '/server/1/status/ping': { PingResponse: { LEAPVersion: 1.123 } },
  };
  const sockets = new Set();
  const server = tls.createServer({ ...keys.server, ca: keys.ca, requestCert: true, rejectUnauthorized: true }, (sock) => {
    let buffer = '';
    sockets.add(sock);
    sock.on('error', () => {});
    sock.on('close', () => { followers.delete(sock); sockets.delete(sock); });
    sock.on('data', (d) => {
      const lines = (buffer + d).split('\r\n');
      buffer = lines.pop();
      for (const l of lines) {
        const { Header: { ClientTag, Url }, CommuniqueType, Body } = JSON.parse(l);
        const reply = (StatusCode, body) => {
          const text = `${JSON.stringify({ CommuniqueType: CommuniqueType.replace('Request', 'Response'), Header: { ClientTag, StatusCode, Url }, ...(body ? { Body: body } : {}) })}\r\n`;
          sock.write(text.slice(0, 20)); // in two pieces, like on a real network
          setTimeout(() => sock.write(text.slice(20)), 2);
        };
        const area = /^\/area\/(\d+)\/associatedzone$/.exec(Url)?.[1];
        const id = /^\/zone\/(\d+)\/commandprocessor$/.exec(Url)?.[1];
        if (Url === '/zone/status') { reply('200 OK', { ZoneStatuses: Object.keys(s.zones).map(status) }); setTimeout(() => followers.set(sock, ClientTag), 5); } else if (area) { if (areas[area].length) reply('200 OK', { Zones: areas[area] }); else reply('204 NoContent'); } else if (id) {
          s.got.push([id, Body.Command]);
          if (s.failing) reply('400 BadRequest'); else reply('201 Created');
        } else if (answers[Url]) reply('200 OK', answers[Url]); else reply('404 NotFound');
      }
    });
  });
  server.on('tlsClientError', () => {});
  return { port: await listen(server, port), state: s, keys, set: (id, value) => { s.zones[id] = value; news(id); }, drop: () => { for (const c of sockets) c.destroy(); }, close: () => { for (const c of sockets) c.destroy(); server.close(); } };
}
export async function yamaha(port = 0) {
  const s = { power: 'standby', volume: 80, max_volume: 160, mute: false, input: 'tv', got: [], zone2: { power: 'on', volume: 20, max_volume: 80, mute: true, input: 'hdmi1' } };
  const w = await web(port, ({ path, q, json }) => {
    const m = /^\/YamahaExtendedControl\/v1\/(.+)$/.exec(path)?.[1];
    if (!m) return undefined;
    const ok = (x = {}) => json({ response_code: 0, ...x }) ?? true;
    if (m === 'system/getDeviceInfo') return ok({ model_name: 'RX-V6A', device_id: 'YAMAHA1' });
    if (m === 'system/getNetworkStatus') return ok({ network_name: 'Den receiver' });
    if (m === 'system/getFeatures') return ok({ zone: [{ id: 'main', input_list: ['hdmi1', 'hdmi2', 'tv', 'net_radio'], sound_program_list: ['straight', 'movie'], scene_num: 2, range_step: [{ id: 'volume', min: 0, max: 160, step: 1 }] }, { id: 'zone2', input_list: ['hdmi1', 'net_radio'], range_step: [{ id: 'volume', min: 0, max: 80, step: 1 }] }] });
    if (m === 'system/getNameText') return ok({ input_list: [{ id: 'hdmi1', text: 'Apple TV' }] });
    if (m === 'main/getStatus') return ok({ power: s.power, volume: s.volume, max_volume: 160, mute: s.mute, input: s.input, sound_program: s.sound ?? 'straight' });
    if (m === 'zone2/getStatus') return ok(s.zone2);
    s.got.push(`${m}?${q}`);
    if (m === 'zone2/setVolume') s.zone2.volume = Number(q.get('volume'));
    if (m === 'main/setSoundProgram') s.sound = q.get('program');
    if (m === 'main/setPower') s.power = q.get('power');
    if (m === 'main/setInput') s.input = q.get('input');
    if (m === 'main/setVolume') s.volume = Number(q.get('volume'));
    if (m === 'main/setMute') s.mute = q.get('enable') === 'true';
    return ok();
  });
  return { ...w, state: s };
}

export async function onkyo(port = 0) {
  const s = { PWR: '00', MVL: '3C', AMT: '00', SLI: '12', ZPW: '01', ZVL: '28', ZMT: '00', SLZ: '10', got: [] };
  const server = net.createServer((sock) => {
    sock.on('error', () => {});
    const say = (t) => { const b = wrap(t, '\x1a\r\n'); sock.write(b.subarray(0, 9)); setTimeout(() => sock.write(b.subarray(9)), 3); };
    sock.on('data', unwrapper((t) => {
      const [k, v] = [t.slice(0, 3), t.slice(3)];
      if (k === 'NRI') return setTimeout(() => say('NRI<?xml version="1.0"?><response><device id="TX-NR7100"><brand>ONKYO</brand><model>TX-NR7100</model><macaddress>ONKYO1</macaddress><friendlyname>Media room</friendlyname><zonelist><zone id="1" value="1" name="Main" volmax="82" volstep="0"/><zone id="2" value="1" name="Zone2" volmax="82" volstep="0"/><zone id="3" value="0" name="Zone3" volmax="0" volstep="0"/></zonelist><selectorlist><selector id="11" value="1" name="Apple TV"/><selector id="10" value="1" name="BD/DVD"/><selector id="22" value="0" name="PHONO"/></selectorlist></device></response>'), 20);
      if (v !== 'QSTN') { s.got.push(t); if (k in s) s[k] = v; }
      if (k in s) setTimeout(() => say(k + s[k]), 8 * Object.keys(s).indexOf(k));
      return undefined;
    }));
  });
  return { port: await listen(server, port), state: s, close: () => server.close() };
}

const REAL_PORTS = { hue: [80], wled: [80], shelly1: [80], shelly2: [80], tasmota: [80], bond: [80], roku: [8060], sonos: [1400], kasaOld: [9999], tapo: [80], lg: [3000], samsung: [8002, 8001], samsungIp: [1516], globalcache: [4998, 4999], cast: [8009, 8008], zigbee: [1883], denon: [23], atlona: [23], vera: [3480], yamaha: [80], onkyo: [60128], appletv: [49160, 5353] };
if (process.argv[1]?.endsWith('fakes.js')) {
  const make = { hue, wled, shelly1, shelly2, tasmota, bond, roku, sonos, kasaOld, tapo, lg, samsung, samsungIp, globalcache, cast, zigbee, denon, vera, yamaha, onkyo, appletv, atlona }[process.argv[2]];
  const fake = await make(...REAL_PORTS[process.argv[2]]);
  if (process.argv[2] === 'hue') fake.state.pressed = true;
  console.log(process.argv[2], 'ready');
}

/** Govee's computers, in place of `fetch`. The devices are the ones from Govee's own documentation, and what people report. */
export function goveeCloud(key = 'aaaa-bbbb-cccc') {
  const cap = (type, instance, parameters) => ({ type: `devices.capabilities.${type}`, instance, parameters });
  const power = cap('on_off', 'powerSwitch', { dataType: 'ENUM', options: [{ name: 'on', value: 1 }, { name: 'off', value: 0 }] });
  const s = {
    got: [], calls: [], status: 200, key,
    devices: [
      { sku: 'H6072', device: '9D:FA:85:EB:D3:00:8B:FF', deviceName: 'Floor lamp', type: 'devices.types.light', capabilities: [power, cap('range', 'brightness', { dataType: 'INTEGER', range: { min: 1, max: 100, precision: 1 } }), cap('color_setting', 'colorRgb', { dataType: 'INTEGER', range: { min: 0, max: 16777215, precision: 1 } }), cap('color_setting', 'colorTemperatureK', { dataType: 'INTEGER', range: { min: 2200, max: 6500, precision: 1 } }), cap('dynamic_scene', 'snapshot', { dataType: 'ENUM', options: [{ name: 'Movie night', value: 465503 }] })] },
      { sku: 'H5080', device: 'AA:01', deviceName: 'Heater plug', type: 'devices.types.socket', capabilities: [power] },
      { sku: 'H5082', device: 'AA:02', deviceName: 'Patio', type: 'devices.types.socket', capabilities: [power, cap('toggle', 'socketToggle1', power.parameters), cap('toggle', 'socketToggle2', power.parameters)] },
      { sku: 'H7126', device: 'AA:03', deviceName: 'Purifier', type: 'devices.types.air_purifier', capabilities: [power, cap('work_mode', 'workMode', { dataType: 'STRUCT', fields: [{ fieldName: 'workMode', dataType: 'ENUM', options: [{ name: 'gearMode', value: 1 }, { name: 'Custom', value: 2 }, { name: 'Auto', value: 3 }] }, { fieldName: 'modeValue', dataType: 'ENUM', options: [{ name: 'gearMode', options: [{ name: 'Sleep', value: 1 }, { name: 'Low', value: 2 }, { name: 'High', value: 3 }] }, { name: 'Custom', defaultValue: 0 }, { name: 'Auto', defaultValue: 0 }] }] })] },
      { sku: 'H7131', device: 'AA:04', deviceName: 'Office heater', type: 'devices.types.heater', capabilities: [power, cap('temperature_setting', 'targetTemperature', { dataType: 'STRUCT', fields: [{ fieldName: 'autoStop', dataType: 'ENUM' }, { fieldName: 'temperature', dataType: 'INTEGER', range: { min: 5, max: 30, precision: 1 } }, { fieldName: 'unit', dataType: 'ENUM', defaultValue: 'Celsius' }] }), cap('property', 'sensorTemperature')] },
      { sku: 'H5179', device: 'AA:05', deviceName: 'Greenhouse', type: 'devices.types.thermometer', capabilities: [cap('property', 'sensorTemperature'), cap('property', 'sensorHumidity')] },
      { sku: 'SameModelGroup', device: 11498428, deviceName: 'All lamps', type: 'devices.types.light', capabilities: [power] },
    ],
    state: {
      '9D:FA:85:EB:D3:00:8B:FF': { online: true, powerSwitch: 1, brightness: 40, colorRgb: 0, colorTemperatureK: 2700, snapshot: '' }, 'AA:01': { online: false, powerSwitch: 1 }, 'AA:02': { online: true, powerSwitch: 1, socketToggle1: 1, socketToggle2: 0 },
      'AA:03': { online: true, powerSwitch: 1, workMode: { workMode: 1, modeValue: 2 } }, 'AA:04': { online: true, powerSwitch: 0, targetTemperature: { targetTemperature: 20, unit: 'Celsius' }, sensorTemperature: 68 }, 'AA:05': { online: true, sensorTemperature: 79.52, sensorHumidity: 41.5 },
    },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, { headers, body, redirect }) => {
    if (!String(url).startsWith('https://openapi.api.govee.com/router/api/v1/')) return real(url, { headers, body });
    const path = String(url).slice(44);
    s.calls.push(path);
    const say = (answer, status = 200) => new Response(JSON.stringify(answer), { status });
    if (redirect !== 'error') return say({}, 500);
    if (headers['Govee-API-Key'] !== s.key) return say({ code: 401, message: 'unauthorized' }, 401);
    if (s.status !== 200) return say({ code: s.status, message: 'no' }, s.status);
    if (path === 'user/devices') return say({ code: 200, message: 'success', data: s.devices });
    const { requestId, payload } = JSON.parse(body);
    const state = s.state[payload.device];
    if (!requestId || !state) return say({ code: 400, msg: 'devices not exist' });
    if (path === 'device/state') return say({ requestId, code: 200, msg: 'success', payload: { sku: payload.sku, device: payload.device, capabilities: Object.entries(state).map(([instance, value]) => ({ type: 'x', instance, state: { value } })) } });
    const { type, instance, value } = payload.capability;
    if (s.devices.find((d) => d.device === payload.device).capabilities.find((c) => c.instance === instance)?.type !== type) return say({ code: 400, msg: 'Instance Not Fund' });
    s.got.push([payload.device, instance, value]);
    await new Promise((r) => { setTimeout(r, 20); });
    state[instance] = value;
    if (instance === 'colorRgb') state.colorTemperatureK = 0;
    if (instance === 'colorTemperatureK') state.colorRgb = 0;
    return say({ requestId, code: 200, msg: 'success' });
  };
  return { state: s, close: () => { globalThis.fetch = real; } };
}

/** A Govee light with LAN Control. `via` answers from another address, the way it looks from inside Docker. */
export async function goveeLight(ip, { sku = 'H6072', id = 'AA:BB', scan = true, via = ip } = {}) {
  const s = { got: [], quiet: 0, onOff: 1, brightness: 60, color: { r: 0, g: 0, b: 255 }, colorTemInKelvin: 0 };
  const out = dgram.createSocket('udp4');
  await new Promise((r) => { out.bind(0, via, r); });
  const say = (to, cmd, data) => out.send(JSON.stringify({ msg: { cmd, data } }), 4002, to);
  const ears = [4001, 4003].map((port) => {
    const ear = dgram.createSocket('udp4');
    ear.on('message', (bytes, from) => {
      const { cmd, data } = JSON.parse(bytes).msg;
      if (s.quiet > 0) { s.quiet -= 1; return; }
      if (port === 4001) { if (scan && cmd === 'scan' && data.account_topic === 'reserve') say(from.address, 'scan', { ip, device: id, sku }); return; }
      if (cmd === 'devStatus') { const { onOff, brightness, color, colorTemInKelvin } = s; say(from.address, 'devStatus', { onOff, brightness, color, colorTemInKelvin }); return; }
      s.got.push([cmd, data]);
      if (cmd === 'turn') s.onOff = data.value; else if (cmd === 'brightness') s.brightness = data.value; else if (cmd === 'colorwc') Object.assign(s, data);
    });
    return new Promise((r) => { ear.bind(port, ip, () => r(ear)); });
  });
  const open = [out, ...await Promise.all(ears)];
  return { state: s, close: () => { for (const x of open.splice(0)) x.close(); } };
}
