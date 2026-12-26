import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { pagesFor } = await import('../server/core/pages.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { cameras, mediaEndpoints, wiring } = await import('../web/src/endpoints.js');
const { choicesFor, reading } = await import('../web/src/page-choices.js');
const { buttonPages, handyFirst, numberKeys, otherKeys, windKeys } = await import('../web/src/words.js');
const open = [];
after(async () => { for (const c of open) await c(); });

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  const owner = { id: 'o', name: 'Alex', role: 'owner' };
  const member = { id: 'm', name: 'Sam', role: 'member' };
  const call = (name, args, user = owner) => api.call(name, args, user);
  const rooms = {};
  for (const name of ['Living room', 'Kitchen']) rooms[name] = (await call('room.save', { name })).id;
  await hub.addConnection('demo', {});
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  const place = (n, roomId, extra = {}) => call('device.update', { id: dev(n).id, roomId, ...extra });
  for (const d of hub.devices()) await call('device.update', { id: d.id, roomId: null });
  for (const n of ['tv', 'receiver', 'appletv', 'ceiling']) await place(n, rooms['Living room']);
  for (const n of ['kitchentv', 'counter']) await place(n, rooms.Kitchen);
  const activity = (roomId, d) => call('activity.save', { name: 'Watch TV', roomId, deviceIds: [dev(d).id], controlId: dev(d).id, steps: [{ type: 'device', deviceId: dev(d).id, set: { on: true } }] });
  const living = await activity(rooms['Living room'], 'tv');
  return { hub, call, dev, place, rooms, owner, member, living, page: `activity:${living.id}`, kitchen: await activity(rooms.Kitchen, 'kitchentv') };
}
const show = (d, what = 'power', extra = {}) => ({ id: `i-${d.nativeId}`, type: 'device', deviceId: d.id, show: what, ...extra });

test('What someone adds to a page is only on their own account', async () => {
  const { hub, call, dev, owner, member, page } = await makeHome();
  await call('page.save', { page, items: [show(dev('ceiling'), 'brightness', { wide: true, sneaky: 1 }), { id: 'h', type: 'heading', text: '  Lights ' }] }, member);
  assert.deepEqual(pagesFor(hub.data, owner), {});
  assert.deepEqual(pagesFor(hub.data, member)[page], [{ id: 'i-ceiling', type: 'device', wide: true, deviceId: dev('ceiling').id, show: 'brightness' }, { id: 'h', type: 'heading', wide: false, text: 'Lights' }]);
  await call('page.save', { page, items: [] }, member);
  assert.deepEqual(member.pages, {});
});

test('A page only takes devices of its room and shared ones', async () => {
  const { hub, call, dev, place, rooms, member, page } = await makeHome();
  const save = (...items) => call('page.save', { page, items }, member).then(() => (pagesFor(hub.data, member)[page] ?? []).map((i) => i.id));
  assert.deepEqual(await save(show(dev('ceiling')), show(dev('counter')), show(dev('climate'), 'target')), ['i-ceiling'], 'not the kitchen, and nothing without a room');
  await place('climate', null, { shared: true });
  assert.deepEqual(await save(show(dev('ceiling')), show(dev('climate'), 'target')), ['i-ceiling', 'i-climate']);
  await place('climate', rooms.Kitchen);
  assert.equal(hub.data.devices[dev('climate').id].shared, undefined, 'a room of its own ends sharing');
  assert.deepEqual(pagesFor(hub.data, member)[page].map((i) => i.id), ['i-ceiling'], 'and it leaves the page');
});

test('Items go away with what they were about', async () => {
  const { hub, call, dev, member, page, living, kitchen } = await makeHome();
  const scene = await call('scene.save', { name: 'Cozy', deviceIds: [dev('ceiling').id] });
  await call('page.save', { page, items: [{ id: 's', type: 'scene', sceneId: scene.id }, { id: 'c', type: 'clock' }, { id: 'l', type: 'link', to: 'see/lights' }, { id: 'x', type: 'link', to: 'settings' }, { id: 'k', type: 'activity', activityId: kitchen.id }] }, member);
  const ids = () => pagesFor(hub.data, member)[page]?.map((i) => i.id);
  assert.deepEqual(ids(), ['s', 'c', 'l'], 'no settings page, and no activity of another room');
  await call('scene.delete', { id: scene.id });
  assert.deepEqual(ids(), ['c', 'l']);
  await call('activity.delete', { id: living.id });
  assert.equal(ids(), undefined);
  await assert.rejects(call('page.save', { page, items: [] }, member), /isn’t here any more/);
});

test('A page says what’s wrong with what it’s given', async () => {
  const { call, dev, page, member } = await makeHome();
  const save = (items) => call('page.save', { page, items }, member);
  await assert.rejects(save('all'), /choose what to show/);
  await assert.rejects(save([show(dev('ceiling'), 'explode')]), /choose what to show/);
  await assert.rejects(save([{ type: 'heading', text: ' ' }]), /type a heading/);
  await assert.rejects(save(Array.from({ length: 41 }, () => ({ type: 'clock' }))), /room for 40/);
  await assert.rejects(call('device.update', { id: dev('ceiling').id, shared: true }, member), /Only the owner/);
});

