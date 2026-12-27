// Devices that run ESPHome, over their own protocol, with and without encryption.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { decode, encode } = await import('../server/lib/esphome-messages.js');
const { status } = await import('../web/src/words.js');
const { createEsphome } = await import('../server/core/esphome.js');
const { PARTS, piecesOf } = await import('../server/core/esphome-parts.js');
const { createBuilder } = await import('../server/lib/esphome-builder.js');
const { createServer } = await import('../server/index.js');
const { Integrations } = await import('../server/integrations.js');
const { drivers } = await Integrations.open();
const host = '127.0.0.1';
const KEY = 'd+NdHqGoM4p1K1FLCZL40RBaGvQHXpjXNUwl6+Hi7FU=';
const open = [];
after(async () => { for (const c of open) await c(); });

async function until(check, what = 'condition', ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
async function home(options = {}) {
  const fake = await fakes.esphome(0, options);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(async () => { await hub.stop(); fake.close(); });
  const conn = await hub.addConnection('esphome', { host, port: fake.port, key: options.key });
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => hub.runtime.get(conn.id).status === 'ok' && hub.devices().length, 'ESPHome to connect');
  return { fake, hub, conn, dev, go: (name, set) => hub.command(dev(name).id, set) };
}

test('ESPHome: everything on a board, encrypted, and what is sent back', async () => {
  const { fake, hub, conn, dev, go } = await home({ key: KEY });
  await until(() => dev('Workshop washer')?.state.text, 'the last state');
  assert.equal(conn.name, 'Workshop');
  assert.equal(conn.uid, 'a1b2c3d4e5f6');
  assert.deepEqual(hub.devices().map((d) => d.name).sort(), ['Workshop air', 'Workshop big door', 'Workshop chime', 'Workshop delay', 'Workshop heater', 'Workshop movement', 'Workshop program', 'Workshop relay', 'Workshop side door', 'Workshop speaker', 'Workshop strip', 'Workshop temperature', 'Workshop vent', 'Workshop washer', 'Workshop window', 'Workshop zone 2'], 'no signal strength, and humidity and power sit with what they belong to');
  assert.deepEqual(dev('Workshop strip').state, { on: true, brightness: 50, colorMode: 'color', color: { h: 240, s: 100 } });
  assert.deepEqual([dev('Workshop strip').caps, dev('Workshop strip').meta.ctRange], [['on', 'brightness', 'color', 'ct'], [2000, 6536]]);
  assert.deepEqual([dev('Workshop relay').state, dev('Workshop vent').state], [{ on: false, power: 12.3 }, { on: true, speed: 50 }]);
  assert.deepEqual([dev('Workshop big door').meta.garage, dev('Workshop big door').state.position, dev('Workshop side door').state.locked], [true, 0, true]);
  assert.deepEqual([dev('Workshop window').state.contact, dev('Workshop zone 2').state.contact, dev('Workshop movement').state.motion], [false, true, true]);
  assert.deepEqual(dev('Workshop temperature').state, { temperature: 20, humidity: 45.4 });
  const heater = dev('Workshop heater');
  assert.deepEqual([heater.meta.modes, heater.state.mode, heater.state.target, heater.state.temperature, heater.state.note], [['off', 'heat', 'cool', 'auto'], 'heat', 20, 19.5, 'heating']);
  assert.deepEqual(['air', 'delay', 'program', 'washer', 'chime'].map((n) => status(dev(`Workshop ${n}`), hub.data.home)), ['612 ppm', '10 s', 'Eco', 'Rinsing', 'Ready']);

  await go('Workshop strip', { color: { h: 0, s: 100 } });
  await go('Workshop strip', { ct: 2700, brightness: 80 });
  await go('Workshop strip', { key: 'effect:Rainbow' });
  await go('Workshop relay', { on: true });
  await go('Workshop vent', { speed: 75 });
  await go('Workshop vent', { on: false });
  await go('Workshop big door', { move: 'open' });
  await go('Workshop big door', { move: 'stop' });
  await go('Workshop side door', { locked: false });
  await go('Workshop heater', { target: 21 });
  await go('Workshop heater', { mode: 'auto' });
  await go('Workshop speaker', { volume: 40 });
  await go('Workshop speaker', { playback: 'pause' });
  await go('Workshop chime', { key: 'press' });
  await go('Workshop program', { key: 'option:Fast' });
  await go('Workshop delay', { key: 'higher' });
  await until(() => fake.state.got.length === 16, 'all commands');
  const near = (m) => Object.fromEntries(Object.entries(m).filter(([k, v]) => v && k !== 'key').map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 100) / 100 : v]));
  assert.deepEqual(fake.state.got.map(near), [
    { message: 'light:set', hasOn: true, on: true, hasRgb: true, red: 1, hasColorBrightness: true, colorBrightness: 1 },
    { message: 'light:set', hasOn: true, on: true, hasBrightness: true, brightness: 0.8, hasMode: true, mode: 11, hasMireds: true, mireds: 370.37 },
    { message: 'light:set', hasOn: true, on: true, hasEffect: true, effect: 'Rainbow' },
    { message: 'switch:set', state: true },
    { message: 'fan:set', hasOn: true, on: true, hasLevel: true, level: 3 },
    { message: 'fan:set', hasOn: true },
    { message: 'cover:set', hasPosition: true, position: 1 },
    { message: 'cover:set', stop: true },
    { message: 'lock:set' },
    { message: 'climate:set', hasLow: true, low: 21 },
    { message: 'climate:set', hasMode: true, mode: 1 },
    { message: 'media_player:set', hasVolume: true, volume: 0.4 },
    { message: 'media_player:set', hasCommand: true, command: 1 },
    { message: 'button:set' },
    { message: 'select:set', state: 'Fast' },
    { message: 'number:set', state: 13 },
  ]);

  fake.change('Window', { state: false });
  fake.change('Side door', { state: 4 }); // on its way to locked
  await until(() => dev('Workshop window').state.contact === true && dev('Workshop side door').state.locked === false, 'the changes');
  fake.drop();
  await until(() => fake.state.hellos.length === 3, 'it to connect again');
});

