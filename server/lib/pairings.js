/**
 * Remembers devices that are showing a number right now, between the moment someone chooses Connect and the moment they typed the number.
 * It stays on the server, so nothing secret goes to the screen and back.
 */
export function pairings(minutes = 3) {
  const all = new Map();
  const forget = (host) => { const p = all.get(host); all.delete(host); clearTimeout(p?.timer); p?.end?.(); };
  return {
    get: (host) => all.get(host)?.about,
    /** `end` closes what was left open, once it's done or took too long. */
    keep(host, about, end) { forget(host); all.set(host, { about, end, timer: setTimeout(() => forget(host), minutes * 60_000).unref() }); },
    forget,
  };
}
