process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { bulb, someNetwork, thermometer, zigbeeStick } from './fake-zigbee.js';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { homeHost } = await import('../server/lib/net.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
// There can only be one stick at a time, so each test puts its own away.
afterEach(async () => { for (const c of open.splice(0).reverse()) await c(); });
const owner = { name: 'Alex', role: 'owner' };

async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
function app(data = emptyData()) {
  const hub = new Hub({ store: { data, save() {} }, drivers });
  const api = createApi(hub, { homeHost });
  open.push(() => hub.stop());
  const call = (name, args, user = owner) => api.call(name, args, user);
  const works = (id) => until(() => hub.runtime.get(id)?.status === 'ok', 'the network');
  return { hub, call, works, about: (id) => call('network.about', { id }) };
}
const settle = () => new Promise((r) => { setTimeout(r, 50); });

test('creates a network, adds devices, controls them, and picks up again after a restart', async () => {
  const stick = await zigbeeStick();
  open.push(() => stick.unplug());
  const { hub, call, works, about } = app();
  const first = await call('connection.add', { type: 'smlight', config: { path: stick.path } });
  assert.match(first.ask.title, /Create your Zigbee network/);
  assert.equal(stick.network, null, 'nothing changes before someone chose');
  await assert.rejects(call('connection.add', { type: 'smlight', config: { path: stick.path, channel: '12' } }), /choose a channel/);
  await call('connection.add', { type: 'smlight', config: { path: stick.path, channel: '25' } });
  const [conn] = hub.data.connections;
  assert.deepEqual([stick.network.channel, stick.formed, conn.uid], [25, 1, stick.id]);
  await works(conn.id);
  assert.equal(stick.formed, 1, 'the network is made once');
  const shown = JSON.stringify([hub.snapshot(owner), await about(conn.id), await call('connection.config', { id: conn.id })]);
  assert.equal(shown.includes(JSON.stringify(conn.config.network.networkKey)) || shown.includes('networkKey') || shown.includes('backup'), false, 'the secret key stays on the server');
  await assert.rejects(call('connection.add', { type: 'smlight', config: { path: stick.path } }), /already using a Zigbee stick/);
  await assert.rejects(call('network.open', { id: conn.id, seconds: 60 }, { name: 'Kim', role: 'member' }), /owner/i);

  const lamp = bulb();
  assert.equal(stick.join(lamp), false, 'strangers stay out');
  await call('network.open', { id: conn.id, seconds: 120 });
  assert.ok((await about(conn.id)).seconds > 100);
  assert.ok(stick.join(lamp));
  const ready = (id) => until(async () => (await about(conn.id)).devices.find((d) => d.id === id && d.state === 'ready'), id);
  assert.deepEqual((await ready(lamp.id)).parts, [lamp.id]);
  const light = hub.devices().find((d) => d.nativeId === lamp.id);
  assert.deepEqual([light.name, light.kind, light.caps], ['IKEA light', 'light', ['on', 'brightness']]);
  const second = bulb('0x000d6f0000000012');
  stick.join(second);
  await ready(second.id);
  assert.equal(hub.devices().find((d) => d.nativeId === second.id).name, 'IKEA light 2');
  const sensor = thermometer();
  stick.join(sensor);
  await ready(sensor.id);
  const inRoom = hub.devices().find((d) => d.nativeId === sensor.id);
  await until(() => hub.device(inRoom.id).state.humidity === 45, 'the readings');
  assert.deepEqual([hub.device(inRoom.id).state.temperature, hub.device(inRoom.id).state.battery], [21.5, 90]);
  // Out of reach halfway, and then closer.
  const far = Object.assign(bulb('0x000d6f0000000013'), { off: true });
  stick.join(far);
  await until(async () => (await about(conn.id)).devices.find((d) => d.id === far.id && d.state === 'failed'), 'giving up on the far one');
  await assert.rejects(call('network.retry', { id: conn.id, deviceId: far.id }), /didn’t answer/);
  far.off = false;
  await call('network.retry', { id: conn.id, deviceId: far.id });
  await ready(far.id);
  await call('network.remove', { id: conn.id, deviceId: far.id });
  await call('network.open', { id: conn.id, seconds: 0 });
  assert.equal(stick.open, 0);

  const den = await call('room.save', { name: 'Den' });
  await call('device.update', { id: light.id, roomId: den.id, name: 'Reading lamp' });
  await call('device.command', { id: light.id, set: { brightness: 50 } });
  await until(() => hub.device(light.id).state.brightness === 50 && hub.device(light.id).state.on, 'the light');
  assert.equal(lamp.got.at(-1).level, 127);
  await call('device.command', { id: light.id, set: { on: false } });
  assert.equal(lamp.got.at(-1).command, 'off');
  stick.report(sensor, 'msTemperatureMeasurement', { measuredValue: 2300 });
  await until(() => hub.device(inRoom.id).state.temperature === 23, 'the new temperature');

  await hub.stop();
  const again = app(JSON.parse(JSON.stringify(hub.data))); // the way it's on disk
  again.hub.start();
  await again.works(conn.id);
  assert.equal(stick.formed, 1, 'the same network goes on');
  const lampNow = again.hub.device(light.id);
  assert.deepEqual([lampNow.name, lampNow.roomId, again.hub.device(inRoom.id).state.temperature], ['Reading lamp', den.id, 23]);
  await again.call('device.command', { id: light.id, set: { on: true } });
  assert.equal(lamp.got.at(-1).command, 'on');

  stick.leave(second);
  await until(async () => (await again.about(conn.id)).devices.some((d) => d.id === second.id && d.state === 'gone'), 'the one that left');
  assert.equal(again.hub.devices().find((d) => d.nativeId === second.id).online, false);
  for (const id of [second.id, lamp.id]) await again.call('network.remove', { id: conn.id, deviceId: id });
  await settle();
  assert.deepEqual([stick.devices.map((d) => d.id), again.hub.devices().map((d) => d.nativeId)], [[sensor.id], [sensor.id]]);

  // A new stick takes over the network of a broken one.
  await stick.unplug();
  await until(() => again.hub.runtime.get(conn.id).status !== 'ok' || again.hub.devices().every((d) => !d.online), 'noticing that it’s unplugged');
  await assert.rejects(again.call('network.open', { id: conn.id, seconds: 60 }), /isn't connected|isn’t connected/);
  const spare = await zigbeeStick({ id: '0x00124b0000000002' });
  open.push(() => spare.unplug());
  await again.call('connection.configure', { id: conn.id, values: { path: spare.path } });
  await again.works(conn.id);
  assert.deepEqual([spare.network.panID, spare.network.networkKey, spare.formed], [stick.network.panID, stick.network.networkKey, 1]);
  assert.deepEqual(again.hub.devices().map((d) => d.name), ['SONOFF thermometer']);
});

test('keeps a network that’s already there, and never erases one without asking', async () => {
  const before = someNetwork(20);
  const stick = await zigbeeStick({ id: '0x00124b0000000003', network: structuredClone(before) });
  open.push(() => stick.unplug());
  const { hub, call, works } = app();
  const first = await call('connection.add', { type: 'smlight', config: { path: stick.path } });
  assert.match(first.ask.title, /already has/);
  const add = (values) => call('connection.add', { type: 'smlight', config: { path: stick.path, channel: '15', ...values } });
  await assert.rejects(add({}), /choose what to do/);
  await assert.rejects(add({ start: 'keep', database: ['{"not":"it"}'] }), /isn’t the right file/);
  assert.deepEqual(stick.network, before);
  const lamp = Object.assign(bulb(), { address: 0x2222, got: [] });
  stick.devices.push(lamp);
  const row = (id, type, ieeeAddr, nwkAddr, more) => JSON.stringify({ id, type, ieeeAddr, nwkAddr, ...more });
  const end = (clusters) => ({ 1: { profId: 260, epId: 1, devId: 256, inClusterList: clusters, outClusterList: [], clusters: {}, binds: [], configuredReportings: [], meta: {} } });
  const database = [
    row(1, 'Coordinator', stick.id, 0, { manufId: 0, epList: [1], endpoints: end([]), interviewCompleted: true, meta: {} }),
    row(2, 'Router', lamp.id, lamp.address, { manufId: 4476, manufName: 'IKEA of Sweden', powerSource: 'Mains (single phase)', modelId: 'TRADFRI bulb E27 W opal 1000lm', epList: [1], endpoints: end([0, 3, 4, 5, 6, 8]), interviewCompleted: true, meta: {} }),
  ].join('\n');
  await add({ start: 'keep', database: [database] });
  const [conn] = hub.data.connections;
  await works(conn.id);
  assert.deepEqual(stick.network, before);
  const [light] = hub.devices();
  assert.equal(light.name, 'IKEA light');
  await call('device.command', { id: light.id, set: { on: true } });
  assert.equal(lamp.got.at(-1).command, 'on');

  // Someone else's network turned up on the stick.
  const other = someNetwork(11);
  await stick.unplug();
  stick.network = structuredClone(other);
  await stick.plug();
  await until(() => /different Zigbee network/.test(hub.runtime.get(conn.id).message), 'the warning');
  assert.deepEqual(stick.network, other);
  await hub.removeConnection(conn.id);
  await add({ start: 'new' });
  assert.notDeepEqual(stick.network.networkKey, other.networkKey);
  assert.equal(stick.network.channel, 15);
});

test('says in plain words what’s wrong with a stick', async () => {
  const { call } = app();
  const add = (path) => call('connection.add', { type: 'smlight', config: { path } });
  await assert.rejects(add('/dev/ttyUSB97'), /isn’t there/);
  await assert.rejects(add('../../etc/passwd'), /doesn’t look right/);
  await assert.rejects(add('tcp://8.8.8.8:1234'), /not on your home network/);
  await assert.rejects(add('tcp://127.0.0.1:1'), /isn’t there/);
});
