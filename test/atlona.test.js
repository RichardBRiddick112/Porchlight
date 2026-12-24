process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { atlona } = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { wiring } = await import('../web/src/endpoints.js');
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };
async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
async function home(options) {
  const fake = await atlona(0, options);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const api = createApi(hub, {});
  open.push(async () => { await hub.stop(); fake.close(); });
  const call = (name, args) => api.call(name, args, owner);
  const rooms = {};
  for (const name of ['Den', 'Patio']) rooms[name] = (await call('room.save', { name })).id;
  const conn = await hub.addConnection('atlona', { host, port: fake.port, inputs: 'Apple TV, Cable box' });
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'the matrix');
  const dev = (id) => hub.devices().find((d) => d.nativeId === id);
  await call('part.save', { id: conn.id, parts: [{ id: '1', name: 'Den output', roomId: rooms.Den }, { id: '5', name: 'Patio output', roomId: rooms.Patio }] });
  return { fake, hub, call, rooms, conn, dev, go: (id, set) => hub.command(dev(id).id, set) };
}

test('Atlona: outputs in rooms, each with its own input', async () => {
  const { fake, hub, call, conn, dev, go, rooms } = await home();
  const s = fake.state;
  assert.equal(hub.snapshot().connections[0].shared, true);
  assert.deepEqual((await call('part.find', { id: conn.id })).map((p) => p.id), ['1', '2', '3', '4', '5']);
  assert.deepEqual(dev('1').meta.sources.map((x) => x.name), ['Apple TV', 'Cable box', 'Input 3', 'Input 4']);
  assert.deepEqual([dev('1').state.source, dev('5').state.source, dev('5').roomId], ['1', '4', rooms.Patio]);

  await go('1', { source: '2' });
  assert.deepEqual([s.got, dev('1').state.source], [['x2AVx1'], '2']);
  s.got = [];
  await go('5', { source: '1' });
  assert.deepEqual([s.got, s.routes[4], dev('5').state.source], [['UnMirror5', 'x1AVx5'], 4, '1'], 'the copy gets a picture of its own');
  s.got = [];
  await go('5', { source: '3' });
  assert.deepEqual(s.got, ['x3AVx5']);
  await go('5', { key: 'MirrorHdmi5 Out4' });
  assert.equal(dev('5').state.source, '4');

  s.got = [];
  await go('1', { key: 'x1$ off' });
  assert.equal(dev('1').state.source, null);
  await go('1', { key: 'PWOFF' });
  s.sleepy = 1;
  await go('1', { source: '3' });
  assert.deepEqual(s.got, ['x1$ off', 'PWOFF', 'PWON', 'x1$ on', 'x3AVx1', 'x3AVx1'], 'wakes up, and tries again');
  await go('1', { key: 'VOUT1 +' });
  await go('1', { raw: 'Recall2' });
  await assert.rejects(go('1', { raw: 'Nonsense' }), /didn’t accept that command/);
});

test('Atlona: a source is wired through the output of the room', async () => {
  const { hub, dev, rooms } = await home({ login: false });
  const box = { name: 'Apple TV', out: { to: dev('1').id, source: '1' } };
  const to = (room) => wiring(hub.snapshot(), box, room)[0].out;
  assert.deepEqual([to(rooms.Den), to(rooms.Patio)], [{ to: dev('1').id, source: '1' }, { to: dev('5').id, source: '1' }]);
});

test('Atlona: a TV on RS-232 behind an output', async () => {
  const { fake, call, conn, dev, rooms, hub } = await home();
  const list = await call('part.outputs', { id: conn.id });
  assert.deepEqual(list.map((o) => [o.id, o.link]), [['1:1', 'serial'], ['1:2', 'serial'], ['1:3', 'serial'], ['1:4', 'serial']], 'not the HDMI connector');
  const { id: tv } = await call('part.save', { id: conn.id, parts: [{ name: 'Den TV', kind: 'tv', link: 'serial', output: '1:1', roomId: rooms.Den, serial: { baud: 9600, end: 'cr' } }] });
  for (const [id, code] of [['on', 'PWR ON'], ['off', 'hex 02 5B 41 03'], ['volumeUp', 'VOL+']]) await call('part.button', { id: conn.id, partId: tv, button: { id, code } });
  assert.deepEqual([dev(tv).kind, dev(tv).roomId, dev(tv).meta.assumed, dev('1').kind], ['tv', rooms.Den, true, 'receiver']);
  fake.state.got = [];
  await hub.command(dev(tv).id, { on: true });
  assert.equal(dev(tv).state.on, true);
  await hub.command(dev(tv).id, { on: false });
  assert.deepEqual(fake.state.got, ['RS232para[9600,8,0,1]', 'RS232zone1[PWR\\x20ON\\x0D]', 'RS232para[9600,8,0,1]', 'RS232zone1[\\x02\\x5BA\\x03\\x0D]']);
  assert.equal(dev('1').state.source, '1', 'the output itself is left alone');
  const box = { name: 'Apple TV', out: { to: dev('1').id, source: '1' } };
  assert.equal(wiring(hub.snapshot(), box, rooms.Den)[0].out.to, dev('1').id);
  await call('part.save', { id: conn.id, parts: [{ id: '2', name: 'Another output', roomId: null }] });
  await call('part.save', { id: conn.id, parts: [{ id: tv, name: 'Big TV', kind: 'tv', roomId: rooms.Den }] });
  assert.deepEqual([dev(tv).name, dev('2').kind], ['Big TV', 'receiver']);
});

test('Atlona: login, reconnecting, and other devices', async () => {
  const { fake, hub, conn, go } = await home();
  await assert.rejects(hub.addConnection('atlona', { host, port: fake.port, password: 'wrong' }), /didn’t accept that login/);
  await assert.rejects(hub.addConnection('atlona', { host, port: fake.port, user: 'someone' }), /didn’t accept that login/);
  fake.drop();
  await new Promise((r) => { setTimeout(r, 50); });
  await go('1', { source: '4' });
  assert.equal(hub.runtime.get(conn.id).status, 'ok');
  fake.close();
  await assert.rejects(hub.addConnection('atlona', { host, port: fake.port }), /No Atlona PRO3 matrix answered/);
});
