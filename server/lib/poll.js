const REFUSED = 30 * 60_000;

/**
 * Checks a device on a schedule, slows down while it's unreachable, and checks again straight after a command.
 * One missed answer is normal on Wi-Fi, so it takes two in a row to call a device offline.
 */
export function poller(ctx, read, { every = 5000 } = {}) {
  let timer;
  let closed = false;
  let failures = 0;
  let running = null;
  let refused = false;
  const once = async () => {
    try {
      await read();
      failures = 0;
      refused = false;
      if (!closed) ctx.ok();
    } catch (e) {
      failures += 1;
      refused = e.code === 'refused';
      if (!closed && (failures >= 2 || refused)) ctx.fail(e);
    }
  };
  const loop = () => {
    clearTimeout(timer);
    if (closed) return;
    running ??= once().finally(() => {
      running = null;
      if (closed) return;
      // Trying a wrong password over and over gets someone's account locked.
      const wait = refused ? Math.max(every, REFUSED) : failures === 1 ? 1000 : failures ? Math.min(Math.max(60_000, every), every * 2 ** Math.min(failures - 1, 4)) : every;
      timer = setTimeout(loop, wait);
    });
  };
  loop();
  return {
    soon(ms = 700) { clearTimeout(timer); if (!closed) timer = setTimeout(loop, ms); },
    close() { closed = true; clearTimeout(timer); },
  };
}
