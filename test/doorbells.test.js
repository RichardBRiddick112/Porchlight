// The doorbells of several brands, each against a pretend one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import * as fakes from './fake-doorbells.js';

const make = async (brand, o) => { const b = await fakes[brand](o); open.push(() => b.close()); return b; };
const add = (a, type, b, more = {}) => a.call('connection.add', { type, config: { host: '127.0.0.1', port: b.port, rtsp: b.video.rtsp, user: 'admin', password: 'secret1', ...more } });
const kind = (a, k) => a.hub.devices().find((x) => x.kind === k);
const probe = async (type, port) => (await import(`../integrations/${type}.js`)).default.probe({ host: '127.0.0.1', port });
const eyeOf = (a) => until(() => kind(a, 'camera'), 'the camera');
async function seesVideo(a, id, more = {}) {
  const seen = a.look({ id, ...more });
  await until(() => seen.bytes.length > 5, 'video');
  assert.equal(seen.said[0].type, 'video');
  seen.ws.close();
}

test('a DoorBird rings, shows its picture, talks and opens the door', async () => {
  const [a, bell] = [await app(), await make('doorbird')];
  assert.deepEqual(await probe('doorbird', bell.port), { uid: '', name: 'DoorBird', config: { host: '127.0.0.1' }, ask: ['user', 'password'] });
  await assert.rejects(add(a, 'doorbird', bell, { password: 'wrong' }), /DoorBird app/);
  assert.equal(bell.wrong, 1);
  bell.mayWatch = false;
  await assert.rejects(add(a, 'doorbird', bell), /Watch Always/);
  bell.mayWatch = true;
  await add(a, 'doorbird', bell);
  const { id, meta } = await eyeOf(a);
  assert.deepEqual(meta, { video: true, sharp: false, doorbell: true, talk: true });
  const eye = () => a.hub.device(id);
  await until(() => bell.listeners.size && eye().state.visitor === false, 'listening');
  bell.tell('motionsensor:H');
  await until(() => eye().state.motion, 'movement');
  assert.equal(eye().state.visitor, false);
  bell.tell('doorbell:H');
  await until(() => eye().state.visitor, 'the bell');
  bell.tell('motionsensor:L');
  await until(() => !eye().state.motion, 'nobody any more');
  await seesVideo(a, id);

  const locks = a.hub.devices().filter((d) => d.kind === 'lock');
  assert.deepEqual(locks.map((l) => [l.name, l.state.locked]), [['Front door lock 1', true], ['Front door lock 2', true]]);
  await a.call('device.command', { id: locks[1].id, set: { locked: false } });
  assert.deepEqual([bell.opened, a.hub.device(locks[1].id).state.locked], [['2'], false]);

  const line = a.talk({ id });
  await until(() => line.said[0]?.type === 'ready' && line.bytes.length > 3, 'sound from the door');
  assert.ok(line.bytes[0].every((b) => b === 0x55));
  line.ws.send(Buffer.alloc(320, 7));
  await until(() => Buffer.concat(bell.heard).length === 320, 'speech');
  line.ws.close();
  await until(() => !bell.talking, 'hanging up');
  await a.hub.removeConnection(eye().connId);
  await until(() => !bell.listeners.size, 'leaving');
});

test('a DoorBird that may not tell about the bell says how to change that', async () => {
  const [a, bell] = [await app(), await make('doorbird', { mayListen: false, relays: [] })];
  await add(a, 'doorbird', bell);
  await until(() => /API-Operator/.test(kind(a, 'camera')?.meta.deaf ?? ''), 'the reason');
});

