import { closeAll, emptyHome } from './helpers.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { createApi } = await import('../server/core/api.js');
after(closeAll);

const owner = { id: 'u1', name: 'Alex', role: 'owner' };
const member = { id: 'u2', name: 'Sam', role: 'member' };
const eye = (nativeId, name, meta = {}) => ({ nativeId, name, kind: 'camera', caps: [], meta });

async function start() {
  const hub = emptyHome({ close() {} });
  let ctx;
  hub.drivers = { ...hub.drivers, pretend: { type: 'pretend', name: 'Pretend', fields: [], setup: async (config) => ({ name: 'Pretend', config }), connect: (c) => { ctx = c; return { close() {} }; } } };
  hub.data.users.push(owner, member);
  const api = createApi(hub, {});
  const call = (name, args, who = owner) => api.call(name, args, who);
  const conn = await hub.addConnection('pretend', {});
  ctx.ok();
  const add = (...devices) => { ctx.setDevices(devices); return devices.map((d) => `${conn.id}:${d.nativeId}`); };
  return { hub, call, add, all: () => hub.data.activities };
}

test('any camera or doorbell, from any room, can be in the Security camera activity', async () => {
  const { call, add, all } = await start();
  const [drive, bell, lamp] = add(eye('a', 'Driveway'), eye('b', 'Front door', { doorbell: true }), { nativeId: 'c', name: 'Lamp', kind: 'light', caps: ['on'] });
  await assert.rejects(call('activity.camera', { deviceId: drive, on: true }), /Add a room first/);
  const [garden, hall] = [await call('room.save', { name: 'Garden' }), await call('room.save', { name: 'Hall' })];
  await call('device.update', { id: drive, roomId: garden.id });
  await call('device.update', { id: bell, roomId: hall.id });
  await call('activity.camera', { deviceId: drive, on: true }); // the home had none yet
  const security = () => all().find((a) => a.name === 'Security camera');
  assert.deepEqual([security().roomId, security().icon, security().subsystem, security().deviceIds], [garden.id, 'camera', true, [drive]]);
  const { id } = security();
  await call('activity.camera', { deviceId: bell, id, on: true });
  await call('activity.camera', { deviceId: bell, id, on: true });
  assert.deepEqual(security().deviceIds, [drive, bell], 'once');
  assert.deepEqual(all().find((a) => a.name === 'Entry').deviceIds, [bell], 'and it keeps its Entry');
  await call('activity.camera', { deviceId: drive, id, on: false });
  assert.deepEqual([security().deviceIds, security().controlId, security().endpoint], [[bell], bell, { deviceId: bell }]);
  await call('activity.camera', { deviceId: bell, id, on: false });
  assert.deepEqual([security().deviceIds, security().controlId, security().endpoint], [[], null, null]);
  await call('activity.camera', { deviceId: drive, id, on: true });
  assert.deepEqual(security().deviceIds, [drive], 'an empty one can be filled again');
  await assert.rejects(call('activity.camera', { deviceId: lamp, id, on: true }), /isn’t a camera/);
  await assert.rejects(call('activity.camera', { deviceId: bell, id, on: true }, member), /Only the owner/);
});

test('only activities that show cameras take one', async () => {
  const { hub, call, add } = await start();
  const [cam, lamp] = add(eye('a', 'Driveway'), { nativeId: 'c', name: 'Lamp', kind: 'light', caps: ['on'] });
  const room = await call('room.save', { name: 'Hall' });
  const a = await call('activity.save', { name: 'Read', icon: 'sofa', roomId: room.id, deviceIds: [lamp], steps: [{ type: 'device', deviceId: lamp, set: { on: true } }] });
  await assert.rejects(call('activity.camera', { deviceId: cam, id: a.id, on: true }), /doesn’t show cameras/);
  assert.deepEqual(hub.data.activities[0].deviceIds, [lamp]);
});

test('a doorbell among the security cameras still gets its Entry with its first room', async () => {
  const { call, add, all } = await start();
  const [bell] = add(eye('b', 'Front door', { doorbell: true }));
  const hall = await call('room.save', { name: 'Hall' });
  await call('activity.camera', { deviceId: bell, on: true });
  await call('device.update', { id: bell, roomId: hall.id });
  assert.deepEqual(all().map((a) => a.name), ['Security camera', 'Entry']);
});

test('a camera can be left out of the Security page, and nothing else can', async () => {
  const { hub, call, add } = await start();
  const [cam, lock] = add(eye('a', 'Driveway'), { nativeId: 'l', name: 'Lock', kind: 'lock', caps: ['locked'] });
  assert.equal(hub.device(cam).offSecurity, undefined);
  for (const id of [cam, lock]) await call('device.update', { id, offSecurity: true });
  assert.deepEqual([cam, lock].map((id) => hub.device(id).offSecurity), [true, undefined]);
  await call('device.update', { id: cam, name: 'Drive' });
  assert.equal(hub.device(cam).offSecurity, true, 'another change leaves it alone');
  await call('device.update', { id: cam, offSecurity: false });
  assert.equal(hub.device(cam).offSecurity, undefined);
});
