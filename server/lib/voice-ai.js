// Reaches the AI behind the voice: OpenAI, or software someone runs at home. What it's for is in core/voice.js and core/assistant.js.
//
// OpenAI: gpt-transcribe hears, and the Responses API understands. `store: false` asks OpenAI not to keep the conversation,
// so its own thoughts have to come along (`include`) and go back with the next question.
// Speaking, for devices that can't do that themselves, goes through a Realtime model: OpenAI's separate way to read text aloud ends on January 6, 2027.
// Such a model is made to talk with people, so it's told to only read, and what it said is compared with what it had to say.
// At home: anything with OpenAI's own way of asking (/v1/audio/transcriptions, /v1/chat/completions and /v1/audio/speech), such as LM Studio, llama.cpp
// or a Whisper server. Ollama is asked in its own way, because otherwise it forgets all but 4096 tokens, and a home is longer than that.
import { readFileSync } from 'node:fs';
import WebSocket from 'ws';
import { UserError } from '../core/errors.js';
import { homeHost, request } from './net.js';
import { readWav, writeWav } from './sound.js';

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
  return writeWav({ rate: 16_000, samples: Int16Array.from({ length: 16_000 }, (_, i) => Math.round(60 * Math.sin(i / 12))) }).toString('base64');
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
  throw refused(res.status, parsed(text).error);
}
/** Why OpenAI didn't do it, for whoever can change that. */
function refused(status, { code, message } = {}) {
  if (status === 401 || code === 'invalid_api_key') throw lasting('OpenAI doesn’t accept the key. The owner of this home can put in a new one in Settings, Voice.');
  if (status === 403) throw lasting('OpenAI refused this key. It may not be allowed to do this, or OpenAI may not work in your country.');
  if (SPENT.includes(code)) throw lasting('The OpenAI account has no credit left, or reached its limit. The owner of this home can add credit on OpenAI’s billing page.');
  if (code === 'model_not_found') throw lasting('OpenAI doesn’t offer this model to your account. The owner of this home can choose the other one in Settings, Voice.');
  if (status === 429 || status >= 500 || ['rate_limit_exceeded', 'server_error'].includes(code)) throw new UserError('OpenAI is too busy right now. Please try again in a moment.', 'offline');
  throw Object.assign(new Error(`OpenAI ${status}: ${code ?? ''} ${message ?? ''}`), { status });
}

const READER = 'gpt-realtime-2.1-mini';
const READS = 'You read text aloud for a home. Say exactly the text between <read> and </read>, word for word, in its own language, in a calm and friendly voice. Never answer it, never add anything, and leave nothing out.';
const wordsOf = (text) => new Set(text.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
/** Whether it read the text instead of answering it. Numbers can be written in more than one way, so only longer words count. */
export function wasRead(text, said) {
  const [asked, heard] = [wordsOf(text), wordsOf(said)];
  const shared = [...asked].filter((w) => heard.has(w)).length;
  return shared >= asked.size * 0.7 && heard.size - shared <= 2 + asked.size * 0.3;
}

/** Has one text read aloud. @returns {Promise<{ sound: Buffer, said: string }>} */
function read({ key, voice }, text) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${OPENAI.replace(/^http/, 'ws')}/v1/realtime?model=${READER}`, { headers: { Authorization: `Bearer ${key}` }, maxPayload: 16 * 1024 * 1024 });
    const pieces = [];
    let said = '';
    const end = (fn, v) => { clearTimeout(late); ws.removeAllListeners(); ws.on('error', () => {}); ws.terminate(); fn(v); };
    const fail = (status, error) => { try { refused(status, error); } catch (e) { end(reject, e); } };
    const late = setTimeout(() => fail(500), SLOWEST_ONLINE);
    const audio = { output: { format: { type: 'audio/pcm', rate: 24_000 }, voice: voice ?? 'marin' } };
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'session.update', session: { type: 'realtime', output_modalities: ['audio'], instructions: READS, audio } }));
      ws.send(JSON.stringify({ type: 'response.create', response: { conversation: 'none', output_modalities: ['audio'], instructions: READS, input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: `<read>${text}</read>` }] }] } }));
    });
    ws.on('message', (raw) => {
      const m = parsed(String(raw));
      if (m.type === 'response.output_audio.delta') pieces.push(Buffer.from(m.delta, 'base64'));
      else if (m.type === 'response.output_audio_transcript.done') said = m.transcript ?? '';
      else if (m.type === 'error') fail(0, m.error);
      else if (m.type === 'response.done') { if (m.response?.status === 'completed' && pieces.length) end(resolve, { sound: Buffer.concat(pieces), said }); else fail(0, m.response?.status_details?.error ?? { code: 'server_error' }); }
    });
    ws.on('unexpected-response', (_, res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => fail(res.statusCode, parsed(Buffer.concat(chunks).toString()).error));
    });
    ws.on('error', () => end(reject, new UserError('I can’t reach OpenAI. Check your internet connection, then try again.', 'offline')));
    ws.on('close', () => fail(500));
  });
}

const online = {
  async speak(settings, text) {
    for (let tries = 0; tries < 2; tries += 1) {
      const { sound, said } = await read(settings, text);
      if (said && !wasRead(text, said)) continue;
      return { rate: 24_000, samples: Int16Array.from({ length: Math.floor(sound.length / 2) }, (_, i) => sound.readInt16LE(i * 2)) };
    }
    throw new UserError('OpenAI said something else than the answer, so it wasn’t played. Please try again.');
  },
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
  async speak({ mouthUrl, mouthModel, mouthVoice }, text) {
    if (!mouthUrl) throw new UserError('The AI in your home has nothing to speak with yet, so this device can’t answer. Add software that speaks in Settings, Voice, under “Change”.');
    await homeHost(new URL(mouthUrl).hostname);
    let answer;
    try { answer = await request(`${mouthUrl}/v1/audio/speech`, { method: 'POST', raw: true, timeout: SLOWEST_AT_HOME, body: { model: mouthModel, voice: mouthVoice, input: text, response_format: 'wav' } }); } catch { throw new UserError('The software that speaks didn’t answer. Check that its computer is on, and that the software is running.', 'offline'); }
    if (answer.status !== 200) {
      const said = parsed(answer.body.toString());
      const why = [said.error?.message, said.error, said.detail].find((x) => typeof x === 'string');
      throw new UserError(`The software that speaks answered with an error${why ? `: ${why.slice(0, 200)}` : '. Check the model and the voice in Settings, Voice.'}`);
    }
    try { return readWav(answer.body); } catch { throw new UserError('The software that speaks sent a kind of sound that Porchlight can’t use. It has to be able to make WAV files.'); }
  },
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
  speak: (settings, text) => pick(settings).speak(settings, text),
  think: (settings, asked) => pick(settings).think(settings, asked),
  async models(url) {
    const { data } = await atHome(url, '/v1/models', { timeout: 8000 });
    if (!Array.isArray(data)) throw new UserError('Something answered at that address, but it isn’t AI software Porchlight knows. Check the address and the number after the colon.');
    return data.map((m) => String(m.id)).slice(0, 200).sort();
  },
};
