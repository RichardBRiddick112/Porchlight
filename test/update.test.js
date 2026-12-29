// Updating Porchlight itself: which version is the newest, what the app may ask of the helper, and the script that does it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createHelper } from '../server/addon-helper.js';
import { createKeeper } from '../server/lib/addon-keeper.js';
import { createAddons } from '../server/lib/addons.js';
import { createDocker } from '../server/lib/docker.js';
import { changesSince, createReleases, isNewer } from '../server/lib/releases.js';
import { createUpdater, dockerPath, readLog } from '../server/lib/updater.js';

const open = [];
after(() => { for (const s of open) { s.closeAllConnections(); s.close(); } });
const folder = () => mkdtempSync(join(tmpdir(), 'pl-'));
const listen = async (server) => { const path = join(folder(), 's.sock'); await new Promise((r) => { server.listen(path, r); }); open.push(server); return path; };

test('update: a newer version, and what changed since this one', async () => {
  assert.deepEqual([isNewer('1.70.0', '1.69.9'), isNewer('1.9.0', '1.10.0'), isNewer('1.69.0', '1.69.0'), isNewer('2.0.0', '1.99.9')], [true, false, false, true]);
  const titles = ['Two things (and more) (1.71.0) (#31)\n\nDetails (1.80.0)', 'Set up a tool (#30)', 'One thing (1.70.0)', 'An old thing (1.69.0) (#22)'];
  assert.deepEqual(changesSince(titles, '1.69.0'), [{ version: '1.71.0', text: 'Two things (and more)' }, { version: '1.70.0', text: 'One thing' }]);

  let newest = '1.69.0';
  let online = true;
  let direct = ''; // what GitHub says at the address that's never behind, or '' when it had enough of us
  let time = 0;
  const asked = [];
  const get = async (url) => {
    asked.push(url);
    if (!online) throw new Error('no internet');
    if (url.includes('/contents/')) return { ok: Boolean(direct), status: 403, json: async () => ({ version: direct }) };
    if (url.includes('api.github.com')) return { ok: newest !== '1.74.0', status: 403, json: async () => titles.map((message) => ({ commit: { message } })) };
    return { ok: true, json: async () => ({ version: newest }) };
  };
  const releases = createReleases({ version: '1.69.0', get, now: () => time });
  assert.deepEqual(await releases.look(), { version: '1.69.0', newest: '1.69.0', update: false, changes: [], reached: true });
  newest = '1.71.0';
  assert.equal((await releases.look()).update, false, 'not asked again right away');
  time += 6 * 60_000;
  const found = await releases.look();
  assert.deepEqual([found.update, found.newest, found.changes.length], [true, '1.71.0', 2]);
  direct = '1.73.0'; // a moment later, as when someone goes from the list of settings to the page
  assert.equal((await releases.look({ fresh: true })).newest, '1.73.0', 'opening the page finds what came after the one that was waiting');
  direct = '';
  time += 10_000;
  assert.equal((await releases.look({ fresh: true })).newest, '1.73.0', 'the other address is behind, and that doesn’t bring the old one back');
  online = false;
  time += 6 * 60_000;
  assert.deepEqual([(await releases.look()).reached, (await releases.look()).update], [false, true], 'what it knew stays');
  online = true;
  newest = '1.74.0';
  const quiet = await releases.look();
  assert.deepEqual([quiet.newest, quiet.changes], ['1.74.0', []], 'the list of changes is only nice to have');
  assert.ok(asked.every((u) => /^https:\/\/(raw\.githubusercontent|api\.github)\.com\/[^@]*$/.test(u)));
});

