// Reads calendars in the format every calendar can give: iCalendar, RFC 5545. It only finds what's on in a stretch of time.
import { dayStart, wallTime } from '../core/time.js';

const DAY = 86_400_000;
const MOST_STEPS = 60_000; // an event that repeats every day since 1900 fits
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

// Outlook and Exchange have names of their own for time zones. From the Unicode CLDR list.
const WINDOWS = {
  'Dateline Standard Time': 'Etc/GMT+12', 'Hawaiian Standard Time': 'Pacific/Honolulu', 'Alaskan Standard Time': 'America/Anchorage', 'Pacific Standard Time': 'America/Los_Angeles', 'US Mountain Standard Time': 'America/Phoenix', 'Mountain Standard Time': 'America/Denver',
  'Central America Standard Time': 'America/Guatemala', 'Central Standard Time': 'America/Chicago', 'Central Standard Time (Mexico)': 'America/Mexico_City', 'Canada Central Standard Time': 'America/Regina', 'SA Pacific Standard Time': 'America/Bogota', 'Eastern Standard Time': 'America/New_York', 'US Eastern Standard Time': 'America/Indiana/Indianapolis',
  'Atlantic Standard Time': 'America/Halifax', 'Venezuela Standard Time': 'America/Caracas', 'SA Western Standard Time': 'America/La_Paz', 'Pacific SA Standard Time': 'America/Santiago', 'Newfoundland Standard Time': 'America/St_Johns', 'E. South America Standard Time': 'America/Sao_Paulo', 'Argentina Standard Time': 'America/Argentina/Buenos_Aires',
  'Azores Standard Time': 'Atlantic/Azores', UTC: 'UTC', 'GMT Standard Time': 'Europe/London', 'Greenwich Standard Time': 'Atlantic/Reykjavik', 'W. Europe Standard Time': 'Europe/Berlin', 'Central Europe Standard Time': 'Europe/Budapest', 'Romance Standard Time': 'Europe/Paris', 'Central European Standard Time': 'Europe/Warsaw', 'W. Central Africa Standard Time': 'Africa/Lagos',
  'GTB Standard Time': 'Europe/Bucharest', 'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Kiev', 'South Africa Standard Time': 'Africa/Johannesburg', 'Egypt Standard Time': 'Africa/Cairo', 'Israel Standard Time': 'Asia/Jerusalem', 'Turkey Standard Time': 'Europe/Istanbul', 'Arab Standard Time': 'Asia/Riyadh', 'Russian Standard Time': 'Europe/Moscow', 'E. Africa Standard Time': 'Africa/Nairobi',
  'Arabian Standard Time': 'Asia/Dubai', 'Pakistan Standard Time': 'Asia/Karachi', 'India Standard Time': 'Asia/Kolkata', 'Bangladesh Standard Time': 'Asia/Dhaka', 'SE Asia Standard Time': 'Asia/Bangkok', 'China Standard Time': 'Asia/Shanghai', 'Singapore Standard Time': 'Asia/Singapore', 'Taipei Standard Time': 'Asia/Taipei', 'W. Australia Standard Time': 'Australia/Perth',
  'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'Cen. Australia Standard Time': 'Australia/Adelaide', 'AUS Central Standard Time': 'Australia/Darwin', 'E. Australia Standard Time': 'Australia/Brisbane', 'AUS Eastern Standard Time': 'Australia/Sydney', 'Tasmania Standard Time': 'Australia/Hobart', 'New Zealand Standard Time': 'Pacific/Auckland',
};
const zones = new Map();
/** A time zone this computer knows, or null. */
function zone(name) {
  if (!name) return null;
  if (!zones.has(name)) {
    // Some programs write a path in front of it, such as /freeassociation.sourceforge.net/Europe/Paris.
    const tries = [WINDOWS[name], name, name.split('/').slice(-3).join('/'), name.split('/').slice(-2).join('/')];
    zones.set(name, tries.find((t) => { try { return t && Boolean(new Intl.DateTimeFormat('en-US', { timeZone: t })); } catch { return false; } }) ?? null);
  }
  return zones.get(name);
}

