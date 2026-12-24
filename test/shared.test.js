process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { wiring, sameCable } = await import('../web/src/endpoints.js');
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
async function home(type, options, extra = {}) {
  const fake = await fakes[type === 'lutron-ra3' ? 'lutronRa3' : type](0, options);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const api = createApi(hub, {});
  open.push(async () => { await hub.stop(); fake.close(); });
  const call = (name, args, user = owner) => api.call(name, args, user);
  const rooms = {};
  for (const name of ['Kitchen', 'Den']) rooms[name] = (await call('room.save', { name })).id;
  const conn = await hub.addConnection(type, { host, port: fake.port, webPort: fake.webPort, infoPort: fake.infoPort, ...(typeof extra === 'function' ? extra(fake) : extra) });
  await until(() => hub.runtime.get(conn.id).status === 'ok', `${type} to connect`);
  const dev = (id) => hub.devices().find((d) => d.nativeId === id);
  return { fake, hub, call, rooms, conn, id: conn.id, dev, go: (id, set) => hub.command(dev(id).id, set) };
}

test('RadioRA 2: loads are found, added to rooms and controlled', async () => {
  const { fake, hub, call, rooms, id, dev, go } = await home('lutron');
  assert.deepEqual(fake.state.refused, [254, 1], 'telnet options are turned down');
  assert.equal(hub.snapshot().connections[0].shared, true);
  assert.equal(hub.devices().length, 0, 'nothing is added by itself');
  const found = await call('part.find', { id });
  assert.deepEqual(found, [
    { id: '2', name: 'Pendants & island', kind: 'dimmer', area: 'Kitchen' }, { id: '3', name: 'Disposal', kind: 'switched', area: 'Kitchen' },
    { id: '5', name: 'Shade', kind: 'shade', area: 'Den' }, { id: '8', name: 'Fan', kind: 'fan', area: 'Den' }]);

  await call('part.save', { id, parts: [{ ...found[0], roomId: rooms.Kitchen }, { ...found[1], kind: 'outlet', roomName: 'Pantry' }, { ...found[2], roomId: rooms.Den }, { ...found[3], roomName: 'den' }] });
  assert.equal(hub.data.rooms.length, 3, 'only the pantry is new');
  assert.deepEqual([dev('2').roomId, dev('3').kind, dev('8').roomId], [rooms.Kitchen, 'switch', rooms.Den]);
  await until(() => dev('8').state.speed === 25 && dev('5').state.position === 100 && dev('2').state.brightness === 75, 'levels');
  assert.equal(dev('3').state.on, false);

  await go('2', { on: false });
  await go('2', { on: true });
  await go('2', { brightness: 40 });
  await go('8', { speed: 50 });
  await go('5', { move: 'close' });
  await go('5', { move: 'stop' });
  await go('5', { position: 30 });
  await until(() => fake.state.got.length === 7, 'commands');
  assert.deepEqual(fake.state.got, ['#OUTPUT,2,1,0', '#OUTPUT,2,1,75', '#OUTPUT,2,1,40', '#OUTPUT,8,1,50', '#OUTPUT,5,3', '#OUTPUT,5,4', '#OUTPUT,5,1,30']);
  fake.say('~OUTPUT,2,1,10.00');
  await until(() => dev('2').state.brightness === 10, 'a change at the wall');
});

test('RadioRA 2: loads by number, changed, removed, and kept after a restart', async () => {
  const { hub, call, rooms, id, dev } = await home('lutron');
  const load = (more) => ({ id, check: true, parts: [{ id: '9', name: 'Lamp', kind: 'dimmer', roomId: rooms.Den, ...more }] });
  await assert.rejects(call('part.save', load({ id: '99' })), /no load with number 99/);
  await assert.rejects(call('part.save', load({ id: 'abc' })), /Integration ID/);
  await assert.rejects(call('part.save', load({ kind: 'nope' })), /what kind/);
  await assert.rejects(call('part.save', load({ roomId: 'nope' })), /room/);
  await assert.rejects(call('part.save', load(), { name: 'Sam', role: 'member' }), /Only the owner/);
  assert.equal(hub.devices().length, 0);
  await call('part.save', load());
  await call('device.update', { id: dev('9').id, name: 'Reading lamp', roomId: rooms.Kitchen });
  await hub.reopen(id);
  assert.deepEqual([dev('9').name, dev('9').roomId], ['Reading lamp', rooms.Kitchen]);
  await call('part.save', { id, parts: [{ id: '9', name: 'Lamp', kind: 'switched', roomId: rooms.Den }] });
  assert.deepEqual([dev('9').name, dev('9').roomId, dev('9').caps], ['Lamp', rooms.Den, ['on']]);
  const scene = await call('scene.save', { name: 'Reading', items: [{ deviceId: dev('9').id, set: { on: true } }] });
  await call('part.remove', { id, partId: '9' });
  assert.deepEqual([hub.devices().length, hub.data.connections[0].parts.length, scene.items.length], [0, 0, 0]);
  await call('connection.share', { id, shared: false });
  assert.equal(hub.snapshot().connections[0].shared, false);
});

