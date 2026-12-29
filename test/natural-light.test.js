import './helpers.js';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { DEFAULTS, dayOf, lightAt } = await import('../server/core/day-curve.js');

const owner = { id: 'o', name: 'Alex', role: 'owner' };
const member = { id: 'm', name: 'Sam', role: 'member' };
const MINUTE = 60_000;
const CHICAGO = { city: 'Chicago', lat: 41.88, lon: -87.63, tz: 'America/Chicago' };
/** A moment on December 21 in Chicago, when the sun goes from 7:14 to 16:22. */
const at = (h, m = 0) => Date.parse('2026-12-21T06:00:00Z') + (h * 60 + m) * MINUTE;
const settle = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

const LAMPS = {
  desk: { caps: ['on', 'brightness', 'color', 'ct'], meta: { ctRange: [2000, 6500] } },
  hall: { caps: ['on', 'brightness'], meta: {} },
  spot: { caps: ['on', 'brightness', 'ct'], meta: { ctRange: [2700, 6500] } },
  plug: { caps: ['on'], meta: {} },
};
let hub;
let call;
let sent;
let ctx;
let fail;
const id = (n) => `c:${n}`;
const state = (n) => hub.device(id(n)).state;
const say = (n, patch) => ctx.setState(n, patch);
const light = (n) => hub.device(id(n)).daylight;
const go = async (ms) => { mock.timers.tick(ms); await settle(); };
const group = () => hub.data.naturalLight.groups[0];
const takes = () => sent.splice(0);

beforeEach(async () => {
  mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: at(12) });
  sent = []; fail = false;
  const lamp = {
    type: 'lamp', name: 'Lamp', fields: [],
    connect(c) {
      ctx = c;
      c.setDevices(Object.entries(LAMPS).map(([nativeId, l]) => ({ nativeId, name: nativeId, kind: 'light', ...l })));
      for (const n of Object.keys(LAMPS)) c.setState(n, { on: false });
      c.ok();
      return { async command(n, set) { if (fail) throw new Error('no'); sent.push([n, set]); }, close() {} };
    },
  };
  const store = { data: emptyData(), save() {} };
  Object.assign(store.data.home, CHICAGO);
  store.data.connections.push({ id: 'c', type: 'lamp', name: 'Lamps', uid: 'c', config: {} });
  hub = new Hub({ store, drivers: { lamp } });
  hub.start();
  const api = createApi(hub, {});
  call = async (name, args, user = owner) => { const r = await api.call(name, args, user); await settle(); return r; };
});
afterEach(async () => { await hub.stop(); mock.timers.reset(); });
const enable = async () => { await call('natural.enable', { on: true }); takes(); };

test('the curve is bright all day and dim at night, and white tones follow the height of the sun', () => {
  const sun = { rise: 434, set: 982 };
  const pct = (h) => Math.round(lightAt(DEFAULTS, sun, h * 60).brightness);
  assert.deepEqual([7.5, 12, 16, 17, 19, 21, 22].map(pct), [100, 100, 100, 84, 42, 15, 7]);
  assert.ok(pct(23.75) <= 1.5);
  assert.equal(Math.round(lightAt(DEFAULTS, sun, 708).ct), 5500);
  assert.equal(lightAt(DEFAULTS, sun, 1200).ct, 2000);
  assert.ok(Math.abs(lightAt(DEFAULTS, sun, 0).brightness - lightAt(DEFAULTS, sun, 1440).brightness) < 1e-9, 'midnight has no jump');
  assert.deepEqual(dayOf({ ...DEFAULTS, earliest: 1080 }, sun), { from: 434, to: 1080, held: true });
  assert.deepEqual(dayOf({ ...DEFAULTS, earliest: 1080 }, { rise: 315, set: 1229 }), { from: 315, to: 1229, held: false });
  assert.equal(dayOf({ ...DEFAULTS, rise: -400 }, sun).from, 60);
});

test('it is off until the owner turns it on, and then every light that can is in one group', async () => {
  assert.equal(hub.snapshot().naturalLight.on, false);
  await call('device.command', { id: id('desk'), set: { on: true } });
  await go(5 * MINUTE);
  assert.deepEqual(takes(), [['desk', { on: true }]]);
  assert.equal(light('desk'), null);
  await assert.rejects(call('natural.enable', { on: true }, member), /Only the owner/);
  await call('natural.enable', { on: true });
  assert.deepEqual(group().deviceIds, ['desk', 'hall', 'spot'].map(id));
  assert.equal(group().name, 'Whole home');
  assert.deepEqual(takes(), [['desk', { brightness: 100, ct: 5490 }]].map(([n, s]) => [n, { ...s, ct: state('desk').ct }]), 'only the light that is on');
  await call('natural.enable', { on: false });
  mock.timers.setTime(at(22));
  await go(MINUTE);
  assert.deepEqual(takes(), []);
});

