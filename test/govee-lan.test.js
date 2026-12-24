process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import dgram from 'node:dgram';
import { after, test } from 'node:test';

const { goveeLight } = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
after(async () => { for (const c of open.reverse()) await c(); });

async function until(check, what, ms = 9000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
function home() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(() => hub.stop());
  return { hub };
}

test('Govee over Wi-Fi: two lights that share one listener, also when Docker hides who answers', async () => {
  const a = await goveeLight('127.0.0.2', { id: 'AA', via: '127.0.0.9' });
  const b = await goveeLight('127.0.0.3', { id: 'BB', scan: false, via: '127.0.0.9' });
  open.push(a.close, b.close);
  Object.assign(b.state, { onOff: 0, brightness: 20, color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 4000 });
  const { hub } = home();
  const add = async (host, name) => { const c = await hub.addConnection('govee-lan', { host }); const d = await until(() => hub.devices().find((x) => x.connId === c.id && x.state.on !== undefined), name); return { c, get: () => hub.device(d.id), go: (set) => hub.command(d.id, set) }; };
  await assert.rejects(hub.addConnection('govee-lan', { host: '127.0.0.4' }), /LAN Control/);
  const [one, two] = await Promise.all([add('127.0.0.2', 'the first'), add('127.0.0.3', 'the second')]);
  assert.deepEqual([one.c.uid, one.c.name, two.c.uid], ['AA', 'Govee light H6072', '']);
  assert.deepEqual(one.get().state, { on: true, brightness: 60, color: { h: 240, s: 100 }, colorMode: 'color' });
  assert.deepEqual(two.get().state, { on: false, brightness: 20, ct: 4000, colorMode: 'white' });

  await two.go({ color: { h: 0, s: 100 } });
  await one.go({ ct: 2700 });
  await one.go({ brightness: 10 });
  await until(() => a.state.got.length === 2 && b.state.got.length === 2, 'the commands');
  assert.deepEqual(b.state.got, [['turn', { value: 1 }], ['colorwc', { color: { r: 255, g: 0, b: 0 }, colorTemInKelvin: 0 }]]);
  assert.deepEqual(a.state.got, [['colorwc', { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: 2700 }], ['brightness', { value: 10 }]]);

  // A light that misses a question is asked again, and its extra answer doesn't end up with the other one.
  a.state.quiet = 1;
  a.state.brightness = 77;
  await until(() => one.get().state.brightness === 77, 'the change');
  assert.equal(two.get().state.brightness, 20);
  a.close();
  await until(() => !one.get().online, 'noticing that it is gone', 20_000);
  assert.ok(two.get().online);

  // The listener goes away with the last light, so another program can have it.
  await hub.stop();
  const other = dgram.createSocket('udp4');
  await new Promise((r, no) => { other.once('error', no); other.bind(4002, r); });
  await assert.rejects(home().hub.addConnection('govee-lan', { host: '127.0.0.3' }), /Another program/);
  other.close();
});
