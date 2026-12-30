import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, drivers, emptyHome, home, host, refuses, until } from './helpers.js';
import * as fakes from './fake-hubs.js';

const { answer } = await import('../server/core/assistant.js');
const { newId } = await import('../server/core/id.js');
const { deviceTriggerWords, triggersOf } = await import('../server/core/triggers.js');
const { status } = await import('../web/src/words.js');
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

test('Aqara: the hub, its alarm, wireless buttons and every zone', async () => {
  const fake = await fakes.aqara();
  const hub = emptyHome(fake);
  const { probe } = hub.drivers.aqara;
  assert.deepEqual(await probe({ host, findPort: fake.findPort }), { uid: 'AA:BB:CC:DD:EE:0F', name: 'Hallway', config: { host } });
  const config = { host, findPort: fake.findPort };
  assert.match((await hub.addConnection('aqara', config)).ask.text, /bottom or the back of the hub/);
  await hub.addConnection('aqara', { ...config, pin: '03145154' });
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => dev('Air Monitor')?.state.temperature === 21 && dev('Air Monitor').online, 'the hub');
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind]), [['Alarm', 'switch'], ['Contact Sensor', 'sensor'], ['Programmable Switch', 'sensor'], ['Remote button 1', 'sensor'], ['Remote button 2', 'sensor'],
    ['Presence Sensor', 'sensor'], ['Presence Sensor Sofa', 'sensor'], ['Presence Sensor Desk', 'sensor'], ['Air Monitor', 'sensor']]);
  assert.deepEqual([dev('Contact Sensor').state.contact, dev('Contact Sensor').state.battery, dev('Presence Sensor').state.motion, dev('Presence Sensor').state.value, dev('Presence Sensor Sofa').state.motion, dev('Air Monitor').state.airQuality, dev('Remote button 2').state.battery], [true, 90, false, 312, true, 'Good', undefined]);
  assert.equal(status(dev('Air Monitor'), hub.data.home), '70°, Air: good');

  // Buttons
  const names = (name) => triggersOf(dev(name)).map((t) => t.name);
  assert.deepEqual(names('Programmable Switch').slice(0, 3), ['Is pressed', 'Is pressed twice', 'Is held']);
  assert.deepEqual(names('Remote button 1').slice(0, 2), ['Is pressed', 'Battery goes above']);
  const rule = (deviceId, value) => ({ id: newId(), name: value, on: true, trigger: { type: 'device', deviceId, prop: 'press', op: 'is', value, minutes: 0 } });
  const button = dev('Programmable Switch');
  assert.equal(deviceTriggerWords(rule(button.id, 'double').trigger, button, hub.data.home), 'When Programmable Switch is pressed twice');
  const seen = [];
  const { onState } = hub.automations;
  hub.automations.onState = function heard(id, prev, next, changed) { if (changed.includes('press') && next.press) seen.push([hub.data.devices[id].name, next.press]); return onState.call(this, id, prev, next, changed); };
  fake.change(34, 3402, 0);
  await until(() => seen.length === 1, 'a press');
  assert.equal(status(dev('Programmable Switch'), hub.data.home), 'Pressed');
  fake.change(34, 3402, 0);
  fake.change(35, 3522, 0);
  await until(() => seen.length === 3, 'the same press again, and another button');
  assert.deepEqual(seen, [['Programmable Switch', 'single'], ['Programmable Switch', 'single'], ['Remote button 2', 'single']]);
  await until(() => dev('Programmable Switch').state.press === '', 'the press to be over');

  // The alarm: it's only on once the hub says so.
  const say = () => status(dev('Alarm'), hub.data.home);
  assert.deepEqual([say(), dev('Alarm').state.mode, dev('Alarm').meta.modes], ['Off', 'off', ['off', 'home', 'away', 'night']]);
  await hub.command(dev('Alarm').id, { key: 'away' });
  assert.deepEqual([fake.value(1, 1604), say()], [1, 'Off, Away comes next']);
  fake.change(1, 1603, 1);
  await until(() => say() === 'Away', 'the alarm to be on');
  fake.change(1, 1603, 4);
  await until(() => dev('Alarm').state.alarm, 'the alarm to go off');
  assert.deepEqual([say(), dev('Alarm').state.active], ['Alarm is going off', ['away']]);
  const by = async (what) => {
    let said;
    await answer(hub, async ({ talk }) => { const last = talk.at(-1); if (last.from !== 'home') return { calls: [{ id: '1', ...what }] }; [said] = last.results; return { text: 'ok' }; }, { text: 'x' }, { id: 'm', name: 'Sam', role: 'owner' });
    return said;
  };
  const change = (key) => ({ name: 'change_devices', args: { changes: [{ device: dev('Alarm').id, set: { key } }] } });
  assert.match((await by(change('off'))).text, /can't be switched off by voice/);
  assert.equal((await by(change('night'))).text, '{"done":true}');
  hub.data.scenes.push({ id: 'home', name: 'Home', items: [{ deviceId: dev('Alarm').id, set: { key: 'off' } }] });
  assert.match((await by({ name: 'run_scene', args: { scene: 'home' } })).text, /switches off Alarm/);
  assert.equal(fake.value(1, 1604), 2);

  // Something behind the hub that's out of reach
  fake.state.lost.add(33);
  await hub.command(dev('Alarm').id, { key: 'off' });
  await until(() => !dev('Contact Sensor').online, 'the sensor to be missed');
  assert.ok(dev('Air Monitor').online);
  fake.state.lost.clear();
  fake.change(33, 3302, 1);
  await until(() => dev('Contact Sensor').online && dev('Contact Sensor').state.contact === false, 'the sensor to be back');
});

