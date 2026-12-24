import assert from 'node:assert/strict';
import { after, afterEach, test } from 'node:test';

const { ecobeeCloud } = await import('./fake-ecobee-cloud.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { understand } = await import('../integrations/ecobee-cloud.js');
let open = [];
const close = async () => { for (const c of open.reverse()) await c(); open = []; };
afterEach(close);
after(close);

async function until(check, what, ms = 9000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
function home(options) {
  const fake = ecobeeCloud(options);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(() => fake.close(), () => hub.stop());
  const s = fake.state;
  return { s, hub, me: { email: s.email, password: s.password }, add: (config) => hub.addConnection('ecobee-cloud', config), dev: (n) => hub.devices().find((d) => d.name === n) };
}

test('ecobee Cloud: email and password, and what the account has', async () => {
  const { s, hub, me, add, dev } = home();
  await assert.rejects(add({ email: s.email }), /email address and password/);
  await assert.rejects(add({ ...me, email: 'sam@example.com' }), /doesn’t know that email/);
  await assert.rejects(add({ ...me, password: 'nope' }), /accept that password/);
  const c = await add(me);
  const t = await until(() => dev('Upstairs thermostat')?.state.mode && dev('Upstairs thermostat').online && dev('Upstairs thermostat'), 'the thermostat');
  assert.deepEqual([t.model, t.meta.modes, t.meta.extraKeys.filter((k) => k.group === 'Comfort').map((k) => k.name)], ['ecobee3 lite', ['off', 'heat', 'cool', 'auto'], ['Home', 'Away', 'Sleep', 'Movie night']]);
  assert.deepEqual(t.state, { mode: 'auto', temperature: 21.8, humidity: 41, target: null, heatTo: 20, coolTo: 23.9, active: ['comfort:smart1', 'fan:auto'], note: '' });
  assert.deepEqual([dev('Bedroom sensor').state, dev('Attic sensor').state, dev('Upstairs movement').state], [{ motion: false, temperature: 21 }, {}, { motion: true }]);
  assert.deepEqual([dev('Cabin thermostat').online, dev('Cabin thermostat').state.mode, dev('Cabin thermostat').state.note, dev('Cabin thermostat').meta.modes], [false, 'heat', 'on vacation', ['off', 'heat']]);
  const kept = JSON.stringify(c.config);
  assert.ok(!kept.includes(s.password), 'the password is not kept');
  const shown = JSON.stringify([hub.snapshot(), hub.configuration(c.id)]);
  assert.ok(!shown.includes(s.token) && !shown.includes(`"${s.access}"`), 'tokens stay on the server');
  assert.deepEqual([...new Set(s.visits)].sort(), ['https://api.ecobee.com', 'https://auth.ecobee.com'], 'never opens the page it is sent back to');
});

test('ecobee Cloud: a code by text message or from an app, and accounts that need something else', async () => {
  for (const [step, words] of [['mfa-sms-challenge', /text message/], ['mfa-otp-challenge', /authenticator/]]) {
    const { s, me, add } = home({ step });
    assert.match((await add(me)).ask.text, words);
    assert.match((await add({ ...me, pin: '000000' })).ask.text, /wasn’t right/);
    assert.equal((await add({ ...me, pin: '246 810' })).uid, 'ecobee-cloud');
    assert.equal(s.passed, true);
    await close();
  }
  for (const [step, words] of [['mfa-push-challenge-push', /authenticator app instead/], ['custom-prompt', /browser once/], ['something-new', /may have changed/]]) {
    const { me, add } = home({ step });
    await assert.rejects(add(me), words);
    await close();
  }
});

test('ecobee Cloud: a developer key', async () => {
  const { s, add, dev } = home();
  await assert.rejects(add({ key: 'unknown' }), /doesn’t know that developer key/);
  const first = await add({ key: s.key });
  assert.deepEqual([first.ask.title, first.ask.fields], ['Your code is ABCD-EFGH', []]);
  assert.match((await add({ key: s.key })).ask.text, /hasn’t seen/);
  s.approved = true;
  const c = await add({ key: s.key });
  await until(() => dev('Upstairs thermostat')?.state.mode, 'the thermostat');
  assert.equal(c.config.token, s.token);
});

test('ecobee Cloud: temperatures, comfort settings, the fan, and what it refuses', async () => {
  const { s, hub, me, add, dev } = home();
  await add(me);
  const t = () => dev('Upstairs thermostat');
  await until(() => t()?.online && t().state.mode, 'the thermostat');
  const go = (set, name = 'Upstairs thermostat') => hub.command(dev(name).id, set);
  const hold = { holdType: 'holdHours', holdHours: 4 };
  await go({ heatTo: 21.1 });
  assert.deepEqual(s.posts.pop(), ['setHold', { ...hold, heatHoldTemp: 700, coolHoldTemp: 750 }]);
  await go({ heatTo: 22.2 });
  assert.deepEqual(s.posts.pop(), ['setHold', { ...hold, heatHoldTemp: 720, coolHoldTemp: 770 }], 'keeps 5 degrees between them');
  assert.deepEqual([t().state.heatTo, t().state.coolTo, t().state.active, t().state.note], [22.2, 25, ['fan:auto'], 'on hold']);
  await go({ key: 'comfort:smart1' });
  assert.deepEqual(s.posts.pop(), ['setHold', { ...hold, holdClimateRef: 'smart1' }]);
  await go({ key: 'fan:on' });
  assert.deepEqual([s.posts.pop(), t().state.active], [['setHold', { ...hold, fan: 'on', heatHoldTemp: 720, coolHoldTemp: 770 }], ['comfort:smart1', 'fan:on']]);
  await go({ mode: 'heat' });
  assert.deepEqual([s.posts.pop(), t().state.target, t().state.heatTo], [{ hvacMode: 'heat' }, 22.2, null]);
  await go({ target: 20 });
  assert.deepEqual([s.posts.pop()[1].heatHoldTemp, t().state.target], [680, 20]);
  await go({ target: 33 });
  assert.equal(s.posts.pop()[1].heatHoldTemp, 790, 'no hotter than allowed');
  await go({ key: 'resume' });
  assert.deepEqual(s.posts.pop(), ['resumeProgram', { resumeAll: false }]);
  await until(() => t().state.active.join() === 'comfort:smart1,fan:on' && t().state.note === '', 'what ecobee says afterwards');
  s.refuse = true;
  await assert.rejects(go({ mode: 'cool' }), /didn’t accept/);
  assert.equal(t().state.mode, 'heat');
  s.refuse = false;
  s.list[1].runtime.connected = true;
  await until(() => dev('Cabin thermostat').online, 'the cabin');
  await assert.rejects(go({ target: 18 }, 'Cabin thermostat'), /vacation is running/);
});

test('ecobee Cloud: renews its token once, keeps the new one, and says when it’s refused', async () => {
  const { s, hub, me, add, dev } = home();
  const c = await add(me);
  await until(() => dev('Upstairs thermostat')?.online, 'the thermostat');
  s.access = 'something else';
  const before = s.renewals;
  const { id } = dev('Upstairs thermostat');
  await Promise.all([hub.command(id, { key: 'fan:on' }), hub.command(id, { key: 'comfort:home' })]);
  assert.deepEqual([s.renewals, c.config.token], [before + 1, s.token]);
  await hub.reopen(c.id);
  await until(() => hub.runtime.get(c.id).status === 'ok', 'the kept token');
  Object.assign(s, { access: 'x', token: 'y' });
  await assert.rejects(hub.command(id, { key: 'fan:auto' }), /sign in again/);
  assert.equal((await add(me)).id, c.id, 'signing in again keeps the connection');
  await until(() => hub.runtime.get(c.id).status === 'ok', 'it to work again');
});

test('ecobee Cloud: thermostats that say very little', () => {
  const t = understand({ identifier: 5, name: '', runtime: {}, settings: {} });
  assert.deepEqual([t.parts[0].device.name, t.parts[0].device.meta.modes, t.parts[0].state.temperature], ['ecobee', ['off', 'heat', 'cool', 'auto'], undefined]);
});
