// Looking through the music a speaker can play, and its queue. What's in there comes from the speaker: nothing is kept here.
// A path or id is a text of the integration's own, which the screen only hands back.
import { UserError } from './errors.js';

const HOW = ['now', 'next', 'add'];
const words = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const start = (v) => (Number.isInteger(v) && v > 0 ? v : 0);

async function ask(hub, id, job) {
  const d = hub.device(id);
  const api = hub.runtime.get(d.connId)?.api;
  if (!d.meta.browse || !api?.browse) throw new UserError(`${d.name} has no music to look through.`);
  if (!d.online) throw new UserError(`${d.name} isn't responding right now.`, 'offline');
  try { return await job(api, d.nativeId); } catch (e) {
    hub.log(`music failed for ${d.name}:`, e.message);
    throw e instanceof UserError ? e : new UserError(`${d.name} didn't answer. Try again in a moment.`, 'offline');
  }
}

export const musicApi = (hub) => ({
  'music.browse': ({ id, path, search, from }, user) => ask(hub, id, (api, n) => {
    const text = words(search?.text, 100).trim();
    return api.browse(n, { path: words(path, 4000), search: text ? { text, by: words(search.by, 100) } : null, from: start(from), owner: user.role === 'owner' });
  }),
  /** Only the owner signs in and out, because it counts for the whole home. */
  'music.signOut': ({ id, path }, user) => ask(hub, id, async (api, n) => {
    if (user.role !== 'owner') throw new UserError('Only the owner of this home can sign out of a music service.');
    await api.signOut?.(n, { path: words(path, 4000) });
  }),
  'music.play': ({ id, item, how }) => ask(hub, id, (api, n) => api.playItem(n, { id: words(item, 4000), how: HOW.includes(how) ? how : 'now' })),
  'music.queue': ({ id, from }) => ask(hub, id, (api, n) => api.queue(n, { from: start(from) })),
  /** `name` is the song someone saw there, because the queue can have changed since. */
  'music.change': ({ id, item, name, what }) => ask(hub, id, (api, n) => {
    if (!['play', 'remove', 'clear'].includes(what)) throw new UserError('Please choose what to do with the queue.');
    return api.changeQueue(n, { id: words(item, 200), name: words(name, 500), what });
  }),
});
