import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, home, refuses, until } from './helpers.js';
import * as fakes from './fake-speakers.js';

after(closeAll);

test('WiiM and LinkPlay: only the inputs it has, over https or http', async () => {
  const fake = await fakes.linkplay();
  const { dev, go, conn } = await home('linkplay', fake);
  await until(() => dev().state.title, 'the song');
  assert.deepEqual([conn.uid, dev().name, dev().meta.sources.map((s) => s.name)], ['FF31F09E1A2B', 'Kitchen', ['Streaming', 'Line in', 'Bluetooth', 'HDMI']]);
  assert.deepEqual([dev().state.title, dev().state.artist, dev().state.playback, dev().state.volume], ['Blå & gul', '', 'playing', 30]);
  await go({ source: 'HDMI' });
  await go({ volume: 12 });
  await go({ key: 'preset3' });
  assert.deepEqual(fake.state.got, ['setPlayerCmd:switchmode:HDMI', 'setPlayerCmd:vol:12', 'MCUKeyShortClick:3']);
  await until(() => dev().state.title === 'HDMI', 'the input');
  assert.equal((await home('linkplay', await fakes.linkplay({ secure: false }))).conn.config.secure, false);
});

test('Bose SoundTouch: the power button does both, so it looks first', async () => {
  const fake = await fakes.soundtouch();
  const { dev, go, conn } = await home('soundtouch', fake);
  await until(() => dev().state.volume === 25 && dev().meta.sources.length, 'the volume');
  assert.deepEqual([conn.uid, dev().name, dev().state.on, dev().meta.sources], ['0C8A11', 'Den & bar', false, [{ id: 'AUX/AUX', name: 'AUX IN' }]]);
  await go({ on: false });
  await go({ on: true });
  await go({ source: 'AUX/AUX' });
  await go({ volume: 9 });
  await go({ key: 'PRESET_2' });
  assert.deepEqual([fake.state.keys, fake.state.volume], [['POWER', 'PRESET_2'], 9]);
  assert.match(fake.state.selected, /source="AUX" sourceAccount="AUX"/);
  await until(() => dev().state.title === 'Song' && dev().state.source === 'AUX/AUX', 'the song');
});

test('Bluesound: inputs and presets', async () => {
  const fake = await fakes.bluesound();
  const { dev, go } = await home('bluesound', fake);
  await until(() => dev().state.title === 'So What', 'the song');
  assert.deepEqual(dev().meta.sources.map((s) => s.name), ['Bluetooth', 'Optical Input', 'Jazz FM']);
  await go({ source: 'preset/3' });
  await go({ source: 'Capture:hw:1,0/1' });
  await go({ playback: 'next' });
  assert.deepEqual(fake.state.got, ['/Preset?id=3', '/Play?url=Capture:hw:1,0/1', '/Skip']);
  await until(() => dev().state.source === 'Capture:hw:1,0/1', 'the input');
});

test('Kodi: signs in, shows the episode and opens favorites', async () => {
  await refuses('kodi', await fakes.kodi(), /user name and password/, { user: 'kodi', password: 'wrong' });
  const fake = await fakes.kodi();
  const { dev, go } = await home('kodi', fake, { user: 'kodi', password: 'secret' });
  await until(() => dev().state.title === 'Pilot', 'the episode');
  assert.deepEqual([dev().name, dev().state.artist, dev().state.playback], ['Kodi (den)', 'Lost, season 1, episode 1', 'playing']);
  await go({ playback: 'pause' });
  await go({ key: 'select' });
  await go({ source: 'videos/videodb://movies' });
  assert.deepEqual(fake.state.got.map(([m]) => m), ['Player.PlayPause', 'Input.Select', 'GUI.ActivateWindow']);
  assert.equal(fake.state.speed, 0);
});

test('Internet radio: modes, saved stations and its own volume steps', async () => {
  await refuses('frontier-silicon', await fakes.radio(), /PIN/, { pin: '9999' });
  const fake = await fakes.radio();
  const { dev, go } = await home('frontier-silicon', fake);
  assert.equal(dev().state.on, false);
  await go({ on: true });
  await until(() => dev().meta.sources?.length === 3 && dev().state.volume === 25, 'the stations');
  assert.deepEqual([dev().meta.sources.map((s) => s.name), dev().state.title, dev().state.source], [['Internet radio', 'DAB', 'Radio One'], 'BBC & more', 'mode/0']);
  await go({ volume: 100 });
  await go({ source: 'preset/0' });
  assert.equal(fake.state['sys.audio.volume'], 32);
  assert.deepEqual(fake.state.got.at(-1), ['nav.action.selectPreset', 0]);
});
