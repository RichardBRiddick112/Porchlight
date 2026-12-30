import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, emptyHome, host, until } from './helpers.js';
import { answers, matter } from './fake-matter.js';
import { findAdded, findWaiting } from '../server/lib/matter-find.js';

const { createApi } = await import('../server/core/api.js');

after(closeAll);
const kind = (name) => import(`@matter/main/devices/${name}`);
const lamp = async (node, { Endpoint }) => {
  const { ExtendedColorLightDevice } = await kind('extended-color-light');
  const light = new Endpoint(ExtendedColorLightDevice, { id: 'light', colorControl: { colorTempPhysicalMinMireds: 153, colorTempPhysicalMaxMireds: 454, coupleColorTempToLevelMinMireds: 153, startUpColorTemperatureMireds: null, colorTemperatureMireds: 250, colorMode: 2, enhancedColorMode: 2 } });
  await node.add(light);
  return light;
};
const plug = async (node, { Endpoint }) => { const { OnOffPlugInUnitDevice } = await kind('on-off-plug-in-unit'); const p = new Endpoint(OnOffPlugInUnitDevice, { id: 'plug' }); await node.add(p); return p; };
/** Adds a device by its address, without waiting for answers a simulated one doesn't give. */
const add = async (hub, fake, more = {}) => {
  const conn = await hub.addConnection('matter', { code: fake.code, host, port: fake.port, findPort: 9, ...more });
  await until(() => hub.runtime.get(conn.id)?.status === 'ok' && hub.devices().some((d) => d.connId === conn.id), 'the Matter device', 15_000);
  return conn;
};

test('Matter: a light, from its code to being forgotten', { timeout: 60_000 }, async () => {
  const fake = await matter(lamp);
  const hub = emptyHome(fake);
  const conn = await add(hub, fake, { code: `${fake.code.slice(0, 4)}-${fake.code.slice(4, 7)}-${fake.code.slice(7)}` });
  const dev = () => hub.devices()[0];
  assert.deepEqual([dev().name, dev().kind, dev().caps, dev().meta.ctRange, dev().state.on, dev().state.ct], ['Lamp', 'light', ['on', 'brightness', 'color', 'ct'], [2203, 6536], false, 4000]);
  assert.equal(conn.config.code, 'used');
  await hub.command(dev().id, { brightness: 40 });
  await hub.command(dev().id, { color: { h: 120, s: 80 } });
  await until(() => dev().state.colorMode === 'color' && dev().state.color.h === 120, 'the color');
  assert.deepEqual([fake.parts.state.onOff.onOff, fake.parts.state.levelControl.currentLevel, dev().state.brightness], [true, 102, 40]);
  await hub.command(dev().id, { ct: 2700 });
  await until(() => fake.parts.state.colorControl.colorTemperatureMireds === 370, 'the white tone');
  await fake.parts.set({ onOff: { onOff: false } });
  await until(() => dev().state.on === false, 'a change at the light itself');

  await hub.reopen(conn.id); // like a restart: it has to know the light by its key
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'the light after a restart', 15_000);
  const config = hub.configuration(conn.id);
  assert.ok(!JSON.stringify(config).includes(conn.config.home.keys.slice(0, 40)), 'the key stays on the server');
  await hub.removeConnection(conn.id);
  await until(() => fake.apps() === 0, 'the light to forget this home', 15_000);
});