test('Aqara: a hub that belongs to Apple’s Home app, or that isn’t accepting anyone', async () => {
  const fake = await fakes.aqara();
  fake.state.paired = { id: 'x' };
  await refuses('aqara', fake, /already paired with another app/, { findPort: fake.findPort });
  const other = await fakes.homekit();
  assert.equal(await drivers.aqara.probe({ host, findPort: other.findPort }), null);
  other.close();
  await refuses('aqara', { port: 1, close() {} }, /unplug the hub/, { findPort: 1 });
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

test('Harmony: activities, and the buttons of what it controls', async () => {
  const fake = await fakes.harmony();
  const { hub, conn, dev, go } = await home('harmony', fake);
  assert.deepEqual([conn.uid, hub.devices().length, dev('Harmony').meta.sources, dev('Harmony').state.on], ['987', 2, [{ id: '111', name: 'Watch TV' }, { id: '222', name: 'Music' }], false]);
  assert.deepEqual([dev('LG TV').kind, dev('LG TV').caps, dev('LG TV').meta.extraKeys], ['tv', ['keys'], [{ id: 'h:InputHdmi1', name: 'HDMI 1' }]]);
  await go({ source: '111' }, 'Harmony');
  await go({ key: 'up' }, 'LG TV');
  await go({ key: 'h:InputHdmi1' }, 'LG TV');
  await assert.rejects(go({ key: 'left' }, 'LG TV'), /doesn’t have this button/);
  await until(() => fake.state.got.length === 5, 'the presses');
  assert.deepEqual([fake.state.got[0], fake.state.got[1], fake.state.got[4][1].command], ['111', ['press', { command: 'DirectionUp', type: 'IRCommand', deviceId: '5' }], 'InputHdmi1']);
  fake.state.tell({ type: 'connect.stateDigest?notify', data: { activityId: '222', activityStatus: 2 } });
  await until(() => dev('Harmony').state.source === '222', 'someone using the remote');
  await go({ on: false }, 'Harmony');
  await until(() => fake.state.now === '-1' && dev('Harmony').state.on === false, 'everything off');
});

test('FRITZ!Box: both ways to sign in, and five kinds of devices', async () => {
  const me = { user: 'app', password: 'pässword' };
  await refuses('fritz', await fakes.fritz(), /didn’t accept that user name/, { ...me, password: 'x' });
  await home('fritz', await fakes.fritz({ old: true }), me);
  const fake = await fakes.fritz();
  const { hub, dev, go } = await home('fritz', fake, me);
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind]), [['Heater plug', 'switch'], ['Bath & hall', 'climate'], ['Lamp', 'light'], ['Shutter', 'cover'], ['Window', 'sensor']]);
  assert.deepEqual([dev('Heater plug').state.on, dev('Heater plug').state.temperature, dev('Bath & hall').state.target, dev('Lamp').state.brightness, dev('Lamp').state.color, dev('Shutter').state.position, dev('Window').online], [true, 21.5, 21, 50, { h: 121, s: 100 }, 80, false]);
  fake.state.sid += 1; // signed out after a while
  await go({ on: false }, 'Heater plug');
  await go({ target: 19.5 }, 'Bath & hall');
  await go({ mode: 'off' }, 'Bath & hall');
  await go({ mode: 'heat' }, 'Bath & hall');
  await go({ brightness: 30 }, 'Lamp');
  await go({ ct: 3000 }, 'Lamp');
  await go({ position: 25 }, 'Shutter');
  await go({ move: 'stop' }, 'Shutter');
  assert.deepEqual(fake.state.got.map(([, what, more]) => [what, Object.values(more).join()]), [['setswitchoff', ''], ['sethkrtsoll', '39'], ['sethkrtsoll', '253'], ['sethkrtsoll', '44'], ['setlevelpercentage', '30'], ['setsimpleonoff', '1'], ['setcolortemperature', '3000,0'], ['setlevelpercentage', '75'], ['setblind', 'stop']]);
  assert.equal(fake.state.got[0][0], '08761 0000434');
});

