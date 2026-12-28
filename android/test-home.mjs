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
export const call = async (name, args = {}) => {
  const r = await fetch(`http://127.0.0.1:${at}/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify(args) });
  if (!r.ok) throw new Error((await r.json()).error);
  cookie ||= r.headers.get('set-cookie')?.split(';')[0] ?? '';
  return r.json();
};
/** Rooms, activities, scenes and favorites, so that every kind of page has something on it. */
async function furnish() {
  const { devices } = await call('snapshot');
  const id = (name) => devices.find((d) => d.name === name).id;
  const rooms = {};
  for (const [name, icon, ...names] of [
    ['Living room', 'sofa', 'Ceiling light', 'Corner lamp', 'Living room TV', 'AV receiver', 'Apple TV', 'Ceiling fan', 'Window blinds'],
    ['Kitchen', 'utensils', 'Counter lights', 'Coffee maker', 'Kitchen speaker', 'Kitchen TV', 'Under the sink'],
    ['Bedroom', 'bed', 'Bedside lamp', 'Bedroom fan', 'Bedroom fan light', 'Bedroom TV', 'Bedroom Apple TV', 'Bedroom thermostat'],
    ['Hallway', 'door', 'Thermostat', 'Front door', 'Front door lock', 'Hallway motion', 'Robot vacuum'],
    ['Garage', 'car', 'Garage door'],
  ]) await call('room.save', { name, icon, deviceIds: names.map(id) });
  for (const r of (await call('snapshot')).rooms) rooms[r.name] = r.id;
  const watch = (name, room, box, tv) => call('activity.save', { name, icon: 'apple', roomId: rooms[room], controlId: id(box), volumeId: id(tv), steps: [{ type: 'device', deviceId: id(tv), set: { on: true } }, { type: 'device', deviceId: id(box), set: { on: true } }] });
  await watch('Watch Apple TV', 'Living room', 'Apple TV', 'Living room TV');
  await watch('Watch Bedroom Apple TV', 'Bedroom', 'Bedroom Apple TV', 'Bedroom TV');
  await call('scene.save', { name: 'Movie night', icon: 'film', deviceIds: ['Ceiling light', 'Corner lamp', 'Window blinds'].map(id) });
  await call('scene.save', { name: 'Good night', icon: 'moon', deviceIds: ['Ceiling light', 'Corner lamp', 'Counter lights', 'Bedside lamp', 'Front door lock'].map(id) });
  await call('favorites.save', { items: [
    { type: 'summary', of: 'lights' }, { type: 'summary', of: 'security' },
    { type: 'button', name: 'Coffee', icon: 'plug', tone: 'amber', small: true, steps: [{ type: 'device', deviceId: id('Coffee maker'), set: { on: true } }] },
    { type: 'button', name: 'Cozy', icon: 'lamp', small: true, steps: [{ type: 'device', deviceId: id('Corner lamp'), set: { on: true, brightness: 40 } }] },
    { type: 'button', name: 'Lock up', icon: 'shield', tone: 'green', small: true, steps: [{ type: 'device', deviceId: id('Front door lock'), set: { locked: true } }] },
    { type: 'device', deviceId: id('Counter lights'), show: 'brightness', wide: true },
  ] });
}
await call('claim', { name: 'Alex', password: 'password1' });
await call('home.update', { name: 'Maple Street' });
await call('connection.add', { type: 'demo' });
await furnish();
await call('setup.finish');
console.log(`ready ${at} ${home.secure.port ?? 0}`);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => home.close().then(() => { rmSync(dataDir, { recursive: true, force: true }); process.exit(0); }));