const words = (s) => s.replace(/\\([\\;,nN])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c)).trim();

/** One line: its name, what's between the name and the colon, and its value. */
function line(text) {
  const m = /^([\w-]+)((?:;[\w-]+=(?:"[^"]*"|[^";:])*)*):([\s\S]*)$/.exec(text);
  if (!m) return null;
  const params = {};
  for (const p of m[2].matchAll(/;([\w-]+)=((?:"[^"]*"|[^";:])*)/g)) params[p[1].toUpperCase()] = p[2].replace(/^"|"$/g, '');
  return { name: m[1].toUpperCase(), params, value: m[3] };
}

/** A date or a time. `wall` is what a clock on the wall says, read as if it were UTC, and `at` is the real moment. */
function moment({ value, params }, tz) {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const allDay = m[4] === undefined;
  const wall = Date.UTC(m[1], m[2] - 1, m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0);
  if (!Number.isFinite(wall)) return null;
  const here = m[7] ? 'UTC' : zone(params.TZID) ?? tz;
  return { wall, allDay, tz: allDay ? tz : here, at: m[7] ? wall : wallTime(wall, allDay ? tz : here) };
}
const moments = (l, tz) => l.value.split(',').map((value) => moment({ value: value.split('/')[0], params: l.params }, tz)).filter(Boolean);

/** "P1DT2H" in milliseconds. */
function duration(text) {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(text.trim());
  if (!m) return 0;
  const [w, d, h, min, s] = m.slice(2).map((x) => Number(x ?? 0));
  return (m[1] === '-' ? -1 : 1) * (((w * 7 + d) * 24 + h) * 3600 + min * 60 + s) * 1000;
}

const date = (y, m, d) => Date.UTC(y, m, d);
const daysIn = (y, m) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();

/** The days that a rule picks, one set for every period, as moments at midnight. */
function* periods(rule, first) {
  const { freq, interval, byDay, byMonthDay, byMonth, wkst } = rule;
  const start = new Date(first);
  const [y0, m0, d0] = [start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()];
  const inMonth = (t) => !byMonth.length || byMonth.includes(new Date(t).getUTCMonth() + 1);
  const onMonthDay = (t) => { const d = new Date(t); const n = daysIn(d.getUTCFullYear(), d.getUTCMonth()); return !byMonthDay.length || byMonthDay.some((x) => (x > 0 ? x : n + x + 1) === d.getUTCDate()); };
  const onWeekday = (t) => !byDay.length || byDay.some((x) => x.day === new Date(t).getUTCDay());
  /** The weekdays of a month or a year, such as the second Tuesday. */
  const weekdays = (from, to) => {
    const out = [];
    for (const { nth, day } of byDay) {
      const all = [];
      for (let t = from + ((day - new Date(from).getUTCDay() + 7) % 7) * DAY; t <= to; t += 7 * DAY) all.push(t);
      if (nth) { const t = nth > 0 ? all[nth - 1] : all.at(nth); if (t !== undefined) out.push(t); } else out.push(...all);
    }
    return out;
  };
  const ofMonth = (y, m) => {
    const [from, to] = [date(y, m, 1), date(y, m, daysIn(y, m))];
    if (byDay.length) return weekdays(from, to).filter(onMonthDay);
    const days = byMonthDay.length ? byMonthDay.map((d) => (d > 0 ? d : daysIn(y, m) + d + 1)) : [d0];
    return days.filter((d) => d >= 1 && d <= daysIn(y, m)).map((d) => date(y, m, d));
  };
  for (let i = 0; i < MOST_STEPS; i++) {
    let days;
    if (freq === 'DAILY') { const t = date(y0, m0, d0 + i * interval); days = inMonth(t) && onMonthDay(t) && onWeekday(t) ? [t] : []; }
    else if (freq === 'WEEKLY') {
      const monday = date(y0, m0, d0 - ((start.getUTCDay() - wkst + 7) % 7) + i * interval * 7);
      const on = byDay.length ? byDay.map((x) => x.day) : [start.getUTCDay()];
      days = on.map((d) => monday + ((d - wkst + 7) % 7) * DAY).filter(inMonth);
    } else if (freq === 'MONTHLY') { const m = m0 + i * interval; const [y, mm] = [y0 + Math.floor(m / 12), m % 12]; days = !byMonth.length || byMonth.includes(mm + 1) ? ofMonth(y, mm) : []; }
    else {
      const y = y0 + i * interval;
      if (byMonth.length) days = byMonth.flatMap((m) => ofMonth(y, m - 1));
      else if (byDay.length) days = weekdays(date(y, 0, 1), date(y, 11, 31)).filter(onMonthDay);
      else days = byMonthDay.length ? Array.from({ length: 12 }, (_, m) => ofMonth(y, m)).flat() : ofMonth(y, m0);
    }
    days = [...new Set(days)].sort((a, b) => a - b);
    if (rule.bySetPos.length) days = [...new Set(rule.bySetPos.map((n) => (n > 0 ? days[n - 1] : days.at(n))))].filter((t) => t !== undefined).sort((a, b) => a - b);
    // The start of the period, so whoever asks knows when to stop, also when a rule never picks a day.
    yield { from: freq === 'DAILY' ? date(y0, m0, d0 + i * interval) : freq === 'WEEKLY' ? date(y0, m0, d0 + i * interval * 7 - 6) : freq === 'MONTHLY' ? date(y0, m0 + i * interval, 1) : date(y0 + i * interval, 0, 1), days };
  }
}

