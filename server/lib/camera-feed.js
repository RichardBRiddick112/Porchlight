// One camera's live picture, shared by everyone who's watching. Cameras can only serve a few screens at once, so there's
// a single connection, which starts with the first viewer and stops a little after the last one left.
import { codecOf, mp4Picture, mp4Start } from './mp4.js';
import { openRtsp } from './rtsp.js';

const LINGER = 8000; // walking from one page to another shouldn't start over
const STILL_EVERY = 1000;

/** Makes something that starts with the first viewer. `begin(send)` returns `{ stop, hello }`, where `hello` gives what a newcomer needs first. */
function shared(begin) {
  const viewers = new Set();
  let running = null;
  let timer;
  const stop = () => { clearTimeout(timer); running?.stop(); running = null; };
  return {
    watch(viewer) {
      clearTimeout(timer);
      viewers.add(viewer);
      if (running) running.hello(viewer);
      else {
        const mine = {};
        // When it ends by itself, everyone is told, and may try again.
        const over = (e) => { if (running !== mine) return; running = null; for (const v of [...viewers]) { viewers.delete(v); v.end(e); } };
        running = mine;
        Object.assign(mine, begin((call) => { for (const v of viewers) call(v); }, over));
      }
      return () => { if (viewers.delete(viewer) && !viewers.size) { clearTimeout(timer); timer = setTimeout(stop, LINGER); timer.unref(); } };
    },
    close() { stop(); for (const v of [...viewers]) { viewers.delete(v); v.end(null); } },
  };
}

/**
 * A viewer is { start(codec, first), data(bytes, key), end(error) }.
 * @param {{ host: string, port?: number, path: string, user?: string, password?: string, secure?: boolean } | ((onPicture: (picture: any) => void) => Promise<{ close: () => void, done: Promise<void>, sets: Buffer[] }>)} from
 * an RTSP address, or a function that opens the video some other way
 */
export const videoFeed = (from) => shared((send, over) => {
  let link = null;
  let stopped = false;
  let sps = null;
  let pps = null;
  let first = null; // what every newcomer needs to begin
  let recent = []; // everything since the last whole picture, so a newcomer sees something at once
  let held = null;
  let number = 0;
  const out = (p, duration) => {
    number += 1;
    const bytes = mp4Picture({ ...p, number, duration });
    if (p.key) recent = [];
    recent.push([bytes, p.key]);
    if (recent.length > 600) recent = []; // very far apart whole pictures: newcomers wait for the next one
    send((v) => v.data(bytes, p.key));
  };
  const onPicture = ({ time, key, parts }) => {
    const find = (type) => parts.find((p) => (p[0] & 31) === type);
    const [s, p] = [find(7) ?? sps, find(8) ?? pps];
    if (first && (!s.equals(sps) || !p.equals(pps))) { stop(); over(null); return; } // someone changed the camera's settings
    [sps, pps] = [s, p];
    const video = parts.filter((x) => [1, 5].includes(x[0] & 31));
    if (!video.length || (!first && !(key && sps && pps))) return;
    if (!first) { first = { codec: codecOf(sps), bytes: mp4Start(sps, pps) }; send((v) => v.start(first.codec, first.bytes)); }
    // How long a picture lasts is only known when the next one arrives.
    if (held) out(held, Math.max(1, time - held.time));
    held = { time, key, parts: video };
  };
  function stop() { stopped = true; link?.close(); }
  const take = (x) => { if (!stopped) onPicture(x); };
  (typeof from === 'function' ? from(take) : openRtsp({ ...from, onPicture: take })).then((l) => {
    link = l;
    if (stopped) { l.close(); return; }
    for (const x of l.sets) { if ((x[0] & 31) === 7) sps ??= x; if ((x[0] & 31) === 8) pps ??= x; }
    l.done.then(() => { if (!stopped) over(null); });
  }, (e) => over(e));
  return { stop, hello(v) { if (first) { v.start(first.codec, first.bytes); for (const [bytes, key] of recent) v.data(bytes, key); } } };
});

/** Single pictures, one after the other, for screens or cameras that can't do video. `take` resolves to a JPEG. */
export const stillsFeed = (take) => shared((send, over) => {
  let stopped = false;
  let last = null;
  let misses = 0;
  (async () => {
    while (!stopped) {
      const began = Date.now();
      try { last = await take(); misses = 0; if (!stopped) send((v) => v.data(last, true)); } catch (e) {
        misses += 1;
        if (misses > 2 || e.code === 'password') { over(e); return; }
      }
      await new Promise((r) => { setTimeout(r, Math.max(200, STILL_EVERY - (Date.now() - began))); });
    }
  })();
  return { stop() { stopped = true; }, hello(v) { if (last) v.data(last, true); } };
});
