process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { wiring } from '../web/src/endpoints.js';
import { readdirSync } from 'node:fs';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { readIr, readSerial } = await import('../server/core/remote.js');
const { expand } = await import('../server/core/ir-codes.js');
const { libraryButtons, orderToTry } = await import('../server/core/remote.js');
const { codes } = await import('../server/ir-codes.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };
const CODE = 'sendir,1:1,1,38000,1,1,342,171,21,21,21,64,21,1500';
const pulses = '342,171,21,21,21,64,21,1500';

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
async function home() {
  const fake = await fakes.globalcache();
  const store = { data: emptyData(), save() {} };
  const hub = new Hub({ store, drivers, speed: 0.01 });
  const api = createApi(hub, { codes });
  open.push(async () => { await hub.stop(); fake.close(); });
  const call = (name, args, user = owner) => api.call(name, args, user);
  const room = await call('room.save', { name: 'Den' });
  const conn = await hub.addConnection('globalcache', { host: '127.0.0.1', port: fake.port, serialPort: fake.serialPort });
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'the adapter to connect');
  const { id } = conn;
  const add = async (part, codes = {}) => {
    const { id: partId } = await call('part.save', { id, parts: [{ kind: 'box', roomId: room.id, output: '1:2', link: 'ir', ...part }] });
    for (const [b, code] of Object.entries(codes)) await call('part.button', { id, partId, button: { id: b, code } });
    return partId;
  };
  const dev = (partId) => hub.devices().find((d) => d.nativeId === partId);
  return { fake, store, hub, call, conn, id, room, add, dev, go: (partId, set) => hub.command(dev(partId).id, set) };
}

test('infrared codes are read in both ways people find them', () => {
  assert.equal(readIr(` sendir,3:2,44,38000,1,1,342,171,21,21,\n21,64,21,1500 `), CODE);
  assert.equal(readIr('sendir,1:1,1,40000,2,1,4,5A8,9ABB'), 'sendir,1:1,1,40000,2,1,4,5A8,9ABB');
  // One pair of introduction, then two pairs that repeat.
  assert.equal(readIr('0000 006D 0001 0002 0156 00AB 0015 0015 0015 05DC'), 'sendir,1:1,1,38029,1,3,342,171,21,21,21,1500');
  assert.equal(readIr('0000 006d 0000 0001 0002 ffff'), 'sendir,1:1,1,38029,1,1,4,50000');
  for (const bad of ['', 'hello', 'sendir,1:1,1,38000,1,1,342', 'sendir,1:1,1,38000,1,2,342,171', 'sendir,1:1,1,38,1,1,342,171', '0000 006D 0002 0002 0156 00AB']) assert.throws(() => readIr(bad), /code/, bad);
  assert.deepEqual([readSerial('PWON'), readSerial('\\x02A\\r'), readSerial('hex 02 41 0D'), readSerial('hex: 0x02,0x41')], ['PWON', '\x02A\r', '\x02A\r', '\x02A']);
  for (const bad of ['', 'hex 2', 'hex zz', 'café ☕']) assert.throws(() => readSerial(bad));
});

