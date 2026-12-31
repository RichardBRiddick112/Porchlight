process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { fakeAi } from './fake-ai.js';

const cloud = await fakeAi('openai');
process.env.PORCHLIGHT_OPENAI_URL = cloud.url;
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { voiceAi } = await import('../server/lib/voice-ai.js');
const { default: demo } = await import('../integrations/demo.js');
const { Ear, wav } = await import('../server/core/ear.js');
const open = [() => cloud.close()];
after(async () => { for (const c of open) await c(); });
const [owner, member] = [{ id: 'o', name: 'Alex', role: 'owner' }, { id: 'm', name: 'Sam', role: 'member' }];
const ONLINE = { ai: 'openai', key: ' sk-good ', model: 'gpt-6-luna' };
const sound = voiceAi.quiet();

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { demo } });
  const api = createApi(hub, { voice: voiceAi });
  open.push(() => hub.stop());
  const call = (name, args, user = owner) => api.call(name, args, user);
  await call('room.save', { name: 'Kitchen' });
  await hub.addConnection('demo', {});
  return { hub, call, dev: (n) => hub.devices().find((d) => d.nativeId === n) };
}
async function atHome(kind, script) { const ai = await fakeAi(kind, script); open.push(() => ai.close()); return ai; }
const does = (...rounds) => Object.assign(cloud.script, { does: rounds, heard: 'Counter on' });

test('OpenAI hears, does it and answers, and never keeps it', async () => {
  const { hub, call, dev } = await makeHome();
  await hub.command(dev('counter').id, { on: false });
  await call('voice.save', { values: ONLINE });
  assert.deepEqual(hub.snapshot().voice, { ai: 'openai', problem: false, keep: false });
  assert.deepEqual(await call('voice.get'), { ai: 'openai', model: 'gpt-6-luna', voice: 'marin', problem: '' }, 'the key stays on the server');
  does([['change_devices', { changes: [{ device: dev('counter').id, set: { on: true } }] }]], 'The counter is on. Anything else?');
  cloud.asked.length = 0;
  const said = await call('voice.say', { sound, talk: 'phone' }, member);
  assert.deepEqual(said, { say: 'The counter is on. Anything else?', question: true });
  assert.equal(dev('counter').state.on, true);
  const [hear, first, second] = cloud.asked;
  assert.equal(hear.form.get('model'), 'gpt-transcribe');
  assert.ok(hear.form.getAll('keywords[]').includes('Kitchen'));
  assert.equal(hear.sound.toString('base64'), sound);
  for (const { body } of [first, second]) assert.equal(body.store, false);
  assert.deepEqual(second.body.input.map((i) => i.type ?? i.role), ['user', 'reasoning', 'function_call', 'function_call_output']);
  assert.equal(second.body.input[3].call_id, second.body.input[2].call_id);
});

test('each screen has its own conversation', async () => {
  const { call } = await makeHome();
  await call('voice.save', { values: ONLINE });
  const turns = async (talk, user) => { Object.assign(cloud.script, { heard: 'hi' }); cloud.script.does.push('Hello.'); cloud.asked.length = 0; await call('voice.say', { sound, talk }, user); return cloud.asked[1].body.input.filter((i) => i.role === 'user').length; };
  assert.equal(await turns('phone', member), 1);
  assert.equal(await turns('phone', member), 2);
  assert.equal(await turns('tablet', member), 1);
  assert.equal(await turns('phone', owner), 1);
});

