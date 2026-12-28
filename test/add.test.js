// Finding the right brand when adding a device.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { KINDS, brandsFor, searchBrands } from '../web/src/add-kinds.js';

const files = readdirSync(new URL('../integrations', import.meta.url)).filter((f) => f.endsWith('.js') && !f.startsWith('_'));
const types = (await Promise.all(files.map((f) => import(`../integrations/${f}`)))).map((m) => m.default).filter((d) => !d.service); // online services are in Settings
const kind = (id) => KINDS.find((k) => k.id === id);
const typesFor = (id) => brandsFor(kind(id), types).map((t) => t.type);

test('every brand can be found under a kind of device', () => {
  const reachable = new Set(KINDS.flatMap((k) => brandsFor(k, types).map((t) => t.type)));
  assert.deepEqual(types.map((t) => t.type).filter((t) => !reachable.has(t)), ['demo'], 'only the demo home has a link of its own');
  for (const k of KINDS) assert.ok(brandsFor(k, types).length, `${k.name} has brands`);
});

test('a brand is offered for everything it does, after the ones that are mostly about it', () => {
  assert.ok(typesFor('lights').indexOf('tplink') > typesFor('lights').indexOf('hue'));
  for (const type of ['lutron', 'bond', 'zigbee']) assert.ok(typesFor('shades').includes(type), type);
  assert.ok(typesFor('sensors').includes('vera'));
  assert.ok(!typesFor('cameras').includes('hue'));
  for (const k of KINDS) { const list = brandsFor(k, types); assert.equal(new Set(list).size, list.length); }
});

test('streamers have a kind of their own, and those that are also something else stay there too', () => {
  for (const type of ['roku', 'appletv', 'cast', 'kodi', 'androidtv']) assert.ok(typesFor('streamers').includes(type), type);
  assert.ok(typesFor('tv').indexOf('roku') > typesFor('tv').indexOf('samsung'), 'TVs with Roku built in');
  for (const type of ['appletv', 'kodi']) assert.ok(!typesFor('tv').includes(type) && !typesFor('media').includes(type), type);
  assert.ok(typesFor('media').includes('cast'), 'Nest speakers');
  assert.ok(searchBrands('video streaming', types).some((t) => t.type === 'roku'));
});

test('search finds a brand by its name or by what it is', () => {
  const find = (q) => searchBrands(q, types).map((t) => t.type);
  assert.equal(find('samsung')[0], 'samsung');
  assert.deepEqual(find('Sono').slice(0, 2).sort(), ['sonoff', 'sonos']);
  assert.ok(find('doorbell').includes('2n'));
  assert.ok(find('marantz').includes('denon'));
  assert.deepEqual(find('  '), []);
  assert.deepEqual(find('nothing like this'), []);
});
