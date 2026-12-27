import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, drivers, emptyHome, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-climates.js';

after(closeAll);
const nothing = { close() {} };
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.11, `${a} is not ${b}`);

test('Daikin: the older adapters keep a temperature for each mode', async () => {
  const fake = await fakes.daikinOld();
  const { dev, go } = await home('daikin', fake);
  await until(() => dev().state.mode === 'cool', 'the mode');
  assert.deepEqual([dev().name, dev().state.target, dev().state.temperature, dev().state.humidity], ['Bed', 23, 22.5, undefined]);
  await go({ mode: 'heat' });
  assert.deepEqual(fake.state.got.at(-1), { pow: '1', mode: '4', stemp: '21.0', shum: '0', f_rate: '5', f_dir: '0' });
  await go({ mode: 'fan' });
  await assert.rejects(go({ target: 20 }), /no temperature/);
  await go({ mode: 'off' });
  assert.equal(fake.state.pow, '0');
});

test('Daikin: the newer adapters', async () => {
  const fake = await fakes.daikinNew();
  const { conn, dev, go } = await home('daikin', fake);
  await until(() => dev().state.mode === 'off', 'the mode');
  assert.deepEqual([conn.uid, dev().state.temperature, dev().state.humidity], ['AABBCC1', 21, 50]);
  await go({ mode: 'cool' });
  await go({ target: 24.5 });
  assert.deepEqual([fake.state.power, fake.state.mode, fake.state.p_02], ['01', '0200', '31']);
  await go({ key: 'fan:0700' });
  assert.equal(fake.state.p_09, '0700');
});

test('Gree: both ways of locking what it says', async () => {
  for (const version of [1, 2]) {
    const fake = await fakes.gree({ version });
    const { conn, dev, go } = await home('gree', fake);
    await until(() => dev().state.mode === 'cool', 'the mode');
    assert.deepEqual([conn.config.version, dev().name, dev().state.target, dev().state.temperature], [version, 'Den', 24, 23]);
    await go({ mode: 'heat', target: 21 });
    await go({ key: 'turbo' });
    assert.deepEqual([fake.state.Mod, fake.state.SetTem, fake.state.Tur], [4, 21, 1]);
    assert.ok(dev().state.active.includes('turbo'));
  }
});

test('Sensibo: only sends what the mode can do, in the unit it uses', async () => {
  const s = fakes.sensibo();
  internet(s.answer);
  await refuses('sensibo', nothing, /didn’t accept that key/, { key: 'bad' });
  const { dev, go } = await home('sensibo', nothing, { key: 'good' });
  await until(() => dev().state.mode === 'cool', 'the mode');
  near(dev().state.target, 22.2);
  await go({ target: 20 });
  assert.deepEqual([s.got.at(-1).targetTemperature, s.got.at(-1).temperatureUnit], [68, 'F']);
  await go({ mode: 'fan' });
  assert.deepEqual(s.got.at(-1), { on: true, mode: 'fan', temperatureUnit: 'F', fanLevel: 'low' });
  await assert.rejects(go({ key: 'fan:medium_high' }), /doesn’t have that fan speed/);
});

test('tado°: signing in on their page, and keys that work once', async () => {
  const s = fakes.tado();
  internet(s.answer);
  const hub = emptyHome(nothing);
  const first = await drivers.tado.setup({});
  assert.match(first.ask.title, /ABC123/);
  assert.match((await drivers.tado.setup({})).ask.text, /hasn’t seen it yet/);
  Object.assign(s, { allowed: true, short: true }); // the short key runs out at once, so the long one is traded in every time
  const conn = await hub.addConnection('tado', {});
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => dev('Hall')?.state.target === 20, 'the rooms');
  assert.deepEqual([hub.devices().length, dev('Hall').state.mode, dev('Hall').state.note, dev('Office').meta.modes], [2, 'heat', '', ['off', 'cool', 'fan']]);
  await hub.command(dev('Hall').id, { target: 22 });
  assert.deepEqual(s.got.at(-1), ['PUT', '1', { setting: { type: 'HEATING', power: 'ON', temperature: { celsius: 22 } }, termination: { typeSkillBasedApp: 'NEXT_TIME_BLOCK' } }]);
  assert.equal(dev('Hall').state.note, 'on hold');
  await hub.command(dev('Office').id, { mode: 'cool' });
  assert.deepEqual(s.got.at(-1)[2].setting, { type: 'AIR_CONDITIONING', power: 'ON', mode: 'COOL', temperature: { celsius: 21 }, fanLevel: 'LEVEL1' });
  await hub.command(dev('Hall').id, { key: 'resume' });
  await until(() => dev('Hall').state.note === '', 'the schedule');
  assert.ok(s.refresh > 4);
  assert.equal(conn.config.refresh, `r${s.refresh}`);
});

