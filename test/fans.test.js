import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-fans.js';

after(closeAll);
const nothing = { close() {} };

test('Dyson: a purifier, with what is on its sticker', async () => {
  const sticker = { ssid: 'dyson-ab1-eu-abc1234d-527', password: 'sticker' };
  await refuses('dyson', await fakes.dyson(), /isn’t complete/, { ssid: 'My Wi-Fi', password: 'x' });
  await refuses('dyson', await fakes.dyson(), /didn’t accept that password/, { ...sticker, password: 'x' });
  const fake = await fakes.dyson({ model: '527' });
  const { dev, go } = await home('dyson', fake, sticker);
  await until(() => dev('Dyson').state.on === false && dev('Dyson air quality').state.value === 9, 'the state');
  assert.deepEqual([dev('Dyson').state.speed, dev('Dyson heat').state.temperature, dev('Dyson heat').state.humidity], [40, 22, 44]);
  await go({ speed: 70 }, 'Dyson');
  await until(() => fake.got.length, 'the speed');
  assert.deepEqual(fake.got.at(-1), { fpwr: 'ON', fnsp: '0007', auto: 'OFF' });
  await go({ key: 'swing' }, 'Dyson');
  await until(() => fake.state.oson === 'OION', 'the turning');
  await go({ mode: 'heat' }, 'Dyson heat');
  await go({ target: 22 }, 'Dyson heat');
  await until(() => dev('Dyson heat').state.mode === 'heat', 'the heat');
  await until(() => fake.state.hmax === '2952', 'the temperature');
});

test('Dyson: the older Link models', async () => {
  const fake = await fakes.dyson({ model: '475', older: true });
  const { dev, go } = await home('dyson', fake, { ssid: 'DYSON-AB1-EU-ABC1234D-475', password: 'sticker' });
  await until(() => dev('Dyson').state.on, 'the state');
  await go({ key: 'auto' }, 'Dyson');
  await until(() => dev('Dyson').state.active.includes('auto'), 'Auto');
  await go({ on: false }, 'Dyson');
  await until(() => fake.got.length === 2, 'the end');
  assert.deepEqual(fake.got, [{ fmod: 'AUTO' }, { fmod: 'OFF' }]);
});

test('VeSync: moves to the right part of the world, and both kinds of Levoit', async () => {
  const s = fakes.vesync();
  internet(s.answer);
  await refuses('vesync', nothing, /didn’t accept that email/, { email: 'a@b.c', password: 'wrong' });
  const { hub, conn, dev, go } = await home('vesync', nothing, { email: 'a@b.c', password: 'right' });
  await until(() => dev('Tower').state.speed === 50, 'the speed');
  assert.deepEqual(hub.devices().map((d) => d.name), ['Nursery', 'Nursery air quality', 'Tower']);
  assert.deepEqual([conn.config.region, conn.config.password, dev('Nursery').state.on], ['EU', undefined, false]);
  s.token += 1; // the sign-in ran out
  await go({ speed: 100 }, 'Nursery');
  assert.deepEqual(s.got, [['setSwitch', { enabled: true, id: 0 }], ['setLevel', { id: 0, level: 3, type: 'wind', mode: 'manual' }]]);
  await go({ key: 'advancedSleep' }, 'Tower');
  await go({ key: 'swing' }, 'Tower');
  assert.deepEqual([s.tower.workMode, s.tower.oscillationSwitch, dev('Tower').state.active], ['advancedSleep', 1, ['advancedSleep', 'swing']]);
});

test('Dreo: commands go over the open line, and a ceiling fan doesn’t bring its light along', async () => {
  const s = await fakes.dreo();
  internet(s.answer);
  await refuses('dreo', nothing, /didn’t accept that email/, { email: 'a@b.c', password: 'wrong' });
  const { hub, dev, go } = await home('dreo', s, { email: 'a@b.c', password: 'right', socket: s.socket });
  await until(() => dev('Tower').state.speed === 60, 'the speed');
  assert.deepEqual(hub.devices().map((d) => d.name), ['Tower', 'Patio', 'Patio light']);
  assert.deepEqual([dev('Tower').state.temperature, dev('Patio').state.on, dev('Patio light').state.on], [20, false, false]);
  await go({ speed: 100 }, 'Tower');
  await go({ key: 'swing' }, 'Tower');
  await until(() => s.fan.shakehorizon, 'the swing');
  assert.equal(s.fan.windlevel, 5);
  await go({ on: true }, 'Patio');
  await until(() => s.ceiling.poweron, 'the fan');
  assert.deepEqual([s.ceiling.fanon, s.ceiling.lighton, dev('Patio light').state.on], [true, false, false]);
  s.tell({ devicesn: 'a', method: 'report', reported: { poweron: false } });
  await until(() => dev('Tower').state.on === false, 'the news');
});
