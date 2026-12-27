import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, refuses, until } from './helpers.js';
import * as fakes from './fake-covers.js';

after(closeAll);
const at = (dev, name, position) => until(() => dev(name).state.position === position, `${name} at ${position}`);

test('Motionblinds: the key opens the bridge, and a blind with two ends is two', async () => {
  await refuses('motionblinds', await fakes.motionblinds(), /16 characters/, { key: 'x' });
  await refuses('motionblinds', await fakes.motionblinds(), /didn’t accept the key/, { key: '12ab345c-d67e-00' });
  const fake = await fakes.motionblinds();
  const { dev, go } = await home('motionblinds', fake, { key: '12ab345c-d67e-8f' });
  await at(dev, 'Blind 1', 70);
  await at(dev, 'Blind 2 bottom', 0);
  await go({ position: 25 }, 'Blind 1');
  await go({ move: 'stop' }, 'Blind 2 top');
  assert.deepEqual(fake.state.got.slice(-2), [['a', { targetPosition: 75 }], ['b', { operation_T: 2 }]]);
});

test('PowerView: both generations of the hub', async () => {
  const fake = await fakes.powerview();
  const { conn, dev, go } = await home('powerview', fake);
  await at(dev, 'Kitchen', 50);
  assert.deepEqual([conn.name, dev('Study top').state.position, dev('Study bottom').state.position, dev('Den').state.position], ['Our hub', 70, 20, 0]);
  await go({ move: 'open' }, 'Kitchen');
  assert.deepEqual(fake.state.got.at(-1), ['/api/shades/11', { shade: { id: 11, positions: { posKind1: 1, position1: 65535 } } }]);
  await go({ position: 100 }, 'Study bottom'); // the top end makes room
  assert.deepEqual(fake.state.got.at(-1)[1].shade.positions, { posKind1: 1, position1: 65535, posKind2: 2, position2: 0 });
  const three = await fakes.powerview({ generation: 3 });
  const two = await home('powerview', three);
  await at(two.dev, 'Kitchen', 50);
  await two.go({ key: 'tilt:100' }, 'Den');
  await two.go({ move: 'stop' }, 'Kitchen');
  assert.deepEqual(three.state.got, [['/home/shades/positions?ids=13', { positions: { tilt: 1 } }], ['/home/shades/stop?ids=11', '']]);
});

test('Somfy: what tells where it is, what doesn’t, and a garage door', async () => {
  await refuses('somfy', await fakes.somfy(), /didn’t accept that token/, { token: 'bad' });
  const fake = await fakes.somfy();
  const { hub, dev, go } = await home('somfy', fake, { token: 'good' });
  await at(dev, 'Bedroom shutter', 60);
  assert.deepEqual([hub.devices().length, dev('Old blind').caps, dev('Garage').state.position, dev('Garage').meta.garage, dev('Awning').state.position], [4, ['coverMove'], 0, true, 75]);
  await go({ position: 10 }, 'Bedroom shutter');
  await go({ move: 'close' }, 'Awning');
  assert.deepEqual(fake.state.got, [['io://1/1', 'setClosure', [90]], ['io://1/4', 'undeploy', []]]);
});

test('OpenGarage: checking the key moves nothing, and the light only toggles', async () => {
  const wrong = await fakes.opengarage();
  await refuses('opengarage', wrong, /device key isn’t right/, { key: 'x' });
  const fake = await fakes.opengarage();
  const { dev, go } = await home('opengarage', fake, { key: 'open sesame' });
  assert.deepEqual(fake.state.got, []);
  await at(dev, 'Main garage', 0);
  await go({ on: false }, 'Main garage light');
  assert.deepEqual(fake.state.got, []);
  await go({ on: true }, 'Main garage light');
  await go({ move: 'open' }, 'Main garage');
  assert.deepEqual(fake.state.got, ['light', 'open']);
  await assert.rejects(go({ move: 'stop' }, 'Main garage'), /can’t stop/);
});

test('Tailwind: only the doors that are in use, and a locked one stays shut', async () => {
  await refuses('tailwind', await fakes.tailwind(), /didn’t accept that key/, { key: '1' });
  const fake = await fakes.tailwind();
  const { hub, dev, go } = await home('tailwind', fake, { key: '123456' });
  await at(dev, 'Garage door 2', 100);
  assert.equal(hub.devices().length, 2);
  await assert.rejects(go({ move: 'close' }, 'Garage door 2'), /locked this door/);
  await go({ move: 'open' }, 'Garage door 1');
  assert.deepEqual(fake.state.got, [{ door_idx: 0, cmd: 'open' }]);
});

test('iSmartGate and Gogogate2: one button, pressed only when it does what was asked', async () => {
  await refuses('gogogate', await fakes.gogogate(), /didn’t accept that username/, { user: 'admin', password: 'no' });
  for (const model of ['ismartgate', 'gogogate2']) {
    const fake = await fakes.gogogate({ model });
    const { dev, go } = await home('gogogate', fake, { user: 'admin', password: 'pw', model });
    await at(dev, 'Left', 0);
    await go({ move: 'close' }, 'Left');
    assert.deepEqual(fake.state.got, []);
    await go({ move: 'open' }, 'Left');
    assert.deepEqual(fake.state.got, [['1', 'c1']]);
    await assert.rejects(go({ move: 'open' }, 'Gate'), /may still be moving/);
  }
});
