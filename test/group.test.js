import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hub, emptyData } from '../server/core/hub.js';
import demo from '../server/drivers/demo.js';

test('house-wide shades, locks and music', async () => {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers: { demo } });
  await hub.addConnection('demo', {});
  const id = (n) => hub.devices().find((d) => d.nativeId === n).id;
  const state = (n) => hub.device(id(n)).state;
  await hub.command(id('lock'), { locked: false });
  await hub.group({ target: 'locks', on: false });
  assert.equal(state('lock').locked, true, 'the locks button can only ever lock');
  await hub.group({ target: 'shades', on: true });
  assert.equal(state('blinds').position, 100);
  await hub.group({ target: 'music', on: true });
  assert.equal(state('speaker').playback, 'paused');
  await assert.rejects(hub.group({ target: 'constructor', on: true }), /all at once/);
  await hub.stop();
});
