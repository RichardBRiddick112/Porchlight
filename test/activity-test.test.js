// Testing an activity while setting it up, against simulated devices that misbehave in the ways real ones do.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { matches } = await import('../server/core/confirm.js');
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };
const SPEED = 40;

/** A TV and a receiver that answer after a moment. `quirks` are changed by the tests along the way. */
async function home() {
  const quirks = { lose: {}, pull: false, stubborn: false, sent: [] };
  const inputs = [{ id: 'a', name: 'HDMI 1' }, { id: 'b', name: 'TV audio' }];
  let ctx;
  const say = (id, patch, ms = 2) => setTimeout(() => ctx.setState(id, patch), ms);
  const driver = { type: 'fake', name: 'Fake', connect(c) {
    ctx = c;
    ctx.setDevices([
      { nativeId: 'tv', name: 'TV', kind: 'tv', caps: ['on', 'source', 'keys'], meta: { sources: inputs } },
      { nativeId: 'avr', name: 'Receiver', kind: 'receiver', caps: ['on', 'source', 'volume'], meta: { sources: inputs } },
      { nativeId: 'ir', name: 'Old box', kind: 'media', caps: ['on'], meta: { assumed: true } },
      { nativeId: 'door', name: 'Garage door', kind: 'cover', caps: ['coverMove'], meta: { garage: true } },
      { nativeId: 'reed', name: 'Door sensor', kind: 'sensor', caps: [] },
      { nativeId: 'zone', name: 'Alarm zone', kind: 'sensor', caps: [] },
    ]);
    ctx.setState('tv', { on: false, source: 'b' });
    ctx.setState('avr', { on: false, source: 'b', volume: 10 });
    ctx.setState('reed', { contact: false });
    ctx.setState('zone', { motion: false });
    ctx.ok();
    return {
      async command(id, set) {
        quirks.sent.push([id, set]);
        const [k] = Object.keys(set);
        if (quirks.lose[`${id}.${k}`] > 0) { quirks.lose[`${id}.${k}`]--; return; }
        if (id === 'tv' && set.on === false && quirks.stubborn) return;
        if (id === 'door') { if (quirks.closes) say(...(quirks.closes === 'zone' ? ['zone', { motion: true }] : ['reed', { contact: true }]), 20); return; }
        if (id !== 'ir' && !set.key) say(id, set);
        if (id === 'tv' && set.on && quirks.pull) say('avr', { source: 'b' }, 140);
      },
      close() {},
    };
  } };
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { fake: driver }, speed: SPEED });
  open.push(() => hub.stop());
  const api = createApi(hub, {});
  const call = (name, args, user = owner) => api.call(name, args, user);
  hub.data.connections.push({ id: 'f', type: 'fake', name: 'Fake', uid: 'f', config: {} });
  hub.open(hub.data.connections[0]);
  const room = await call('room.save', { name: 'Den', icon: 'sofa' });
  const step = (id, set, more) => ({ type: 'device', deviceId: `f:${id}`, set, ...more });
  const draft = (...steps) => ({ name: 'Watch', roomId: room.id, deviceIds: ['f:tv', 'f:avr'], steps });
  const usual = [step('tv', { on: true }), step('avr', { on: true }), step('avr', { source: 'a' })];
  const run = async (activity, more = {}) => { await call('activity.test', { activity, ...more }); await hub.activities.test.latest.finished; return hub.snapshot().test; };
  return { hub, call, quirks, room, step, draft, usual, run };
}

test('a test of something not saved yet says that each step was confirmed, and by whom', async () => {
  const h = await home();
  const t = await h.run({ ...h.draft(...h.usual, h.step('tv', { key: 'home' }), h.step('ir', { on: true }), { type: 'wait', seconds: 1 }), name: '' });
  assert.equal(t.phase, 'done');
  assert.deepEqual(t.steps.map((s) => s.verdict), ['ok', 'ok', 'ok', 'unsure', 'unsure', 'ok']);
  assert.equal(t.results[0].verdict, 'unsure');
  assert.ok(t.steps.every((s) => s.took >= 0));
  assert.equal(h.hub.data.activities.length, 0, 'nothing was saved');
  assert.deepEqual(h.hub.data.current, {});
});

