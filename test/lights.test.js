import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, emptyHome, home, refuses, until } from './helpers.js';
import { createApi } from '../server/core/api.js';
import * as fakes from './fake-lights.js';

after(closeAll);
const blue = { h: 240, s: 100 };

test('WiZ: a color light, also when the first question gets lost', async () => {
  const fake = await fakes.wiz({ lose: 1 });
  const { dev, go, conn } = await home('wiz', fake);
  assert.deepEqual([conn.uid, dev().caps, dev().meta.ctRange], ['a8bb50aabbcc', ['on', 'brightness', 'color', 'ct'], [2200, 6500]]);
  assert.deepEqual([dev().state.on, dev().state.brightness, dev().state.ct], [true, 40, 2700]);
  await go({ color: blue });
  await go({ brightness: 5 });
  await go({ ct: 3000 });
  await go({ on: false });
  assert.deepEqual(fake.got, [{ state: true, r: 0, g: 0, b: 255 }, { state: true, dimming: 10 }, { state: true, temp: 3000 }, { state: false }]);
});
test('WiZ: a light that wants a key, and a plug', async () => {
  const key = '00112233445566778899aabbccddeeff';
  const locked = await home('wiz', await fakes.wiz({ key }));
  await assert.rejects(locked.go({ on: false }), /udp_signing_key/);
  const { go } = await home('wiz', await fakes.wiz({ key }), { key });
  await go({ on: false });
  const wrong = await home('wiz', await fakes.wiz({ key }), { key: 'ff'.repeat(16) });
  await assert.rejects(wrong.go({ on: false }), /didn’t accept the key/);
  const plug = await home('wiz', await fakes.wiz({ model: 'ESP10_SOCKET_06' }));
  assert.deepEqual([plug.dev().kind, plug.dev().caps], ['switch', ['on']]);
});

test('Yeelight: changes, and what happens at the light itself', async () => {
  const fake = await fakes.yeelight();
  const { dev, go } = await home('yeelight', fake);
  assert.deepEqual([dev().state.on, dev().state.brightness, dev().state.ct], [false, 80, 4000]);
  await go({ color: { h: 120, s: 90 } });
  await go({ brightness: 30 });
  await go({ on: false });
  assert.deepEqual(fake.got, [['set_power', 'on', 'smooth'], ['set_hsv', 120, 90], ['set_bright', 30, 'smooth'], ['set_power', 'off', 'smooth']], 'on first, because it ignores colors while it’s off');
  fake.change({ power: 'on', color_mode: '1', rgb: '255' });
  await until(() => dev().state.on && dev().state.color.h === 240, 'the change at the light');
  const plain = await home('yeelight', await fakes.yeelight({ color: false }));
  assert.deepEqual(plain.dev().caps, ['on', 'brightness', 'ct']);
  await refuses('yeelight', await fakes.site(() => [200, '']), /LAN Control/);
});

test('Magic Home: a strip with color and white, one in envelopes, and a plug', async () => {
  const fake = await fakes.magicHome();
  const { dev, go } = await home('magic-home', fake);
  assert.deepEqual([dev().caps, dev().state.on, dev().state.color], [['on', 'brightness', 'color', 'ct'], false, { h: 0, s: 100 }]);
  await go({ color: blue });
  await until(() => fake.state.b === 255 && fake.state.on, 'blue');
  await go({ brightness: 50 });
  await until(() => fake.state.b === 128, 'half');
  await go({ ct: 6500 });
  await until(() => fake.state.c === 128 && fake.state.w === 0 && !fake.state.b, 'cool white, as bright as before');
  await until(() => dev().state.colorMode === 'white' && dev().state.ct === 6500, 'the app to know');
  const strip = await fakes.magicHome({ model: 0xa3 });
  const two = await home('magic-home', strip);
  await two.go({ color: { h: 120, s: 100 } });
  await until(() => strip.state.g === 255, 'green');
  const plug = await fakes.magicHome({ model: 0x97 });
  const three = await home('magic-home', plug);
  assert.equal(three.dev().kind, 'switch');
  await three.go({ on: true });
  await until(() => plug.state.on, 'the plug');
  for (const f of [fake, strip, plug]) assert.ok(f.got.length);
  await refuses('magic-home', await fakes.magicHome({ model: 0x10 }), /isn’t supported yet/);
});

test('LIFX: a color light, a dimmer and a wall switch', async () => {
  const fake = await fakes.lifx({ lose: 1 });
  const { dev, go, conn } = await home('lifx', fake);
  assert.deepEqual([conn.uid, conn.name, dev().name, dev().state.on, dev().state.brightness, dev().state.ct], ['d073d5aabbcc', 'Bookshelf', 'Bookshelf', false, 50, 3500]);
  await go({ color: blue });
  assert.deepEqual([Math.round(fake.state.hue / 182.04), fake.state.sat, fake.state.bri, fake.state.power], [240, 65535, 32768, 65535]);
  await go({ ct: 2700 });
  await go({ on: false });
  assert.deepEqual([fake.state.sat, fake.state.kelvin, fake.state.power], [0, 2700, 0]);
  assert.deepEqual((await home('lifx', await fakes.lifx({ product: 51 }))).dev().caps, ['on', 'brightness']);
  const relay = await fakes.lifx({ product: 70 });
  const wall = await home('lifx', relay);
  await wall.go({ on: true });
  assert.deepEqual([wall.dev().kind, relay.state.power], ['switch', 65535]);
});