test('Setting up an activity only offers its own room and shared equipment', async () => {
  const { hub, call, dev, place, rooms } = await makeHome();
  const names = (roomId) => mediaEndpoints(hub.snapshot(), roomId).map((d) => d.nativeId).sort();
  assert.deepEqual(names(rooms['Living room']), ['appletv', 'tv']);
  assert.deepEqual(names(rooms.Kitchen), ['kitchentv']);
  const options = (roomId) => wiring(hub.snapshot(), { name: 'Console' }, roomId)[0].options.map((d) => d.nativeId).sort();
  assert.deepEqual(options(rooms.Kitchen), ['kitchentv']);
  await place('receiver', null, { shared: true });
  assert.deepEqual(options(rooms.Kitchen), ['kitchentv', 'receiver'], 'a shared receiver serves every room');
  await place('receiver', rooms['Living room']);
  await call('device.update', { id: dev('kitchentv').id, out: { to: dev('receiver').id, source: dev('receiver').meta.sources[0].id } });
  assert.equal(wiring(hub.snapshot(), { deviceId: dev('kitchentv').id }, rooms.Kitchen)[0].out.to, dev('receiver').id, 'a cable that was already set up stays');
  assert.deepEqual(cameras(hub.snapshot(), rooms.Kitchen), []);
});

test('A device offers its controls and readings, but never the bare button of a garage door', async () => {
  const { hub, dev } = await makeHome();
  const home = hub.snapshot().home;
  const shows = (d) => choicesFor(d, home).map((c) => c.show);
  assert.ok(shows(dev('climate')).includes('read:temperature') && shows(dev('climate')).includes('target'));
  assert.ok(shows(dev('ceiling')).includes('brightness'));
  const door = { name: 'Gate', kind: 'switch', caps: [], online: true, state: {}, meta: { garage: true, extraKeys: [{ id: 'press', name: 'Press' }] } };
  assert.deepEqual(shows(door), ['garage']);
  const sensor = { name: 'Backyard', kind: 'camera', caps: [], online: true, state: { motion: false }, meta: {} };
  assert.equal(reading(sensor, 'motion', home).value, 'No movement');
  assert.equal(reading({ ...sensor, online: false }, 'motion', home).value, 'Not responding');
  assert.equal(reading({ ...sensor, state: {} }, 'motion', home).value, 'No reading yet');
});

test('The owner puts buttons on a subsystem’s page for everyone', async () => {
  const { hub, call, dev, place, rooms, member, living } = await makeHome();
  const alarm = await call('activity.save', { name: 'Alarm', subsystem: true, roomId: rooms['Living room'] });
  const items = [show(dev('ceiling')), show(dev('counter')), { id: 'c', type: 'clock' }];
  await call('activity.items', { id: alarm.id, items });
  const shown = () => hub.snapshot().activities.find((a) => a.id === alarm.id).items.map((i) => i.id);
  assert.deepEqual(shown(), ['i-ceiling', 'c'], 'not the kitchen');
  await assert.rejects(call('activity.items', { id: alarm.id, items: [] }, member), /owner/);
  await assert.rejects(call('activity.items', { id: living.id, items }), /remote and volume/);
  await call('page.save', { page: `activity:${alarm.id}`, items: [{ id: 'mine', type: 'clock' }] }, member);
  assert.deepEqual(pagesFor(hub.data, member)[`activity:${alarm.id}`].map((i) => i.id), ['mine'], 'the widgets bar is separate');
  await call('activity.save', { ...alarm, name: 'House alarm', items: [] });
  assert.deepEqual(shown(), ['i-ceiling', 'c'], 'changing its name keeps the buttons');
  await place('ceiling', rooms.Kitchen);
  assert.deepEqual(shown(), ['c']);
});

test('Opening a subsystem leaves what’s on in the room alone', async () => {
  const { hub, call, rooms, living } = await makeHome();
  await call('activity.start', { id: living.id });
  const alarm = await call('activity.save', { name: 'Alarm', subsystem: true, roomId: rooms['Living room'] });
  await call('activity.start', { id: alarm.id });
  assert.equal(hub.data.current[rooms['Living room']], living.id);
  await assert.rejects(call('activity.save', { name: 'Nothing', roomId: rooms['Living room'] }), /at least one/);
});

test('rewind and fast forward are found under every brand’s own ids', () => {
  const ids = (...keys) => { const { back, ahead, seconds } = windKeys({ meta: { extraKeys: keys.map(([id, name]) => ({ id, name })) } }); return [back?.id, ahead?.id, Boolean(seconds)]; };
  assert.deepEqual(ids(['InstantReplay', 'Instant replay'], ['Rev', 'Rewind'], ['Fwd', 'Fast forward']), ['Rev', 'Fwd', false]);
  assert.deepEqual(ids(['KEY_REWIND', 'Rewind'], ['KEY_FF', 'Fast forward']), ['KEY_REWIND', 'KEY_FF', false]);
  assert.deepEqual(ids(['skipForward', 'Skip ahead 10 seconds'], ['skipBack', 'Skip back 10 seconds']), ['skipBack', 'skipForward', true]);
  assert.deepEqual(windKeys({ meta: {} }), { back: undefined, ahead: undefined, seconds: true });
});

