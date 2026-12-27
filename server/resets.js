// Forgot the password? Someone gets a link by email to choose a new one. Local accounts have no email address, so the owner sets theirs.
import { createHash, randomBytes } from 'node:crypto';
import { atHome } from './lib/certificate.js';
import { UserError } from './core/errors.js';
import { cleanAddress, resetMail } from './core/mail.js';
import { isThisComputer } from './homes.js';

const HOUR = 3_600_000;
const MOST_EACH = 3; // emails to one person in an hour, so nobody can flood them
const MOST = 30;
const ADDRESSES = 10;
const digest = (token) => createHash('sha256').update(token).digest('hex');

export class Resets {
  constructor({ store, accounts, hub }) {
    Object.assign(this, { store, accounts, hub });
    this.open = new Map(); // key of the link -> { userId, until }
    this.sent = []; // { userId, at }
  }

  /**
   * Remembers the addresses an owner uses. Whoever asks for a link isn't signed in and could pretend to be at any address,
   * and the email would then send someone to a page that isn't Porchlight. So a link only goes to one of these.
   */
  remember(origin) {
    const { data } = this.store;
    if (data.addresses.includes(origin) || isThisComputer(origin)) return;
    data.addresses = [origin, ...data.addresses].slice(0, ADDRESSES);
    this.store.save();
  }

  address(origin) {
    const { addresses, home } = this.store.data;
    return addresses.includes(origin) ? origin : home.address || addresses[0];
  }

  /** Whether links can be sent at all. The sign-in page says what to do when they can't. */
  get works() { return Boolean(this.store.data.mail && this.address()); }

  /** Says nothing about who has an account: the answer is always the same, and it doesn't wait for the email. */
  ask({ email }, origin) {
    const to = cleanAddress(email);
    if (!this.works) throw new UserError('Porchlight can’t send emails yet. Ask the owner of this home to give you a new password, in Settings, People.');
    this.sent = this.sent.filter((s) => s.at > Date.now() - HOUR);
    for (const [key, r] of this.open) if (r.until < Date.now()) this.open.delete(key);
    for (const user of this.accounts.users.filter((u) => !u.local && u.email?.toLowerCase() === to.toLowerCase())) {
      if (this.sent.length >= MOST || this.sent.filter((s) => s.userId === user.id).length >= MOST_EACH) break;
      this.sent.push({ userId: user.id, at: Date.now() });
      this.send(user, origin).catch((e) => this.hub.note(`Couldn’t email ${user.name} a link for a new password. ${e instanceof UserError ? e.message : 'Try again in a few minutes.'}`, { icon: 'alert' }));
    }
    return null;
  }

  async send(user, origin) {
    const { data } = this.store;
    const token = randomBytes(32).toString('base64url');
    const base = this.address(origin);
    const name = new URL(base).hostname.replace(/^\[|\]$/g, '');
    this.open.set(digest(token), { userId: user.id, until: Date.now() + HOUR });
    await this.hub.mailer.sendNow(data.mail, user.email, resetMail({ home: data.home.name, name: user.name, link: `${base}/#/reset/${token}`, inside: atHome(name) || !name.includes('.') }));
  }

  find(token) {
    const r = this.open.get(digest(String(token ?? '')));
    const user = r && r.until > Date.now() && this.accounts.users.find((u) => u.id === r.userId && !u.local);
    if (!user) throw new UserError('This link doesn’t work any more. Links work once, for an hour. Choose “Forgot your password?” on the sign-in page to get a new one.', 'reset');
    return user;
  }

  look(token) { return { name: this.find(token).name }; }

  async finish({ token, password }) {
    this.find(token);
    const hash = await this.accounts.hash(password);
    const user = this.find(token); // again after the slow part, so a link works once
    this.forget(user.id);
    user.password = hash;
    this.accounts.signOutEverywhere(user.id);
    this.hub.note(`${user.name} chose a new password with a link from an email`, { icon: 'check' });
    return user;
  }

  /** Older links stop working when the password, or the address they went to, changes. */
  forget(userId) { for (const [key, r] of this.open) if (r.userId === userId) this.open.delete(key); }
}
