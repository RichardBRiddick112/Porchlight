// Notifications on phones and computers, also while Porchlight is closed there: which devices get them, what people asked for, and sending them.
//
// Two kinds. What a home should always say (water, smoke, a power outage, the doorbell) goes to everyone with notifications on, until they
// switch that off for themselves. Everything else someone makes: a trigger and a condition like an automation's, with their own words.
// Those run in automations.js, and belong to who made them: a member's only go to themselves, an owner's to whoever they choose.
//
// data.notices      made by people: an automation with one step, { type: 'notify', title, message, people, quiet }, plus
//                   userId (who made it), every (minutes it stays silent afterwards) and muted (people who switched it off for themselves)
// data.pushDevices  { id, userId, name, kind: 'app' or 'browser', endpoint, p256dh, auth, url, at, problem }. `url` is where a browser opened this home
// data.pushOff      ids of phones that someone took off the list by hand. The app offers itself again every time it opens, and then hears that it's off
// data.pushKeys     the key of this home, made when the first device is added
// user.tells        { alerts, door, upkeep }: false for what someone doesn't want. Missing means on.
import { UserError } from './errors.js';
import { newId } from './id.js';
import { clockWords } from './mail.js';
import { valueWords } from './triggers.js';

const WAITS = [15_000, 60_000, 5 * 60_000, 15 * 60_000, 40 * 60_000]; // an hour in total
const SETTLE = [1000, 2000, 4000, 8000]; // Google sometimes says it doesn't know a phone that it has only just added
const isNew = (device) => Date.now() - device.at < 10 * 60_000;
const MOST_WAITING = 200;
const MOST_DEVICES = 20; // for one person
const MOST_NOTICES = 200;
export const TELLS = ['alerts', 'door', 'upkeep'];
const DOOR_AGAIN = 20_000; // someone who presses three times is still one visitor

/** What people can put in their own words, filled in when it's sent. */
export const BLANKS = { device: 'Device', value: 'What it says', room: 'Room', time: 'Time', home: 'Home' };
const oneLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** @param facts what each blank stands for. One that nothing is known about leaves no gap. */
export const fill = (text, facts) => text.replace(/\{(\w+)\}/g, (all, k) => (Object.hasOwn(BLANKS, k) ? facts[k] ?? '' : all)).replace(/[ \t]{2,}/g, ' ').trim();

/** The facts for a rule that goes off now. Also used by the screen, to show how a message will look. */
export function factsOf({ home, devices, rooms }, trigger, now, value) {
  const d = trigger.type === 'device' ? devices[trigger.deviceId] : null;
  return { device: d?.name ?? '', value: d ? valueWords(trigger.prop, value ?? (trigger.op === 'is' ? trigger.value : undefined), d, home) : '', room: rooms.find((r) => r.id === d?.roomId)?.name ?? '', time: clockWords(now, home), home: home.name };
}

const canGet = (u) => u && !u.local;

/** The step of an automation, and the only step of a notification. */
export function cleanNotifyStep(data, a) {
  const people = [...new Set(Array.isArray(a.people) ? a.people : [])].filter((id) => canGet(data.users.find((u) => u.id === id)));
  if (!people.length) throw new UserError('Choose who gets the notification.');
  return { type: 'notify', people, title: oneLine(a.title, 80), message: String(a.message ?? '').trim().slice(0, 500), quiet: Boolean(a.quiet) };
}

export class Notifications {
  /** @param options from server/lib/webpush.js: `deliver`, `makeKeys`, `isPushService` and `isDevice`. */
  constructor(hub, { deliver, makeKeys, isPushService, isDevice, waits = WAITS, settle = SETTLE }) {
    Object.assign(this, { hub, deliver, makeKeys, isPushService, isDevice, waits, settle });
    this.waiting = new Set();
    this.rang = new Map(); // doorbell -> when it last rang
  }

  get data() { return this.hub.data; }
  person(id) { return this.data.users.find((u) => u.id === id); }
  devicesOf(userId) { return this.data.pushDevices.filter((d) => d.userId === userId); }

