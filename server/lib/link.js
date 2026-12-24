import { UserError } from '../core/errors.js';

/**
 * Keeps one lasting connection to a device and brings it back when it drops.
 * `open` resolves to { close(), done } where `done` is a promise that settles when the connection ends.
 * @param {any} ctx
 * @param {() => Promise<any>} open
 */
export function keepLink(ctx, open) {
  let link = null;
  let trying = null;
  let timer;
  let failures = 0;
  let closed = false;
  const later = (ms) => { clearTimeout(timer); if (!closed) timer = setTimeout(go, ms); };
  const attempt = async () => {
    try {
      const l = await open();
      if (closed) { l.close(); return; }
      link = l;
      failures = 0;
      ctx.ok();
      l.done.then(() => { if (link === l) { link = null; later(1000); } });
    } catch (e) {
      failures += 1;
      // One missed connection is normal while a device restarts.
      if (!closed && (failures >= 2 || e instanceof UserError)) ctx.fail(e);
      later(Math.min(60_000, 2000 * 2 ** Math.min(failures - 1, 5)));
    }
  };
  function go() {
    clearTimeout(timer);
    if (closed || link) return null;
    trying ??= attempt().finally(() => { trying = null; });
    return trying;
  }
  go();
  return {
    /** The live connection, waiting for it if it's just being made. */
    async need() {
      if (!link) await go();
      if (!link) throw new Error('Not connected');
      return link;
    },
    close() { closed = true; clearTimeout(timer); link?.close(); link = null; },
  };
}
