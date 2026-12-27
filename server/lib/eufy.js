// Talks to the Eufy add-on: eufy-security-ws, which signs in to Eufy and reaches the doorbells. See eufy-starter.mjs for
// how it gets the account.
import { UserError } from '../core/errors.js';
import { createAddons } from './addons.js';
import { request } from './net.js';
import { openSocket } from './socket.js';

const LANGUAGE = 21; // the version of its messages this was written for
const ANSWER = 15_000;
const SIGN_IN = 40_000;
const AFTERTHOUGHT = 1500;
const HURRY = 10_000; // it signs in by itself when it starts, and is asked again after this
const LARGEST = 32 * 1024 * 1024; // pictures come as numbers written out, which makes them four times as large

const MISSING = 'This needs the Eufy add-on. Install it under Settings, Add-ons, wait until it’s running, then come back here.';
const NOT_RUNNING = 'The Eufy add-on isn’t running. Start it under Settings, Add-ons.';

const addons = createAddons();
export async function eufyAt(message = NOT_RUNNING) {
  const url = process.env.EUFY_ADDON_URL ?? await addons.url('eufy');
  if (!url) throw new UserError(message);
  return url;
}

/**
 * Opens the line to the add-on. `state` is what it knows at the start, and `onEvent` gets everything that happens later.
 * @returns {Promise<{ state: any, ask: (command: string, more?: object) => Promise<any>, done: Promise<void>, close: () => void }>}
 */
export async function openEufy(onEvent) {
  const url = await eufyAt();
  const waiting = new Map();
  let number = 0;
  let hello;
  const greeted = new Promise((resolve) => { hello = resolve; });
  const ws = await openSocket(url.replace(/^http/, 'ws'), { largest: LARGEST, onMessage(raw) {
    const m = JSON.parse(raw);
    if (m.type === 'version') hello(m);
    else if (m.type === 'event') onEvent(m.event);
    else if (m.type === 'result') {
      const mine = waiting.get(m.messageId);
      waiting.delete(m.messageId);
      if (m.success) mine?.resolve(m.result); else mine?.reject(Object.assign(new Error(`The Eufy add-on answered ${m.errorCode}`), { reason: m.errorCode }));
    }
  } });
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
  const done = new Promise((resolve) => { ws.once('close', () => { clearInterval(beat); for (const w of waiting.values()) w.reject(new Error('The Eufy add-on hung up')); waiting.clear(); resolve(); }); });
  const inTime = (work) => { let t; return Promise.race([work, new Promise((_, no) => { t = setTimeout(() => no(new Error('The Eufy add-on took too long')), ANSWER); })]).finally(() => clearTimeout(t)); };
  const ask = (command, more = {}) => {
    number += 1;
    const messageId = String(number);
    return inTime(new Promise((resolve, reject) => { waiting.set(messageId, { resolve, reject }); ws.send(JSON.stringify({ messageId, command, ...more })); })).finally(() => waiting.delete(messageId));
  };
  try {
    const { maxSchemaVersion } = await inTime(greeted);
    await ask('set_api_schema', { schemaVersion: Math.min(LANGUAGE, maxSchemaVersion) });
    const { state } = await ask('start_listening');
    return { state, ask, done, close: () => ws.terminate() };
  } catch (e) { ws.terminate(); throw e; }
}

/** Why Eufy said no, from the number it gave. */
function why(code) {
  if ([26050, 26051, 26053, 26054].includes(code)) return { wrong: 'code' };
  if ([26006, 26055, 22008, 10000].includes(code)) return new UserError('Eufy refused the email address or password. Check both, and that they work in the Eufy app.', 'password');
  if ([100028, 250999].includes(code)) return new UserError('Eufy got too many tries and wants a break. Wait an hour, then try again.');
  return new UserError(`Eufy didn’t let the add-on in${code ? ` (${code})` : ''}. Check that this computer has internet and that the account works in the Eufy app, then try again.`);
}

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * Hands the account to the add-on and waits until it's in. With `answer`, it goes on where Eufy asked something.
 * @param {{ email: string, password: string, country: string, answer?: { code?: string, letters?: string, id?: string } }} account
 * @returns {Promise<{ done?: true, wrong?: 'code', need?: 'code' | 'letters', picture?: string, id?: string }>}
 */
export async function signIn({ email, password, country, answer }) {
  const url = await eufyAt(MISSING);
  if (!answer) await request(url, { method: 'POST', body: { username: email, password, country }, headers: { 'Content-Type': 'application/json' }, timeout: 10_000 });
  let settle;
  const outcome = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  outcome.catch(() => {});
  const timers = [];
  let reason; // the number Eufy gave
  let listening = !answer; // what it still says about the question before doesn't count
  const onEvent = (e) => {
    if (!listening || e.source !== 'driver') return;
    if (e.event === 'connected') settle.resolve({ done: true });
    else if (e.event === 'verify code') settle.resolve({ need: 'code' });
    else if (e.event === 'captcha request') settle.resolve({ need: 'letters', picture: e.captcha, id: e.captchaId });
    else if (e.event === 'connectionError') {
      // It signs in to Eufy's new and old computers one after the other. So this can still turn out well, and it can also
      // say that it failed just before it asks for a code.
      const { code } = e.error?.context ?? {};
      reason ??= code;
      timers.push(setTimeout(() => { const r = why(reason); if (r instanceof Error) settle.reject(r); else settle.resolve(r); }, code ? AFTERTHOUGHT : 4 * AFTERTHOUGHT));
    }
  };
  const end = Date.now() + SIGN_IN;
  let line;
  while (!line) { // it takes a few seconds to start
    try { line = await openEufy(onEvent); } catch (e) { if (e instanceof UserError) throw e; if (Date.now() > end) throw new UserError('The Eufy add-on doesn’t get going. Check that this computer has internet, and look for an update under Settings, Add-ons.'); await pause(500); }
  }
  try {
    if (answer) {
      await line.ask('driver.is_connected'); // it repeats its question first, which comes before this
      listening = true;
      await line.ask(...(answer.code ? ['driver.set_verify_code', { verifyCode: answer.code }] : ['driver.set_captcha', { captchaId: answer.id, captcha: answer.letters }]));
    } else if (line.state.driver.connected) return { done: true };
    else timers.push(setTimeout(() => line.ask('driver.connect').catch(() => {}), HURRY));
    timers.push(setTimeout(() => settle.reject(new UserError('Eufy didn’t answer. Check that this computer has internet, then try again.')), end - Date.now()));
    return await Promise.race([outcome, line.done.then(() => { throw new Error('The Eufy add-on hung up'); })]);
  } finally { for (const t of timers) clearTimeout(t); line.close(); }
}

export const signOut = async () => { await request(await eufyAt(), { method: 'DELETE', timeout: 10_000 }); };

/** Splits a stretch of video into its pieces, which are kept apart by 0 0 1. */
export function piecesOf(bytes) {
  const parts = [];
  let from = -1;
  for (let i = bytes.indexOf('000001', 0, 'hex'); ; i = bytes.indexOf('000001', from, 'hex')) {
    if (from >= 0) {
      let to = i < 0 ? bytes.length : i;
      while (to > from && bytes[to - 1] === 0) to -= 1; // the zero before the next one belongs to the gap
      if (to > from) parts.push(bytes.subarray(from, to));
    }
    if (i < 0) return parts;
    from = i + 3;
  }
}