test('a light comes on the way it should be, and then follows in small steps', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('device.command', { id: id('desk'), set: { on: true } });
  assert.deepEqual(takes(), [['desk', { on: true, brightness: 42, ct: 2000 }]]);
  let last = 42;
  for (let i = 0; i < 180; i++) {
    await go(MINUTE);
    for (const [n, set] of takes()) {
      assert.equal(n, 'desk');
      assert.ok(!('on' in set), 'never turns a light on');
      assert.ok(last - set.brightness >= 2 && last - set.brightness <= 3);
      last = set.brightness;
    }
  }
  assert.ok(last <= 9 && last >= 7);
  await call('device.command', { id: id('desk'), set: { on: false } });
  takes();
  await go(5 * MINUTE);
  assert.deepEqual(takes(), [], 'a light that is off stays off');
});

test('a change by hand holds only what was changed, for ten minutes from the last change', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('device.command', { id: id('desk'), set: { on: true } });
  await call('device.command', { id: id('desk'), set: { brightness: 90 } }, member);
  assert.equal(light('desk').held, Date.now() + 10 * MINUTE);
  await go(6 * MINUTE);
  await call('device.command', { id: id('desk'), set: { brightness: 80 } });
  takes();
  await go(9 * MINUTE);
  assert.deepEqual(takes(), []);
  await go(2 * MINUTE);
  assert.equal(takes().length, 1);
  assert.equal(light('desk').held, null);
  assert.ok(state('desk').brightness < 42);
  // Turning it off and on starts over.
  await call('device.command', { id: id('desk'), set: { ct: 5000 } });
  await call('device.command', { id: id('desk'), set: { on: false } });
  takes();
  await call('device.command', { id: id('desk'), set: { on: true } });
  assert.equal(takes()[0][1].ct, 2000);
  assert.equal(light('desk').held, null);
});

test('coming on at a brightness keeps that, with the white tone of the day', async () => {
  await enable();
  mock.timers.setTime(at(21));
  await call('device.command', { id: id('desk'), set: { brightness: 70 } });
  assert.deepEqual(takes(), [['desk', { on: true, brightness: 70, ct: 2000 }]]);
  await call('device.command', { id: id('desk'), set: { color: { h: 10, s: 80 } } });
  assert.deepEqual(Object.keys(hub.data.naturalLight.holds[id('desk')]).sort(), ['brightness', 'ct']);
  await call('natural.follow', { id: id('desk') }, member);
  assert.equal(light('desk').held, null);
  assert.equal(takes().at(-1)[1].brightness, 15);
});

test('a hold can last until the light goes off, and what a scene sets always does, until morning at the latest', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('natural.save', { ...group(), hold: 0 });
  await call('device.command', { id: id('desk'), set: { brightness: 90 } });
  await call('natural.save', { ...group(), hold: 10 });
  const scene = await call('scene.save', { name: 'Reading', items: [{ deviceId: id('spot'), set: { on: true, brightness: 65 } }] });
  await call('scene.run', { id: scene.id });
  takes();
  await go(4 * 60 * MINUTE);
  assert.deepEqual(takes(), []);
  mock.timers.setTime(at(24 + 7, 30));
  await go(MINUTE);
  assert.deepEqual([state('desk').brightness, state('spot').brightness], [100, 100]);
});

test('a wall switch, a dimmer on the wall and another app are noticed', async () => {
  await enable();
  mock.timers.setTime(at(21));
  say('hall', { on: true, brightness: 100 });
  await settle();
  assert.deepEqual(takes(), [['hall', { brightness: 15 }]]);
  // The lamp doesn't go below 18%, and says so. That isn't someone changing it.
  await go(3000); say('hall', { on: true, brightness: 18 });
  await go(30_000); say('hall', { on: true, brightness: 18 });
  assert.equal(light('hall').held, null);
  await go(20_000); say('hall', { on: true, brightness: 60 });
  assert.equal(light('hall').held, Date.now() + 10 * MINUTE);
  takes();
  await go(5 * MINUTE);
  assert.deepEqual(takes(), []);
  // A color chosen in the brand's own app.
  await call('device.command', { id: id('desk'), set: { on: true } });
  await go(2 * MINUTE); say('desk', { color: { h: 0, s: 100 }, colorMode: 'color' });
  assert.ok(light('desk').held);
});

test('what a device said late does not count as a change, and an old “on” does not undo an “off”', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('device.command', { id: id('desk'), set: { on: true } });
  await go(12_000);
  say('desk', { on: true, brightness: 30 }); // from before it came on
  await go(12_000);
  say('desk', { on: true, brightness: 42 });
  assert.equal(light('desk').held, null);
  await call('device.command', { id: id('desk'), set: { on: false } });
  takes();
  say('desk', { on: true });
  await settle();
  assert.deepEqual(takes(), []);
  say('desk', { on: false });
  await go(MINUTE);
  assert.deepEqual(takes(), []);
});

test('a lamp that had no power follows again when it is back', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('device.command', { id: id('hall'), set: { brightness: 90 } });
  ctx.setOnline('hall', false);
  await go(MINUTE);
  ctx.setOnline('hall', true);
  await settle();
  assert.ok(light('hall').held, 'a short gap in the Wi-Fi changes nothing');
  ctx.setOnline('hall', false);
  await go(8 * MINUTE);
  takes();
  mock.timers.setTime(at(20));
  ctx.setOnline('hall', true);
  await settle();
  assert.deepEqual(takes().map(([n]) => n), ['hall']);
  assert.equal(light('hall').held, null);
});

