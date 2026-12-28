import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-energy.js';
import { happened } from '../server/core/mail.js';
import { readBattery } from '../integrations/nut.js';
import { reading } from '../web/src/page-choices.js';
import { status, triggerWords } from '../web/src/words.js';

after(closeAll);
const says = (d) => status(d, { units: 'F' });

test('HomeWizard: a P1 meter with the meters behind it, asked one thing at a time', async () => {
  await refuses('homewizard', await fakes.homewizard({ on: false }), /Local API/);
  await refuses('homewizard', await fakes.homewizard({ model: 'HWE-DSP' }), /isn’t supported yet/);
  const fake = await fakes.homewizard();
  const { hub, dev } = await home('homewizard', fake);
  await until(() => dev('Water')?.state.value === 222.2, 'water');
  assert.deepEqual(hub.devices().map((d) => says(d)), ['-543 W, 13779.3 kWh', '111.11 m³', '222.2 m³'], 'the gas meter shows once');
  const water = await home('homewizard', await fakes.homewizard({ model: 'HWE-WTR' }));
  await until(() => water.dev().state.value, 'water');
  assert.equal(says(water.dev()), '7.2 L/min, 101.12 m³ in total');
});

test('HomeWizard: a socket switches, unless it’s locked in their app', async () => {
  const fake = await fakes.homewizard({ model: 'HWE-SKT' });
  const { dev, go } = await home('homewizard', fake);
  await until(() => dev().state.power === 12.4, 'power');
  await Promise.all([go({ on: false }), go({ on: false })]);
  assert.deepEqual(fake.state.got[0], { power_on: false });
  assert.equal(fake.state.most, 1);
  const shut = await home('homewizard', await fakes.homewizard({ model: 'HWE-SKT', locked: true }));
  await until(() => shut.dev().state.on, 'on');
  await assert.rejects(shut.go({ on: false }), /locked in the HomeWizard Energy app/);
});

test('Fronius: panels, home, grid and battery, and only what’s there', async () => {
  await refuses('fronius', await fakes.fronius({ api: false }), /Solar API/);
  const { conn, dev } = await home('fronius', await fakes.fronius());
  await until(() => dev('Home battery')?.state.text, 'battery');
  assert.equal(conn.name, 'Roof');
  assert.deepEqual(['Solar panels', 'Home’s power use', 'Power from the grid', 'Home battery'].map((n) => says(dev(n))), ['3200 W, 8.3 kWh today', '1000 W', '-1201 W', '72%, Charging with 1000 W']);
  const plain = await fakes.fronius({ meter: false });
  plain.state.night = true;
  const { hub } = await home('fronius', plain);
  await until(() => hub.devices()[0].state.power !== undefined, 'power');
  assert.deepEqual(hub.devices().map(says), ['0 W']);
});

test('Backup battery: an automation hears the power go out, and a lost cable isn’t an outage', async () => {
  await refuses('nut', await fakes.nut({ allowed: false }), /doesn’t let Porchlight look/);
  await refuses('nut', await fakes.nut({ batteries: [] }), /no battery is connected/);
  const fake = await fakes.nut();
  const { hub, conn, dev } = await home('nut', fake);
  await until(() => dev().state.value === 100, 'charge');
  assert.deepEqual([dev().name, dev().model, says(dev())], ['Rack "A"', 'APC Back-UPS 900', 'Power is on, 87 W, 100%, Enough for 43 minutes']);
  const trigger = { type: 'device', deviceId: dev().id, prop: 'outage', op: 'is', value: true, minutes: 0 };
  assert.equal(triggerWords(trigger, { devices: hub.devices(), home: {} }), 'When Rack "A" sees the power go out');
  assert.match(happened(hub.data, { trigger }, Date.now()), /^Rack "A" saw the power go out at /);
  assert.match(happened(hub.data, { trigger: { ...trigger, prop: 'value', op: 'below', value: 30 } }, Date.now()), /went below 30 ?% at/);
  Object.assign(fake.state, { status: 'OB DISCHRG', charge: 97, runtime: 1500 });
  hub.disconnect?.(conn.id);
  assert.deepEqual(readBattery({ 'ups.status': 'OB DISCHRG LB', 'battery.charge': '8', 'battery.runtime': '60' }), { outage: true, value: 8, power: undefined, text: 'Almost empty' });
  assert.equal(readBattery({ 'ups.status': 'OB', 'battery.runtime': '1500' }).text, '25 minutes left');
  assert.equal(readBattery({}).outage, undefined);
  assert.ok(reading({ ...dev(), online: true, state: { outage: true } }, 'outage', {}).alarm);
  const two = await fakes.nut({ batteries: ['a', 'b'] });
  two.state.lost = true;
  const lost = await home('nut', two);
  await until(() => lost.hub.devices().every((d) => !d.online), 'both lost');
  assert.deepEqual(lost.hub.devices().map((d) => d.name), ['Backup battery a', 'Backup battery b']);
  assert.ok(![...fake.state.got, ...two.state.got].some((l) => !l.startsWith('LIST ')), 'it only reads');
});

