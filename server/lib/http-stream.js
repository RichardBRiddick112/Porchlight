// An HTTP connection that stays open, over which a device keeps telling things or sending sound.
import http from 'node:http';
import https from 'node:https';
import { digestAnswer } from './digest.js';

/**
 * Asks for something that never ends. `opened` rejects with a `status` if the device won't, and `done` resolves when the connection is gone.
 * With the method POST, `say` sends bytes, and `opened` resolves right away, because the answer only comes at the end.
 * @param {string} url
 * @param {{ method?: string, headers?: Record<string, any>, user?: string, password?: string, quiet?: number, onData?: (bytes: Buffer) => void }} [options]
 * `quiet` is how many milliseconds of silence mean that the connection is broken
 */
export function openStream(url, { method = 'GET', headers = {}, user = '', password = '', quiet = 0, onData = () => {} } = {}) {
  const { pathname, search } = new URL(url);
  let req;
  let closed = false;
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  const start = (auth, answer, fail) => {
    req = (url.startsWith('https:') ? https : http).request(url, { method, agent: false, rejectUnauthorized: false, headers: { ...headers, ...(auth && { Authorization: auth }) } }, answer);
    if (quiet) req.setTimeout(quiet, () => req.destroy(new Error('The device went quiet')));
    req.on('error', (e) => { fail(e); finish(); });
  };
  const ask = (auth) => new Promise((resolve, reject) => { start(auth, resolve, reject); req.end(); });
  const opened = (async () => {
    if (method === 'POST') {
      let status = 0;
      start(`Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`, (res) => { status = res.statusCode; res.resume(); req.destroy(); }, () => {});
      req.on('close', finish);
      req.flushHeaders();
      // A device that refuses says so at once.
      await Promise.race([done, new Promise((r) => { setTimeout(r, 400); })]);
      if (status >= 300) throw Object.assign(new Error(`The device answered with ${status}`), { status });
      return;
    }
    let res = await ask();
    if (res.statusCode === 401 && user) {
      res.resume();
      const auth = digestAnswer(res.headers['www-authenticate'], { method, uri: pathname + search, user, password });
      if (auth && !closed) res = await ask(auth);
    }
    if (res.statusCode !== 200) { req.destroy(); throw Object.assign(new Error(`The device answered with ${res.statusCode}`), { status: res.statusCode }); }
    res.on('data', onData);
    res.on('error', () => {});
    res.on('close', finish);
  })();
  return {
    opened,
    done,
    say(bytes) { if (!req.destroyed && req.writableLength < 32_000) req.write(bytes); },
    close() { closed = true; req?.destroy(); finish(); },
  };
}

/**
 * Keeps a connection open, and opens it again when it ends, a little later every time it fails.
 * `open()` resolves to { done, close }. `onFail(error)` may return how many milliseconds to wait before the next try.
 */
export function keepOpen(open, { onEnd = () => {}, onFail = () => {} } = {}) {
  let closed = false;
  let link = null;
  let timer;
  let misses = 0;
  (async function again() {
    let wait = 0;
    try {
      link = await open();
      if (closed) { link.close(); return; }
      const began = Date.now();
      await link.done;
      misses = Date.now() - began > 60_000 ? 0 : misses + 1;
    } catch (e) {
      if (closed) return;
      misses += 1;
      wait = Number(onFail(e)) || 0;
    }
    link = null;
    if (closed) return;
    onEnd();
    timer = setTimeout(again, wait || Math.min(300_000, 2500 * 2 ** misses));
  })();
  return { close() { closed = true; clearTimeout(timer); link?.close(); } };
}