test('a cable box: buttons decide what it can do, and channels are typed as numbers', async () => {
  const { fake, call, id, add, dev, go, room } = await home();
  assert.deepEqual((await call('part.outputs', { id })).map((o) => [o.id, o.link, o.name]), [['1:1', 'ir', 'IR output 1'], ['1:2', 'ir', 'IR output 2'], ['1:3', 'ir', 'IR output 3'], ['2:1', 'serial', 'Serial port 1'], ...[1, 2, 3].map((n) => [`3:${n}`, 'relay', `Relay ${n}`])]);
  const box = await add({ name: 'Cable box' });
  assert.deepEqual([dev(box).kind, dev(box).caps, dev(box).roomId], ['media', [], room.id]);
  for (const b of ['channelUp', 'select', 'enter', ...Array.from({ length: 10 }, (_, n) => `digit${n}`)]) await call('part.button', { id, partId: box, button: { id: b, code: CODE.replace('342', b === 'digit5' ? '555' : '342') } });
  assert.deepEqual([dev(box).caps, dev(box).meta.keys], [['keys', 'raw'], ['select', 'channelUp']], 'no power button, so activities leave it on');
  await go(box, { key: 'channelUp' });
  await go(box, { raw: '502' });
  assert.deepEqual(fake.state.got.map(([o, c]) => [o, c.split(',')[3]]), [['1:2', '342'], ['1:2', '555'], ['1:2', '342'], ['1:2', '342'], ['1:2', '342']]);
  assert.equal(fake.state.got[0][1], `38000,1,1,${pulses}`);
  await assert.rejects(go(box, { key: 'up' }), /no code for “Up”/);
  await assert.rejects(go(box, { raw: 'HBO' }), /channel number/);

  const guide = (await call('part.button', { id, partId: box, button: { own: 'extra', name: 'Guide', code: CODE } })).buttons.at(-1);
  assert.match(guide.id, /^extra-/);
  assert.equal(dev(box).meta.extraKeys.at(-1).name, 'Guide');
  await go(box, { key: guide.id });
  await call('part.button', { id, partId: box, remove: guide.id });
  assert.ok(!dev(box).meta.extraKeys.some((k) => k.name === 'Guide'));
  await assert.rejects(call('part.button', { id, partId: box, button: { own: 'extra', name: '', code: CODE } }), /name/);
  await assert.rejects(call('part.button', { id, partId: box, button: { id: 'up', code: 'nonsense' } }), /code/);
  await assert.rejects(call('part.get', { id, partId: box }, { name: 'Sam', role: 'member' }), /Only the owner/);
});

test('a TV with one power button, inputs, and repeated presses', async () => {
  const { fake, store, hub, call, id, add, dev, go } = await home();
  const tv = await add({ name: 'Old TV', kind: 'tv', repeat: 3 }, { power: CODE, volumeUp: CODE });
  const hdmi = (await call('part.button', { id, partId: tv, button: { own: 'input', name: 'HDMI 1', code: CODE } })).buttons.at(-1).id;
  assert.deepEqual([dev(tv).caps, dev(tv).meta.sources], [['on', 'keys', 'source'], [{ id: hdmi, name: 'HDMI 1' }]]);
  fake.state.busy = 2;
  await go(tv, { on: true });
  assert.deepEqual(fake.state.got, [['1:2', `38000,3,1,${pulses}`]], 'tried again while busy');
  await go(tv, { on: true });
  assert.equal(fake.state.got.length, 1, 'it is already on, and the button would switch it off');
  await go(tv, { source: hdmi });
  await go(tv, { key: 'power' });
  assert.deepEqual([fake.state.got.length, dev(tv).state.on, dev(tv).state.source], [3, true, hdmi], 'the button on its own puts things right');

  for (const b of ['play', 'pause']) await call('part.button', { id, partId: tv, button: { id: b, code: CODE } });
  await go(tv, { playback: 'play' });
  assert.deepEqual([dev(tv).state.playback, dev(tv).caps.includes('playback')], ['playing', true]);
  for (const b of ['play', 'pause']) await call('part.button', { id, partId: tv, remove: b });
  const lone = await add({ name: 'Projector', kind: 'tv' }, { on: CODE, next: CODE });
  assert.deepEqual([dev(lone).caps, dev(lone).meta.extraKeys.map((k) => k.name)], [[], ['On', 'Next']], 'buttons without a place of their own are still offered');
  await go(lone, { key: 'on' });
  await call('part.remove', { id, partId: lone });

  // What was sent last is still known after a restart.
  const again = new Hub({ store: { data: structuredClone(store.data), save() {} }, drivers });
  again.start();
  open.push(() => again.stop());
  await until(() => again.devices()[0]?.online, 'the restarted app');
  assert.deepEqual([again.devices()[0].state.on, again.devices()[0].state.source], [true, hdmi]);

  await call('part.save', { id, parts: [{ id: tv, name: 'Den TV', kind: 'tv', output: '1:3' }] });
  await go(tv, { key: 'volumeUp' });
  assert.deepEqual([dev(tv).name, fake.state.got.at(-1)[0], (await call('part.get', { id, partId: tv })).buttons.length], ['Den TV', '1:3', 3]);
  await assert.rejects(call('part.save', { id, parts: [{ id: tv, name: 'Den TV', kind: 'tv', output: '2:1', link: 'serial' }] }), /new device/);
  fake.drop();
  await until(() => !dev(tv).online || hub.runtime.get(id).status === 'ok', 'the drop');
  await go(tv, { key: 'volumeUp' });
  await call('part.remove', { id, partId: tv });
  assert.equal(hub.devices().length, 0);
});