test('Matter: every device knows the home by the same key, and a wrong code says what to do', { timeout: 60_000 }, async () => {
  const one = await matter(lamp);
  const two = await matter(plug, { passcode: 11223344, about: { nodeLabel: 'Kettle', productName: 'Plug' } });
  const hub = emptyHome({ close() { one.close(); two.close(); } });
  await assert.rejects(hub.addConnection('matter', { code: '1234' }), /11 digits/);
  await assert.rejects(hub.addConnection('matter', { code: two.code, host, port: one.port, findPort: 9 }), /didn’t accept that code/);
  const [a, b] = [await add(hub, one), await add(hub, two, { code: two.qr })];
  assert.equal(a.config.home.id, b.config.home.id);
  const kettle = () => hub.devices().find((d) => d.name === 'Kettle');
  assert.equal(kettle().kind, 'switch');
  await hub.removeConnection(a.id); // the other one keeps working
  await hub.command(kettle().id, { on: true });
  await until(() => kettle().state.on && two.parts.state.onOff.onOff, 'the plug');
  const types = createApi(hub, { codes: {} }).call('connection.types', {}, { id: 'o', name: 'O', role: 'owner' });
  assert.deepEqual((await types).find((t) => t.type === 'matter').remembered, [], 'nothing on the form can be left empty');
});

const bridge = async (node, { Endpoint }) => {
  const [{ AggregatorEndpoint }, { BridgedNodeEndpoint }] = await Promise.all([import('@matter/main/endpoints/aggregator'), import('@matter/main/endpoints/bridged-node')]);
  const B = await import('@matter/main/behaviors');
  const all = new Endpoint(AggregatorEndpoint, { id: 'all' });
  await node.add(all);
  const under = async (id, nodeLabel, parts, more = {}) => {
    const { PowerSourceServer, ...info } = more;
    const thing = new Endpoint(PowerSourceServer ? BridgedNodeEndpoint.with(PowerSourceServer) : BridgedNodeEndpoint, { id, bridgedDeviceBasicInformation: { nodeLabel, uniqueId: id, vendorName: 'Acme', productName: id, reachable: true }, ...info });
    await all.add(thing);
    const made = [];
    for (const [i, [type, options]] of parts.entries()) { const e = new Endpoint(type, { id: `${id}${i}`, ...options }); await thing.add(e); made.push(e); }
    return { thing, parts: made };
  };
  const battery = { PowerSourceServer: B.PowerSourceServer.with('Battery', 'Replaceable'), powerSource: { status: 1, order: 0, description: 'Battery', batPercentRemaining: 90, batChargeLevel: 0, batReplacementNeeded: false, batReplaceability: 2, batReplacementDescription: 'CR2032', batQuantity: 1 } };
  const { WindowCoveringDevice } = await kind('window-covering');
  const { DoorLockDevice } = await kind('door-lock');
  const { ThermostatDevice } = await kind('thermostat');
  const { FanDevice } = await kind('fan');
  const { ContactSensorDevice } = await kind('contact-sensor');
  const { TemperatureSensorDevice } = await kind('temperature-sensor');
  const { HumiditySensorDevice } = await kind('humidity-sensor');
  const { WaterLeakDetectorDevice } = await kind('water-leak-detector');
  const { OccupancySensorDevice } = await kind('occupancy-sensor');
  const { GenericSwitchDevice } = await kind('generic-switch');
  const { OnOffPlugInUnitDevice } = await kind('on-off-plug-in-unit');
  return {
    shade: await under('shade', 'Shade', [[WindowCoveringDevice.with(B.WindowCoveringServer.with('Lift', 'PositionAwareLift')), { windowCovering: { currentPositionLiftPercent100ths: 3000, targetPositionLiftPercent100ths: 3000 } }]]),
    lock: await under('lock', 'Front door', [[DoorLockDevice, { doorLock: { lockType: 0, lockState: 1, actuatorEnabled: true, operatingMode: 0, supportedOperatingModes: { normal: false, vacation: true, privacy: true, noRemoteLockUnlock: false, passage: true, alwaysSet: 2047 } } }]], battery),
    heat: await under('heat', 'Hall', [[ThermostatDevice.with(B.ThermostatServer.with('Heating', 'Cooling')), { thermostat: { localTemperature: 2040, occupiedHeatingSetpoint: 2100, occupiedCoolingSetpoint: 2600, systemMode: 4, controlSequenceOfOperation: 4 } }], [HumiditySensorDevice, { relativeHumidityMeasurement: { measuredValue: 5130 } }]]),
    fan: await under('fan', 'Fan', [[FanDevice, { fanControl: { fanMode: 0, fanModeSequence: 0, percentSetting: 0, percentCurrent: 0 } }]]),
    sensor: await under('sensor', 'Window', [[ContactSensorDevice, { booleanState: { stateValue: true } }], [TemperatureSensorDevice, { temperatureMeasurement: { measuredValue: 1870 } }]], battery),
    leak: await under('leak', 'Sink', [[WaterLeakDetectorDevice, { booleanState: { stateValue: false } }]]),
    motion: await under('motion', 'Stairs', [[OccupancySensorDevice.with(B.OccupancySensingServer.with('PassiveInfrared')), { occupancySensing: { occupancy: { occupied: false } } }]]),
    remote: await under('remote', 'Remote', [[GenericSwitchDevice.with(B.SwitchServer.with('MomentarySwitch', 'MomentarySwitchRelease', 'MomentarySwitchLongPress', 'MomentarySwitchMultiPress')), { switch: { numberOfPositions: 2, currentPosition: 0, multiPressMax: 2 } }]]),
    strip: await under('strip', 'Strip', [[OnOffPlugInUnitDevice.with(B.ElectricalPowerMeasurementServer.with('AlternatingCurrent'), B.UserLabelServer), { userLabel: { labelList: [{ label: 'name', value: 'Left' }] }, electricalPowerMeasurement: { powerMode: 2, numberOfMeasurementTypes: 1, accuracy: [{ measurementType: 5, measured: true, minMeasuredValue: 0, maxMeasuredValue: 3000000, accuracyRanges: [{ rangeMin: 0, rangeMax: 3000000, fixedMax: 1000 }] }], activePower: 12340 } }], [OnOffPlugInUnitDevice, {}]]),
  };
};

