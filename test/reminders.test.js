import assert from 'node:assert/strict';
import { test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { after } = await import('../server/core/reminders.js');
const { whatItReads } = await import('../server/core/assistant.js');

const alex = { id: 'alex', name: 'Alex', role: 'owner' };
const sam = { id: 'sam', name: 'Sam', role: 'member' };
const settle = () => new Promise((r) => { setTimeout(r, 5); });
let tell;
const sensors = { type: 'x', name: 'Sensors', connect(ctx) {
  tell = ctx;
  ctx.setDevices([['sink', 'sensor'], ['hall', 'sensor'], ['ups', 'sensor'], ['robot', 'vacuum']].map(([nativeId, kind]) => ({ nativeId, name: { sink: 'Under the sink', hall: 'Hallway smoke', ups: 'Server battery', robot: 'Robot' }[nativeId], kind, caps: [], meta: {} })));
  ctx.ok();
  return { command() {}, close() {} };
} };
function home(data = {}) {
  const sent = [];
  const store = { data: { ...emptyData(), ...data }, save() {} };
  store.data.home.tz = 'America/Chicago';
  store.data.users = [{ ...alex, email: 'alex@example.com' }, { ...sam }];
  store.data.mail = { host: 'x', provider: 'other' };
  store.data.connections = [{ id: 'c', type: 'x', name: 'Sensors', config: {} }];
  const hub = new Hub({ store, drivers: { x: sensors }, mail: { deliver: async (mail, to, message) => { sent.push({ to, ...message }); } } });
  hub.start();
  const api = createApi(hub, {});
  return { hub, sent, call: (name, args, user = alex) => api.call(name, args, user), shown: (now) => hub.reminders.snapshot(now), notes: () => hub.data.activity.map((n) => n.text) };
}
// Noon in Chicago, unless it says otherwise.
const day = (d, time = '18:00') => new Date(`${d}T${time}:00Z`);

test('counts days and months the way a calendar does', () => {
  assert.equal(after('2027-01-31', { n: 1, unit: 'months' }), '2027-02-28');
  assert.equal(after('2027-11-30', { n: 3, unit: 'months' }), '2028-02-29');
  assert.equal(after('2028-02-29', { n: 1, unit: 'years' }), '2029-02-28');
  assert.equal(after('2026-12-28', { n: 2, unit: 'weeks' }), '2027-01-11');
});

test('water is on every screen without setting anything up, until it’s dry', async () => {
  const { hub, shown, notes, call, sent } = home();
  tell.setState('sink', { leak: false });
  assert.deepEqual(shown().alerts, []);
  tell.setState('sink', { leak: true });
  assert.match(hub.snapshot().reminders.alerts[0].title, /^Water detected: Under the sink$/);
  assert.equal(notes().filter((n) => n.startsWith('Water detected')).length, 1);
  await settle();
  assert.equal(sent.length, 0, 'nobody chose to get emails');
  // It isn't news again when it flickers, but it's still on the screen.
  tell.setState('sink', { leak: false });
  assert.deepEqual(shown().alerts, []);
  tell.setState('sink', { leak: true });
  assert.equal(shown().alerts.length, 1);
  assert.equal(notes().filter((n) => n.startsWith('Water detected')).length, 1);
  tell.setOnline('sink', false);
  assert.match(shown().alerts[0].text, /not responding now/, 'a sensor that goes under is no reason to stop');
  await call('reminder.watch', { what: 'leak', deviceIds: [] });
  assert.deepEqual(shown().alerts, []);
  await call('reminder.watch', { what: 'leak', deviceIds: ['c:sink'] });
  assert.equal(shown().alerts.length, 1);
  await hub.stop();
});

test('an alert is emailed right away to who the owner chose, and not again after a restart', async () => {
  const { hub, call, sent } = home();
  await assert.rejects(call('reminder.people', { people: ['sam'] }), /Sam has no email address yet/);
  await assert.rejects(call('reminder.people', { people: ['alex'] }, sam), /Only the owner/);
  await call('reminder.people', { people: ['alex'] });
  tell.setState('hall', { smoke: true });
  tell.setState('ups', { outage: true });
  await settle();
  assert.deepEqual(sent.map((m) => m.subject), ['Smoke detected: Hallway smoke', 'The power is out, and Server battery runs on its battery']);
  assert.match(sent[0].text, /This started at .*Sent by the reminders of My home/s);
  await hub.stop();
  const again = home({ reminders: structuredClone(hub.data.reminders) });
  tell.setState('hall', { smoke: true });
  await settle();
  assert.equal(again.sent.length, 0);
  assert.equal(again.shown().alerts.length, 1, 'but the screens still show it');
  await again.hub.stop();
  // Water that was there before the app started is news.
  const fresh = home({ reminders: { ...structuredClone(hub.data.reminders), told: {} } });
  tell.setState('sink', { leak: true });
  await settle();
  assert.equal(fresh.sent.length, 1);
  await fresh.hub.stop();
});

test('a low battery stays until there’s a new one, and only for things with batteries to replace', async () => {
  const { hub, shown, call } = home();
  tell.setState('sink', { leak: false, battery: 16 });
  tell.setState('robot', { battery: 5 });
  tell.setState('ups', { outage: false, battery: 5 });
  assert.deepEqual(shown().due, []);
  tell.setState('sink', { battery: 14 });
  assert.deepEqual(shown().due.map((r) => [r.title, r.text]), [['Low battery: Under the sink', '14% left']]);
  tell.setState('sink', { battery: 18 });
  assert.equal(shown().due.length, 1);
  await call('reminder.later', { key: 'battery:c:sink' }, sam);
  assert.equal(shown().due.length, 0);
  assert.equal(shown(new Date(Date.now() + 8 * 86_400_000)).due.length, 1);
  tell.setState('sink', { battery: 100 });
  tell.setState('sink', { battery: 10 });
  assert.equal(shown().due.length, 1, 'the next low battery isn’t put off');
  await hub.removeConnection('c');
  assert.deepEqual([hub.data.reminders.told, hub.data.reminders.later, shown().due], [{}, {}, []]);
  await hub.stop();
});

test('upkeep is due on its day, comes by email in the morning, and starts over when it’s done', async () => {
  const { hub, call, shown, sent } = home();
  const { reminders } = hub;
  await call('reminder.people', { people: ['alex'] });
  await assert.rejects(call('reminder.save', { name: '', every: { n: 1, unit: 'months' } }), /what to remind you of/);
  for (const every of [{ n: 0, unit: 'days' }, { n: 1, unit: 'toString' }, { n: 1.5, unit: 'weeks' }, undefined]) await assert.rejects(call('reminder.save', { name: 'x', every }), /how often/);
  await assert.rejects(call('reminder.save', { name: 'x', every: { n: 1, unit: 'days' }, due: '2027-02-31' }), /choose the day/);
  await assert.rejects(call('reminder.save', { name: 'x', every: { n: 1, unit: 'days' } }, sam), /Only the owner/);
  const air = await call('reminder.save', { name: 'Replace the air filter', icon: 'air', note: 'Size 20x25x1', every: { n: 3, unit: 'months' }, due: '2027-03-10' });
  await call('reminder.save', { name: 'Test the smoke detectors', icon: 'smoke', every: { n: 1, unit: 'months' }, due: '2027-03-10' });
  assert.equal(shown(day('2027-03-09')).due.length, 0);
  // Two in the morning on the 10th in UTC is still the 9th at home.
  assert.equal(shown(day('2027-03-10', '02:00')).due.length, 0);
  assert.equal(shown(day('2027-03-10', '07:00')).due.length, 2);
  let news = 0;
  hub.on((e) => { if (e.type === 'data') news += 1; });
  reminders.tick(day('2027-03-09'));
  reminders.tick(day('2027-03-10', '07:00'));
  assert.ok(news, 'open screens hear that it’s due');
  await settle();
  assert.equal(sent.length, 0, 'not in the middle of the night');
  reminders.tick(day('2027-03-10', '15:05'));
  reminders.tick(day('2027-03-10', '15:06'));
  await settle();
  assert.deepEqual(sent.map((m) => m.subject), ['2 reminders for your home']);
  assert.match(sent[0].text, /Replace the air filter\. Due today\. Size 20x25x1/);
  await call('reminder.done', { id: hub.data.reminders.list[1].id }, sam);
  assert.equal(hub.data.reminders.list[1].done.by, 'Sam');
  hub.data.reminders.list[1].due = '2027-06-01'; // the clock of this test is ahead
  reminders.tick(day('2027-03-16'));
  await settle();
  assert.equal(sent.length, 1);
  reminders.tick(day('2027-03-17'));
  await settle();
  assert.deepEqual(sent.map((m) => m.subject), ['2 reminders for your home', 'Replace the air filter'], 'again after a week');
  assert.equal(shown(day('2027-03-17')).due[0].text, 'Due for 7 days');
  assert.equal(reminders.done(air.id, 'Alex', day('2027-03-20')).due, '2027-06-20', 'counted from when it was done');
  reminders.later(`upkeep:${air.id}`, day('2027-06-20'));
  assert.equal(shown(day('2027-06-26')).due.some((r) => r.id === air.id), false);
  assert.equal(shown(day('2027-06-27')).due.some((r) => r.id === air.id), true);
  await call('reminder.delete', { id: air.id });
  assert.equal(shown(day('2027-07-27')).due.some((r) => r.id === air.id), false);
  await assert.rejects(call('reminder.done', { id: air.id }), /isn't here any more/);
  await hub.stop();
});

test('the voice knows what there is to do', async () => {
  const { hub, call } = home();
  await call('reminder.save', { name: 'Clean the gutters', every: { n: 6, unit: 'months' }, due: '2020-01-01' });
  assert.match(whatItReads(hub).about, /To do in the home: Clean the gutters\. Due for \d+ days\./);
  await hub.stop();
});
