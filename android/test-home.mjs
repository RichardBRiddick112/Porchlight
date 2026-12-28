// A real Porchlight with a pretend home in it, for the tests of the Android app. Run: node android/test-home.mjs [port] [secure port]
// It has one account: Alex, with the password "password1". Everything is gone when it stops.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from '../server/index.js';
import { Integrations } from '../server/integrations.js';

const [port = 8300, securePort = 8343] = process.argv.slice(2).map(Number);
const dataDir = mkdtempSync(join(tmpdir(), 'porchlight-android-'));
const home = createServer({ dataDir, integrations: await Integrations.open(fileURLToPath(new URL('../integrations', import.meta.url))) });
await new Promise((r) => { home.server.listen(port, r); });
if (securePort >= 0) await home.listenSecurely(securePort);
const at = home.server.address().port;
let cookie = '';
const call = async (name, args = {}) => {
  const r = await fetch(`http://127.0.0.1:${at}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error((await r.json()).error);
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? '';
  return r.json();
};
await call('claim', { name: 'Alex', password: 'password1' });
await call('home.update', { name: 'Maple Street' });
await call('connection.add', { type: 'demo' });
await call('setup.finish');
console.log(`ready ${at} ${home.secure.port ?? 0}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => home.close().then(() => { rmSync(dataDir, { recursive: true, force: true }); process.exit(0); }));
