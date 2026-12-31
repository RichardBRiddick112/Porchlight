import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, drivers, emptyHome, host, refuses, until } from './helpers.js';
import * as fakes from './fake-rti.js';

const { createApi } = await import('../server/core/api.js');
const { wiring } = await import('../web/src/endpoints.js');
after(closeAll);
const owner = { name: 'Alex', role: 'owner' };

/** A connected box with its first two parts in rooms of their own. */
async function withRooms(type, fake, extra) {
  const hub = emptyHome(fake);
  const api = createApi(hub, {});
  const call = (name, args) => api.call(name, args, owner);
  const rooms = [];
  for (const name of ['Den', 'Patio', 'Bar']) rooms.push((await call('room.save', { name })).id);
  const conn = await hub.addConnection(type, { host, port: fake.port, webPort: fake.webPort, ...extra });
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'the connection');
  await call('part.save', { id: conn.id, parts: rooms.map((roomId, i) => ({ id: String(i + 1), name: `Part ${i + 1}`, roomId })) });
  const dev = (id) => hub.devices().find((d) => d.nativeId === id);
  return { hub, call, conn, rooms, dev, go: (id, set) => hub.command(dev(id).id, set) };
}

test('RTI AD-8x: every zone has its own source and volume', async () => {
  const fake = await fakes.amplifier();
  const s = fake.state;
  const { dev, go, call, conn, rooms } = await withRooms('rti', fake, { inputs: 'Sonos, TV' });
  assert.deepEqual([conn.uid, conn.name, dev('1').model, dev('2').roomId], ['00:1c:7e:00:00:01', 'RTI AD-8x', 'RTI AD-8x, zone 1', rooms[1]]);
  assert.deepEqual(dev('1').meta.sources.map((x) => x.name), ['Sonos', 'TV', 'Source 3', 'Source 4', 'Source 5', 'Source 6', 'Source 7', 'Source 8']);
  assert.equal((await call('part.find', { id: conn.id })).length, 8);
  await until(() => dev('2').state.source === '2', 'the zones');
  assert.deepEqual([dev('1').state.on, dev('1').state.volume], [false, 47]);

  await go('1', { source: '2' });
  assert.deepEqual([s.got, dev('1').state.on, dev('1').state.source, s.zones[1].on], [['*ZN01PWR01', '*ZN01SRC02'], true, '2', false], 'turns on first, and leaves the other room alone');
  s.got = [];
  await go('1', { volume: 50 });
  assert.deepEqual([s.got, dev('1').state.volume], [['*ZN01VOL38'], 50], 'the slider stays where someone put it');
  await go('1', { volume: 0 });
  await go('1', { volume: 100 });
  assert.deepEqual(s.got.slice(1), ['*ZN01VOL75', '*ZN01VOL00']);
  await go('1', { muted: true });
  assert.equal(dev('1').state.muted, true);
  await go('2', { on: true });
  s.got = [];
  await go('1', { on: false });
  assert.deepEqual([s.got, dev('1').state.on, dev('2').state.on], [['*ZN01PWR00'], false, true]);
  await go('2', { key: 'alloff' });
  assert.equal(dev('2').state.on, false);
});

test('RTI AD-8x: only the last position of a slider, bass and treble, and commands of your own', async () => {
  const fake = await fakes.amplifier();
  const s = fake.state;
  const { dev, go } = await withRooms('rti', fake);
  await go('1', { on: true });
  s.got = [];
  await Promise.all([10, 20, 30, 40].map((volume) => go('1', { volume })));
  assert.ok(s.got.length < 4, s.got.join());
  assert.deepEqual([s.got.at(-1), dev('1').state.volume], ['*ZN01VOL45', 40]);
  s.got = [];
  await go('1', { key: 'bass:-2' });
  await go('1', { key: 'bass:-2' });
  await go('1', { key: 'treble:2' });
  assert.deepEqual(s.got, ['*ZN01BAS22', '*ZN01BAS24', '*ZN01TRB02'], 'counts on while the amplifier is still busy');
  await go('1', { raw: '*ZN01VOLUP' });
  assert.equal(s.zones[0].step, 44);
  await assert.rejects(go('1', { raw: 'Nonsense' }), /didn’t accept that command/);
  s.deaf = true;
  await assert.rejects(go('1', { source: '5' }), /didn’t do that/, 'never says it worked when it didn’t');
});

test('RTI AD-4x: found by its web page, and one app at a time', async () => {
  const fake = await fakes.amplifier({ zones: 4 });
  const found = await drivers.rti.probe({ host, port: fake.webPort });
  assert.deepEqual([found.name, found.uid], ['RTI AD-4x', '00:1c:7e:00:00:01']);
  const { hub, conn, dev, go } = await withRooms('rti', fake);
  assert.equal(dev('1').meta.sources.length, 4);
  await assert.rejects(hub.addConnection('rti', { host, port: fake.port, webPort: fake.webPort }), /only listens to one app at a time/);
  fake.drop();
  await new Promise((r) => { setTimeout(r, 50); });
  await go('1', { on: true });
  assert.equal(hub.runtime.get(conn.id).status, 'ok', 'comes back by itself');

  const plain = await fakes.amplifier({ zones: 4, web: false });
  assert.equal(await drivers.rti.probe({ host, port: plain.webPort }), null);
  assert.equal((await withRooms('rti', plain)).dev('1').model, 'RTI AD-4x, zone 1', 'counts the zones when its page says nothing');
  await refuses('rti', await fakes.vip({ other: true }), /No RTI AD-4x or AD-8x answered/, { webPort: plain.webPort });
});

test('RTI VIP: any source on any TV', async () => {
  const fake = await fakes.vip();
  const s = fake.state;
  const { hub, dev, go, call, conn, rooms } = await withRooms('rti-vip', fake, { inputs: 'Apple TV, Cable box' });
  assert.equal(conn.uid, '34:d0:b8:20:4e:19');
  assert.deepEqual((await call('part.find', { id: conn.id })).map((p) => p.id), ['1', '2', '3']);
  assert.deepEqual([dev('1').meta.sources.map((x) => x.name), dev('1').state.source, dev('2').state.source], [['Apple TV', 'Cable box', 'Input 3'], '1', '2']);
  await go('1', { source: '3' });
  assert.deepEqual([s.got, dev('1').state.source, dev('2').state.source], [['OUT001FR003'], '3', '2']);
  await go('1', { raw: 'OUT001STRETCHON' });
  await assert.rejects(go('1', { raw: 'Nonsense' }), /didn’t accept that command/);
  await assert.rejects(go('3', { source: '2' }), /part of a video wall/);
  s.off.add('2');
  await assert.rejects(go('2', { source: '1' }), /box at this TV doesn’t answer/);
  const to = (room) => wiring(hub.snapshot(), { name: 'Apple TV', out: { to: dev('1').id, source: '1' } }, room)[0].out.to;
  assert.deepEqual([to(rooms[0]), to(rooms[1])], [dev('1').id, dev('2').id], 'an activity goes through the output of its own room');
});

test('RTI VIP: says what’s wrong when it can’t connect', async () => {
  await refuses('rti-vip', await fakes.vip({ empty: true }), /no inputs or outputs yet/);
  await refuses('rti-vip', await fakes.vip({ other: true }), /No RTI VIP-UHD-CTRL answered/);
});