test('update: what the updater wrote becomes a sentence', () => {
  assert.equal(readLog('@download\r\n@build\r\n', { running: true }).step, 'build');
  assert.equal(readLog('', { running: true }).step, 'download');
  assert.deepEqual(readLog('@restart\r\n~kept\r\n@done\r\n', { running: false, code: 0 }), { step: '', problem: '', kept: true });
  assert.match(readLog('@build\n!build\nwrite: no space left on device', { running: false, code: 1 }).problem, /no room left/);
  assert.match(readLog('@build\n!build\n!important', { running: false, code: 1 }).problem, /couldn’t be prepared/);
  assert.match(readLog('@build\n', { running: false, code: 137 }).problem, /stopped halfway/);
  assert.equal(dockerPath('C:\\Users\\Dana Smith\\Porchlight\\integrations'), '/run/desktop/mnt/host/c/Users/Dana Smith/Porchlight/integrations');
  assert.equal(dockerPath('/home/dana/porchlight/integrations'), '/home/dana/porchlight/integrations');
});

/** Docker with the app and its helper in it, and only what starting the updater takes. */
async function fakeDocker() {
  const s = { made: null, removed: 0, log: '', running: true, refuse: '', other: null };
  const labels = (service) => ({ 'com.docker.compose.project': 'home', 'com.docker.compose.service': service, 'com.docker.compose.project.config_files': 'C:\\Porchlight\\docker-compose.yml,C:\\Porchlight\\docker-compose.zigbee.yml' });
  const app = { Id: 'app', Image: 'app-1', Config: { Labels: labels('porchlight') }, Mounts: [{ Type: 'volume', Source: '/v', Destination: '/data' }, { Type: 'bind', Source: 'C:\\Porchlight\\integrations', Destination: '/app/integrations' }] };
  const helper = { Id: 'helper', Image: 'helper-1', Config: { Labels: labels('addons') }, Mounts: [{ Type: 'bind', Source: '/run/user/docker.sock', Destination: '/var/run/docker.sock' }] };
  s.app = app;
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const t of req) text += t;
    const path = req.url.split('?')[0];
    const say = (status, body) => res.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body));
    const updater = s.other ?? (s.made && { Config: { Labels: s.made.Labels }, State: { Running: s.running, ExitCode: 0 } });
    if (path === '/containers/json') say(200, [{ Id: 'app' }]);
    else if (path === '/containers/app/json') say(200, app);
    else if (path === '/containers/helper/json') say(200, helper);
    else if (path === '/images/create') say(200, s.refuse ? `${JSON.stringify({ error: s.refuse })}\n` : '');
    else if (path === '/containers/create') { s.made = JSON.parse(text); say(201, {}); }
    else if (path === '/containers/porchlight-updater/start') say(204, '');
    else if (path === '/containers/porchlight-updater/logs') say(200, s.log);
    else if (req.method === 'DELETE') { s.removed += 1; say(204, ''); }
    else if (path === '/containers/porchlight-updater/json' && updater) say(200, updater);
    else say(404, { message: 'no such container' });
  });
  const docker = createDocker(await listen(server));
  const updater = createUpdater(docker, { self: 'helper' });
  const addons = createAddons(await listen(createHelper(createKeeper(docker, { self: 'helper' }), updater)));
  return { s, updater, addons };
}