function parseRule(text, tz) {
  const p = Object.fromEntries(text.trim().split(';').map((x) => x.split('=')).filter((x) => x.length === 2).map(([k, v]) => [k.toUpperCase(), v.toUpperCase()]));
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(p.FREQ) || p.BYWEEKNO || p.BYYEARDAY || p.BYHOUR?.includes(',') || p.BYMINUTE?.includes(',')) return null;
  const numbers = (v) => (v ? v.split(',').map(Number).filter((n) => Number.isInteger(n) && n) : []);
  return {
    freq: p.FREQ, interval: Math.max(1, Number(p.INTERVAL) || 1), count: Number(p.COUNT) || Infinity, until: p.UNTIL ? moment({ value: p.UNTIL, params: {} }, tz) : null, untilUtc: /Z$/.test(p.UNTIL ?? ''),
    byDay: (p.BYDAY ?? '').split(',').map((x) => /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x)).filter(Boolean).map((m) => ({ nth: Number(m[1] ?? 0), day: WEEKDAYS.indexOf(m[2]) })),
    byMonthDay: numbers(p.BYMONTHDAY), byMonth: numbers(p.BYMONTH), bySetPos: numbers(p.BYSETPOS), wkst: p.WKST ? Math.max(0, WEEKDAYS.indexOf(p.WKST)) : 1,
  };
}

/** Every start of an event that could be between two moments, as { wall, at }. */
function starts(e, from, to) {
  const { start } = e;
  const real = (wall) => ({ wall, at: start.allDay ? dayStart(new Date(wall).toISOString().slice(0, 10), start.tz) : wallTime(wall, start.tz) });
  const out = e.rule ? [] : [{ wall: start.wall, at: start.at }];
  if (e.rule) {
    const { rule } = e;
    const clock = ((start.wall % DAY) + DAY) % DAY;
    let n = 0;
    outer: for (const { from: period, days } of periods(rule, start.wall)) {
      if (period - DAY > to) break;
      for (const day of days) {
        const wall = day + clock;
        if (wall < start.wall) continue;
        if (rule.until && !rule.untilUtc && wall > rule.until.wall + (rule.until.allDay ? DAY - 1 : 0)) break outer;
        const near = wall > from - 2 * DAY || (rule.until && wall > rule.until.wall - 2 * DAY);
        const s = near ? real(wall) : null;
        if (rule.until && rule.untilUtc && s && s.at > rule.until.at) break outer;
        n += 1;
        if (n > rule.count) break outer;
        if (s) out.push(s);
      }
    }
  }
  out.push(...e.extra.map((x) => ({ wall: x.wall, at: x.at })));
  return out;
}