test('a command that fails leaves nothing behind, and a step that fails is tried again', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('device.command', { id: id('hall'), set: { on: true } });
  fail = true;
  await assert.rejects(call('device.command', { id: id('hall'), set: { brightness: 90 } }), /didn't respond/);
  assert.equal(light('hall').held, null);
  assert.equal(state('hall').brightness, 42);
  mock.timers.setTime(at(20));
  await go(15_000);
  fail = false;
  takes();
  await go(15_000);
  assert.deepEqual(takes(), [['hall', { brightness: 27 }]]);
});

test('sleep makes a group dim and warm without turning anything on, until morning', async () => {
  await enable();
  mock.timers.setTime(at(19));
  await call('natural.save', { ...group(), min: 5 });
  await call('device.command', { id: id('desk'), set: { color: { h: 10, s: 80 } } });
  takes();
  await call('natural.sleep', { id: group().id, on: true }, member);
  assert.deepEqual(takes(), [['desk', { brightness: 5, ct: 2000 }]]);
  assert.equal(light('desk').asleep, true);
  await call('device.command', { id: id('spot'), set: { on: true } });
  assert.deepEqual(takes(), [['spot', { on: true, brightness: 5, ct: 2700 }]]);
  mock.timers.setTime(at(24 + 7, 13)); await go(15_000);
  assert.deepEqual(takes(), []);
  mock.timers.setTime(at(24 + 7, 16)); await go(15_000);
  assert.equal(light('desk').asleep, false);
  assert.equal(state('desk').brightness, 100);
  await call('natural.sleep', { id: group().id, on: true });
  await call('natural.sleep', { id: group().id, on: false });
  assert.equal(state('spot').brightness, 100);
});

test('a light is in one group, and only lights that can follow are in any', async () => {
  await enable();
  await call('natural.save', { name: 'Kitchen', max: 80, deviceIds: [id('spot')] });
  const [whole, kitchen] = hub.data.naturalLight.groups;
  assert.deepEqual([whole.deviceIds, kitchen.deviceIds], [[id('desk'), id('hall')], [id('spot')]]);
  await call('device.command', { id: id('spot'), set: { on: true } });
  assert.equal(takes()[0][1].brightness, 80);
  await assert.rejects(call('natural.save', { ...kitchen, deviceIds: [id('plug')] }), /can’t dim or change its white tone/);
  await assert.rejects(call('natural.save', { ...kitchen, name: 'whole home' }), /already have a group/);
  await assert.rejects(call('natural.save', { ...kitchen, min: 90 }), /dimmest can’t be brighter/);
  await assert.rejects(call('natural.save', { ...kitchen, warm: 6000 }), /warmest can’t be cooler/);
  await assert.rejects(call('natural.save', { ...kitchen, deviceIds: [] }), /at least one light/);
  await assert.rejects(call('natural.save', kitchen, member), /Only the owner/);
  hub.dropDevice(id('spot'));
  assert.deepEqual(kitchen.deviceIds, []);
});

test('a light that shows a color when it joins keeps it', async () => {
  say('desk', { on: true, color: { h: 0, s: 100 }, colorMode: 'color', brightness: 50 });
  await call('natural.enable', { on: true });
  assert.deepEqual(takes(), []);
  assert.ok(light('desk').held);
});

test('sleep is a step of an automation and an item on a page, and a group in use stays', async () => {
  await enable();
  const g = group();
  const rule = await call('automation.save', { name: 'Bedtime', trigger: { type: 'time', at: '22:00' }, actions: [{ type: 'sleep', groupId: g.id, on: true }] });
  await call('automation.run', { id: rule.id });
  assert.equal(hub.snapshot().naturalLight.groups[0].asleep > Date.now(), true);
  await assert.rejects(call('natural.delete', { id: g.id }), /"Bedtime" uses this group/);
  await call('automation.delete', { id: rule.id });
  await call('favorites.save', { items: [{ type: 'sleep', groupId: g.id }] });
  assert.equal(hub.snapshot().favorites.length, 1);
  await call('natural.enable', { on: false });
  assert.equal(hub.snapshot().favorites.length, 0, 'hidden while it is off');
  await assert.rejects(call('natural.sleep', { id: g.id, on: true }), /is off/);
  await call('natural.enable', { on: true });
  assert.equal(hub.snapshot().favorites.length, 1);
  await call('natural.delete', { id: g.id });
  assert.deepEqual([hub.data.favorites, hub.data.naturalLight.groups], [[], []]);
});

test('without a town it goes by the same day as everything else', async () => {
  hub.data.home.lat = null;
  await enable();
  mock.timers.setTime(at(18));
  await call('device.command', { id: id('hall'), set: { on: true } });
  assert.equal(takes()[0][1].brightness, 100);
});
