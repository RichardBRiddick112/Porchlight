process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { ecobee } = await import('./fake-ecobee.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { bothTo } = await import('../server/lib/ecobee.js');
const { counter, httpReader, setupCode, shortType } = await import('../server/lib/homekit.js');
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open.reverse()) await c(); });

async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
async function home(options) {
  const fake = await ecobee(options);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(() => fake.close(), () => hub.stop());
  const config = { host, findPort: fake.findPort };
  return { fake, hub, config, dev: (n) => hub.devices().find((d) => d.name === n), pair: async () => { await hub.addConnection('ecobee', config); return hub.addConnection('ecobee', { ...config, pin: '12345678' }); } };
}

test('ecobee: pairs with the code, then shows the thermostat and its sensors', async () => {
  const { fake, hub, config, dev } = await home({ chunked: true });
  const first = await hub.addConnection('ecobee', config);
  assert.match(first.ask.text, /Enable Pairing/);
  await assert.rejects(hub.addConnection('ecobee', { ...config, pin: '1234' }), /8 digits/);
  await assert.rejects(hub.addConnection('ecobee', { ...config, pin: '00000000' }), /didn’t match/);
  assert.equal(hub.data.connections.length, 0);
  await hub.addConnection('ecobee', config);
  const c = await hub.addConnection('ecobee', { ...config, pin: '123 45 678' });
  assert.equal(c.uid, 'AA:BB:CC:DD:EE:0F');
  const t = await until(() => dev('Hallway thermostat')?.state.mode && dev('Hallway thermostat'), 'the thermostat');
  assert.deepEqual([t.kind, t.model, t.caps, t.meta.modes], ['climate', 'ecobee 3', ['target', 'range', 'mode'], ['off', 'heat', 'cool', 'auto']]);
  assert.deepEqual([t.state.temperature, t.state.humidity, t.state.target, t.state.mode, t.state.active], [21.8, 34, 22.2, 'heat', ['comfort:home', 'fan:auto']]);
  assert.deepEqual([dev('Kitchen sensor').state, dev('Back door sensor').state, dev('Hallway movement').state], [{ temperature: 21.5, motion: false }, { contact: true }, { motion: false }]);
  assert.deepEqual(await drivers.ecobee.probe(config), { uid: 'AA:BB:CC:DD:EE:0F', name: 'Hallway', config: { host } });
  assert.ok(!JSON.stringify(hub.configuration(c.id)).includes(c.config.keys.secret), 'keys stay on the server');

  // What happens at the thermostat shows up by itself.
  fake.change(1, 19, 23.1);
  fake.change(2, 2060, true);
  fake.change(3, 70, 1);
  await until(() => dev('Hallway thermostat').state.temperature === 23.1 && dev('Kitchen sensor').state.motion && dev('Back door sensor').state.contact === false, 'changes');
  fake.change(2, 2066, false);
  await until(() => !dev('Kitchen sensor').online, 'a sensor that lost its connection');
});

test('ecobee: temperatures, Auto, comfort settings, fan, and what it refuses', async () => {
  const { fake, hub, pair, dev } = await home();
  await pair();
  const t = () => dev('Hallway thermostat');
  await until(() => t()?.state.mode && t().online, 'the thermostat');
  const go = (set) => hub.command(t().id, set);
  await go({ target: 21 });
  assert.deepEqual(fake.state.puts, [[20, 21]]);
  await go({ target: 33 });
  assert.equal(fake.value(1, 20), 26.1, 'no hotter than it can heat');
  await go({ mode: 'auto' });
  assert.deepEqual([t().state.target, t().state.heatTo, t().state.coolTo], [null, 20, 24.4]);
  fake.state.puts.length = 0;
  await go({ heatTo: 21 });
  assert.deepEqual(fake.state.puts, [[23, 21], [22, 24.4]]);
  await go({ heatTo: 23 });
  assert.deepEqual([t().state.heatTo, t().state.coolTo], [23, 25.8], 'cooling moves along');
  assert.deepEqual(hub.capture([t().id])[0].set, { heatTo: 23, coolTo: 25.8 });
  await go({ key: 'comfort:away' });
  await until(() => t().state.active.includes('comfort:away') && t().state.heatTo === 17.8, 'Away and its temperatures');
  await go({ key: 'fan:on' });
  await until(() => t().state.active.join() === 'fan:on', 'the fan, on hold');
  await go({ key: 'resume' });
  await until(() => t().state.active.join() === 'comfort:home,fan:on', 'the schedule');
  await go({ mode: 'off' });
  assert.deepEqual([t().state.mode, t().state.heatTo, t().state.target], ['off', null, null]);
  fake.state.refuse = 18;
  await assert.rejects(go({ mode: 'cool' }), /didn’t accept/);
  await until(() => t().state.mode === 'off', 'back to how it was');
});

