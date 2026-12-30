// A camera's live picture. It's video if this screen can play that, and otherwise a new photo every second.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, LockOpen, Maximize, ZoomIn, ZoomOut } from 'lucide-preact';
import { locksOf } from '../../server/core/pages.js';
import { command, pretendCamera } from './client.js';
import { liveCall } from './live-call.js';
import { Talk } from './talk.jsx';
import { Button, Confirm } from './ui.jsx';
import { canPress } from './words.js';

const RETRY = 3000;
const RESTS = 10 * 60_000; // how long a camera with a battery stays awake
const BEHIND = 1.5; // seconds
// An iPhone only has the second one.
const Source = globalThis.MediaSource ?? globalThis.ManagedMediaSource;

/** Plays pieces of MP4 as they come in, and stays close to now. */
function player(video, codec, onStuck) {
  const type = `video/mp4; codecs="${codec}"`;
  if (!Source?.isTypeSupported(type)) return null;
  const source = new Source();
  const url = URL.createObjectURL(source);
  let buffer = null;
  let waiting = [];
  let over = false;
  const stuck = () => { if (!over) onStuck(); };
  const next = () => {
    if (over || !buffer || buffer.updating || !waiting.length) return;
    try {
      const now = video.currentTime;
      if (buffer.buffered.length && now - buffer.buffered.start(0) > 30) { buffer.remove(0, now - 10); return; }
      const all = waiting;
      waiting = [];
      buffer.appendBuffer(joined(all));
    } catch { stuck(); }
  };
  source.addEventListener('sourceopen', () => {
    URL.revokeObjectURL(url);
    if (over) return;
    try { buffer = source.addSourceBuffer(type); } catch { stuck(); return; }
    buffer.addEventListener('updateend', () => {
      if (over) return;
      const { buffered } = buffer;
      if (buffered.length) {
        const end = buffered.end(buffered.length - 1);
        const start = buffered.start(buffered.length - 1);
        if (video.currentTime < start || end - video.currentTime > BEHIND) video.currentTime = Math.max(start, end - 0.3);
        if (video.paused) video.play().catch(() => {});
      }
      next();
    });
    next();
  }, { once: true });
  video.addEventListener('error', stuck);
  video.disableRemotePlayback = true;
  video.src = url;
  return { add(bytes) { waiting.push(bytes); next(); }, close() { over = true; video.removeEventListener('error', stuck); video.removeAttribute('src'); video.load(); } };
}
function joined(list) {
  const all = new Uint8Array(list.reduce((n, b) => n + b.byteLength, 0));
  let at = 0;
  for (const b of list) { all.set(new Uint8Array(b), at); at += b.byteLength; }
  return all;
}

