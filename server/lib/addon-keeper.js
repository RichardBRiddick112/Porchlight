// Installs the add-ons: other people's programs that run in a container of their own, next to the app.
// This runs in the helper container, the only one that can reach Docker. Whoever reaches Docker can do anything on this
// computer, so the app itself can't: it can only ask for what's in this list, by name.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DockerError } from './docker.js';

const CATALOG = {
  esphome: { image: 'esphome/esphome', tag: 'latest', container: 'porchlight-esphome', volume: 'porchlight-esphome', folder: '/config', port: 6052, usb: 'ESPHOME_USB', room: 'ESPHome needs several GB.' },
  // It has a script of its own as its start, which is part of Porchlight: see eufy-starter.mjs.
  eufy: { image: 'bropat/eufy-security-ws', tag: 'latest', container: 'porchlight-eufy', volume: 'porchlight-eufy', folder: '/data', port: 3000, start: readFileSync(new URL('eufy-starter.mjs', import.meta.url), 'utf8') },
};
export const ACTIONS = ['install', 'update', 'start', 'stop', 'remove'];
const CHECK_EVERY = 6 * 3600_000;
const LABEL = 'porchlight.addon';
const NETWORK = 'porchlight.network';
const START = 'porchlight.start';
const startOf = (a) => (a.start ? createHash('sha256').update(a.start).digest('hex').slice(0, 16) : '');

/** How far a download is, from what Docker says about every layer. Unpacking counts for a fifth. */
export function meter() {
  const layers = new Map();
  let percent = 0;
  return (line) => {
    if (!line.id || !/^[0-9a-f]{12}$/.test(line.id)) return percent;
    const l = layers.get(line.id) ?? { size: 0, got: 0, done: false };
    layers.set(line.id, l);
    const { current = 0, total = 0 } = line.progressDetail ?? {};
    if (line.status === 'Downloading' && total) { l.size = total; l.got = current; }
    if (/^(Download complete|Extracting|Verifying)/.test(line.status)) l.got = l.size;
    if (/^(Pull complete|Already exists)/.test(line.status)) { l.got = l.size; l.done = true; }
    const all = [...layers.values()];
    const size = all.reduce((n, x) => n + x.size, 0);
    if (size) percent = Math.max(percent, Math.min(99, Math.floor(all.reduce((n, x) => n + x.got * 0.8 + (x.done ? x.size * 0.2 : 0), 0) / size * 100)));
    return percent;
  };
}

/** What went wrong, as a sentence that says what to do. */
export function explain(e, a = {}) {
  const m = String(e?.message ?? e);
  if (/no space left/i.test(m)) return `This computer has no room left. Make some space and try again.${a.room ? ` ${a.room}` : ''}`;
  if (/toomanyrequests|rate limit/i.test(m)) return 'Docker’s download site is busy with too many requests from your internet connection. Try again in an hour.';
  if (/lookup|dial tcp|timeout|timed out|Client\.Timeout|proxy|EOF|TLS/i.test(m)) return 'The download didn’t work. Check that this computer has internet, then try again.';
  if (/EACCES|ENOENT|ECONNREFUSED/.test(e?.code ?? '')) return 'The helper can’t reach Docker. Start Porchlight again, and check that Docker is running.';
  return `Docker says: ${m.slice(0, 300)}`;
}

/**
 * @param docker from lib/docker.js
 * @param options.self the helper's own container, which is how it finds the app next to it
 * @param options.env where a USB port for an add-on can be set
 */
