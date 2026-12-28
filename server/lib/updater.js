// Updates Porchlight itself, from the helper container. The work is done by updater.sh, in one more container that stays
// while the app and this helper are replaced. What it wrote is how the new helper knows how it went.
import { readFileSync } from 'node:fs';

const SCRIPT = readFileSync(new URL('updater.sh', import.meta.url), 'utf8');
// Never from the app: the only thing it can ask for is "update".
const SOURCE = 'https://github.com/RichardBRiddick112/Porchlight/archive/refs/heads/main.tar.gz';
const NAME = 'porchlight-updater';
const LABEL = 'porchlight.updater';
const TOOLS = { image: 'docker', tag: '29-cli' };
const DOCKER = '/var/run/docker.sock';

const REASONS = {
  folder: 'Porchlight’s folder on this computer couldn’t be found. Download Porchlight again and start it from its new folder. Your settings are kept.',
  git: 'This copy of Porchlight came from Git, so it’s updated there. Run “git pull” in its folder, and start Porchlight again.',
  download: 'The download didn’t work. Check that this computer has internet, then try again.',
  build: 'The new version couldn’t be prepared, so nothing changed. Check that this computer has internet and a few GB of free space, then try again.',
  full: 'This computer has no room left, so nothing changed. Make a few GB of free space and try again.',
  save: 'The new version couldn’t be saved in Porchlight’s folder, so nothing changed. Check that the disk isn’t full, then try again.',
  start: 'The new version didn’t start, so Porchlight went back to the one you had. Try again when there’s a newer version.',
  stuck: 'The new version didn’t start, and going back didn’t work either. Start Porchlight again on the computer it runs on.',
  halfway: 'The update stopped halfway, for example because the computer was switched off. Try again.',
};

/** Where Docker itself finds a folder. Docker Desktop on Windows sometimes gives the name that Windows has for it. */
export const dockerPath = (p) => p.replace(/^([A-Za-z]):[\\/]/, (_, d) => `/run/desktop/mnt/host/${d.toLowerCase()}/`).replaceAll('\\', '/');

/** What the updater wrote, as { step, problem, kept }. */
export function readLog(text, { running, code }) {
  const lines = String(text ?? '').split(/\r?\n/);
  const marks = (sign) => lines.filter((l) => l.startsWith(sign)).map((l) => l.slice(1).trim());
  if (running) return { step: marks('@').at(-1) ?? 'download', problem: '', kept: false };
  let reason = marks('!').at(0) ?? (code ? 'halfway' : '');
  if (['build', 'save', 'download'].includes(reason) && /no space left/i.test(text)) reason = 'full';
  return { step: '', problem: reason && (REASONS[reason] ?? REASONS.halfway), kept: marks('~').includes('kept') };
}

/**
 * @param docker from lib/docker.js
 * @param options.self the helper's own container, which is how it finds the app next to it
 * @param options.source where the newest version is, only different when trying this out
 * @param options.explain makes a sentence of what Docker says
 */
export function createUpdater(docker, { self = '', source = SOURCE, explain = (e) => e.message, log = () => {} } = {}) {
  let starting = false;
  let problem = '';
  let done;

  async function begin() {
    const me = await docker.find(`/containers/${self}/json`);
    const project = me?.Config.Labels?.['com.docker.compose.project'];
    const filters = encodeURIComponent(JSON.stringify({ label: [`com.docker.compose.project=${project}`, 'com.docker.compose.service=porchlight'] }));
    const [near] = project ? await docker.ask('GET', `/containers/json?all=1&filters=${filters}`) : [];
    const app = near && await docker.find(`/containers/${near.Id}/json`);
    const brands = app?.Mounts?.find((m) => m.Type === 'bind' && m.Destination === '/app/integrations');
    const socket = me?.Mounts?.find((m) => m.Destination === DOCKER);
    if (!brands || !socket) { problem = REASONS.folder; return; }
    const folder = dockerPath(brands.Source).replace(/\/[^/]+\/?$/, '');
    // Only the names: the folder can have another path for Docker than for whoever started it.
    const started = (app.Config.Labels['com.docker.compose.project.config_files'] ?? '').split(',').map((f) => f.split(/[\\/]/).pop()).filter((f) => /^[\w.-]+\.ya?ml$/.test(f));
    const old = await docker.find(`/containers/${NAME}/json`);
    if (old && !old.Config.Labels?.[LABEL]) throw new Error(`there is another container with the name ${NAME}, which Porchlight didn’t make`);
    let failed = '';
    await docker.ask('POST', `/images/create?fromImage=${TOOLS.image}&tag=${TOOLS.tag}`, { timeout: 10 * 60_000, onLine: (l) => { if (l.error) failed = l.error; } });
    if (failed) throw new Error(failed);
    if (old) await docker.ask('DELETE', `/containers/${NAME}?force=1`);
    await docker.ask('POST', `/containers/create?name=${NAME}`, { body: {
      Image: `${TOOLS.image}:${TOOLS.tag}`, Labels: { [LABEL]: '1' }, Tty: true, // so its log is plain text
      Entrypoint: ['sh', '-c', SCRIPT], Cmd: [],
      Env: Object.entries({ SOURCE: source, PROJECT: project, FOLDER: folder, STARTED: started.join(' ') || 'docker-compose.yml', HELPER: me.Id, HELPER_IMAGE: me.Image, APP_IMAGE: app.Image }).map(([k, v]) => `${k}=${v}`),
      HostConfig: { Mounts: [{ Type: 'bind', Source: folder, Target: folder }, { Type: 'bind', Source: socket.Source, Target: DOCKER }], SecurityOpt: ['no-new-privileges'] },
    } });
    await docker.ask('POST', `/containers/${NAME}/start`);
  }

  async function view() {
    if (starting) return { step: 'download', problem: '', kept: false };
    if (problem) return { step: '', problem, kept: false };
    try {
      const c = await docker.find(`/containers/${NAME}/json`);
      if (!c?.Config.Labels?.[LABEL]) return { step: '', problem: '', kept: false };
      const text = (await docker.ask('GET', `/containers/${NAME}/logs?stdout=1&stderr=1&tail=200`))?.message;
      return readLog(text, { running: c.State.Running, code: c.State.ExitCode });
    } catch (e) { return { step: '', problem: explain(e), kept: false }; }
  }

  return {
    view,
    /** Starts the update and answers right away. */
    async start() {
      if (starting || (await view()).step) return;
      starting = true;
      problem = '';
      done = begin().catch((e) => { log(`Update: ${e.message}`); problem = /bind source path|invalid mount|mounts? denied/i.test(e.message) ? REASONS.folder : explain(e); }).finally(() => { starting = false; });
    },
    done: () => done,
  };
}
