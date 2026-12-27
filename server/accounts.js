import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { promisify } from 'node:util';
import { UserError } from './core/errors.js';
import { newId } from './core/hub.js';
import { cleanAddress } from './core/mail.js';

const scrypt = promisify(scryptCb);
const MONTHS_3 = 90 * 86_400_000;
const digest = (token) => createHash('sha256').update(token).digest('hex');
const tidy = (name) => String(name ?? '').trim().slice(0, 40);

/** `local` accounts are for shared screens and only work on the home's own network, see near.js. `hasPassword` says whether they have one here. Someone who comes in from another home doesn't need it. */
export const publicUser = (u) => ({ id: u.id, name: u.name, role: u.role, email: u.email ?? '', hasPassword: Boolean(u.password), local: Boolean(u.local) });

export class Accounts {
  constructor(store) {
    this.store = store;
    this.failures = new Map(); // who is guessing -> { count, until }
  }

  /** Picks up a new password left by reset-password.js. */
  applyReset(file) {
    let reset;
    try { reset = JSON.parse(readFileSync(file, 'utf8')); } catch { return; }
    const user = this.users.find((u) => u.id === reset.id);
    if (user && reset.password) { user.password = reset.password; this.signOutEverywhere(user.id); this.store.flush(); }
    rmSync(file, { force: true });
  }

  get users() { return this.store.data.users; }

  async hash(password) {
    if (typeof password !== 'string' || password.length < 8) throw new UserError('Use a password with at least 8 characters.');
    if (password.length > 200) throw new UserError('That password is too long.');
    const salt = randomBytes(16);
    return `${salt.toString('hex')}:${(await scrypt(password, salt, 32)).toString('hex')}`;
  }

  async check(user, password) {
    const [salt, hash] = (user?.password ?? `${'00'.repeat(16)}:${'00'.repeat(32)}`).split(':');
    const given = await scrypt(String(password ?? '').slice(0, 200), Buffer.from(salt, 'hex'), 32);
    return timingSafeEqual(given, Buffer.from(hash, 'hex')) && Boolean(user);
  }

  /**
   * @param options.linked for someone who comes in from another home and has no password here, see homes.js
   * @param options.allowed gives the invitation, or throws when it was used in the meantime
   */
  async create({ name, password, role, local, email }, { first = false, linked = false, allowed = null } = {}) {
    const clean = tidy(name);
    if (!clean) throw new UserError('Please enter a name.');
    const address = !local && String(email ?? '').trim() ? cleanAddress(email) : '';
    const hash = linked ? null : await this.hash(password);
    // Checked after the slow part, so two people pressing the button together can't both become the first owner.
    if (first && this.users.length) throw new UserError('This home is already set up. Please sign in.', 'forbidden');
    if (this.users.some((u) => u.name.toLowerCase() === clean.toLowerCase())) throw new UserError('Someone with that name already has an account here. Add a last name or an initial.');
    const invite = allowed?.();
    const user = { id: newId(), name: clean, role: !local && (invite?.role ?? role) === 'owner' ? 'owner' : 'member', password: hash, ...(local && { local: true }), ...(invite ? { email: invite.email } : address && { email: address }) };
    if (invite) this.store.data.invites = this.store.data.invites.filter((i) => i !== invite);
    this.users.push(user);
    this.store.save();
    return user;
  }

  async signIn({ name, password }, from) {
    const f = this.failures.get(from);
    if (f && f.count >= 5 && Date.now() < f.until) throw new UserError('Too many tries. Wait a minute, then try again.', 'slow-down');
    const typed = String(name ?? '').trim().toLowerCase();
    // An email address works too, unless people share it.
    const byEmail = this.users.filter((u) => typed && u.email?.toLowerCase() === typed);
    const user = this.users.find((u) => u.name.toLowerCase() === tidy(typed)) ?? (byEmail.length === 1 ? byEmail[0] : undefined);
    if (!(await this.check(user, password))) {
      if (this.failures.size > 1000) this.failures.clear();
      this.failures.set(from, { count: (f?.count ?? 0) + 1, until: Date.now() + 60_000 });
      throw new UserError('That name and password don’t match. Please try again.', 'sign-in');
    }
    this.failures.delete(from);
    return user;
  }

  startSession(user) {
    const token = randomBytes(32).toString('base64url');
    const { data } = this.store;
    data.sessions = data.sessions.filter((s) => s.expires > Date.now()).slice(-100);
    data.sessions.push({ id: digest(token), userId: user.id, expires: Date.now() + MONTHS_3 });
    this.store.save();
    return token;
  }

  bySession(token) {
    if (!token) return null;
    const id = digest(token);
    const s = this.store.data.sessions.find((x) => x.id === id);
    if (!s || s.expires < Date.now()) return null;
    if (s.expires < Date.now() + MONTHS_3 - 86_400_000) { s.expires = Date.now() + MONTHS_3; this.store.save(); }
    return this.users.find((u) => u.id === s.userId) ?? null;
  }

  endSession(token) {
    this.store.data.sessions = this.store.data.sessions.filter((s) => s.id !== digest(token ?? ''));
    this.store.save();
  }

  signOutEverywhere(userId) {
    this.store.data.sessions = this.store.data.sessions.filter((s) => s.userId !== userId);
    this.store.save();
  }

  remove(id) {
    const user = this.users.find((u) => u.id === id);
    if (!user) return;
    // Someone from another home can only get in while that home works, so that isn't enough.
    if (user.role === 'owner' && !this.users.some((u) => u !== user && u.role === 'owner' && u.password)) throw new UserError('A home needs an owner with a password. Choose one for yourself first, with Password.');
    this.store.data.users = this.users.filter((u) => u.id !== id);
    this.signOutEverywhere(id);
  }
}
