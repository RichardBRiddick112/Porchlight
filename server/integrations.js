// Loads the files in the "integrations" folder, and keeps watching it. New, changed and removed files take effect
// while the app is running. A file with a mistake in it never takes the app down: its last working version stays in use.
import { execFile } from 'node:child_process';
import { readFile, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readNotes } from './core/notes.js';
import { SERVICE_KINDS } from './core/services.js';

export const FOLDER = fileURLToPath(new URL('../integrations', import.meta.url));
const LOAD_LIMIT = 10_000;

/** Says in plain words what's wrong with a file, or returns nothing. */
function problemWith(d) {
  if (!d || typeof d !== 'object') return 'It needs “export default { … }” with the integration inside.';
  if (typeof d.type !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/i.test(d.type)) return 'It needs a “type”: a short name with only letters, numbers and dashes.';
  if (typeof d.name !== 'string' || !d.name.trim()) return 'It needs a “name” to show in the list.';
  for (const f of ['setup', 'connect']) if (typeof d[f] !== 'function') return `It needs a “${f}” function.`;
  if (d.fields !== undefined && !(Array.isArray(d.fields) && d.fields.every((f) => f?.key && f?.label))) return '“fields” must be a list, and each one needs a “key” and a “label”.';
  if (d.ports !== undefined && !(Array.isArray(d.ports) && d.ports.every((p) => Number.isInteger(p) && p > 0 && p < 65536))) return '“ports” must be a list of numbers.';
  if (d.ports?.length && typeof d.probe !== 'function') return 'It lists “ports”, so it also needs a “probe” function.';
  if (d.parts !== undefined && typeof d.parts?.word !== 'string') return '“parts” needs a “word”: what one of them is called, such as “zone”.';
  if (d.service !== undefined && !SERVICE_KINDS.includes(d.service)) return `“service” must be one of these: ${SERVICE_KINDS.join(', ')}.`;
  return '';
}

/** Node keeps the line of a typing mistake to itself when importing, so ask it to check the file separately. */
const checkLine = (path) => new Promise((resolve) => {
  execFile(process.execPath, ['--check', path], { timeout: 5000 }, (_, out, err) => resolve(/\.m?js:(\d+)\n/.exec(err)?.[1]));
});

/** Turns a loading error into one line, with the line number when there is one. */
async function explain(error, folder, file) {
  const line = error instanceof SyntaxError ? await checkLine(join(folder, file)) : String(error?.stack ?? '').split('\n').map((l) => l.includes(`/${encodeURIComponent(file)}`) && /\?v=[\d.-]+:(\d+)/.exec(l)?.[1]).find(Boolean);
  const text = String(error?.message ?? error).split('\n')[0].replace(/file:\/\/\S*\/([^/\s?]+)\?v=[\d.-]+/g, '$1').replace(/ imported from .*$/, '');
  return `${line ? `Line ${line}: ` : ''}${text}${/[.!?]$/.test(text) ? '' : '.'}`;
}

async function load(folder, file, version) {
  let timer;
  const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('It took too long to load.')), LOAD_LIMIT); });
  try {
    // The version in the address makes Node read the file again instead of using the copy it remembers.
    const module = await Promise.race([import(`${pathToFileURL(join(folder, file)).href}?v=${version}`), late]);
    const problem = problemWith(module.default);
    if (problem) return { problem };
    // The version and notes are in the comment at the top, so they're read from the text of the file.
    return { driver: { ...module.default, ...readNotes(await readFile(join(folder, file), 'utf8')) } };
  } catch (e) {
    return { problem: await explain(e, folder, file) };
  } finally { clearTimeout(timer); }
}

export class Integrations {
  constructor(folder = FOLDER) {
    this.folder = folder;
    this.files = new Map(); // file name -> { version, driver, problem }
    this.drivers = {}; // type -> driver
    this.owners = {}; // type -> file name
    this.running = null;
  }

  static async open(folder) {
    const all = new Integrations(folder);
    await all.scan();
    return all;
  }

  /** Looks for changes. Returns true when anything is different. Two calls at once share one look. */
  scan() {
    this.running ??= this.look().finally(() => { this.running = null; });
    return this.running;
  }

  async look() {
    let names;
    try { names = (await readdir(this.folder)).filter((n) => /^[^._].*\.m?js$/i.test(n)).sort(); } catch { return false; }
    let changed = false;
    await Promise.all(names.map(async (name) => {
      const info = await stat(join(this.folder, name)).catch(() => null);
      if (!info?.isFile()) return;
      const version = `${info.mtimeMs}-${info.size}`;
      const old = this.files.get(name);
      if (old?.version === version) return;
      const { driver, problem = '' } = await load(this.folder, name, version);
      this.files.set(name, { version, driver: driver ?? old?.driver, problem });
      changed = true;
    }));
    for (const name of this.files.keys()) if (!names.includes(name)) { this.files.delete(name); changed = true; }
    if (changed) this.arrange();
    return changed;
  }

  arrange() {
    this.drivers = {};
    this.owners = {};
    for (const [name, f] of [...this.files].sort(([a], [b]) => a.localeCompare(b))) {
      f.clash = '';
      if (!f.driver) continue;
      const { type } = f.driver;
      // Whoever had the type first keeps it, so a copied file can't take over a working brand by accident.
      if (Object.hasOwn(this.drivers, type)) f.clash = `It has the same “type” (${type}) as ${this.owners[type]}. Give it another one.`;
      else { this.drivers[type] = f.driver; this.owners[type] = name; }
    }
  }

  /** What the settings page shows. */
  list(connections = []) {
    return [...this.files].map(([file, f]) => ({
      file, name: f.driver?.name ?? file, type: f.driver?.type ?? '', version: f.driver?.version ?? '', category: f.driver?.category ?? '',
      problem: f.problem || f.clash, stillWorking: Boolean(f.problem && f.driver && !f.clash),
      inUse: f.clash ? 0 : connections.filter((c) => c.type === f.driver?.type).length,
    })).sort((a, b) => Boolean(b.problem) - Boolean(a.problem) || a.name.localeCompare(b.name));
  }

  /** Checks every few seconds. Change notices from the system don't reliably reach a Docker container on Windows or Mac. */
  watch(onChange, every = 3000) {
    let stopped = false;
    let timer;
    const next = () => { if (!stopped) { timer = setTimeout(run, every); timer.unref(); } };
    const run = async () => { try { if (await this.scan() && !stopped) await onChange(); } finally { next(); } };
    next();
    return () => { stopped = true; clearTimeout(timer); };
  }
}
