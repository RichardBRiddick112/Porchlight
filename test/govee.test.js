process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { goveeCloud } = await import('./fakes.js');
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
  const dev = (name) => hub.devices().find((d) => d.name === name);
  return { hub, dev, go: (name, set) => hub.command(dev(name).id, set) };
}

test('Govee account: every kind of device', async () => {
  const fake = goveeCloud();
  open.push(fake.close);
  const s = fake.state;
  const { hub, dev, go } = home();
  await assert.rejects(hub.addConnection('govee', { key: 'short' }), /whole key/);
  await assert.rejects(hub.addConnection('govee', { key: 'wrong-wrong' }), /accept this key/);
  const conn = await hub.addConnection('govee', { key: ` ${s.key} ` });
  await until(() => hub.runtime.get(conn.id).status === 'ok' && dev('Greenhouse')?.state.humidity, 'the devices');
  assert.deepEqual(hub.devices().map((d) => [d.name, d.kind, d.caps.join()]), [
    ['Floor lamp', 'light', 'on,brightness,color,ct'], ['Heater plug', 'switch', 'on'], ['Patio, outlet 1', 'switch', 'on'], ['Patio, outlet 2', 'switch', 'on'],
    ['Purifier', 'fan', 'on,speed,mode'], ['Office heater', 'climate', 'target,mode'], ['Greenhouse', 'sensor', '']], 'groups are left out');
  assert.deepEqual([dev('Floor lamp').state, dev('Floor lamp').meta.ctRange], [{ on: true, brightness: 40, ct: 2700, colorMode: 'white' }, [2200, 6500]]);
  assert.equal(dev('Heater plug').online, false);
  assert.deepEqual([dev('Patio, outlet 1').state.on, dev('Patio, outlet 2').state.on], [true, false]);
  assert.deepEqual([dev('Purifier').state.speed, dev('Purifier').meta.speeds, dev('Purifier').meta.modes], [67, 3, ['Auto']]);
  assert.deepEqual(dev('Office heater').state, { mode: 'off', target: 20, temperature: 20 });
  assert.deepEqual(dev('Greenhouse').state, { temperature: 26.4, humidity: 41.5 }, 'Govee sends Fahrenheit');

  const sent = async (name, set) => { s.got.length = 0; await go(name, set); return s.got.map(([, i, v]) => [i, v]); };
  assert.deepEqual(await sent('Floor lamp', { color: { h: 120, s: 100 } }), [['colorRgb', 0x00ff00]]);
  assert.deepEqual(await sent('Floor lamp', { ct: 3000 }), [['colorTemperatureK', 3000]]);
  assert.deepEqual(await sent('Floor lamp', { key: 'snapshot-465503' }), [['snapshot', 465503]]);
  assert.deepEqual(await sent('Floor lamp', { on: false }), [['powerSwitch', 0]]);
  assert.deepEqual(await sent('Floor lamp', { brightness: 30 }), [['powerSwitch', 1], ['brightness', 30]]);
  assert.deepEqual(await sent('Patio, outlet 2', { on: true }), [['socketToggle2', 1]]);
  assert.deepEqual(await sent('Purifier', { speed: 100 }), [['workMode', { workMode: 1, modeValue: 3 }]]);
  assert.deepEqual(await sent('Purifier', { speed: 33 }), [['workMode', { workMode: 1, modeValue: 1 }]]);
  assert.deepEqual(await sent('Purifier', { mode: 'Auto' }), [['workMode', { workMode: 3, modeValue: 0 }]]);
  assert.deepEqual(await sent('Office heater', { target: 21.7 }), [['targetTemperature', { temperature: 22, unit: 'Celsius', autoStop: 0 }]]);
  assert.deepEqual(await sent('Office heater', { mode: 'heat' }), [['powerSwitch', 1]]);
  await until(() => dev('Purifier').state.mode === 'Auto' && dev('Floor lamp').state.ct === 3000, 'what Govee says afterwards');
  assert.ok(!JSON.stringify(hub.snapshot()).includes(s.key), 'the key stays in the server');
  assert.ok(!JSON.stringify(hub.configuration(conn.id)).includes(s.key));

  // A new key for the same account keeps the devices.
  s.key = 'dddd-eeee-ffff';
  await assert.rejects(go('Floor lamp', { on: false }), /accept this key/);
  assert.equal((await hub.addConnection('govee', { key: s.key })).id, conn.id);
  await until(() => dev('Floor lamp').online, 'being back');
  s.status = 429;
  await assert.rejects(go('Floor lamp', { on: false }), /too many requests/);
  s.status = 200;
  s.devices = s.devices.filter((d) => d.sku === 'SameModelGroup');
  await assert.rejects(hub.addConnection('govee', { key: s.key }), /doesn’t share any devices/);
});

test('Govee account: dragging a color sends the last one, and not more than Govee allows', async () => {
  const fake = goveeCloud();
  open.push(fake.close);
  const s = fake.state;
  const { hub, dev, go } = home();
  await hub.addConnection('govee', { key: s.key });
  await until(() => dev('Floor lamp')?.state.on, 'the lamp');
  const start = Date.now();
  const all = [];
  for (let h = 0; h < 200; h += 10) { all.push(go('Floor lamp', { color: { h, s: 100 } })); await new Promise((r) => { setTimeout(r, 25); }); }
  await Promise.all(all);
  assert.ok(s.got.length < 9 && Date.now() - start < 6000, `${s.got.length} changes in ${Date.now() - start} ms`);
  assert.deepEqual(s.got.at(-1).slice(1), ['colorRgb', 0x00d5ff], 'the last color, h 190');
  s.got.length = 0;
  // Off wins from a color that's still waiting.
  await Promise.all([go('Floor lamp', { color: { h: 10, s: 100 } }), go('Floor lamp', { color: { h: 20, s: 100 } }), go('Floor lamp', { on: false })]);
  assert.deepEqual(s.got.at(-1).slice(1), ['powerSwitch', 0]);
});
