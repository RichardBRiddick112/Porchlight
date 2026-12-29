// Which version is the newest, and what changed since the one that's running. Asks GitHub, and tells it nothing about the home.
import { readFileSync } from 'node:fs';

const NEWEST = 'https://raw.githubusercontent.com/RichardBRiddick112/Porchlight/main/package.json';
// The address above can be five minutes behind. This one isn't, but GitHub only answers it 60 times an hour.
const NOW = 'https://api.github.com/repos/RichardBRiddick112/Porchlight/contents/package.json?ref=main';
const CHANGES = 'https://api.github.com/repos/RichardBRiddick112/Porchlight/commits?sha=main&per_page=50';
export const VERSION = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
const MINUTE = 60_000;

export function isNewer(a, b) {
  const [x, y] = [a, b].map((v) => String(v).split('.').map(Number));
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
/** Every change on GitHub ends with its version, as in "Talk to your home (1.59.0) (#9)". */
export function changesSince(titles, version) {
  return titles.map((t) => /^(.+?) \((\d+\.\d+\.\d+)\)(?: \(#\d+\))?$/.exec(String(t).split('\n')[0])).filter((m) => m && isNewer(m[2], version)).map(([, text, v]) => ({ version: v, text }));
}

export function createReleases({ version = VERSION, get = fetch, now = Date.now } = {}) {
  let known = null; // { newest, changes, at, fresh }
  let asking = null;
  const json = async (url, headers = {}) => {
    const res = await get(url, { headers: { 'User-Agent': 'Porchlight', ...headers }, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
    return res.json();
  };
  async function ask(fresh) {
    const direct = fresh && await json(NOW, { Accept: 'application/vnd.github.raw+json' }).catch(() => null);
    const newest = (direct || await json(NEWEST)).version;
    if (!/^\d+\.\d+\.\d+$/.test(newest)) throw new Error('No version in the answer');
    // One address can be behind the other. Never go back to a version from before.
    if (known && isNewer(known.newest, newest)) { Object.assign(known, { at: now(), fresh }); return; }
    // Nice to have: without it there's still an update.
    const changes = isNewer(newest, version) ? await json(CHANGES).then((all) => changesSince(all.map((c) => c.commit.message), version)).catch(() => (known?.newest === newest ? known.changes : [])) : [];
    known = { newest, changes, at: now(), fresh };
  }
  return {
    version,
    /** @param fresh someone opened the page or asked to check, so what the list of settings got just before isn't good enough */
    async look({ fresh = false } = {}) {
      let reached = true;
      if (fresh && asking && !asking.fresh) await asking.done.catch(() => {});
      if (!known || (fresh && !known.fresh) || now() - known.at > (fresh ? 3000 : 5 * MINUTE)) {
        asking ??= { fresh, done: ask(fresh).finally(() => { asking = null; }) };
        await asking.done.catch(() => { reached = false; });
      }
      return { version, newest: known?.newest ?? '', update: Boolean(known) && isNewer(known.newest, version), changes: known?.changes ?? [], reached };
    },
  };
}
