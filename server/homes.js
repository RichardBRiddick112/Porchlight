// One account for several homes. Every home runs its own Porchlight and there's no company in between, so the homes agree with each other:
// - An account lives in one home, with its password. Other homes are added to it, and let that person in without a password of their own.
// - The two homes never talk to each other. The browser carries everything, in the part of the address after #, which isn't sent to a server.
//   So it also works when they're on networks that can't reach each other.
//
// Adding: the account's home sends the browser to #/link/… of the other home. There the person signs in one last time, or uses an invitation.
// The other home makes a secret for the two of them and sends the browser back with it, to #/homes/added/….
// Opening: the account's home signs a ticket with that secret, and the other home accepts it at #/arrive/…, once and for 15 minutes.
// That's long enough to sign in at Porchlight Cloud on mobile data when the internet at home is out, and then go back to the Wi-Fi.
// It only works in that direction. The other home, and whoever owns it, can't use the secret to get into the account's home.
//
// user.homes: what this account can open: { id, name, url, link, secret }. `id` is the other home's own id.
// user.linked: which homes may open this account: { link, secret, id, name, url, homes, email, cloud }. `homes` are that account's other homes, to switch to.
//   `email` is what Porchlight Cloud says the account's address is, for the owner's list of people. `cloud` when they signed in to it here, see cloud.js.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { atHome } from './lib/certificate.js';
import { UserError } from './core/errors.js';

const MOST = 20;
const PENDING = 15 * 60_000;
const TICKET = 15 * 60_000;
const CLOCKS = 5 * 60_000; // how far the clocks of two homes can be apart
const pack = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const line = (value, max = 60) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const sign = (secret, text) => createHmac('sha256', secret).update(text).digest();
const random = () => randomBytes(24).toString('base64url');