test('ecobee: comes back after losing the connection, and is freed when removed', async () => {
  const { fake, hub, pair, dev, config } = await home();
  const c = await pair();
  await until(() => dev('Hallway thermostat')?.state.mode, 'the thermostat');
  fake.drop();
  fake.change(1, 19, 19.5);
  await until(() => dev('Hallway thermostat').state.temperature === 19.5, 'the new connection');
  await until(() => dev('Hallway thermostat').online, 'it to be back');
  await hub.command(dev('Hallway thermostat').id, { target: 20 });

  await assert.rejects(hub.addConnection('ecobee', config), /already paired/);
  await hub.configure(c.id, { pair: true, homeHost: (h) => h });
  assert.equal(hub.data.connections.length, 1, 'it still knows us, so no code is needed');
  await hub.removeConnection(c.id);
  await until(() => fake.state.paired === null, 'the thermostat to be free');
  assert.ok((await hub.addConnection('ecobee', config)).ask);
});

test('ecobee: uses the usual port when the thermostat doesn’t say which one', async () => {
  const fake = await ecobee({ host: '127.0.0.5', port: 1200, shy: true });
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(() => fake.close(), () => hub.stop());
  const config = { host: '127.0.0.5', findPort: fake.findPort };
  await hub.addConnection('ecobee', config);
  const c = await hub.addConnection('ecobee', { ...config, pin: '123-45-678' });
  assert.deepEqual([c.uid, c.name], ['AA:BB:CC:DD:EE:0F', 'ecobee']);
});

test('ecobee: says what is wrong', async () => {
  const { hub, config, fake } = await home({ kind: 5 });
  await assert.rejects(hub.addConnection('ecobee', config), /something else/);
  assert.equal(await drivers.ecobee.probe(config), null);
  fake.close();
  await assert.rejects(hub.addConnection('ecobee', { host: '127.0.0.8', findPort: config.findPort }), /No thermostat answered/);
});

test('ecobee: the two temperatures of Auto keep their distance', () => {
  const limits = { heat: { minValue: 7.2, maxValue: 26.1 }, cool: { minValue: 18.3, maxValue: 33.3 } };
  assert.deepEqual(bothTo({ heat: 20, cool: 25 }, { coolTo: 21 }, limits, 2.8), { heat: 18.2, cool: 21 });
  assert.deepEqual(bothTo({ heat: 20, cool: 25 }, { target: 24.5 }, limits, 2.8), { heat: 22, cool: 27 });
  assert.deepEqual(bothTo({ heat: 20, cool: 21.1 }, { heatTo: 20.5 }, limits, 1.1), { heat: 20.5, cool: 21.6 });
  assert.deepEqual(bothTo({ heat: 20, cool: 25 }, { heatTo: 21, coolTo: 26 }, limits, 2.8), { heat: 21, cool: 26 });
  assert.deepEqual([setupCode('123-45-678'), setupCode('1234'), shortType('0000004A-0000-1000-8000-0026BB765291'), shortType('4A'), shortType('a8f798E0-4A40-11E6-BDF4-0800200C9A66')], ['123-45-678', '', '4A', '4A', 'A8F798E0-4A40-11E6-BDF4-0800200C9A66']);
  assert.equal(counter(258).toString('hex'), '000000000201000000000000');
  const got = [];
  const read = httpReader((m) => got.push([m.event, m.status, m.body.toString()]));
  for (const x of 'EVENT/1.0 200 OK\r\nContent-Length: 2\r\n\r\nhiHTTP/1.1 204 No Content\r\n\r\nHTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n3\r\nabc\r\n0\r\n\r\n') read(Buffer.from(x));
  assert.deepEqual(got, [[true, 200, 'hi'], [false, 204, ''], [false, 200, 'abc']]);
});
