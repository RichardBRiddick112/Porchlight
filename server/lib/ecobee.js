// What both ways to reach an ecobee share, and the sign-in and requests for the one that goes through ecobee's own computers.
// Worked out with the help of python-ecobee-api by Nolan Gilley (MIT License), https://github.com/nkgilley/python-ecobee-api
import { createHash, randomBytes } from 'node:crypto';
import { UserError } from '../core/errors.js';

const round = (n) => Math.round(n * 10) / 10;
export const clamp = (n, c) => round(Math.min(c?.maxValue ?? 40, Math.max(c?.minValue ?? 0, n)));

/**
 * The two temperatures for Auto after a change, never closer together than `gap`.
 * @param set { heatTo, coolTo }, or `target` to move both
 */
export function bothTo({ heat, cool }, set, limits, gap) {
  if (set.target !== undefined) { const by = set.target - (heat + cool) / 2; return { heat: clamp(heat + by, limits.heat), cool: clamp(cool + by, limits.cool) }; }
  let h = clamp(set.heatTo ?? heat, limits.heat);
  let c = clamp(set.coolTo ?? cool, limits.cool);
  if (c - h < gap - 0.05) {
    if (set.coolTo === undefined) { c = clamp(h + gap, limits.cool); h = Math.min(h, round(c - gap)); } else { h = clamp(c - gap, limits.heat); c = Math.max(c, round(h + gap)); }
  }
  return { heat: h, cool: c };
}

// ---- ecobee's own computers -----------------------------------------------

const API = 'https://api.ecobee.com';
const LOGIN = 'https://auth.ecobee.com';
// ecobee's website signs in as this app, and gets sent back to this address. We only read the code in it and never open it.
const WEBSITE = { client: '183eORFPlXyz9BbDZwqexHPBQoVjgadh', back: 'https://www.ecobee.com/home/authCallback', audience: 'https://prod.ecobee.com/api/v1', scope: 'openid offline_access smartWrite piiWrite piiRead smartRead deleteGrants' };
const OFFLINE = 'Couldn’t reach ecobee. Check your internet connection, then try again.';
const CHANGED = 'ecobee’s sign-in page didn’t react as expected. ecobee may have changed it. Use ecobee Local instead for now.';
export const AGAIN = 'ecobee no longer accepts this sign-in. Choose Add a device, then ecobee Cloud, and sign in again. Your thermostats keep their rooms and names.';

/** This leaves the home, so it's always checked who answers, and it never follows a link by itself. */
async function web(url, options = {}) {
  try { return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...options }); } catch { throw new UserError(OFFLINE, 'offline'); }
}
const form = (data) => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(data).toString() });

/** Goes through ecobee's sign-in pages with a memory for cookies. Only ever talks to auth.ecobee.com. */
class SignIn {
  constructor() { this.cookies = new Map(); this.verifier = randomBytes(48).toString('base64url'); }

