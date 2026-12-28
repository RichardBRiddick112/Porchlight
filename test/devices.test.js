process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });

async function until(check, what = 'condition', ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
async function home(type, fake, extra = {}) {
  const store = { data: emptyData(), save() {} };
  const hub = new Hub({ store, drivers });
  hub.automations.stopped = false;
  open.push(async () => { await hub.stop(); fake.close(); });
  const conn = await hub.addConnection(type, { host, port: fake.port, infoPort: fake.infoPort, ...extra });
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => hub.runtime.get(conn.id).status === 'ok' && hub.devices().length, `${type} to connect`);
  return { hub, conn, dev, go: (name, set) => hub.command(dev(name).id, set) };
}

test('Vera: everything on a VeraEdge, and only what changed after that', async () => {
  const fake = await fakes.vera();
  const { hub, dev, go } = await home('vera', fake);
  await until(() => dev('Color bulb')?.state.color, 'the bulb to say its color');
  assert.deepEqual(hub.devices().map((d) => d.name).sort(), ['Attic', 'Back door', 'Color bulb', 'Den ceiling fan', 'Front lock', 'Garage', 'Hall dimmer', 'Heater plug', 'Laundry leak', 'Thermostat', 'Vera scenes', 'Window shade', 'Zone 2'], 'no siren, no carbon monoxide');
  const { battery, contact } = dev('Back door').state;
  assert.equal(dev('Zone 2').state.contact, false, 'an alarm zone of no particular kind is open when it’s tripped');
  assert.deepEqual([contact, battery, dev('Laundry leak').state.leak, dev('Attic').state.temperature], [false, 80, false, 10]);
  assert.deepEqual([dev('Hall dimmer').kind, dev('Hall dimmer').state.brightness, dev('Hall dimmer').state.power, dev('Den ceiling fan').kind], ['light', 40, 12.5, 'fan']);
  assert.deepEqual([dev('Heater plug').online, dev('Hall dimmer').online], [false, true]);
  assert.deepEqual([dev('Thermostat').state.target, dev('Thermostat').state.temperature, dev('Thermostat').state.mode], [20, 21.1, 'heat']);
  assert.deepEqual(dev('Color bulb').state.color, { h: 240, s: 100 });
  assert.deepEqual([dev('Garage').state.position, dev('Window shade').state.position], [0, 30]);

  fake.change(8, { tripped: '0' });
  await until(() => dev('Back door').state.contact === true, 'the door to close');
  await go('Hall dimmer', { brightness: 75 });
  await go('Hall dimmer', { on: false });
  await go('Den ceiling fan', { speed: 66 });
  await go('Color bulb', { color: { h: 0, s: 100 } });
  await go('Thermostat', { target: 21.7 });
  await go('Thermostat', { mode: 'cool' });
  await until(() => dev('Thermostat').state.target === 25, 'the other setpoint');
  await go('Thermostat', { target: 24 });
  await go('Window shade', { position: 55 });
  await go('Window shade', { move: 'stop' });
  await go('Garage', { move: 'open' });
  await go('Vera scenes', { key: 'scene-3' });
  assert.deepEqual(fake.state.got, [
    ['4', 'Dimming1', 'SetLoadLevelTarget', '75'], ['4', 'SwitchPower1', 'SetTarget', '0'], ['5', 'Dimming1', 'SetLoadLevelTarget', '66'], ['6', 'Color1', 'SetColorRGB', '255,0,0'],
    ['10', 'TemperatureSetpoint1_Heat', 'SetCurrentSetpoint', '71'], ['10', 'HVAC_UserOperatingMode1', 'SetModeTarget', 'CoolOn'], ['10', 'TemperatureSetpoint1_Cool', 'SetCurrentSetpoint', '75'],
    ['12', 'Dimming1', 'SetLoadLevelTarget', '55'], ['12', 'WindowCovering1', 'Stop', undefined], ['14', 'SwitchPower1', 'SetTarget', '1'], ['scene 3', 'HomeAutomationGateway1', 'RunScene', undefined]]);
  await assert.rejects(go('Heater plug', { on: true }), /./, 'it does not answer the Vera');

  // Opening or closing all shades leaves the garage door alone.
  await until(() => dev('Garage').state.position === 100, 'the garage door');
  fake.state.got.length = 0;
  await hub.group({ target: 'shades', on: false }, 'Alex');
  assert.deepEqual(fake.state.got.map((g) => g[0]), ['12']);
});

