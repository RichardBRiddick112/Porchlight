// Pretend AI servers. They check that they're asked the way the real ones want it, and answer from a script.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { writeWav } from '../server/lib/sound.js';

const TONE = { rate: 24_000, samples: Int16Array.from({ length: 12_000 }, (_, i) => Math.round(8000 * Math.sin(i / 9))) }; // half a second

/**
 * @param kind "openai", "ollama" or "other", such as LM Studio
 * @param script.heard what the recording says
 * @param script.does for each round: a text, or a list of [tool, arguments]
 * @param script.reads what it says instead of the text it has to read
 * @param script.fails { status, body } instead of any answer
 */
export async function fakeAi(kind, script = {}) {
  const asked = [];
  let round = 0;
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    const send = (body, status = 200) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (req.url === '/api/version') { if (kind === 'ollama') send({ version: '0.20.0' }); else send({ error: 'no' }, 404); return; }
    if (req.url === '/v1/models') { send({ object: 'list', data: [{ id: 'qwen3' }, { id: 'gemma4:e2b' }] }); return; }
    if (script.fails) { send(script.fails.body, script.fails.status); return; }
    if (kind === 'openai' && req.headers.authorization !== 'Bearer sk-good') { send({ error: { code: 'invalid_api_key', message: 'Incorrect API key provided: sk-secret' } }, 401); return; }
    if (req.url === '/v1/audio/transcriptions') {
      const form = await new Response(raw, { headers: { 'Content-Type': req.headers['content-type'] } }).formData();
      asked.push({ path: req.url, form, sound: Buffer.from(await form.get('file').arrayBuffer()) });
      send({ text: script.heard ?? '' });
      return;
    }
    const body = JSON.parse(raw);
    asked.push({ path: req.url, body });
    if (req.url === '/v1/audio/speech') { if (body.voice === 'af_heart') res.writeHead(200, { 'Content-Type': 'audio/wav' }).end(writeWav(TONE)); else send({ detail: { message: 'Voice not found' } }, 400); return; }
    const trying = body.tools.some((t) => (t.name ?? t.function.name) === 'ready');
    const next = trying ? (script.ready ?? [['ready', {}]]) : script.does[round++];
    const calls = typeof next === 'string' ? [] : next;
    const text = typeof next === 'string' ? next : '';
    if (kind === 'openai' && req.url === '/v1/responses') {
      // Like the real one: it can only take back thoughts it doesn't keep when they were asked for.
      if (body.input.some((i) => i.type === 'reasoning' && !i.encrypted_content)) { send({ error: { code: null, message: "Item with id 'rs_1' not found. Items are not persisted when `store` is set to false." } }, 404); return; }
      send({ status: 'completed', output: [{ type: 'reasoning', id: 'rs_1', ...(body.include?.includes('reasoning.encrypted_content') && { encrypted_content: 'secret' }), summary: [] }, ...calls.map(([name, a], i) => ({ type: 'function_call', id: `fc_${i}`, call_id: `call_${round}_${i}`, name, arguments: JSON.stringify(a) })), ...(text ? [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }] : [])] });
    } else if (kind === 'ollama' && req.url === '/api/chat') {
      send({ done: true, message: { role: 'assistant', content: text, ...(calls.length && { tool_calls: calls.map(([name, a]) => ({ function: { name, arguments: a } })) }) } });
    } else if (kind === 'other' && req.url === '/v1/chat/completions') {
      send({ choices: [{ message: { role: 'assistant', content: text && `<think>hmm</think>${text}`, ...(calls.length && { tool_calls: calls.map(([name, a], i) => ({ id: `c${round}${i}`, type: 'function', function: { name, arguments: JSON.stringify(a) } })) }) } }] });
    } else send({ error: { message: 'not found' } }, 404);
  });
  // Reading aloud, the way OpenAI's Realtime models do it.
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    if (kind !== 'openai' || !req.url.startsWith('/v1/realtime?model=gpt-realtime') || req.headers.authorization !== 'Bearer sk-good') { const said = JSON.stringify({ error: { code: 'invalid_api_key' } }); socket.end(`HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: ${said.length}\r\n\r\n${said}`); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const say = (m) => ws.send(JSON.stringify(m));
      ws.on('message', (raw) => {
        const m = JSON.parse(raw);
        asked.push({ path: '/v1/realtime', body: m });
        if (m.type === 'session.update' && m.session.type !== 'realtime') say({ type: 'error', error: { code: 'missing_required_parameter', message: 'session.type' } });
        if (m.type !== 'response.create') return;
        const text = /<read>(.*)<\/read>/s.exec(m.response.input[0].content[0].text)[1];
        const sound = writeWav(TONE).subarray(44);
        for (let i = 0; i < sound.length; i += 9000) say({ type: 'response.output_audio.delta', delta: sound.subarray(i, i + 9000).toString('base64') });
        say({ type: 'response.output_audio_transcript.done', transcript: script.reads ?? text });
        say({ type: 'response.done', response: { status: 'completed' } });
      });
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return { url: `http://127.0.0.1:${server.address().port}`, asked, script, restart: () => { round = 0; }, close: () => new Promise((r) => { for (const c of wss.clients) c.terminate(); server.close(r); server.closeAllConnections(); }) };
}