test('an Amcrest doorbell rings in each of its ways, and once for each visitor', async () => {
  const [a, bell] = [await app(), await make('amcrest')];
  assert.deepEqual(await probe('amcrest', bell.port), { uid: '', name: 'Amcrest or Dahua camera', config: { host: '127.0.0.1' }, ask: ['password'] });
  await assert.rejects(add(a, 'amcrest', bell, { password: 'wrong' }), /refused/);
  assert.equal(bell.wrong, 1);
  await add(a, 'amcrest', bell);
  const { id, meta, name } = await eyeOf(a);
  assert.deepEqual([name, meta], ['Front door', { video: true, sharp: false, doorbell: true, talk: true }]);
  assert.equal(kind(a, 'lock'), undefined);
  const state = () => a.hub.device(id).state;
  await until(() => bell.listeners.size && state().visitor === false, 'listening');
  let rings = 0;
  let was = false;
  const count = setInterval(() => { const now = state().visitor; if (now && !was) rings += 1; was = now; }, 5);
  open.push(() => clearInterval(count));
  bell.tell('_DoTalkAction_', 'Pulse', { Action: 'Hangup' });
  bell.tell('CrossRegionDetection', 'Start', { Object: { ObjectType: 'Human' } });
  await until(() => state().person && state().area, 'a person');
  assert.equal(state().visitor, false);
  bell.tell('_DoTalkAction_', 'Pulse', { Action: 'Invite', CallID: '1' });
  await until(() => state().visitor, 'the bell');
  bell.tell('CallNoAnswered', 'Start', { CallID: '1' });
  bell.tell('AlarmLocal');
  await until(() => state().motion, 'movement');
  bell.tell('AlarmLocal', 'Stop');
  await until(() => !state().motion, 'no movement');
  assert.equal(rings, 1);
  await seesVideo(a, id);

  // Its sound is A-law, and the app only speaks µ-law.
  const line = a.talk({ id });
  await until(() => line.said[0]?.type === 'ready' && line.bytes.length > 3, 'sound from the door');
  assert.ok(line.bytes[0].every((b) => (b & 0x7f) >= 0x7e), `silence stays silence: ${line.bytes[0][0]}`);
  line.ws.send(Buffer.alloc(160, 0xff));
  await until(() => bell.video.spoken.length, 'speech');
  assert.deepEqual([bell.video.spoken[0].type, bell.video.spoken[0].sound[0]], [8, 0xd5]);
});

test('a Dahua door station opens the door, and an ordinary camera becomes a doorbell once it rings', async () => {
  const [a, station, camera] = [await app(), await make('amcrest', { model: 'DHI-VTO2202F-P' }), await make('amcrest', { model: 'IPC-X', small: 'H.265', main: 'H.265' })];
  await add(a, 'amcrest', station);
  await until(() => station.listeners.size && kind(a, 'lock')?.state.locked, 'the lock');
  await a.call('device.command', { id: kind(a, 'lock').id, set: { locked: false } });
  assert.equal(station.opened, 1);
  station.tell('BackKeyLight', 'Pulse', { State: 8 });
  station.tell('BackKeyLight', 'Pulse', { State: 1 });
  await until(() => kind(a, 'camera').state.visitor, 'the bell');
  await a.hub.removeConnection(kind(a, 'camera').connId);
  await add(a, 'amcrest', camera);
  await until(() => camera.listeners.size && kind(a, 'camera'), 'the camera');
  assert.deepEqual(kind(a, 'camera').meta, { video: false, sharp: false });
  camera.tell('Invite', 'Start');
  await until(() => kind(a, 'camera').state.visitor && kind(a, 'camera').meta.doorbell, 'becoming a doorbell');
});