test('Vera: slow locks, a restart, and a hub that is not a Vera', async () => {
  const fake = await fakes.vera();
  const { hub, conn, dev, go } = await home('vera', fake);
  await until(() => dev('Front lock')?.state.locked === true, 'the lock');
  fake.state.slowLocks = true;
  await go('Front lock', { locked: false });
  await new Promise((r) => { setTimeout(r, 700); });
  assert.equal(dev('Front lock').state.locked, false, 'what the Vera still says does not flip it back');
  fake.change(11, { locked: '0' });
  fake.change(11, { locked: '1' });
  await until(() => dev('Front lock').state.locked === true, 'someone locking it by hand');

  fake.state.devices = fake.state.devices.filter((d) => d.id !== 9);
  fake.state.devices.push({ id: 20, name: 'New plug', category: 3, room: 0, status: '1' });
  fake.restart();
  await until(() => dev('New plug')?.state.on, 'the new plug');
  assert.equal(dev('Laundry leak'), undefined);
  fake.state.fail = true;
  fake.restart();
  await until(() => hub.runtime.get(conn.id).status !== 'ok', 'an empty answer while it restarts');
  fake.state.fail = false;
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'the Vera to be back', 9000);

  const other = await fakes.hue();
  open.push(async () => other.close());
  await assert.rejects(drivers.vera.setup({ host, port: other.port }), /No Vera answered/);
});

test('WLED: brightness and color', async () => {
  const fake = await fakes.wled();
  const { dev, go } = await home('wled', fake);
  assert.deepEqual(dev('Shelf strip').state.color, { h: 38, s: 100 });
  await go('Shelf strip', { brightness: 100, color: { h: 240, s: 100 } });
  assert.equal(fake.state.bri, 255);
  assert.deepEqual(fake.state.seg[0].col[0], [0, 0, 255]);
});

test('Shelly, first generation', async () => {
  const fake = await fakes.shelly1();
  const { dev, go } = await home('shelly', fake);
  assert.equal(dev('Heater').state.power, 12.5);
  await go('Heater', { on: true });
  await go('Old Shelly', { brightness: 75 });
  assert.equal(fake.state.relays[0].ison, true);
  assert.equal(fake.state.lights[0].brightness, 75);
});

test('Shelly, newer generation with a password', async () => {
  const fake = await fakes.shelly2(0, { password: 'pa55word' });
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('shelly', { host, port: fake.port }), /has a password/);
  await assert.rejects(hub.addConnection('shelly', { host, port: fake.port, password: 'nope' }), /didn't work/);
  const { dev, go } = await home('shelly', fake, { password: 'pa55word' });
  assert.equal(dev('New Shelly temperature').state.humidity, 44);
  await go('Pump', { on: false });
  await go('Shade', { position: 20 });
  assert.equal(fake.state['switch:0'].output, false);
  assert.equal(fake.state['cover:0'].current_pos, 20);
  await go('Shade', { move: 'open' });
  assert.equal(fake.state['cover:0'].current_pos, 100);
  await go('New Shelly 1', { brightness: 90 });
  assert.deepEqual([fake.state['light:0'].output, fake.state['light:0'].brightness], [true, 90]);
});

test('Tasmota: relay, light and fan', async () => {
  const fake = await fakes.tasmota();
  const { dev, go } = await home('tasmota', fake);
  assert.equal(dev('Bench relay').kind, 'switch');
  assert.equal(dev('Bench lamp').kind, 'light');
  await go('Bench relay', { on: true });
  await go('Bench lamp', { color: { h: 30, s: 50 }, brightness: 20 });
  await go('Bench fan', { speed: 66 });
  assert.equal(fake.state.POWER1, 'ON');
  assert.equal(fake.state.HSBColor.startsWith('30,50'), true);
  assert.equal(fake.state.Dimmer, 20);
  assert.equal(fake.state.FanSpeed, 2);
  await go('Bench fan', { on: false });
  assert.equal(fake.state.FanSpeed, 0);
});

