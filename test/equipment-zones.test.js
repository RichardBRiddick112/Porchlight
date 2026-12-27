import './helpers.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { describeHome } = await import('../server/core/home-guide.js');
const { offeredIn, pagesFor } = await import('../server/core/pages.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { mediaEndpoints } = await import('../web/src/endpoints.js');
const { looseName, placeName, servesWords } = await import('../web/src/words.js');
const open = [];
after(async () => { for (const c of open) await c(); });

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  const owner = { id: 'o', name: 'Alex', role: 'owner' };
  const member = { id: 'm', name: 'Sam', role: 'member' };
  const call = (name, args, user = owner) => api.call(name, args, user);
  const rooms = {};
  for (const name of ['Den', 'Kitchen', 'Office']) rooms[name] = (await call('room.save', { name })).id;
  const conn = await hub.addConnection('demo', {});
  for (const d of hub.devices()) await call('device.update', { id: d.id, roomId: null });
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  const zone = (name, devices = [], more = {}) => call('equipmentZone.save', { name, connIds: [], deviceIds: devices.map((n) => dev(n).id), ...more });
  const only = (n, ...at) => call('device.update', { id: dev(n).id, rooms: at.length ? at.map((r) => rooms[r]) : null });
  const seenBy = (n) => Object.keys(rooms).filter((r) => offeredIn(hub.snapshot(), rooms[r], dev(n)));
  return { hub, call, rooms, conn, dev, zone, only, seenBy, owner, member };
}

test('Several equipment zones, and the rooms are up to each device', async () => {
  const { hub, call, rooms, dev, zone, only, seenBy } = await makeHome();
  await call('device.update', { id: dev('appletv').id, roomId: rooms.Office });
  const closet = await zone('Media closet', ['receiver', 'appletv']);
  await zone('Basement rack', ['tv']);
  assert.equal(seenBy('appletv').length, 3, 'every room, until someone chooses');
  await only('appletv', 'Den', 'Kitchen');
  assert.deepEqual([seenBy('appletv'), seenBy('receiver')], [['Den', 'Kitchen'], ['Den', 'Kitchen', 'Office']], 'in the same zone, but for other rooms');
  assert.ok(!mediaEndpoints(hub.snapshot(), rooms.Office).some((d) => d.nativeId === 'appletv'), 'setting up an activity follows it');
  const home = hub.snapshot();
  assert.equal(placeName(home, dev('appletv')), 'Media closet');
  assert.equal(looseName(home, [dev('receiver'), dev('tv')]), 'Shared equipment');
  assert.deepEqual([servesWords(home, dev('appletv')), servesWords(home, dev('receiver'))], ['For Den and Kitchen', 'Every room can use it']);
  assert.match(describeHome(hub).fixed, /## Shared equipment: Media closet\n(- .*\n)*- .*Apple TV.* For Den, Kitchen\./, 'the voice knows which rooms it’s for');

  await call('equipmentZone.save', { ...closet, connIds: [], deviceIds: [] });
  assert.deepEqual([seenBy('appletv'), placeName(hub.snapshot(), dev('appletv'))], [['Den', 'Kitchen'], 'Shared by some rooms'], 'what is unticked keeps its rooms');
  await only('appletv');
  assert.equal(seenBy('appletv').length, 3);
  await only('appletv', 'Den');
  await call('device.update', { id: dev('appletv').id, roomId: rooms.Office });
  const { shared, zoneId, rooms: left } = hub.data.devices[dev('appletv').id];
  assert.deepEqual([seenBy('appletv'), shared, zoneId, left], [['Office'], undefined, undefined, undefined], 'a room of its own ends sharing');
});

test('The parts of a box in a zone each have their own rooms', async () => {
  const { hub, call, rooms, conn, dev, zone, only, seenBy } = await makeHome();
  await call('device.update', { id: dev('ceiling').id, roomId: rooms.Office });
  const { id } = await zone('Rack', [], { connIds: [conn.id] });
  assert.deepEqual([hub.snapshot().connections[0].shared, hub.snapshot().connections[0].zoneId], [true, id]);
  await only('tv', 'Den');
  assert.deepEqual([seenBy('tv'), seenBy('receiver').length, seenBy('ceiling')], [['Den'], 3, ['Office']]);
  await call('device.update', { id: dev('ceiling').id, roomId: null, rooms: [rooms.Den, rooms.Office] });
  assert.deepEqual(seenBy('ceiling'), ['Den', 'Office'], 'from one room to several');
  await call('device.update', { id: dev('ceiling').id, name: 'Big light', shared: false, zoneId: null, roomId: null });
  assert.deepEqual(seenBy('ceiling'), ['Den', 'Office'], 'saving something else keeps them');
  await call('connection.share', { id: conn.id, shared: true, zoneId: null });
  assert.deepEqual(seenBy('tv'), ['Den'], 'also outside a zone');
  await call('connection.share', { id: conn.id, shared: false });
  assert.deepEqual([seenBy('receiver'), seenBy('tv'), hub.data.devices[dev('tv').id].rooms], [[], [], undefined]);
});

test('Deleting a zone or a room', async () => {
  const { hub, call, rooms, dev, zone, only, seenBy } = await makeHome();
  const { id } = await zone('Rack', ['receiver']);
  await only('receiver', 'Den');
  await call('equipmentZone.delete', { id });
  assert.deepEqual([hub.data.equipmentZones, hub.data.devices[dev('receiver').id].zoneId, seenBy('receiver')], [[], undefined, ['Den']]);
  await call('room.delete', { id: rooms.Den });
  delete rooms.Den;
  assert.deepEqual(seenBy('receiver'), [], 'not suddenly in every room');
  assert.equal(servesWords(hub.snapshot(), dev('receiver')), 'No room can use it yet');
});

test('A page loses what its room can no longer use', async () => {
  const { hub, call, rooms, dev, zone, only, member } = await makeHome();
  await zone('Closet', ['climate']);
  const a = await call('activity.save', { name: 'Alarm', subsystem: true, roomId: rooms.Den });
  const page = `activity:${a.id}`;
  await call('page.save', { page, items: [{ id: 'x', type: 'device', deviceId: dev('climate').id, show: 'target' }] }, member);
  assert.equal(pagesFor(hub.data, member)[page].length, 1);
  await only('climate', 'Office');
  assert.equal(pagesFor(hub.data, member)[page]?.length ?? 0, 0);
});

test('What’s wrong with a zone or its rooms is explained', async () => {
  const { call, dev, zone, member } = await makeHome();
  await zone('Closet', ['tv']);
  await assert.rejects(zone('closet'), /already have an equipment zone/);
  await assert.rejects(zone(' '), /name/);
  await assert.rejects(call('device.update', { id: dev('tv').id, rooms: [] }), /at least one room/);
  await assert.rejects(call('equipmentZone.save', { id: 'gone', name: 'Rack' }), /isn't here any more/);
  await assert.rejects(call('device.update', { id: dev('tv').id, shared: true, zoneId: 'gone' }), /isn't here any more/);
  for (const what of ['save', 'delete']) await assert.rejects(call(`equipmentZone.${what}`, { name: 'Mine' }, member), /Only the owner/);
});
