// Things most cameras need, whichever language they speak: a password that's never tried too often, and what they see.
import { UserError } from '../core/errors.js';

const TRY_AGAIN = 30 * 60_000; // each try with a wrong password counts, and too many lock everyone out

/** What a camera can tell about, as names of states. */
export const SIGHTS = ['motion', 'person', 'vehicle', 'animal', 'line', 'area', 'visitor', 'tamper'];

/**
 * Once the password is refused, nothing is asked any more until someone corrects it, or half an hour later.
 * Whatever goes wrong because of the password must have the code 'password'.
 */
export function passwordGuard(ctx, message) {
  let refused = 0;
  const no = () => new UserError(message, 'password');
  const guard = {
    get refused() { return Date.now() - refused < TRY_AGAIN; },
    refuse() { refused = Date.now(); ctx.fail(no()); return no(); },
    async run(work) {
      if (guard.refused) throw no();
      try { return await work(); } catch (e) { throw e.code === 'password' ? guard.refuse() : e; }
    },
    /** Starts one of the feeds from camera-feed.js for a viewer. */
    watch(feed, viewer) {
      if (guard.refused) { viewer.end(no()); return () => {}; }
      return feed.watch({ ...viewer, end(e) { viewer.end(e?.code === 'password' ? guard.refuse() : e); } });
    },
  };
  return guard;
}

/** Keeps track of what a camera sees. Something brief, or that never gets an end, is over by itself after a while. */
export function sightings(ctx, hold = 10_000) {
  const timers = new Map();
  const seen = new Map(); // "camera what" -> is it there now?
  const set = (nativeId, what, on) => { seen.set(`${nativeId} ${what}`, [nativeId, what, on]); ctx.setState(nativeId, { [what]: on }); };
  const stop = (key) => { clearTimeout(timers.get(key)); timers.delete(key); };
  return {
    /** What this camera can report, so people can pick it before it happens for the first time. */
    offers(nativeId, list) { for (const what of list) if (!seen.has(`${nativeId} ${what}`)) set(nativeId, what, false); },
    report(nativeId, what, on, { brief = false } = {}) {
      const key = `${nativeId} ${what}`;
      stop(key);
      set(nativeId, what, on);
      if (on && brief) timers.set(key, setTimeout(() => { timers.delete(key); set(nativeId, what, false); }, hold));
    },
    /** The camera can't be heard any more, so nothing is known to be there. */
    clear() { for (const key of [...timers.keys()]) stop(key); for (const [nativeId, what, on] of [...seen.values()]) if (on) set(nativeId, what, false); },
    close() { for (const key of [...timers.keys()]) stop(key); },
  };
}
