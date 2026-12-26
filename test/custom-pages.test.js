import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { isLit } = await import('../web/src/lit.js');
const open = [];
after(async () => { for (const c of open) await c(); });
const PNG = `data:image/png;base64,iVBORw0KGgo${'A'.repeat(40)}`;

async function makeHome() {
  const web = [];
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers, web: async (step) => { web.push(step.url); } });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  const [owner, member] = [{ id: 'o', name: 'Alex', role: 'owner' }, { id: 'm', name: 'Sam', role: 'member' }];
  const call = (name, args, user = owner) => api.call(name, args, user);
  await hub.addConnection('demo', {});
  const dev = (n) => hub.devices().find((d) => d.nativeId === n);
  const does = (n, set) => ({ type: 'device', deviceId: dev(n).id, set });
  const page = await call('custom.save', { name: 'Party', icon: 'party' });
  const items = () => hub.snapshot().customPages[0].items;
  const put = (...list) => call('custom.items', { id: page.id, items: list });
  return { hub, call, dev, does, page, items, put, member, web };
}
const button = (name, steps, extra) => ({ id: name.replace(/\W/g, ''), type: 'button', name, steps, ...extra });

test('A page of your own starts blank, and only the owner changes it', async () => {
  const { hub, call, page, items, put, does, dev, member } = await makeHome();
  assert.deepEqual(items(), []);
  await assert.rejects(call('custom.save', { name: ' ' }), /name/);
  for (const [name, args] of [['custom.save', { name: 'Mine' }], ['custom.items', { id: page.id, items: [] }], ['custom.delete', { id: page.id }], ['icon.save', { image: PNG }]]) await assert.rejects(call(name, args, member), /Only the owner/);
  await put(button('Lamp', [does('ceiling', { on: true })], { icon: 'lamp', tone: 'blue', small: true, sneaky: 1 }), { id: 'b', type: 'device', deviceId: dev('kitchentv').id, show: 'power' });
  assert.deepEqual(items()[0], { id: 'Lamp', type: 'button', wide: false, name: 'Lamp', steps: [does('ceiling', { on: true })], small: true, icon: 'lamp', tone: 'blue', lit: '' });
  assert.equal(items().length, 2, 'devices of every room fit on it');
  await call('custom.save', { id: page.id, name: 'Party time', icon: 'star' });
  assert.equal(items().length, 2, 'a new name leaves the page as it is');
  await call('custom.delete', { id: page.id });
  assert.deepEqual(hub.snapshot().customPages, []);
});

test('Everyone can press a button, which does its steps in order', async () => {
  const { hub, call, page, put, does, dev, member, web } = await makeHome();
  await hub.command(dev('ceiling').id, { on: false });
  await put(button('Go', [does('ceiling', { on: true }), { type: 'web', method: 'GET', url: 'http://192.168.1.20/on' }]));
  await call('page.press', { page: `custom:${page.id}`, id: 'Go' }, member);
  assert.equal(dev('ceiling').state.on, true);
  assert.deepEqual(web, ['http://192.168.1.20/on']);
  await assert.rejects(call('page.press', { page: `custom:${page.id}`, id: 'nope' }, member), /removed/);
});

test('A button can’t unlock a door, and members can’t make one', async () => {
  const { call, dev, does, put, member } = await makeHome();
  await assert.rejects(put(button('In', [does('lock', { locked: false })])), /unlock/);
  await assert.rejects(put(button('In', [does('garage', { move: 'open' })])), /by hand/);
  await assert.rejects(put(button('In', [])), /Choose what/);
  const room = await call('room.save', { name: 'Den' });
  const a = await call('activity.save', { name: 'Alarm', roomId: room.id, subsystem: true, steps: [] });
  await assert.rejects(call('page.save', { page: `activity:${a.id}`, items: [button('Go', [does('ceiling', { on: true })])] }, member), /Only the owner/);
  await call('device.update', { id: dev('ceiling').id, roomId: room.id });
  await call('activity.items', { id: a.id, items: [button('Go', [does('ceiling', { on: true })])] });
  await call('page.press', { page: `activity:${a.id}`, id: 'Go' }, member);
});

test('Removed devices and scenes don’t leave broken buttons', async () => {
  const { hub, call, dev, does, items, put } = await makeHome();
  const scene = await call('scene.save', { name: 'Cozy', deviceIds: [dev('ceiling').id] });
  await put(button('Scene', [{ type: 'scene', sceneId: scene.id }]), button('Lamp', [does('ceiling', { on: true })]), button('Web', [{ type: 'web', method: 'GET', url: 'http://192.168.1.20/' }], { lit: dev('door').id }));
  await assert.rejects(call('scene.delete', { id: scene.id }), /"Party" uses this scene/);
  assert.equal(items()[2].lit, dev('door').id);
  await call('connection.remove', { id: hub.data.connections[0].id });
  assert.deepEqual(items().map((i) => [i.name, i.lit]), [['Scene', ''], ['Web', '']]);
});

test('An icon of your own is kept as long as something uses it', async () => {
  const { hub, call, page, member } = await makeHome();
  for (const image of ['', 'data:image/svg+xml;base64,PHN2Zz4=', `data:image/png;base64,iVBORw0KGgo"><script>`, PNG + 'A'.repeat(130_000)]) await assert.rejects(call('icon.save', { image }), /can’t be used/);
  const [a, b] = [await call('icon.save', { image: PNG }), await call('icon.save', { image: PNG })];
  assert.equal((await call('custom.save', { id: page.id, name: 'Party', icon: `tint:${a.id}` })).icon, `tint:${a.id}`);
  assert.equal((await call('custom.save', { name: 'Other', icon: 'own:gone' })).icon, 'sparkles');
  assert.equal((await call('icon.get', { id: a.id }, member)).image, PNG);
  assert.equal((await call('icon.get', { id: 'constructor' }, member)).image, '');
  assert.ok(!JSON.stringify(hub.snapshot()).includes('iVBOR'), 'pictures aren’t sent along with every change');
  for (const i of Object.values(hub.data.icons)) i.added = 0;
  const c = await call('icon.save', { image: PNG });
  assert.deepEqual(Object.keys(hub.data.icons).sort(), [a.id, c.id].sort(), `${b.id} was never used`);
});

test('A button lights up when the home is the way it makes it, or with a sensor', () => {
  const tv = (state, online = true) => ({ id: 'tv', kind: 'tv', caps: ['on', 'source'], meta: {}, online, state });
  const zone = (contact) => ({ id: 'zone', kind: 'sensor', caps: [], meta: {}, online: true, state: { contact } });
  const steps = [{ type: 'device', deviceId: 'tv', set: { on: true } }, { type: 'device', deviceId: 'tv', set: { source: 'a' } }];
  assert.equal(isLit({ steps, lit: '' }, [tv({ on: true, source: 'a' })]), true);
  assert.equal(isLit({ steps, lit: '' }, [tv({ on: true, source: 'b' })]), false);
  assert.equal(isLit({ steps, lit: '' }, [tv({ on: true, source: 'a' }, false)]), false);
  assert.equal(isLit({ steps: [{ type: 'device', deviceId: 'tv', set: { on: false } }], lit: '' }, [tv({ on: false })]), false, 'being off isn’t a light');
  assert.equal(isLit({ steps, lit: 'zone' }, [tv({}), zone(false)]), true);
  assert.equal(isLit({ steps, lit: 'zone' }, [tv({ on: true, source: 'a' }), zone(true)]), false);
  assert.equal(isLit({ steps, lit: 'never' }, [tv({ on: true, source: 'a' })]), false);
});