  // ---- phones and browsers ---------------------------------------------------

  /** The key a phone or browser needs before it can ask for notifications. */
  key() {
    if (!this.data.pushKeys) { this.data.pushKeys = this.makeKeys(); this.hub.store.save(); }
    return this.data.pushKeys.publicKey;
  }

  /** Adds a phone or browser, or updates where it can be reached. It always belongs to who's signed in on it. */
  add({ id, name, kind, endpoint, p256dh, auth, url, again = false }, user) {
    if (user.local) throw new UserError('This account is for a screen in the home. Sign in with your own account to get notifications.');
    if (!/^[\w-]{16,64}$/.test(id ?? '') || !this.isPushService(endpoint) || String(endpoint).length > 1000 || !this.isDevice({ p256dh, auth })) throw new UserError('This phone or browser gave an answer that Porchlight doesn’t understand. Try again.');
    if (again && this.data.pushOff.includes(id)) return { off: true };
    this.data.pushOff = this.data.pushOff.filter((x) => x !== id);
    const { pushDevices } = this.data;
    const old = pushDevices.find((d) => d.id === id);
    if (!old && this.devicesOf(user.id).length >= MOST_DEVICES) throw new UserError('You have notifications on too many phones and computers. Remove one first.');
    const next = { id, userId: user.id, name: oneLine(name, 40) || (kind === 'app' ? 'Phone' : 'Browser'), kind: kind === 'app' ? 'app' : 'browser', endpoint, p256dh, auth, ...(kind !== 'app' && /^https?:\/\/[^/\s]{1,200}$/.test(url ?? '') && { url }), at: Date.now() };
    if (again && old && ['userId', 'name', 'endpoint', 'p256dh', 'auth'].every((k) => old[k] === next[k])) return { id };
    this.data.pushDevices = [...pushDevices.filter((d) => d.id !== id && d.endpoint !== endpoint), next];
    this.hub.changed();
    return { id };
  }

  remove(id, user) {
    if (!this.data.pushDevices.some((d) => d.id === id && d.userId === user.id)) return;
    this.data.pushOff = [id, ...this.data.pushOff].slice(0, 100);
    this.data.pushDevices = this.data.pushDevices.filter((d) => d.id !== id || d.userId !== user.id);
    this.hub.changed();
  }

  /** Signed out everywhere, so nothing goes to a phone they may have lost. One that signs in again turns up by itself. */
  signedOut(userId) {
    if (!this.devicesOf(userId).length) return;
    this.data.pushDevices = this.data.pushDevices.filter((d) => d.userId !== userId);
    this.hub.changed();
  }

  /** Someone's account is gone. */
  forgetPerson(id) {
    this.data.pushDevices = this.data.pushDevices.filter((d) => d.userId !== id);
    for (const n of this.data.notices) { const [step] = n.actions; step.people = step.people.filter((p) => p !== id); n.muted = n.muted.filter((p) => p !== id); }
    for (const n of this.data.notices.filter((x) => x.userId === id || !x.actions[0].people.length)) this.drop(n.id);
    for (const a of this.data.automations) a.actions = a.actions.map((s) => (s.type === 'notify' ? { ...s, people: s.people.filter((p) => p !== id) } : s)).filter((s) => s.type !== 'notify' || s.people.length);
    this.hub.changed();
  }

  /** Right away, so someone sees whether it works. */
  async test({ id }, user) {
    const device = this.data.pushDevices.find((d) => d.id === id && d.userId === user.id);
    if (!device) throw new UserError('Notifications aren’t on for that phone or computer any more. Turn them on again.', 'missing');
    const payload = { ...this.payload({ title: this.data.home.name, body: 'Notifications work on this device.' }), url: device.url };
    const send = async (tries = 0) => {
      try { await this.deliver(this.data.pushKeys, device, payload); } catch (e) {
        if (e.reason !== 'gone' || !isNew(device) || tries >= this.settle.length) throw e;
        await new Promise((r) => { setTimeout(r, this.settle[tries]); });
        await send(tries + 1);
      }
    };
    try { await send(); } catch (e) {
      this.hub.log('notification failed:', e.message);
      if (e.reason === 'gone') { this.lose(device); throw new UserError('That phone or computer doesn’t accept notifications from this home any more. Turn them on again there.', 'missing'); }
      throw new UserError(e.reason === 'busy' ? 'The notification couldn’t get out. Check that your home has internet, then try again.' : 'The notification was refused. Turn notifications off and on again on that phone or computer.');
    }
  }

