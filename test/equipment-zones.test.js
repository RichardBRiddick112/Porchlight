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
  const zone = (name, at, devices = [], more = {}) => call('equipmentZone.save', { name, rooms: at && at.map((r) => rooms[r]), connIds: [], deviceIds: devices.map((n) => dev(n).id), ...more });
  const seenBy = (n) => Object.keys(rooms).filter((r) => offeredIn(hub.snapshot(), rooms[r], dev(n)));
  return { hub, call, rooms, conn, dev, zone, seenBy, owner, member };
}

test('Several equipment zones, each for its own rooms', async () => {
  const { hub, call, rooms, dev, zone, seenBy } = await makeHome();
  await call('device.update', { id: dev('appletv').id, roomId: rooms.Office });
  const closet = await zone('Media closet', ['Den', 'Kitchen'], ['receiver', 'appletv']);
  await zone('Basement rack', null, ['tv']);
  assert.deepEqual([seenBy('receiver'), seenBy('appletv'), seenBy('tv')], [['Den', 'Kitchen'], ['Den', 'Kitchen'], ['Den', 'Kitchen', 'Office']]);
  assert.deepEqual(mediaEndpoints(hub.snapshot(), rooms.Office).map((d) => d.nativeId), ['tv'], 'setting up an activity follows the zones');
  const home = hub.snapshot();
  assert.equal(placeName(home, dev('receiver')), 'Media closet');
  assert.equal(looseName(home, [dev('receiver'), dev('tv')]), 'Shared equipment');
  assert.deepEqual(home.equipmentZones.map((z) => servesWords(home, z)), ['For Den and Kitchen', 'For every room']);

  assert.match(describeHome(hub).fixed, /## Shared equipment: Media closet, for Den, Kitchen\n(- .*\n)*- .*Apple TV/, 'the voice knows which rooms it’s for');

  await call('equipmentZone.save', { ...closet, connIds: [], deviceIds: [dev('appletv').id] });
  assert.deepEqual(seenBy('receiver'), ['Den', 'Kitchen', 'Office'], 'what is unticked stays shared');
  await call('device.update', { id: dev('appletv').id, roomId: rooms.Office, shared: false, zoneId: null });
  assert.deepEqual([seenBy('appletv'), hub.data.devices[dev('appletv').id].zoneId], [['Office'], undefined], 'a room of its own ends it');
  await call('device.update', { id: dev('appletv').id, roomId: null, shared: true, zoneId: closet.id });
  assert.deepEqual(seenBy('appletv'), ['Den', 'Kitchen']);
});

test('A whole box in a zone, and a part of it that is somewhere else', async () => {
  const { hub, call, rooms, conn, dev, zone, seenBy } = await makeHome();
  await call('device.update', { id: dev('ceiling').id, roomId: rooms.Office });
  const { id } = await zone('Rack', ['Den'], [], { connIds: [conn.id] });
  assert.deepEqual([hub.snapshot().connections[0].shared, hub.snapshot().connections[0].zoneId], [true, id]);
  assert.deepEqual([seenBy('tv'), seenBy('ceiling')], [['Den'], ['Office']], 'a part keeps its own room');
  await call('device.update', { id: dev('tv').id, shared: true, zoneId: null });
  assert.equal(seenBy('tv').length, 3, 'shared by itself, so it doesn’t follow the box');
  await call('connection.share', { id: conn.id, shared: true, zoneId: null });
  assert.equal(seenBy('receiver').length, 3);
  await call('connection.share', { id: conn.id, shared: true, zoneId: id });
  await call('connection.share', { id: conn.id, shared: false });
  assert.deepEqual([seenBy('receiver'), hub.data.connections[0].zoneId], [[], undefined]);
});

test('Deleting a zone or a room', async () => {
  const { hub, call, rooms, dev, zone, seenBy } = await makeHome();
  const { id } = await zone('Rack', ['Den'], ['receiver']);
  await call('room.delete', { id: rooms.Den });
  delete rooms.Den;
  assert.deepEqual(seenBy('receiver'), [], 'not suddenly in every room');
  assert.equal(servesWords(hub.snapshot(), hub.data.equipmentZones[0]), 'No room can use it yet');
  await call('equipmentZone.delete', { id });
  assert.deepEqual([hub.data.equipmentZones, hub.data.devices[dev('receiver').id].zoneId, seenBy('receiver')], [[], undefined, ['Kitchen', 'Office']]);
});

test('A page loses what its room can no longer use', async () => {
  const { hub, call, rooms, dev, zone, member } = await makeHome();
  const closet = await zone('Closet', null, ['climate']);
  const a = await call('activity.save', { name: 'Alarm', subsystem: true, roomId: rooms.Den });
  const page = `activity:${a.id}`;
  await call('page.save', { page, items: [{ id: 'x', type: 'device', deviceId: dev('climate').id, show: 'target' }] }, member);
  assert.equal(pagesFor(hub.data, member)[page].length, 1);
  await call('equipmentZone.save', { ...closet, rooms: [rooms.Office] });
  assert.equal(pagesFor(hub.data, member)[page]?.length ?? 0, 0);
  assert.equal(hub.data.devices[dev('climate').id].zoneId, closet.id, 'only changing the rooms leaves what’s in it');
});

test('What’s wrong with a zone is explained', async () => {
  const { call, dev, zone, member } = await makeHome();
  await zone('Closet', null);
  await assert.rejects(zone('closet', null), /already have an equipment zone/);
  await assert.rejects(zone(' ', null), /name/);
  await assert.rejects(zone('Rack', []), /at least one room/);
  await assert.rejects(call('equipmentZone.save', { id: 'gone', name: 'Rack' }), /isn't here any more/);
  await assert.rejects(call('device.update', { id: dev('tv').id, shared: true, zoneId: 'gone' }), /isn't here any more/);
  for (const what of ['save', 'delete']) await assert.rejects(call(`equipmentZone.${what}`, { name: 'Mine' }, member), /Only the owner/);
});
