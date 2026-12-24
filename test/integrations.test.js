process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import test from 'node:test';
import http from 'node:http';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const { emptyData, Hub } = await import('../server/core/hub.js');
const { parseNotes, readNotes } = await import('../server/core/notes.js');
const { FOLDER, Integrations } = await import('../server/integrations.js');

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

test('every file that comes with the app loads', async () => {
  const all = await Integrations.open();
  assert.deepEqual(all.list().filter((f) => f.problem), []);
  assert.ok(all.files.size >= 18);
  // Everything someone needs to connect it is in the notes, and the newest line of the history is the version it has.
  for (const d of Object.values(all.drivers)) {
    const sections = parseNotes(d.notes);
    const find = (title) => sections.find((s) => s.title === title)?.blocks ?? [];
    assert.match(d.version, /^\d+\.\d+\.\d+$/, d.type);
    assert.ok(find('How to connect').some((b) => b.steps && b.items.length), `${d.type} has steps`);
    assert.ok(find('Version history')[0]?.items[0].text.startsWith(`${d.version} (`), `${d.type} says what changed in ${d.version}`);
  }
});

test('notes are read from the comment at the top of a file', () => {
  assert.deepEqual(readNotes('// @ts-check\r\n/*\r\n * Thing\r\n * Version 2.1.0\r\n *\r\n * For things.\r\n */\r\nimport x;'), { version: '2.1.0', notes: 'For things.' });
  assert.deepEqual(readNotes("import a from 'b';\n/* Version 9 */"), { version: '', notes: '' });
  assert.deepEqual(readNotes('/* Only a remark */'), { version: '', notes: 'Only a remark' });
  assert.deepEqual(parseNotes('Hello\nthere.\n\n## Steps\n1. One\n    run this\n2. Two\nmore\n\n- Dot'), [
    { title: '', blocks: [{ text: 'Hello there.', ended: true }] },
    { title: 'Steps', blocks: [{ steps: true, ended: true, items: [{ text: 'One', code: ['run this'] }, { text: 'Two more', code: [] }] }, { steps: false, ended: false, items: [{ text: 'Dot', code: [] }] }] }]);
});

test('a copy of the template works as it is', async () => {
  const light = { serial: 'A1', on: false, level: 0 };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/set') { light.on = url.searchParams.get('on') === '1'; if (url.searchParams.has('level')) light.level = Number(url.searchParams.get('level')); }
    res.end(JSON.stringify(light));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  const { port } = server.address();
  const root = mkdtempSync(join(dirname(FOLDER), '.test-'));
  try {
    cpSync(join(FOLDER, '_template.js'), join(root, 'mine.js'));
    const all = await Integrations.open(root);
    assert.deepEqual(all.list().map((f) => f.problem), ['']);
    const mine = all.drivers['my-device'];
    assert.equal(mine.version, '1.0.0');
    assert.match(mine.notes, /How to connect/);
    assert.equal((await mine.probe({ host: '127.0.0.1', port })).uid, 'A1');
    const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: all.drivers });
    await hub.addConnection('my-device', { host: '127.0.0.1', port });
    for (let i = 0; i < 100 && !hub.devices()[0]?.online; i++) await new Promise((r) => { setTimeout(r, 20); });
    await hub.command(hub.devices()[0].id, { brightness: 40 });
    assert.deepEqual(light, { serial: 'A1', on: true, level: 40 });
    await hub.command(hub.devices()[0].id, { on: false });
    assert.equal(light.on, false);
    await hub.stop();
  } finally { rmSync(root, { recursive: true }); server.close(); }
});

test('Wake-on-LAN: checks the address, wakes, and is left alone when an activity ends', async () => {
  const { drivers } = await Integrations.open();
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('wake-on-lan', { name: 'PC', mac: '12:34' }), /12 letters and numbers/);
  const pc = await hub.addConnection('wake-on-lan', { name: 'PC', mac: '1a-2b-3c-4d-5e-6f' });
  assert.equal(pc.config.mac, '1A:2B:3C:4D:5E:6F');
  const id = hub.devices()[0].id;
  await hub.act({ type: 'device', deviceId: id, set: { on: true } }, '');
  await assert.rejects(hub.command(id, { on: false }, {}), /can’t switch PC off/);
  assert.deepEqual(hub.activities.offSteps({ roomId: 'r', deviceIds: [id] }, null), []);
  await hub.stop();
});
