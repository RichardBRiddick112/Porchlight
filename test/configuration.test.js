process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { homeHost } = await import('../server/lib/net.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
async function home(type, fake, extra = {}) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const api = createApi(hub, { homeHost });
  open.push(async () => { await hub.stop(); fake.close(); });
  const call = (name, args, user = owner) => api.call(name, args, user);
  const conn = await hub.addConnection(type, { host: '127.0.0.1', port: fake.port, infoPort: fake.infoPort, findPort: fake.findPort, ...extra });
  const working = () => until(() => hub.runtime.get(conn.id)?.status === 'ok' && hub.devices().length, `${type} to work`);
  await working();
  const configure = (args) => call('connection.configure', { id: conn.id, ...args });
  return { hub, conn, call, configure, working, about: () => call('connection.config', { id: conn.id }) };
}
const field = (about, key) => about.fields.find((f) => f.key === key);

test('a paired device keeps its key, room and name at a new address', async () => {
  const fake = await fakes.hue();
  fake.state.pressed = true;
  const { hub, conn, call, configure, working, about } = await home('hue', fake);
  fake.state.pressed = false; // pairing again would fail now
  const room = await call('room.save', { name: 'Den' });
  const { id } = hub.devices().find((d) => d.name === 'Hue bulb');
  await call('device.update', { id, roomId: room.id, name: 'Reading lamp' });
  const key = conn.config.username;
  await configure({ name: 'Upstairs bridge', values: { host: ' localhost ' } });
  await working();
  assert.deepEqual([conn.config.host, conn.config.username, conn.name], ['localhost', key, 'Upstairs bridge']);
  assert.deepEqual([hub.device(id).name, hub.device(id).roomId], ['Reading lamp', room.id]);
  assert.equal(JSON.stringify(await about()).includes(key), false, 'the key stays on the server');

  await assert.rejects(configure({ values: { host: '8.8.8.8' } }), /not on your home network/);
  await assert.rejects(configure({ values: { host: '' } }), /fill in/);
  conn.uid = 'another-bridge';
  await assert.rejects(configure({ values: { host: '127.0.0.1' } }), (e) => e.code === 'different');
  assert.equal(conn.config.host, 'localhost');
  await assert.rejects(configure({ pair: true }), /round button/);
  await working();
  fake.state.pressed = true;
  await configure({ pair: true });
  await working();
  assert.notEqual(conn.uid, 'another-bridge');
  assert.equal(hub.device(id).name, 'Reading lamp');
});

test('an address where nothing answers is only used when told to', async () => {
  const fake = await fakes.lg();
  const { conn, configure } = await home('lg', fake);
  assert.equal(conn.uid, 'LG-UUID');
  fake.close();
  await assert.rejects(configure({ values: { host: 'localhost' } }), (e) => e.code === 'anyway' && /didn't answer/.test(e.message));
  assert.equal(conn.config.host, '127.0.0.1');
  await configure({ values: { host: '127.0.0.9' }, anyway: true });
  assert.deepEqual([conn.config.host, conn.config.key], ['127.0.0.9', 'lg-key']);
});

test('a new password is checked, and a wrong one changes nothing', async () => {
  const fake = await fakes.shelly2(0, { password: 'secret' });
  const { hub, conn, configure, working, about } = await home('shelly', fake, { password: 'secret' });
  const a = await about();
  assert.deepEqual([field(a, 'host').value, field(a, 'password').value, field(a, 'password').saved], ['127.0.0.1', undefined, true]);
  await assert.rejects(configure({ values: { password: 'wrong' } }), /password/i);
  assert.equal(conn.config.password, 'secret');
  await working();
  await configure({ values: { password: '' }, name: 'Boiler' });
  assert.deepEqual([conn.config.password, conn.name, (await about()).name], ['secret', 'Boiler', 'Boiler']);
  if (hub.devices().length === 1) assert.equal(hub.devices()[0].name, 'Boiler');
  await assert.rejects(createApi(hub, {}).call('connection.config', { id: conn.id }, { name: 'Sam', role: 'member' }), /Only the owner/);
});

test('RadioRA 3 moves without the pairing files', async () => {
  const fake = await fakes.lutronRa3(0, {});
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(async () => { await hub.stop(); fake.close(); });
  const conn = await hub.addConnection('lutron-ra3', { host: '127.0.0.1', port: fake.port, files: fake.keys.files });
  const { key } = conn.config;
  await createApi(hub, { homeHost }).call('connection.configure', { id: conn.id, values: { host: 'localhost' } }, owner);
  await until(() => hub.runtime.get(conn.id)?.status === 'ok', 'the processor to work');
  fake.close();
  await assert.rejects(createApi(hub, { homeHost }).call('connection.configure', { id: conn.id, values: { host: '127.0.0.1' } }, owner), (e) => e.code === 'anyway');
  assert.deepEqual([conn.config.host, conn.config.key], ['localhost', key]);
});

test('Apple TV: pairing again asks for the number', async () => {
  const fake = await fakes.appletv();
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(async () => { await hub.stop(); fake.close(); });
  const input = { host: '127.0.0.1', findPort: fake.findPort };
  await hub.addConnection('appletv', input);
  const conn = await hub.addConnection('appletv', { ...input, pin: '4821' });
  const configure = (args) => createApi(hub, { homeHost }).call('connection.configure', { id: conn.id, pair: true, ...args }, owner);
  const before = conn.config.keys;
  const { ask } = await configure({});
  assert.equal(ask.fields[0].key, 'pin');
  assert.equal(conn.config.keys, before);
  await configure({ values: { pin: '4821' } });
  assert.notDeepEqual(conn.config.keys, before);
  assert.equal(conn.config.pin, undefined);
  await until(() => hub.runtime.get(conn.id)?.status === 'ok', 'the Apple TV to work');
});
