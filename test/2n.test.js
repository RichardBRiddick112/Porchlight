import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import { intercom } from './fake-2n.js';

const { default: driver } = await import('../integrations/2n.js');
const door = async (o) => { const c = await intercom(o); open.push(() => c.close()); return c; };
const add = (a, c, more = {}) => a.call('connection.add', { type: '2n', config: { host: '127.0.0.1', port: c.port, rtsp: c.video.rtsp, user: 'app', password: 'secret1', ...more } });
const kind = (a, k) => a.hub.devices().find((x) => x.kind === k);

test('shows who’s at the door, opens it and tells when someone rings', async () => {
  const [a, cam] = [await app(), await door()];
  assert.deepEqual(await driver.probe({ host: '127.0.0.1', port: cam.port }), { uid: '7c1eb3000005', name: 'Side gate', config: { host: '127.0.0.1' }, ask: ['user', 'password'] });
  await add(a, cam);
  await until(() => cam.waiting && kind(a, 'camera')?.state.visitor === false, 'the intercom');
  const [eye, lock] = [() => kind(a, 'camera'), () => kind(a, 'lock')];
  assert.deepEqual([eye().name, eye().meta, eye().state, lock().name, lock().state], ['Side gate', { video: false, sharp: false, doorbell: true }, { visitor: false, motion: false }, 'Side gate lock', { locked: true }]);
  assert.equal(cam.filter, 'KeyPressed,CallStateChanged,MotionDetected,SwitchStateChanged,DoorStateChanged');
  assert.equal(a.hub.devices().length, 2);
  const photos = a.look({ id: eye().id });
  await until(() => photos.bytes.length, 'a photo');
  assert.equal(cam.size, '1280x960');

  await a.call('connection.add', { type: 'demo', config: {} });
  const light = a.hub.devices().find((x) => x.kind === 'light' && !x.state.on);
  await a.call('automation.save', { name: 'Someone rings', trigger: { type: 'device', deviceId: eye().id, prop: 'visitor', op: 'is', value: true }, actions: [{ type: 'device', deviceId: light.id, set: { on: true } }] });
  await assert.rejects(a.call('automation.save', { name: 'Open sesame', trigger: { type: 'device', deviceId: eye().id, prop: 'visitor', op: 'is', value: true }, actions: [{ type: 'device', deviceId: lock().id, set: { locked: false } }] }), /can't unlock/);
  const tell = async (...args) => { await until(() => cam.waiting, 'the next question'); cam.event(...args); };
  await tell('KeyPressed', { key: '5' }); // the keypad
  await tell('MotionDetected', { state: 'in' });
  await until(() => eye().state.motion, 'movement');
  assert.equal(eye().state.visitor, false);
  await tell('KeyPressed', { key: '%1' });
  await until(() => eye().state.visitor && a.hub.device(light.id).state.on, 'the bell and the light');
  await tell('DoorStateChanged', { state: 'opened' });
  await until(() => a.hub.devices().some((x) => x.name === 'Side gate sensor' && x.state.contact === false), 'the door sensor');

  await until(() => cam.waiting, 'the next question');
  await a.call('device.command', { id: lock().id, set: { locked: false } });
  assert.deepEqual(cam.actions, [[1, 'trigger']]);
  cam.active.clear(); // it closes by itself
  await tell('SwitchStateChanged', { switch: 1, state: false });
  await until(() => lock().state.locked, 'closing');
  cam.stuck = true;
  await assert.rejects(a.call('device.command', { id: lock().id, set: { locked: false } }), /set to keep this door/);

  cam.forget(); // it restarted
  await until(() => !eye().state.motion, 'forgetting');
  await until(() => cam.waiting, 'following again', 9000);
  assert.equal(cam.wrong, 0);
  await a.hub.removeConnection(eye().connId);
  await until(() => !cam.channels.size, 'leaving');
});

test('plays an intercom’s video with a user of its own', async () => {
  const [a, cam] = [await app(), await door()];
  await assert.rejects(add(a, cam, { videoUser: 'admin', videoPassword: 'wrong' }), /refused the video user/);
  await add(a, cam, { videoUser: 'admin', videoPassword: 'secret1' });
  const eye = await until(() => kind(a, 'camera'), 'the camera');
  assert.equal(eye.meta.video, true);
  assert.doesNotMatch(JSON.stringify(await a.call('snapshot')), /secret1/);
  const seen = a.look({ id: eye.id });
  await until(() => seen.bytes.length > 5, 'video');
  assert.equal(seen.said[0].type, 'video');
});

test('says what to switch on in the intercom, and stops after a wrong password', async () => {
  const [a, cam] = [await app(), await door({ off: ['log', 'camera'] })];
  await assert.rejects(add(a, cam, { password: 'wrong' }), /Services, HTTP API/);
  assert.equal(cam.wrong, 1);
  const { ask } = await add(a, cam);
  assert.match(ask.text, /switch on Camera and Logging/);
  assert.ok((await add(a, cam, { missing: 'again' })).ask);
  cam.off = ['log'];
  const { id } = await add(a, cam, { missing: 'go' });
  await until(() => kind(a, 'camera')?.meta.deaf, 'the reason');
  await until(() => kind(a, 'lock').state.locked, 'the lock');
  cam.password = 'changed1';
  await a.call('connection.retry', { id });
  await until(() => a.hub.runtime.get(id)?.status === 'error', 'noticing');
  for (let i = 0; i < 3; i += 1) await a.call('device.command', { id: kind(a, 'lock').id, set: { locked: false } }).catch(() => {});
  assert.deepEqual([cam.wrong, cam.actions], [2, []]);
});

test('carries sound both ways, for one person at a time', async () => {
  const [a, cam] = [await app(), await door()];
  await add(a, cam, { videoUser: 'admin', videoPassword: 'secret1' });
  const eye = await until(() => kind(a, 'camera'), 'the camera');
  assert.equal(eye.meta.talk, true);
  const one = a.talk({ id: eye.id });
  await until(() => one.said[0]?.type === 'ready' && one.bytes.length > 3, 'sound from the door');
  assert.ok(one.bytes[0].every((b) => b === 0x55));
  const two = a.talk({ id: eye.id });
  await until(() => two.closed, 'being turned away');
  assert.match(two.said[0].message, /already talking/);

  for (let n = 0; n < 3; n++) one.ws.send(Buffer.alloc(320, n + 1));
  await until(() => cam.video.spoken.length === 6, 'speech');
  const [first, second] = cam.video.spoken;
  assert.deepEqual([first.channel, first.type, first.first, second.first, first.sound.length, (second.number - first.number) & 0xffff, second.clock - first.clock], [4, 0, true, false, 160, 1, 160]);
  await new Promise((r) => { setTimeout(r, 500); });
  one.ws.send(Buffer.alloc(320, 9));
  await until(() => cam.video.spoken.length === 8, 'speech after a silence');
  const [before, after] = cam.video.spoken.slice(5);
  assert.ok(after.first && after.clock - before.clock > 2400 && after.clock - before.clock < 9000, `the clock went on: ${after.clock - before.clock}`);

  one.ws.close();
  await until(() => cam.video.talking === 0, 'hanging up');
  const three = a.talk({ id: eye.id });
  await until(() => three.said[0]?.type === 'ready', 'the next one');
  cam.video.drop();
  await until(() => three.closed, 'the end');
  assert.match(three.said.at(-1).message, /was lost/);
  cam.video.speaker = false;
  const four = a.talk({ id: eye.id });
  await until(() => four.closed, 'no sound');
  assert.match(four.said[0].message, /doesn’t offer sound/);
});