  lose(device) {
    this.data.pushDevices = this.data.pushDevices.filter((d) => d !== device);
    this.hub.changed();
  }

  // ---- what people made ----------------------------------------------------------

  /** @param rule trigger and condition, already checked */
  save({ id, name, step, every = 0, enabled }, rule, user) {
    const old = this.data.notices.find((n) => n.id === id);
    if (id && old?.userId !== user.id) throw new UserError('That notification isn’t here any more.', 'missing');
    if (!old && this.data.notices.length >= MOST_NOTICES) throw new UserError('There are too many notifications. Delete one first.');
    const owner = user.role === 'owner';
    if (!canGet(this.person(user.id))) throw new UserError('This account is for a screen in the home. Sign in with your own account to get notifications.');
    // A member can only write to themselves. What an owner chose for them isn't theirs to change.
    const action = cleanNotifyStep(this.data, { ...step, people: owner ? step?.people : [user.id] });
    const wait = Number(every);
    if (!Number.isFinite(wait) || wait < 0 || wait > 1440) throw new UserError('Please choose how often it may come.');
    const n = { id: old?.id ?? newId(), userId: user.id, name: oneLine(name, 60) || action.title || 'Notification', enabled: enabled !== false, ...rule, actions: [action], every: wait, muted: (old?.muted ?? []).filter((p) => action.people.includes(p)), lastRun: old?.lastRun ?? null };
    this.hub.automations.reset(n.id);
    if (old) this.data.notices[this.data.notices.indexOf(old)] = n; else this.data.notices.push(n);
    this.hub.changed();
    return { id: n.id };
  }

  /** On or off: for everyone when it's yours, otherwise only for you. */
  toggle({ id, enabled }, user) {
    const n = this.data.notices.find((x) => x.id === id && (x.userId === user.id || x.actions[0].people.includes(user.id)));
    if (!n) throw new UserError('That notification isn’t here any more.', 'missing');
    if (n.userId === user.id) { n.enabled = Boolean(enabled); delete n.problem; this.hub.automations.reset(id); } else n.muted = enabled ? n.muted.filter((p) => p !== user.id) : [...new Set([...n.muted, user.id])];
    this.hub.changed();
  }

  drop(id) {
    this.hub.automations.reset(id);
    this.data.notices = this.data.notices.filter((n) => n.id !== id);
  }
  delete(id, user) {
    if (!this.data.notices.some((n) => n.id === id && n.userId === user.id)) return;
    this.drop(id);
    this.hub.changed();
  }

  setTells(what, on, user) {
    const me = this.person(user.id);
    if (!TELLS.includes(what) || !canGet(me)) throw new UserError('Please choose what to hear about.');
    me.tells = { ...me.tells, [what]: Boolean(on) };
    this.hub.changed();
  }

  // ---- telling people ------------------------------------------------------------

  payload({ title, body, kind = 'normal', page = '' }) {
    const { home, homeId } = this.data;
    return { id: newId(), home: homeId, name: home.name, title, body, kind, page, at: Date.now() };
  }

  /** The step of an automation or notification. @param event its name, when, and what set it off @param rule its trigger and who muted it */
  run(step, event, rule) {
    const facts = factsOf(this.data, rule.trigger, event.at, event.value);
    const title = fill(step.title, facts);
    const body = fill(step.message, facts) || `${event.what}.`;
    const device = rule.trigger.type === 'device' && this.data.devices[rule.trigger.deviceId];
    this.tell(step.people.filter((id) => !rule.muted?.includes(id)), { title: title || this.data.home.name, body, kind: step.quiet ? 'quiet' : 'normal', page: device?.roomId ? `rooms/${device.roomId}` : '' });
  }