test('Matter: everything behind a bridge', { timeout: 60_000 }, async () => {
  const fake = await matter(bridge, { about: { productName: 'Bridge' } });
  const hub = emptyHome(fake);
  const { id } = await add(hub, fake);
  const dev = (name) => hub.devices().find((d) => d.name === name);
  const go = (name, set) => hub.command(dev(name).id, set);
  const { shade, lock, heat, fan, sensor, leak, motion, remote } = fake.parts;
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind]), [['Shade', 'cover'], ['Front door', 'lock'], ['Hall', 'climate'], ['Fan', 'fan'], ['Window', 'sensor'], ['Sink', 'sensor'], ['Stairs', 'sensor'], ['Remote', 'sensor'], ['Strip Left', 'switch'], ['Strip 2', 'switch']]);
  assert.equal(dev('Shade').state.position, 70);
  assert.deepEqual([dev('Front door').state.locked, dev('Front door').state.battery], [true, 45]);
  assert.deepEqual([dev('Hall').state.mode, dev('Hall').state.temperature, dev('Hall').state.target, dev('Hall').state.humidity, dev('Hall').meta.modes], ['heat', 20.4, 21, 51, ['off', 'heat', 'cool']]);
  assert.deepEqual([dev('Window').state.contact, dev('Window').state.temperature, dev('Window').state.battery], [true, 18.7, 45]);
  assert.deepEqual([dev('Sink').state.leak, dev('Stairs').state.motion, dev('Strip Left').state.power], [false, false, 12.3]);
  assert.deepEqual(dev('Remote').meta.presses, ['single', 'double', 'long']);

  await go('Shade', { position: 20 });
  await until(() => shade.parts[0].state.windowCovering.targetPositionLiftPercent100ths === 8000, 'the shade');
  await go('Front door', { locked: false });
  await until(() => lock.parts[0].state.doorLock.lockState === 2 && dev('Front door').state.locked === false, 'the lock');
  await go('Hall', { target: 22.5 });
  await until(() => heat.parts[0].state.thermostat.occupiedHeatingSetpoint === 2250, 'the warmth');
  await go('Hall', { mode: 'cool' });
  await until(() => dev('Hall').state.mode === 'cool' && dev('Hall').state.target === 26, 'cooling');
  await go('Fan', { speed: 60 });
  await until(() => fan.parts[0].state.fanControl.percentSetting === 60 && dev('Fan').state.on, 'the fan');
  await go('Fan', { on: false });
  await until(() => fan.parts[0].state.fanControl.percentSetting === 0 && dev('Fan').state.on === false, 'the fan to stop');

  await sensor.parts[0].set({ booleanState: { stateValue: false } });
  await leak.parts[0].set({ booleanState: { stateValue: true } });
  await motion.parts[0].set({ occupancySensing: { occupancy: { occupied: true } } });
  await until(() => dev('Window').state.contact === false && dev('Sink').state.leak && dev('Stairs').state.motion, 'the sensors');
  const heard = [];
  hub.on(() => { const p = dev('Remote')?.state.press; if (p && heard.at(-1) !== p) heard.push(p); });
  const button = remote.parts[0];
  for (const currentPosition of [1, 0, 1, 0]) await button.set({ switch: { currentPosition } });
  await until(() => heard.includes('double'), 'a double press');
  await until(() => dev('Remote').state.press === '', 'the button to be done');
  await shade.thing.set({ bridgedDeviceBasicInformation: { reachable: false } });
  await until(() => !dev('Shade').online, 'the shade to be out of reach');
  await leak.thing.close();
  await until(() => !dev('Sink'), 'what left the bridge to go');
  assert.equal(hub.runtime.get(id).status, 'ok');
});

