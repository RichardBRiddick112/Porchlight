// Finds devices by knocking on the ports they're known to use, one address at a time.
// Unlike broadcast-based discovery this also works from inside Docker on Windows and Mac.
import { networkInterfaces } from 'node:os';
import { UserError } from './core/errors.js';
import { isPrivate, knock as knockOn, request } from './lib/net.js';

// Docker Desktop carries every knock to the network itself, and gets slow and forgetful with more at once.
const PARALLEL = 140;
// Almost everything reacts to one of these, if only by saying that nobody's in. Those addresses get all the attention first.
const FIRST = [80, 443, 8060, 8009, 7000];
const SCREENS = ['tv', 'streamers'];
// The first three numbers most home routers use, commonest first.
const USUAL = ['192.168.1', '192.168.0', '10.0.0', '192.168.86', '192.168.68', '192.168.50', '192.168.4', '192.168.2', '192.168.10', '192.168.178', '10.0.1', '10.1.1', '192.168.8', '192.168.100', '192.168.29', '192.168.3', '172.16.0'];

const prefix = (ip) => ip.split('.').slice(0, 3).join('.');

export function cleanNetwork(value) {
  const t = String(value ?? '').trim();
  if (!t) return '';
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})(\.(\d{1,3}|x|\*))?(\/\d+)?$/i.exec(t);
  const p = m && `${+m[1]}.${+m[2]}.${+m[3]}`;
  if (!p || !isPrivate(`${p}.1`)) throw new UserError('That should look like 192.168.1.20, the address of any device on your Wi-Fi.');
  return p;
}

async function pool(items, size, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: Math.min(size, queue.length) }, async () => { while (queue.length) await work(queue.shift()); }));
}

const hostOf = (address) => { try { return new URL(address).hostname; } catch { return ''; } };

/** Works out which networks to look at, best clue first. */
export async function networks({ home, addresses, connections }, hints) {
  const inDocker = Boolean(process.env.PORCHLIGHT_IN_DOCKER);
  if (process.env.HOME_NETWORK) return [cleanNetwork(process.env.HOME_NETWORK)];
  // Devices can be on another network than the one someone typed once, so that one is only the first to look at.
  const found = new Set(home.network ? [home.network] : []);
  // Docker's own private networks use 172.x addresses, which say nothing about the home.
  const useful = (ip) => ip && isPrivate(ip) && !(inDocker && /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) && !ip.startsWith('192.168.65.') && !ip.startsWith('127.');
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(docker|br-|veth)/.test(name)) continue;
    for (const a of list) if (a.family === 'IPv4' && !a.internal && useful(a.address)) found.add(prefix(a.address));
  }
  for (const ip of [...hints, ...[home.address, ...(addresses ?? [])].map(hostOf), ...connections.map((c) => c.config.host)]) if (useful(ip)) found.add(prefix(ip));
  if (found.size) return [...found].slice(0, 4);
  // No clue at all, so see which of the usual router addresses answers like a real router.
  const alive = new Set();
  await pool(USUAL.flatMap((p) => [`${p}.1`, `${p}.254`]), 40, async (ip) => {
    for (const url of [`http://${ip}/`, `https://${ip}/`]) {
      try { const r = await request(url, { raw: true, timeout: 1500 }); if (r.status) { alive.add(prefix(ip)); return; } } catch { /* nobody home */ }
    }
  });
  return USUAL.filter((p) => alive.has(p)).slice(0, 2);
}

/** What the same box also answers as, without the ones that can do less. */
export function best(found) {
  const some = (test) => found.some(test);
  const less = new Set();
  // Most cameras also speak ONVIF. Their own brand's integration can do more.
  if (some((f) => f.category === 'cameras' && f.type !== 'onvif')) less.add('onvif');
  // Many TVs and streamers also answer as a Cast device, and those of Sony and Philips as an Android TV.
  const screens = found.filter((f) => SCREENS.includes(f.category) && f.type !== 'cast');
  if (screens.length) less.add('cast');
  if (screens.some((f) => f.type !== 'androidtv')) less.add('androidtv');
  return found.filter((f) => !less.has(f.type));
}

async function identify(host, open, drivers) {
  const found = [];
  let tasks = drivers.flatMap((d) => (d.ports ?? []).filter((p) => open.includes(p)).map((port) => ({ d, port })));
  // A device that was asleep often misses the first question, so whoever didn't answer in time is asked once more.
  for (const last of [false, true]) {
    const again = [];
    // One question at a time: small gadgets fall over when asked several things at once.
    for (const { d, port } of tasks) {
      if (found.some((f) => f.type === d.type)) continue;
      try {
        const hit = await d.probe({ host, port });
        if (hit) found.push({ type: d.type, brand: d.name, category: hit.category ?? d.category, uid: hit.uid ?? '', name: hit.name, config: hit.config, ask: hit.ask ?? [] });
      } catch (e) { if (!last && (e.message === 'Timed out' || e.code === 'ECONNRESET' || e.code === 'ETIMEDOUT')) again.push({ d, port }); } // otherwise it's not this brand
    }
    tasks = again;
  }
  return best(found);
}

