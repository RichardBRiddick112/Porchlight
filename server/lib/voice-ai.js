// Reaches the AI behind the voice: OpenAI, or software someone runs at home. What it's for is in core/voice.js and core/assistant.js.
//
// OpenAI: gpt-transcribe hears, and the Responses API understands. `store: false` asks OpenAI not to keep the conversation,
// so its own thoughts have to come along (`include`) and go back with the next question.
// At home: anything with OpenAI's own way of asking (/v1/audio/transcriptions and /v1/chat/completions), such as LM Studio, llama.cpp
// or a Whisper server. Ollama is asked in its own way, because otherwise it forgets all but 4096 tokens, and a home is longer than that.
import { readFileSync } from 'node:fs';
import { UserError } from '../core/errors.js';
import { homeHost, request } from './net.js';

const OPENAI = process.env.PORCHLIGHT_OPENAI_URL ?? 'https://api.openai.com';
const SLOWEST_ONLINE = 30_000;
const SLOWEST_AT_HOME = 120_000; // the first question also has to load the model
const ROOM_TO_THINK = 16_384;

/** The page every AI reads first, without the comment for whoever changes it. */
const GUIDE = readFileSync(new URL('../voice-guide.md', import.meta.url), 'utf8').replace(/<!--[\s\S]*?-->\s*/, '').trim();

const lasting = (message) => Object.assign(new UserError(message, 'offline'), { lasting: true });
const parsed = (text) => { try { return JSON.parse(text); } catch { return {}; } };
const args = (v) => (typeof v === 'string' ? parsed(v || '{}') : v ?? {});

/** One second of near silence, as a WAV file. */
function quiet() {
  const samples = 16_000;
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(36 + samples * 2, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(16_000, 24); wav.writeUInt32LE(32_000, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) wav.writeInt16LE(Math.round(60 * Math.sin(i / 12)), 44 + i * 2);
  return wav.toString('base64');
}

async function recording(sound, fields) {
  const bytes = Buffer.from(sound, 'base64');
  if (bytes.length < 100 || bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE') throw new UserError('I couldn’t use that recording. Please try again.');
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'said.wav');
  for (const [k, v] of fields) form.append(k, v);
  const packed = new Response(form);
  return { body: Buffer.from(await packed.arrayBuffer()), headers: { 'Content-Type': packed.headers.get('content-type') } };
}

// ---- OpenAI ---------------------------------------------------------------

const SPENT = ['credit_balance_exhausted', 'insufficient_quota', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'api_key_spend_limit_exceeded', 'organization_usage_limit_exceeded'];

async function openai(key, path, { body, headers }) {
  let res;
  let text;
  try {
    res = await fetch(`${OPENAI}${path}`, { method: 'POST', headers: { ...headers, Authorization: `Bearer ${key}` }, body, signal: AbortSignal.timeout(SLOWEST_ONLINE) });
    text = await res.text();
  } catch { throw new UserError('I can’t reach OpenAI. Check your internet connection, then try again.', 'offline'); }
  if (res.ok) return parsed(text);
  const { code, message } = parsed(text).error ?? {};
  if (res.status === 401) throw lasting('OpenAI doesn’t accept the key. The owner of this home can put in a new one in Settings, Voice.');
  if (res.status === 403) throw lasting('OpenAI refused this key. It may not be allowed to do this, or OpenAI may not work in your country.');
  if (SPENT.includes(code)) throw lasting('The OpenAI account has no credit left, or reached its limit. The owner of this home can add credit on OpenAI’s billing page.');
  if (code === 'model_not_found') throw lasting('OpenAI doesn’t offer this model to your account. The owner of this home can choose the other one in Settings, Voice.');
  if (res.status === 429 || res.status >= 500) throw new UserError('OpenAI is too busy right now. Please try again in a moment.', 'offline');
  throw Object.assign(new Error(`OpenAI ${res.status}: ${code ?? ''} ${message ?? ''}`), { status: res.status });
}

const online = {
  async hear({ key }, sound, names) {
    const { text } = await openai(key, '/v1/audio/transcriptions', await recording(sound, [['model', 'gpt-transcribe'], ...names.map((n) => ['keywords[]', n])]));
    return text ?? '';
  },
  async think({ key, model }, { about, talk, tools }) {
    const input = talk.flatMap((t) => {
      if (t.from === 'person') return [{ role: 'user', content: t.text }];
      if (t.from === 'home') return t.results.map((r) => ({ type: 'function_call_output', call_id: r.id, output: r.failed ? `Failed: ${r.text}` : r.text }));
      return t.own;
    });
    const answer = await openai(key, '/v1/responses', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, store: false, include: ['reasoning.encrypted_content'], reasoning: { effort: 'low' }, instructions: about, input, tools: tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.input, strict: false })) }),
    });
    if (answer.status && answer.status !== 'completed') throw new UserError('OpenAI didn’t finish its answer. Please try again.', 'offline');
    const own = answer.output ?? [];
    return {
      own,
      text: own.filter((o) => o.type === 'message').flatMap((o) => o.content ?? []).map((c) => c.text ?? c.refusal ?? '').join(' '),
      calls: own.filter((o) => o.type === 'function_call').map((o) => ({ id: o.call_id, name: o.name, args: args(o.arguments) })),
    };
  },
};