test('Bond: ceiling fan with a light, and a shade', async () => {
  const fake = await fakes.bond();
  const { hub, dev, go } = await home('bond', fake);
  assert.equal(dev('Porch fan').meta.speeds, 6);
  await go('Porch fan', { speed: 50 });
  assert.equal(fake.state.dev.a1.speed, 3);
  await go('Porch fan light', { brightness: 80 });
  assert.deepEqual([fake.state.dev.a1.light, fake.state.dev.a1.brightness], [1, 80]);
  const lightsOff = async () => { await until(() => dev('Porch fan light').state.on, 'the light'); await hub.group({ target: 'lights', on: false }); return fake.state.dev.a1.light; };
  const { createApi } = await import('../server/core/api.js');
  const move = (section) => createApi(hub, {}).call('device.update', { id: dev('Porch fan light').id, section }, { name: 'Alex', role: 'owner' });
  await move('fans');
  assert.equal(await lightsOff(), 1, 'listed with the fans, so "all lights" leaves it alone');
  await move('lights');
  assert.equal(await lightsOff(), 0);
  await go('Shade', { move: 'close' });
  assert.equal(fake.state.dev.b2.open, 0);
});

test('Bond: explains what to do when it is locked', async () => {
  const fake = await fakes.bond();
  fake.state.locked = true;
  open.push(() => fake.close());
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('bond', { host, port: fake.port }), /Unplug it/);
});

test('Roku: power, apps, play and the blocked-remote message', async () => {
  const fake = await fakes.roku();
  const { dev, go } = await home('roku', fake);
  const name = 'Den & Office TV';
  assert.deepEqual(dev(name).meta.sources.map((s) => s.name), ['Netflix', 'HDMI 1']);
  await go(name, { playback: 'play' });
  assert.equal(fake.state.playing, 'play');
  await go(name, { playback: 'play' });
  assert.equal(fake.state.playing, 'play', 'pressing play twice must not pause');
  await go(name, { source: 'tvinput.hdmi1' });
  assert.equal(fake.state.app, 'tvinput.hdmi1');
  await go(name, { on: false });
  assert.equal(fake.state.on, false);
  fake.state.limited = true;
  await assert.rejects(go(name, { key: 'up' }), /Control by mobile apps/);
});

test('Roku: a streaming box, and what to do when it can’t be added', async () => {
  const box = await fakes.roku(0, { box: true });
  const { dev } = await home('roku', box);
  const ultra = dev('Living room Roku');
  assert.deepEqual([ultra.model, ultra.meta.box, ultra.caps.includes('on')], ['Roku Ultra', true, false]);
  const add = (at) => new Hub({ store: { data: emptyData(), save() {} }, drivers }).addConnection('roku', at);
  box.state.limited = true;
  await assert.rejects(add({ host, port: box.port }), /blocking this app.*Network access/);
  box.state.limited = false;
  box.state.blocked = true;
  await assert.rejects(add({ host, port: box.port }), /blocking this app/);
  assert.deepEqual(await drivers.roku.probe({ host, port: box.port }), { uid: '', name: 'Roku', config: { host } }, 'the search still shows it');
  const other = await fakes.wled();
  open.push(() => other.close());
  await assert.rejects(add({ host, port: other.port }), /Roku/);
  await assert.rejects(add({ host, port: 1 }), /doesn’t answer like a Roku/);
});

test('Sonos: play, volume and what is playing', async () => {
  const fake = await fakes.sonos();
  const { dev, go } = await home('sonos', fake);
  const name = 'Kitchen speaker';
  assert.equal(dev(name).state.title, 'Rock & Roll');
  await go(name, { playback: 'play' });
  await go(name, { volume: 35 });
  await go(name, { muted: true });
  assert.deepEqual([fake.state.state, fake.state.volume, fake.state.mute], ['PLAYING', 35, 1]);
});

test('Kasa: older power strip on port 9999', async () => {
  const fake = await fakes.kasaOld();
  const { dev, go } = await home('tplink', fake);
  assert.equal(dev('Printer').state.on, true);
  await go('Lamp', { on: true });
  assert.deepEqual(fake.state.system.get_sysinfo.children.map((c) => c.state), [1, 1]);
});

