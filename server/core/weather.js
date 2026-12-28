// The weather, in one shape for every service it can come from. The screens, automations and the voice only know this shape,
// so a new service is one file in `integrations` with `service: 'weather'` that calls `ctx.setService(…)` with:
//
//   now       { temperature, feels, humidity, wind, gust, condition }
//   hours     [{ at, temperature, condition, chance, rain }]   at: when it starts, in milliseconds
//   days      [{ day, high, low, condition, chance, rain, wind }]   day: "2026-12-28" in the home's own time zone
//   warnings  [{ id, title, text, until }]   official ones only
//
// Temperatures are in Celsius, wind in km/h, rain in millimeters, and chance of rain or snow from 0 to 100. Leave out what a service doesn't know.
import { UserError } from './errors.js';
import { isDark } from './time.js';

/** Every condition, with its name. `wet` is anything that falls from the sky. */
export const CONDITIONS = {
  clear: { name: 'Clear' }, partly: { name: 'Partly cloudy' }, cloudy: { name: 'Cloudy' }, fog: { name: 'Fog' }, wind: { name: 'Windy' },
  rain: { name: 'Rain', wet: true }, pouring: { name: 'Heavy rain', wet: true }, sleet: { name: 'Sleet', wet: true }, snow: { name: 'Snow', wet: true }, thunder: { name: 'Thunderstorms', wet: true },
};
const HOUR = 3_600_000;
const LIKELY = 50; // percent
/** After this long without news, the weather counts as unknown. */
export const STALE = 3 * HOUR;

/** Where to ask about, precise to about a kilometer. That's all a service needs to know about a home. */
export function placeOf(home) {
  if (home?.lat == null) throw new UserError('Set your town in Settings, Home first, so the weather is for the right place.');
  return { lat: Math.round(home.lat * 100) / 100, lon: Math.round(home.lon * 100) / 100 };
}

const num = (v, digits = 1) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10 ** digits) / 10 ** digits);
const percent = (v) => { const n = num(v, 0); return n === null ? null : Math.max(0, Math.min(100, n)); };
const condition = (v) => (Object.hasOwn(CONDITIONS, String(v)) ? v : 'cloudy');

/** Whatever a service gives, the rest of the app gets the same shape. */
export function cleanWeather(raw, home, at = Date.now()) {
  const { now = {}, hours = [], days = [], warnings = [] } = raw ?? {};
  const night = (t) => isDark(new Date(t), home);
  return {
    now: { temperature: num(now.temperature), feels: num(now.feels), humidity: percent(now.humidity), wind: num(now.wind, 0), gust: num(now.gust, 0), condition: condition(now.condition), night: night(at) },
    hours: hours.filter((h) => h.at + 3 * HOUR > at).slice(0, 48).map((h) => ({ at: h.at, temperature: num(h.temperature), condition: condition(h.condition), chance: percent(h.chance), rain: num(h.rain), night: night(h.at + HOUR / 2) })),
    days: days.slice(0, 10).map((d) => ({ day: d.day, high: num(d.high), low: num(d.low), condition: condition(d.condition), chance: percent(d.chance), rain: num(d.rain), wind: num(d.wind, 0) })),
    warnings: warnings.slice(0, 10).map((w) => ({ id: String(w.id), title: String(w.title).slice(0, 120), text: String(w.text ?? '').slice(0, 4000), until: w.until || null })),
  };
}

const wet = (h) => (h.chance === null || h.chance === undefined ? Boolean(CONDITIONS[h.condition]?.wet) : h.chance >= LIKELY);
/** The first hour in which rain or snow is likely, or null when it stays dry. */
export function rainComing(weather, hours, at = Date.now()) {
  if (CONDITIONS[weather.now.condition]?.wet) return at;
  // An hour that's underway counts too. Some services only have one time for every three hours.
  const next = weather.hours.find((h, i) => (weather.hours[i + 1]?.at ?? h.at + HOUR) > at && h.at < at + hours * HOUR && wet(h));
  return next ? Math.max(at, next.at) : null;
}

/** What an automation can wait for. `number` is what someone fills in, with its limits. */
export const WEATHER_EVENTS = {
  rain: { number: [1, 24, 'The number of hours'], is: (w, t, at) => rainComing(w, t.value, at) !== null },
  above: { number: [-50, 60, 'The temperature'], is: (w, t) => (w.now.temperature === null ? null : w.now.temperature > t.value) },
  below: { number: [-50, 60, 'The temperature'], is: (w, t) => (w.now.temperature === null ? null : w.now.temperature < t.value) },
  wind: { number: [1, 250, 'The wind speed'], is: (w, t) => (w.now.wind === null ? null : Math.max(w.now.wind, w.now.gust ?? 0) > t.value) },
  warning: { is: (w) => w.warnings.length > 0 },
};
/** What the home's own units call a wind speed: 25 mph, or 40 km/h. */
export const windWords = (kmh, units) => (units === 'F' ? `${Math.round(kmh / 1.609)} mph` : `${Math.round(kmh)} km/h`);
const degrees = (c, units) => `${Math.round(units === 'F' ? c * 1.8 + 32 : c)}°${units}`;

/** What an automation waits for, as the second half of a sentence: "When rain or snow is expected within 3 hours". */
export function weatherWords(t, units) {
  if (t.event === 'rain') return `rain or snow is expected within ${t.value === 1 ? 'an hour' : `${t.value} hours`}`;
  if (t.event === 'wind') return `the wind goes above ${windWords(t.value, units)}`;
  if (t.event === 'warning') return 'there’s a new weather warning';
  return `it gets ${t.event === 'above' ? 'warmer' : 'colder'} than ${degrees(t.value, units)} outside`;
}