test('the buttons above the arrows start with the ones people use most', () => {
  const names = handyFirst(['Number 1', 'Red', 'Info', 'Settings menu', 'Options (star button)', 'TV guide'].map((name) => ({ id: name, name }))).map((k) => k.short);
  assert.deepEqual(names, ['Guide', 'Menu', 'Info', 'Options', 'Red', '1']);
});

test('the buttons above the arrows are divided into pages, and none gets lost', () => {
  const few = ['Guide', 'Menu', 'Info'];
  assert.deepEqual(buttonPages(few, { width: 358, lines: 1 }), [[[0, 1, 2]]]);
  assert.deepEqual(buttonPages([], { width: 358, lines: 2 }), []);
  const many = ['Guide', 'Control Center', 'Screen saver', 'A name of 20 letters', ...Array.from({ length: 20 }, (_, n) => `Number ${n}`)];
  for (const width of [288, 358, 560]) for (const lines of [1, 2, 3]) {
    const pages = buttonPages(many, { width, lines });
    assert.deepEqual(pages.flat(2), many.map((_, n) => n), 'all of them, in order');
    assert.ok(pages.length > 1 && pages.every((p) => p.length <= lines));
  }
  assert.ok(buttonPages(many, { width: 358, lines: 3 }).length < buttonPages(many, { width: 358, lines: 1 }).length);
});

test('The owner makes the row above the arrows, and everyone can press its buttons', async () => {
  const { hub, call, dev, member, living } = await makeHome();
  const sent = [];
  const real = hub.command.bind(hub);
  hub.command = (id, set, ...rest) => { sent.push(set); return real(id, set, ...rest); };
  const avr = dev('receiver').id;
  const step = (set, extra) => ({ type: 'device', deviceId: avr, set, ...extra });
  const save = (buttons, user) => call('activity.buttons', { id: living.id, buttons }, user);
  const row = () => hub.snapshot().activities.find((a) => a.id === living.id).buttons;
  await save([{ id: 'movie', name: 'Movie', steps: [step({ key: 'movie' })] }, { id: 'code', name: 'My code', steps: [step({ raw: 'MSMOVIE' }, { times: 2 }), { type: 'wait', seconds: 0.5 }, step({ volume: 30 })] }]);
  assert.deepEqual(row().map((b) => b.name), ['Movie', 'My code']);
  await assert.rejects(save([], member), /owner/);
  await assert.rejects(call('device.command', { id: avr, set: { raw: 'MSMOVIE' } }, member), /custom codes/);
  await call('activity.press', { id: living.id, buttonId: 'code' }, member);
  assert.deepEqual(sent, [{ raw: 'MSMOVIE' }, { raw: 'MSMOVIE' }, { volume: 30 }], 'the owner chose this code, so anyone can use the button');
  await assert.rejects(call('activity.press', { id: living.id, buttonId: 'gone' }, member), /removed/);
  await assert.rejects(save([{ name: 'Empty', steps: [] }]), /what “Empty” should do/);
  await assert.rejects(save([{ name: 'Slow', steps: [step({ key: 'movie' }), { type: 'wait', seconds: 60 }] }]), /10 seconds/);
  await call('activity.save', { ...living, name: 'Films' });
  assert.equal(row().length, 2, 'changing the activity keeps them');
  const scene = await call('scene.save', { name: 'Cozy', deviceIds: [dev('ceiling').id] });
  await save([{ id: 's', name: 'Cozy', steps: [{ type: 'scene', sceneId: scene.id }] }, { id: 'movie', name: 'Movie', steps: [step({ key: 'movie' })] }]);
  await assert.rejects(call('scene.delete', { id: scene.id }), /uses this scene/);
  hub.activities.forget(avr);
  assert.deepEqual(row().map((b) => b.id), ['s'], 'a removed device takes its buttons along');
  await save(null);
  assert.equal(row(), undefined);
});

test('numbers have a pad of their own, so they aren’t above the arrows too', () => {
  const tv = (...names) => ({ caps: ['keys'], meta: { extraKeys: names.map((name) => ({ id: name, name })) } });
  const all = Array.from({ length: 10 }, (_, n) => `Number ${n}`);
  const full = tv('Guide', ...all, 'Enter');
  assert.deepEqual(numberKeys(full).digits.map((k) => k.id), all);
  assert.equal(numberKeys(full).enter.id, 'Enter');
  assert.deepEqual(otherKeys(full).map((k) => k.id), ['Guide']);
  const some = tv('Guide', 'Number 1', 'Enter');
  assert.equal(numberKeys(some), null, 'only with all ten');
  assert.equal(otherKeys(some).length, 3);
  assert.equal(numberKeys({ ...full, caps: [] }), null, 'without arrows there’s no page next to them');
});
