import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import { hikvision } from './fake-camera.js';

const { digestAnswer } = await import('../server/lib/digest.js');
const camera = async (o) => { const c = await hikvision(o); open.push(() => c.close()); return c; };
const add = (a, c, more = {}) => a.call('connection.add', { type: 'hikvision', config: { host: '127.0.0.1', port: c.port, password: 'secret1', ...more } });

test('shows live video, with one connection to the camera for everyone who watches', async () => {
  const [a, cam] = [await app(), await camera()];
  assert.equal((await add(a, cam)).name, 'Front yard');
  const d = await until(() => a.hub.devices().find((x) => x.online), 'the camera');
  assert.deepEqual([d.kind, d.name, d.model, d.meta], ['camera', 'Front yard', 'Hikvision DS-2CD1347G2-LUF', { video: true, sharp: true }]);
  assert.equal(JSON.stringify(await a.call('snapshot')).includes('secret1'), false);

  const one = a.look({ id: d.id });
  await until(() => one.bytes.length > 10, 'video');
  assert.deepEqual(one.said, [{ type: 'video', codec: 'avc1.4d4016' }]);
  assert.equal(one.bytes[0].subarray(4, 8).toString(), 'ftyp');
  assert.ok(one.bytes.slice(1).every((b) => b.subarray(4, 8).toString() === 'moof'));
  const two = a.look({ id: d.id });
  await until(() => two.bytes.length > 10, 'video for the second one');
  assert.deepEqual([two.bytes[0].equals(one.bytes[0]), two.bytes[1].equals(one.bytes[1])], [true, true], 'a newcomer starts at the last whole picture');
  assert.deepEqual([cam.playing, cam.sessions, cam.paths], [1, 1, ['102']]);
  const large = a.look({ id: d.id, sharp: 1 });
  await until(() => large.bytes.length > 2, 'the large picture');
  assert.deepEqual(cam.paths, ['102', '101']);
  const photos = a.look({ id: d.id, stills: 1 });
  await until(() => photos.bytes.length > 1, 'photos');
  assert.deepEqual([photos.said, photos.bytes[0].readUInt16BE(0)], [[{ type: 'stills' }], 0xffd8]);

  const stranger = a.look({ id: d.id }, {});
  const site = a.look({ id: d.id }, { ...a.signedIn(), origin: 'http://evil.example' });
  await until(() => stranger.code && site.code, 'the refusals');
  assert.deepEqual([stranger.code, site.code], [401, 401]);
  const nothing = a.look({ id: 'gone' });
  await until(() => nothing.closed, 'the answer');
  assert.equal(nothing.said[0].type, 'problem');

  cam.drop();
  await until(() => large.closed, 'telling the screen that the picture is gone');
  assert.equal(large.said.at(-1).type, 'problem');
});

test('offers to change video that browsers can’t play, and otherwise shows photos', async () => {
  const [a, cam] = [await app(), await camera({ small: 'H.265', large: 'H.265', serial: 'S2' })];
  const { ask } = await add(a, cam);
  assert.deepEqual(ask.fields[0].options.map((o) => o.value), ['small', 'both', 'leave']);
  assert.deepEqual(cam.changes, [], 'nothing changes before someone chose');
  await add(a, cam, { video: 'leave' });
  const [d] = await until(() => a.hub.devices(), 'the camera');
  assert.deepEqual(d.meta, { video: false, sharp: false });
  const photos = a.look({ id: d.id });
  await until(() => photos.bytes.length, 'a photo');
  assert.equal(photos.said[0].type, 'stills');
  await add(a, cam, { video: 'small' });
  await until(() => a.hub.devices()[0].meta.video, 'the change');
  assert.deepEqual([cam.changes, cam.formats[101], a.hub.devices().length], [['102'], 'H.265', 1]);

  // The camera's web address works but its video doesn't.
  const half = await camera({ video: false, serial: 'S3' });
  await add(a, half);
  const other = await until(() => a.hub.devices().find((x) => x.id !== d.id && x.online), 'the other camera');
  const seen = a.look({ id: other.id });
  await until(() => seen.bytes.length, 'a photo instead');
  assert.deepEqual(seen.said, [{ type: 'stills' }]);
});

test('stops trying after one wrong password, so the camera doesn’t lock itself', async () => {
  const [a, cam] = [await app(), await camera({ serial: 'S4' })];
  await assert.rejects(add(a, cam, { password: 'wrong' }), /refused the name or password/);
  assert.equal(cam.wrong, 1);
  const { id } = await add(a, cam);
  await until(() => a.hub.devices().some((x) => x.online), 'the camera');
  cam.password = 'changed1';
  await a.call('connection.retry', { id });
  await until(() => a.hub.runtime.get(id)?.status === 'error', 'noticing');
  const [d] = a.hub.devices();
  for (let i = 0; i < 3; i += 1) { const s = a.look({ id: d.id }); await until(() => s.closed, 'the answer'); assert.match(s.said[0].message, /refused/); }
  await new Promise((r) => { setTimeout(r, 1500); });
  assert.equal(cam.wrong, 2);
  await a.call('connection.configure', { id, values: { password: 'changed1' } });
  await until(() => a.hub.devices()[0].online, 'working again');
});

