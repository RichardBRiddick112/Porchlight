import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-locks.js';

after(closeAll);
const cloudOnly = { close() {} };

test('Nuki: someone presses the button, and the lock and its door sensor show', async () => {
  await refuses('nuki', await fakes.nuki({ off: true }), /turn on HTTP API/);
  await refuses('nuki', await fakes.nuki({ pressed: false }), /Nobody pressed the button/);
  const fake = await fakes.nuki();
  const { hub, dev, go } = await home('nuki', fake);
  await until(() => dev('Front door').state.locked === true, 'the lock');
  assert.deepEqual([hub.devices().length, dev('Front door').state.battery, dev('Front door sensor').state.contact], [2, 84, true]);
  await go({ locked: false }, 'Front door');
  await go({ locked: true }, 'Front door');
  assert.deepEqual(fake.state.got, [['11', '1'], ['11', '2']]);
});

test('Schlage: signing in without sending the password, and both kinds of locks', async () => {
  const s = fakes.schlage();
  internet(s.answer);
  await refuses('schlage', cloudOnly, /didn’t accept that email address and password/, { email: 'a@b.c', password: 'wrong' });
  const { hub, conn, dev, go } = await home('schlage', cloudOnly, { email: 'a@b.c', password: 'right' });
  assert.ok(!JSON.stringify(hub.data.connections).includes('right'), 'the password isn’t kept');
  await until(() => dev('Back door').state.locked === false, 'the locks');
  assert.deepEqual([dev('Front door').state.locked, dev('Front door').state.battery, dev('Back door').state.text], [true, 71, 'Battery almost empty']);
  s.tokens += 5; // the sign-in ran out, so it gets a new one
  await go({ locked: false }, 'Front door');
  await go({ locked: true }, 'Back door');
  assert.deepEqual(s.got, [['PUT', 'devices/w', { attributes: { lockState: 0 } }], ['POST', 'devices/s/commands', { name: 'changelockstate', data: { CAT: 'cat', deviceId: 's', state: 1, userId: 'me' } }]]);
  assert.ok(conn.id);
});

test('SwitchBot: many kinds of devices from one account', async () => {
  const s = fakes.switchbot();
  internet(s.answer);
  await refuses('switchbot', cloudOnly, /didn’t accept that token/, { token: 't', secret: 'x' });
  s.away = 'k';
  const { hub, dev, go } = await home('switchbot', cloudOnly, { token: 't', secret: 'secret' });
  await until(() => dev('Garage Door Opener').state.position === 0, 'all of them');
  assert.equal(hub.devices().length, 9, 'no keypad, and two curtains are one');
  assert.deepEqual([dev('Smart Lock Pro').state.locked, dev('Curtain3').state.position, dev('Color Bulb').state.brightness, dev('K10+').state.cleaning, dev('MeterPro(CO2)').state.value, dev('Contact Sensor').online], [true, 70, 40, 'docked', 700, false]);
  await go({ locked: true }, 'Smart Lock Pro');
  await go({ position: 25 }, 'Curtain3');
  await go({ color: { h: 120, s: 100 } }, 'Color Bulb');
  await go({ speed: 60 }, 'Battery Circulator Fan');
  await go({ clean: 'start' }, 'K10+');
  await go({ clean: 'dock' }, 'K10+');
  await go({ key: 'suction:2' }, 'K10+');
  await go({ mode: 'heat' }, 'Bedroom AC');
  await go({ target: 22 }, 'Bedroom AC');
  await go({ mode: 'off' }, 'Bedroom AC');
  assert.deepEqual(s.got, [['l', 'lock', 'default'], ['c', 'setPosition', '0,ff,75'], ['b', 'setColor', '0:255:0'], ['f', 'turnOn', 'default'], ['f', 'setWindSpeed', 60], ['v', 'start', 'default'], ['v', 'dock', 'default'], ['v', 'PowLevel', 2], ['ac', 'setAll', '24,5,1,on'], ['ac', 'setAll', '22,5,1,on'], ['ac', 'setAll', '22,5,1,off']]);
});
