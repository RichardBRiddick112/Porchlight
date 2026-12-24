import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import { onvifCamera } from './fake-onvif.js';

const { default: onvif } = await import('../integrations/onvif.js');
const camera = async (o) => { const c = await onvifCamera(o); open.push(() => c.close()); return c; };
const add = (a, c, more = {}) => a.call('connection.add', { type: 'onvif', config: { host: '127.0.0.1', port: String(c.port), user: 'viewer', password: 'secret1', ...more } });
const eyes = (a) => a.hub.devices().filter((x) => x.kind === 'camera');

test('finds an ONVIF camera, shows its picture and moves it', async () => {
  const [a, cam] = [await app(), await camera({ clock: -3 * 3600_000 })]; // with a clock that's three hours off
  assert.deepEqual(await onvif.probe({ host: '127.0.0.1', port: cam.port }), { uid: '', name: 'Security camera', config: { host: '127.0.0.1', port: String(cam.port) }, ask: ['user', 'password'] });
  assert.equal(await onvif.probe({ host: '127.0.0.1', port: cam.video.port }), null);
  // The video of this one wants the name "admin", so its photos are what's left for "viewer".
  await add(a, cam);
  const [d] = await until(() => eyes(a).some((x) => x.online) && eyes(a), 'the camera');
  assert.deepEqual([d.name, d.model, d.caps], ['Amcrest camera', 'Amcrest IP4M-1041', ['keys']]);
  assert.deepEqual(d.meta, { video: true, sharp: true, keys: ['up', 'down', 'left', 'right'], extraKeys: [{ id: 'zoomIn', name: 'Zoom in' }, { id: 'zoomOut', name: 'Zoom out' }, { id: 'preset:1', name: 'Go to Gate & path' }] });
  assert.doesNotMatch(JSON.stringify(await a.call('snapshot')), /secret1|Channels/);
  const photos = a.look({ id: d.id, stills: 1 });
  await until(() => photos.bytes.length, 'a photo');
  for (let i = 0; i < 3; i += 1) { const s = a.look({ id: d.id }); await until(() => s.bytes.length, 'a photo instead of video'); assert.deepEqual(s.said, [{ type: 'stills' }]); }
  assert.deepEqual([cam.video.wrong, a.hub.device(d.id).online], [1, true]);
  await Promise.all([a.call('device.command', { id: d.id, set: { key: 'left' } }), a.call('device.command', { id: d.id, set: { key: 'zoomIn' } })]);
  await a.call('device.command', { id: d.id, set: { key: 'preset:1' } });
  assert.deepEqual(cam.moves, [['ContinuousMove', '-0.5,0'], ['Stop', ''], ['ContinuousMove', '0.5'], ['Stop', ''], ['GotoPreset', '1']]);
  await assert.rejects(a.call('device.command', { id: d.id, set: { key: 'preset:2' } }));
  assert.equal(cam.wrong, 0);
});

test('plays the video of an ONVIF camera', async () => {
  const [a, cam] = [await app(), await camera()];
  cam.video.anyone = true;
  await add(a, cam);
  const [d] = await until(() => eyes(a).some((x) => x.online) && eyes(a), 'the camera');
  const [small, large] = [a.look({ id: d.id }), a.look({ id: d.id, sharp: 1 })];
  await until(() => small.bytes.length > 5 && large.bytes.length > 5, 'video');
  assert.deepEqual([small.said[0].type, large.said[0].type, cam.video.paths.sort()], ['video', 'video', ['101', '102']]);
});

test('follows what an ONVIF camera sees, and leaves when it’s done', async () => {
  const [a, cam] = [await app(), await camera({ lenses: 2, mac: 'AA:BB:CC:00:11:33' })];
  const { id } = await add(a, cam);
  await until(() => cam.waiting && eyes(a).length === 2, 'both cameras');
  const [one, two] = [() => eyes(a)[0], () => eyes(a)[1]];
  assert.deepEqual([one().name, two().name, one().state, two().caps], ['Camera 1', 'Camera 2', { motion: false, person: false }, []]);
  const tell = async (...args) => { await until(() => cam.waiting, 'the next question'); cam.event(...args); };
  await tell('RuleEngine/CellMotionDetector/Motion', { IsMotion: 'true' });
  await until(() => one().state.motion, 'movement');
  assert.equal(two().state.motion, false);
  await tell('RuleEngine/MyRuleDetector/PeopleDetect', { State: 'true' }, 'Lens_2');
  await until(() => two().state.person, 'a person');
  await tell('RuleEngine/CellMotionDetector/TpSmartEvent', { IsVehicle: 'true' });
  await until(() => one().state.vehicle, 'a vehicle');
  await tell('RuleEngine/LineDetector/Crossed', { ObjectId: '15' });
  await until(() => one().state.line, 'the line');
  await tell('RuleEngine/CellMotionDetector/Motion', { IsMotion: 'false' });
  await until(() => !one().state.motion, 'the end of it');
  await tell('Device/HardwareFailure/StorageFailure', { Failed: 'true' });
  assert.deepEqual(one().state, { motion: false, person: false, vehicle: true, line: true });
  // The camera restarted and doesn't know us any more.
  cam.forget();
  await until(() => !one().state.vehicle, 'forgetting');
  await until(() => cam.waiting, 'following again', 9000);
  await a.hub.removeConnection(id);
  await until(() => cam.followers.size === 0, 'leaving');
});

test('explains what’s wrong with an ONVIF camera', async () => {
  const [a, cam] = [await app(), await camera({ h264: false, events: false, mac: 'AA:BB:CC:00:11:44' })];
  await assert.rejects(add(a, cam, { password: 'wrong' }), /separate one for ONVIF/);
  assert.equal(cam.wrong, 1);
  const { id } = await add(a, cam);
  const d = await until(() => eyes(a).find((x) => x.meta.deaf), 'the camera');
  assert.deepEqual([d.meta.video, d.online], [false, true]);
  const photos = a.look({ id: d.id });
  await until(() => photos.bytes.length, 'a photo');
  cam.password = 'changed1';
  await a.call('connection.retry', { id });
  await until(() => a.hub.runtime.get(id)?.status === 'error', 'noticing');
  for (let i = 0; i < 3; i += 1) await a.call('device.command', { id: d.id, set: { key: 'left' } }).catch(() => {});
  assert.equal(cam.wrong, 2);
});
