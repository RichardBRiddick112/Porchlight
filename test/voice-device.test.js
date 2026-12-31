// Talking through a device with a microphone, such as Home Assistant Voice, in a whole home: from the wake word to the answer it plays.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fakeAi } from './fake-ai.js';

const cloud = await fakeAi('openai');
process.env.PORCHLIGHT_OPENAI_URL = cloud.url;
const fakes = await import('./fakes.js');
const { createServer } = await import('../server/index.js');
const { Integrations } = await import('../server/integrations.js');
const { until } = await import('./helpers.js');
const { wasRead } = await import('../server/lib/voice-ai.js');
const { readWav, resample, writeFlac, writeWav } = await import('../server/lib/sound.js');
const { Spoken } = await import('../server/spoken.js');
const { Ear } = await import('../server/core/ear.js');
const open = [() => cloud.close()];
after(async () => { for (const c of open) await c(); });

const host = '127.0.0.1';
const KEY = 'd+NdHqGoM4p1K1FLCZL40RBaGvQHXpjXNUwl6+Hi7FU=';
const ALL = 1 | 4 | 16 | 32; // a microphone, sound over the same line, and announcements
const PLAYER = ['media_player', { name: 'Media Player', formats: [{ format: 'flac', rate: 48_000, channels: 2, purpose: 0 }, { format: 'flac', rate: 48_000, channels: 1, purpose: 1 }] }, { state: 1, volume: 0.5 }];
const VOICE_PE = { voice: ALL, name: 'home-assistant-voice-0a1b2c', friendlyName: 'Home Assistant Voice 0a1b2c', project: 'Nabu Casa.Home Assistant Voice PE', has: [PLAYER, ['switch', { name: 'Mute', category: 1 }, { state: false }], ['switch', { name: 'Timer ringing' }, { state: false }]] };
const ONLINE = { ai: 'openai', key: 'sk-good', model: 'gpt-6-luna' };
const NAMES = ['error', 'start', 'end', 'hearing', '', 'thinking', 'thought', 'speaking', 'spoken', '', '', 'talking', 'heard'];
NAMES[98] = 'soundStart'; NAMES[99] = 'soundEnd';

async function home(options = {}, { ai = ONLINE } = {}) {
  const fake = await fakes.esphome(0, { ...VOICE_PE, ...options });
  const app = createServer({ dataDir: mkdtempSync(join(tmpdir(), 'porchlight-')), integrations: await Integrations.open(), checkEvery: 60_000 });
  open.push(async () => { await app.close(); fake.close(); });
  await new Promise((r) => { app.server.listen(0, r); });
  const { hub } = app;
  hub.data.rooms.push({ id: 'k', name: 'Kitchen', icon: 'pot' });
  if (ai) hub.data.voice = { ...ai, key: ai.key };
  const conn = await hub.addConnection('esphome', { host, port: fake.port, key: options.key });
  const dev = () => hub.devices().find((d) => d.connId === conn.id && d.meta.voice);
  await until(() => dev() && fake.state.listener, 'it to listen');
  hub.data.devices[dev().id].roomId = 'k';
  const about = () => hub.runtime.get(conn.id).api.voice(dev().nativeId);
  const events = () => fake.state.voice.filter((m) => m.message === 'voice:event').map((m) => NAMES[m.event]);
  const told = (name) => Object.fromEntries(fake.state.voice.filter((m) => m.message === 'voice:event' && NAMES[m.event] === name).at(-1)?.about.map((a) => [a.name, a.value]) ?? []);
  return { fake, app, hub, conn, dev, about, events, told };
}
const does = (...rounds) => { cloud.restart(); Object.assign(cloud.script, { does: rounds, heard: 'Lights on' }); delete cloud.script.reads; cloud.asked.length = 0; };