  /** What the home says by itself, to everyone who didn't switch it off. */
  announce(what, message) { this.tell(this.data.users.filter((u) => canGet(u) && u.tells?.[what] !== false).map((u) => u.id), message); }

  onState(id, prev, next, changed) {
    if (!changed.includes('visitor') || !next.visitor || prev.visitor === undefined) return;
    const now = Date.now();
    if (now - (this.rang.get(id) ?? 0) < DOOR_AGAIN) return;
    this.rang.set(id, now);
    this.announce('door', { title: 'Someone is at the door', body: `${this.data.devices[id].name}, ${clockWords(new Date(now), this.data.home)}`, kind: 'urgent' });
  }

  /** Never waited for: a push service that's slow holds up nothing in the home. */
  tell(people, message) {
    const payload = this.payload(message);
    for (const device of this.data.pushDevices.filter((d) => people.includes(d.userId))) {
      if (this.waiting.size >= MOST_WAITING) { this.hub.log('too many notifications are waiting'); return; }
      const job = { device, payload, tries: 0 };
      this.waiting.add(job);
      this.attempt(job);
    }
  }

  async attempt(job) {
    const { device, payload } = job;
    const over = () => this.waiting.delete(job);
    // Removed in the meantime, or on again with another address.
    const now = this.data.pushDevices.find((d) => d.id === device.id && d.userId === device.userId);
    if (!now) { over(); return; }
    try {
      await this.deliver(this.data.pushKeys, now, { ...payload, url: now.url }, { urgent: payload.kind !== 'quiet' });
      over();
      if (now.problem) { delete now.problem; this.hub.changed(); }
    } catch (e) {
      this.hub.log('notification failed:', e.message);
      const settling = e.reason === 'gone' && isNew(now) && job.tries < this.waits.length;
      if (e.reason === 'gone' && !settling) { over(); this.lose(now); return; }
      if (!this.waiting.has(job)) return; // stopped
      if ((settling || e.reason === 'busy') && job.tries < this.waits.length) {
        job.timer = setTimeout(() => this.attempt(job), this.waits[job.tries]);
        job.timer.unref?.();
        job.tries += 1;
        return;
      }
      over();
      now.problem = e.reason === 'busy' ? 'The last notification couldn’t get out, because your home had no internet.' : 'The last notification was refused. Turn notifications off and on again there.';
      this.hub.changed();
    }
  }

  stop() {
    for (const job of this.waiting) clearTimeout(job.timer);
    this.waiting.clear();
  }

  /** For one person's screens. Nobody sees the notifications that others made for themselves, or where devices are reached. */
  view(user) {
    const { notices } = this.data;
    const shown = ({ id, userId, name, enabled, trigger, condition, actions, every, lastRun, problem }) => ({ id, name, enabled, trigger, condition, step: actions[0], every, lastRun, problem: problem ?? '', by: userId });
    return {
      works: canGet(user),
      devices: this.devicesOf(user.id).map(({ id, name, kind, at, problem }) => ({ id, name, kind, at, problem: problem ?? '' })),
      mine: notices.filter((n) => n.userId === user.id).map(shown),
      others: notices.filter((n) => n.userId !== user.id && n.enabled && n.actions[0].people.includes(user.id)).map((n) => ({ ...shown(n), enabled: !n.muted.includes(user.id), by: this.person(n.userId)?.name ?? '' })),
      tells: Object.fromEntries(TELLS.map((k) => [k, this.person(user.id)?.tells?.[k] !== false])),
      /** Who has it on somewhere, for whoever chooses who gets one. */
      reached: user.role === 'owner' ? [...new Set(this.data.pushDevices.map((d) => d.userId))] : [],
    };
  }
}
