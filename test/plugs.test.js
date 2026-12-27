import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-plugs.js';

after(closeAll);

test('Sonoff in DIY mode: one switch, two, and a dimmer', async () => {
  const fake = await fakes.sonoff();
  const { dev, go, conn } = await home('sonoff', fake);
  await go({ on: true });
  assert.deepEqual([conn.uid, dev().kind, fake.state.on], ['10000abcde', 'switch', ['on']]);
  const two = await fakes.sonoff({ outlets: 2 });
  const second = await home('sonoff', two);
  await second.go({ on: true }, 'Sonoff 2');
  assert.deepEqual(two.state.on, ['off', 'on']);
  const dim = await fakes.sonoff({ dimmer: true });
  const third = await home('sonoff', dim);
  await until(() => third.dev().state.brightness === 60, 'the brightness');
  await third.go({ brightness: 20 });
  assert.deepEqual([dim.state.brightness, dim.state.on], [20, ['on']]);
});

test('WeMo: a plug that is on without using power, and a dimmer', async () => {
  const fake = await fakes.wemo();
  const { dev, go, conn } = await home('wemo', fake);
  assert.deepEqual([conn.uid, dev().name, dev().state.on, dev().caps], ['22A1', 'Hall & stairs', true, ['on']]);
  await go({ on: false });
  assert.deepEqual(fake.state.got, ['0']);
  const dim = await fakes.wemo({ dimmer: true });
  const two = await home('wemo', dim);
  await two.go({ brightness: 80 });
  assert.deepEqual([two.dev().kind, dim.state.on, dim.state.brightness], ['light', '1', 80]);
});

test('myStrom: with a token, and how much power it uses', async () => {
  await refuses('mystrom', await fakes.mystrom({ token: 'x' }), /token/);
  const fake = await fakes.mystrom({ token: 'x' });
  const { dev, go } = await home('mystrom', fake, { token: 'x' });
  assert.deepEqual([dev().name, dev().state.on, dev().state.power], ['Lamp', false, 12.3]);
  await go({ on: true });
  assert.equal(fake.state.relay, true);
});

test('Meross: the key comes from the account once, and the password isn’t kept', async () => {
  internet((url, { json }) => fakes.merossAccount(url, json));
  const fake = await fakes.meross();
  await refuses('meross', await fakes.meross(), /needs a key/);
  await refuses('meross', await fakes.meross(), /two-step/, { email: 'a@b.c', password: 'right' });
  await refuses('meross', await fakes.meross(), /didn’t accept that email/, { email: 'a@b.c', password: 'wrong' });
  const { hub, conn, dev, go } = await home('meross', fake, { email: 'a@b.c', password: 'right', code: '123 456' });
  assert.deepEqual([conn.config.key, conn.config.password, conn.config.email], ['k3y', undefined, undefined]);
  assert.deepEqual(hub.devices().map((d) => d.name), ['Meross 1', 'Meross 2', 'Meross 3']);
  await go({ on: true }, 'Meross 2');
  await until(() => dev('Meross 2').state.on, 'the outlet');
  assert.deepEqual(fake.state.got, [{ togglex: { channel: 2, onoff: 1 } }]);
});

test('Meross: a bulb and a garage door', async () => {
  const bulb = await fakes.meross({ type: 'msl120', key: '' });
  const one = await home('meross', bulb);
  await until(() => one.dev().state.ct === 6500, 'the white');
  await one.go({ color: { h: 120, s: 100 } });
  assert.deepEqual(bulb.state.got.at(-1).light, { channel: 0, gradual: 0, capacity: 5, luminance: 50, rgb: 0x00ff00 });
  const door = await fakes.meross({ type: 'msg100', key: '' });
  const two = await home('meross', door);
  await until(() => two.dev().state.position === 0, 'the door');
  assert.equal(two.dev().meta.garage, true);
  await two.go({ move: 'open' });
  assert.equal(door.state.open, 1);
  await assert.rejects(two.go({ move: 'stop' }), /can’t stop/);
});
