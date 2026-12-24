/**
 * Checks a device on a schedule, slows down while it's unreachable, and checks again straight after a command.
 * One missed answer is normal on Wi-Fi, so it takes two in a row to call a device offline.
 */
export function poller(ctx, read, { every = 5000 } = {}) {
  let timer;
  let closed = false;
  let failures = 0;
  let running = null;
  const once = async () => {
    try {
      await read();
      failures = 0;
      if (!closed) ctx.ok();
    } catch (e) {
      failures += 1;
      if (!closed && failures >= 2) ctx.fail(e);
    }
  };
  const loop = () => {
    clearTimeout(timer);
    if (closed) return;
    running ??= once().finally(() => {
      running = null;
      if (closed) return;
      const wait = failures === 1 ? 1000 : failures ? Math.min(60_000, every * 2 ** Math.min(failures - 1, 4)) : every;
      timer = setTimeout(loop, wait);
    });
  };
  loop();
  return {
    soon(ms = 700) { clearTimeout(timer); if (!closed) timer = setTimeout(loop, ms); },
    close() { closed = true; clearTimeout(timer); },
  };
}