test('a Reolink doorbell rings, also when it can only be asked', async () => {
  const [a, bell] = [await app(), await make('reolink')];
  assert.equal((await probe('reolink', bell.port).catch(() => null)), null); // the test port isn't 443, so it's asked without protection
  await assert.rejects(add(a, 'reolink', bell, { password: 'wrong' }), /Reolink app/);
  assert.equal(bell.wrong, 1);
  await add(a, 'reolink', bell);
  const { id, name, meta } = await eyeOf(a);
  assert.deepEqual([name, meta], ['Garden gate', { video: true, sharp: true, doorbell: true, talk: true }]);
  const state = () => a.hub.device(id).state;
  await until(() => state().visitor === false, 'the first answer');
  assert.deepEqual(state(), { visitor: false, motion: false, person: false });
  bell.now.visitor = 1; bell.now.people = 1;
  await until(() => state().visitor && state().person, 'the bell');
  bell.now.visitor = 0;
  await until(() => !state().visitor, 'the end of it');
  bell.tokens.clear(); // it restarted
  bell.now.md = 1;
  await until(() => state().motion, 'signing in again');
  await seesVideo(a, id);
  await seesVideo(a, id, { sharp: '1' });
  const line = a.talk({ id });
  await until(() => line.said[0]?.type === 'ready' && line.bytes.length > 3, 'sound');
  line.ws.close();
  await a.hub.removeConnection(a.hub.device(id).connId);
  await until(() => !bell.tokens.size, 'signing out');
});

test('a Reolink tells right away over ONVIF, and says which setting is off', async () => {
  const [a, bell] = [await app(), await make('reolink', { withOnvif: true })];
  bell.user = 'viewer'; // what the pretend ONVIF part wants
  await add(a, 'reolink', bell, { user: 'viewer' });
  const { id } = await eyeOf(a);
  await until(() => bell.events.waiting, 'following');
  bell.events.event('RuleEngine/MyRuleDetector/Visitor', { State: 'true' });
  await until(() => a.hub.device(id).state.visitor, 'the bell');
  const asked = bell.asked;
  await new Promise((r) => { setTimeout(r, 2500); });
  assert.ok(bell.asked - asked <= 1, 'it stops asking all the time');
  const off = await make('reolink', { rtspOn: false });
  await assert.rejects(add(a, 'reolink', off), /switch on RTSP/);
});

test('UniFi Protect brings all cameras, and the doorbell rings', async () => {
  const [a, bell] = [await app(), await make('protect')];
  const here = await probe('unifi-protect', bell.port);
  assert.deepEqual([here.name, here.ask], ['UniFi Protect, Dream Machine', ['key']]);
  const connect = (key) => a.call('connection.add', { type: 'unifi-protect', config: { host: '127.0.0.1', port: bell.port, rtsp: bell.video.rtsp, key } });
  await assert.rejects(connect('nope'), /refused the key/);
  assert.equal(bell.wrong, 1);
  await connect(' key-1 ');
  await until(() => a.hub.devices().length === 2 && bell.sockets.size, 'the cameras');
  const [door, drive] = ['Front door', 'Driveway'].map((n) => a.hub.devices().find((d) => d.name === n));
  assert.deepEqual([door.meta, drive.meta], [{ video: true, sharp: true, talk: true, doorbell: true }, { video: true, sharp: true, talk: false }]);
  const state = (d) => a.hub.device(d.id).state;
  assert.deepEqual(state(drive), { motion: false, person: false, vehicle: false });
  bell.tell('add', { id: 'e1', type: 'ring', start: Date.now(), device: 'c1' });
  await until(() => state(door).visitor, 'the bell');
  assert.equal(state(drive).visitor, undefined);
  bell.tell('add', { id: 'e2', type: 'smartDetectZone', start: Date.now(), device: 'c2', smartDetectTypes: ['person'] });
  await until(() => state(drive).person, 'a person');
  bell.tell('update', { id: 'e2', end: Date.now() });
  await until(() => !state(drive).person, 'nobody any more');
  await seesVideo(a, drive.id);
  assert.deepEqual([...bell.shared], ['c2 medium']);
  await a.hub.removeConnection(door.connId);
  await until(() => !bell.sockets.size, 'leaving');
});