test('says what the owner has to do when OpenAI refuses, without showing the key', async () => {
  const { hub, call } = await makeHome();
  await assert.rejects(call('voice.say', { sound }, member), /Settings, Voice/);
  await assert.rejects(call('voice.save', { values: ONLINE }, member), /Only the owner/);
  await assert.rejects(call('voice.save', { values: { ...ONLINE, key: 'sk-bad' } }), /doesn’t accept the key/);
  assert.equal(hub.data.voice, null);
  await call('voice.save', { values: ONLINE });
  await call('voice.save', { values: { ...ONLINE, key: '', model: 'gpt-6.1-terra' } });
  assert.equal(hub.data.voice.key, 'sk-good', 'an empty key keeps the saved one');
  cloud.script.fails = { status: 429, body: { error: { code: 'credit_balance_exhausted' } } };
  await assert.rejects(call('voice.say', { sound }, member), /no credit/);
  assert.match((await call('voice.get')).problem, /no credit/);
  cloud.script.fails = { status: 429, body: { error: { code: 'rate_limit_exceeded' } } };
  await assert.rejects(call('voice.say', { sound }, member), /too busy/);
  delete cloud.script.fails;
  Object.assign(cloud.script, { heard: '' });
  await assert.rejects(call('voice.say', { sound }, member), /didn’t hear/);
  await assert.rejects(call('voice.say', { sound: 'bm90IGEgc291bmQ=' }, member), /recording/);
  cloud.script.heard = 'hi';
  cloud.script.does.push('Hello.');
  await call('voice.say', { sound }, member);
  assert.equal((await call('voice.get')).problem, '', 'it goes away when it works again');
  await call('voice.remove');
  assert.equal(hub.snapshot().voice, null);
});

for (const kind of ['ollama', 'other']) {
  test(`AI at home does the same (${kind})`, async () => {
    const { call, dev } = await makeHome();
    const ai = await atHome(kind, { heard: ' Counter on ' });
    const address = ai.url.replace('http://', '');
    assert.deepEqual(await call('voice.models', { url: address }), ['gemma4:e2b', 'qwen3']);
    await call('voice.save', { values: { ai: 'home', url: address, model: 'qwen3', earsModel: 'gemma4:e2b' } });
    ai.script.does = [[['change_devices', { changes: [{ device: dev('counter').id, set: { brightness: 20 } }] }]], 'Done.'];
    ai.asked.length = 0;
    assert.deepEqual(await call('voice.say', { sound }, member), { say: 'Done.', question: false });
    assert.equal(dev('counter').state.brightness, 20);
    const { messages, options } = ai.asked.at(-1).body;
    assert.deepEqual(messages.map((m) => m.role), ['system', 'user', 'assistant', 'tool']);
    assert.equal(messages[1].content, 'Counter on');
    if (kind === 'ollama') { assert.ok(options.num_ctx >= 16_000); assert.equal(messages[3].tool_name, 'change_devices'); } else assert.equal(messages[3].tool_call_id, messages[2].tool_calls[0].id);
  });
}