test('activities send On even if the app thinks it is on', async () => {
  const { fake, hub, call, id, room, add, dev } = await home();
  const avr = await add({ name: 'Old receiver', kind: 'receiver' }, { on: CODE, off: CODE.replace('342', '999') });
  await hub.command(dev(avr).id, { on: true });
  const a = await call('activity.save', { name: 'Radio', roomId: room.id, deviceIds: [dev(avr).id], steps: [{ type: 'device', deviceId: dev(avr).id, set: { on: true } }] });
  await call('activity.start', { id: a.id });
  await until(() => fake.state.got.length === 2, 'the second On');
  assert.ok(id);
});

test('learning from a remote', async () => {
  const { fake, call, id, add } = await home();
  const tv = await add({ name: 'TV', kind: 'tv' });
  const learning = call('part.learn', { id });
  await until(() => fake.press('sendir,1:1,1,38000,1,1,9,9'), 'the sensor');
  await new Promise((r) => { setTimeout(r, 40); }); // that was only a flicker, so it keeps listening
  const long = CODE.replace('21,1500', '21,64,21,64,21,1500');
  assert.equal(fake.press(long), 1);
  assert.equal((await learning).code, long);
  await call('part.try', { id, partId: tv, code: CODE });
  assert.equal(fake.state.got.length, 1);
  const third = assert.rejects(call('part.learn', { id }), /stopped/);
  await new Promise((r) => { setTimeout(r, 200); });
  await call('part.learn', { id, stop: true });
  await third;
  fake.state.canLearn = false;
  await assert.rejects(call('part.learn', { id }), /can’t learn/);
});

test('RS-232: settings, bytes, and a power state that is real', async () => {
  const { fake, call, id, add, dev, go } = await home();
  const serial = { baud: 9600, parity: 'EVEN', end: 'cr', query: 'PW?', whenOn: 'PWON', whenOff: 'PWOFF' };
  const avr = await add({ name: 'Receiver', kind: 'receiver', output: '2:1', link: 'serial', serial }, { on: 'PWON', off: 'PWOFF', mute: 'hex 02 41' });
  assert.deepEqual([dev(avr).caps, dev(avr).meta.assumed], [['on', 'keys', 'raw'], undefined]);
  await go(avr, { on: true });
  assert.equal(fake.state.serial, '9600,FLOW_NONE,PARITY_EVEN');
  await go(avr, { key: 'mute' });
  await go(avr, { raw: 'MV50' });
  await until(() => fake.state.bytes.includes('MV50\r'), 'the bytes');
  assert.ok(fake.state.bytes.replaceAll('PW?\r', '').startsWith('PWON\r\x02A\rMV50\r'));
  fake.state.power = 'OFF'; // switched off with its own button
  await until(() => dev(avr).state.on === false, 'the real state', 8000);
  await assert.rejects(call('part.save', { id, parts: [{ name: 'Another', kind: 'tv', output: '2:1', link: 'serial' }] }), /already uses/);
});