test('Matter: found by asking every address, also one that only says its name first', async () => {
  const waiting = { name: 'ABCDEF', type: '_matterc._udp.local', port: 5540, info: { D: '3840', CM: '2', VP: '4447+32768' } };
  for (const shy of [false, true]) {
    const dns = await answers([waiting, { ...waiting, name: 'OTHER', info: { D: '100', CM: '1' } }, { ...waiting, name: 'DONE', info: { D: '3841', CM: '0' } }], { shy });
    const found = await findWaiting([host], (d) => d >> 8 === 15, { port: dns.port, timeout: 2000 });
    assert.deepEqual(found.map((f) => [f.host, f.port, f.info.D]), [[host, 5540, '3840']]);
    assert.deepEqual(await findWaiting([host], (d) => d === 7, { port: dns.port, timeout: 300 }), []);
    dns.close();
  }
  const dns = await answers([{ name: '00AA-00BB', type: '_matter._tcp.local', port: 5541 }, { name: '00CC-00BB', type: '_matter._tcp.local', port: 5542 }]);
  assert.equal((await findAdded([host], '00AA-00BB', { port: dns.port, timeout: 2000 })).port, 5541);
  assert.equal(await findAdded([host], '00AA-00EE', { port: dns.port, timeout: 300 }), null);
  dns.close();
});

