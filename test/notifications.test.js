// Notifications: who gets what, in which words, and what happens when a phone is gone or the internet is out.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fakePush } from './fake-push.js';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { triggersOf, choiceOf, deviceTriggerWords } = await import('../server/core/triggers.js');
const webpush = await import('../server/lib/webpush.js');
const until = async (check, what = 'it') => { for (let i = 0; i < 300; i += 1) { if (check()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error(`Never happened: ${what}`); };
const rest = (ms = 60) => new Promise((r) => { setTimeout(r, ms); });

const alex = { id: 'alex', name: 'Alex', role: 'owner' };
const sam = { id: 'sam', name: 'Sam', role: 'member' };
const wall = { id: 'wall', name: 'Wall', role: 'member', local: true };
const DEVICES = [
  ['bell', 'Front doorbell', 'sensor', [], { visitor: false, battery: 60 }], ['freezer', 'Freezer', 'sensor', [], { temperature: -20 }], ['water', 'Under the sink', 'sensor', [], { leak: false }],
  ['tv', 'TV', 'tv', ['on', 'source'], { on: false, source: 'hdmi1' }], ['well', 'Well', 'sensor', [], { waterLevel: 80, pumpState: 'idle', dry: false }],
  ['door', 'Garage door', 'cover', ['coverMove'], { position: 0 }], ['contact', 'Garage contact', 'sensor', [], { contact: true }],
];
async function home(t, options = {}) {
  const service = await fakePush();
  const data = Object.assign(emptyData(), { homeId: 'maple', users: [{ ...alex }, { ...sam }, { ...wall }], rooms: [{ id: 'k', name: 'Kitchen' }], connections: [{ id: 'c', type: 'x', name: 'Things', config: {} }] });
  Object.assign(data.home, { name: 'Maple Street', tz: 'America/Chicago' });
  let ctx;
  const driver = { type: 'x', name: 'X', connect(c) { ctx = c; c.setDevices(DEVICES.map(([nativeId, name, kind, caps]) => ({ nativeId, name, kind, caps, meta: { ...(nativeId === 'tv' && { sources: [{ id: 'hdmi1', name: 'Cable box' }, { id: 'nf', name: 'Netflix' }] }), ...(nativeId === 'door' && { garage: true }) } }))); for (const [id, , , , s] of DEVICES) c.setState(id, s); c.ok(); return { command() {}, close() {} }; } };
  const hub = new Hub({ store: { data, save() {} }, drivers: { x: driver }, push: { ...webpush, isPushService: (a) => a.startsWith(service.url), ...options } });
  hub.start();
  data.devices['c:freezer'].roomId = 'k';
  t.after(async () => { await hub.stop(); await service.close(); });
  const api = createApi(hub, {});
  const call = (name, args, user = alex) => api.call(name, args, user);
  const phone = async (name, user) => { const d = service.device(name, (await call('push.key', {}, user)).key); await call('push.add', d, user); return d; };
  return { hub, data, call, service, phone, set: (id, s) => ctx.setState(id, s), ctx, text: () => service.got.map((g) => `${g.to}: ${g.title} | ${g.body}`) };
}
const when = (deviceId, prop, op, value, more) => ({ type: 'device', deviceId: `c:${deviceId}`, prop, op, value, ...more });

test('a message is encrypted the way the standard says', () => {
  // The example of RFC 8291, section 5.
  const out = webpush.encrypt('When I grow up, I want to be a watermelon', { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' }, { privateKey: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw', salt: 'DGv6ra1nlYgDCS1FRnbzlw' });
  assert.equal(out.toString('base64url'), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('notifications only go to push services', () => {
  for (const good of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/x', 'https://wns2-by3p.notify.windows.com/w/?token=x']) assert.ok(webpush.isPushService(good), good);
  for (const bad of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://192.168.1.1/x', 'https://evilpush.apple.com/x', 'https://fcm.googleapis.com:444/x', 'https://a@fcm.googleapis.com/', '', null]) assert.ok(!webpush.isPushService(bad), String(bad));
});

test('someone’s own words, filled in, go to the people who should get them', async (t) => {
  const { call, phone, set, service, text, data } = await home(t);
  await phone('Alex phone', alex);
  await phone('Sam phone', sam);
  const { id } = await call('notice.save', { name: 'Freezer', trigger: when('freezer', 'temperature', 'above', -10), step: { people: ['alex', 'sam'], title: 'Check the {device}', message: 'It’s {value} in the {room} at {home}. {nonsense}' }, every: 60 });
  set('freezer', { temperature: -9 });
  await until(() => service.got.length === 2);
  assert.deepEqual(text().sort(), ['Alex phone: Check the Freezer | It’s 16°F in the Kitchen at Maple Street. {nonsense}', 'Sam phone: Check the Freezer | It’s 16°F in the Kitchen at Maple Street. {nonsense}']);
  assert.equal(service.got[0].page, 'rooms/k');
  assert.equal(service.got[0].home, 'maple');
  assert.equal(service.got[0].urgency, 'high');
  set('freezer', { temperature: -15 }); set('freezer', { temperature: -5 });
  await rest();
  assert.equal(service.got.length, 2, 'silent for an hour');
  assert.ok(!data.activity.some((a) => a.text.includes('Freezer')), 'what goes to someone isn’t in the history that everyone reads');
  data.notices[0].lastRun -= 3_600_001;
  await call('notice.toggle', { id, enabled: false }, sam); // only for Sam
  set('freezer', { temperature: -15 }); set('freezer', { temperature: -5 });
  await until(() => service.got.length === 3);
  await rest();
  assert.equal(service.got.length, 3);
  assert.equal(service.got[2].to, 'Alex phone');
});

test('without words of their own, a notification says what happened', async (t) => {
  const { call, phone, set, service, text } = await home(t);
  await phone('Phone', alex);
  const make = (trigger) => call('notice.save', { trigger, step: { people: ['alex'] } });
  await make(when('tv', 'source', 'is', 'nf'));
  await make(when('well', 'waterLevel', 'below', 20));
  await make(when('well', 'pumpState', 'changes'));
  await make(when('well', 'dry', 'is', true));
  await make(when('bell', 'battery', 'below', 20));
  set('tv', { source: 'nf' }); set('well', { waterLevel: 19 }); set('well', { pumpState: 'pumping' }); set('well', { dry: true }); set('bell', { battery: 19 });
  await until(() => service.got.length === 5);
  const said = text().map((x) => x.replace(/ at \d+:\d+ [AP]M\.$/, '')).sort();
  assert.deepEqual(said, ['Front doorbell battery went below 20%', 'TV input changed to Netflix', 'Well dry changed to yes', 'Well pump state changed to pumping', 'Well water level went below 20'].map((x) => `Phone: Maple Street | ${x}`));
});

test('a device that stops responding is something to hear about, but a restart isn’t', async (t) => {
  const { call, phone, hub, service, text } = await home(t);
  await phone('Phone', alex);
  await call('notice.save', { trigger: when('tv', 'online', 'is', false), step: { people: ['alex'] } });
  await hub.reopen('c');
  await rest();
  assert.equal(service.got.length, 0);
  hub.setDeviceOnline('c:tv', false);
  await until(() => service.got.length === 1);
  assert.match(text()[0], /TV stopped responding at/);
});

test('a garage door with a sensor opens when its sensor says so, once', async (t) => {
  const { call, phone, set, data, service, text } = await home(t);
  await phone('Phone', alex);
  data.devices['c:door'].sensor = 'c:contact';
  await call('notice.save', { trigger: when('door', 'position', 'above', 0), step: { people: ['alex'], message: 'The {device} is open' } });
  set('door', { position: 50 }); // the motor's own guess doesn't count
  await rest();
  assert.equal(service.got.length, 0);
  set('contact', { contact: false });
  await until(() => service.got.length === 1);
  assert.equal(text()[0], 'Phone: Maple Street | The Garage door is open');
});

test('the home tells everyone about water and the doorbell, unless they switched that off', async (t) => {
  const { call, phone, set, service, text } = await home(t);
  await phone('Alex phone', alex);
  await phone('Sam phone', sam);
  await call('notice.tells', { what: 'door', on: false }, sam);
  set('bell', { visitor: true }); set('bell', { visitor: false }); set('bell', { visitor: true });
  await until(() => service.got.length === 1);
  await rest();
  assert.deepEqual(text().map((x) => x.split(',')[0]), ['Alex phone: Someone is at the door | Front doorbell'], 'pressing twice is one visitor');
  assert.equal(service.got[0].kind, 'urgent');
  set('water', { leak: true });
  await until(() => service.got.length === 3);
  assert.match(text()[2], /Water detected: Under the sink/);
});

test('members only make notifications for themselves, and nobody sees or changes someone else’s', async (t) => {
  const { hub, call, data } = await home(t);
  const { id } = await call('notice.save', { trigger: when('tv', 'on', 'is', true), step: { people: ['alex', 'wall'], message: 'Secret' } }, sam);
  assert.deepEqual(data.notices[0].actions[0].people, ['sam']);
  assert.ok(!JSON.stringify([hub.snapshot(), hub.notifications.view(alex)]).includes('Secret'));
  await assert.rejects(call('notice.save', { id, trigger: when('tv', 'on', 'is', true), step: { people: ['alex'] } }), /isn’t here any more/);
  await assert.rejects(call('notice.toggle', { id, enabled: false }), /isn’t here any more/);
  await call('notice.delete', { id });
  assert.equal(data.notices.length, 1);
  await assert.rejects(call('push.add', { id: 'x' }, wall), /your own account/);
  await assert.rejects(call('notice.save', { trigger: when('tv', 'on', 'is', true), step: {} }, wall), /your own account/);
  for (const prop of ['constructor', '__proto__', 'color', 'a b', 7]) await assert.rejects(call('notice.save', { trigger: when('tv', prop, 'changes'), step: {} }, sam), /choose what should happen/, String(prop));
  hub.notifications.forgetPerson('sam');
  assert.equal(data.notices.length, 0);
});

test('an automation can send one too, and an activity can’t', async (t) => {
  const { call, phone, service, text } = await home(t);
  await phone('Phone', alex);
  const step = { type: 'notify', people: ['alex', 'nobody', 'wall'], title: '', message: 'Good night', quiet: true };
  const a = await call('automation.save', { name: 'Bedtime', trigger: { type: 'time', at: '23:00' }, actions: [step] });
  assert.deepEqual(a.actions[0].people, ['alex']);
  await call('automation.run', { id: a.id });
  await until(() => service.got.length === 1);
  assert.deepEqual([text()[0], service.got[0].urgency, service.got[0].kind], ['Phone: Maple Street | Good night', 'normal', 'quiet']);
  await assert.rejects(call('activity.save', { name: 'TV', roomId: 'k', steps: [step] }), /Only automations/);
});

test('it tries again when the internet is out, and forgets a phone that’s gone', async (t) => {
  const { call, phone, set, service, data, hub } = await home(t, { waits: [20, 20, 20] });
  const device = await phone('Phone', alex);
  await call('notice.save', { trigger: when('tv', 'on', 'is', true), step: { people: ['alex'] } });
  service.status = 503;
  set('tv', { on: true });
  await rest(30);
  service.status = 201;
  await until(() => service.got.length === 1);
  service.status = 503;
  set('tv', { on: false }); set('tv', { on: true });
  await until(() => data.pushDevices[0].problem);
  assert.match(hub.notifications.view(alex).devices[0].problem, /no internet/);
  await assert.rejects(call('push.test', { id: device.id }), /has internet/);
  service.status = 201;
  await call('push.test', { id: device.id });
  [...service.devices.values()][0].gone = true;
  data.pushDevices[0].at -= 3_600_000;
  await assert.rejects(call('push.test', { id: device.id }), /Turn them on again there/);
  assert.equal(data.pushDevices.length, 0);
});

test('a long message still fits, and what a screen gets has no addresses or keys', async (t) => {
  const { call, phone, service, hub } = await home(t);
  const device = await phone('Phone', alex);
  await hub.notifications.deliver(hub.data.pushKeys, hub.data.pushDevices[0], hub.notifications.payload({ title: 'T', body: '🏠'.repeat(4000) }));
  assert.ok(service.got[0].body.endsWith('…'));
  const seen = JSON.stringify([hub.snapshot(), hub.notifications.view(alex)]);
  for (const secret of [device.endpoint, device.auth, device.p256dh, hub.data.pushKeys.privateKey]) assert.ok(!seen.includes(secret));
  await assert.rejects(call('push.add', { ...device, endpoint: 'https://192.168.1.1/x' }), /doesn’t understand/);
});

test('every device offers what it reports, each choice under its own key', async (t) => {
  const { hub, call } = await home(t);
  for (const d of hub.devices()) {
    const all = triggersOf(d);
    assert.equal(new Set(all.map((x) => x.key)).size, all.length, d.name);
    for (const { key, name, t: part } of all) {
      const trigger = { type: 'device', deviceId: d.id, minutes: 0, ...part };
      assert.equal(choiceOf(trigger), key, name);
      assert.doesNotMatch(deviceTriggerWords(trigger, d, hub.data.home), /undefined|NaN/);
      await call('notice.save', { trigger, step: { people: ['alex'] } });
    }
  }
  const names = (id) => triggersOf(hub.device(`c:${id}`)).map((x) => x.name);
  assert.ok(['Water level goes below', 'Pump state becomes', 'Pump state changes', 'Dry: yes', 'Stops responding'].every((n) => names('well').includes(n)), names('well').join());
  assert.ok(names('door').includes('Opens'));
});

test('signing out everywhere also ends the notifications there', async (t) => {
  const { createServer } = await import('../server/index.js');
  const { Integrations } = await import('../server/integrations.js');
  const service = await fakePush();
  const dataDir = mkdtempSync(join(tmpdir(), 'push-'));
  const it = createServer({ dataDir, integrations: await Integrations.open(), pushAt: { isPushService: (a) => a.startsWith(service.url) } });
  await new Promise((r) => { it.server.listen(0, '127.0.0.1', r); });
  t.after(async () => { await it.close(); await service.close(); rmSync(dataDir, { recursive: true, force: true }); });
  let cookie = '';
  const ask = async (action, args = {}) => {
    const r = await fetch(`http://127.0.0.1:${it.server.address().port}/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) });
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    const body = await r.json();
    if (!r.ok) throw new Error(body.error);
    return body;
  };
  await ask('claim', { name: 'Alex', password: 'long enough' });
  await ask('hello');
  const { key, home: id } = await ask('push.key');
  assert.ok(id);
  await ask('push.add', { ...service.device('Tab', key), kind: 'browser', url: 'http://10.0.0.2:8300' });
  assert.equal((await ask('snapshot')).notifications.devices[0].name, 'Tab');
  await ask('push.test', { id: it.store.data.pushDevices[0].id });
  assert.equal(service.got[0].url, 'http://10.0.0.2:8300');
  await ask('user.password', { current: 'long enough', password: 'even longer' });
  assert.equal(it.store.data.pushDevices.length, 0);
});

test('a phone that was taken off the list stays off, until someone turns it on there', async (t) => {
  const { call, data, phone } = await home(t);
  const d = await phone('one', alex);
  assert.deepEqual(await call('push.add', { ...d, again: true }, alex), { id: d.id });
  await call('push.remove', { id: d.id }, sam); // not theirs
  assert.equal(data.pushDevices.length, 1);
  await call('push.remove', { id: d.id }, alex);
  assert.deepEqual(await call('push.add', { ...d, again: true }, alex), { off: true });
  assert.equal(data.pushDevices.length, 0);
  await call('push.add', d, alex);
  assert.equal(data.pushDevices.length, 1);
  assert.deepEqual(await call('push.add', { ...d, again: true }, alex), { id: d.id });
});

test('Google may not know a phone yet that it has only just added', async (t) => {
  const { call, phone, set, service, data } = await home(t, { waits: [20, 20, 20], settle: [20, 20, 20] });
  const device = await phone('Phone', alex);
  const [there] = service.devices.values();
  there.gone = true;
  setTimeout(() => { there.gone = false; }, 30);
  await call('push.test', { id: device.id });
  there.gone = true;
  setTimeout(() => { there.gone = false; }, 30);
  await call('notice.save', { trigger: when('tv', 'on', 'is', true), step: { people: ['alex'] } });
  set('tv', { on: true });
  await until(() => service.got.length === 2);
  assert.equal(data.pushDevices.length, 1);
  there.gone = true;
  await assert.rejects(call('push.test', { id: device.id }), /Turn them on again there/);
  assert.equal(data.pushDevices.length, 0);
});