test('contact closure: a screen, a garage door and an on/off relay', async () => {
  const { fake, call, id, add, dev, go } = await home();
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const { relays } = fake.state;
  await assert.rejects(add({ name: 'Screen', kind: 'cover', output: '3:1' }), /closes it/);
  await assert.rejects(add({ name: 'Screen', kind: 'cover', output: '3:1', relay: { close: '3:1' } }), /One button/);
  const screen = await add({ name: 'Screen', kind: 'cover', output: '3:1', relay: { close: '3:2', seconds: 0.2 } });
  assert.deepEqual([dev(screen).kind, dev(screen).caps], ['cover', ['coverMove']]);
  await go(screen, { move: 'open' });
  await until(() => relays.length === 2, 'the contact to open again');
  assert.deepEqual(relays.splice(0), ['3:1,1', '3:1,0']);
  await assert.rejects(go(screen, { move: 'stop' }), /no relay for Stop/);

  // Held for longer: the other direction lets go first, and Stop is letting go.
  await call('part.save', { id, parts: [{ id: screen, name: 'Screen', kind: 'cover', relay: { seconds: 60 } }] });
  await go(screen, { move: 'open' });
  await go(screen, { move: 'close' });
  await go(screen, { move: 'stop' });
  assert.deepEqual(relays.splice(0), ['3:1,1', '3:1,0', '3:2,1', '3:2,0']);

  await assert.rejects(add({ name: 'Gate', kind: 'press', output: '3:2' }), /Screen already uses/);
  await assert.rejects(call('part.save', { id, parts: [{ id: screen, name: 'Screen', kind: 'tv' }] }), /new device/);
  await assert.rejects(call('part.button', { id, partId: screen, button: { id: 'on', code: CODE } }), /no buttons/);

  // A press that's cut off by a lost connection ends when it's back.
  await go(screen, { move: 'open' });
  fake.drop();
  await pause(300);
  await go(screen, { move: 'stop' }).catch(() => {});
  await until(() => fake.state.relay['3:1'] === '0', 'the contact to open');

  await call('part.remove', { id, partId: screen });
  relays.length = 0;
  const gate = await add({ name: 'Garage door', kind: 'press', output: '3:1', relay: { seconds: 0.2 } });
  assert.deepEqual([dev(gate).kind, dev(gate).caps, dev(gate).meta.extraKeys], ['switch', [], [{ id: 'press', name: 'Press' }]], 'never part of "close all shades"');
  await go(gate, { key: 'press' });
  await until(() => relays.length === 2, 'the press to end');
  assert.deepEqual(relays.splice(0), ['3:1,1', '3:1,0']);

  const fire = await add({ name: 'Fireplace', kind: 'switch', output: '3:3' });
  await go(fire, { on: true });
  await pause(300);
  assert.deepEqual([relays.splice(0), dev(fire).state.on], [['3:3,1'], true], 'stays closed');
  fake.state.relay['3:3'] = '0'; // as after a power cut
  fake.drop();
  await until(() => dev(fire).state.on === false, 'the real state', 8000);
});

test('short codes become what the remote really sends', () => {
  const wave = (text, n = 0) => { const [, , , freq, , , ...c] = expand(text)[n].split(','); return c.map((v) => Math.round(v * 1e6 / freq)); };
  const near = (text, recorded, n) => { const got = wave(text, n); recorded.forEach((v, i) => assert.ok(Math.abs(v - got[i]) < 100 + v * 0.15, `${text} at ${i}: ${got[i]}, not ${v}`)); };
  // The usual hexadecimal notation of these remotes is the bits in the order they're sent: LG's power is 20DF10EF, Samsung's E0E040BF.
  const hex = (text) => { const pairs = wave(text).slice(2, 66).filter((_, i) => i % 2); return BigInt(`0b${pairs.map((p) => (p > 1000 ? 1 : 0)).join('')}`).toString(16).toUpperCase(); };
  assert.deepEqual([hex('NEC 04 08'), hex('Samsung32 07 02'), hex('Samsung32 07 99'), hex('NEC 04 C5')], ['20DF10EF', 'E0E040BF', 'E0E09966', '20DFA35C']);
  // Sony's power is A90: 0x15 and device 1, lowest bit first.
  near('SIRC 01 15', [2400, 600, 1200, 600, 600, 600, 1200, 600, 600, 600, 1200, 600, 600, 600, 600, 600, 1200, 600, 600]);
  near('RC5 00 0C', [889, 889, 1778, ...Array(14).fill(889), 1778, 889, 889, 1778, 889, 889]);
  assert.equal(expand('RC5 00 0C').length, 2);
  assert.notEqual(...expand('RC6 00 0C'));
  assert.equal(readIr('nec 04 08'), expand('NEC 04 08')[0]);
  assert.throws(() => readIr('NEC 04'), /code/);
});

