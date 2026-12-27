process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeSmtp } from './fake-smtp.js';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { cleanMail, happened, PROVIDERS } = await import('../server/core/mail.js');
const { deliver } = await import('../server/lib/smtp.js');
const { pictureFrom } = await import('../server/snapshot.js');

const owner = { id: 'alex', name: 'Alex', role: 'owner' };
const until = async (test) => { for (let i = 0; i < 300; i += 1) { if (test()) return; await new Promise((r) => { setTimeout(r, 10); }); } throw new Error('It never happened'); };
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
/** A door sensor and a camera. */
const camera = { type: 'cam', name: 'Camera', connect(ctx) {
  ctx.setDevices([{ nativeId: 'cam', name: 'Porch camera', kind: 'camera', caps: [], meta: {} }, { nativeId: 'door', name: 'Front door', kind: 'sensor', caps: [], meta: {} }]);
  ctx.setState('door', { contact: true });
  ctx.ok();
  return { command() {}, close() {}, watch(id, quality, viewer) { if (camera.broken) viewer.end(new Error('no picture')); else viewer.data(JPEG, true); return () => { camera.left = true; }; } };
} };
function home(options = {}) {
  const store = { data: emptyData(), save() {} };
  Object.assign(store.data.home, { name: 'Maple <Street>', tz: 'America/Chicago' });
  store.data.users = [{ ...owner, email: 'alex@example.com', password: 'hash' }, { id: 'sam', name: 'Sam', role: 'member' }];
  store.data.connections = [{ id: 'c', type: 'cam', name: 'Camera', config: {} }];
  const hub = new Hub({ store, drivers: { cam: camera }, mail: { deliver, picture: (id) => pictureFrom(hub, id), ...options } });
  hub.start();
  const api = createApi(hub, {});
  return { hub, call: (name, args, user = owner) => api.call(name, args, user), notes: () => hub.data.activity.map((n) => n.text) };
}
const custom = (server, more) => ({ provider: 'other', from: 'alex@example.com', host: '127.0.0.1', port: server.port, security: 'none', user: 'alex@example.com', password: 'abcdefghijklmnop', ...more });
const rule = (step) => ({ name: 'Door watch', trigger: { type: 'device', deviceId: 'c:door', prop: 'contact', op: 'is', value: false }, actions: [{ type: 'email', people: ['alex'], others: [], ...step }] });

test('every provider that needs something else than a password explains it', () => {
  for (const p of PROVIDERS) assert.ok(p.unavailable ? p.intro : p.steps.length >= 3 && p.refused, p.id);
  assert.deepEqual(cleanMail({ provider: 'google', from: 'me@gmail.com', password: 'abcd efgh ijkl mnop', host: 'evil.example' }), { provider: 'google', host: 'smtp.gmail.com', port: 465, security: 'tls', user: 'me@gmail.com', from: 'me@gmail.com', password: 'abcdefghijklmnop' });
  assert.throws(() => cleanMail({ provider: 'microsoft', from: 'me@outlook.com', password: 'x' }), /Choose another provider/);
  assert.throws(() => cleanMail({ provider: 'google', from: 'me', password: 'x' }), /complete email address/);
});

test('a mail server is only saved once a test email got out, and its password stays on the server', async () => {
  const server = await fakeSmtp();
  const { hub, call } = home();
  await assert.rejects(call('mail.save', { values: custom(server, { password: 'wrong' }), to: 'a@example.com' }), /refused the sign-in/);
  assert.equal(hub.data.mail, null);
  await call('mail.save', { values: custom(server), to: 'a@example.com' });
  assert.equal(server.mails[0].to, 'a@example.com');
  assert.ok(!JSON.stringify([hub.snapshot(), await call('mail.get')]).includes('abcdefghijklmnop'));
  await call('mail.save', { values: custom(server, { password: '' }), to: 'a@example.com' });
  assert.equal(hub.data.mail.password, 'abcdefghijklmnop', 'an empty password keeps the saved one');
  await assert.rejects(call('mail.save', { values: custom(server, { password: '', host: '127.0.0.2' }), to: 'a@example.com' }), /type the password again/, 'but never sends it to another server');
  for (const name of ['mail.get', 'mail.save', 'mail.remove']) await assert.rejects(call(name, {}, { id: 'sam', name: 'Sam', role: 'member' }), /Only the owner/);
  await hub.stop();
  await server.close();
});