/** Accepts what people type, such as "192.168.1.20", and gives the address of that Porchlight. */
export function cleanHome(input) {
  const text = String(input ?? '').trim();
  const wrong = () => new UserError('That address doesn’t look right. It’s what you see in the browser when you open that home, such as http://192.168.1.20:8300.');
  if (!text || text.length > 300) throw wrong();
  let url;
  const typed = /^https?:\/\//i.test(text);
  try { url = new URL(typed ? text : `http://${text}`); } catch { throw wrong(); }
  if (!url.hostname || (/^[a-z]+:\/\//i.test(text) && !typed)) throw wrong();
  if (!typed) {
    const name = url.hostname.replace(/^\[|\]$/g, '');
    if (atHome(name) || !name.includes('.')) { if (!url.port && !/:80(\/|$)/.test(text)) url.port = '8300'; } else url.protocol = 'https:';
  }
  return url.origin;
}
export const isThisComputer = (url) => process.env.PORCHLIGHT_ALLOW_LOOPBACK !== '1' && /^(localhost|127\..*|\[::1\])$/.test(new URL(url).hostname);

export class Homes {
  constructor({ store, accounts, invites, hub }) {
    Object.assign(this, { store, accounts, invites, hub });
    this.pending = new Map(); // homes that are being added: state -> { userId, url, until }
    this.used = new Map(); // tickets that were used -> until when they'd work
  }

  /** What tells homes apart, also when their address or name changes. */
  get id() {
    if (!this.store.data.homeId) { this.store.data.homeId = random(); this.store.save(); }
    return this.store.data.homeId;
  }

  /** For the screens of this person: where they can go. The secrets stay here. */
  list(user) {
    const own = (user.homes ?? []).map(({ id, name, url }) => ({ id, name, url, how: 'open' }));
    const seen = new Set([this.id, ...own.map((h) => h.id)]);
    const more = (h) => { if (seen.has(h.id)) return []; seen.add(h.id); return [h]; };
    const back = (user.linked ?? []).flatMap((l) => more({ id: l.id, name: l.name, url: l.url, how: 'account' }));
    // The account's other homes. They let this browser in themselves, or ask the account's home.
    const others = (user.linked ?? []).flatMap((l) => l.homes.flatMap((h) => more({ ...h, how: 'via', via: l.url })));
    return [...own, ...back, ...others];
  }

  // ---- the home where the account is --------------------------------------

  /** Starts adding a home. Says where the browser should go. */
  begin({ url, invite }, user, origin) {
    if (user.local) throw new UserError('A local account only works in this home. Sign in with your own account to add another one.');
    const to = cleanHome(url);
    if (to === origin) throw new UserError('That’s the address of this home. Type the address of the other one.');
    if ((user.homes ?? []).length >= MOST) throw new UserError(`An account can have ${MOST} homes at most.`);
    for (const [k, p] of this.pending) if (p.until < Date.now()) this.pending.delete(k);
    if (this.pending.size > 200) this.pending.clear();
    const state = random();
    this.pending.set(state, { userId: user.id, url: to, until: Date.now() + PENDING });
    return { go: `${to}/#/link/${pack({ from: origin, home: this.store.data.home.name, id: this.id, person: user.name, state, ...(invite && { invite: String(invite) }) })}` };
  }

  /** The browser is back from the other home, with the secret. */
  finish({ state, link, secret, id, name }, user) {
    const p = this.pending.get(String(state));
    if (!p || p.userId !== user.id || p.until < Date.now()) throw new UserError('Adding that home took too long. Please try again.');
    if (![link, secret, id].every((x) => typeof x === 'string' && /^[\w-]{20,100}$/.test(x))) throw new UserError('The other home gave an answer that couldn’t be used. Update Porchlight in both homes, then try again.');
    if (id === this.id) throw new UserError('That’s this home. Type the address of the other one.');
    this.pending.delete(String(state));
    const home = { id, name: line(name) || 'Another home', url: p.url, link, secret };
    user.homes = [...(user.homes ?? []).filter((h) => h.id !== id), home];
    this.hub.changed();
    return { id, name: home.name };
  }

  mine(user, id) {
    const home = (user.homes ?? []).find((h) => h.id === id);
    if (!home) throw new UserError('That home isn’t part of your account any more. You can add it again in Settings, Homes.', 'missing');
    return home;
  }

  /** Where the browser should go to open another home, signed in. */
  open({ id }, user, origin) {
    const home = this.mine(user, id);
    const here = isThisComputer(origin) && this.store.data.home.address ? this.store.data.home.address : origin;
    const ticket = pack({ link: home.link, at: Date.now(), once: random(), id: this.id, name: this.store.data.home.name, url: here, homes: user.homes.filter((h) => h !== home).map((h) => ({ id: h.id, name: h.name, url: h.url })) });
    return { go: `${home.url}/#/arrive/${ticket}.${sign(home.secret, ticket).toString('base64url')}` };
  }

  move({ id, url }, user) { this.mine(user, id).url = cleanHome(url); this.hub.changed(); }

  /** Takes a home off the account, or stops another home from opening this one. */
  forget({ id }, user) {
    user.homes = (user.homes ?? []).filter((h) => h.id !== id);
    user.linked = (user.linked ?? []).filter((l) => l.id !== id);
    this.hub.changed();
  }

  /** Which accounts from elsewhere open this home as this person, for the owner's list. */
  from = (user) => (user.linked ?? []).map(({ id, name, email }) => ({ id, name, email: email ?? '' }));

  /** The owner stops one of those accounts. */
  unlink({ id, from }) {
    const user = this.accounts.users.find((u) => u.id === id);
    if (!user) throw new UserError('That person no longer has an account.', 'missing');
    if (!user.password) throw new UserError(`${user.name} has no password for this home, so this is their only way in. Remove ${user.name} from the list instead, or give them a password first.`);
    user.linked = (user.linked ?? []).filter((l) => l.id !== from);
    this.accounts.signOutEverywhere(user.id);
    this.hub.changed();
  }

  // ---- the other home -----------------------------------------------------

  /** Lets an account from another home in from now on. Whoever asks has shown who they are here: with their password, or with an invitation. */
  async link({ from, home, id, state, invite, name, password }, address) {
    const url = cleanHome(from);
    if (typeof id !== 'string' || !/^[\w-]{20,100}$/.test(id) || id === this.id) throw new UserError('That’s this home. Go back and type the address of the other one.');
    const user = invite ? await this.invites.accept({ token: invite, name }, { linked: true }) : await this.accounts.signIn({ name, password }, address);
    if (user.local) throw new UserError('That’s a local account, which only works in this home. Use your own account.');
    const link = { link: random(), secret: random(), id, name: line(home) || 'Another home', url, homes: [] };
    user.linked = [...(user.linked ?? []).filter((l) => l.id !== id), link].slice(-MOST);
    this.hub.note(`${user.name} can now open this home with their account from ${link.name}`, { icon: 'check' });
    this.hub.changed();
    return { user, go: `${url}/#/homes/added/${pack({ state: String(state ?? ''), link: link.link, secret: link.secret, id: this.id, name: this.store.data.home.name, invited: Boolean(invite) })}` };
  }

  /** Someone comes in from their account's home. */
  arrive({ ticket }) {
    const refused = (text) => new UserError(text, 'sign-in');
    const [body, proof] = String(ticket ?? '').slice(0, 20_000).split('.');
    let t;
    try { t = JSON.parse(Buffer.from(body, 'base64url')); } catch { /* handled below */ }
    const user = t && this.accounts.users.find((u) => u.linked?.some((l) => l.link === t.link));
    if (!user) throw refused('This home doesn’t know that account any more. Sign in with your name and password, or ask the owner for an invitation.');
    const l = user.linked.find((x) => x.link === t.link);
    const given = Buffer.from(proof ?? '', 'base64url');
    const right = sign(l.secret, body);
    if (given.length !== right.length || !timingSafeEqual(given, right)) throw refused('That link isn’t right. Go back to your other home and try again.');
    for (const [k, until] of this.used) if (until < Date.now()) this.used.delete(k);
    if (this.used.has(t.once)) throw refused('That link was used already. Go back to your other home and choose this one again.');
    const age = Date.now() - t.at;
    if (!(age < TICKET && age > -CLOCKS)) throw refused('That link is too old. Go back to your other home and choose this one again. If it keeps happening, check that the clocks of both computers are right.');
    this.used.set(t.once, Date.now() + TICKET + CLOCKS);
    // Its address and name may have changed since last time.
    const now = { name: line(t.name) || l.name, url: cleanHome(t.url), homes: (Array.isArray(t.homes) ? t.homes : []).slice(0, MOST).map((h) => ({ id: line(h.id, 100), name: line(h.name), url: cleanHome(h.url) })), email: line(t.email, 200) };
    if (JSON.stringify(now) !== JSON.stringify({ name: l.name, url: l.url, homes: l.homes, email: l.email })) { Object.assign(l, now); this.hub.changed(); }
    return { user, account: { name: l.name, url: l.url } };
  }

  /** Whether some account here comes from the home at that address. A link can't send people to any other place to sign in. */
  knows({ url }) {
    const from = cleanHome(url);
    const l = this.accounts.users.flatMap((u) => u.linked ?? []).find((x) => x.url === from);
    return l ? { name: l.name, url: l.url } : null;
  }
}
