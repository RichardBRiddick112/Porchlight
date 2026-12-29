import { getTimes } from 'suncalc';

/** The wall-clock day and time in the home's own time zone, whatever the computer or container is set to. */
export function localTime(date, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', weekday: 'short',
    }).formatToParts(date).map((p) => [p.type, p.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday),
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

export const parseClock = (text) => {
  const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Sunrise and sunset for the home's current day, or null when no town is set (or the sun doesn't rise or set there today). */
export function sunTimes(date, home) {
  if (home.lat === undefined || home.lat === null) return null;
  // Work from local noon so the answer is always for the home's own calendar day.
  const { minutes } = localTime(date, home.tz);
  const noon = new Date(date.getTime() + (720 - minutes) * 60000);
  const { sunrise, sunset } = getTimes(noon, home.lat, home.lon);
  if (!sunrise || !sunset || Number.isNaN(+sunrise) || Number.isNaN(+sunset)) return null;
  return { sunrise, sunset };
}

/** Sunrise and sunset as minutes of the day, or null like above. */
export function sunMinutes(date, home) {
  const sun = sunTimes(date, home);
  return sun && { rise: localTime(sun.sunrise, home.tz).minutes, set: localTime(sun.sunset, home.tz).minutes };
}

export function isDark(date, home) {
  const sun = sunTimes(date, home);
  if (sun) return date < sun.sunrise || date >= sun.sunset;
  const { minutes } = localTime(date, home.tz);
  return minutes < 7 * 60 || minutes >= 19 * 60;
}

/** True when `minutes` is inside a window that may run past midnight. */
export const inWindow = (minutes, from, to) => (from <= to ? minutes >= from && minutes < to : minutes >= from || minutes < to);

const clocks = new Map(); // making one of these is slow, and a calendar needs the same one thousands of times
/** How far a time zone is ahead of UTC at a moment, in milliseconds. */
function ahead(at, tz) {
  let clock = clocks.get(tz);
  if (!clock) {
    clock = new Intl.DateTimeFormat('en-US', { timeZone: tz || 'UTC', hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    clocks.set(tz, clock);
  }
  const p = Object.fromEntries(clock.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}
/** The moment a clock in this time zone shows a date and time, where `wall` is that date and time read as if it were UTC. */
export function wallTime(wall, tz) {
  const first = wall - ahead(wall, tz);
  const second = wall - ahead(first, tz);
  // An hour that's skipped in spring has no exact answer. Counting from before the change is what calendars do.
  return ahead(second, tz) === wall - second ? second : Math.max(first, second);
}
/** The start of a day such as "2026-12-28" in this time zone. */
export const dayStart = (day, tz) => wallTime(Date.parse(`${day}T00:00:00Z`), tz);
