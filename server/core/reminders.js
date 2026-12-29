// What people should know about: water, smoke, a power outage, a battery that's almost empty, and upkeep such as a new air filter.
//
// Two kinds. An alert is something a sensor says right now, and it's on every open screen until it's over. A reminder can wait:
// it's on the home page from the day it's due until someone has done it. Low batteries are reminders too.
// It works before anyone sets anything up: every sensor counts, unless the owner takes it out. Emails only go to people the owner chose.
//
// data.reminders:
//   list     upkeep: { id, name, icon, note, every: { n, unit }, due: "2026-12-28", done: { at, by } or null }
//   people   user ids who also get an email
//   skip     "leak:<device id>": sensors the owner doesn't want to hear about, by what they notice
//   told     "leak:<device id>" -> { at, over }: what's going on, so that a restart doesn't tell it again
//   mailed   key of a reminder -> the last day people were told
//   later    key of a reminder -> the day it's back, after someone put it off
import { UserError } from './errors.js';
import { newId } from './id.js';
import { clockWords } from './mail.js';
import { localTime } from './time.js';

const TICK = 20_000;
const AGAIN = 30 * 60_000; // a sensor that goes on and off keeps being the same alert for this long
const TELLS = 9 * 60; // reminders are for the morning, not for the middle of the night
const REPEATS = 7; // days until something that isn't done is told again
const LATER = 7;
const LOW = 15;
const FULL = 20; // a battery that recovers a little in a warm room isn't a new one
const MOST = 60;
const DAY = 86_400_000;

export const UNITS = { days: 365, weeks: 104, months: 60, years: 10 };
export const ICONS = ['bell', 'air', 'water', 'smoke', 'battery', 'tools', 'washer', 'leaf'];
/** What a sensor can notice. `title` is what people read first. */
export const ALERTS = {
  leak: { title: (name) => `Water detected: ${name}`, over: (name) => `${name} is dry again`, icon: 'leak' },
  smoke: { title: (name) => `Smoke detected: ${name}`, over: (name) => `${name} no longer detects smoke`, icon: 'smoke' },
  outage: { title: (name) => `The power is out, and ${name} runs on its battery`, over: () => 'The power is back', icon: 'outage' },
};
export const WATCHES = [...Object.keys(ALERTS), 'battery'];

export const emptyReminders = () => ({ list: [], people: [], skip: [], told: {}, mailed: {}, later: {} });

/** Whether a device can tell this. A vacuum, a tablet and a backup battery charge themselves. */
export function canTell(d, what) {
  if (d.state[what] == null) return false;
  return what !== 'battery' || (d.kind !== 'vacuum' && d.meta.icon !== 'tablet' && d.state.outage === undefined);
}

const asDate = (day) => new Date(`${day}T00:00:00Z`);
const dayOf = (date) => date.toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((asDate(b) - asDate(a)) / DAY);
/** A day later on the calendar. A month after January 31 is the last day of February. */
export function after(day, { n, unit }) {
  const d = asDate(day);
  if (unit === 'days' || unit === 'weeks') return dayOf(new Date(+d + n * (unit === 'weeks' ? 7 : 1) * DAY));
  const months = d.getUTCFullYear() * 12 + d.getUTCMonth() + n * (unit === 'years' ? 12 : 1);
  const [year, month] = [Math.floor(months / 12), months % 12];
  return dayOf(new Date(Date.UTC(year, month, Math.min(d.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate()))));
}
const isDay = (day) => /^\d{4}-\d{2}-\d{2}$/.test(day ?? '') && !Number.isNaN(+asDate(day)) && dayOf(asDate(day)) === day;

export class Reminders {
  constructor(hub) {
    this.hub = hub;
    this.shown = '';
  }

  get data() { return this.hub.data.reminders; }