// ---- at home --------------------------------------------------------------

async function atHome(url, path, options, what = 'The AI in your home') {
  await homeHost(new URL(url).hostname);
  try { return parsed(await request(`${url}${path}`, { timeout: SLOWEST_AT_HOME, ...options })); } catch (e) {
    if (!e.status) throw new UserError(`${what} didn’t answer. Check that its computer is on, and that the software is running.`, 'offline');
    const said = parsed(e.body).error;
    const why = String(said?.message ?? said ?? '').slice(0, 200);
    if (/support.*tool|tool.*support/i.test(why)) throw lasting('This model can’t use tools, so it couldn’t control your home. The owner of this home can choose another one in Settings, Voice.');
    if (e.status === 404) throw lasting(`${what} doesn’t have that model, or can’t do this. The owner of this home can choose another one in Settings, Voice.`);
    throw new UserError(`${what} answered with an error${why ? `: ${why}` : '. Please try again.'}`, 'offline');
  }
}

const isOllama = async (url) => Boolean(parsed(await request(`${url}/api/version`, { timeout: 3000 }).catch(() => '')).version);
const functions = (tools) => tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input } }));
/** Some models think out loud in their answer. Nobody wants to hear that. */
const spoken = (text) => String(text ?? '').replace(/<think>[\s\S]*?<\/think>/g, '');

const home = {
  async hear({ earsUrl, earsModel }, sound, names) {
    const { text } = await atHome(earsUrl, '/v1/audio/transcriptions', { method: 'POST', ...(await recording(sound, [['model', earsModel], ['response_format', 'json'], ...(names.length ? [['prompt', names.join(', ')]] : [])])) }, 'The software that listens');
    return String(text ?? '').trim();
  },
  async think({ url, model }, { about, talk, tools }) {
    await homeHost(new URL(url).hostname);
    const ollama = await isOllama(url);
    const messages = [{ role: 'system', content: about }, ...talk.flatMap((t) => {
      if (t.from === 'person') return [{ role: 'user', content: t.text }];
      if (t.from === 'home') return t.results.map((r) => ({ role: 'tool', tool_call_id: r.id, ...(ollama && { tool_name: r.name }), content: r.failed ? `Failed: ${r.text}` : r.text }));
      return [t.own];
    })];
    const answer = await atHome(url, ollama ? '/api/chat' : '/v1/chat/completions', { method: 'POST', body: { model, messages, tools: functions(tools), stream: false, ...(ollama && { think: false, keep_alive: '1h', options: { num_ctx: ROOM_TO_THINK } }) } });
    const own = (ollama ? answer.message : answer.choices?.[0]?.message) ?? { role: 'assistant', content: '' };
    // Without an id of its own, a call gets one from its place in the conversation.
    return { own, text: spoken(own.content), calls: (own.tool_calls ?? []).map((c, i) => ({ id: c.id ?? `call-${talk.length}-${i}`, name: c.function?.name, args: args(c.function?.arguments) })) };
  },
};

const pick = (settings) => (settings.ai === 'openai' ? online : home);
export const voiceAi = {
  quiet,
  guide: () => GUIDE,
  hear: (settings, sound, names) => pick(settings).hear(settings, sound, names),
  think: (settings, asked) => pick(settings).think(settings, asked),
  async models(url) {
    const { data } = await atHome(url, '/v1/models', { timeout: 8000 });
    if (!Array.isArray(data)) throw new UserError('Something answered at that address, but it isn’t AI software Porchlight knows. Check the address and the number after the colon.');
    return data.map((m) => String(m.id)).slice(0, 200).sort();
  },
};
