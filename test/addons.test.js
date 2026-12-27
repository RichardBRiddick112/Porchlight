// Installing add-ons: the helper that talks to Docker, and what the app may ask of it.
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { createHelper } from '../server/addon-helper.js';
import { createKeeper, meter } from '../server/lib/addon-keeper.js';
import { createAddons } from '../server/lib/addons.js';
import { createDocker } from '../server/lib/docker.js';

const open = [];
after(() => { for (const s of open) { s.closeAllConnections(); s.close(); } });
const listen = async (server) => { const path = join(mkdtempSync(join(tmpdir(), 'pl-')), 's.sock'); await new Promise((r) => { server.listen(path, r); }); open.push(server); return path; };

/** Docker, with the app and its helper running in it. It keeps containers and images the way the real one does. */
async function fakeDocker({ hostNetwork = false } = {}) {
  const s = { containers: new Map(), images: new Map(), latest: 'v1', network: 'net-1', broken: '', full: false, asked: [] };
  const labels = (service) => ({ 'com.docker.compose.project': 'home', 'com.docker.compose.service': service });
  s.containers.set('porchlight', { Id: 'app', Config: { Labels: labels('porchlight') }, HostConfig: { NetworkMode: hostNetwork ? 'host' : 'home_default' }, NetworkSettings: { Networks: { home_default: {} } }, State: { Running: true } });
  s.containers.set('helper', { Id: 'helper', Config: { Labels: labels('addons') }, HostConfig: { NetworkMode: 'none' }, NetworkSettings: { Networks: { none: {} } }, State: { Running: true } });
  const get = (name) => s.containers.get(name) ?? [...s.containers.values()].find((c) => c.Id === name);
  const answer = (method, path, query, body) => {
    const [, kind, name, verb] = path.split('/').map(decodeURIComponent);
    if (kind === 'networks') return [200, { Id: s.network }];
    if (kind === 'distribution') return [200, { Descriptor: { digest: `sha256:${s.latest}` } }];
    if (path === '/containers/json') { const { label } = JSON.parse(query.get('filters')); return [200, [...s.containers.values()].filter((c) => label.every((l) => { const [k, v] = l.split('='); return c.Config.Labels?.[k] === v; })).map(({ Id }) => ({ Id }))]; }
    if (path === '/containers/create') {
      if (s.broken) return [500, { message: s.broken }];
      if (s.containers.has(query.get('name'))) return [409, { message: 'name in use' }];
      s.containers.set(query.get('name'), { Id: `c-${s.asked.length}`, Image: `id-${s.latest}`, Config: { Labels: body.Labels, Entrypoint: body.Entrypoint, Cmd: body.Cmd }, HostConfig: body.HostConfig, State: { Running: false } });
      return [201, {}];
    }
    if (kind === 'images' && method === 'DELETE') { const id = name.replace(/^esphome\/esphome:latest$/, `id-${s.latest}`); if ([...s.containers.values()].some((c) => c.Image === id)) return [409, { message: 'in use' }]; s.images.delete(id); return [200, []]; }
    if (kind === 'images') return s.images.has(name) ? [200, s.images.get(name)] : [404, { message: 'no such image' }];
    const c = get(name);
    if (!c) return [404, { message: 'no such container' }];
    if (method === 'DELETE') s.containers.delete(name);
    else if (verb === 'start') c.State = { Running: true };
    else if (verb === 'stop') c.State = { Running: false };
    else if (verb === 'rename') { s.containers.delete(name); s.containers.set(query.get('name'), c); }
    return [200, verb === 'json' ? c : null];
  };
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const t of req) text += t;
    const { pathname, searchParams } = new URL(req.url, 'http://docker');
    if (req.method !== 'GET') s.asked.push(`${req.method} ${pathname}`);
    if (pathname === '/images/create') {
      const say = (l) => res.write(`${JSON.stringify(l)}\r\n`);
      say({ status: 'Downloading', id: 'aaaaaaaaaaaa', progressDetail: { current: 50, total: 100 } });
      if (s.full) say({ error: 'write /var/lib/x: no space left on device' }); else s.images.set(`id-${s.latest}`, { RepoDigests: [`esphome/esphome@sha256:${s.latest}`], Config: { Labels: { 'org.opencontainers.image.version': s.latest } } });
      res.end();
      return;
    }
    const [status, body] = answer(req.method, pathname, searchParams, text && JSON.parse(text));
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(body === null ? '' : JSON.stringify(body));
  });
  s.path = await listen(server);
  s.mine = () => s.containers.get('porchlight-esphome');
  return s;
}
async function home(options, env) {
  const docker = await fakeDocker(options);
  const make = () => createKeeper(createDocker(docker.path), { self: 'helper', env });
  const keeper = make();
  const run = async (action, k = keeper) => { assert.equal(k.act('esphome', action), true); await k.done('esphome'); return (await k.list())[0]; };
  return { docker, keeper, make, run };
}