  start() {
    this.timer = setInterval(() => this.tick(), TICK);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); }

  today(now) { return localTime(now, this.hub.data.home.tz).day; }

  /** Every sensor that counts, as [device, what it notices, key]. */
  watched() {
    return this.hub.devices().filter((d) => !d.hidden).flatMap((d) => WATCHES.filter((w) => canTell(d, w)).map((w) => [d, w, `${w}:${d.id}`])).filter(([, , key]) => !this.data.skip.includes(key));
  }

  // ---- what's going on -------------------------------------------------------

  onState(id, changed, now = new Date()) { if (changed.some((k) => WATCHES.includes(k))) this.look(now); }

  /** Compares what the sensors say with what people were told. A sensor that hasn't said anything since the start changes nothing. */
  look(now = new Date()) {
    const { told, mailed, later } = this.data;
    const before = JSON.stringify(told);
    const watched = this.watched();
    for (const [d, what, key] of watched) {
      const old = told[key];
      const on = what === 'battery' ? d.state.battery <= (old ? FULL : LOW) : Boolean(d.state[what]);
      if (what === 'battery') {
        if (on && !old) told[key] = { at: +now };
        if (!on && old) for (const list of [told, mailed, later]) delete list[key];
        continue;
      }
      if (on && old && !old.over) continue;
      if (on) {
        const again = old && +now - old.over < AGAIN;
        told[key] = { at: again ? old.at : +now };
        if (!again) this.alarm(d, what, now);
      } else if (old && !old.over) {
        old.over = +now;
        this.hub.note(ALERTS[what].over(d.name), { icon: 'check' });
      }
    }
    for (const [key, t] of Object.entries(told)) if (t.over && +now - t.over >= AGAIN) delete told[key];
    if (JSON.stringify(told) !== before) this.hub.changed();
  }

  alarm(d, what, now) {
    const title = ALERTS[what].title(d.name);
    this.hub.note(title, { icon: ALERTS[what].icon });
    const room = this.hub.data.rooms.find((r) => r.id === d.roomId);
    this.hub.notifications?.announce('alerts', { title, body: `${room ? `${room.name}, ` : ''}${clockWords(now, this.hub.data.home)}`, kind: 'urgent' });
    this.mail(title, `${title}${room ? `, in the room ${room.name}` : ''}. This started at ${clockWords(now, this.hub.data.home)}.`, now);
  }

  tick(now = new Date()) {
    this.look(now);
    this.tell(now);
    // Something becomes due without anything happening in the home, so the screens have to hear it from here.
    const shows = JSON.stringify([this.alerts(), this.due(now)]);
    if (shows !== this.shown && this.shown) this.hub.emit({ type: 'data' });
    this.shown = shows;
  }

  /** Once in the morning, everything that's due and hasn't been told this week, in one email. */
  tell(now) {
    const { day, minutes } = localTime(now, this.hub.data.home.tz);
    if (minutes < TELLS) return;
    const { mailed } = this.data;
    const news = this.due(now).filter((r) => !mailed[r.key] || daysBetween(mailed[r.key], day) >= REPEATS);
    if (!news.length) return;
    for (const r of news) { mailed[r.key] = day; this.hub.note(`Reminder: ${r.title}`, { icon: 'bell' }); }
    this.hub.changed();
    const lines = news.map((r) => `${r.title}. ${r.text}.${r.note ? ` ${r.note}` : ''}`);
    this.hub.notifications?.announce('upkeep', { title: news.length === 1 ? news[0].title : `${news.length} reminders for your home`, body: news.length === 1 ? `${news[0].text}.` : news.map((r) => r.title).join(', ') });
    this.mail(news.length === 1 ? news[0].title : `${news.length} reminders for your home`, news.length === 1 ? lines[0] : lines.map((l) => `• ${l}`).join('\n'), now);
  }

  mail(subject, message, at) {
    const { data, mailer } = this.hub;
    const people = this.people().filter((id) => data.users.find((u) => u.id === id).email);
    if (!people.length || !mailer) return;
    const event = { name: subject, what: subject, at, from: `Sent by the reminders of ${data.home.name}. The owner chooses who gets them in Settings, Reminders.` };
    mailer.send({ people, others: [], subject, message, cameraId: null }, event).catch((e) => this.hub.log('email failed:', e.message));
  }

  people() { return this.data.people.filter((id) => this.hub.data.users.some((u) => u.id === id)); }

  // ---- what the screens show ---------------------------------------------------

  alerts() {
    const { rooms, home } = this.hub.data;
    return this.watched().flatMap(([d, what, key]) => {
      const t = what !== 'battery' && this.data.told[key];
      if (!t || t.over) return [];
      return [{ key, what, deviceId: d.id, title: ALERTS[what].title(d.name), text: [rooms.find((r) => r.id === d.roomId)?.name, `since ${clockWords(t.at, home)}`, !d.online && 'not responding now'].filter(Boolean).join(', '), at: t.at }];
    }).sort((a, b) => b.at - a.at);
  }

  /** What there is to do, longest waiting first, without what someone put off. */
  due(now = new Date()) {
    const today = this.today(now);
    const { list, told, later } = this.data;
    const upkeep = list.filter((r) => r.due <= today).sort((a, b) => a.due.localeCompare(b.due)).map((r) => {
      const late = daysBetween(r.due, today);
      return { key: `upkeep:${r.id}`, id: r.id, icon: r.icon, title: r.name, text: !late ? 'Due today' : late === 1 ? 'Due since yesterday' : `Due for ${late} days`, note: r.note };
    });
    const batteries = this.watched().filter(([, what, key]) => what === 'battery' && told[key]).map(([d, , key]) => ({ key, id: null, icon: 'battery', title: `Low battery: ${d.name}`, text: `${Math.round(d.state.battery)}% left`, note: '' }));
    return [...upkeep, ...batteries].filter((r) => !(later[r.key] > today));
  }

  snapshot(now = new Date()) {
    const { list, skip } = this.data;
    return { alerts: this.alerts(), due: this.due(now), today: this.today(now), list: list.toSorted((a, b) => a.due.localeCompare(b.due)), people: this.people(), skip };
  }

  // ---- changes -------------------------------------------------------------------

  find(id) {
    const r = this.data.list.find((x) => x.id === id);
    if (!r) throw new UserError("That reminder isn't here any more.", 'missing');
    return r;
  }

  forget(key) { delete this.data.mailed[key]; delete this.data.later[key]; }

  /** Counts from today and not from when it was due, because that's when the new filter went in. */
  done(id, by, now = new Date()) {
    const r = this.find(id);
    r.done = { at: +now, by };
    r.due = after(this.today(now), r.every);
    this.forget(`upkeep:${id}`);
    this.hub.note(`Done: ${r.name}`, { icon: 'check', by });
    this.hub.changed();
    return { due: r.due };
  }

  /** Puts something off for a week. */
  later(key, now = new Date()) {
    if (!this.due(now).some((r) => r.key === key)) return;
    this.forget(key);
    this.data.later[key] = after(this.today(now), { n: LATER, unit: 'days' });
    this.hub.changed();
  }

  save({ id, name, icon, note, every = {}, due }, now = new Date()) {
    const old = id && this.find(id);
    if (!old && this.data.list.length >= MOST) throw new UserError(`There’s room for ${MOST} reminders. Delete one first.`);
    const called = String(name ?? '').trim().slice(0, 60);
    if (!called) throw new UserError('Please type what to remind you of, such as “Replace the air filter”.');
    const n = Number(every.n);
    if (!Object.hasOwn(UNITS, String(every.unit)) || !Number.isInteger(n) || n < 1 || n > UNITS[every.unit]) throw new UserError('Please choose how often, such as every 3 months.');
    const clean = { n, unit: every.unit };
    if (due && !isDay(due)) throw new UserError('Please choose the day of the next reminder.');
    const r = { id: old?.id ?? newId(), name: called, icon: ICONS.includes(icon) ? icon : 'bell', note: String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), every: clean, due: due || after(this.today(now), clean), done: old?.done ?? null };
    if (old) { if (old.due !== r.due) this.forget(`upkeep:${id}`); Object.assign(old, r); } else this.data.list.push(r);
    this.hub.changed();
    return r;
  }

  remove(id) {
    this.find(id);
    this.data.list = this.data.list.filter((r) => r.id !== id);
    this.forget(`upkeep:${id}`);
    this.hub.changed();
  }

  /** Which sensors to hear about, for one thing they notice. One that's added later counts by itself. */
  watch(what, deviceIds) {
    if (!WATCHES.includes(what) || !Array.isArray(deviceIds)) throw new UserError('Please choose which sensors to use.');
    const able = this.hub.devices().filter((d) => !d.hidden && canTell(d, what)).map((d) => d.id);
    const off = able.filter((id) => !deviceIds.includes(id)).map((id) => `${what}:${id}`);
    this.data.skip = [...this.data.skip.filter((key) => !able.some((id) => key === `${what}:${id}`)), ...off];
    for (const key of off) { delete this.data.told[key]; this.forget(key); }
    this.look();
    this.hub.changed();
  }

  setPeople(ids) {
    const { users } = this.hub.data;
    const people = users.filter((u) => Array.isArray(ids) && ids.includes(u.id));
    const without = people.find((u) => !u.email);
    if (without) throw new UserError(`${without.name} has no email address yet. Add it in Settings, People.`);
    if (people.length && !this.hub.data.mail) throw new UserError('Set up a mail server first, in Settings, Email.');
    this.data.people = people.map((u) => u.id);
    this.hub.changed();
  }

  /** The device is gone for good. */
  drop(id) {
    this.data.skip = this.data.skip.filter((key) => !WATCHES.some((w) => key === `${w}:${id}`));
    for (const w of WATCHES) { delete this.data.told[`${w}:${id}`]; this.forget(`${w}:${id}`); }
  }
}
