import { closeAll, emptyHome } from './helpers.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { createApi } = await import('../server/core/api.js');
const { activitiesFor, pagesFor } = await import('../server/core/pages.js');
after(closeAll);

const owner = { id: 'u1', name: 'Alex', role: 'owner' };
const bell = (nativeId = 'main', name = 'Side gate', more = {}) => ({ nativeId, name, kind: 'camera', caps: [], meta: { doorbell: true }, ...more });

/** A home with two rooms, and a pretend brand that has whatever devices a test gives it. */
async function start() {
  const hub = emptyHome({ close() {} });
  let ctx;
  const type = 'pretend';
  hub.drivers = { ...hub.drivers, [type]: { type, name: 'Pretend', fields: [], setup: async (config) => ({ name: 'Pretend', config }), connect: (c) => { ctx = c; return { close() {} }; } } };
  hub.data.users.push(owner);
  const api = createApi(hub, {});
  const call = (name, args) => api.call(name, args, owner);
  const [hall, garden] = [await call('room.save', { name: 'Hall' }), await call('room.save', { name: 'Garden' })];
  const add = async (...devices) => { const conn = await hub.addConnection(type, {}); ctx.ok(); ctx.setDevices(devices); return devices.map((d) => `${conn.id}:${d.nativeId}`); };
  return { hub, call, hall, garden, add, tell: (...args) => ctx.setState(...args), list: () => hub.data.activities.map((a) => [a.name, a.roomId, a.deviceIds]) };
}

test('a doorbell gets Entry by itself with its first room, and only once', async () => {
  const { hub, call, hall, garden, add, list } = await start();
  const [id, lock] = await add(bell(), { nativeId: 'switch-1', name: 'Side gate lock', kind: 'lock', caps: ['locked'] });
  assert.deepEqual(list(), [], 'not without a room');
  await call('device.update', { id: lock, roomId: hall.id });
  assert.deepEqual(list(), [], 'not for its lock');
  await call('device.update', { id, name: 'Front gate', roomId: hall.id });
  assert.deepEqual(list(), [['Entry', hall.id, [id]]]);
  const [entry] = hub.data.activities;
  assert.deepEqual([entry.icon, entry.subsystem, entry.controlId, entry.steps], ['entry', true, id, []]);
  await call('activity.save', { ...entry, name: 'Gate' }); // it's an ordinary activity
  await call('device.update', { id, roomId: garden.id });
  assert.deepEqual(list(), [['Gate', garden.id, [id]]], 'it goes along to another room');
  await call('activity.delete', { id: entry.id });
  await call('device.update', { id, roomId: null });
  await call('device.update', { id, roomId: hall.id });
  assert.deepEqual(list(), [], 'and stays deleted');
});

test('Entry stays where it is once the owner put something on it', async () => {
  const { hub, call, hall, garden, add, list } = await start();
  const [id, lamp] = await add(bell(), { nativeId: 'lamp', name: 'Porch light', kind: 'light', caps: ['on'] });
  await call('room.save', { ...hall, deviceIds: [id, lamp] }); // from the room's own list
  assert.deepEqual(list(), [['Entry', hall.id, [id]]]);
  await call('activity.items', { id: hub.data.activities[0].id, items: [{ id: 'lamp', type: 'device', deviceId: lamp, show: 'power' }] });
  assert.equal(hub.data.activities[0].items.length, 1);
  await call('device.update', { id, roomId: garden.id });
  assert.deepEqual(list(), [['Entry', hall.id, [id]]]);
});

test('Entry is for anything with a bell, whichever way it gets a room', async () => {
  const { hub, call, hall, garden, add, tell, list } = await start();
  const [hinted, second, plain, later] = await add(bell('a', 'Front door', { roomHint: 'Hall' }), bell('b', 'Back door'), bell('c', 'Driveway', { meta: {} }), bell('d', 'Shed', { meta: {} }));
  assert.deepEqual(list(), [['Entry', hall.id, [hinted]]], 'the brand said the room');
  await call('device.update', { id: second, roomId: hall.id });
  await call('device.update', { id: plain, roomId: hall.id });
  assert.deepEqual(list().slice(1), [['Back door', hall.id, [second]]], 'a second one has its own name, and an ordinary camera gets nothing');
  tell('d', { visitor: false });
  await call('device.update', { id: later, roomId: garden.id });
  assert.deepEqual(list().at(-1), ['Entry', garden.id, [later]], 'a camera that told it can ring');

  const before = hub.data.activities.length;
  await hub.removeConnection(hub.data.connections[0].id);
  const [again] = await add(bell('a', 'Front door', { roomHint: 'Hall' }));
  assert.equal(hub.data.activities.length, before);
  assert.deepEqual(list()[0], ['Entry', hall.id, [again]], 'added again, it’s back on its own page');
});

test('an update never adds Entry for a doorbell that already had a room', async () => {
  const { hub, call, hall, garden, add, list } = await start();
  const [id] = await add(bell());
  hub.data.devices[id].roomId = hall.id; // from before
  await call('device.update', { id, name: 'Gate' });
  await call('device.update', { id, roomId: garden.id });
  assert.deepEqual(list(), []);
});

test('the locks of a doorbell can be on its own page, whichever room they are in', async () => {
  const { hub, call, hall, garden, add } = await start();
  const [id, gate, side] = await add(bell(), ...['1', '2'].map((n) => ({ nativeId: `switch-${n}`, name: `Lock ${n}`, kind: 'lock', caps: ['locked'] })));
  const [other] = await add({ nativeId: 'other', name: 'Shed lock', kind: 'lock', caps: ['locked'] });
  await call('device.update', { id, roomId: hall.id });
  await call('device.update', { id: side, roomId: garden.id });
  const [entry] = hub.data.activities;
  assert.equal(entry.items, undefined, 'it starts without them');
  const lock = (deviceId, n) => ({ id: `l${n}`, type: 'device', deviceId, show: 'lock' });
  const items = [lock(gate, 1), lock(side, 2), lock(other, 3)];
  await call('activity.items', { id: entry.id, items });
  const ids = (list) => list.map((i) => i.deviceId);
  assert.deepEqual(ids(entry.items), [gate, side], 'not the lock of something else in another room');
  assert.deepEqual(ids(activitiesFor(hub.data)[0].items), [gate, side], 'and the screen gets them');
  await call('page.save', { page: `activity:${entry.id}`, items });
  assert.deepEqual(ids(pagesFor(hub.data, hub.data.users[0])[`activity:${entry.id}`]), [gate, side], 'also in someone’s own widgets bar');
  // A button still can't unlock.
  await assert.rejects(call('activity.items', { id: entry.id, items: [{ id: 'b', type: 'button', name: 'In', steps: [{ type: 'device', deviceId: gate, set: { locked: false } }] }] }), /unlock/);
});
