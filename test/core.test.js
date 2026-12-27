process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { localTime, sunTimes, inWindow } = await import('../server/core/time.js');
const { default: demo } = await import('../integrations/demo.js');
const { createServer } = await import('../server/index.js');
const { Integrations } = await import('../server/integrations.js');
const { searchCities } = await import('../server/cities.js');
const { cleanNetwork } = await import('../server/discovery.js');
const { Store } = await import('../server/store.js');

const owner = { name: 'Alex', role: 'owner' };
const pause = (ms = 10) => new Promise((r) => { setTimeout(r, ms); });
async function demoHome() {
  const store = { data: emptyData(), save() {} };
  store.data.home.tz = 'America/Chicago';
  const hub = new Hub({ store, drivers: { demo } });
  const api = createApi(hub, { cleanNetwork, timeZone: () => 'America/Chicago', searchCities });
  const call = (name, args, user = owner) => api.call(name, args, user);
  await call('room.save', { name: 'Kitchen', icon: 'utensils' });
  await hub.addConnection('demo', {});
  hub.automations.stopped = false;
  const id = (n) => hub.devices().find((d) => d.nativeId === n).id;
  const state = (n) => hub.device(id(n)).state;
  return { hub, call, id, state };
}

test('devices land in the matching room', async () => {
  const { hub } = await demoHome();
  const kitchen = hub.data.rooms[0].id;
  assert.equal(hub.devices().find((d) => d.nativeId === 'counter').roomId, kitchen);
  assert.equal(hub.devices().find((d) => d.nativeId === 'tv').roomId, null);
  await hub.stop();
});

test('rows on a room page can be arranged, for one room or all of them', async () => {
  const { hub, call } = await demoHome();
  const kitchen = hub.data.rooms[0];
  const den = await call('room.save', { name: 'Den' });
  await call('room.rows', { id: kitchen.id, rows: ['media', 'lights', 'media'] });
  assert.deepEqual(hub.snapshot().rooms[0].rows, ['media', 'lights']);
  await call('room.save', { id: kitchen.id, name: 'Big kitchen', icon: 'utensils' });
  assert.deepEqual(hub.data.rooms[0].rows, ['media', 'lights'], 'renaming keeps the order');
  await call('room.rows', { id: den.id, rows: ['fans', 'lights'], everywhere: true });
  assert.deepEqual(hub.snapshot().home.rows, ['fans', 'lights']);
  assert.ok(hub.data.rooms.every((r) => !r.rows));
  const tv = hub.devices().find((d) => d.kind === 'tv').id;
  await call('device.update', { id: tv, inBar: true });
  assert.equal(hub.snapshot().devices.find((d) => d.id === tv).inBar, true);
  // Hidden on its room's page only, until it moves to another room.
  const off = () => hub.device(tv).offRoom;
  const [one, two] = [await call('room.save', { name: 'Cellar' }), await call('room.save', { name: 'Attic' })];
  await call('device.update', { id: tv, roomId: one.id });
  await call('device.update', { id: tv, offRoom: true });
  await call('device.update', { id: tv, name: 'TV' });
  assert.deepEqual([off(), hub.device(tv).hidden], [true, false]);
  await call('device.update', { id: tv, roomId: two.id });
  assert.equal(off(), undefined);
  for (const r of [one, two]) await call('room.delete', { id: r.id });
  await call('home.bar', { order: ['tv', 'lights', 'tv'] });
  await call('home.bar', { recent: true });
  assert.deepEqual(hub.snapshot().home.bar, { order: ['tv', 'lights'], recent: true }, 'each part is saved on its own');
  await assert.rejects(call('home.bar', { order: 'tv' }), /order/);
  await hub.stop();
});

