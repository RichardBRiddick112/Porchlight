import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { emptyData, Hub } from '../server/core/hub.js';
import { FOLDER, Integrations } from '../server/integrations.js';

const file = (type, name, extra = '') => `export default { type: '${type}', name: '${name}', ${extra} async setup() { return { uid: 'x', name: '${name}', config: {} }; }, connect(ctx) { ctx.setDevices([{ nativeId: 'main', name: '${name}', kind: 'switch', caps: ['on'] }]); ctx.ok(); return { command() {}, close() { globalThis.closed = '${name}'; } }; } };`;

test('files that are added, broken, fixed and removed while running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'integrations-'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  const put = (name, text) => writeFileSync(join(dir, name), text);
  put('_helper.js', 'nonsense(');
  put('one.js', file('one', 'First'));
  const all = await Integrations.open(dir);
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: all.drivers });
  const refresh = async () => { const changed = await all.scan(); if (changed) await hub.setDrivers(all.drivers); return changed; };
  assert.deepEqual(Object.keys(all.drivers), ['one']);
  assert.equal(await refresh(), false);

  put('two.js', file('two', 'Second'));
  assert.equal(await refresh(), true);
  await hub.addConnection('two', {});
  const [device] = hub.devices();
  assert.equal(device.online, true);

  put('two.js', file('two', 'Second, better'));
  await refresh();
  assert.equal(globalThis.closed, 'Second', 'the old version was closed');
  assert.equal(hub.device(device.id).name, 'Second, better');

  put('two.js', `${file('two', 'Oops')}\nconst = 1;`);
  await refresh();
  let two = all.list(hub.data.connections).find((f) => f.file === 'two.js');
  assert.match(two.problem, /^Line 2: /);
  assert.equal(two.stillWorking, true);
  assert.equal(hub.device(device.id).online, true);

  put('three.js', file('two', 'Copy'));
  await refresh();
  assert.match(all.list().find((f) => f.name === 'Copy').problem || all.list().find((f) => f.file === 'two.js').problem, /same “type”|Line 2/);

  rmSync(join(dir, 'three.js'));
  rmSync(join(dir, 'two.js'));
  await refresh();
  assert.equal(hub.device(device.id).online, false, 'kept, but not working');
  assert.match(hub.snapshot().connections[0].message, /isn’t loaded/);
  put('two.js', file('two', 'Second'));
  await refresh();
  assert.equal(hub.device(device.id).online, true);
  two = all.list(hub.data.connections).find((f) => f.file === 'two.js');
  assert.deepEqual([two.problem, two.inUse], ['', 1]);

  for (const [text, message] of [['export const a = 1;', /export default/], ["export default { type: 'x', name: 'X' };", /“setup” function/], [file('b!', 'B'), /letters, numbers/], [file('p', 'P', 'ports: [80],'), /“probe”/], ["import './nope.js';", /nope\.js/], ["throw new Error('Boom');", /Line 1: Boom/]]) {
    put('bad.js', text);
    await all.scan();
    assert.match(all.list().find((f) => f.file === 'bad.js').problem, message);
  }
  await hub.stop();
  rmSync(dir, { recursive: true });
});

test('every file that comes with the app loads, and so does a copy of the starter', async () => {
  const root = mkdtempSync(join(dirname(FOLDER), '.test-'));
  try {
    cpSync(FOLDER, root, { recursive: true });
    cpSync(join(FOLDER, '_starter.js'), join(root, 'mine.js'));
    const all = await Integrations.open(root);
    assert.deepEqual(all.list().filter((f) => f.problem), []);
    assert.ok(all.drivers['my-device']);
    assert.equal(all.files.size, 19);
  } finally { rmSync(root, { recursive: true }); }
});

test('Wake-on-LAN: checks the address, wakes, and is left alone when an activity ends', async () => {
  const { drivers } = await Integrations.open();
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('wake-on-lan', { name: 'PC', mac: '12:34' }), /12 letters and numbers/);
  const conn = await hub.addConnection('wake-on-lan', { name: 'PC', mac: '1a-2b-3c-4d-5e-6f', host: '127.0.0.1' }).catch((e) => e);
  const pc = conn instanceof Error ? await hub.addConnection('wake-on-lan', { name: 'PC', mac: '1a-2b-3c-4d-5e-6f' }) : conn;
  assert.equal(pc.config.mac, '1A:2B:3C:4D:5E:6F');
  const id = hub.devices()[0].id;
  await hub.act({ type: 'device', deviceId: id, set: { on: true } }, '');
  await assert.rejects(hub.command(id, { on: false }, {}), /can’t switch PC off/);
  assert.deepEqual(hub.activities.offSteps({ roomId: 'r', deviceIds: [id] }, null), []);
  await hub.stop();
});
