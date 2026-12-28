// The search for devices, on this computer's own addresses (127.0.0.x), with a network that sometimes misses a knock.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import http from 'node:http';

const { drivers } = await import('./helpers.js');
const { emptyData } = await import('../server/core/hub.js');
const { createDiscovery } = await import('../server/discovery.js');
const { knock } = await import('../server/lib/net.js');
const { best } = await import('../server/discovery.js');

const open = [];
after(() => { for (const c of open) { c.closeAllConnections(); c.close(); } });
/** A Roku at one address. */
async function roku(host, { serial, tv = false, slow = 0 }) {
  let asked = 0;
  const server = http.createServer((req, res) => {
    if (asked++ < slow) return void req.socket.destroy();
    res.end(`<device-info><serial-number>${serial}</serial-number><user-device-name>${serial}</user-device-name><is-tv>${tv}</is-tv></device-info>`);
  });
  await new Promise((r) => { server.listen(8060, host, r); });
  open.push(server);
}
function setup(things, { missed = 0, type = ['roku', 'cast', 'hue'] } = {}) {
  const data = { ...emptyData() };
  const hub = { data, drivers: Object.fromEntries(type.map((t) => [t, drivers[t]])), store: { saved: 0, save() { this.saved += 1; } } };
  const tries = new Map();
  const knocks = [];
  // Only the addresses in `things` exist; the rest stays silent, without waiting for it.
  const fake = async (host, port, timeout) => {
    knocks.push([host, port]);
    if (!things.includes(host)) return 'silent';
    const n = tries.get(`${host}:${port}`) ?? 0;
    tries.set(`${host}:${port}`, n + 1);
    return n < missed ? 'silent' : knock(host, port, timeout);
  };
  return { hub, knocks, search: createDiscovery(hub, { knock: fake }) };
}

test('finds devices that miss a knock or the first question, and says whether it is a TV or a streamer', async () => {
  await roku('127.0.0.40', { serial: 'ULTRA', slow: 1 });
  await roku('127.0.0.41', { serial: 'DEN', tv: true });
  const { search } = setup(['127.0.0.40', '127.0.0.41', '127.0.0.42'], { missed: 1, type: ['roku'] });
  const { found } = await search.discover({ network: '127.0.0' });
  assert.deepEqual(found.map((f) => [f.name, f.category, f.config.host]), [['DEN', 'tv', '127.0.0.41'], ['ULTRA', 'streamers', '127.0.0.40']]);
});

test('an address someone types is looked at by itself', async () => {
  const { hub, search, knocks } = setup(['127.0.0.40', '127.0.0.42']);
  const hit = await search.discover({ network: ' 127.0.0.40 ' });
  assert.deepEqual([hit.found.map((f) => f.type), hit.device], [['roku'], { host: '127.0.0.40', state: 'found' }]);
  assert.ok(knocks.every(([h]) => h === '127.0.0.40'), 'no need to look any further');
  assert.equal(hub.data.home.network, '127.0.0');
  assert.deepEqual((await search.discover({ network: '127.0.0.42' })).device, { host: '127.0.0.42', state: 'unknown' });
  const wrong = await search.discover({ network: '127.0.0.99' });
  assert.deepEqual([wrong.device.state, wrong.found.length], ['silent', 1], 'the rest is still looked through');
});

test('a mistyped network isn’t remembered, and the one that is doesn’t hide the others', async () => {
  const { hub, search } = setup(['127.0.0.40']);
  hub.data.home.network = '127.0.0';
  await search.discover({ network: '10.99.99.5' });
  assert.equal(hub.data.home.network, '127.0.0');
  hub.data.connections.push({ type: 'hue', config: { host: '10.88.88.4' } });
  const { networks, found } = await search.discover({});
  assert.equal(networks[0], '127.0.0');
  assert.ok(networks.includes('10.88.88'));
  assert.equal(found.length, 1);
});

test('one box that answers in several ways is shown once', () => {
  const as = (...list) => best(list.map(([type, category]) => ({ type, category }))).map((f) => f.type);
  assert.deepEqual(as(['roku', 'streamers'], ['cast', 'streamers']), ['roku']);
  assert.deepEqual(as(['androidtv', 'tv'], ['cast', 'streamers']), ['androidtv']);
  assert.deepEqual(as(['philips-tv', 'tv'], ['androidtv', 'tv'], ['cast', 'streamers']), ['philips-tv']);
  assert.deepEqual(as(['onvif', 'cameras'], ['reolink', 'cameras']), ['reolink']);
  assert.deepEqual(as(['cast', 'media']), ['cast']);
});