test('talking through a UniFi doorbell goes to its speaker as Opus, and its own sound comes back', async () => {
  const { default: OpusScript } = await import('opusscript');
  const opus = new OpusScript(8000, 1);
  /** A tone of 440 Hz, as plain samples. */
  const tone = (from, count) => { const b = Buffer.alloc(count * 2); for (let i = 0; i < count; i += 1) b.writeInt16LE(Math.round(8000 * Math.sin(2 * Math.PI * 440 * (from + i) / 8000)), i * 2); return b; };
  /** How high a sound is, by counting how often it crosses the middle. */
  const pitch = (pcm) => { let n = 0; for (let i = 2; i < pcm.length; i += 2) if (pcm.readInt16LE(i - 2) < 0 !== pcm.readInt16LE(i) < 0) n += 1; return n / 2 / (pcm.length / 16000); };
  const [a, bell] = [await app(), await make('protect')];
  Object.assign(bell.video, { talking: 0, opus: opus.encode(tone(0, 160), 160) });
  await a.call('connection.add', { type: 'unifi-protect', config: { host: '127.0.0.1', port: bell.port, rtsp: bell.video.rtsp, key: 'key-1' } });
  const door = await until(() => a.hub.devices().find((d) => d.name === 'Front door'), 'the doorbell');
  const line = a.talk({ id: door.id });
  await until(() => line.said[0]?.type === 'ready' && line.bytes.length > 3, 'sound from the door');
  assert.equal(line.bytes[0].length, 160);
  const { muToPcm, pcmToMu } = await import('../server/lib/g711.js');
  for (let i = 0; i < 25; i += 1) line.ws.send(pcmToMu(tone(i * 320, 320)));
  await until(() => bell.heard.length === 50, 'speech');
  const [first, second] = bell.heard;
  assert.deepEqual([first[0], first[1], second[1]], [0x80, 0x80 | 97, 97]);
  assert.deepEqual([(second.readUInt16BE(2) - first.readUInt16BE(2)) & 0xffff, (second.readUInt32BE(4) - first.readUInt32BE(4)) >>> 0], [1, 960]);
  const spoken = Buffer.concat(bell.heard.map((p) => opus.decode(p.subarray(12))));
  assert.ok(Math.abs(pitch(spoken.subarray(4000)) - 440) < 8, 'the same tone arrives');
  assert.ok(Math.abs(pitch(muToPcm(pcmToMu(tone(0, 4000)))) - 440) < 8);
  line.ws.close();
  await until(() => !bell.video.talking, 'hanging up');

  bell.video.opus = null; // a camera that only sends AAC: speaking still works
  const deaf = a.talk({ id: door.id });
  await until(() => deaf.said[0]?.type === 'ready', 'a line to speak on');
  deaf.ws.close();
  await until(() => deaf.closed, 'hanging up again');
  bell.codec = 'aac';
  await until(async () => { const no = a.talk({ id: door.id }); await until(() => no.said[0], 'an answer'); return /Use the Protect app/.test(no.said[0].message); }, 'the reason');
  opus.delete();
});

