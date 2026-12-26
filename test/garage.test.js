import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../server/core/api.js';
import { Hub, emptyData } from '../server/core/hub.js';
import demo from '../integrations/demo.js';

/** A garage whose doors only report what the test tells them to. */
async function home() {
  let ctx;
  let list;
  const sent = [];
  const doors = { ...demo, type: 'doors', async setup() { return { uid: 'doors', config: {} }; },
    connect(c) {
      ctx = c;
      c.setDevices(list = [
        { nativeId: 'big', name: 'Big door', kind: 'cover', caps: ['coverMove'], meta: { garage: true } },
        { nativeId: 'small', name: 'Small door', kind: 'cover', caps: ['coverMove'], meta: {} },
        { nativeId: 'press', name: 'Gate', kind: 'switch', caps: [], meta: { garage: true, extraKeys: [{ id: 'press', name: 'Press' }] } },
        { nativeId: 'reed', name: 'Gate sensor', kind: 'sensor', caps: [] },
        { nativeId: 'zone', name: 'Zone 2', kind: 'sensor', caps: [] },
        { nativeId: 'input', name: 'Input 1', kind: 'switch', caps: ['on'] },
        { nativeId: 'tv', name: 'TV', kind: 'tv', caps: ['on'] }]);
      c.setState('big', { position: 0 });
      c.ok();
      return { async command(id, set) { sent.push([id, set]); }, close() {} };
    } };
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { doors } });
  await hub.addConnection('doors', {});
  const api = createApi(hub, {});
  const run = (name, args) => api.call(name, args, { name: 'Alex', role: 'owner' });
  const id = (n) => hub.devices().find((d) => d.nativeId === n).id;
  return { hub, sent, id, run, dev: (n) => hub.device(id(n)), say: (n, s) => ctx.setState(n, s), online: (n, on) => ctx.setOnline(n, on), drop: (n) => ctx.setDevices(list.filter((d) => d.nativeId !== n)), room: await run('room.save', { name: 'Garage' }) };
}
const about = (a, ...names) => ({ name: 'Garage', icon: 'garage', roomId: a.room.id, endpoint: { deviceId: a.id(names[0]) }, deviceIds: names.map(a.id), controlId: a.id(names[0]), steps: [] });

test('a garage door is only closed when it says so', async () => {
  const a = await home();
  await a.hub.command(a.id('big'), { move: 'open' }, 'Alex');
  assert.equal(a.dev('big').state.position, 0, 'it was only told to open');
  a.say('big', { position: 100 });
  assert.equal(a.dev('big').state.position, 100);
  await a.hub.command(a.id('big'), { move: 'close' }, 'Alex');
  assert.equal(a.dev('big').state.position, 100, 'still open until the door says otherwise');
  assert.deepEqual(a.sent, [['big', { move: 'open' }], ['big', { move: 'close' }]]);
  await a.hub.stop();
});

test('a shade that turns out to be a garage door', async () => {
  const a = await home();
  await a.hub.group({ target: 'shades', on: true });
  assert.deepEqual([a.sent.splice(0), a.dev('small').state.position], [[['small', { move: 'open' }]], 100], 'the real garage door stays as it is');
  await a.run('device.update', { id: a.id('small'), section: 'garage' });
  assert.equal(a.dev('small').state.position ?? null, null, 'where it is was only a guess');
  await a.hub.group({ target: 'shades', on: false });
  assert.deepEqual(a.sent, []);
  assert.deepEqual(a.hub.capture([a.id('small'), a.id('big')]), [], 'scenes leave it alone');
  await a.run('device.update', { id: a.id('tv'), section: 'garage' });
  assert.equal(a.dev('tv').section, null, 'a TV is no garage door');
  await a.run('device.update', { id: a.id('small'), section: 'shades' });
  await a.hub.group({ target: 'shades', on: false });
  assert.deepEqual(a.sent, [['small', { move: 'close' }]]);
  await a.hub.stop();
});

test('a garage activity needs no steps and leaves what is on in the room alone', async () => {
  const a = await home();
  const movie = await a.run('activity.save', { ...about(a, 'tv'), name: 'Watch TV', steps: [{ type: 'device', deviceId: a.id('tv'), set: { on: true } }] });
  await a.run('activity.start', { id: movie.id });
  const garage = await a.run('activity.save', about(a, 'press', 'reed'));
  await a.run('activity.start', { id: garage.id });
  assert.equal(a.hub.data.current[a.room.id], movie.id);
  assert.ok(a.hub.activities.isSubsystem(garage));
  assert.ok(!a.hub.activities.isSubsystem({ deviceIds: [a.id('big'), a.id('tv')] }));
  assert.ok(!a.hub.activities.isSubsystem({ deviceIds: [a.id('reed')] }));
  await assert.rejects(a.run('activity.save', about(a, 'reed')), /at least one/);
  await a.hub.stop();
});

