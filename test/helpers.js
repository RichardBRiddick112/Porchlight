// What the tests of integrations share: a small home with one device in it. Import this one first: it lets the app use this computer’s own address.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';

const { UserError } = await import('../server/core/errors.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
export { drivers };
export const host = '127.0.0.1';
const open = [];
export const closeAll = async () => { for (const c of open) await c(); };

export async function until(check, what = 'condition', ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
export function emptyHome(fake) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  hub.automations.stopped = false;
  open.push(async () => { await hub.stop(); fake.close(); });
  return hub;
}
export async function home(type, fake, extra = {}) {
  const hub = emptyHome(fake);
  const conn = await hub.addConnection(type, { host, port: fake.port, ...extra });
  const dev = (name) => hub.devices().find((d) => !name || d.name === name);
  await until(() => hub.runtime.get(conn.id).status === 'ok' && hub.devices().length, `${type} to connect`);
  return { hub, conn, dev, go: (set, name) => hub.command(dev(name).id, set) };
}
/** Adding a device that isn't what it should be ends in a sentence that says what to do. */
export async function refuses(type, fake, words, extra = {}) {
  const hub = emptyHome(fake);
  await assert.rejects(hub.addConnection(type, { host, port: fake.port, ...extra }), (e) => { assert.ok(e instanceof UserError, e.stack); assert.match(e.message, words); return true; });
}
/** Stands in for a maker's own computers. `answer` gets every request and gives the body, or [status, body]. Addresses in the home still work. */
export function internet(answer) {
  globalThis.fetch = async (url, options = {}) => {
    const text = String(options.body ?? '');
    let json;
    try { json = JSON.parse(text); } catch { /* a form, or nothing */ }
    const a = await answer(String(url), { method: options.method ?? 'GET', json, form: Object.fromEntries(new URLSearchParams(json ? '' : text)), headers: Object.fromEntries(new Headers(options.headers)) });
    const [status, body, headers] = Array.isArray(a) && typeof a[0] === 'number' ? a : [a === undefined ? 404 : 200, a];
    return new Response(status === 204 ? null : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body ?? {}), { status, headers });
  };
}
