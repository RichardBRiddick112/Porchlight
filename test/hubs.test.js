import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, emptyHome, home, host, refuses, until } from './helpers.js';
import * as fakes from './fake-hubs.js';

const { createApi } = await import('../server/core/api.js');
const { fromBroadlink, toBroadlink } = await import('../integrations/broadlink.js');

after(closeAll);

test('HomeKit: the code on the accessory, and everything behind a bridge', async () => {
  const fake = await fakes.homekit();
  const hub = emptyHome(fake);
  const dev = (name) => hub.devices().find((d) => d.name === name);
  const go = (name, set) => hub.command(dev(name).id, set);
  const config = { host, findPort: fake.findPort };
  assert.match((await hub.addConnection('homekit', config)).ask.text, /8 digits/);
  await assert.rejects(hub.addConnection('homekit', { ...config, pin: '00000000' }), /didn’t match/);
  await hub.addConnection('homekit', config);
  const conn = await hub.addConnection('homekit', { ...config, pin: '123-45-678' });
  await until(() => dev('Hall')?.state.humidity === 51 && dev('Hall').online, 'the bridge');
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind]), [['Strip Left', 'switch'], ['Strip Right', 'switch'], ['Lamp', 'light'], ['Garage', 'cover'], ['Front door', 'lock'], ['Shade', 'cover'], ['Hall', 'sensor']]);
  assert.deepEqual([dev('Strip Right').state.on, dev('Lamp').state.ct, dev('Garage').state.position, dev('Front door').state.locked, dev('Front door').state.battery, dev('Shade').state.position], [true, 4000, 0, true, 44, 30]);
  assert.deepEqual([dev('Hall').state.temperature, dev('Hall').state.leak], [20.4, false]);
  await go('Strip Left', { on: true });
  await go('Lamp', { brightness: 25 });
  await go('Lamp', { ct: 2700 });
  await go('Shade', { position: 80 });
  await go('Shade', { move: 'stop' });
  await go('Garage', { move: 'open' });
  await go('Front door', { locked: false });
  assert.deepEqual(fake.state.puts, [[101, true], [121, true], [122, 25], [121, true], [123, 370], [162, 80], [162, 30], [132, 0], [142, 0]]);
  fake.change(4, 131, 2);
  await until(() => dev('Garage').state.position === 50, 'the door on its way');
  await hub.removeConnection(conn.id);
  await until(() => !fake.state.paired, 'the accessory to be free again');
});

test('Broadlink: older and newer ones send and learn infrared', async () => {
  await refuses('broadlink', await fakes.broadlink({ locked: true }), /Lock device/);
  await refuses('broadlink', await fakes.broadlink({ type: 0x2711 }), /no infrared remote/);
  for (const type of [0x51da, 0x2737]) {
    const fake = await fakes.broadlink({ type });
    const hub = emptyHome(fake);
    const api = createApi(hub, { codes: {} });
    const owner = { id: 'o', name: 'O', role: 'owner' };
    const call = (name, args) => api.call(name, args, owner);
    const { id, name } = await hub.addConnection('broadlink', { host, port: fake.port });
    assert.equal(name, 'Den remote');
    await until(() => hub.runtime.get(id).status === 'ok', 'the Broadlink');
    const room = await call('room.save', { name: 'Den' });
    const { id: partId } = await call('part.save', { id, parts: [{ kind: 'tv', name: 'TV', roomId: room.id, output: '1:1', link: 'ir' }] });
    for (const b of ['on', 'off']) await call('part.button', { id, partId, button: { id: b, code: 'sendir,1:1,1,38000,1,1,342,171,21,64,21,64,21,1500' } });
    fake.state.key = Buffer.alloc(16, 9); // it restarted, and has a new key
    const tv = hub.devices().find((d) => d.nativeId === partId);
    await hub.command(tv.id, { on: true });
    assert.deepEqual([...fake.state.sent[0]], [0x26, 0, 12, 0, 0, 1, 18, 137, 17, 51, 17, 51, 17, 0, 4, 178]);
    const learning = call('part.learn', { id });
    await until(() => fake.state.learning, 'it to learn');
    [fake.state.learned] = fake.state.sent;
    assert.equal((await learning).code, 'sendir,1:1,1,38000,1,1,342,171,21,64,21,64,21,1500');
  }
});

test('Broadlink: repeats and shortened codes are written out', () => {
  const plain = fromBroadlink(toBroadlink('sendir,1:1,1,38000,1,1,340,170,20,64,20,64,20,1500')).split(',').slice(6).map(Number);
  assert.deepEqual([plain.length, plain[3] === plain[5]], [8, true]);
  assert.equal(toBroadlink('sendir,1:1,1,38000,1,1,340,170,20,64B20,1500').toString('hex'), toBroadlink('sendir,1:1,1,38000,1,1,340,170,20,64,20,64,20,1500').toString('hex'));
  assert.equal(toBroadlink('sendir,1:1,1,38000,3,3,340,170,20,64,20,1500')[2], 10 + 2 * 6);
  assert.throws(() => toBroadlink('sendir,1:1,1,455000,1,1,340,170,20,64'), /too fast/);
});