test('Matter: a robot vacuum, a smoke alarm and the air', { timeout: 60_000 }, async () => {
  const did = [];
  const fake = await matter(async (node, { Endpoint }) => {
    const B = await import('@matter/main/behaviors');
    const { RoboticVacuumCleanerDevice } = await kind('robotic-vacuum-cleaner');
    const { SmokeCoAlarmDevice } = await kind('smoke-co-alarm');
    const { AirQualitySensorDevice } = await kind('air-quality-sensor');
    const ok = { commandResponseState: { errorStateId: 0 } };
    class Operate extends B.RvcOperationalStateServer {
      pause() { did.push('pause'); this.state.operationalState = 2; return ok; }
      resume() { did.push('resume'); this.state.operationalState = 1; return ok; }
      goHome() { did.push('home'); this.state.operationalState = 0x40; return ok; }
    }
    const vacuum = new Endpoint(RoboticVacuumCleanerDevice.with(Operate, B.RvcCleanModeServer, B.ServiceAreaServer), {
      id: 'vacuum',
      rvcRunMode: { supportedModes: [{ label: 'Idle', mode: 1, modeTags: [{ value: 0x4000 }] }, { label: 'Cleaning', mode: 2, modeTags: [{ value: 0x4001 }] }], currentMode: 1 },
      rvcCleanMode: { supportedModes: [{ label: 'Vacuum', mode: 1, modeTags: [{ value: 0x4001 }] }, { label: 'Mop', mode: 2, modeTags: [{ value: 0x4002 }] }], currentMode: 1 },
      rvcOperationalState: { phaseList: null, currentPhase: null, operationalStateList: [0, 1, 2, 3, 0x40, 0x41, 0x42].map((operationalStateId) => ({ operationalStateId })), operationalState: 0x42, operationalError: { errorStateId: 0 } },
      serviceArea: { supportedAreas: [{ areaId: 7, mapId: null, areaInfo: { locationInfo: { locationName: 'Kitchen', floorNumber: null, areaType: null }, landmarkInfo: null } }], selectedAreas: [] },
    });
    await node.add(vacuum);
    const alarm = new Endpoint(SmokeCoAlarmDevice.with(B.SmokeCoAlarmServer.with('SmokeAlarm', 'CoAlarm')), { id: 'alarm', smokeCoAlarm: { expressedState: 0, smokeState: 0, coState: 0, batteryAlert: 0, testInProgress: false, hardwareFaultAlert: false, endOfServiceAlert: 0 } });
    await node.add(alarm);
    const air = new Endpoint(AirQualitySensorDevice.with(B.CarbonDioxideConcentrationMeasurementServer.with('NumericMeasurement')), { id: 'air', airQuality: { airQuality: 1 }, carbonDioxideConcentrationMeasurement: { measuredValue: 612.4, minMeasuredValue: 0, maxMeasuredValue: 5000, measurementUnit: 0, measurementMedium: 0 } });
    await node.add(air);
    return { vacuum, alarm, air };
  }, { about: { productName: 'Robot' } });
  const hub = emptyHome(fake);
  await add(hub, fake);
  const dev = (k, unit) => hub.devices().find((d) => d.kind === k && d.meta.unit === unit);
  const { vacuum, alarm } = fake.parts;
  assert.deepEqual(dev('vacuum').meta.extraKeys, [{ id: 'room:7', name: 'Kitchen', group: 'Clean one room' }, { id: 'way:1', name: 'Vacuum', group: 'Way of cleaning' }, { id: 'way:2', name: 'Mop', group: 'Way of cleaning' }]);
  assert.deepEqual([dev('vacuum').state.cleaning, dev('vacuum').state.active, dev('sensor', 'ppm').state.value, dev('sensor').state.smoke], ['docked', ['way:1'], 612.4, false]);
  await hub.command(dev('vacuum').id, { key: 'way:2' });
  await hub.command(dev('vacuum').id, { key: 'room:7' });
  await until(() => vacuum.state.rvcRunMode.currentMode === 2 && vacuum.state.serviceArea.selectedAreas[0] === 7 && vacuum.state.rvcCleanMode.currentMode === 2, 'the kitchen');
  await vacuum.set({ rvcOperationalState: { operationalState: 1 } });
  await until(() => dev('vacuum').state.cleaning === 'cleaning', 'it to clean');
  await hub.command(dev('vacuum').id, { clean: 'pause' });
  await until(() => hub.reports.get(dev('vacuum').id).cleaning?.value === 'paused', 'it to say that it paused');
  await hub.command(dev('vacuum').id, { clean: 'start' });
  await hub.command(dev('vacuum').id, { clean: 'dock' });
  await until(() => dev('vacuum').state.cleaning === 'returning', 'it to go back');
  assert.deepEqual(did, ['pause', 'resume', 'home']);
  await alarm.set({ smokeCoAlarm: { coState: 2 } });
  await until(() => dev('sensor').state.smoke && dev('sensor').state.text === 'Carbon monoxide', 'the alarm');
});