test('ESPHome: a board with one job has its own name, and a key that’s wrong or missing is explained', async () => {
  const { dev } = await home({ friendlyName: '', name: 'garden-pump', has: [['switch', { name: 'Relay' }, { state: true }]] });
  await until(() => dev('Garden pump')?.state.on, 'the pump');
  const fake = await fakes.esphome(0, { key: KEY });
  open.push(() => fake.close());
  const setup = (key) => drivers.esphome.setup({ host, port: fake.port, key });
  await assert.rejects(setup(''), (e) => /uses an encryption key/.test(e.message) && e.code === 'password');
  await assert.rejects(setup(KEY.replace('d', 'e')), /isn’t the right one/);
  await assert.rejects(setup(KEY.slice(0, 40)), /isn’t complete/);
  const found = await drivers.esphome.probe({ host, port: fake.port });
  assert.deepEqual([found.name, found.uid, found.ask], ['Test board', 'a1b2c3d4e5f6', ['key']], 'it says who it is before it wants the key');
  const bare = await fakes.esphome(0);
  open.push(() => bare.close());
  assert.deepEqual((await drivers.esphome.probe({ host, port: bare.port })).ask, []);
  await assert.rejects(drivers.esphome.setup({ host, port: bare.port, key: KEY }), /leave the key empty/);
});

test('ESPHome: messages survive being written and read, and unknown parts are skipped', () => {
  const [n, body] = encode('light', { name: 'Lampe d’été', key: 0xfffffff0, modes: [35, 11], minMireds: 153.5, effects: ['A', ''] });
  const m = decode(n, Buffer.concat([body, Buffer.from([0xf8, 0x06, 0x01, 0xc2, 0x06, 0x02, 1, 2])]));
  assert.deepEqual([m.name, m.key, m.modes, m.minMireds, m.effects], ['Lampe d’été', 0xfffffff0, [35, 11], 153.5, ['A', '']]);
  assert.throws(() => decode(n, body.subarray(0, -3)));
  assert.equal(decode(9999, body), null);
});

/** A home with ESPHome's builder next to it, and the devices it finds on the network. */
async function workshop({ found = [], password = '', given = true, ...options } = {}) {
  const fake = await fakes.esphomeBuilder(0, { password, ...options });
  const data = { ...emptyData(), rooms: [{ id: 'garage', name: 'Garage', icon: 'car' }] };
  const hub = new Hub({ store: { data, save() {} }, drivers });
  const at = `http://${host}:${fake.port}`;
  const builder = createBuilder({ saved: () => hub.data.esphome, given: async () => (given ? { url: at, user: 'porchlight', password } : null) });
  open.push(async () => { builder.close(); await hub.stop(); fake.close(); });
  return { fake, hub, at, esphome: createEsphome(hub, { builder, find: async () => found, pause: 20 }) };
}
const done = async (esphome, configuration) => { for (;;) { const j = await esphome.job({ configuration }); if (j?.state !== 'busy') return j; await new Promise((r) => { setTimeout(r, 10); }); } };