  /** Opens a page, or sends a form to it, and goes along until a page stays. Resolves to where that is. */
  async go(url, data) {
    let next = url;
    let send = data;
    for (let hops = 0; hops < 12; hops++) {
      const at = new URL(next);
      if (at.origin !== LOGIN) return { at };
      const options = send ? form(send) : {};
      const res = await web(at, { ...options, headers: { ...options.headers, ...(this.cookies.size ? { Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ') } : {}) } });
      for (const c of res.headers.getSetCookie()) { const [, k, v] = /^([^=;]+)=([^;]*)/.exec(c) ?? []; if (k) this.cookies.set(k, v); }
      const to = res.status >= 300 && res.status < 400 && res.headers.get('location');
      if (!to) return { at, status: res.status };
      next = new URL(to, at).href;
      send = null;
    }
    throw new UserError(CHANGED);
  }

  /** Fills in the page we're on. */
  answer(at, data) { return this.go(at.href, { state: at.searchParams.get('state') ?? '', ...data }); }

  async start(email, password) {
    const query = new URLSearchParams({ response_type: 'code', client_id: WEBSITE.client, redirect_uri: WEBSITE.back, audience: WEBSITE.audience, scope: WEBSITE.scope, code_challenge: createHash('sha256').update(this.verifier).digest('base64url'), code_challenge_method: 'S256' });
    const first = await this.go(`${LOGIN}/authorize?${query}`);
    if (first.at.pathname !== '/u/login/identifier') throw this.trouble(first);
    const second = await this.answer(first.at, { username: email });
    if (second.at.pathname === '/u/login/identifier' && second.status < 429) throw new UserError('ecobee doesn’t know that email address. Please check it.');
    if (second.at.pathname !== '/u/login/password') throw this.trouble(second);
    return this.arrive(await this.answer(second.at, { username: email, password }));
  }

  trouble({ at, status }) {
    if (status === 429 || status === 403) return new UserError('ecobee isn’t letting this app sign in right now. Wait a while, sign in at ecobee.com in your browser once, then try again.');
    if (at.pathname === '/u/custom-prompt') return new UserError('ecobee wants to show you something first, such as new terms. Sign in at ecobee.com in your browser once, then try again.');
    return new UserError(CHANGED);
  }

  /** Where the sign-in ended up: finished, or waiting for the code of a second step. */
  async arrive(place) {
    const { at, status } = place;
    if (at.origin !== LOGIN) {
      const code = `${at.origin}${at.pathname}` === WEBSITE.back && at.searchParams.get('code');
      if (!code) throw new UserError(CHANGED);
      return { tokens: await tokensFrom(await web(`${LOGIN}/oauth/token`, form({ grant_type: 'authorization_code', code, code_verifier: this.verifier, client_id: WEBSITE.client, redirect_uri: WEBSITE.back }))) };
    }
    if (status === 429 || status === 403) throw this.trouble(place);
    if (at.pathname === '/u/login/password') throw new UserError('ecobee doesn’t accept that password. Please check it.');
    if (/^\/u\/mfa-(otp|sms)-challenge$/.test(at.pathname)) { this.challenge = at; return { code: at.pathname.includes('sms') ? 'sms' : 'app' }; }
    if (at.pathname.startsWith('/u/mfa-')) throw new UserError('Your ecobee account confirms sign-ins by email or a notification, which doesn’t work here. In your ecobee account, choose text messages or an authenticator app instead.');
    throw this.trouble(place);
  }

  /** The code from a text message or an authenticator app. Resolves like `start`: the same question again means it was wrong. */
  async code(code) { return this.arrive(await this.answer(this.challenge, { code })); }
}

async function tokensFrom(res, old) {
  const t = await res.json().catch(() => ({}));
  if (res.ok && t.access_token && (t.refresh_token || old)) return { access: t.access_token, token: t.refresh_token ?? old, until: Date.now() + (t.expires_in ?? 3600) * 1000 };
  if (t.error === 'invalid_grant') throw new UserError(AGAIN, 'refused');
  throw Object.assign(new Error(`ecobee sign-in: ${res.status} ${t.error ?? ''}`), { reason: t.error });
}

/** Signs in with an email address and password. Resolves to { tokens }, or { code, next } when a code is needed too: call `next` with it. */
export async function signIn(email, password) {
  const s = new SignIn();
  const next = async (code) => ({ ...await s.code(code), next });
  return { ...await s.start(email, password), next };
}

/** For a developer key: gets a short code to type at ecobee.com. `check` resolves to the tokens, or to null while it wasn't typed yet. */
export async function linkKey(key) {
  const res = await web(`${API}/authorize?${new URLSearchParams({ response_type: 'ecobeePin', client_id: key, scope: 'smartWrite' })}`);
  const a = await res.json().catch(() => ({}));
  if (!a.ecobeePin || !a.code) throw new UserError('ecobee doesn’t know that developer key. Please check it, or leave it empty and sign in with your email address and password.');
  return { pin: a.ecobeePin, minutes: a.expires_in ?? 10, async check() {
    const answer = await web(`${API}/token?${new URLSearchParams({ grant_type: 'ecobeePin', code: a.code, client_id: key })}`, { method: 'POST' });
    try { return await tokensFrom(answer); } catch (e) {
      if (e.reason === 'authorization_pending' || e.reason === 'slow_down') return null;
      throw e.code === 'refused' || e.reason ? new UserError('That code is no longer valid. Choose Connect to get a new one.', 'start-over') : e;
    }
  } };
}

/** An account that's signed in. `saved` holds { key?, access, token, until }, and `keep` is told the new ones, because each token works only once. */
export class Account {
  constructor(saved, keep = () => {}) { this.saved = { ...saved }; this.keep = keep; this.renewing = null; }

  renew() {
    this.renewing ??= (async () => {
      const { key, token } = this.saved;
      const data = { grant_type: 'refresh_token', refresh_token: token, client_id: key || WEBSITE.client };
      const fresh = await tokensFrom(await (key ? web(`${API}/token?${new URLSearchParams(data)}`, { method: 'POST' }) : web(`${LOGIN}/oauth/token`, form(data))), token);
      Object.assign(this.saved, fresh);
      this.keep(fresh);
    })().finally(() => { this.renewing = null; });
    return this.renewing;
  }

  async call(method, path, body) {
    if (this.saved.until < Date.now() + 60_000) await this.renew();
    for (let turn = 0; ; turn++) {
      const res = await web(`${API}/1/${path}`, { method, headers: { Authorization: `Bearer ${this.saved.access}`, 'Content-Type': 'application/json;charset=UTF-8' }, ...(body && { body: JSON.stringify(body) }) });
      const answer = await res.json().catch(() => ({}));
      const code = answer.status?.code ?? (res.ok ? 0 : undefined);
      if (res.ok && code === 0) return answer;
      if (turn === 0 && (code === 14 || res.status === 401)) { await this.renew(); continue; }
      if (code === 1 || code === 16 || res.status === 401) throw new UserError(AGAIN, 'refused');
      if (res.status === 429) throw new UserError('ecobee says it got too many requests. Wait a while, then try again.', 'busy');
      throw Object.assign(new Error(`ecobee: ${res.status} ${code ?? ''} ${answer.status?.message ?? ''}`), { answered: Boolean(answer.status) });
    }
  }

  async thermostats() {
    const selection = { selectionType: 'registered', selectionMatch: '', includeRuntime: true, includeSensors: true, includeProgram: true, includeEvents: true, includeSettings: true };
    return (await this.call('GET', `thermostat?${new URLSearchParams({ json: JSON.stringify({ selection }) })}`)).thermostatList ?? [];
  }

  /** @param change { thermostat } for settings, or { functions } such as a hold */
  change(id, change) { return this.call('POST', 'thermostat?format=json', { selection: { selectionType: 'thermostats', selectionMatch: String(id) }, ...change }); }
}
