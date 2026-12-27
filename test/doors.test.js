import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../server/core/api.js';
import { answer } from '../server/core/assistant.js';
import { Hub, emptyData } from '../server/core/hub.js';
import demo from '../integrations/demo.js';

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { demo } });
  hub.start();
  await hub.addConnection('demo', {});
  const api = createApi(hub, {});
  const call = (op, args) => api.call(op, args, { name: 'Alex', role: 'owner' });
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  const does = (n, set) => ({ type: 'device', deviceId: dev(n).id, set });
  const locked = () => dev('lock').state.locked;
  await hub.command(dev('lock').id, { locked: true });
  const rule = (actions, more) => call('automation.save', { name: 'Arriving', trigger: { type: 'time', at: '18:00' }, actions, ...more });
  const run = (a) => hub.automations.run(a, new Date(), { force: true });
  return { hub, call, dev, does, locked, rule, run };
}

test('an automation opens a door only when the owner allowed it for that one', async () => {
  const { hub, does, locked, rule, run } = await makeHome();
  await assert.rejects(rule([does('lock', { locked: false })]), /Tick “Allow this automation/);
  await assert.rejects(rule([does('garage', { move: 'open' })], { opensDoors: 'yes' }), /Tick/);
  const a = await rule([does('lock', { locked: false })], { opensDoors: true });
  assert.equal(a.opensDoors, true);
  await run(a);
  assert.equal(locked(), false);
  assert.ok(hub.data.activity.some((n) => /Front door.*unlocked/.test(n.text)), 'the history says so');
  const shut = await rule([does('lock', { locked: true })], { id: a.id, opensDoors: true });
  assert.equal(shut.opensDoors, undefined, 'the permission ends when it opens nothing any more');
  await hub.stop();
});

test('a scene needs permission, and so does an automation that starts it', async () => {
  const { hub, call, does, locked, rule, run } = await makeHome();
  const items = [does('lock', { locked: false }), does('counter', { on: true })];
  await assert.rejects(call('scene.save', { name: 'Home', items }), /Tick “Allow this scene/);
  const scene = await call('scene.save', { name: 'Home', items, opensDoors: true });
  const start = { type: 'scene', sceneId: scene.id };
  await assert.rejects(rule([start]), /Tick/);
  await run(await rule([start], { opensDoors: true }));
  assert.equal(locked(), false);
  await call('scene.run', { id: scene.id });
  await hub.stop();
});

test('a scene that starts opening doors later needs permission again', async () => {
  const { hub, call, dev, does, locked, rule, run } = await makeHome();
  const scene = await call('scene.save', { name: 'Evening', items: [does('counter', { on: true })] });
  const a = await rule([{ type: 'scene', sceneId: scene.id }, does('ceiling', { on: true })]);
  await call('scene.save', { ...scene, items: [does('lock', { locked: false })], opensDoors: true });
  await hub.command(dev('ceiling').id, { on: false });
  await run(a);
  assert.equal(locked(), true);
  assert.equal(dev('ceiling').state.on, true, 'the other steps carry on');
  assert.ok(hub.data.activity.some((n) => /didn't open Front door/.test(n.text)));
  // Such as a shade that was turned into a garage door after the scene was made.
  delete hub.data.scenes[0].opensDoors;
  await assert.rejects(call('scene.run', { id: scene.id }), /hasn't allowed/);
  assert.equal(locked(), true);
  await hub.stop();
});

test('activities, buttons and the voice never open a door, also not through a scene', async () => {
  const { hub, call, does, locked } = await makeHome();
  const scene = await call('scene.save', { name: 'Home', items: [does('lock', { locked: false })], opensDoors: true });
  const step = { type: 'scene', sceneId: scene.id };
  const room = await call('room.save', { name: 'Hall' });
  await assert.rejects(call('activity.save', { name: 'Hello', roomId: room.id, steps: [step] }), /by hand/);
  await assert.rejects(call('activity.try', { step }), /by hand/);
  const heard = [];
  const think = async ({ talk }) => { heard.push(talk.at(-1)); return heard.length === 1 ? { calls: [{ id: '1', name: 'run_scene', args: { scene: scene.id } }] } : { text: 'Sorry.' }; };
  await answer(hub, think, { text: 'I am home' }, { name: 'Alex' });
  assert.match(heard[1].results[0].text, /can't be started by voice/);
  assert.equal(locked(), true);
  await hub.stop();
});

test('a scene can hold doors next to what other devices are doing now', async () => {
  const { hub, call, dev, does } = await makeHome();
  const scene = await call('scene.save', { name: 'Night', deviceIds: [dev('counter').id], items: [does('lock', { locked: true })] });
  assert.deepEqual(scene.items.map((i) => i.deviceId), [dev('counter').id, dev('lock').id]);
  assert.equal(scene.opensDoors, undefined);
  await hub.stop();
});