test('a new Home Assistant Voice gets a key, hears a request, does it, and fetches the answer', async () => {
  const { fake, hub, conn, dev, about, events, told } = await home({ fresh: true });
  assert.match(fake.state.key, /^[\w+/]{43}=$/);
  assert.equal(hub.data.connections.find((c) => c.id === conn.id).config.key, fake.state.key);
  assert.equal(JSON.stringify(hub.snapshot()).includes(fake.state.key), false, 'the key stays on the server');
  assert.deepEqual([hub.devices().length, dev().name, dev().kind, dev().model], [1, 'Home Assistant Voice 0a1b2c', 'media', 'Home Assistant Voice PE']);
  await until(() => about().words.length, 'its wake words');
  assert.deepEqual(about(), { on: true, words: [{ id: 'okay_nabu', name: 'okay nabu' }, { id: 'hey_jarvis', name: 'hey jarvis' }], word: 'okay_nabu', problem: '' });

  does([['change_devices', { changes: [{ device: dev().id, set: { volume: 30 } }] }]], 'The volume is lower now. Is that better?');
  fake.talk();
  const url = await until(() => told('spoken').url, 'the answer');
  assert.deepEqual(events(), ['start', 'hearing', 'talking', 'heard', 'thinking', 'thought', 'speaking', 'spoken', 'end']);
  assert.equal(told('thought').continue_conversation, '1', 'it listens again after a question');
  assert.equal(told('speaking').text, '…', 'nobody can read along on a device with a screen');
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/spoken\/[\w-]{24}\.flac$/);
  const file = await fetch(url);
  const bytes = Buffer.from(await file.arrayBuffer());
  assert.deepEqual([file.headers.get('content-type'), bytes.toString('latin1', 0, 4), bytes.readUIntBE(18, 3) >> 4], ['audio/flac', 'fLaC', 48_000]);
  assert.equal((await fetch(url.replace(/.{5}\.flac$/, 'wrong.flac'))).status, 404);
  assert.equal((await fetch(url, { headers: { 'x-forwarded-for': '8.8.8.8' } })).status, 404, 'only at home');
  assert.equal(fake.state.got.at(-1).message, 'media_player:set');
  const [hear, first] = cloud.asked;
  const { rate, samples } = readWav(hear.sound);
  assert.ok(rate === 16_000 && samples.length > 16_000 && samples.length < 48_000, 'it stopped listening when they were done');
  assert.match(JSON.stringify(first.body.input), /They are in: Kitchen/);
  const read = cloud.asked.find((a) => a.body?.type === 'response.create').body.response;
  assert.equal(read.conversation, 'none');
  assert.match(read.input[0].content[0].text, /<read>The volume is lower now\. Is that better\?<\/read>/);

  await hub.removeConnection(conn.id);
  await until(() => fake.state.key === '', 'it to forget the key, so another home can use it');
});

test('silence, a pressed button and an answer that never comes', async () => {
  const { fake, events, told, about } = await home();
  does('Hello.');
  fake.talk({ seconds: 0, quiet: 7 });
  await until(() => events().includes('end'), 'it to give up');
  assert.deepEqual([events(), told('error').code, cloud.asked.length], [['start', 'hearing', 'error', 'end'], 'stt-no-text-recognized', 0], 'nothing leaves the home when nobody spoke');
  fake.state.voice.length = 0;
  fake.talk({ seconds: 1, quiet: 0 });
  await until(() => events().includes('talking'), 'it to hear someone');
  fake.stopTalking();
  await until(() => events().includes('end'), 'it to stop');
  assert.equal(cloud.asked.length, 0);

  cloud.script.reads = 'I can help you with many other things around your lovely house today';
  fake.state.voice.length = 0;
  fake.talk();
  await until(() => events().includes('end'), 'the end');
  assert.equal(told('error').code, 'failed');
  assert.match(about().problem, /something else than the answer/);
});

test('the owner chooses the wake word, and whether it listens', async () => {
  const { fake, hub, dev, about, conn } = await home({ key: KEY });
  assert.equal(fake.state.key, KEY, 'a key it already has stays');
  await until(() => about().words.length, 'its wake words');
  const api = hub.runtime.get(conn.id).api;
  await assert.rejects(api.setVoice(dev().nativeId, { word: 'hey_you' }), /wake words in the list/);
  await api.setVoice(dev().nativeId, { word: 'hey_jarvis' });
  await until(() => fake.state.word === 'hey_jarvis', 'the wake word');
  await api.setVoice(dev().nativeId, { on: false });
  await until(() => !fake.state.listener, 'it to stop listening');
  fake.drop();
  await until(() => hub.runtime.get(conn.id).status === 'ok' && fake.state.hellos.length > 2, 'it to connect again');
  assert.deepEqual([about().on, fake.state.listener], [false, null]);
  // One that was connected before Porchlight could listen isn't taken away from another system.
  delete conn.config.talk;
  await hub.reopen(conn.id);
  await until(() => hub.runtime.get(conn.id).status === 'ok', 'it to be back');
  assert.deepEqual([about().on, fake.state.listener], [false, null]);
});

test('without an AI, and when it wants us to listen for the wake word, the owner reads why', async () => {
  const { fake, about, events } = await home({}, { ai: null });
  cloud.asked.length = 0;
  fake.talk();
  await until(() => events().includes('end'), 'the end');
  assert.match(about().problem, /Settings, Voice/);
  fake.state.voice.length = 0;
  fake.talk({ flags: 2 });
  await until(() => /wake word/.test(about().problem), 'the reason');
  assert.equal(cloud.asked.length, 0);
});