/** Follows the camera for as long as it's on the screen. Resolves nothing: it reports through `tell`. */
function follow({ id, sharp, video, photo, tell, stills = false, wakes = false }) {
  let socket = null;
  let play = null;
  let timer;
  let over = false;
  let rest;
  let shown = null;
  const stop = () => { clearTimeout(timer); play?.close(); play = null; if (socket) { socket.onclose = null; socket.close(); socket = null; } };
  const again = (ms) => { stop(); if (!over && !document.hidden) timer = setTimeout(open, ms); };
  function open() {
    const query = new URLSearchParams({ id, ...(sharp && { sharp: '1' }), ...(stills && { stills: '1' }) });
    socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/camera?${query}`);
    socket.binaryType = 'arraybuffer';
    socket.onclose = () => { tell((s) => ({ ...s, message: s.message || 'Lost the picture. Trying again…' })); again(RETRY); };
    socket.onmessage = ({ data }) => {
      if (typeof data !== 'string') {
        if (play) play.add(data);
        else {
          const url = URL.createObjectURL(new Blob([data], { type: 'image/jpeg' }));
          photo.src = url;
          photo.onload = () => { if (shown) URL.revokeObjectURL(shown); shown = url; tell({ mode: 'stills', message: '' }); };
        }
        return;
      }
      const about = JSON.parse(data);
      if (about.type === 'problem') tell((s) => ({ ...s, message: about.message }));
      if (about.type !== 'video') return;
      const photos = () => { stills = true; again(0); };
      play?.close();
      play = player(video, about.codec, photos);
      if (!play) photos();
    };
  }
  const playing = () => tell({ mode: 'video', message: '' });
  // A phone in a pocket shouldn't keep the camera busy.
  const seen = () => { if (document.hidden) stop(); else if (!socket && !over) open(); };
  video.addEventListener('playing', playing);
  document.addEventListener('visibilitychange', seen);
  if (!document.hidden) open();
  if (wakes && !stills) rest = setTimeout(() => { over = true; stop(); tell({ mode: '', message: 'The picture stopped after ten minutes, to save the battery.', lost: true }); }, RESTS);
  return () => { over = true; clearTimeout(rest); stop(); video.removeEventListener('playing', playing); document.removeEventListener('visibilitychange', seen); if (shown) URL.revokeObjectURL(shown); };
}

/** Runs something only while the page is on the screen. */
function whileSeen(begin) {
  let end = null;
  const look = () => { if (document.hidden) { end?.(); end = null; } else end ??= begin(); };
  document.addEventListener('visibilitychange', look);
  look();
  return () => { document.removeEventListener('visibilitychange', look); end?.(); };
}

/** @param props.fill takes up the height there is. `props.plain` leaves out the buttons, for when the picture is a button itself. */
export function CameraView({ d, fill, plain }) {
  const [sharp, setSharp] = useState(false);
  const [view, tell] = useState({ mode: '', message: '' });
  const [tries, setTries] = useState(0);
  const box = useRef();
  const video = useRef();
  const photo = useRef();
  useEffect(() => {
    tell({ mode: '', message: '' });
    if (pretendCamera) return pretendCamera(photo.current, d, tell);
    if (d.meta.live && !plain) return whileSeen(() => liveCall({ d, video: video.current, tell }));
    return follow({ id: d.id, sharp, video: video.current, photo: photo.current, tell, stills: plain && d.meta.wakes, wakes: d.meta.wakes });
  }, [d.id, sharp, tries]);
  const enlarge = () => { if (box.current.requestFullscreen) box.current.requestFullscreen().catch(() => {}); else video.current.webkitEnterFullscreen?.(); };
  return <div class={`camera ${fill ? 'camera-fill' : ''} ${view.mode ? '' : 'is-waiting'}`} ref={box}>
    <video ref={video} muted autoplay playsInline aria-label={`Live picture, ${d.name}`} hidden={view.mode === 'stills'} />
    <img ref={photo} alt={`Live picture, ${d.name}`} hidden={view.mode !== 'stills'} />
    {(!view.mode || view.message) && <p class="camera-note" role="status">{!view.message && <span class="spinner" />}{view.message || 'Getting the picture…'}{view.lost && <button type="button" onClick={() => setTries(tries + 1)}>Try again</button>}</p>}
    {!plain && view.mode && <div class="camera-keys">
      {d.meta.sharp && view.mode === 'video' && <button type="button" aria-pressed={sharp} onClick={() => setSharp(!sharp)}>Sharp</button>}
      {(document.fullscreenEnabled || (view.mode === 'video' && video.current?.webkitEnterFullscreen)) && <button type="button" aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : enlarge())}><Maximize size={18} aria-hidden="true" /></button>}</div>}
  </div>;
}

/** Buttons that turn and zoom the camera, for the ones that can. Each tap is one step. */
export const canMove = (d) => d.caps.includes('keys') || d.meta.extraKeys?.length > 0;
export function CameraMove({ d }) {
  const keys = d.meta.extraKeys ?? [];
  const spots = keys.filter((k) => k.id.startsWith('preset:'));
  const go = (key) => command(d, { key });
  const button = (key, label, I) => <button type="button" class="round round-fill" aria-label={label} onClick={() => go(key)}><I size={20} aria-hidden="true" /></button>;
  return <div class="camera-move" role="group" aria-label="Move the camera">
    {canPress(d, 'left', 'right') && button('left', 'Turn left', ArrowLeft)}{canPress(d, 'up', 'down') && <>{button('up', 'Tilt up', ArrowUp)}{button('down', 'Tilt down', ArrowDown)}</>}{canPress(d, 'left', 'right') && button('right', 'Turn right', ArrowRight)}
    {keys.some((k) => k.id === 'zoomIn') && <>{button('zoomOut', 'Zoom out', ZoomOut)}{button('zoomIn', 'Zoom in', ZoomIn)}</>}
    {spots.length > 0 && <select aria-label="Saved views" value="" onChange={(e) => { const { value } = e.currentTarget; e.currentTarget.value = ''; if (value) go(value); }}><option value="">Saved views</option>{spots.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select>}
  </div>;
}

/** What you can do at a door: talk, and open the locks that came with this camera.
 *  @param props.locks false leaves the locks out. On an activity's page they're there once someone adds them.
 *  @param props.onEnd runs after someone ends the conversation themselves. */
export function CameraDoors({ d, home, locks: withLocks = true, onEnd }) {
  const [asking, setAsking] = useState(null);
  const locks = withLocks ? locksOf(home.devices, [d.id]).filter((x) => !x.hidden) : [];
  const talks = Boolean(d.meta.hear || (d.meta.talk ?? d.meta.doorbell));
  if (!locks.length && !talks) return null;
  const what = (x) => x.name.replace(/ lock$/i, '');
  return <div class="camera-move">
    {locks.map((x) => <Button key={x.id} tone="primary" icon={LockOpen} disabled={!x.online || x.state.locked === false} onClick={() => setAsking(x)}>{x.state.locked === false ? `${what(x)} is open` : `Open ${what(x)}`}</Button>)}
    {talks && <Talk key={d.id} d={d} onEnd={onEnd} />}
    {asking && <Confirm title={`Open ${what(asking)}?`} text="Anyone at the door will be able to come in." yes="Open" danger={false} onYes={() => command(asking, { locked: false })} onClose={() => setAsking(null)} />}
  </div>;
}

/** Why a camera has no picture, as far as we know. */
export const lostCamera = (home, d) => home.connections.find((c) => c.id === d.connId)?.message || `${d.name} isn’t responding. Check that it has power.`;

/** Several cameras next to each other. Tapping one opens it. */
export function CameraWall({ home, cameras, onOpen, fill }) {
  return <div class={`camera-wall ${fill ? 'camera-wall-fill' : ''}`}>{cameras.map((d) => (d.online
    ? <button type="button" key={d.id} aria-label={`${d.name}. Open`} onClick={() => onOpen(d.id)}><CameraView d={d} plain fill={fill} /><strong>{d.name}</strong></button>
    : <p key={d.id} class="notice"><strong>{d.name}</strong><br />{lostCamera(home, d)}</p>))}</div>;
}
