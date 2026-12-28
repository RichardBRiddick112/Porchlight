import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, drivers, emptyHome, home, host, refuses, until } from './helpers.js';
import * as fakes from './fake-tvs.js';
import { site } from './fake-lights.js';

after(closeAll);
/** Adds a TV that shows a number first. */
async function withCode(type, fake, answer, extra = {}) {
  const hub = emptyHome(fake);
  const { ask } = await hub.addConnection(type, { host, port: fake.port, ...extra });
  const conn = await hub.addConnection(type, { host, port: fake.port, ...extra, [ask.fields[0].key]: typeof answer === 'function' ? answer() : answer });
  const dev = () => hub.devices()[0];
  await until(() => hub.runtime.get(conn.id).status === 'ok', `${type} to connect`);
  return { hub, conn, dev, go: (set) => hub.command(dev().id, set) };
}

test('Android TV: the code, the buttons, apps, and coming back', async () => {
  const fake = await fakes.androidTv();
  const extra = { pairingPort: fake.pairingPort };
  const wrong = emptyHome({ close() {} });
  await wrong.addConnection('androidtv', { host, port: fake.port, ...extra });
  const other = `${fake.state.code.slice(0, 5)}${fake.state.code[5] === '0' ? '1' : '0'}`;
  await assert.rejects(wrong.addConnection('androidtv', { host, port: fake.port, ...extra, code: other }), /didn’t match/);
  assert.deepEqual(await drivers.androidtv.probe({ host, port: fake.pairingPort }), { uid: '00:04:4b:00:00:01', name: 'Sony BRAVIA 4K', config: { host } }, 'found without showing a code');
  const { dev, go, conn } = await withCode('androidtv', fake, () => ` ${fake.state.code.toLowerCase()} `, extra);
  assert.equal(conn.config.model, 'Sony BRAVIA 4K');
  await until(() => dev().state.volume === 20 && dev().state.source === 'com.netflix.ninja', 'the news');
  assert.deepEqual([dev().state.on, dev().caps.includes('volume')], [true, false], 'the TV only takes plus and minus');
  await go({ key: 'select' });
  await go({ key: 'playPause' });
  await go({ source: 'com.google.android.youtube.tv' });
  await go({ raw: '183' });
  await go({ on: true });
  await go({ on: false });
  await until(() => dev().state.on === false && fake.state.pongs && fake.state.got.length > 3, 'off');
  assert.deepEqual(fake.state.got, [[23, 3], [85, 3], [183, 3], [26, 3]], 'no power button for what is already on');
  assert.deepEqual(fake.state.opened, ['market://launch?id=com.google.android.youtube.tv']);
  fake.state.on = true;
  fake.drop();
  await until(() => dev().state.on, 'the TV to come back');
});

test('Sony: with a key, inputs with their own names, and its volume scale', async () => {
  await refuses('bravia', await fakes.bravia(), /Pre-Shared Key/, { key: 'wrong' });
  const fake = await fakes.bravia();
  const { dev, go, conn } = await home('bravia', fake, { key: 'sesame' });
  await until(() => dev().state.volume === 50, 'the volume');
  assert.equal(conn.uid, '5001234');
  assert.deepEqual(dev().meta.sources.map((s) => s.name), ['Xbox', 'HDMI 2', 'YouTube']);
  assert.deepEqual(dev().meta.extraKeys.map((k) => k.id), ['GGuide', 'Netflix', 'Num1'], 'only the buttons this TV has');
  await go({ volume: 100 });
  await go({ source: 'com.sony.dtv.com.google.android.youtube.tv' });
  await go({ source: 'extInput:hdmi?port=2' });
  await go({ key: 'select' });
  await go({ playback: 'pause' });
  await go({ on: false });
  assert.deepEqual(fake.state.got, [['setAudioVolume', { target: 'speaker', volume: '60' }], ['setActiveApp', { uri: 'com.sony.dtv.com.google.android.youtube.tv' }], ['setPlayContent', { uri: 'extInput:hdmi?port=2' }], ['setPowerStatus', { status: false }]]);
  assert.deepEqual(fake.state.pressed, ['code-Confirm', 'code-Pause']);
  await until(() => dev().state.on === false, 'off');
});

test('Vizio: the number on the screen, inputs and volume', async () => {
  const fake = await fakes.vizio();
  const { dev, go, conn } = await withCode('vizio', fake, '08 15');
  await until(() => dev().state.volume === 20, 'the volume');
  assert.deepEqual([conn.uid, dev().state.source, dev().meta.sources.map((s) => s.name)], ['LVZ1', 'HDMI-1', ['Cable box', 'HDMI-2']]);
  await go({ volume: 33 });
  await go({ source: 'HDMI-2' });
  await go({ muted: true });
  await go({ key: 'menu' });
  await go({ on: false });
  assert.deepEqual([fake.state.volume, fake.state.input, fake.state.mute, fake.state.on, fake.state.keys], [33, 'HDMI-2', 'On', 0, [[5, 3], [4, 8], [11, 0]]]);
  const again = await fakes.vizio();
  await assert.rejects(withCode('vizio', again, '9999'), /didn’t match/);
});

test('Philips: a new one with a number, and an old one without', async () => {
  const fake = await fakes.philips();
  const { dev, go } = await withCode('philips-tv', fake, '1234');
  await until(() => dev().state.source === 'yt', 'the app');
  assert.deepEqual([dev().state.on, dev().state.volume], [true, 25]);
  await go({ volume: 50 });
  await go({ source: 'yt' });
  await go({ key: 'AmbilightOnOff' });
  await go({ on: false });
  assert.deepEqual([fake.state.current, fake.state.launched, fake.state.keys, fake.state.power], [30, ['com.google.android.youtube.tv'], ['AmbilightOnOff', 'Standby'], 'Standby']);
  const old = await fakes.philips({ modern: false });
  const two = await home('philips-tv', old);
  await until(() => two.dev().state.source === 'hdmi1', 'the input');
  await two.go({ source: 'tv' });
  assert.equal(old.state.source, 'tv');
  await refuses('philips-tv', await site(() => [404, '']), /No Philips TV/);
});