/** Splits a file into its events. @param tz the time zone for times that don't have one */
function parse(text, tz) {
  const events = [];
  let name = '';
  const inside = [];
  let e = null;
  for (const raw of String(text).replace(/^\uFEFF/, '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/)) {
    const l = raw && line(raw);
    if (!l) continue;
    if (l.name === 'BEGIN') { inside.push(l.value.trim().toUpperCase()); if (inside.at(-1) === 'VEVENT') e = { uid: '', title: '', place: '', extra: [], skip: [] }; continue; }
    if (l.name === 'END') { const was = inside.pop(); if (was === 'VEVENT' && e) { if (e.start) events.push(e); e = null; } continue; }
    if (inside.length === 1 && (l.name === 'X-WR-CALNAME' || (l.name === 'NAME' && !name))) name = words(l.value);
    if (inside.at(-1) !== 'VEVENT' || !e) continue; // an alarm inside an event has a description and times too
    if (l.name === 'UID') e.uid = l.value.trim();
    else if (l.name === 'SUMMARY') e.title = words(l.value);
    else if (l.name === 'LOCATION') e.place = words(l.value).replace(/\s*\n\s*/g, ', ');
    else if (l.name === 'STATUS') e.cancelled = /^CANCELLED$/i.test(l.value.trim());
    else if (l.name === 'DTSTART') e.start = moment(l, tz);
    else if (l.name === 'DTEND') e.end = moment(l, tz);
    else if (l.name === 'DURATION') e.long = duration(l.value);
    else if (l.name === 'RRULE') e.rule = parseRule(l.value, tz);
    else if (l.name === 'RDATE') e.extra.push(...moments(l, tz));
    else if (l.name === 'EXDATE') e.skip.push(...moments(l, tz));
    else if (l.name === 'RECURRENCE-ID') e.instead = moment(l, tz);
  }
  return { name, events };
}

/**
 * What's on between two moments.
 * @param {string} text the calendar
 * @param {{ from: number, to: number, tz: string }} options `tz` is the home's own time zone, for whole days and for times without one
 * @returns {{ name: string, events: { id: string, title: string, place: string, start: number, end: number, allDay: boolean }[] }}
 */
export function readCalendar(text, { from, to, tz }) {
  const { name, events } = parse(text, tz);
  // One day of a repeating event can be moved or changed. That's an event of its own, which takes the place of that day.
  const instead = Map.groupBy(events.filter((e) => e.instead), (e) => e.uid);
  const out = [];
  for (const e of events) {
    if (e.cancelled) continue;
    // Lengths go by the clock on the wall for whole days, because a day can have 23 or 25 hours.
    const { allDay } = e.start;
    const long = Math.max(0, allDay ? (e.end ? e.end.wall - e.start.wall : e.long ?? DAY) || DAY : e.end ? e.end.at - e.start.at : e.long ?? 0);
    const skipped = [...e.skip, ...(e.instead ? [] : (instead.get(e.uid) ?? []).map((x) => x.instead))];
    const gone = (s) => skipped.some((x) => (x.allDay || allDay ? Math.floor(x.wall / DAY) === Math.floor(s.wall / DAY) : x.at === s.at));
    const seen = new Set();
    for (const s of starts(e.instead ? { ...e, rule: null, extra: [] } : e, from - long, to)) {
      const end = allDay ? dayStart(new Date(s.wall + long).toISOString().slice(0, 10), tz) : s.at + long;
      if (s.at >= to || (end <= from && s.at < from) || seen.has(s.at) || gone(s)) continue;
      seen.add(s.at);
      out.push({ id: `${e.uid}@${s.at}`, title: e.title, place: e.place, start: s.at, end, allDay });
    }
  }
  return { name, events: out.sort((a, b) => a.start - b.start) };
}