test('ESPHome: a new device is made, installed, and shows up in its room', async () => {
  const found = [];
  const { hub, esphome } = await workshop({ found, wifi: false });
  assert.equal((await esphome.list()).wifi, false);
  const parts = [{ kind: 'press', name: 'Open', pin: '5' }, { kind: 'door', name: 'Big door', pin: 4 }];
  const plan = { title: 'Garage Dóor', boardId: 'd1_mini', roomId: 'garage', parts };
  await assert.rejects(esphome.create(plan), /name of your Wi-Fi/);
  await assert.rejects(esphome.create({ ...plan, wifi: { ssid: 'Home', password: 'short' } }), /at least 8/);
  await assert.rejects(esphome.create({ ...plan, parts: [parts[0], { ...parts[1], pin: 5 }] }), /Two parts use pin 5/);
  assert.deepEqual(await esphome.create({ ...plan, wifi: { ssid: 'Home', password: 'long enough' } }), { configuration: 'garage-door.yaml', problem: '' });
  const configuration = 'garage-door.yaml';
  const d = await esphome.device({ configuration });
  assert.deepEqual([d.title, d.boardName, d.installed, d.roomId, d.connected], ['Garage Dóor', 'Wemos D1 Mini', false, 'garage', false]);
  assert.match(d.content, /button:\n {2}- platform: output\n {4}name: Open/);
  assert.deepEqual(d.pins.filter((p) => [4, 5, 6, 12].includes(p.gpio)).map((p) => [p.gpio, p.free]), [[4, false], [5, false], [6, false], [12, true]]);
  assert.equal((await esphome.create(plan)).configuration, 'garage-door-2.yaml', 'the same name again');

  await assert.rejects(esphome.build({ configuration, how: 'wifi' }), /isn’t on your Wi-Fi right now/);
  await assert.rejects(esphome.build({ configuration, how: 'usb', port: '/dev/ttyUSB9' }), /USB port isn’t there/);
  await assert.rejects(esphome.firmware(configuration), /nothing to download yet/);
  await esphome.build({ configuration, how: 'file' });
  assert.deepEqual([(await done(esphome, configuration)).state, (await esphome.firmware(configuration)).name], ['done', 'garage-door.bin']);

  assert.deepEqual(await esphome.join({ configuration }), { joined: false }, 'not on the network yet');
  const { key } = { key: /key: "([^"]+)"/.exec(d.content)[1] };
  const board = await fakes.esphome(0, { name: 'garage-door', friendlyName: 'Garage Dóor', key, has: [['binary_sensor', { name: 'Big door', deviceClass: 'door' }, { state: false }], ['button', { name: 'Open' }]] });
  open.push(() => board.close());
  found.push({ config: { host, port: board.port, node: 'garage-door' } });
  const r = await esphome.join({ configuration });
  assert.deepEqual([r.joined, r.devices.length], [true, 2]);
  assert.ok(hub.devices().every((x) => x.roomId === 'garage'));
  const [first] = (await esphome.list()).devices;
  assert.deepEqual([first.connected, first.online, first.installed, first.deviceIds.length], [true, true, true, 2]);

  await esphome.addPart({ configuration, part: { kind: 'relay', name: 'Lamp', pin: 14 } });
  await assert.rejects(esphome.addPart({ configuration, part: { kind: 'relay', name: 'Fan', pin: 14 } }), /doesn’t fit.*GPIO14/);
  await esphome.build({ configuration, how: 'wifi' });
  const j = await done(esphome, configuration);
  assert.equal(j.lines.at(-1), 'INFO Uploading firmware.bin', 'what it said is still there afterwards');
  assert.deepEqual([j.state, j.sends, j.sending], ['done', true, true]);
  await esphome.remove({ configuration, disconnect: true });
  assert.deepEqual([hub.devices().length, (await esphome.list()).devices.map((x) => x.name)], [0, ['garage-door-2']]);
});

test('ESPHome: a changed configuration is checked, and never overwrites someone else’s change', async () => {
  const part = ['switch.gpio', { name: 'Pump', pin: 12 }];
  const { fake, esphome } = await workshop({ devices: [{ name: 'pump', title: 'Pump', boardId: 'd1_mini', parts: [part], runtime: '2026.10.1' }, { name: 'shed', title: 'Shed', boardId: 'd1_mini', parts: [part], runtime: '2026.12.2' }] });
  const configuration = 'pump.yaml';
  const { content, update, changed } = await esphome.device({ configuration });
  assert.deepEqual([update, changed], [true, false]);
  assert.deepEqual((await esphome.check({ configuration, content: `${content}switch:\n  what is this\n` })).problems.map((p) => p.line), [content.split('\n').length + 1]);
  assert.equal((await esphome.save({ configuration, content: 'oops', before: content })).problems.length, 1);
  assert.equal(fake.kept.get(configuration).yaml, content, 'a mistake isn’t saved');
  const better = content.replace('pin: 12', 'pin: 13');
  assert.deepEqual(await esphome.save({ configuration, content: better, before: content }), { problems: [] });
  await assert.rejects(esphome.save({ configuration, content, before: content }), /changed this in the meantime/);
  assert.equal((await esphome.device({ configuration })).changed, true);
  await esphome.rename({ configuration, title: 'Pool pump', roomId: 'garage' });
  assert.deepEqual([(await esphome.device({ configuration })).title, (await esphome.device({ configuration })).roomId], ['Pool pump', 'garage']);
  assert.deepEqual(await esphome.updateAll(), { count: 1 });
  await done(esphome, configuration);
  assert.deepEqual((await esphome.list()).devices.map((d) => [d.title, d.update, d.changed]), [['Pool pump', false, false], ['Shed', false, false]]);
  for (const bad of ['../../etc/passwd', 'secrets.yaml', '', undefined]) await assert.rejects(esphome.device({ configuration: bad }), /isn’t here any more/);
  await esphome.build({ configuration, how: 'wifi' });
  await esphome.stop({ configuration });
  assert.equal((await esphome.job({ configuration })).state, 'stopped');
});

