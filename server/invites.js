// Invitations: the owner sends one to an email address, and whoever opens its link makes their own account.
import { createHash, randomBytes } from 'node:crypto';
import { atHome } from './lib/certificate.js';
import { UserError } from './core/errors.js';
import { newId } from './core/hub.js';
import { cleanAddress, inviteMail } from './core/mail.js';
import { cleanHome, isThisComputer } from './homes.js';

const WEEK = 7 * 86_400_000;
const MOST = 50;
const digest = (token) => createHash('sha256').update(token).digest('hex');
/** For the owner's list. The link itself is only in the email. */
const publicInvite = ({ id, email, role, expires }) => ({ id, email, role, expires, late: expires < Date.now() });

export class Invites {
  constructor({ store, accounts, hub }) { Object.assign(this, { store, accounts, hub }); }

  get all() { return this.store.data.invites; }
  list() { return this.all.map(publicInvite); }

  /** Sends one, or a new one to the same address, which replaces the old link. It's only kept once the email got out. */
  async send({ email, role, address }, by, origin) {
    const { data } = this.store;
    const { mail } = data;
    if (!mail) throw new UserError('Set up the account to send from first, in Settings, Email.');
    const to = cleanAddress(email);
    const same = (x) => x?.toLowerCase() === to.toLowerCase();
    const known = data.users.find((u) => same(u.email));
    if (known) throw new UserError(`${known.name} already has an account with that address.`);
    if (this.all.length >= MOST && !this.all.some((i) => same(i.email))) throw new UserError('Too many invitations are open. Remove one first.');
    const base = cleanHome(address || origin);
    if (isThisComputer(base)) throw new UserError('That address only works on this computer. Type the one that phones use to open Porchlight, such as http://192.168.1.20:8300.');
    const token = randomBytes(32).toString('base64url');
    const name = new URL(base).hostname.replace(/^\[|\]$/g, '');
    await this.hub.mailer.sendNow(mail, to, inviteMail({ home: data.home.name, by, link: `${base}/#/join/${token}`, inside: atHome(name) || !name.includes('.') }));
    if (address) data.home.address = base;
    const invite = { id: newId(), key: digest(token), email: to, role: role === 'owner' ? 'owner' : 'member', by, expires: Date.now() + WEEK };
    data.invites = [...this.all.filter((i) => !same(i.email)), invite];
    this.hub.changed();
    return publicInvite(invite);
  }

  /** Sends the same person a new link. */
  again(id, by, origin) {
    const old = this.all.find((i) => i.id === id);
    if (!old) throw new UserError('That invitation isn’t there any more.', 'missing');
    return this.send({ email: old.email, role: old.role, address: this.store.data.home.address }, by, origin);
  }

  remove(id) { this.store.data.invites = this.all.filter((i) => i.id !== id); this.hub.changed(); }

  find(token) {
    const key = digest(String(token ?? ''));
    const invite = this.all.find((i) => i.key === key);
    if (!invite || invite.expires < Date.now()) throw new UserError('This invitation doesn’t work any more. Links work once, for a week. Ask the owner of the home to send a new one.', 'invite');
    return invite;
  }

  /** What the page behind the link shows, before anyone has an account. */
  look(token) {
    const { email, role, by } = this.find(token);
    return { email, role, by, homeName: this.store.data.home.name };
  }

  /** @param password empty for someone who comes from another home, see homes.js */
  async accept({ token, name, password }, { linked = false } = {}) {
    this.find(token);
    // Looked up again after the slow part, so one link can't make two accounts.
    const user = await this.accounts.create({ name, password }, { linked, allowed: () => this.find(token) });
    this.hub.note(`${user.name} accepted the invitation and has an account now`, { icon: 'check' });
    this.hub.changed();
    return user;
  }
}