test('Tapo: encrypted bulb, wrong password, and signing in again after a dropped session', async () => {
  const fake = await fakes.tapo();
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('tplink', { host, port: fake.port }), /needs your TP-Link account/);
  await assert.rejects(hub.addConnection('tplink', { host, port: fake.port, email: 'alex@example.com', password: 'bad' }), /didn't work/);
  const { hub: h, dev, go } = await home('tplink', fake, { email: 'alex@example.com', password: 'hunter22' });
  assert.equal(dev('Reading light').state.ct, 2700);
  await go('Reading light', { brightness: 80 });
  assert.deepEqual([fake.state.device_on, fake.state.brightness], [true, 80]);
  fake.drop();
  await go('Reading light', { on: false });
  assert.equal(fake.state.device_on, false);
  assert.equal(h.data.shared.tplink.email, 'alex@example.com');
});

test('LG: pairing, volume, buttons, and going off cleanly', async () => {
  const fake = await fakes.lg();
  fake.state.accept = false;
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('lg', { host, port: fake.port }), /TV said no/);
  fake.state.accept = true;
  const { conn, hub: h, dev, go } = await home('lg', fake);
  assert.equal(conn.config.key, 'lg-key');
  await until(() => dev('LG TV').state.volume === 15, 'volume');
  assert.deepEqual(dev('LG TV').meta.sources.map((s) => s.name), ['HDMI 1', 'Netflix']);
  await go('LG TV', { volume: 22 });
  await go('LG TV', { key: 'home' });
  await until(() => fake.state.buttons.includes('HOME'), 'button press');
  assert.equal(fake.state.volume, 22);
  await go('LG TV', { on: false });
  await until(() => dev('LG TV').state.on === false, 'off');
  assert.equal(h.runtime.get(conn.id).status, 'ok');
});

test('Samsung: pairing key is kept, buttons and apps work', async () => {
  const fake = await fakes.samsung();
  const { conn, dev, go } = await home('samsung', fake);
  assert.equal(conn.config.token, 'sam-token');
  await until(() => dev('Samsung 7')?.state.on, 'on');
  await go('Samsung 7', { key: 'volumeUp' });
  await go('Samsung 7', { source: '111299001912' });
  await go('Samsung 7', { on: false });
  await until(() => fake.state.sent.length === 3, 'buttons');
  assert.deepEqual(fake.state.sent, ['KEY_VOLUP', '111299001912', 'KEY_POWER']);
  assert.equal(fake.state.asked.get('token'), 'sam-token');
});

test('Samsung with IP Remote: exact inputs, volume, apps, and pairing again', async () => {
  const fake = await fakes.samsungIp();
  const s = fake.state;
  const closed = { port: 1, infoPort: 1, ipPort: fake.ipPort }; // newer TVs don't have the older ports
  s.allow = false;
  const nobody = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(nobody.addConnection('samsung', { host, ...closed }), /didn’t allow/);
  await assert.rejects(nobody.addConnection('samsung', { host, ...closed, ipPort: 1 }), /IP Remote/);
  s.allow = true;
  const { hub, conn, dev, go } = await home('samsung', fake, closed);
  const tv = () => dev('Samsung TV').state;
  assert.equal(conn.config.token, 'tv-token-1');
  await until(() => tv().volume === 12, 'volume');
  assert.deepEqual(tv(), { on: true, muted: false, source: 'HDMI1', volume: 12 });

  await go('Samsung TV', { source: 'HDMI2' });
  await go('Samsung TV', { volume: 0 });
  await go('Samsung TV', { muted: true });
  for (const key of ['up', 'home', 'volumeUp', 'channelDown', 'pictureModeControl pictureMode=Movie']) await go('Samsung TV', { key });
  await go('Samsung TV', { playback: 'pause' });
  await go('Samsung TV', { raw: 'ambient' });
  await go('Samsung TV', { raw: 'backlightControl backlight=30' });
  await assert.rejects(go('Samsung TV', { raw: 'what is this?' }), /name of a button/);
  assert.deepEqual(s.got, [['inputSourceControl', 'HDMI2'], ['directVolumeControl', 0], ['muteControl', 'muteOn'], ['remoteKeyControl', 'cursorUp'], ['remoteKeyControl', 'firstScreen'], ['volumeUpDnControl', 'volumeUp'],
    ['channelUpDnControl', 'channelDn'], ['pictureModeControl', 'Movie'], ['remoteKeyControl', 'pause'], ['remoteKeyControl', 'ambient'], ['backlightControl', 30]]);
  await until(() => tv().volume === 0 && tv().muted, 'the new volume');
  await assert.rejects(go('Samsung TV', { source: 'HDMI4' }), /plugged in/);
  assert.equal(tv().source, 'HDMI2');

  await go('Samsung TV', { source: 'netflix' });
  s.volume = 5;
  await until(() => tv().volume === 5, 'another look');
  assert.equal(tv().source, 'netflix', 'an open app stays chosen');
  s.tv.inputSource = 'HDMI3';
  await until(() => tv().source === 'HDMI3', 'a change with the TV remote', 8000);
  s.apps = false;
  await assert.rejects(go('Samsung TV', { source: 'hulu' }), /open that one/);

  await go('Samsung TV', { on: false });
  assert.equal(s.tv.power, 'powerOff');
  await go('Samsung TV', { on: true, source: 'HDMI1' });
  assert.deepEqual([s.tv.power, s.tv.inputSource], ['powerOn', 'HDMI1']);

  s.token = 'someone-else';
  await assert.rejects(go('Samsung TV', { volume: 9 }), /Pair again/);
  await hub.configure(conn.id, { pair: true, homeHost: async (h) => h });
  assert.equal(conn.config.token, 'tv-token-2');
  await until(() => dev('Samsung TV').online, 'working again');
});