const portsOf = (drivers) => [...new Set(drivers.flatMap((d) => d.ports ?? []))];

/** @param options.knock tries one port, see `knock` in net.js */
export function createDiscovery(hub, { knock = knockOn } = {}) {
  let current = null;

  /** Everything that's open at an address where something is. Takes its time, so a slow answer still counts. */
  async function openAt(host, ports) {
    const open = [];
    let left = ports;
    let alive = false;
    for (const timeout of [1200, 2500]) {
      const silent = [];
      await pool(left, 8, async (port) => {
        const what = await knock(host, port, timeout);
        if (what === 'open') open.push(port);
        if (what === 'silent') silent.push(port); else alive = true;
      });
      left = silent;
    }
    return { open, alive };
  }

  async function scan(prefixes, drivers) {
    const ports = portsOf(drivers);
    // Everyone gets more than one chance: several doors, or twice the same one when there's only one to try.
    const first = drivers.length > 1 ? ports.filter((p) => FIRST.includes(p)) : [...ports, ...ports];
    const hosts = prefixes.flatMap((p) => Array.from({ length: 254 }, (_, i) => `${p}.${i + 1}`));
    const looked = new Set();
    const results = [];
    const sweep = async (list, timeout) => {
      const alive = new Set();
      await pool(list.flatMap((port) => hosts.filter((h) => !looked.has(h)).map((host) => [host, port])), PARALLEL, async ([host, port]) => { if (!alive.has(host) && await knock(host, port, timeout) !== 'silent') alive.add(host); });
      await pool(alive, 20, async (host) => { looked.add(host); results.push(...await identify(host, (await openAt(host, ports)).open, drivers)); });
    };
    await sweep(first, 1000);
    await sweep(ports.filter((p) => !first.includes(p)), 700);
    // Some systems answer from every speaker they have, so they'd be found many times.
    const once = results.filter((f, i) => !f.uid || results.findIndex((x) => x.type === f.type && x.uid === f.uid) === i);
    return { found: once.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name)), alive: looked.size };
  }

  return {
    /** `network` is what someone typed: the address of the device that's missing, or of anything else on the same network. */
    async discover({ network }, hints = []) {
      const list = Object.values(hub.drivers);
      const known = (f) => hub.data.connections.some((c) => c.type === f.type && ((f.uid && c.uid === f.uid) || c.config.host === f.config.host));
      const shown = (found) => found.map((f) => ({ ...f, added: known(f) }));
      const typed = network ? cleanNetwork(network) : '';
      const keep = () => { if (typed && hub.data.home.network !== typed) { hub.data.home.network = typed; hub.store.save(); } };
      let device;
      if (/^\d+(\.\d+){3}$/.test(String(network ?? '').trim())) {
        const host = `${typed}.${+String(network).trim().split('.')[3]}`;
        const { open, alive } = await openAt(host, portsOf(list));
        const found = await identify(host, open, list);
        if (alive) keep();
        if (found.length) return { networks: [typed], found: shown(found), device: { host, state: 'found' } };
        device = { host, state: alive ? 'unknown' : 'silent' };
      }
      const where = typed ? [typed] : await networks(hub.data, hints);
      if (!where.length) return { networks: [], found: [] };
      // Two people searching at once share one search.
      const key = where.join();
      if (current?.key !== key) {
        const job = scan(where, list).finally(() => { current = null; });
        current = { key, job };
      }
      const { found, alive } = await current.job;
      if (alive) keep(); // a typing mistake shouldn't decide where every next search looks
      return { networks: where, found: shown(found), ...(device ? { device } : {}) };
    },

    /** Everything of one kind in the home, such as all ESPHome devices. Quick, because it only knocks on that one door. */
    async only(type, hints = []) {
      const driver = hub.drivers[type];
      const where = driver ? await networks(hub.data, hints) : [];
      return where.length ? (await scan(where, [driver])).found : [];
    },

    /** Looks for one known device that has moved to a new address on the same network. */
    async relocate(conn) {
      const driver = hub.drivers[conn.type];
      const host = conn.config.host ?? '';
      if (!driver?.probe || !isPrivate(host)) return null;
      const { found: hits } = await scan([prefix(host)], [driver]);
      return hits.find((h) => h.uid && h.uid === conn.uid)?.config.host ?? null;
    },
  };
}