test('a camera activity leaves what’s on in the room alone', async () => {
  const [a, cam] = [await app(), await camera({ serial: 'S5' })];
  await add(a, cam);
  await a.call('connection.add', { type: 'demo', config: {} });
  const eye = await until(() => a.hub.devices().find((x) => x.kind === 'camera'), 'the camera');
  const tv = a.hub.devices().find((x) => x.kind === 'tv');
  const room = await a.call('room.save', { name: 'Den' });
  const movie = await a.call('activity.save', { name: 'Watch TV', roomId: room.id, deviceIds: [tv.id], controlId: tv.id, steps: [{ type: 'device', deviceId: tv.id, set: { on: true } }] });
  const see = await a.call('activity.save', { name: 'Security camera', icon: 'camera', roomId: room.id, endpoint: { deviceId: eye.id }, deviceIds: [eye.id], controlId: eye.id, steps: [] });
  await assert.rejects(a.call('activity.save', { name: 'Nothing', roomId: room.id, deviceIds: [], steps: [] }), /at least one/);
  await a.call('activity.start', { id: movie.id });
  await until(() => a.hub.activities.runs.get(room.id)?.phase === 'on', 'the TV');
  await a.call('activity.start', { id: see.id });
  await new Promise((r) => { setTimeout(r, 100); });
  assert.equal(a.hub.data.current[room.id], movie.id);
  assert.equal(a.hub.device(tv.id).state.on, true);
  await a.hub.removeConnection(eye.connId);
  assert.deepEqual(a.hub.data.activities.find((x) => x.id === see.id).deviceIds, []);
});

test('tells what the camera sees, and starts automations with it', async () => {
  const [a, cam] = [await app(), await camera({ serial: 'S6', motion: false, tells: false })];
  const { ask } = await add(a, cam);
  assert.deepEqual([ask.fields.map((f) => f.key), cam.motion, cam.tells], [['report'], false, false]);
  await add(a, cam, { report: 'yes' });
  assert.deepEqual([cam.motion, cam.tells], [true, true]);
  const eye = () => a.hub.devices().find((x) => x.kind === 'camera');
  await until(() => eye()?.state.line === false, 'what it can report');
  assert.deepEqual(eye().state, { motion: false, line: false, person: false, vehicle: false });
  await a.call('connection.add', { type: 'demo', config: {} });
  const light = a.hub.devices().find((x) => x.kind === 'light' && !x.state.on);
  await a.call('automation.save', { name: 'Light for people', trigger: { type: 'device', deviceId: eye().id, prop: 'person', op: 'is', value: true }, actions: [{ type: 'device', deviceId: light.id, set: { on: true } }] });
  cam.alert('VMD');
  await until(() => eye().state.motion, 'movement');
  assert.deepEqual([eye().state.person, a.hub.device(light.id).state.on], [false, false]);
  cam.alert('VMD', 'active', '<DetectionRegionList><DetectionRegionEntry><targetType>human</targetType></DetectionRegionEntry></DetectionRegionList>');
  await until(() => a.hub.device(light.id).state.on, 'the light');
  cam.alert('VMD', 'inactive');
  await until(() => !eye().state.motion, 'the end of it');
  cam.alert('linedetection');
  await until(() => eye().state.line, 'the line');
  for (const res of cam.listeners) res.destroy();
  await until(() => !eye().state.line && !eye().state.person, 'forgetting it when the camera is gone');
  await until(() => cam.listeners.size === 1, 'listening again');
  assert.equal(cam.wrong, 0);

  const shy = await camera({ serial: 'S7', events: 403 });
  await add(a, shy);
  const other = await until(() => a.hub.devices().find((x) => x.kind === 'camera' && x.meta.deaf), 'the reason');
  assert.match(other.meta.deaf, /Notify Surveillance Center/);
  assert.equal(other.online, true);
});

test('answers every kind of sign-in question', () => {
  const ask = { method: 'GET', uri: '/dir/index.html', user: 'Mufasa', password: 'Circle Of Life' };
  // The example from the standard itself, in its form without extras.
  assert.match(digestAnswer('Digest realm="testrealm@host.com", nonce="dcd98b7102dd2f0e8b11d0f600bfb0c093"', ask), /response="670fd8c2df070c60b045671b8b24ff02"/);
  assert.match(digestAnswer('Digest realm="x", nonce="y", algorithm=SHA-256, qop="auth"', ask), /algorithm=SHA-256.*qop=auth/);
  assert.match(digestAnswer(['Basic realm="x"'], ask), /^Basic /);
  assert.equal(digestAnswer('Negotiate', ask), null);
});