export function createKeeper(docker, { self = '', env = {}, log = () => {} } = {}) {
  const busy = new Map(); // id → { doing, percent }
  const problems = new Map();
  const newest = new Map(); // id → { digest, at }
  const refOf = (a) => `${a.image}:${a.tag}`;

  async function mine(a) {
    const c = await docker.find(`/containers/${a.container}/json`);
    if (c && !c.Config.Labels?.[LABEL]) throw new DockerError(409, `there is another container with the name ${a.container}, which Porchlight didn’t make`);
    return c;
  }
  /** The network the app is on: { id, name }, or { id: 'host' } when it uses the computer's own. */
  async function network() {
    const me = self ? await docker.find(`/containers/${self}/json`) : null;
    const project = me?.Config.Labels?.['com.docker.compose.project'];
    const filters = encodeURIComponent(JSON.stringify({ label: [`com.docker.compose.project=${project}`, 'com.docker.compose.service=porchlight'] }));
    const [near] = project ? await docker.ask('GET', `/containers/json?all=1&filters=${filters}`) : [];
    const app = await docker.find(`/containers/${near?.Id ?? 'porchlight'}/json`);
    if (!app) throw new DockerError(404, 'Porchlight’s own container wasn’t found');
    if (app.HostConfig.NetworkMode === 'host') return { id: 'host' };
    const [name] = Object.keys(app.NetworkSettings.Networks);
    const found = name && await docker.find(`/networks/${name}`);
    if (!found) throw new DockerError(404, 'Porchlight’s network wasn’t found');
    return { id: found.Id, name };
  }
  // By its number, because addresses such as "host" can't be reached by name.
  const urlOf = (a, c) => (c?.Config.Labels[NETWORK] === 'host' ? `http://127.0.0.1:${a.port}` : `http://${a.container}:${a.port}`);

  async function pull(a, step) {
    const far = meter();
    let failed = '';
    await docker.ask('POST', `/images/create?fromImage=${encodeURIComponent(a.image)}&tag=${a.tag}`, { timeout: 10 * 60_000, onLine: (l) => { if (l.error) failed = l.error; else step.percent = far(l); } });
    if (failed) throw new Error(failed);
    step.percent = null;
  }
  async function create(id, a, net) {
    const device = env[a.usb];
    const key = `${a.port}/tcp`;
    await docker.ask('POST', `/containers/create?name=${a.container}`, { body: {
      Image: refOf(a), Labels: { [LABEL]: id, [NETWORK]: net.id, ...(a.start && { [START]: startOf(a) }) }, ExposedPorts: { [key]: {} },
      ...(a.start && { Entrypoint: ['node'], Cmd: ['--input-type=module', '--eval', a.start] }),
      HostConfig: {
        RestartPolicy: { Name: 'unless-stopped' }, Mounts: [{ Type: 'volume', Source: a.volume, Target: a.folder }], SecurityOpt: ['no-new-privileges'],
        ...(device && { Devices: [{ PathOnHost: device, PathInContainer: device, CgroupPermissions: 'rwm' }] }),
        // Never open to the rest of the home: only the app on this computer talks to it.
        ...(net.id === 'host' ? { PortBindings: { [key]: [{ HostIp: '127.0.0.1', HostPort: String(a.port) }] } } : { NetworkMode: net.name }),
      },
    } });
    await docker.ask('POST', `/containers/${a.container}/start`);
  }
  const erase = async (name) => { await docker.ask('DELETE', `/containers/${name}?force=1`).catch((e) => { if (e.status !== 404) throw e; }); };
  /** Puts a new container in the place of the old one, which comes back if that doesn't work. */
  async function replace(id, a) {
    const net = await network();
    const old = await mine(a);
    const aside = `${a.container}-old`;
    if (old) {
      await erase(aside);
      if (old.State.Running) await docker.ask('POST', `/containers/${a.container}/stop?t=20`);
      await docker.ask('POST', `/containers/${a.container}/rename?name=${aside}`);
    }
    try { await create(id, a, net); } catch (e) {
      await erase(a.container).catch(() => {});
      if (old) { await docker.ask('POST', `/containers/${aside}/rename?name=${a.container}`); await docker.ask('POST', `/containers/${a.container}/start`).catch(() => {}); }
      throw e;
    }
    if (old) await erase(aside);
    return old;
  }
  /** An image nobody uses any more only takes up room. Docker refuses while something else still uses it. */
  const tidy = (image) => docker.ask('DELETE', `/images/${encodeURIComponent(image)}`).catch(() => {});

  const work = {
    async install(id, a, step) { await mine(a); await pull(a, step); await replace(id, a); },
    async update(id, a, step) {
      await pull(a, step);
      const old = await replace(id, a);
      const now = await mine(a);
      if (old && old.Image !== now.Image) await tidy(old.Image);
    },
    async start(id, a) { if (await mine(a)) await docker.ask('POST', `/containers/${a.container}/start`); },
    async stop(id, a) { if (await mine(a)) await docker.ask('POST', `/containers/${a.container}/stop?t=20`); },
    // What people made with it stays in its volume, so installing it again brings everything back.
    async remove(id, a) { const c = await mine(a); if (!c) return; await erase(a.container); await tidy(refOf(a)); },
  };

  async function hasUpdate(id, a, image) {
    const known = newest.get(id);
    if (!known || Date.now() - known.at > CHECK_EVERY) {
      newest.set(id, { digest: known?.digest ?? '', at: Date.now() });
      docker.ask('GET', `/distribution/${a.image}:${a.tag}/json`).then((r) => newest.set(id, { digest: r.Descriptor.digest, at: Date.now() }), () => {});
    }
    const { digest } = newest.get(id);
    return Boolean(digest) && !(image?.RepoDigests ?? []).some((d) => d.endsWith(digest));
  }
  async function view(id) {
    const a = CATALOG[id];
    const step = busy.get(id);
    const about = { id, state: 'absent', doing: step?.doing ?? '', percent: step?.percent ?? null, problem: problems.get(id) ?? '', version: '', update: false, url: '' };
    try {
      const c = await mine(a);
      if (!c) return about;
      const image = await docker.find(`/images/${encodeURIComponent(c.Image)}/json`);
      return { ...about, state: c.State.Running && !c.State.Restarting ? 'running' : 'stopped', version: image?.Config.Labels?.['org.opencontainers.image.version'] ?? '', update: !step && await hasUpdate(id, a, image), url: urlOf(a, c) };
    } catch (e) { return { ...about, problem: about.problem || explain(e, a) }; }
  }

  return {
    list: () => Promise.all(Object.keys(CATALOG).map(view)),
    /** Starts the work and answers right away: a download can take minutes. */
    act(id, action) {
      if (!Object.hasOwn(CATALOG, id) || !ACTIONS.includes(action)) return false;
      if (busy.has(id)) return true;
      const step = { doing: action, percent: null };
      busy.set(id, step);
      problems.delete(id);
      step.done = work[action](id, CATALOG[id], step).catch((e) => { log(`${action} ${id}: ${e.message}`); problems.set(id, explain(e, CATALOG[id])); }).finally(() => busy.delete(id));
      return true;
    },
    done: (id) => busy.get(id)?.done,
    /** After Porchlight itself was made anew, its network or how it starts an add-on can be different. Then the add-ons move along. */
    async settle() {
      for (const [id, a] of Object.entries(CATALOG)) {
        try {
          const c = await mine(a);
          if (c && !busy.has(id) && (c.Config.Labels[NETWORK] !== (await network()).id || (c.Config.Labels[START] ?? '') !== startOf(a))) await replace(id, a);
        } catch (e) { log(`Couldn't check ${id}: ${e.message}`); }
      }
    },
  };
}