test('Netatmo: sensors, rain and a radiator valve', async () => {
  const s = fakes.netatmo();
  internet(s.answer);
  await refuses('netatmo', nothing, /Copy the client ID and secret again/, { client: 'c', secret: 'no', refresh: 'long' });
  const { hub, dev, go } = await home('netatmo', nothing, { client: 'c', secret: 'shh', refresh: 'long' });
  await until(() => dev('Living').state.value === 640, 'the air');
  assert.deepEqual(hub.devices().map((d) => d.name).sort(), ['Bath thermostat', 'Garden', 'Living', 'Rain']);
  assert.deepEqual([dev('Rain').state.value, dev('Garden').online, dev('Bath thermostat').state.target], [3.2, false, 19]);
  await go({ target: 21.3 }, 'Bath thermostat');
  assert.deepEqual(s.got.at(-1), ['setroomthermpoint', { home_id: 'h', room_id: '5', mode: 'manual', temp: '21.5' }]);
});

test('Honeywell: signs in again by itself, and keeps heating and cooling apart', async () => {
  const s = fakes.honeywell();
  internet(s.answer);
  await refuses('honeywell', nothing, /didn’t accept that email/, { email: 'a@b.c', password: 'wrong' });
  const { dev, go } = await home('honeywell', nothing, { email: 'a@b.c', password: 'right' });
  await until(() => dev().state.mode === 'auto', 'the mode');
  near(dev().state.heatTo, 18.9);
  assert.equal(dev().state.humidity, undefined);
  s.session += 1; // Honeywell forgot us
  await go({ heatTo: 23 });
  assert.deepEqual(s.got.at(-1), { DeviceID: 42, HeatSetpoint: 73, CoolSetpoint: 76, StatusHeat: 1, StatusCool: 1 });
  assert.equal(dev().state.note, 'on hold');
  await go({ mode: 'cool' });
  await go({ key: 'fan:1' });
  assert.deepEqual([dev().state.target !== null, s.got.at(-1).FanMode], [true, 1]);
});

test('Nest: a home with only a thermostat needs no topic', async () => {
  const got = [];
  const traits = { ThermostatMode: { mode: 'HEATCOOL', availableModes: ['HEAT', 'COOL', 'HEATCOOL', 'OFF'] }, ThermostatEco: { mode: 'OFF', availableModes: ['OFF', 'MANUAL_ECO'], heatCelsius: 15, coolCelsius: 28 }, ThermostatTemperatureSetpoint: { heatCelsius: 20, coolCelsius: 24 }, Temperature: { ambientTemperatureCelsius: 21 }, Fan: { timerMode: 'OFF' } };
  internet((url, { json }) => {
    if (url.includes('oauth2')) return { access_token: 'a', refresh_token: 'r', expires_in: 3600 };
    if (json) { got.push([json.command.replace('sdm.devices.commands.', ''), json.params]); return {}; }
    return { devices: [{ name: 'enterprises/p/devices/t', type: 'sdm.devices.types.THERMOSTAT', parentRelations: [{ displayName: 'Hallway' }], traits: Object.fromEntries(Object.entries(traits).map(([k, v]) => [`sdm.devices.traits.${k}`, v])) }] };
  });
  const { dev, go } = await home('nest', nothing, { project: 'p', cloudProject: 'porchlight-1', client: 'c', secret: 's', answer: 'https://www.google.com/?code=x' });
  await until(() => dev().state.mode === 'auto', 'the mode');
  assert.deepEqual([dev().name, dev().state.heatTo, dev().state.coolTo], ['Hallway thermostat', 20, 24]);
  await go({ heatTo: 23 });
  assert.deepEqual(got.at(-1), ['ThermostatTemperatureSetpoint.SetRange', { heatCelsius: 23, coolCelsius: 24.7 }]);
  await go({ key: 'eco' });
  await assert.rejects(go({ heatTo: 20 }), /Turn Eco off first/);
});
