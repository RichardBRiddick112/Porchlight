// The whole app for the camera tests, with someone signed in and a way to watch a camera like a screen does.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import WebSocket from 'ws';

const { createServer } = await import('../server/index.js');
const { Integrations } = await import('../server/integrations.js');
export const open = [];
after(async () => { for (const c of open.reverse()) await c(); });

export async function until(check, what, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
export async function app() {
  const dataDir = mkdtempSync(join(tmpdir(), 'cam-'));
  const it = createServer({ dataDir, integrations: await Integrations.open() });
  await new Promise((r) => { it.server.listen(0, '127.0.0.1', r); });
  const { port } = it.server.address();
  let cookie = '';
  const call = async (name, args = {}) => {
    const r = await fetch(`http://127.0.0.1:${port}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) });
    if (name === 'claim') cookie = r.headers.get('set-cookie').split(';')[0];
    const body = await r.json();
    if (!r.ok) throw Object.assign(new Error(body.error), { code: body.code });
    return body;
  };
  open.push(async () => { await it.close(); rmSync(dataDir, { recursive: true, force: true }); });
  await call('claim', { name: 'Alex', password: 'password1' });
  const look = (query, headers = { cookie }, path = 'camera') => {
    const seen = { said: [], bytes: [], code: 0, closed: false };
    const ws = new WebSocket(`ws://127.0.0.1:${port}/${path}?${new URLSearchParams(query)}`, { headers });
    ws.on('message', (d, binary) => { if (binary) seen.bytes.push(d); else seen.said.push(JSON.parse(d)); });
    ws.on('unexpected-response', (_, res) => { seen.code = res.statusCode; ws.terminate(); });
    ws.on('error', () => {});
    ws.on('close', () => { seen.closed = true; });
    return Object.assign(seen, { ws });
  };
  return { ...it, call, look, talk: (query) => look(query, undefined, 'talk'), signedIn: () => ({ cookie }) };
}