test('UniFi Protect brings its lights, sensors and sirens, and cameras go to saved views', async () => {
  const sensor = (id, name, mountType, more) => ({ id, modelKey: 'sensor', state: 'CONNECTED', name, type: 'USL-Environmental', mountType, isOpened: null, isMotionDetected: false, motionSettings: { isEnabled: false }, alarmSettings: { isEnabled: false }, leakSettings: {}, leakDetectedAt: null, externalLeakDetectedAt: null, tamperingDetectedAt: null,
    temperatureSettings: { isEnabled: true }, humiditySettings: { isEnabled: true }, lightSettings: { isEnabled: false }, stats: { temperature: { value: 21.5 }, humidity: { value: 40 }, light: { value: 12 } }, wirelessConnectionState: { batteryStatus: { percentage: 80, isLow: false } }, ...more });
  const [a, bell] = [await app(), await make('protect', {
    cameras: [{ id: 'c1', name: 'Yard', type: 'UVC G5 PTZ', state: 'CONNECTED', featureFlags: { smartDetectTypes: [], hasSpeaker: false } }],
    lights: [{ id: 'l1', name: 'Floodlight', state: 'CONNECTED', isLightOn: false, isLightForceEnabled: false, isPirMotionDetected: false, lightDeviceSettings: { isIndicatorEnabled: true, pirDuration: 15000, ledLevel: 3 } }],
    sensors: [sensor('s1', 'Back door', 'door', { isOpened: false, motionSettings: { isEnabled: true }, alarmSettings: { isEnabled: true } }), sensor('s2', 'Under the sink', 'leak')],
    sirens: null, // a Protect from before there were sirens
  })];
  await a.call('connection.add', { type: 'unifi-protect', config: { host: '127.0.0.1', port: bell.port, rtsp: bell.video.rtsp, key: 'key-1' } });
  await until(() => a.hub.devices().length === 4 && bell.sockets.size === 2, 'everything');
  const it = (name) => a.hub.devices().find((d) => d.name === name);
  assert.deepEqual(it('Back door').state, { contact: true, motion: false, temperature: 21.5, humidity: 40, tamper: false, battery: 80, smoke: false, carbonMonoxide: false });
  assert.deepEqual(it('Under the sink').state, { leak: false, tamper: false, battery: 80 });
  assert.deepEqual([it('Floodlight').kind, it('Floodlight').state], ['light', { on: false, brightness: 50, motion: false }]);

  bell.change({ id: 's1', isOpened: true, stats: { temperature: { value: 19 } } });
  bell.change({ id: 's2', leakDetectedAt: Date.now() });
  await until(() => it('Back door').state.contact === false && it('Under the sink').state.leak, 'changes');
  assert.deepEqual([it('Back door').state.temperature, it('Back door').state.humidity], [19, 40]);
  bell.tell('add', { id: 'e1', type: 'sensorAlarm', start: Date.now(), device: 's1', metadata: { alarmType: { text: 'smoke' } } });
  await until(() => it('Back door').state.smoke, 'smoke');
  assert.equal(it('Back door').state.carbonMonoxide, false);
  bell.change({ id: 's1', state: 'DISCONNECTED' });
  await until(() => !it('Back door').online, 'a lost sensor');

  await a.call('device.command', { id: it('Floodlight').id, set: { brightness: 100 } });
  await a.call('device.command', { id: it('Floodlight').id, set: { on: false } });
  await a.call('device.command', { id: it('Yard').id, set: { key: 'preset:-1' } });
  assert.deepEqual(bell.asked, [
    ['PATCH', '/lights/l1', { isLightForceEnabled: true, lightDeviceSettings: { isIndicatorEnabled: true, pirDuration: 15000, ledLevel: 6 } }],
    ['PATCH', '/lights/l1', { isLightForceEnabled: false }], ['POST', '/cameras/c1/ptz/goto/-1', null]]);
  await assert.rejects(a.call('device.command', { id: it('Yard').id, set: { key: 'preset:4' } }), /view 5\. Save that view/);

  // An update of Protect, and a siren that gets added.
  bell.sirens = [{ id: 'a1', name: 'Hallway siren', state: 'CONNECTED', sirenStatus: { isActive: false, activatedAt: null, duration: null } }];
  bell.change({ id: 'a1', modelKey: 'siren' }, 'add');
  await until(() => it('Hallway siren'), 'the siren');
  bell.asked.length = 0;
  await a.call('group.command', { target: 'everything', on: true });
  assert.ok(!bell.asked.some(([, path]) => path.startsWith('/sirens')), 'switching everything on leaves the siren quiet');
  await a.call('device.command', { id: it('Hallway siren').id, set: { key: 'play' } });
  assert.deepEqual(bell.asked.at(-1), ['POST', '/sirens/a1/play', { duration: 30 }]);
  bell.sirens[0].sirenStatus = { isActive: true, activatedAt: Date.now(), duration: 300 };
  bell.change(bell.sirens[0]);
  await until(() => it('Hallway siren').state.sounding, 'the siren');
  await until(() => !it('Hallway siren').state.sounding, 'quiet, without a word from the console');

  bell.sensors = null; // the console is only half awake: nobody loses their rooms over that
  bell.change({ id: 'x' }, 'add');
  await new Promise((r) => { setTimeout(r, 1200); });
  assert.ok(it('Under the sink'));
});
