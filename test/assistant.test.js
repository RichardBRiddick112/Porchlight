import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { answer, TOOLS, whatItReads } = await import('../server/core/assistant.js');
const { default: demo } = await import('../integrations/demo.js');
const open = [];
after(async () => { for (const c of open) await c(); });
const user = { id: 'm', name: 'Sam', role: 'member' };

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { demo } });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  const call = (name, args) => api.call(name, args, { name: 'Alex', role: 'owner' });
  const kitchen = await call('room.save', { name: 'Kitchen' });
  await hub.addConnection('demo', {});
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  return { hub, call, dev, kitchen };
}

/** An AI that follows a script: each line is what it does in one round. Keeps what it was shown. */
function scripted(...rounds) {
  const seen = [];
  const think = async (asked) => {
    seen.push(structuredClone(asked));
    const next = rounds[seen.length - 1];
    return typeof next === 'string' ? { text: next } : { calls: next.map(([name, args], i) => ({ id: `c${i}`, name, args })) };
  };
  const results = () => seen.at(-1).talk.filter((t) => t.from === 'home').at(-1).results;
  return { think, seen, results };
}
const change = (device, set) => ['change_devices', { changes: [{ device: device.id, set }] }];

test('does what someone asks, under their name, and answers', async () => {
  const { hub, dev } = await makeHome();
  const ai = scripted([change(dev('counter'), { brightness: 30 })], 'The counter is at 30 percent.');
  const said = await answer(hub, ai.think, { text: ' dim the counter ' }, user);
  assert.equal(said.text, 'The counter is at 30 percent.');
  assert.equal(dev('counter').state.brightness, 30);
  assert.deepEqual(ai.results(), [{ id: 'c0', name: 'change_devices', text: '{"done":true}' }]);
  assert.ok(hub.data.activity.every((n) => !n.by || n.by === 'Sam'));
  // The next thing someone says builds on this.
  const more = scripted('Yes.');
  await answer(hub, more.think, { text: 'is it on?', talk: said.talk }, user);
  assert.equal(more.seen[0].talk.length, 5);
  assert.match(more.seen[0].about, /Counter lights \[d\d+\]: on, brightness 30/, 'it hears how things are now');
  let { talk } = said;
  for (let i = 0; i < 6; i += 1) ({ talk } = await answer(hub, scripted([change(dev('counter'), { on: true })], 'Yes.').think, { text: 'on', talk }, user));
  assert.equal(talk[0].from, 'person');
  assert.equal(talk.filter((t) => t.from === 'person').length, 5, 'and forgets what was said long ago');
});

test('knows which room is on the screen', async () => {
  const { hub, kitchen } = await makeHome();
  const ai = scripted('Done.');
  await answer(hub, ai.think, { text: 'lights off', roomId: kitchen.id }, user);
  assert.match(ai.seen[0].talk[0].text, /Kitchen/);
});