test('AI at home speaks too, also to a device that takes the sound over its own line', async () => {
  const ai = await fakeAi('other', { heard: 'hi', does: ['Hello there.'] });
  open.push(() => ai.close());
  const { fake, app, events, dev, about } = await home({ voice: 1 | 2 | 4, has: [] }, { ai: null });
  assert.deepEqual([dev().kind, dev().name, dev().caps], ['sensor', 'Home Assistant Voice 0a1b2c', []]);
  const base = `http://${host}:${app.server.address().port}`;
  const post = (cookie) => async (name, args = {}) => { const r = await fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) }); return { body: await r.json(), cookie: r.headers.get('set-cookie')?.split(';')[0] }; };
  const { cookie } = await post('')('claim', { name: 'Alex', password: 'long password' });
  const owner = post(cookie);
  const values = { ai: 'home', url: ai.url, model: 'qwen3', earsModel: 'gemma4:e2b', mouthUrl: ai.url, mouthModel: 'kokoro', mouthVoice: 'nobody' };
  assert.match((await owner('voice.save', { values })).body.error, /answered with an error/);
  assert.equal((await owner('voice.save', { values: { ...values, mouthVoice: 'af_heart' } })).body, null);
  ai.restart();
  fake.talk();
  await until(() => events().includes('soundEnd'), 'the whole answer');
  assert.deepEqual(events().slice(-5), ['speaking', 'spoken', 'end', 'soundStart', 'soundEnd']);
  assert.equal(fake.state.voice.filter((m) => m.message === 'voice:sound').reduce((n, m) => n + m.sound.length, 0), 16_000, 'half a second');
  assert.equal((await owner('voice.device', { id: dev().id })).body.problem, '');
  await owner('user.add', { name: 'Sam', password: 'another password', role: 'member' });
  const { cookie: sam } = await post('')('sign-in', { name: 'Sam', password: 'another password' });
  assert.match((await post(sam)('voice.device', { id: dev().id })).body.error, /owner/);
  await owner('voice.save', { values: { ...values, mouthUrl: '' } });
  ai.restart();
  fake.talk();
  await until(() => /nothing to speak with/.test(about().problem), 'what is missing');
});

test('a device finds this home at the right address', () => {
  delete process.env.PORCHLIGHT_ALLOW_LOOPBACK;
  const at = (addresses, address) => new Spoken({ store: { data: { addresses, home: { address } } }, port: () => 8300 });
  const docker = { host: '192.168.1.40', local: '::ffff:172.18.0.2' };
  assert.equal(at([]).base({ host: '192.168.1.40', local: '192.168.1.5' }), 'http://192.168.1.5:8300');
  assert.equal(at(['http://porchlight.local:8300', 'http://10.0.0.5:8300', 'http://192.168.1.5:9000']).base(docker), 'http://192.168.1.5:9000');
  assert.equal(at(['https://192.168.1.5:8343', 'http://home.example.com'], 'http://192.168.1.6:8300/').base(docker), 'http://192.168.1.6:8300');
  assert.throws(() => at(['http://localhost:8300', 'http://home.example.com']).base(docker), /doesn’t know its own address/);
  process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
});

test('sound keeps its length and its shape', () => {
  const tone = { rate: 24_000, samples: Int16Array.from({ length: 24_000 }, (_, i) => Math.round(8000 * Math.sin(i / 9))) };
  const twice = resample(tone, 48_000);
  assert.equal(twice.samples.length, 48_000);
  for (let i = 100; i < 23_900; i += 97) assert.ok(Math.abs(twice.samples[i * 2] - tone.samples[i]) < 30, `sample ${i}`);
  assert.deepEqual(readWav(writeWav(tone)), tone);
  const endless = writeWav(tone);
  endless.writeUInt32LE(0xffffffff, 40);
  assert.equal(readWav(endless).samples.length, 24_000, 'the size isn’t known while it’s being made');
  assert.throws(() => readWav(Buffer.from('ID3 not a wav file, but long enough to look at it')), /WAV/);
  assert.ok(writeFlac(twice).length < 48_000 * 2 * 0.8);
});

test('reading is told apart from answering', () => {
  assert.ok(wasRead('The kitchen lights are off.', 'The kitchen lights are off.'));
  assert.ok(wasRead('It is 72 degrees inside.', 'It is seventy-two degrees inside.'));
  assert.ok(wasRead('OK.', 'Okay.'));
  assert.equal(wasRead('Which lamp do you mean?', 'I mean the big lamp next to your couch, please switch that one.'), false);
});

test('a microphone that makes a quiet room loud still hears the end', () => {
  const ear = new Ear({ boosted: true });
  let said = '';
  for (let t = 0; t < 12 && !said; t += 0.04) said = ear.hear(t < 2 ? 0.5 : 0.085, 0.04);
  assert.deepEqual([said, ear.time < 4], ['done', true]);
});
