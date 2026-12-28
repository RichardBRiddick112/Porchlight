// Online services: things a home knows that aren't devices, such as the weather and what's on the calendar.
//
// Each kind has one shape for everything it can come from (weather.js, and for calendars see below), so another service of a kind
// needs no new screens. An integration says which kind it is with `service`, and calls `ctx.setService(data)` with what it knows.
// A service is a connection like any other, but it isn't listed with the devices: the weather belongs to the home and is up to the
// owner, and a calendar belongs to whoever connected it.
//
// A calendar's data is { calendars: [{ id, name }], events: [{ id, calendar, title, start, end, allDay, place }] }, with times in
// milliseconds and an all-day event running from midnight to midnight in the home's own time zone.
// `conn.shows` says who sees each calendar: "everyone" or "off". Without it, only the person who connected it does.
import { UserError } from './errors.js';
import { cleanWeather, STALE } from './weather.js';

export const SERVICE_KINDS = ['weather', 'calendar'];
const SHOWS = ['me', 'everyone', 'off'];
const DAY = 86_400_000;
const MOST_KNOWN = 6000; // events of one connection: last month and a year ahead
const MOST_EVENTS = 300;
const MOST_LOOK = 45 * DAY; // a month, with the days around it
const MOST_CALENDARS = 10; // connections, for each person

export class Services {
  constructor(hub) {
    this.hub = hub;
    this.known = new Map(); // connection id -> { data, at, changed }
    this.turn = Date.now(); // counts the changes, and never starts over
  }

  get list() { return this.hub.data.connections.filter((c) => c.service); }

  /** What an integration has to say. */
  set(conn, data) {
    const at = Date.now();
    const clean = conn.service === 'weather' ? cleanWeather(data, this.hub.data.home, at) : {
      calendars: data.calendars.map((c) => ({ id: String(c.id), name: String(c.name || 'Calendar').slice(0, 60) })),
      events: data.events.toSorted((a, b) => a.start - b.start || b.allDay - a.allDay).slice(0, MOST_KNOWN).map((e) => ({ id: String(e.id), calendar: String(e.calendar), title: String(e.title || 'Busy').slice(0, 200), start: e.start, end: Math.max(e.end, e.start), allDay: Boolean(e.allDay), place: String(e.place ?? '').slice(0, 200) })),
    };
    const old = this.known.get(conn.id);
    const same = JSON.stringify(old?.data) === JSON.stringify(clean);
    this.known.set(conn.id, { data: clean, at, changed: same ? old.changed : ++this.turn });
    if (!same) this.hub.emit({ type: 'data' });
  }

  forget(id) { this.known.delete(id); }

  /** The weather right now, or null when there's none or it's too old to go by. */
  weather(now = Date.now()) {
    const conn = this.list.find((c) => c.service === 'weather');
    const known = conn && this.known.get(conn.id);
    return known && now - known.at < STALE ? known.data : null;
  }

  /** Events of the calendars that pass, soonest first, as far as they touch the time between two moments. */
  events(test, from, to) {
    return this.list.filter((c) => c.service === 'calendar').flatMap((c) => {
      const data = this.known.get(c.id)?.data;
      return data ? data.events.filter((e) => e.end >= from && e.start < to && test(c, c.shows?.[e.calendar] ?? 'me')).map((e) => ({ ...e, id: `${c.id}:${e.id}`, from: data.calendars.find((x) => x.id === e.calendar)?.name ?? c.name, everyone: c.shows?.[e.calendar] === 'everyone' })) : [];
    }).sort((a, b) => a.start - b.start || b.allDay - a.allDay);
  }
  /** What automations go by: only what everyone at home may see, from yesterday until as far ahead as one of them can start. */
  shared(now = Date.now()) { return this.events((_, shows) => shows === 'everyone', now - DAY, now + 4 * DAY); }

  /** What this person may see between two moments. One appointment can be on several calendars, such as an invitation that two people accepted. */
  seen(user, from, to) {
    const once = new Map();
    for (const e of this.events((c, shows) => shows !== 'off' && (shows === 'everyone' || c.userId === user.id), from, to)) { const key = JSON.stringify([e.title, e.start, e.end]); if (!once.has(key)) once.set(key, e); }
    return [...once.values()];
  }

