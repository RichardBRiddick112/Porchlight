process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { listedAs } = await import('../web/src/words.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });

async function until(check, what = 'condition', ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
async function home(type, fake, extra = {}) {
  const store = { data: emptyData(), save() {} };
  const hub = new Hub({ store, drivers });
  hub.automations.stopped = false;
  open.push(async () => { await hub.stop(); fake.close(); });
  const conn = await hub.addConnection(type, { host, port: fake.port, infoPort: fake.infoPort, ...extra });
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => hub.runtime.get(conn.id).status === 'ok' && hub.devices().length, `${type} to connect`);
  return { hub, conn, dev, go: (name, set) => hub.command(dev(name).id, set) };
}

test('Hue: needs the button, then controls bulbs and reads sensors', async () => {
  const fake = await fakes.hue();
  fake.state.pressed = false;
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  await assert.rejects(hub.addConnection('hue', { host, port: fake.port }), /round button/);
  fake.state.pressed = true;
  const { dev, go } = await home('hue', fake);
  await until(() => dev('Hue bulb').state.brightness === 50, 'brightness');
  assert.equal(dev('Hue plug').kind, 'switch');
  assert.equal(dev('Hue plug').online, false);
  assert.equal(dev('Porch sensor').state.motion, true);
  assert.equal(dev('Porch temperature').state.temperature, 21.5);
  assert.equal(dev('Daylight'), undefined);
  await go('Hue bulb', { color: { h: 120, s: 100 } });
  assert.deepEqual([fake.state.lights[1].state.on, fake.state.lights[1].state.hue, fake.state.lights[1].state.sat], [true, 21845, 254]);
  await go('Hue bulb', { ct: 2700 });
  assert.equal(fake.state.lights[1].state.ct, 370);
  await go('Hue bulb', { on: false });
  assert.equal(fake.state.lights[1].state.on, false);
});

test('Hue API v2: lights, sensors, rooms and scenes, with changes right away', async () => {
  const fake = await fakes.hue2();
  const s = fake.state;
  const { hub, conn, dev, go } = await home('hue', fake);
  const nativeIds = () => Object.fromEntries(hub.devices().map((d) => [d.name, d.nativeId]));
  assert.deepEqual(nativeIds(), { 'Hue bulb': 'light-1', 'Hue plug': 'light-2', 'White lamp': 'light-3', 'Porch sensor': 'sensor-5', 'Porch sensor temperature': 'sensor-6', 'Back door': 'sensor-c8', 'Sofa area': 'sensor-ma', 'Den scenes': 'scenes-r1', 'Evening scenes': 'scenes-z1' });
  assert.deepEqual([dev('Hue bulb').caps, dev('Hue bulb').meta.ctRange, dev('White lamp').caps, dev('Hue plug').kind], [['on', 'brightness', 'color', 'ct'], [2000, 6536], ['on', 'brightness'], 'switch']);
  assert.deepEqual([dev('Hue bulb').state.brightness, dev('Hue bulb').state.ct, dev('Hue bulb').state.colorMode], [50, 2732, 'white']);
  assert.deepEqual([dev('Hue plug').online, dev('Hue bulb').online, dev('White lamp').online], [false, true, true]);
  assert.deepEqual([dev('Porch sensor').state.motion, dev('Porch sensor').state.battery, dev('Porch sensor temperature').state.temperature, dev('Back door').state.contact, dev('Sofa area').state.motion], [true, 80, 21.5, false, undefined]);

  // News from the bridge, without asking it again.
  await until(() => s.listeners.size === 1, 'the open connection');
  s.change('m5', { motion: { motion: false, motion_report: { changed: 'y', motion: false } } });
  s.change('c8', { contact_report: { changed: 'y', state: 'contact' } });
  s.change('ma', { motion: { motion: true } });
  s.change('zb-d2', { status: 'connected' });
  s.change('p5', { power_state: { battery_level: 60 } });
  s.change('l3', { on: { on: true } });
  await until(() => dev('White lamp').state.on, 'the news');
  assert.deepEqual([dev('Porch sensor').state.motion, dev('Back door').state.contact, dev('Sofa area').state.motion, dev('Hue plug').online, dev('Porch sensor').state.battery, dev('White lamp').state.brightness], [false, true, true, true, 60, 100]);
  assert.equal(s.lists, 1);

  // Commands. The color that was chosen stays on the screen, even if the bulb can only come close.
  await go('Hue bulb', { brightness: 30 });
  await go('Hue bulb', { color: { h: 120, s: 100 } });
  await until(() => dev('Hue bulb').state.colorMode === 'color', 'the color');
  assert.deepEqual(dev('Hue bulb').state.color, { h: 120, s: 100 });
  s.change('l1', { color: { xy: { x: 0.6915, y: 0.3083 } } });
  await until(() => dev('Hue bulb').state.color.h < 20, 'a color from the Hue app');
  await go('Hue bulb', { ct: 2000 });
  await go('Hue bulb', { on: false });
  await go('Den scenes', { key: 's1' });
  await go('Den scenes', { key: 's3' });
  assert.deepEqual(dev('Den scenes').meta.extraKeys.map((k) => k.name), ['Energize', 'Natural light', 'Relax']);
  // They're listed with the lights, also for someone who had said that they control something else, but nothing switches or counts them as a light.
  hub.data.devices[dev('Den scenes').id].kindChoice = 'light';
  assert.deepEqual(['Den scenes', 'Hue bulb', 'Hue plug'].map((n) => [dev(n).kind, listedAs(dev(n))]), [['switch', 'scenes'], ['light', 'light'], ['switch', 'switch']]);
  assert.deepEqual(s.puts, [['l1', { on: { on: true }, dimming: { brightness: 30 } }], ['l1', { on: { on: true }, color: { xy: { x: 0.1724, y: 0.7468 } } }], ['l1', { on: { on: true }, color_temperature: { mirek: 500 } }], ['l1', { on: { on: false } }],
    ['s1', { recall: { action: 'active' } }], ['s3', { recall: { action: 'activate' } }]]);

  // Changes made in the Hue app.
  hub.data.rooms.push({ id: 'den', name: 'Den' });
  s.change('d3', { metadata: { name: 'Corner lamp' } });
  s.add(s.make.device('d4', 'New lamp', 'Hue white lamp'), s.make.light('l4', 4, 'd4', { dimming: { brightness: 10 } }));
  s.change('r1', { children: [{ rid: 'd1', rtype: 'device' }, { rid: 'd3', rtype: 'device' }, { rid: 'd4', rtype: 'device' }] });
  s.remove('c8');
  await until(() => dev('New lamp'), 'the new lamp');
  assert.deepEqual([dev('New lamp').roomId, dev('New lamp').state.brightness, dev('Corner lamp').nativeId, dev('Back door')], ['den', 10, 'light-3', undefined]);

  // A busy bridge, and many lights at once.
  s.busy = 2;
  await Promise.all(Array.from({ length: 12 }, (_, i) => go('Corner lamp', { brightness: i + 1 })));
  assert.ok(s.most <= 3, `${s.most} at once`);

  // The connection drops, and something changed meanwhile.
  s.all.find((r) => r.id === 'l4').on.on = true;
  for (const l of s.listeners) l.destroy();
  await until(() => dev('New lamp').state.on, 'the way back', 15_000);
  s.known = false;
  for (const l of s.listeners) l.destroy();
  await until(() => /forgot this app/.test(hub.runtime.get(conn.id).message), 'the forgotten key', 15_000);
});

test('Hue: a bridge that was added with the old connection keeps its lights', async () => {
  const old = await fakes.hue();
  old.state.pressed = true;
  const { hub, conn, dev } = await home('hue', old);
  const { id } = dev('Hue bulb');
  hub.data.devices[id].name = 'Reading lamp';
  hub.data.devices[id].renamed = true;
  const { scheme, username } = conn.config;
  assert.equal(scheme, 'http');
  const fake = await fakes.hue2();
  open.push(async () => fake.close());
  Object.assign(conn.config, { port: fake.port });
  old.close(); // the bridge got its new software
  await until(() => dev('Den scenes'), 'API v2', 30_000);
  assert.deepEqual([hub.device(id).name, hub.device(id).online, conn.config.username], ['Reading lamp', true, username]);
  assert.ok(dev('Porch sensor').id.endsWith(':sensor-5'));
});

test('Hue: something that claims to be new but has no API v2 still works', async () => {
  const fake = await fakes.hue2();
  fake.state.old = true;
  const { dev } = await home('hue', fake);
  await until(() => dev('Hue bulb').state.brightness === 100, 'brightness');
});