test('IKEA: the button on the hub, and changes that show right away', async () => {
  await refuses('ikea', await fakes.ikea({ pressed: 99 }), /Nobody pressed the button/, { patience: 10 });
  const fake = await fakes.ikea();
  const { hub, conn, dev, go } = await home('ikea', fake);
  assert.deepEqual([conn.name, conn.uid, hub.devices().length], ['Our hub', 'SN1', 4]);
  assert.deepEqual([dev('Shelf').meta.ctRange, dev('Shelf').state.color, dev('Blind').state.position, dev('Purifier').state.speed, dev('Window').online], [[2202, 6536], { h: 20, s: 50 }, 70, 30, false]);
  await go({ brightness: 80 }, 'Shelf');
  await go({ color: { h: 200, s: 40 } }, 'Shelf');
  await go({ position: 10 }, 'Blind');
  await go({ speed: 60 }, 'Purifier');
  await go({ on: false }, 'Purifier');
  assert.deepEqual(fake.state.got, [['l', { isOn: true }], ['l', { lightLevel: 80 }], ['l', { isOn: true }], ['l', { colorHue: 200, colorSaturation: 0.4 }], ['b', { blindsTargetLevel: 90 }], ['p', { motorState: 30 }], ['p', { fanMode: 'off' }]]);
  fake.state.tell({ type: 'deviceStateChanged', data: { id: 'd', isReachable: true, attributes: { isOpen: true } } });
  await until(() => dev('Window').online && dev('Window').state.contact === false, 'the window');
});

test('Z-Wave JS: every kind of device, and news as it happens', async () => {
  const fake = await fakes.zwave();
  const { hub, conn, dev, go } = await home('zwave', fake);
  assert.deepEqual([conn.uid, fake.state.schema], ['77', 35]);
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind]), [['Dimmer', 'light'], ['Strip 1', 'switch'], ['Strip 2', 'switch'], ['Back door', 'lock'], ['Back door sensor', 'sensor'], ['Shade', 'cover'], ['Heating', 'climate'], ['Cellar', 'sensor'], ['Garage', 'cover'], ['Lamp', 'light']]);
  assert.deepEqual([dev('Dimmer').state.brightness, dev('Strip 1').state.on, dev('Back door').state.locked, dev('Back door').state.battery, dev('Back door sensor').state.contact, dev('Heating').state.target, dev('Heating').state.temperature, dev('Cellar').online, dev('Lamp').state.ct], [51, true, true, 80, true, 20, 21.1, false, 2700]);
  await go({ brightness: 100 }, 'Dimmer');
  await go({ on: false }, 'Dimmer');
  await go({ on: true }, 'Strip 2');
  await go({ locked: true }, 'Back door');
  await go({ move: 'stop' }, 'Shade');
  await go({ target: 21 }, 'Heating');
  await go({ mode: 'cool' }, 'Heating');
  await go({ color: { h: 0, s: 100 } }, 'Lamp');
  await go({ move: 'close' }, 'Garage');
  assert.deepEqual(fake.state.got.map(([n, id, value]) => [n, id.property, id.propertyKey ?? id.endpoint, value]), [
    [2, 'targetValue', 0, 99], [2, 'targetValue', 0, 0], [3, 'targetValue', 2, true], [4, 'targetMode', 0, 255], [5, 'Open', 0, false], [6, 'setpoint', 1, 70], [6, 'mode', 0, 2],
    [9, 'targetColor', 0, { red: 255, green: 0, blue: 0, warmWhite: 0, coldWhite: 0 }], [8, 'targetState', 0, 0]]);
  fake.state.change(4, 113, 'Access Control', 22, { propertyKey: 'Door state (simple)' });
  fake.state.event({ source: 'node', event: 'alive', nodeId: 7 });
  await until(() => dev('Back door sensor').state.contact === false && dev('Cellar').online, 'the news');
  fake.state.status = 2;
  await assert.rejects(go({ on: true }, 'Strip 1'), /didn’t accept/);
});