test('an automation emails people and other addresses what happened, with a picture', async () => {
  const server = await fakeSmtp();
  const { hub, call, notes } = home();
  await assert.rejects(call('automation.save', rule()), /Set up a mail server first/);
  await call('mail.save', { values: custom(server), to: 'a@example.com' });
  await assert.rejects(call('automation.save', rule({ people: ['sam'] })), /Sam has no email address yet/);
  await assert.rejects(call('automation.save', rule({ people: [] })), /Choose who gets/);
  await assert.rejects(call('activity.try', { step: rule().actions[0] }), /Only automations/);
  await call('automation.save', rule({ others: ['neighbor@example.com', 'nobody@example.com'], cameraId: 'c:cam' }));
  server.mails.length = 0;
  hub.setState('c:door', { contact: false });
  await until(() => notes().some((n) => n.includes('emailed')) && notes().some((n) => n.includes('couldn’t email')));
  assert.deepEqual(server.mails.map((m) => m.to), ['alex@example.com', 'neighbor@example.com']);
  const { text } = server.mails[0];
  assert.match(text.replace(/=E2=80=AF|=\r\n/g, ''), /Subject: Front door opened at \d+:\d\d [AP]M/);
  assert.ok(text.includes(JPEG.toString('base64')) && text.includes('Maple &lt;Street&gt;'));
  assert.ok(!text.includes('neighbor@example.com'), 'nobody sees who else got it');
  assert.ok(camera.left, 'the camera is let go');
  assert.ok(notes().includes('"Door watch" emailed Alex, neighbor@example.com'));
  assert.ok(notes().some((n) => n.startsWith('"Door watch" couldn’t email nobody@example.com.')));
  camera.broken = true;
  server.mails.length = 0;
  await call('automation.save', { ...rule({ subject: 'Hey', message: 'Look outside', cameraId: 'c:cam' }), id: hub.data.automations[0].id });
  await call('automation.run', { id: hub.data.automations[0].id });
  await until(() => server.mails.length);
  camera.broken = false;
  assert.match(server.mails[0].text, /Subject: Hey[\s\S]*Look outside[\s\S]*You tried this automation at/);
  await hub.stop();
  await server.close();
});

test('an email that can’t get out is tried again, and says it’s late', async () => {
  const server = await fakeSmtp();
  const { hub, call, notes } = home({ waits: [30, 30, 30] });
  await call('mail.save', { values: custom(server), to: 'a@example.com' });
  const a = await call('automation.save', rule());
  server.mails.length = 0;
  server.busy = true;
  await call('automation.run', { id: a.id });
  await until(() => hub.data.mail.problem);
  assert.equal(hub.snapshot().mail.problem, true);
  server.busy = false;
  await until(() => server.mails.length && !hub.data.mail.problem);
  assert.match(server.mails[0].text, /This email is late/);
  server.busy = true;
  await call('automation.run', { id: a.id });
  await until(() => notes().some((n) => n.includes('couldn’t email Alex')));
  assert.equal(hub.mailer.waiting.size, 0);
  // A refused password won't get better by itself, so it isn't tried again.
  server.busy = false;
  hub.data.activity.length = 0;
  hub.data.mail.password = 'changed';
  await call('automation.run', { id: a.id });
  await until(() => notes().some((n) => n.includes('refused the sign-in')));
  assert.equal(hub.mailer.waiting.size, 0);
  await call('mail.remove');
  await call('automation.run', { id: a.id });
  await until(() => notes().some((n) => n.includes('Set up a mail server in Settings, Email')));
  await hub.stop();
  await server.close();
});

test('passwords only cross the internet safely', async () => {
  await assert.rejects(deliver({ host: '8.8.8.8', port: 25, security: 'none', user: 'a', password: 'b', from: 'a@example.com', name: 'x' }, 'b@example.com', { subject: '', text: '', html: '' }), /Without security/);
  const server = await fakeSmtp();
  await assert.rejects(deliver({ ...custom(server), security: 'starttls', name: 'x' }, 'b@example.com', { subject: '', text: '', html: '' }), (e) => e.reason === 'security', 'never falls back to an open connection');
  assert.equal(server.mails.length, 0);
  await server.close();
});

test('what happened, in words', () => {
  const data = { home: { tz: 'America/Chicago', units: 'F', clock: '12' }, devices: { t: { name: 'Fridge' } } };
  const at = new Date('2026-12-27T00:42:00Z');
  const say = (trigger, clock = '12') => happened({ ...data, home: { ...data.home, clock } }, { trigger }, at);
  assert.equal(say({ type: 'device', deviceId: 't', prop: 'temperature', op: 'above', value: 10, minutes: 5 }), 'Fridge went above 50°F and stayed that way for 5 minutes, at 6:42 PM');
  assert.equal(say({ type: 'device', deviceId: 't', prop: 'leak', op: 'is', value: true }, '24'), 'Fridge found water at 18:42');
  assert.equal(say({ type: 'sunset', offset: -15 }), 'It’s 6:42 PM, 15 minutes before sunset');
});
