import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { pagesFor } = await import('../server/core/pages.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
after(async () => { for (const c of open) await c(); });

async function makeHome() {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers, web: async () => {} });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  const [owner, sam, kim] = [{ id: 'o', name: 'Alex', role: 'owner' }, { id: 's', name: 'Sam', role: 'member' }, { id: 'k', name: 'Kim', role: 'member' }];
  hub.data.users.push(owner, sam, kim);
  const call = (name, args, user = owner) => api.call(name, args, user);
  await hub.addConnection('demo', {});
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  const does = (n, set) => ({ type: 'device', deviceId: dev(n).id, set });
  const mine = (user) => pagesFor(hub.data, user).home ?? [];
  const save = (user, ...items) => call('page.save', { page: 'home', items }, user);
  return { hub, call, dev, does, mine, save, owner, sam, kim };
}
const button = (id, steps, extra) => ({ id, type: 'button', name: id, steps, ...extra });

test('The home page starts without buttons, and everyone adds their own favorites', async () => {
  const { hub, call, dev, does, mine, save, owner, sam, kim } = await makeHome();
  assert.deepEqual(hub.snapshot().favorites, []);
  assert.deepEqual(mine(sam), []);
  await save(sam, { id: 'l', type: 'summary', of: 'lights' }, { id: 'x', type: 'summary', of: 'nonsense' }, button('Lamp', [does('ceiling', { on: true })]), { id: 'v', type: 'device', deviceId: dev('kitchentv').id, show: 'power' });
  assert.deepEqual(mine(sam).map((i) => i.id), ['l', 'Lamp', 'v']);
  assert.deepEqual([mine(kim), mine(owner), hub.snapshot().favorites], [[], [], []], 'nobody else sees them');
  await hub.command(dev('ceiling').id, { on: false });
  await call('page.press', { page: 'home', id: 'Lamp' }, sam);
  assert.equal(dev('ceiling').state.on, true);
  await assert.rejects(call('page.press', { page: 'home', id: 'Lamp' }, kim), /removed/, 'a button of someone else');
});

test('Only the owner adds favorites that everyone sees', async () => {
  const { hub, call, dev, does, mine, save, sam, kim } = await makeHome();
  const items = [button('AllOff', [does('ceiling', { on: false })]), { id: 'h', type: 'summary', of: 'security' }];
  await assert.rejects(call('favorites.save', { items }, sam));
  await call('favorites.save', { items });
  await save(sam, { id: 'c', type: 'clock' });
  assert.deepEqual(hub.snapshot().favorites.map((i) => i.id), ['AllOff', 'h']);
  assert.deepEqual(mine(sam).map((i) => i.id), ['c']);
  await hub.command(dev('ceiling').id, { on: true });
  await call('page.press', { page: 'home:all', id: 'AllOff' }, kim);
  assert.equal(dev('ceiling').state.on, false);
});

test('Someone’s own buttons follow the same rules, and web requests are for the owner', async () => {
  const { save, does, owner, sam, mine } = await makeHome();
  const web = { type: 'web', method: 'GET', url: 'http://192.168.1.20/on' };
  await assert.rejects(save(sam, button('Go', [web])), /Only the owner/);
  await assert.rejects(save(sam, button('In', [does('lock', { locked: false })])), /unlock/);
  await assert.rejects(save(owner, button('In', [does('garage', { move: 'open' })])), /by hand/);
  await save(owner, button('Go', [web]));
  assert.equal(mine(owner).length, 1);
});

test('Favorites let go of devices and scenes that are removed', async () => {
  const { hub, call, dev, does, mine, save, sam } = await makeHome();
  const scene = await call('scene.save', { name: 'Cozy', icon: 'moon', items: [{ deviceId: dev('ceiling').id, set: { on: true } }] });
  const id = scene?.id ?? hub.data.scenes[0].id;
  const run = { type: 'scene', sceneId: id };
  await call('favorites.save', { items: [button('Cozy', [run])] });
  await save(sam, button('Mine', [run]), button('Both', [run, does('ceiling', { on: true })]));
  await assert.rejects(call('scene.delete', { id }), /on the home page/);
  await call('favorites.save', { items: [] });
  await call('scene.delete', { id });
  assert.deepEqual(mine(sam).map((i) => i.steps.length), [1], 'a favorite of someone else is no reason to keep it');
  await call('favorites.save', { items: [button('Lamp', [does('ceiling', { on: true })])] });
  hub.activities.forget(dev('ceiling').id);
  assert.deepEqual([mine(sam), hub.data.favorites], [[], []]);
});
