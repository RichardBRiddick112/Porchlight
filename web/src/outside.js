// Puts the weather and calendars in words and icons, for their tiles, their pages and the settings.
import { CalendarDays, Cloud, CloudFog, CloudHail, CloudLightning, CloudMoon, CloudRain, CloudRainWind, CloudSnow, CloudSun, Moon, Sun, TriangleAlert, Wind } from 'lucide-preact';
import { CONDITIONS, windWords } from '../../server/core/weather.js';
import { clock, toUnit } from './words.js';

/** Pages that go by an online service instead of devices. Their address starts with #/see too. */
export const ONLINE = { weather: { name: 'Weather', icon: CloudSun }, calendar: { name: 'Calendar', icon: CalendarDays } };

const ICONS = { clear: Sun, partly: CloudSun, cloudy: Cloud, fog: CloudFog, wind: Wind, rain: CloudRain, pouring: CloudRainWind, sleet: CloudHail, snow: CloudSnow, thunder: CloudLightning };
export const conditionIcon = ({ condition, night }) => (night && condition === 'clear' ? Moon : night && condition === 'partly' ? CloudMoon : ICONS[condition] ?? Cloud);
export const conditionName = ({ condition }) => CONDITIONS[condition]?.name ?? '';
/** Nobody needs half a degree of the weather. */
export const degrees = (c, units) => (c === null || c === undefined ? '–' : `${Math.round(toUnit(c, units)) || 0}°`);
export const wind = (kmh, units) => windWords(kmh, units);
export const rain = (mm, units) => (units === 'F' ? `${Math.round((mm / 25.4) * 100) / 100} in` : `${Math.round(mm * 10) / 10} mm`);

const DAY = 86_400_000;
const dates = new Map(); // making one of these is slow, and a month needs the same one hundreds of times
/** The date at home, such as "2026-12-28". */
export function dayOf(at, tz) {
  if (!dates.has(tz)) dates.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }));
  return dates.get(tz).format(at);
}
const long = (day, options) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(Date.parse(`${day}T12:00:00Z`));
/** Whole days between two dates such as "2026-12-28". */
const between = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
/** "Today", "Tomorrow", then the name of the day, with the date once that name could be next week's. */
export function dayName(day, tz, short) {
  const away = between(dayOf(Date.now(), tz), day);
  if (away === 0) return 'Today';
  if (away === 1 && !short) return 'Tomorrow';
  return long(day, short ? { weekday: 'short' } : away > 6 || away < 0 ? { weekday: 'long', month: 'long', day: 'numeric' } : { weekday: 'long' });
}
export const dateName = (day) => long(day, { month: 'long', day: 'numeric' });
export const fullDate = (day) => long(day, { weekday: 'long', month: 'long', day: 'numeric' });
export const weekday = (day) => long(day, { weekday: 'short' });

// ---- weeks and months, all in dates such as "2026-12-28" ----
export const addDays = (day, n) => new Date(Date.parse(day) + n * DAY).toISOString().slice(0, 10);
/** The first day of the month that's `n` months further. */
export const monthStart = (day, n = 0) => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1 + n, 1)).toISOString().slice(0, 10);
/** Sunday is 0. Where someone lives decides how their weeks start, and their browser knows. */
export function firstWeekday(language = globalThis.navigator?.language) {
  try { const l = new Intl.Locale(language); return ((l.getWeekInfo?.() ?? l.weekInfo)?.firstDay ?? 7) % 7; } catch { return 0; }
}
export const weekStart = (day, first = 0) => addDays(day, -((new Date(day).getUTCDay() - first + 7) % 7));
/** The days on the screen for a view: one week, or the whole weeks that a month touches. */
export function daysOf(view, day, first = 0) {
  const from = weekStart(view === 'week' ? day : monthStart(day), first);
  const end = view === 'week' ? addDays(from, 6) : addDays(monthStart(day, 1), -1);
  const days = [];
  for (let d = from; d <= end || days.length % 7; d = addDays(d, 1)) days.push(d);
  return days;
}
/** "January 2027", or for a week "Dec 27 to Jan 2". */
export const periodName = (view, day, days) => (view === 'month' ? long(day, { month: 'long', year: 'numeric' }) : [days[0], days.at(-1)].map((d) => long(d, { month: 'short', day: 'numeric' })).join(' to '));
/** What's on each of these days. Something of several days is on all of them. */
export function eventsByDay(events, days, tz) {
  const map = new Map(days.map((d) => [d, []]));
  for (const e of events) {
    const last = dayOf(Math.max(e.start, e.end - 1), tz);
    for (let d = dayOf(e.start, tz) < days[0] ? days[0] : dayOf(e.start, tz); d <= last && d <= days.at(-1); d = addDays(d, 1)) map.get(d)?.push(e);
  }
  for (const list of map.values()) list.sort((a, b) => b.allDay - a.allDay || a.start - b.start);
  return map;
}

