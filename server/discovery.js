// Finds devices by knocking on the ports they're known to use, one address at a time.
// Unlike broadcast-based discovery this also works from inside Docker on Windows and Mac.
import { networkInterfaces } from 'node:os';
import { UserError } from './core/errors.js';
import { isPrivate, portOpen, request } from './lib/net.js';

const PARALLEL = 200;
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

/** Works out which networks to look at, best clue first. */
async function networks(home, hints) {
  const inDocker = Boolean(process.env.PORCHLIGHT_IN_DOCKER);
  if (home.network) return [home.network];
  if (process.env.HOME_NETWORK) return [cleanNetwork(process.env.HOME_NETWORK)];
  const found = new Set();
  // Docker's own private networks use 172.x addresses, which say nothing about the home.
  const useful = (ip) => ip && isPrivate(ip) && !(inDocker && /^172\.(1[6-9]|2\d|3[01])\./.test(ip)) && !ip.startsWith('192.168.65.') && !ip.startsWith('127.');
  for (const [name, list] of Object.entries(networkInterfaces())) {
    if (/^(docker|br-|veth)/.test(name)) continue;
    for (const a of list) if (a.family === 'IPv4' && !a.internal && useful(a.address)) found.add(prefix(a.address));
  }
  for (const ip of hints) if (useful(ip)) found.add(prefix(ip));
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

async function identify(host, open, drivers) {
  const found = [];
  const tasks = drivers.flatMap((d) => (d.ports ?? []).filter((p) => open.includes(p)).map((port) => ({ d, port })));
  // One question at a time: small gadgets fall over when asked several things at once.
  for (const { d, port } of tasks) {
    if (found.some((f) => f.type === d.type)) continue;
    try {
      const hit = await d.probe({ host, port });
      if (hit) found.push({ type: d.type, brand: d.name, category: d.category, uid: hit.uid ?? '', name: hit.name, config: hit.config, ask: hit.ask ?? [] });
    } catch { /* not this brand */ }
  }
  // Most cameras also speak ONVIF. Their own brand's integration can do more.
  if (found.some((f) => f.category === 'cameras' && f.type !== 'onvif')) return found.filter((f) => f.type !== 'onvif');
  // Many TVs also answer as a Cast device. Keep the TV's own connection, which can do more.
  return found.length > 1 && found.some((f) => f.category === 'tv') ? found.filter((f) => f.type !== 'cast') : found;
}

export function createDiscovery(hub) {
  let current = null;

  async function scan(prefixes, drivers) {
    const ports = [...new Set(drivers.flatMap((d) => d.ports ?? []))];
    const open = new Map();
    const knocks = prefixes.flatMap((p) => ports.flatMap((port) => Array.from({ length: 254 }, (_, i) => [`${p}.${i + 1}`, port])));
    await pool(knocks, PARALLEL, async ([host, port]) => { if (await portOpen(host, port)) open.set(host, [...(open.get(host) ?? []), port]); });
    const results = [];
    await pool([...open], 100, async ([host, list]) => results.push(...await identify(host, list, drivers)));
    // Some systems answer from every speaker they have, so they'd be found many times.
    const once = results.filter((f, i) => !f.uid || results.findIndex((x) => x.type === f.type && x.uid === f.uid) === i);
    return once.sort((a, b) => a.type.localeCompare(b.type) || a.name.localeCompare(b.name));
  }

  return {
    async discover({ network }, hints = []) {
      const list = Object.values(hub.drivers);
      const where = network ? [cleanNetwork(network)] : await networks(hub.data.home, hints);
      if (!where.length) return { networks: [], found: [] };
      if (network) { hub.data.home.network = where[0]; hub.store.save(); }
      // Two people searching at once share one search.
      const key = where.join();
      if (current?.key !== key) {
        const job = scan(where, list).finally(() => { current = null; });
        current = { key, job };
      }
      const found = await current.job;
      const known = (f) => hub.data.connections.some((c) => c.type === f.type && ((f.uid && c.uid === f.uid) || c.config.host === f.config.host));
      return { networks: where, found: found.map((f) => ({ ...f, added: known(f) })) };
    },

    /** Everything of one kind in the home, such as all ESPHome devices. Quick, because it only knocks on that one door. */
    async only(type, hints = []) {
      const driver = hub.drivers[type];
      const where = driver ? await networks(hub.data.home, hints) : [];
      return where.length ? scan(where, [driver]) : [];
    },

    /** Looks for one known device that has moved to a new address on the same network. */
    async relocate(conn) {
      const driver = hub.drivers[conn.type];
      const host = conn.config.host ?? '';
      if (!driver?.probe || !isPrivate(host)) return null;
      const hits = await scan([prefix(host)], [driver]);
      return hits.find((h) => h.uid && h.uid === conn.uid)?.config.host ?? null;
    },
  };
}