test('Twinkly: signs in again when it has to, and goes back to the effect', async () => {
  const fake = await fakes.twinkly();
  const { dev, go } = await home('twinkly', fake);
  assert.deepEqual([dev().state.on, dev().state.brightness], [true, 60]);
  await go({ on: false });
  assert.equal(fake.state.mode, 'off');
  fake.state.token = 'gone';
  await go({ on: true });
  assert.deepEqual([fake.state.mode, fake.state.signIns], ['movie', 2]);
  await go({ color: { h: 0, s: 100 } });
  assert.deepEqual([fake.state.mode, fake.state.color], ['color', { red: 255, green: 0, blue: 0 }]);
});

test('Elgato: a key light and a strip', async () => {
  const fake = await fakes.elgato();
  const { dev, go } = await home('elgato', fake);
  assert.deepEqual([dev().caps, dev().state.on, dev().state.ct], [['on', 'brightness', 'ct'], false, 5000]);
  await go({ ct: 2900 });
  assert.deepEqual([fake.state.on, fake.state.temperature], [1, 344]);
  const strip = await fakes.elgato({ strip: true });
  const two = await home('elgato', strip);
  assert.deepEqual([two.dev().state.color, two.dev().state.colorMode], [{ h: 120, s: 80 }, 'color']);
  await two.go({ ct: 5000 });
  assert.equal(strip.state.hue, undefined);
});

test('Nanoleaf: waits for the button, then colors and scenes', async () => {
  await refuses('nanoleaf', await fakes.nanoleaf(), /power button/);
  const fake = await fakes.nanoleaf({ ready: true });
  const { dev, go, conn } = await home('nanoleaf', fake);
  assert.deepEqual([conn.config.token, dev().state.source, dev().meta.sources.length], ['leaf', 'Northern Lights', 2]);
  await go({ source: 'Forest' });
  await go({ brightness: 20 });
  assert.deepEqual([fake.state.select, fake.state.brightness.value], ['Forest', 20]);
  await go({ color: blue });
  assert.deepEqual([fake.state.hue.value, fake.state.sat.value, fake.state.colorMode], [240, 100, 'hs']);
});

test('Lutron Caséta: finds the loads, follows changes, and leaves other hubs alone', async () => {
  const fake = await fakes.caseta();
  const { hub, conn, id, dev, go } = await (async () => {
    const h = emptyHome(fake);
    const c = await h.addConnection('lutron-caseta', { host: '127.0.0.1', port: fake.port, files: fake.keys.files });
    return { hub: h, conn: c, id: c.id, dev: (n) => h.devices().find((d) => d.nativeId === n), go: (n, set) => h.command(h.devices().find((d) => d.nativeId === n).id, set) };
  })();
  assert.equal(conn.uid, '1001');
  const api = createApi(hub, {});
  const call = (name, args) => api.call(name, args, { name: 'Alex', role: 'owner' });
  const found = await call('part.find', { id });
  assert.deepEqual(found.map((f) => [f.id, f.name, f.kind, f.area]), [['1', 'Pendants', 'dimmer', 'Kitchen'], ['2', 'Lamp plug', 'outlet', 'Kitchen'], ['3', 'Fan', 'fan', ''], ['4', 'Shade', 'shade', '']]);
  await call('part.save', { id, parts: found.map(({ area, ...f }) => ({ ...f, roomId: null })) });
  await until(() => dev('1')?.state.brightness === 60 && dev('3')?.state.speed === 50 && dev('4')?.state.position === 100, 'what’s on now');
  await go('1', { on: false });
  await go('1', { on: true });
  await go('3', { speed: 100 });
  await go('4', { move: 'stop' });
  const level = (Value) => ({ CommandType: 'GoToLevel', Parameter: [{ Type: 'Level', Value }] });
  assert.deepEqual(fake.got, [['1', level(0)], ['1', level(60)], ['3', { CommandType: 'GoToFanSpeed', FanSpeedParameters: { FanSpeed: 'High' } }], ['4', { CommandType: 'Stop' }]]);
  fake.set('2', { Level: 100 });
  await until(() => dev('2').state.on, 'the news');
  const ra3 = await fakes.caseta({ product: 'Lutron RadioRA 3 Project' });
  await refuses('lutron-caseta', ra3, /RadioRA 3/, { files: ra3.keys.files });
});
