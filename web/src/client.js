// How the screen talks to the app. The preview build swaps the server for a pretend home running in the page.
import { useEffect, useState } from 'preact/hooks';

export class ApiError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

async function overHttp(name, args = {}) {
  let res;
  try {
    res = await fetch(`/api/${name}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  } catch { throw new ApiError("Can't reach Porchlight. Check that it's still running.", 'network'); }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error ?? 'Something went wrong. Please try again.', data?.code);
  return data;
}

const backend = __PREVIEW__ ? await import('./preview.js') : null;
const send = backend ? backend.rpc : overHttp;
/** The preview has no real camera to show. */
export const pretendCamera = backend?.pretendCamera ?? null;
export const pretendVoice = backend?.pretendVoice ?? null;

// ---- shared state -------------------------------------------------------

export const app = { phase: 'loading', home: null, connected: true, toasts: [], hello: null };
const watchers = new Set();
const redraw = () => { for (const fn of watchers) fn({}); };
export function useApp() {
  const [, set] = useState();
  useEffect(() => { watchers.add(set); return () => watchers.delete(set); }, []);
  return app;
}
export const update = (patch) => { Object.assign(app, patch); redraw(); };

export async function rpc(name, args) {
  try { return await send(name, args); } catch (e) {
    if (e.code === 'sign-in' && app.phase === 'main') start();
    throw e;
  }
}

let toastId = 0;
export function toast(text, tone = 'ok') {
  const id = ++toastId;
  update({ toasts: [...app.toasts.filter((t) => t.text !== text), { id, text, tone }].slice(-3) });
  setTimeout(() => update({ toasts: app.toasts.filter((t) => t.id !== id) }), tone === 'bad' ? 7000 : 3500);
}

/** Runs an action and tells the person if it didn't work. Resolves to undefined on failure. */
export async function attempt(name, args, done) {
  try {
    const result = await rpc(name, args);
    // It worked now, so what went wrong before is no longer true.
    if (done) { update({ toasts: app.toasts.filter((t) => t.tone !== 'bad') }); toast(done); }
    return result ?? true;
  } catch (e) { toast(e.message, 'bad'); return undefined; }
}

export async function refresh() {
  try {
    const home = await rpc('snapshot');
    // Porchlight was updated while this screen was open, so it needs the new pages.
    if (app.home && app.home.version !== home.version) { location.reload(); return; }
    update({ home });
  } catch (e) { if (e.code !== 'network' && e.code !== 'sign-in') toast(e.message, 'bad'); }
}

/** Sends a change to a device and shows it at once, before the device confirms. */
export async function command(device, set) {
  try { await rpc('device.command', { id: device.id, set }); return true; } catch (e) { toast(e.message, 'bad'); return false; }
}

export async function group(args) {
  const result = await attempt('group.command', args);
  if (result?.failed?.length) toast(`Couldn't reach ${result.failed.join(', ')}.`, 'bad');
}

export async function runScene(scene) {
  const result = await attempt('scene.run', { id: scene.id });
  if (!result) return;
  if (result.failed?.length) toast(`${scene.name} is on, but ${result.failed.join(', ')} didn't respond.`, 'bad');
  else toast(`${scene.name} is on`);
}

const activityWatchers = new Set();
export const onActivity = (fn) => { activityWatchers.add(fn); return () => activityWatchers.delete(fn); };

function onEvent(event) {
  if (event.type === 'data') refresh();
  if (event.type === 'activity') for (const fn of activityWatchers) fn();
  if (event.type === 'state' && app.home) {
    const devices = app.home.devices.map((d) => (d.id === event.id ? { ...d, state: event.state, online: event.online } : d));
    update({ home: { ...app.home, devices } });
  }
}

let socket;
let retry;
function listen() {
  if (backend) { backend.live(onEvent); return; }
  clearTimeout(retry);
  if (socket) { socket.onclose = null; socket.close(); }
  socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/live`);
  socket.onopen = () => { update({ connected: true }); refresh(); };
  socket.onmessage = (m) => onEvent(JSON.parse(m.data));
  socket.onclose = () => {
    update({ connected: false });
    retry = setTimeout(async () => {
      try {
        const hello = await send('hello');
        if (hello.user) listen(); else start();
      } catch { listen(); }
    }, 2500);
  };
}

// ---- coming in from an email or another home ------------------------------

/** Goes to another home. `instead` keeps this step out of the way of the back button. */
export function leaveFor(url, instead = false) {
  if (backend) { toast('This is switched off in the preview.', 'bad'); return; }
  if (instead) location.replace(url); else location.href = url;
}

const ACCOUNT = 'porchlight-account';
/** The home where this browser came in from, if it did: { name, url }. */
export function accountHome() {
  try { const h = JSON.parse(localStorage.getItem(ACCOUNT)); return /^https?:\/\//.test(h?.url) ? h : null; } catch { return null; }
}
const remember = (home) => { try { localStorage.setItem(ACCOUNT, JSON.stringify(home)); } catch { /* private window */ } };

const entrance = () => (backend ? [] : /^#\/(join|link|reset|arrive|via)\/([^/]+)/.exec(location.hash)?.slice(1) ?? []);
if (!backend) addEventListener('hashchange', () => { if (entrance().length) start(); });

export async function start() {
  try {
    const [way, value] = entrance();
    let problem = '';
    // Taken out of the address first, so going back or reloading doesn't use it again.
    if (way === 'arrive' || way === 'via') history.replaceState(null, '', '#/');
    if (way === 'arrive') {
      try { remember((await send('home.arrive', { ticket: value })).account); } catch (e) { if (e.code === 'network') throw e; problem = e.message; }
    }
    const hello = { ...await send('hello'), problem };
    if (hello.needsOwner) return update({ phase: 'welcome', hello });
    if (['join', 'link', 'reset'].includes(way)) return update({ phase: way, value, hello });
    if (way === 'via' && !hello.user) {
      const from = await send('home.knows', { url: decodeURIComponent(value) }).catch(() => null);
      if (from) { remember(from); return leaveFor(`${from.url}/#/homes/open/${hello.homeId}`); }
    }
    if (!hello.user) return update({ phase: 'sign-in', hello, home: null });
    const home = await send('snapshot');
    update({ hello, home, connected: true, phase: home.setupDone || home.user.role !== 'owner' ? 'main' : 'wizard' });
    listen();
  } catch (e) {
    update({ phase: 'unreachable' });
    setTimeout(start, 3000);
  }
}

// The sky, the theme and "dark outside" all drift with time, so look again now and then.
setInterval(() => { if (app.home && !document.hidden) refresh(); }, 5 * 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && app.home) refresh(); });
