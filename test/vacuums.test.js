import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { closeAll, emptyHome, home, internet, refuses, until } from './helpers.js';
import * as fakes from './fake-vacuums.js';

const { mailbox, prove, unpack } = await import('../server/lib/roborock.js');
const SAMPLE = '312e300001e2400000d4316553f10000660030de261aaeb6084c72a79e30cc18223000fc0e42c8ddd26a292129ff3e2edefcfc22f4b0534b5885760e4d45922273fcf4abe2972c';
const MAILBOX = { username: '117e2613', password: 'd854bb05c941f206' };
const PROOF = 'Hawk id="u",s="s",ts="1700000000",nonce="nonce",mac="OI6u08uNjhAfJJUjOKZcmz3MWfvC/DqPoocxDmUjoxc="';
const cloudOnly = { close() {} };
after(closeAll);

test('Roomba: the Home button gives the password, and it says what it’s doing', async () => {
  const shy = await fakes.roomba({ held: false });
  await refuses('roomba', shy, /Hold Home/, { findPort: shy.findPort });
  const newest = await fakes.roomba({ cloudOnly: true });
  await refuses('roomba', newest, /iRobot’s own computers/, { findPort: newest.findPort });
  const fake = await fakes.roomba();
  const { conn, dev, go } = await home('roomba', fake, { findPort: fake.findPort });
  await until(() => dev().state.cleaning === 'docked', 'the robot');
  assert.deepEqual([conn.uid, dev().name, dev().state.battery], ['B1', 'Dusty', 91]);
  await go({ clean: 'start' });
  fake.state.tell({ cleanMissionStatus: { cycle: 'clean', phase: 'stop', error: 0 } });
  await until(() => dev().state.cleaning === 'paused', 'a pause');
  await go({ clean: 'start' });
  fake.state.tell({ cleanMissionStatus: { phase: 'stuck', error: 2 } });
  await until(() => dev().state.cleaning === 'stuck', 'trouble');
  assert.equal(dev().state.text, 'The brushes are stuck');
  await go({ clean: 'dock' });
  await go({ key: 'find' });
  await until(() => fake.state.got.length === 4, 'the commands');
  assert.deepEqual(fake.state.got, ['start', 'resume', 'dock', 'find']);
});

test('Valetudo: rooms, suction, and what it’s doing', async () => {
  const fake = await fakes.valetudo();
  const { dev, go } = await home('valetudo', fake);
  await until(() => dev().state.battery === 77, 'the robot');
  assert.deepEqual([dev().state.cleaning, dev().state.active, dev().meta.extraKeys.map((k) => k.name)], ['docked', ['suction:low'], ['Kitchen', 'Low', 'Max', 'Find it']]);
  fake.state.status = { value: 'idle', flag: 'resumable' };
  for (const set of [{ clean: 'start' }, { clean: 'dock' }, { key: 'suction:max' }, { key: 'room:3' }, { key: 'find' }]) await go(set);
  assert.deepEqual(fake.state.got.map(([c, what, rooms]) => [c, what, ...(rooms ?? [])]), [['BasicControlCapability', 'start'], ['BasicControlCapability', 'home'], ['FanSpeedControlCapability/preset', 'max'], ['MapSegmentationCapability', 'start_segment_action', '3'], ['LocateCapability', 'locate']]);
  await until(() => dev().state.cleaning === 'paused', 'a pause');
});

test('Roborock: messages are written the way the robots read them', () => {
  // Worked out separately, from how the open-source python-roborock does it, for the key “abcdefghijklmnop”.
  const [m] = unpack('abcdefghijklmnop', Buffer.from(SAMPLE, 'hex'));
  assert.deepEqual([m.protocol, String(m.payload)], [102, '{"dps":{"121":8},"t":1700000000}']);
  assert.deepEqual(unpack('anotherkeyanothe', Buffer.from(SAMPLE, 'hex')), []);
  assert.deepEqual(mailbox({ u: 'u', s: 's', k: 'k' }), MAILBOX);
  assert.equal(prove({ u: 'u', s: 's', h: 'h' }, '/v3/user/homes/1', 1700000000, 'nonce'), PROOF);
});

test('Roborock: a code by email, then the robot with its rooms', async () => {
  const fake = await fakes.roborock();
  const s = fake.state;
  internet(s.answer);
  const hub = emptyHome(fake);
  const dev = () => hub.devices()[0];
  const go = (set) => hub.command(dev().id, set);
  await assert.rejects(hub.addConnection('roborock', { email: 'x@b.c' }), /doesn’t know that email/);
  assert.match((await hub.addConnection('roborock', { email: 'a@b.c' })).ask.text, /a@b\.c/);
  await assert.rejects(hub.addConnection('roborock', { email: 'a@b.c', pin: '111111' }), /isn’t right/);
  const conn = await hub.addConnection('roborock', { email: 'a@b.c', pin: '123 456' });
  assert.deepEqual([s.sent, conn.name], [1, 'Roborock']);
  await until(() => dev()?.meta.extraKeys.length === 7, 'the rooms');
  assert.deepEqual([hub.devices().length, dev().state.cleaning, dev().state.battery, dev().state.active], [1, 'docked', 100, ['suction:102']]);
  s.news({ 121: 10 });
  await until(() => dev().state.cleaning === 'paused', 'news from the robot');
  Object.assign(s.status, { state: 10, in_cleaning: 3 });
  await go({ key: 'room:16' });
  await go({ key: 'suction:104' });
  await go({ clean: 'pause' });
  await go({ clean: 'dock' });
  assert.deepEqual(s.got, [['app_segment_clean', { segments: [16], repeat: 1 }], ['set_custom_mode', 104], ['app_pause'], ['app_charge']]);
  s.news({ 120: 5, 121: 12 });
  await until(() => dev().state.text === 'The main brush is stuck', 'trouble');
});

test('Ecovacs: signing in the way its app does, for older and newer robots', async () => {
  const me = { email: 'a@b.c', password: 'right', country: 'uk' };
  for (const older of [false, true]) {
    const s = fakes.ecovacs({ older });
    internet(s.answer);
    await refuses('ecovacs', cloudOnly, /didn’t accept/, { ...me, password: 'wrong' });
    const { hub, dev, go } = await home('ecovacs', cloudOnly, me);
    assert.ok(!JSON.stringify(hub.data.connections).includes('right'));
    await until(() => dev().state.battery === 64, 'the robot');
    assert.deepEqual([hub.devices().length, dev().name, dev().state.cleaning, dev().state.active], [1, 'Deebs', 'docked', ['suction:0']]);
    s.tokens += 3; // the sign-in ran out
    await go({ clean: 'start' });
    await go({ clean: 'pause' });
    await go({ clean: 'dock' });
    await go({ key: 'suction:1000' });
    assert.deepEqual(s.got, [older ? ['clean', { act: 'start', type: 'auto' }] : ['clean_V2', { act: 'start', content: { type: 'auto' } }], older ? ['clean', { act: 'pause' }] : ['clean_V2', { act: 'pause', content: { type: '' } }], ['charge', { act: 'go' }], ['setSpeed', { speed: 1000 }]]);
  }
});