test('ESPHome: which builder is used, and what’s said when it isn’t there', async () => {
  const { hub, at, esphome } = await workshop({ given: false, password: 'secret' });
  assert.equal((await esphome.list()).state, 'missing');
  await assert.rejects(esphome.boards({ query: 'esp' }), /isn’t installed yet/);
  await assert.rejects(esphome.where({ url: '127.0.0.1:1' }), /didn’t answer there/);
  await assert.rejects(esphome.where({ url: at, user: 'porchlight', password: 'wrong' }), /name and password don’t work/);
  assert.equal(hub.data.esphome.url ?? '', '', 'only one that works is kept');
  await esphome.where({ url: at, user: 'porchlight', password: 'secret' });
  const all = await esphome.list();
  assert.deepEqual([all.state, all.url, all.user, 'password' in all], ['ready', at, 'porchlight', false]);
  await esphome.where({ url: at, user: 'porchlight', password: '' });
  assert.equal(hub.data.esphome.password, 'secret', 'an empty password keeps the one it had');
  await esphome.where({ url: '' });
  assert.equal((await esphome.list()).state, 'missing');
});

test('ESPHome: every kind of part turns into something ESPHome knows', () => {
  for (const p of PARTS) assert.ok(piecesOf({ kind: p.id, name: '2 Lámps', pin: 4, count: 30 }, 'esp32').every(([id, fields]) => /^\w+\.\w+$/.test(id) && Object.keys(fields).length), p.id);
  assert.deepEqual(piecesOf({ kind: 'press', name: 'Gate', pin: '5', reversed: true }, 'esp8266'), [['output.gpio', { id: 'gate_out', pin: { number: 5, inverted: true } }], ['button.output', { name: 'Gate', output: 'gate_out', duration: '500ms' }]]);
  assert.throws(() => piecesOf({ kind: 'relay', name: 'Gate', pin: '' }, 'esp32'), /Choose which pin/);
  assert.throws(() => piecesOf({ kind: 'strip', name: 'Strip', pin: 4, count: 0 }, 'esp32'), /How many lights/);
});

test('ESPHome: only the owner can use the builder and download files', async () => {
  const fake = await fakes.esphomeBuilder(0, { devices: [{ name: 'pump', title: 'Pump', boardId: 'd1_mini' }] });
  const app = createServer({ dataDir: mkdtempSync(join(tmpdir(), 'porchlight-')), integrations: await Integrations.open(), esphomeAt: { url: `http://${host}:${fake.port}`, user: '', password: '' } });
  open.push(async () => { await app.close(); fake.close(); });
  await new Promise((r) => { app.server.listen(0, r); });
  const base = `http://${host}:${app.server.address().port}`;
  const as = (cookie) => async (name, args = {}) => { const r = await fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) }); return { status: r.status, body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
  const { cookie } = await as('')('claim', { name: 'Alex', password: 'long password' });
  const owner = as(cookie);
  assert.equal((await owner('esphome.list')).body.devices[0].title, 'Pump');
  await owner('esphome.build', { configuration: 'pump.yaml', how: 'file' });
  for (let i = 0; i < 50 && (await owner('esphome.job', { configuration: 'pump.yaml' })).body.state === 'busy'; i += 1);
  const get = (c) => fetch(`${base}/esphome/pump.yaml`, { headers: { cookie: c } });
  const file = await get(cookie);
  assert.deepEqual([file.status, file.headers.get('content-disposition'), [...new Uint8Array(await file.arrayBuffer())]], [200, 'attachment; filename="pump.bin"', [0xe9, 1, 2, 3]]);
  assert.equal((await get('')).status, 401);
  await owner('user.add', { name: 'Sam', password: 'another password', role: 'member' });
  const { cookie: sam } = await as('')('sign-in', { name: 'Sam', password: 'another password' });
  assert.ok(sam);
  assert.equal((await get(sam)).status, 403);
  assert.equal((await as(sam)('esphome.list')).status, 403);
});