test('every file of the code library can be used', async () => {
  let n = 0;
  for (const folder of ['tv', 'projector', 'receiver', 'box', 'player', 'hdmi']) for (const f of readdirSync(new URL(`../ir-codes/${folder}`, import.meta.url))) assert.match(f, /^[^-]+-.+\.json$/, `${folder}/${f} is named Manufacturer-Model.json`);
  for (const kind of ['tv', 'receiver', 'box', 'player', 'hdmi']) {
    for (const brand of await codes.brands(kind)) {
      const sets = await codes.sets(kind, brand);
      assert.ok(sets.length, brand);
      assert.deepEqual(sets.broken, []);
      for (const set of sets) {
        const buttons = libraryButtons(set, [], () => String(n++));
        assert.equal(buttons.length, Object.keys(set.buttons).length, `${set.file}: every button has a name the app knows`);
        assert.ok(buttons.some((b) => ['power', 'on', 'volumeUp'].includes(b.id) || (kind === 'hdmi' && b.id.startsWith('input-'))), `${set.file} has something to test`);
        assert.match(set.version, /^\d+\.\d+\.\d+$/, set.file);
        assert.ok(set.source && set.manufacturer.replaceAll('-', ' ').toLowerCase() === brand.toLowerCase(), set.file);
        // The name of the file says what's in it.
        if (set.model) assert.equal(set.file.slice(set.file.indexOf('-') + 1), set.model.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/, ''), set.file); else assert.match(set.file, /-Unknown \d\d$/);
      }
    }
  }
  assert.ok((await codes.brands('tv')).includes('Epson'), 'projectors are with the TVs');
  assert.equal((await codes.sets('tv', '../../package')).length, 0);
  const samsung = await codes.sets('tv', 'Samsung');
  const order = orderToTry(samsung);
  assert.ok(order.length < samsung.length / 2 && order[0].buttons.volumeUp === 'Samsung32 07 07', 'the usual codes first, and nothing twice');
});

test('an HDMI switch: only inputs, and things are plugged into it', async () => {
  const { fake, hub, call, id, room, dev, go } = await home();
  const pick = { kind: 'hdmi', brand: 'Binary', file: 'hdmi/Binary-B-260-SWTCH-4x1' };
  const { models } = await call('codes.sets', pick);
  assert.deepEqual([models[0].model, models[0].has, models[0].inputs], ['B-260-SWTCH-4x1', [], ['Input 1', 'Input 2', 'Input 3', 'Input 4']]);
  await call('codes.try', { id, output: '1:3', ...pick, button: 'input:Input 4' });
  assert.deepEqual(fake.state.got.splice(0), [['1:3', expand('NEC 02 0C')[0].slice(13)]]);
  const save = (part) => call('part.save', { id, parts: [{ roomId: room.id, link: 'ir', ...part }] });
  const sw = (await save({ kind: 'hdmi', name: 'Rack switch', output: '1:3', codes: pick })).id;
  const tv = (await save({ kind: 'tv', name: 'Den TV', output: '1:1', codes: { kind: 'tv', brand: 'LG', file: 'tv/LG-AKB76040302' } })).id;
  const avr = (await save({ kind: 'receiver', name: 'Amp', output: '1:2', codes: { kind: 'receiver', brand: 'Denon', file: 'receiver/Denon-AVR-X2200W' } })).id;
  assert.deepEqual([dev(sw).kind, dev(sw).meta.hdmi, dev(sw).caps, dev(sw).meta.extraKeys.map((k) => k.name)], ['receiver', true, ['source'], ['Next input', 'Previous input']]);
  const [one] = dev(sw).meta.sources;
  await go(sw, { source: one.id });
  assert.deepEqual([fake.state.got[0], dev(sw).state.source], [['1:3', expand('NEC 02 04')[0].slice(13)], one.id]);

  const box = { name: 'Cable box', out: { to: dev(sw).id, source: one.id } };
  const stops = (e) => wiring(hub.snapshot(), e, room.id).map((s) => s.device?.name ?? s.name);
  assert.deepEqual(stops(box), ['Cable box', 'Rack switch', 'Amp', 'Den TV']);
  assert.deepEqual(stops({ name: 'Console' }), ['Console', 'Amp', 'Den TV'], 'nobody said the console is on the switch');
  assert.ok(!wiring(hub.snapshot(), { deviceId: dev(tv).id }, room.id)[0].options.some((d) => d.nativeId === sw), 'a TV never sends its sound to a switch');
  assert.ok(dev(avr));
});