test('Google Cast: volume and pause', async () => {
  const fake = await fakes.cast();
  const { dev, go } = await home('cast', fake);
  await until(() => dev('Bedroom speaker').state.title === 'Song', 'track');
  assert.equal(dev('Bedroom speaker').kind, 'media');
  await go('Bedroom speaker', { volume: 55 });
  await go('Bedroom speaker', { playback: 'pause' });
  await until(() => fake.state.player === 'PAUSED', 'pause');
  assert.equal(fake.state.volume.level, 0.55);
});

test('Zigbee: every kind of device, and two sockets on one plug', async () => {
  const fake = await fakes.zigbee(0, { login: ['me', 'pw'] });
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('zigbee', { host, port: fake.port }), /password didn't work/);
  const { dev, go } = await home('zigbee', fake, { username: 'me', password: 'pw' });
  await until(() => dev('lounge/lamp')?.state.brightness === 50, 'lamp state');
  assert.equal(dev('back door').state.contact, false);
  await until(() => dev('double plug left').online === false, 'availability');
  assert.equal(dev('double plug left').state.on, true);
  assert.equal(dev('double plug right').state.on, false);
  assert.equal(dev('radiator').state.temperature, 18.5);
  assert.equal(dev('lock').state.locked, true);
  await go('lounge/lamp', { brightness: 100 });
  await go('radiator', { target: 22 });
  await go('lock', { locked: false });
  await until(() => fake.state.sent.length === 3, 'messages');
  assert.deepEqual(fake.state.sent, [['lounge/lamp', { state: 'ON', brightness: 254 }], ['radiator', { occupied_heating_setpoint: 22 }], ['lock', { state: 'UNLOCK' }]]);
});

test('A device that vanishes is reported, and a failed command is undone', async () => {
  const fake = await fakes.wled();
  const { hub, conn, dev, go } = await home('wled', fake);
  await until(() => dev('Shelf strip').state.on === true, 'on');
  fake.close();
  await assert.rejects(go('Shelf strip', { on: false }), /didn't respond/);
  assert.equal(dev('Shelf strip').state.on, true);
  await until(() => hub.runtime.get(conn.id).status === 'error', 'error status', 15000);
  await assert.rejects(go('Shelf strip', { on: false }), /isn't responding/);
  assert.ok(hub.data.activity.some((a) => /stopped responding/.test(a.text)));
});

test('Addresses outside the home are refused', async () => {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  for (const bad of ['8.8.8.8', '169.254.169.254', 'not an address!']) await assert.rejects(hub.addConnection('wled', { host: bad }), /home network|look right/);
});
