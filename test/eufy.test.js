// Eufy doorbells: the script that starts the add-on, signing in through it, and what comes out.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import { openEufy, piecesOf } from '../server/lib/eufy.js';

const STARTER = readFileSync(new URL('../server/lib/eufy-starter.mjs', import.meta.url), 'utf8');
async function addon() {
  const folder = mkdtempSync(join(tmpdir(), 'eufy-'));
  const port = 20_000 + Math.floor(Math.random() * 20_000);
  const it = spawn(process.execPath, ['--input-type=module', '--eval', STARTER], { stdio: 'inherit', env: { ...process.env, NODE_TEST_CONTEXT: '', FOLDER: folder, PORT: String(port), PROGRAM: fileURLToPath(new URL('fake-eufy.js', import.meta.url)) } });
  const over = new Promise((r) => { it.on('close', r); });
  open.push(async () => { it.kill(); await over; rmSync(folder, { recursive: true, force: true }); });
  process.env.EUFY_ADDON_URL = `http://127.0.0.1:${port}`;
  await until(() => fetch(process.env.EUFY_ADDON_URL).then((r) => r.ok, () => false), 'the add-on');
  return { folder };
}

test('Eufy signs in through the add-on, tells who rings, and wakes the doorbell only for whoever looks', async () => {
  const a = await app();
  const add = (more) => a.call('connection.add', { type: 'eufy', config: { email: 'Me@example.com', password: 'secret1', country: 'us', ...more } });
  await assert.rejects(add(), /Install it under Settings, Add-ons/);
  const { folder } = await addon();
  await assert.rejects(add({ country: 'United States' }), /two letters/);
  await assert.rejects(add({ password: 'wrong' }), /refused the email address or password/);
  const first = await add();
  assert.deepEqual([first.ask.fields[0].key, first.ask.picture], ['letters', 'data:image/png;base64,AAAA']);
  assert.match((await add({ letters: 'nope' })).ask.text, /here’s a new one/);
  assert.equal((await add({ letters: 'abcd' })).ask.fields[0].key, 'code');
  assert.match((await add({ letters: 'abcd', code: '000000' })).ask.text, /wasn’t right/);
  await add({ letters: 'abcd', code: '123 456' });
  const list = await until(() => a.hub.devices().length === 2 && a.hub.devices(), 'the cameras');
  const [door, garden] = ['Front door', 'Garden'].map((n) => list.find((d) => d.name === n));
  assert.deepEqual([door.meta, garden.meta.doorbell, door.state], [{ video: true, sharp: false, wakes: true, talk: false, doorbell: true }, undefined, { visitor: false, motion: false, person: false }]);
  const [conn] = a.hub.data.connections;
  assert.deepEqual(conn.config, { email: 'Me@example.com', country: 'US', photos: [] });
  assert.equal(statSync(join(folder, 'account.json')).mode & 0o777, 0o600);

  const line = await openEufy(() => {});
  open.push(() => line.close());
  assert.equal((await line.ask('test.about')).account.trustedDeviceName, 'Porchlight');
  await assert.rejects(line.ask('test.nothing'), (e) => e.reason === 'unknown_command');
  const now = () => a.hub.device(door.id).state;
  const happens = (event, more) => line.ask('test.event', { event: { source: 'device', event, serialNumber: 'T8210', ...more } });
  await happens('rings', { state: true });
  await until(() => now().visitor, 'the bell');
  await happens('rings', { state: false });
  await until(() => !now().visitor, 'the end of it');

  const photo = a.look({ id: door.id, stills: '1' });
  await until(() => photo.bytes.length, 'the last photo');
  assert.equal(photo.bytes[0].toString(), 'the first photo');
  await happens('property changed', { name: 'picture', value: { data: Buffer.from('a new photo'), type: {} } });
  await until(() => photo.bytes.some((b) => b.toString() === 'a new photo'), 'the new photo');
  photo.ws.close();
  assert.equal((await line.ask('test.about')).starts, 0, 'photos don’t wake it');
  const none = a.look({ id: garden.id, stills: '1' });
  await until(() => none.said.some((x) => /No photo yet/.test(x.message ?? '')), 'no photo');

  const video = a.look({ id: door.id });
  await until(() => video.bytes.length > 20, 'the video');
  assert.match(video.said[0].codec, /^avc1\./);
  assert.equal(video.bytes[0].subarray(4, 8).toString(), 'ftyp');
  const { starts } = await line.ask('test.about');
  await new Promise((r) => { setTimeout(r, 5100); });
  await line.ask('test.halt'); // which it does by itself every half a minute
  const had = video.bytes.length;
  await until(async () => (await line.ask('test.about')).starts > starts && video.bytes.length > had + 10, 'the video to go on');
  assert.equal(video.closed, false);
  a.hub.close(conn.id);
  await until(async () => !(await line.ask('test.about')).streaming, 'the doorbell to sleep again');
  await a.hub.reopen(conn.id);
  await until(() => a.hub.device(door.id).online, 'it to come back');

  await line.ask('test.codec', { codec: 'H265' });
  const modern = a.look({ id: door.id });
  await until(() => modern.bytes.length && modern.said.some((x) => x.type === 'stills'), 'photos instead');
  assert.equal(a.hub.device(door.id).meta.video, false);

  await a.call('connection.remove', { id: conn.id });
  await until(async () => !(await (await fetch(process.env.EUFY_ADDON_URL)).json()).account, 'the account to be forgotten');
});

test('video is split into its pieces', () => {
  const [a, b, c] = [[0x67, 1, 0, 2], [0x68, 9], [0x65, 0, 0, 3, 1]].map((x) => Buffer.from(x));
  assert.deepEqual(piecesOf(Buffer.concat([Buffer.from([0, 0, 0, 1]), a, Buffer.from([0, 0, 1]), b, Buffer.from([0, 0, 0, 1]), c])), [a, b, c]);
  assert.deepEqual(piecesOf(Buffer.from([1, 2, 3])), []);
});