  /** For a week or a month on the screen. The snapshot everyone gets only has the next two weeks. */
  look(user, { from, to } = {}) {
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MOST_LOOK) throw new UserError('Please choose a week or a month.');
    return this.seen(user, from, to);
  }

  /** What this person sees. Someone else's calendar isn't even mentioned, also not to the owner. */
  view(user) {
    const status = (c) => { const rt = this.hub.runtime.get(c.id); return { id: c.id, type: c.type, name: c.name, status: rt?.status ?? 'connecting', message: rt?.message ?? '' }; };
    const w = this.list.find((c) => c.service === 'weather');
    const known = w && this.known.get(w.id);
    const mine = this.list.filter((c) => c.service === 'calendar' && c.userId === user.id);
    const now = Date.now();
    const visible = this.list.filter((c) => c.service === 'calendar' && (c.userId === user.id || Object.values(c.shows ?? {}).includes('everyone')));
    return {
      weather: w ? { ...status(w), source: this.hub.drivers[w.type]?.source ?? null, at: known?.at ?? null, data: this.weather() } : null,
      calendar: {
        any: visible.length > 0,
        events: this.seen(user, now - DAY, now + 15 * DAY).slice(0, MOST_EVENTS),
        // Something else as soon as a week or month on the screen has to be asked for again.
        version: visible.map((c) => this.known.get(c.id)?.changed ?? 0).join(),
        mine: mine.map((c) => ({ ...status(c), calendars: (this.known.get(c.id)?.data.calendars ?? []).map((x) => ({ ...x, shows: c.shows?.[x.id] ?? 'me' })) })),
      },
    };
  }

  // ---- changing them -------------------------------------------------------

  /** Whether someone may add or change a service of this kind. */
  static may(user, kind) { return kind === 'calendar' || user.role === 'owner'; }

  /** A connection this person may change. To anyone else, a calendar isn't there. */
  own(id, user) {
    const conn = this.list.find((c) => c.id === id);
    if (!conn || (conn.service === 'calendar' ? conn.userId !== user.id : user.role !== 'owner')) throw new UserError('That was already removed.', 'missing');
    return conn;
  }

  async add(type, config, user) {
    const driver = Object.hasOwn(this.hub.drivers, String(type)) ? this.hub.drivers[type] : null;
    if (!driver?.service) throw new UserError('That service isn’t supported.', 'missing');
    if (!Services.may(user, driver.service)) throw new UserError('Only the owner of this home can change that.', 'forbidden');
    const calendar = driver.service === 'calendar';
    if (calendar && this.list.filter((c) => c.userId === user.id).length >= MOST_CALENDARS) throw new UserError(`There’s room for ${MOST_CALENDARS} calendar connections. Remove one first.`);
    const conn = await this.hub.addConnection(type, config, { service: driver.service, ...(calendar && { userId: user.id }) });
    // There's one weather outside, so a new service takes the place of the old one.
    if (!calendar && !conn.ask) for (const c of this.list) if (c.service === 'weather' && c.id !== conn.id) await this.hub.removeConnection(c.id);
    return conn;
  }

  show(id, calendar, who, user) {
    const conn = this.own(id, user);
    if (conn.service !== 'calendar' || !SHOWS.includes(who)) throw new UserError('Please choose who sees this calendar.');
    const shows = { ...conn.shows };
    if (who === 'me') delete shows[calendar]; else shows[String(calendar).slice(0, 500)] = who;
    conn.shows = shows;
    const known = this.known.get(id);
    if (known) known.changed = ++this.turn;
    this.hub.changed();
  }

  /** Someone no longer lives here, so their calendars go too. */
  async forgetPerson(userId) { for (const c of this.list) if (c.userId === userId) await this.hub.removeConnection(c.id); }

  /** The home has another town, so the weather is somewhere else and days start at another moment. */
  async moved() { for (const c of this.list) { this.forget(c.id); await this.hub.reopen(c.id); } }
}

/** Events that start or end between two moments, for an automation. `before` is in minutes. */
export function eventsDue(events, t, from, to) {
  const words = (t.words ?? '').toLowerCase();
  return events.filter((e) => { const at = e[t.edge] - t.before * 60_000; return at > from && at <= to && e.title.toLowerCase().includes(words); });
}