test('nothing opens a garage door by itself', async () => {
  const a = await home();
  const rule = (n, set) => a.run('automation.save', { name: 'Night', trigger: { type: 'time', at: '22:00', days: [] }, condition: { type: 'always' }, actions: [{ type: 'device', deviceId: a.id(n), set }] });
  await assert.rejects(rule('big', { move: 'open' }), /by hand/);
  await assert.rejects(rule('press', { key: 'press' }), /by hand/);
  await rule('big', { move: 'close' });
  await assert.rejects(a.run('activity.save', { ...about(a, 'big'), steps: [{ type: 'device', deviceId: a.id('big'), set: { move: 'open' } }] }), /by hand/);
  await assert.rejects(a.run('scene.save', { name: 'Home', items: [{ deviceId: a.id('big'), set: { move: 'open' } }] }), /can't open garage/);
  await a.hub.stop();
});

test('a linked sensor decides whether the garage door is open', async () => {
  const a = await home();
  const link = (door, sensor) => a.run('device.update', { id: a.id(door), sensor });
  await assert.rejects(link('big', a.id('reed')), /can’t tell/, 'it hasn’t said anything yet');
  a.say('reed', { contact: true });
  await assert.rejects(link('tv', a.id('reed')), /isn’t a garage door/);
  await link('press', a.id('reed'));
  await link('big', a.id('reed'));
  assert.deepEqual([a.dev('press').state.position, a.dev('big').state.position], [0, 0]);
  const heard = [];
  a.hub.on((e) => e.type === 'state' && heard.push([e.id, e.state.position]));
  a.say('reed', { contact: false });
  assert.deepEqual([a.dev('press').state.position, a.dev('big').state.position], [100, 100], 'the sensor is right, whatever the door says');
  assert.deepEqual(heard.slice(1).sort(), [[a.id('big'), 100], [a.id('press'), 100]].sort(), 'open screens hear it at once');
  a.say('big', { position: 40 });
  assert.equal(a.dev('big').state.position, 40, 'the door knows how far');
  a.online('reed', false);
  assert.equal(a.dev('big').state.position, null, 'no guess without the sensor');
  a.online('reed', true);
  await link('big', null);
  assert.equal(a.dev('big').state.position, 40);
  await a.hub.stop();
});

test('a contact that is wired the other way around', async () => {
  const a = await home();
  a.say('reed', { contact: false });
  await a.run('device.update', { id: a.id('press'), sensor: a.id('reed') });
  assert.equal(a.dev('press').state.position, 100);
  await a.run('device.update', { id: a.id('press'), opposite: true });
  assert.deepEqual([a.dev('press').state.position, a.dev('reed').state.contact], [0, true]);
  a.say('reed', { contact: true });
  assert.equal(a.dev('press').state.position, 100);
  await a.run('device.update', { id: a.id('press'), section: 'x' });
  assert.equal(a.dev('press').sensor, a.id('reed'), 'other changes keep it');
  a.drop('reed');
  assert.equal(a.dev('press').sensor, undefined);
  await a.hub.stop();
});

test('an alarm zone or an input that is on or off can tell it too', async () => {
  const a = await home();
  for (const [name, prop] of [['zone', 'motion'], ['input', 'on']]) {
    a.say(name, { [prop]: true });
    await a.run('device.update', { id: a.id('press'), sensor: a.id(name) });
    assert.equal(a.dev('press').state.position, 100);
    a.say(name, { [prop]: false });
    assert.equal(a.dev('press').state.position, 0);
    await a.run('device.update', { id: a.id('press'), opposite: true });
    assert.deepEqual([a.dev('press').state.position, a.dev(name).state[prop]], [100, false], 'only the door is turned around');
  }
  await a.run('device.update', { id: a.id('press'), sensor: a.id('zone') });
  assert.equal(a.dev('press').state.position, 0, 'another sensor starts the right way around');
  await assert.rejects(a.run('device.update', { id: a.id('press'), sensor: a.id('tv') }), /can’t tell/);
  await assert.rejects(a.run('device.update', { id: a.id('press'), sensor: a.id('press') }), /can’t tell/);
  await a.hub.stop();
});