test('never unlocks a door or opens a garage door, but locks and closes them', async () => {
  const { hub, dev } = await makeHome();
  await hub.command(dev('lock').id, { locked: true });
  const ai = scripted([change(dev('lock'), { locked: false }), change(dev('garage'), { move: 'open' }), change(dev('garage'), { position: 40 })], 'Sorry.');
  await answer(hub, ai.think, { text: 'let me in' }, user);
  assert.equal(dev('lock').state.locked, true);
  const [lock, garage, partly] = ai.results().map((r) => r.text);
  assert.match(lock, /not unlocked/);
  for (const t of [garage, partly]) assert.match(t, /can't (be opened by voice|do that)/);
  const shut = scripted([change(dev('lock'), { locked: true }), change(dev('garage'), { move: 'close' })], 'Locked.');
  await answer(hub, shut.think, { text: 'lock up' }, user);
  assert.deepEqual(shut.results().map((r) => r.text), ['{"done":true}', '{"done":true}']);
});

test('one device that can’t do it doesn’t stop the others', async () => {
  const { hub, dev } = await makeHome();
  const ai = scripted([['change_devices', { changes: [{ device: 'gone', set: { on: true } }, { device: dev('counter').id, set: { on: true } }, null] }]], 'Partly.');
  await answer(hub, ai.think, { text: 'lights on' }, user);
  assert.equal(dev('counter').state.on, true);
  const { done, failed } = JSON.parse(ai.results()[0].text);
  assert.deepEqual([done, failed.length], [1, 2]);
});

test('temperatures are in the unit of the home', async () => {
  const { hub, dev } = await makeHome();
  const ai = scripted([change(dev('climate'), { target: 70 })], 'Set to 70.');
  await answer(hub, ai.think, { text: 'make it 70' }, user);
  assert.equal(dev('climate').state.target, 21.1);
  assert.equal(/Thermostat \[d\d+\]:.* set to 70°/.test(whatItReads(hub).about), true);
});

test('hidden devices stay out of it', async () => {
  const { hub, call, dev } = await makeHome();
  const { id } = dev('counter');
  await call('device.update', { id, hidden: true });
  assert.doesNotMatch(whatItReads(hub).about, /Counter lights/);
  const ai = scripted([change({ id }, { on: true })], 'No.');
  await answer(hub, ai.think, { text: 'counter on' }, user);
  assert.match(ai.results()[0].text, /isn't here/);
});

test('scenes, whole rooms, and requests that make no sense', async () => {
  const { hub, call, dev, kitchen } = await makeHome();
  const scene = await call('scene.save', { name: 'Bright', items: [{ deviceId: dev('counter').id, set: { on: true, brightness: 100 } }] });
  const ai = scripted([['run_scene', { scene: scene.id }]], [['change_all', { target: 'lights', on: false, room: kitchen.id }]], [['change_all', { target: 'doors', on: true }], ['constructor', {}], ['change_all', { target: 'lights', on: true, room: 'x' }], ['stop_activity', { room: kitchen.id }]], 'Done.');
  await answer(hub, ai.think, { text: 'bright, then off' }, user);
  assert.equal(dev('counter').state.on, false);
  assert.ok(ai.results().every((r) => r.failed));
});

test('stops when the AI keeps going in circles, and when nothing was said', async () => {
  const { hub } = await makeHome();
  let rounds = 0;
  const think = async () => { rounds += 1; return { calls: [{ id: 'a', name: 'stop_activity', args: {} }] }; };
  await assert.rejects(answer(hub, think, { text: 'hello' }, user), /too many steps/);
  assert.equal(rounds, 6);
  await assert.rejects(answer(hub, think, { text: '  ' }, user), /didn’t hear/);
});

test('every tool says exactly which words it takes', () => {
  for (const t of TOOLS) assert.equal(t.input.additionalProperties, false, t.name);
});

test('a scene from before a shade became a garage door doesn’t open it', async () => {
  const { hub, call } = await makeHome();
  const shade = hub.devices().find((d) => d.kind === 'cover' && !d.meta.garage);
  await hub.command(shade.id, { move: 'close' });
  const scene = await call('scene.save', { name: 'Morning', items: [{ deviceId: shade.id, set: { move: 'open' } }] });
  await call('device.update', { id: shade.id, section: 'garage' });
  const before = hub.device(shade.id).state.position;
  const ai = scripted([['run_scene', { scene: scene.id }]], 'No.');
  await answer(hub, ai.think, { text: 'good morning' }, user);
  assert.equal(ai.results()[0].failed, true);
  assert.match(ai.results()[0].text, /can't be started by voice/);
  assert.equal(hub.device(shade.id).state.position, before);
});

test('reads the home as rooms with what’s in them, and answers with the short codes', async () => {
  const { hub, call, dev, kitchen } = await makeHome();
  for (const n of ['kitchentv', 'counter']) await call('device.update', { id: dev(n).id, roomId: kitchen.id });
  await call('activity.save', { name: 'Watch TV', roomId: kitchen.id, deviceIds: [dev('kitchentv').id], controlId: dev('kitchentv').id, volumeId: dev('kitchentv').id, steps: [{ type: 'device', deviceId: dev('kitchentv').id, set: { on: true } }] });
  const { about, ids } = whatItReads(hub, { guide: 'GUIDE', notes: 'The big light is the counter.' });
  const code = (name) => about.match(new RegExp(`${name} \\[(\\w+)\\]`))[1];
  assert.match(about, /## Kitchen \[r1\]\n- Watch TV \[a1\], activity\. Uses Kitchen TV \[d\d+\]\. Sound from Kitchen TV/);
  assert.ok(['GUIDE', '## Kitchen', 'big light', '# Right now'].every((x, i, all) => !i || about.indexOf(all[i - 1]) < about.indexOf(x)), 'what changes comes last');
  assert.ok(![...ids.values()].some((id) => about.includes(id)), 'no long ids');
  assert.match(about, /Garage door \[d\d+\]: closed/);
  const before = whatItReads(hub).about;
  await hub.command(dev('counter').id, { brightness: 12 });
  const fixed = (t) => t.slice(0, t.indexOf('# Right now'));
  assert.equal(fixed(whatItReads(hub).about), fixed(before), 'only the last part changes when a light does');
  const tv = code('Kitchen TV');
  const ai = scripted([['change_devices', { changes: [{ device: `[${tv}]`, set: { on: true, source: 'youtube' } }, { device: tv, set: { key: 'Fast Forward' } }, { device: code('Counter lights'), set: { on: false } }] }], ['stop_activity', { room: 'r1' }]], 'Done.');
  await answer(hub, ai.think, { text: 'YouTube in the kitchen' }, user);
  assert.equal(dev('kitchentv').state.source, 'youtube');
  assert.equal(dev('counter').state.on, false);
  assert.equal(ai.results()[0].text, '{"done":true}');
  assert.match(ai.results()[1].text, /Nothing is on in Kitchen/);
  const start = scripted([['start_activity', { activity: 'a1' }]], 'Enjoy.');
  await answer(hub, start.think, { text: 'watch TV' }, user);
  assert.equal(start.results()[0].failed, undefined);
  assert.match(whatItReads(hub).about, /Kitchen \[r1\]: the activity Watch TV \[a1\] is on/);
});

test('sends a robot vacuum out, to one room, and back', async () => {
  const { hub, dev } = await makeHome();
  const { about } = whatItReads(hub);
  assert.match(about, /Robot vacuum \[d\d+\], vacuum: clean, key\. Keys: Clean one room: Kitchen, Living room; Suction: Quiet, Standard, Max; Find it\./);
  assert.match(about, /Robot vacuum \[d\d+\]: on its dock, battery 96%/);
  const vacuum = dev('vacuum');
  for (const [set, cleaning] of [[{ clean: 'start' }, 'cleaning'], [{ clean: 'dock' }, 'docked'], [{ key: 'Clean one room: Kitchen' }, 'cleaning']]) {
    const ai = scripted([change(vacuum, set)], 'Done.');
    await answer(hub, ai.think, { text: 'vacuum' }, user);
    assert.equal(ai.results()[0].text, '{"done":true}');
    assert.equal(dev('vacuum').state.cleaning, cleaning);
  }
});