test('add-ons: installed next to the app, stopped, and removed without losing anything', async () => {
  const { docker, keeper, run } = await home({}, { ESPHOME_USB: '/dev/ttyUSB0' });
  assert.equal((await keeper.list())[0].state, 'absent');
  const a = await run('install');
  assert.deepEqual([a.state, a.version, a.url, a.problem, a.doing], ['running', 'v1', 'http://porchlight-esphome:6052', '', '']);
  const { HostConfig } = docker.mine();
  assert.deepEqual([HostConfig.NetworkMode, HostConfig.PortBindings, HostConfig.Mounts[0].Source, HostConfig.RestartPolicy.Name, HostConfig.Devices[0].PathOnHost], ['home_default', undefined, 'porchlight-esphome', 'unless-stopped', '/dev/ttyUSB0']);
  assert.deepEqual([(await run('stop')).state, (await run('start')).state], ['stopped', 'running']);
  assert.equal((await run('remove')).state, 'absent');
  assert.equal(docker.images.size, 0);
  assert.ok(!docker.asked.some((x) => /volumes/.test(x)), 'what people made stays');
  assert.deepEqual([...docker.containers.keys()], ['porchlight', 'helper']);
});

test('add-ons: an update replaces the container, and the old one comes back when that fails', async () => {
  const { docker, run, make } = await home();
  await run('install');
  docker.latest = 'v2';
  const later = make(); // the helper looks for a new version every few hours, and when it starts
  await later.list();
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal((await later.list())[0].update, true);
  docker.broken = 'something odd';
  const failed = await run('update', later);
  assert.deepEqual([failed.state, failed.version, failed.problem], ['running', 'v1', 'Docker says: something odd']);
  docker.broken = '';
  const good = await run('update', later);
  assert.deepEqual([good.state, good.version, good.update, good.problem], ['running', 'v2', false, '']);
  assert.deepEqual([[...docker.images.keys()], [...docker.containers.keys()]], [['id-v2'], ['porchlight', 'helper', 'porchlight-esphome']]);
});

test('add-ons: a full disk is explained, and somebody else’s container is left alone', async () => {
  const { docker, run } = await home();
  docker.full = true;
  assert.match((await run('install')).problem, /no room left/);
  docker.full = false;
  docker.containers.set('porchlight-esphome', { Id: 'other', Config: { Labels: {} }, State: { Running: true } });
  for (const action of ['install', 'update', 'stop', 'remove']) assert.match((await run(action)).problem, /another container with the name/, action);
  assert.equal(docker.mine().Id, 'other');
  assert.equal(docker.mine().State.Running, true);
});

test('add-ons: they follow the app to another network, and stay on this computer', async () => {
  const { docker, keeper, run } = await home();
  await run('install');
  const before = docker.mine().Id;
  await keeper.settle();
  assert.equal(docker.mine().Id, before, 'nothing changed');
  docker.network = 'net-2';
  await keeper.settle();
  assert.deepEqual([docker.mine().Id === before, docker.mine().Config.Labels['porchlight.network'], docker.mine().State.Running], [false, 'net-2', true]);
  const direct = await home({ hostNetwork: true });
  assert.equal((await direct.run('install')).url, 'http://127.0.0.1:6052');
  assert.deepEqual(direct.docker.mine().HostConfig.PortBindings, { '6052/tcp': [{ HostIp: '127.0.0.1', HostPort: '6052' }] });
});

test('add-ons: the app can only ask for what’s in the list', async () => {
  const { docker, keeper } = await home();
  const addons = createAddons(await listen(createHelper(keeper)));
  await addons.act({ id: 'esphome', action: 'install' });
  await keeper.done('esphome');
  const { helper, addons: [a] } = await addons.list();
  assert.deepEqual([helper, a.state, await addons.url('esphome'), await addons.url('other')], [true, 'running', 'http://porchlight-esphome:6052', '']);
  const count = docker.asked.length;
  for (const [id, action] of [['nginx', 'install'], ['esphome', 'constructor'], ['constructor', 'install'], ['../esphome', 'stop'], [undefined, undefined]]) await assert.rejects(addons.act({ id, action }), /isn’t answering/);
  assert.equal(docker.asked.length, count);
  const alone = createAddons('/nowhere/addons.sock');
  assert.deepEqual([await alone.list(), await alone.url('esphome')], [{ helper: false, addons: [] }, '']);
});

test('add-ons: Eufy starts with Porchlight’s own script, and is made again when that changed', async () => {
  const { docker, keeper } = await home();
  keeper.act('eufy', 'install');
  await keeper.done('eufy');
  const it = () => docker.containers.get('porchlight-eufy');
  assert.equal((await keeper.list()).find((a) => a.id === 'eufy').url, 'http://porchlight-eufy:3000');
  assert.deepEqual([it().Config.Entrypoint, it().Config.Cmd.slice(0, 2), it().HostConfig.Mounts[0].Target], [['node'], ['--input-type=module', '--eval'], '/data']);
  const before = it().Id;
  await keeper.settle();
  assert.equal(it().Id, before, 'nothing changed');
  it().Config.Labels['porchlight.start'] = 'older';
  await keeper.settle();
  assert.notEqual(it().Id, before);
});

test('add-ons: how far a download is', () => {
  const far = meter();
  const layer = (id, status, current, total) => far({ id: id.repeat(12), status, progressDetail: { current, total } });
  assert.equal(far({ status: 'Pulling from esphome/esphome', id: 'latest' }), 0);
  assert.equal(layer('a', 'Downloading', 50, 100), 40);
  assert.equal(layer('b', 'Downloading', 0, 300), 40, 'never back');
  layer('a', 'Pull complete');
  assert.equal(layer('b', 'Download complete'), 85);
  assert.equal(layer('b', 'Pull complete'), 99, 'done only when Docker says so');
});