test('RadioRA 2: a wrong password is explained', async () => {
  await assert.rejects(home('lutron', { password: 'other' }), /didn’t accept that login/);
});

const ra3Files = (fake) => ({ files: fake.keys.files });
test('RadioRA 3: loads are found, added to rooms and controlled', async () => {
  const { fake, hub, call, rooms, id, dev, go, conn } = await home('lutron-ra3', {}, ra3Files);
  assert.deepEqual([conn.name, conn.uid, conn.shared, hub.devices().length], ['RadioRA 3', '12345', true, 0]);
  assert.equal(conn.config.files, undefined, 'only the sorted keys are kept');
  const found = await call('part.find', { id });
  assert.deepEqual(found.map((f) => [f.id, f.name, f.kind, f.area]), [['11', 'Pendants', 'dimmer', 'Kitchen'], ['12', 'Vent', 'outlet', 'Kitchen'], ['13', 'Shade', 'shade', 'Den'], ['14', 'Fan', 'fan', 'Den'], ['15', 'Fireplace', 'contact', 'Den'], ['16', 'Strip', 'color', 'Den']]);
  await call('part.save', { id, parts: found.map((f) => ({ ...f, roomId: rooms[f.area] })) });
  assert.deepEqual([dev('11').state, dev('12').state, dev('13').state, dev('14').state, dev('15').state], [{ on: true, brightness: 75 }, { on: false }, { position: 100 }, { on: true, speed: 25 }, { on: false }]);
  assert.equal(dev('14').roomId, rooms.Den);

  await go('11', { on: false });
  await go('11', { on: true });
  await go('11', { brightness: 40 });
  await go('12', { on: true });
  await go('13', { move: 'stop' });
  await go('13', { position: 30 });
  await go('14', { speed: 75 });
  await go('14', { on: false });
  await go('15', { on: true });
  await go('16', { brightness: 60 });
  const level = (Value) => ({ CommandType: 'GoToLevel', Parameter: [{ Type: 'Level', Value }] });
  assert.deepEqual(fake.state.got, [['11', level(0)], ['11', level(75)], ['11', level(40)], ['12', level(100)], ['13', { CommandType: 'Stop' }], ['13', level(30)],
    ['14', { CommandType: 'GoToFanSpeed', FanSpeedParameters: { FanSpeed: 'MediumHigh' } }], ['14', { CommandType: 'GoToFanSpeed', FanSpeedParameters: { FanSpeed: 'Off' } }],
    ['15', { CommandType: 'GoToCCOLevel', CCOLevelParameters: { CCOLevel: 'Closed' } }], ['16', { CommandType: 'GoToSpectrumTuningLevel', SpectrumTuningLevelParameters: { Level: 60 } }]]);

  fake.set('11', { Level: 10 });
  await until(() => dev('11').state.brightness === 10, 'a change at the wall');
  fake.state.failing = true;
  await assert.rejects(go('11', { brightness: 90 }), /didn't respond/);
  assert.equal(dev('11').state.brightness, 10, 'the screen goes back');
  fake.state.failing = false;
  fake.state.zones[11] = { Level: 55 };
  fake.drop();
  await until(() => dev('11').state.brightness === 55, 'the connection to come back');
});

test('RadioRA 3: wrong files are explained', async () => {
  const keys = fakes.lutronKeys();
  const other = fakes.lutronKeys();
  const add = (files, options = {}) => home('lutron-ra3', { keys, ...options }, { files });
  await assert.rejects(add(undefined), /The three files/);
  await assert.rejects(add([]), /all three files/);
  await assert.rejects(add(keys.files.slice(0, 2)), /all three files/);
  await assert.rejects(add([other.files[0], keys.files[1], keys.files[2]]), /don’t belong together/);
  await assert.rejects(add(other.files), /belong to another processor/);
  await assert.rejects(add([other.files[0], keys.files[1], other.files[2]]), /didn’t accept these files/);
  await assert.rejects(add(keys.files, { product: 'Lutron Smart Bridge Project' }), /isn’t a RadioRA 3/);
});

test('Denon: zone 2 has its own power, volume and input', async () => {
  const { fake, call, rooms, id, dev, go, hub } = await home('denon');
  assert.equal(hub.devices().length, 1);
  const found = await call('part.find', { id });
  assert.deepEqual(found.map((z) => z.id), ['Z2'], 'zone 3 never answered');
  await call('part.save', { id, parts: [{ ...found[0], roomId: rooms.Den }] });
  await until(() => dev('Z2').state.volume === 40 && dev('Z2').state.muted === false, 'zone 2');
  assert.deepEqual([dev('Z2').state.on, dev('Z2').state.source, dev('Z2').roomId], [false, 'CD', rooms.Den]);
  await go('Z2', { on: true });
  await go('Z2', { source: 'MPLAY' });
  await go('Z2', { volume: 5 });
  await go('Z2', { key: 'Z2UP' });
  assert.deepEqual([fake.state.on, fake.state.source], [false, 'TV'], 'the main zone is left alone');
  await until(() => fake.state.got.length === 4, 'commands');
  assert.deepEqual(fake.state.got, ['Z2ON', 'Z2MPLAY', 'Z205', 'Z2UP']);
  fake.say('PWSTANDBY');
  await until(() => dev('Z2').state.on === false, 'standby switches every zone off');
});

test('Yamaha and Onkyo: zones', async () => {
  const y = await home('yamaha');
  const [zone] = await y.call('part.find', { id: y.id });
  assert.deepEqual([zone.id, zone.name], ['zone2', 'Den receiver zone 2']);
  await y.call('part.save', { id: y.id, parts: [zone] });
  await until(() => y.dev('zone2')?.state.volume === 25, 'the Yamaha zone');
  assert.deepEqual([y.dev('zone2').state.on, y.dev('zone2').state.muted, y.dev('zone2').meta.sources.map((s) => s.name)], [true, true, ['Apple TV', 'Net radio']]);
  await y.go('zone2', { volume: 50 });
  assert.deepEqual(y.fake.state.got, ['zone2/setVolume?volume=40']);

  const o = await home('onkyo');
  const list = await o.call('part.find', { id: o.id });
  assert.deepEqual(list.map((z) => z.id), ['zone2']);
  await o.call('part.save', { id: o.id, parts: list });
  await until(() => o.dev('zone2').state.source === '10' && o.dev('zone2').state.volume === 20, 'the Onkyo zone');
  await o.go('zone2', { on: false });
  await o.go('zone2', { source: '11' });
  await o.go('zone2', { volume: 10 });
  await until(() => o.fake.state.got.length === 3, 'commands');
  assert.deepEqual(o.fake.state.got, ['ZPW00', 'SLZ11', 'ZVL14']);
  assert.deepEqual([o.dev('main').state.on, o.dev('main').state.volume], [false, 30]);
});

test('an activity uses the zone of its own room, without moving the cable', async () => {
  const { hub, call, rooms, id, dev } = await home('denon');
  await until(() => dev('main').meta.sources.some((s) => s.id === 'MPLAY'), 'inputs');
  await call('device.update', { id: dev('main').id, roomId: rooms.Den });
  await call('part.save', { id, parts: [{ id: 'Z2', name: 'Kitchen speakers', roomId: rooms.Kitchen }] });
  const box = { name: 'Apple TV', out: { to: dev('main').id, source: 'MPLAY' } };
  const first = (room, changes) => wiring(hub.snapshot(), box, room, changes)[0];
  assert.equal(first(rooms.Den).out.to, dev('main').id);
  assert.deepEqual(first(rooms.Kitchen).out, { to: dev('Z2').id, source: 'MPLAY' });
  assert.deepEqual(first(rooms.Kitchen).options.map((d) => d.nativeId), ['Z2'], 'only the zone that can be heard here');
  assert.ok(sameCable(hub.snapshot(), box.out, first(rooms.Kitchen).out));
  assert.ok(!sameCable(hub.snapshot(), box.out, { ...box.out, source: 'CD' }));
  assert.equal(first(rooms.Den, { thing: { to: dev('Z2').id, source: 'CD' } }).out.to, dev('main').id, 'a change made in the kitchen');
});