/** When an event is, for someone who already sees which day it's under: "3:00 PM to 4:00 PM", "Until Wednesday". */
export function eventTime(e, home, day) {
  const { tz } = home;
  const [first, last] = [dayOf(e.start, tz), dayOf(Math.max(e.start, e.end - 1), tz)];
  if (e.allDay) return first === last ? 'All day' : last === day ? 'Last day' : `Until ${dayName(last, tz)}`;
  if (first < day) return last === day ? `Until ${clock(e.end, home)}` : `Until ${dayName(last, tz)}`;
  return e.end > e.start && first === last ? `${clock(e.start, home)} to ${clock(e.end, home)}` : clock(e.start, home);
}

/** The days that have something, each with what's on, from today. Something that's underway is under today. */
export function agenda(events, tz, now = Date.now()) {
  const today = dayOf(now, tz);
  const left = events.filter((e) => e.end > now || (e.start === e.end && dayOf(e.start, tz) === today));
  const days = Map.groupBy(left, (e) => { const d = dayOf(e.start, tz); return d < today ? today : d; });
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, list]) => ({ day, events: list.sort((a, b) => b.allDay - a.allDay || a.start - b.start) }));
}

/** The tiles, like those of the devices in summary.js. */
export function onlineSummaries(home) {
  const out = {};
  const { home: h, weather, calendar } = home;
  if (weather) {
    const w = weather.data;
    const [today] = w?.days ?? [];
    const [warning] = w?.warnings ?? [];
    out.weather = !w ? { icon: ONLINE.weather.icon, title: 'Weather', text: weather.status === 'connecting' ? 'Getting the weather…' : 'Not known right now' }
      : warning ? { alert: true, icon: TriangleAlert, title: warning.title, text: `${degrees(w.now.temperature, h.units)}, ${conditionName(w.now).toLowerCase()}` }
        : { icon: conditionIcon(w.now), title: `${degrees(w.now.temperature, h.units)} ${conditionName(w.now)}`, text: today ? `High ${degrees(today.high, h.units)}, low ${degrees(today.low, h.units)}` : 'Outside' };
  }
  if (calendar?.any) {
    const [next] = agenda(calendar.events, h.tz);
    // Something for the whole day, such as a birthday, shouldn't hide what's next.
    const e = next && (next.events.find((x) => !x.allDay && x.start > Date.now()) ?? next.events.find((x) => !x.allDay) ?? next.events[0]);
    const more = next ? next.events.length - 1 : 0;
    out.calendar = e ? { icon: CalendarDays, title: e.title, text: `${dayName(next.day, h.tz)}, ${eventTime(e, h, next.day).replace(/^[AUL](?=ll|ntil|ast)/, (c) => c.toLowerCase()).replace(/ to .*/, '')}${more ? `, and ${more} more` : ''}` }
      : { icon: CalendarDays, title: 'Nothing planned', text: 'The next two weeks' };
  }
  return out;
}