test('commands are checked against what a device can do', async () => {
  const { hub, call, id, state } = await demoHome();
  await call('device.command', { id: id('counter'), set: { brightness: 500 } });
  assert.equal(state('counter').brightness, 100);
  await assert.rejects(call('device.command', { id: id('counter'), set: { color: { h: 1, s: 1 } } }), /can't do that/);
  await assert.rejects(call('device.command', { id: id('counter'), set: { brightness: 'x' } }), /valid/);
  await call('device.command', { id: id('vacuum'), set: { clean: 'start' } });
  assert.equal(state('vacuum').cleaning, 'cleaning');
  await assert.rejects(call('device.command', { id: id('vacuum'), set: { clean: 'dance' } }), /valid|isn't something|choose/i);
  await assert.rejects(call('device.command', { id: id('counter'), set: { constructor: 1 } }), /isn't something/);
  await call('device.command', { id: id('fan'), set: { speed: 0 } });
  assert.equal(state('fan').on, false);
  await hub.stop();
});

test('everything off spares plugs, unless one is a lamp', async () => {
  const { hub, call, id, state } = await demoHome();
  await call('device.command', { id: id('coffee'), set: { on: true } });
  await call('group.command', { target: 'everything', on: false });
  assert.equal(state('coffee').on, true);
  assert.equal(state('tv').on, false);
  assert.equal(state('speaker').playback, 'paused');
  await call('device.update', { id: id('coffee'), kind: 'light' });
  await call('group.command', { target: 'lights', on: false });
  assert.equal(state('coffee').on, false);
  await hub.stop();
});

test('scenes capture and bring back a room', async () => {
  const { hub, call, id, state } = await demoHome();
  const before = { ...state('corner') };
  const scene = await call('scene.save', { name: 'Cozy', deviceIds: [id('corner'), id('blinds'), id('ceiling')] });
  await call('device.command', { id: id('corner'), set: { color: { h: 200, s: 90 }, brightness: 5 } });
  await call('device.command', { id: id('blinds'), set: { position: 0 } });
  await call('scene.run', { id: scene.id });
  assert.deepEqual([state('corner').color, state('corner').brightness, state('blinds').position], [before.color, before.brightness, 60]);
  await hub.stop();
});

test('members can use the home but not change it', async () => {
  const { hub, call, id } = await demoHome();
  const kid = { name: 'Sam', role: 'member' };
  await call('device.command', { id: id('counter'), set: { on: false } }, kid);
  for (const op of ['room.save', 'room.rows', 'home.bar', 'connection.add', 'home.update', 'automation.save', 'discover']) await assert.rejects(call(op, {}, kid), { code: 'forbidden' });
  await assert.rejects(call('toString', {}, owner), /Unknown/);
  await hub.stop();
});

test('automations and scenes refuse to unlock doors', async () => {
  const { hub, call, id } = await demoHome();
  const a = { name: 'x', trigger: { type: 'time', at: '08:00' }, actions: [{ type: 'device', deviceId: id('lock'), set: { locked: false } }] };
  await assert.rejects(call('automation.save', a), /can't unlock/);
  await assert.rejects(call('scene.save', { name: 'x', items: [{ deviceId: id('lock'), set: { locked: false } }] }), /can't unlock/);
  await hub.stop();
});

test('timed automations run once, on the right days, in home time', async () => {
  const { hub, call, id, state } = await demoHome();
  await call('automation.save', { name: 'Weekday lamp', trigger: { type: 'time', at: '18:30', days: [1, 2, 3, 4, 5] }, actions: [{ type: 'device', deviceId: id('bedside'), set: { on: true } }] });
  const at = (s) => hub.automations.tick(new Date(s));
  at('2026-07-04T18:29:50-05:00'); at('2026-07-04T18:30:05-05:00'); // Saturday
  assert.equal(state('bedside').on, false);
  hub.automations.last = null;
  at('2026-07-06T18:29:50-05:00'); at('2026-07-06T18:30:05-05:00'); await pause(); // Monday
  assert.equal(state('bedside').on, true);
  await call('device.command', { id: id('bedside'), set: { on: false } });
  at('2026-07-06T18:30:15-05:00'); at('2026-07-06T18:31:15-05:00'); await pause();
  assert.equal(state('bedside').on, false);
  await hub.stop();
});

test('clock changes neither skip nor repeat a rule', async () => {
  const { hub, call, id } = await demoHome();
  const a = await call('automation.save', { name: 'Early', trigger: { type: 'time', at: '02:30' }, actions: [{ type: 'device', deviceId: id('bedside'), set: { on: true } }] });
  let runs = 0;
  hub.automations.run = async () => { runs += 1; };
  const at = (s) => hub.automations.tick(new Date(s));
  at('2027-03-14T07:59:50Z'); at('2027-03-14T08:00:05Z'); // 1:59 jumps to 3:00
  assert.equal(runs, 1);
  runs = 0;
  const rule = hub.data.automations.find((x) => x.id === a.id);
  rule.trigger.at = '01:30';
  hub.automations.last = null;
  for (const t of ['06:29:50', '06:30:05', '07:29:50', '07:30:05']) at(`2027-11-07T${t}Z`); // 1:30 happens twice
  assert.equal(runs, 1);
  await hub.stop();
});

test('device automations react to changes, wait when asked, and respect conditions', async (t) => {
  const { hub, call, id, state } = await demoHome();
  const push = (v) => hub.setState(id('motion'), { motion: v });
  await call('automation.save', { name: 'Walk by', trigger: { type: 'device', deviceId: id('motion'), prop: 'motion', op: 'is', value: true }, actions: [{ type: 'device', deviceId: id('bedside'), set: { on: true } }] });
  push(true); await pause();
  assert.equal(state('bedside').on, true);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  await call('automation.save', { name: 'Nobody here', trigger: { type: 'device', deviceId: id('motion'), prop: 'motion', op: 'is', value: false, minutes: 10 }, actions: [{ type: 'device', deviceId: id('bedside'), set: { on: false } }] });
  const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
  push(false); t.mock.timers.tick(5 * 60_000); await flush();
  push(true); t.mock.timers.tick(6 * 60_000); await flush();
  assert.equal(state('bedside').on, true, 'moving again cancels the countdown');
  push(false); t.mock.timers.tick(10 * 60_000); await flush();
  assert.equal(state('bedside').on, false);
  t.mock.timers.reset();
  await hub.stop();
});

test('an automation that triggers itself is switched off', async () => {
  const { hub, call, id } = await demoHome();
  const make = (name, value) => call('automation.save', { name, trigger: { type: 'device', deviceId: id('bedside'), prop: 'on', op: 'is', value }, actions: [{ type: 'device', deviceId: id('bedside'), set: { on: !value } }] });
  await make('ping', true); await make('pong', false);
  await call('device.command', { id: id('bedside'), set: { on: true } });
  await pause(200);
  assert.ok(hub.data.automations.some((a) => !a.enabled));
  await hub.stop();
});

test('sunset is right for the town, whatever the container clock says', () => {
  const chicago = { lat: 41.85, lon: -87.65, tz: 'America/Chicago' };
  const sun = sunTimes(new Date('2026-12-24T03:00:00Z'), chicago);
  const t = localTime(sun.sunset, chicago.tz);
  assert.equal(t.day, '2026-12-23');
  assert.ok(Math.abs(t.minutes - (16 * 60 + 23)) <= 3, `got ${t.minutes}`);
  const sydney = { lat: -33.87, lon: 151.21, tz: 'Australia/Sydney' };
  assert.equal(localTime(sunTimes(new Date('2026-12-23T14:00:00Z'), sydney).sunset, sydney.tz).day, '2026-12-24');
  assert.equal(inWindow(30, 1320, 360), true);
  assert.equal(inWindow(720, 1320, 360), false);
});

test('town search', () => {
  assert.equal(searchCities('chicago')[0].label, 'Chicago, IL, United States');
  assert.match(searchCities('portland, me')[0].label, /Portland, ME/);
  assert.match(searchCities('sao paulo')[0].label, /Brazil/);
  assert.deepEqual(searchCities('x'), []);
});

test('network addresses', () => {
  assert.equal(cleanNetwork('192.168.1.20'), '192.168.1');
  assert.equal(cleanNetwork('10.0.0.x'), '10.0.0');
  assert.throws(() => cleanNetwork('8.8.8.8'));
});

test('a damaged settings file falls back to the last good copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-'));
  const store = new Store(dir);
  store.data.home.name = 'First'; store.flush();
  store.data.home.name = 'Second'; store.flush();
  writeFileSync(join(dir, 'porchlight.json'), '{"home": {"na');
  assert.equal(new Store(dir).data.home.name, 'First');
});

test('the web server: accounts, permissions, live updates, backup and restore', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pl-'));
  const app = createServer({ dataDir: dir, integrations: await Integrations.open() });
  await new Promise((r) => { app.server.listen(0, r); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (name, args = {}, cookie = '', headers = {}) => {
    const res = await fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, ...headers }, body: JSON.stringify(args) });
    return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
  };
  assert.equal((await call('hello')).body.needsOwner, true);
  assert.equal((await call('snapshot')).status, 401);
  assert.equal((await call('claim', { name: 'Alex', password: 'short' })).status, 400);
  const race = await Promise.all([call('claim', { name: 'Alex', password: 'long enough' }), call('claim', { name: 'Eve', password: 'long enough' })]);
  assert.equal(race.filter((r) => r.status === 200).length, 1, 'only one person can claim a new home');
  const me = race.find((r) => r.status === 200);
  const alex = me.cookie;
  const add = await call('user.add', { name: 'Sam', password: 'sams password' }, alex);
  assert.equal(add.body.password, undefined);
  const sam = (await call('sign-in', { name: 'sam', password: 'sams password' })).cookie;
  for (const op of ['user.list', 'backup.save', 'connection.types', 'room.save']) assert.equal((await call(op, {}, sam)).status, 403, op);
  assert.equal((await call('snapshot', {}, alex, { origin: 'http://evil.example' })).status, 403);
  await call('connection.add', { type: 'demo' }, alex);
  const ws = new WebSocket(base.replace('http', 'ws') + '/live', { headers: { cookie: alex } });
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  const heard = new Promise((r) => { ws.on('message', (m) => { const e = JSON.parse(m); if (e.type === 'state') r(e); }); });
  const snap = (await call('snapshot', {}, sam)).body;
  assert.ok(!JSON.stringify(snap).includes('password'));
  const lamp = snap.devices.find((d) => d.nativeId === 'bedside');
  await call('device.command', { id: lamp.id, set: { on: true } }, sam);
  assert.equal((await heard).state.on, true);
  const refused = new WebSocket(base.replace('http', 'ws') + '/live');
  await new Promise((r) => { refused.on('error', r); });
  const backup = (await call('backup.save', {}, alex)).body;
  assert.equal(backup.data.sessions, undefined);
  await call('connection.remove', { id: snap.connections[0].id }, alex);
  assert.equal((await call('backup.restore', { backup: { app: 'x' } }, alex)).status, 400);
  assert.equal((await call('backup.restore', { backup }, alex)).status, 200);
  assert.equal((await call('snapshot', {}, alex)).status, 401);
  const again = await call('sign-in', { name: me.body.name, password: 'long enough' });
  assert.equal((await call('snapshot', {}, again.cookie)).body.devices.length, 23);
  for (let i = 0; i < 5; i++) await call('sign-in', { name: me.body.name, password: 'wrong' });
  assert.match((await call('sign-in', { name: me.body.name, password: 'long enough' })).body.error, /Too many/);
  for (const path of ['/../package.json', '/%2e%2e/%2e%2e/package.json', '/..%2f..%2fpackage.json']) assert.ok(!(await (await fetch(base + path)).text()).includes('"dependencies"'));
  await app.close();
  assert.equal(JSON.parse(readFileSync(join(dir, 'porchlight.json'))).version, 1);
});