test('Printers: what’s wrong, and the ink it knows about', async () => {
  const other = await fakes.nut();
  await refuses('ipp', other, /No printer answered/);
  const fake = await fakes.printer({ path: '/ipp/printer' });
  const { hub, conn, dev } = await home('ipp', fake);
  await until(() => dev('Cyan ink')?.state.value === 9, 'ink');
  assert.deepEqual([conn.uid, hub.devices().map((d) => `${d.name}: ${says(d)}`)], ['cfe92100-67c4-11d4-a45f-f8d027761251', ['HP OfficeJet Pro 9010: Ready', 'Black ink: 80%', 'Cyan ink: 9%']]);
  const stuck = await fakes.printer();
  Object.assign(stuck.state, { state: 5, reasons: ['marker-supply-low-warning', 'media-jam-error'] });
  const two = await home('ipp', stuck);
  await until(() => two.dev().state.text, 'text');
  assert.equal(two.dev().state.text, 'Stopped: Paper is stuck');
});

test('Fully Kiosk: the screen of a tablet', async () => {
  await refuses('fully-kiosk', await fakes.fully(), /didn’t accept that password/, { password: 'no' });
  const fake = await fakes.fully();
  const { dev, go } = await home('fully-kiosk', fake, { password: 'pw' });
  await until(() => dev().state.brightness === 100, 'brightness');
  assert.deepEqual([dev().name, dev().state.battery, dev().keepOn], ['Hall tablet', 88, true]);
  await go({ brightness: 20 });
  await go({ on: false });
  await until(() => dev().state.on === false, 'off');
  await go({ brightness: 60 });
  await go({ key: 'loadStartUrl' });
  assert.deepEqual(fake.state.got, ['setStringSetting screenBrightness 51', 'screenOff', 'screenOn', 'setStringSetting screenBrightness 153', 'loadStartUrl']);
});

test('Rachio: a zone waters for a while, and off only stops that one', async () => {
  const none = fakes.rachio();
  internet(none.answer);
  await refuses('rachio', none, /didn’t accept that key/, { key: 'bad' });
  const fake = fakes.rachio({ controllers: 2 });
  internet(fake.answer);
  const { hub, dev, go } = await home('rachio', fake, { key: 'good', minutes: '20' });
  await until(() => dev('Lawn 0').state.on === false, 'zones');
  assert.deepEqual(hub.devices().map((d) => d.name), ['Yard 0', 'Lawn 0', 'Roses 0', 'Yard 1', 'Lawn 1', 'Roses 1'], 'not the zone that’s switched off');
  await go({ on: true }, 'Lawn 0');
  await go({ on: true }, 'Roses 0');
  assert.deepEqual([dev('Lawn 0').state.on, dev('Roses 0').state.on], [false, true]);
  await go({ on: false }, 'Lawn 0');
  assert.equal(fake.state.zone, 'z02', 'the roses keep their water');
  await go({ on: false }, 'Roses 0');
  await go({ key: 'skip' }, 'Yard 1');
  await go({ key: 'schedule:r1' }, 'Yard 1');
  assert.deepEqual(fake.state.got, [['zone/start', { id: 'z01', duration: 1200 }], ['zone/start', { id: 'z02', duration: 1200 }], ['device/stop_water', { id: 'd0' }], ['device/rain_delay', { id: 'd1', duration: 86400 }], ['schedulerule/start', { id: 'r1' }]]);
  fake.state.full = true;
  await assert.rejects(go({ on: true }, 'Lawn 1'), /allows no more questions/);
});