test('adding a TV with codes from the library', async () => {
  const { fake, call, id, room, dev, go } = await home();
  const pick = { kind: 'tv', brand: 'LG', file: 'tv/LG-AKB76040302' };
  const { models, order } = await call('codes.sets', pick);
  assert.ok(models.find((m) => m.model === 'AKB76040302').count > 20 && models.some((m) => m.model === '43UM7510PSB'));
  assert.ok(order[0].has.includes('power'));
  await call('codes.try', { id, output: '1:3', ...pick, button: 'off' });
  assert.deepEqual(fake.state.got, [['1:3', expand('NEC 04 C5')[0].slice(13)]]);
  await assert.rejects(call('codes.try', { id, output: '1:3', ...pick, file: 'tv/../../package', button: 'off' }), /any more/);
  await assert.rejects(call('codes.brands', { kind: '../tv' }), /no codes/);

  const save = (part) => call('part.save', { id, parts: [{ kind: 'tv', roomId: room.id, output: '1:3', link: 'ir', ...part }] });
  const tv = (await save({ name: 'Den TV', codes: pick })).id;
  assert.ok(['on', 'keys', 'source'].every((c) => dev(tv).caps.includes(c)));
  const hdmi2 = dev(tv).meta.sources.find((s) => s.name === 'HDMI 2');
  await go(tv, { on: true });
  await go(tv, { source: hdmi2.id });
  assert.deepEqual(fake.state.got.slice(1).map(([, c]) => c), ['NEC 04 C4', 'NEC 04 CC'].map((c) => expand(c)[0].slice(13)));

  // Another set later: what people taught themselves stays, and so does an input that's used in an activity.
  await call('part.button', { id, partId: tv, button: { own: 'extra', name: 'Fireplace mode', code: CODE } });
  await save({ id: tv, name: 'Den TV', codes: pick });
  assert.ok(dev(tv).meta.extraKeys.some((k) => k.name === 'Fireplace mode'));
  assert.equal(dev(tv).meta.sources.find((s) => s.name === 'HDMI 2').id, hdmi2.id);

  // Codes that flip with every press.
  const philips = await add2(call, id, 'RC5 00 10');
  fake.state.got.length = 0;
  for (let n = 0; n < 3; n++) await go(philips, { key: 'volumeUp' });
  const [a, b, c] = fake.state.got.map((x) => x[1]);
  assert.ok(a !== b && a === c);
});
async function add2(call, id, code) {
  const { id: partId } = await call('part.save', { id, parts: [{ name: 'Philips', kind: 'tv', output: '1:1', link: 'ir' }] });
  await call('part.button', { id, partId, button: { id: 'volumeUp', code } });
  return partId;
}