test('update: the app can only ask for it, and the helper decides everything else', async () => {
  const { s, updater, addons } = await fakeDocker();
  assert.deepEqual(await addons.updating(), { step: '', problem: '', kept: false });
  await addons.update();
  assert.equal((await addons.updating()).step, 'download');
  await updater.done();
  const env = Object.fromEntries(s.made.Env.map((l) => l.split(/=(.*)/s)));
  assert.deepEqual([env.PROJECT, env.FOLDER, env.STARTED, env.APP_IMAGE, env.HELPER_IMAGE], ['home', '/run/desktop/mnt/host/c/Porchlight', 'docker-compose.yml docker-compose.zigbee.yml', 'app-1', 'helper-1']);
  assert.match(env.SOURCE, /^https:\/\/github\.com\/RichardBRiddick112\/Porchlight\//);
  assert.deepEqual(s.made.HostConfig.Mounts.map((m) => [m.Source, m.Target]), [[env.FOLDER, env.FOLDER], ['/run/user/docker.sock', '/var/run/docker.sock']]);
  s.log = '@download\r\n@build\r\n';
  assert.equal((await addons.updating()).step, 'build');
  const { made } = s;
  await addons.update();
  await updater.done();
  assert.equal(s.made, made, 'one at a time');
  s.running = false;
  s.log += '@save\r\n@restart\r\n@done\r\n';
  assert.deepEqual(await addons.updating(), { step: '', problem: '', kept: false });
  await addons.update();
  await updater.done();
  assert.equal(s.removed, 1, 'the one from last time is replaced');
});

test('update: what can go wrong before it starts', async () => {
  const { s, updater, addons } = await fakeDocker();
  const attempt = async () => { await addons.update(); await updater.done(); return (await addons.updating()).problem; };
  s.refuse = 'dial tcp: lookup registry-1.docker.io';
  assert.match(await attempt(), /lookup registry/);
  s.refuse = '';
  s.other = { Config: { Labels: {} }, State: { Running: true } };
  assert.match(await attempt(), /another container with the name/);
  assert.equal(s.removed, 0, 'somebody else’s container is left alone');
  s.other = null;
  s.app.Mounts = [];
  assert.match(await attempt(), /folder on this computer couldn’t be found/);
  assert.equal(await createAddons('/nowhere/addons.sock').updating(), null);
  await assert.rejects(createAddons('/nowhere/addons.sock').update(), /isn’t answering/);
});

// ---- the script itself, with a pretend docker and download ----------------------------------------------------------

const SCRIPT = fileURLToPath(new URL('../server/lib/updater.sh', import.meta.url));
const put = (dir, files) => { for (const [name, text] of Object.entries(files)) { mkdirSync(join(dir, name, '..'), { recursive: true }); writeFileSync(join(dir, name), text); } };
const OLD = '{\n  "name": "porchlight",\n  "version": "1.69.0",\n  "private": true\n}\n';
const COMPOSE = 'services:\n  porchlight:\n    ports:\n      - "8300:8300"\n    volumes:\n      - data:/data\n    restart: always\n    labels:\n      - "one"\n';

/** @param fail what of docker doesn't work: "build", "up" (the first time), "config" */
function run({ home, fail = '', next = {}, own = {}, download = true }) {
  const at = folder();
  const [bin, base, fresh] = ['bin', 'base', 'fresh/Porchlight-main'].map((d) => { mkdirSync(join(at, d), { recursive: true }); return join(at, d); });
  const shipped = { 'package.json': OLD, 'docker-compose.yml': COMPOSE, 'integrations/hue.js': '// hue 1\n', 'integrations/wled.js': '// wled 1\n' };
  put(base, { 'docker-compose.yml': COMPOSE });
  put(home, { ...shipped, ...own });
  put(fresh, { ...shipped, 'package.json': '{"version":"2"}', 'integrations/hue.js': '// hue 2\n', 'integrations/wled.js': '// wled 2\n', 'integrations/new.js': '// new\n', ...next });
  execFileSync('tar', ['-czf', join(at, 'new.tar.gz'), '-C', join(at, 'fresh'), 'Porchlight-main']);
  writeFileSync(join(bin, 'wget'), `#!/bin/sh\n${download ? `cp "${at}/new.tar.gz" "$2"` : 'exit 4'}\n`);
  writeFileSync(join(bin, 'docker'), `#!/bin/sh
echo "$*" >> "${at}/asked"
case "$*" in
  cp*) cp -R "${base}/." "$3" ;;
  *' build') [ "${fail}" != build ] ;;
  *' config -q') [ "${fail}" != config ] ;;
  *' up '*) if [ "${fail}" = up ] && [ ! -f "${at}/tried" ]; then touch "${at}/tried"; exit 1; fi ;;
esac
`);
  for (const f of ['wget', 'docker']) chmodSync(join(bin, f), 0o755);
  const r = spawnSync('sh', [SCRIPT], { encoding: 'utf8', env: { PATH: `${bin}:${process.env.PATH}`, WORK: join(at, 'work'), SOURCE: 'x', PROJECT: 'home', FOLDER: home, STARTED: 'docker-compose.yml', HELPER: 'helper', HELPER_IMAGE: 'h1', APP_IMAGE: 'a1' } });
  const read = (f) => (existsSync(join(home, f)) ? readFileSync(join(home, f), 'utf8') : null);
  return { out: r.stdout, code: r.status, read, asked: existsSync(join(at, 'asked')) ? readFileSync(join(at, 'asked'), 'utf8') : '' };
}
const onUnix = { skip: process.platform === 'win32' && 'the script runs in a Linux container' };

test('update: the app carries untouched copies of how it’s started', () => {
  // Without these an update would put back what someone changed. Copy the file after changing it.
  for (const f of ['docker-compose.yml', 'docker-compose.zigbee.yml']) assert.equal(...['../', '../server/data/shipped/'].map((d) => readFileSync(new URL(d + f, import.meta.url), 'utf8')), f);
});

test('update script: the new version, with what someone added or changed', onUnix, () => {
  const home = join(folder(), 'My Porchlight');
  const { out, code, read, asked } = run({
    home,
    own: { 'docker-compose.yml': COMPOSE.replace('"8300:', '"9000:').replaceAll('\n', '\r\n'), 'integrations/wled.js': '// my wled\n', 'integrations/mine.js': '// mine\n', '.env': 'X=1\n' },
    next: { 'docker-compose.yml': COMPOSE.replace('"one"', '"two"') },
  });
  assert.deepEqual([code, out.split('\n').filter(Boolean)], [0, ['@download', '@build', '@save', '@restart', '@done']]);
  assert.equal(read('docker-compose.yml'), COMPOSE.replace('"8300:', '"9000:').replace('"one"', '"two"'), 'both changes');
  assert.deepEqual(['package.json', 'integrations/hue.js', 'integrations/wled.js', 'integrations/new.js', 'integrations/mine.js', '.env', 'replaced/1.69.0/integrations/wled.js', 'replaced/1.69.0/integrations/mine.js'].map(read),
    ['{"version":"2"}', '// hue 2\n', '// wled 2\n', '// new\n', '// mine\n', 'X=1\n', '// my wled\n', null]);
  assert.match(asked, /compose -p home -f docker-compose.yml up -d --wait/);
});

test('update script: a docker-compose.yml that doesn’t fit together stays as it was', onUnix, () => {
  const mine = COMPOSE.replace('"8300:', '"9000:');
  const theirs = COMPOSE.replace('"8300:', '"8301:');
  for (const [fail, own, next] of [['', mine, theirs], ['config', mine, COMPOSE.replace('"one"', '"two"')]]) {
    const { out, read } = run({ home: join(folder(), 'home'), fail, own: { 'docker-compose.yml': own }, next: { 'docker-compose.yml': next } });
    assert.match(out, /~kept/);
    assert.equal(read('docker-compose.yml'), mine);
    assert.match(read('docker-compose.new.yml'), fail ? /"two"/ : /8301/);
    assert.equal(read('package.json'), '{"version":"2"}');
  }
});

test('update script: when something doesn’t work, the old version is back', onUnix, () => {
  const old = OLD;
  const build = run({ home: join(folder(), 'home'), fail: 'build' });
  assert.deepEqual([build.code, /^!build$/m.test(build.out), build.read('package.json')], [1, true, old]);
  assert.doesNotMatch(build.asked, / up /, 'nothing was started again');
  assert.match(build.asked, /tag porchlight:previous porchlight:latest/);
  const start = run({ home: join(folder(), 'home'), fail: 'up' });
  assert.deepEqual([start.code, /^!start$/m.test(start.out), start.read('package.json'), start.read('integrations/hue.js')], [1, true, old, '// hue 1\n']);
  assert.equal(start.asked.match(/ up /g).length, 2, 'the old one was started again');
  const offline = run({ home: join(folder(), 'home'), download: false });
  assert.deepEqual([/^!download$/m.test(offline.out), offline.asked, offline.read('package.json')], [true, '', old]);
  const git = run({ home: join(folder(), 'home'), own: { '.git/HEAD': 'x' } });
  assert.deepEqual([/^!git$/m.test(git.out), git.read('package.json')], [true, old]);
});