test('AI at home has to be at home, and able to use tools', async () => {
  const { hub, call } = await makeHome();
  const values = { ai: 'home', url: 'https://8.8.8.8', model: 'x', earsModel: 'y' };
  await assert.rejects(call('voice.save', { values }), /not on your home network/);
  await assert.rejects(call('voice.models', { url: 'http://8.8.8.8' }), /not on your home network/);
  const ai = await atHome('ollama', { ready: 'I am ready!' });
  await assert.rejects(call('voice.save', { values: { ...values, url: ai.url } }), /didn't use the tool/);
  ai.script.fails = { status: 400, body: { error: 'registry.ollama.ai/library/x does not support tools' } };
  await assert.rejects(call('voice.save', { values: { ...values, url: ai.url } }), /can’t use tools/);
  await ai.close();
  await assert.rejects(call('voice.save', { values: { ...values, url: ai.url } }), /didn’t answer/);
  assert.equal(hub.data.voice, null);
});

test('keeps what didn’t work, but only when the owner wants that', async () => {
  const { hub, call } = await makeHome();
  await call('voice.save', { values: ONLINE });
  const note = [['note_problem', { why: 'No alarm here.' }]];
  const say = async (...rounds) => { does(...rounds); cloud.script.heard = 'Is the alarm on?'; cloud.asked.length = 0; cloud.restart(); return call('voice.say', { sound }, member); };
  await say([['run_scene', { scene: 's9' }]], 'I can’t find it.');
  assert.deepEqual((await call('voice.guide')).missed, []);
  assert.ok(!cloud.asked[1].body.tools.some((t) => t.name === 'note_problem'));
  await assert.rejects(call('voice.keep', { on: true }, member), /Only the owner/);
  await assert.rejects(call('voice.guide', {}, member), /Only the owner/);
  await call('voice.keep', { on: true });
  await call('voice.notes', { notes: ' The big light is the counter. ' });
  assert.equal(hub.snapshot().voice.keep, true, 'everyone who talks is told');
  await say('It’s off.');
  assert.match(cloud.asked[1].body.instructions, /^# You are the voice of a home[\s\S]*The big light is the counter\.\n\n# Right now/);
  assert.doesNotMatch(cloud.asked[1].body.instructions, /<!--/);
  assert.equal((await call('voice.guide')).missed.length, 0, 'what worked is never kept');
  await say(note, 'I can’t see an alarm.');
  await say([['run_scene', { scene: 's9' }]], 'I can’t find it.');
  const { missed, text } = await call('voice.guide');
  assert.match(text, /# The home/);
  assert.deepEqual(missed.map((m) => [m.said, m.why, m.reply]), [['Is the alarm on?', ['That scene was deleted.'], 'I can’t find it.'], ['Is the alarm on?', ['No alarm here.'], 'I can’t see an alarm.']]);
  assert.ok(!JSON.stringify(missed).includes('Sam'));
  assert.ok(!JSON.stringify(hub.snapshot()).includes('alarm on?'), 'only the owner’s settings show it');
  cloud.script.fails = { status: 500, body: {} };
  await assert.rejects(call('voice.say', { sound }, member), /too busy/);
  delete cloud.script.fails;
  hub.data.voiceGuide.missed[1].at = Date.now() - 31 * 86_400_000;
  assert.equal((await call('voice.guide')).missed.length, 1);
  await call('voice.keep', { on: false });
  assert.deepEqual((await call('voice.guide')).missed, []);
  await assert.rejects(call('voice.notes', { notes: 'x'.repeat(1501) }), /under 1500/);
});

// ---- knowing when someone is done talking ---------------------------------

const pieces = (ear, loudness, seconds) => { let last = ''; for (let i = 0; i < seconds * 25; i += 1) { last = ear.hear(loudness, 0.04); if (last) return last; } return last; };

test('stops listening shortly after someone stops talking', () => {
  const ear = new Ear();
  assert.equal(pieces(ear, 0.003, 1), '');
  assert.equal(pieces(ear, 0.1, 1.5), '');
  assert.equal(pieces(ear, 0.003, 0.6), '', 'a breath is not the end');
  assert.equal(pieces(ear, 0.1, 1), '');
  assert.equal(pieces(ear, 0.003, 2), 'done');
});

test('works when someone talks right away, in a noisy room, or not at all', () => {
  const quick = new Ear();
  assert.equal(pieces(quick, 0.1, 1), '');
  assert.equal(pieces(quick, 0.003, 2), 'done');
  const noisy = new Ear();
  assert.equal(pieces(noisy, 0.02, 1), '');
  assert.equal(pieces(noisy, 0.2, 1), '');
  assert.equal(pieces(noisy, 0.02, 2), 'done');
  assert.equal(pieces(new Ear(), 0.003, 10), 'nothing');
  assert.equal(pieces(new Ear(), 0.2, 30), 'done', 'it never listens forever');
});

test('the recording is a WAV file the server accepts', () => {
  const made = Buffer.from(wav([Int16Array.of(1, -2), Int16Array.of(3)]), 'base64');
  assert.equal(made.length, 50);
  assert.equal(made.subarray(0, 44).toString('hex').slice(0, 8), Buffer.from('RIFF').toString('hex'));
  assert.deepEqual([22, 34].map((at) => made.readUInt16LE(at)), [1, 16]);
  assert.deepEqual([24, 40].map((at) => made.readUInt32LE(at)), [16_000, 6]);
  assert.equal(made.readInt16LE(46), -2);
});