test('many times in a row: off in between, counted per step, and the room shows it afterwards', async () => {
  const h = await home();
  const saved = await h.call('activity.save', h.draft(...h.usual));
  h.quirks.lose['avr.volume'] = 1;
  const t = await h.run({ ...saved, steps: [...saved.steps, h.step('avr', { volume: 30 })] }, { rounds: 3 });
  assert.equal(t.results.length, 3);
  assert.deepEqual(t.results.map((r) => r.verdict), ['failed', 'ok', 'ok']);
  assert.deepEqual([t.tally[3].failed, t.tally[3].ok], [1, 2]);
  assert.match(t.tally[3].message, /Receiver didn't do this/);
  assert.equal(h.quirks.sent.filter(([id, set]) => id === 'tv' && set.on === false).length, 2);
  assert.equal(h.hub.data.current[h.room.id], saved.id);
  assert.equal(h.hub.data.activities[0].steps.length, 3, 'the test did not save the changes');
  assert.ok(h.hub.data.activity.some((n) => /nothing failed in 2 of 3 tries/.test(n.text)));
});

test('a step with retries is sent again until the device did it, also outside a test', async () => {
  const h = await home();
  h.quirks.lose['avr.volume'] = 2;
  const steps = [...h.usual, h.step('avr', { volume: 30 }, { retries: 2 })];
  const t = await h.run(h.draft(...steps));
  assert.deepEqual([t.results[0].verdict, t.steps[3].tries], ['ok', 3]);
  const saved = await h.call('activity.save', h.draft(...steps));
  assert.equal(saved.steps[3].retries, 2);
  h.quirks.lose['avr.volume'] = 1;
  await h.call('device.command', { id: 'f:avr', set: { volume: 5 } }); // this one gets lost
  h.quirks.lose['avr.volume'] = 1;
  h.hub.setState('f:avr', { volume: 5 });
  h.hub.report('f:avr', { volume: 5 });
  await h.call('activity.start', { id: saved.id });
  await h.hub.activities.runs.get(h.room.id).finished;
  const last = h.hub.snapshot().runs[h.room.id].steps[3];
  assert.deepEqual([last.status, last.tries], ['done', 2]);
  await assert.rejects(h.call('activity.save', h.draft(h.step('tv', { on: true }, { retries: 9 }))), /between 1 and 5/);
});

test('notices when something is undone right afterwards', async () => {
  const h = await home();
  h.quirks.pull = true;
  const t = await h.run(h.draft(...h.usual));
  assert.equal(t.results[0].verdict, 'failed');
  assert.equal(t.steps[2].message, 'It worked, but then Receiver changed to TV audio.');
});

test('says when something would not switch off', async () => {
  const h = await home();
  h.quirks.stubborn = true;
  const t = await h.run(h.draft(...h.usual), { rounds: 2 });
  assert.deepEqual(t.troubles, ["TV didn't switch off."]);
});

test('a test can be stopped, switched off, and gives way to someone starting an activity', async () => {
  const h = await home();
  const saved = await h.call('activity.save', h.draft(...h.usual));
  await h.call('activity.test', { activity: saved, rounds: 20 });
  await h.call('activity.testStop', {});
  await h.hub.activities.test.latest.finished;
  assert.equal(h.hub.snapshot().test.phase, 'stopped');
  await h.run(saved);
  await h.call('activity.testStop', { off: true });
  await h.hub.activities.runs.get(h.room.id).finished;
  assert.deepEqual([h.hub.device('f:tv').state.on, h.hub.snapshot().test, h.hub.data.current], [false, null, {}]);
  await h.call('activity.test', { activity: saved, rounds: 20 });
  await h.call('activity.start', { id: saved.id }, { name: 'Sam', role: 'member' });
  assert.equal(h.hub.snapshot().test.phase, 'stopped');
  await h.hub.activities.runs.get(h.room.id).finished;
  assert.equal(h.hub.snapshot().runs[h.room.id].phase, 'on');
  await assert.rejects(h.call('activity.test', { activity: saved }, { name: 'Sam', role: 'member' }), /Only the owner/);
});

test('a garage door with a sensor is only closed when the sensor says so', async () => {
  const h = await home();
  await h.call('device.update', { id: 'f:door', sensor: 'f:reed' });
  const close = h.draft(...h.usual, h.step('door', { move: 'close' }));
  assert.equal((await h.run(close)).steps[3].verdict, 'failed');
  h.quirks.closes = true;
  assert.equal((await h.run(close)).steps[3].verdict, 'ok');
  // An alarm zone that shows up as movement works too, here one that's on while the door is closed.
  await h.call('device.update', { id: 'f:door', sensor: 'f:zone' });
  await h.call('device.update', { id: 'f:door', opposite: true });
  h.quirks.closes = 'zone';
  assert.equal((await h.run(close)).steps[3].verdict, 'ok');
});

test('a page that only shows something has nothing to test', async () => {
  const h = await home();
  await assert.rejects(h.call('activity.test', { activity: { ...h.draft(...h.usual), subsystem: true } }), /no steps to test/);
});

test('allows for devices that round', () => {
  assert.ok(matches('volume', 29, 30) && !matches('volume', 20, 30) && matches('color', { h: 358, s: 90 }, { h: 0, s: 90 }) && !matches('source', 'a', 'b') && matches('with', ['x', 'y'], ['y', 'x']));
});
