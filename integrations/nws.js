/*
National Weather Service
Version 1.0.0

The official weather and warnings for homes in the United States, without an account.

## How to connect
1. Set your town in Settings, Home, if you haven’t yet.
2. Choose Connect. There is nothing to fill in.

## Good to know
- It only works in the United States and its territories.
- Official warnings, such as a tornado or winter storm warning, show on the weather tile. An automation can use them too.
- A warning can take a few minutes to get here, and nothing comes in when the internet is out. Keep the alerts on your phone switched on.
- Every 10 minutes the app asks for the weather at your town, and every 2 minutes for warnings. Your town is rounded to about a kilometer, and nothing else about your home is sent.
- This was tested against simulated answers, not the real service.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { localTime } from '../server/core/time.js';
import { CONDITIONS, placeOf } from '../server/core/weather.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

const NAME = 'the National Weather Service';
const EVERY = 10 * 60_000;
const PLACE_KEEPS = 24 * 3_600_000; // which office does a town changes now and then
const TESTS = /^(Test|Administrative) Message$|\bTest\b/i;

async function get(url) {
  // They ask every program to say what it is. Who uses it isn't their business.
  const { status, body } = await cloud(NAME, url, { headers: { 'User-Agent': 'Porchlight home app', Accept: 'application/geo+json' } });
  if (status === 404) throw new UserError('The National Weather Service only covers the United States. Choose Open-Meteo for the weather anywhere else.', 'missing');
  if (status !== 200 || !body) throw new UserError('The National Weather Service is busy. The app tries again by itself.', 'offline');
  return body;
}

/** A number, or { value, unitCode }, depending on how new the answer is. */
const amount = (v) => (v !== null && typeof v === 'object' ? v.value : v);
function celsius(v, unit) {
  const n = amount(v);
  if (n === null || n === undefined) return null;
  return /F$/.test(v?.unitCode ?? unit ?? 'F') ? (n - 32) / 1.8 : n;
}
/** "5 to 10 mph", or { value, unitCode }. */
function kmh(v) {
  if (v !== null && typeof v === 'object') return v.value === null || v.value === undefined ? v.maxValue ?? null : /m_s/.test(v.unitCode ?? '') ? v.value * 3.6 : v.value;
  const n = String(v ?? '').match(/\d+/g);
  return n ? Math.max(...n.map(Number)) * (/km/.test(v) ? 1 : 1.609) : null;
}
/** The name of their picture says more exactly what it's like than the words do. */
function condition({ icon, shortForecast = '' }) {
  const code = /\/(?:day|night)\/([a-z_]+)/.exec(icon ?? '')?.[1] ?? '';
  const text = `${code} ${shortForecast}`.toLowerCase();
  if (/tsra|thunder/.test(text)) return 'thunder';
  if (/fzra|sleet|rain_snow|freezing|wintry/.test(text)) return 'sleet';
  if (/snow|blizzard|flurr/.test(text)) return 'snow';
  if (/tornado|hurricane|tropical/.test(code)) return 'wind';
  if (/heavy rain/.test(text)) return 'pouring';
  if (/rain|shower|drizzle/.test(text)) return 'rain';
  if (/fog|haze|smoke|dust/.test(text)) return 'fog';
  if (/^wind_/.test(code)) return 'wind';
  if (/ovc|bkn|mostly cloudy|overcast/.test(text)) return 'cloudy';
  if (/sct|few|partly|mostly (sunny|clear)/.test(text)) return 'partly';
  return /skc|sunny|clear|hot|cold/.test(text) ? 'clear' : 'cloudy';
}

/** For a forecast: rain that probably won't come isn't what the hour or the day is like. */
const expected = (p) => { const c = condition(p); return CONDITIONS[c].wet && (amount(p.probabilityOfPrecipitation) ?? 100) < 30 ? 'cloudy' : c; };

/** A day and the night after it are two parts. */
function byDay(periods, tz) {
  return [...Map.groupBy(periods, (p) => localTime(new Date(p.startTime), tz).day)].map(([day, some]) => {
    const [sun, moon] = [some.find((p) => p.isDaytime), some.findLast((p) => !p.isDaytime)];
    const main = sun ?? moon;
    const chances = some.map((p) => amount(p.probabilityOfPrecipitation)).filter((n) => n !== null && n !== undefined);
    return { day, high: sun ? celsius(sun.temperature, sun.temperatureUnit) : null, low: moon ? celsius(moon.temperature, moon.temperatureUnit) : null, condition: expected(main), chance: chances.length ? Math.max(...chances) : null, wind: Math.max(...some.map((p) => kmh(p.windSpeed) ?? 0)) };
  });
}

/** What the nearest station measured. It can be hours old or have gaps, and then the forecast for this hour is better. */
async function measured(url) {
  try {
    const p = (await get(url)).properties;
    if (Date.now() - Date.parse(p.timestamp) > 2 * 3_600_000 || amount(p.temperature) === null) return {};
    return { temperature: celsius(p.temperature), humidity: amount(p.relativeHumidity) ?? undefined, wind: kmh(p.windSpeed) ?? undefined, gust: kmh(p.windGust) ?? undefined, feels: celsius(p.windChill) ?? celsius(p.heatIndex) ?? celsius(p.temperature) };
  } catch { return {}; }
}

export default {
  type: 'nws', name: 'National Weather Service', category: 'online', service: 'weather', order: 2,
  blurb: 'Only in the United States. Has the official warnings, without an account.',
  source: { text: 'Weather data by the National Weather Service', url: 'https://www.weather.gov/' },
  fields: [],

  async setup(_, { home }) {
    const { lat, lon } = placeOf(home);
    await get(`https://api.weather.gov/points/${lat},${lon}`);
    return { uid: 'nws', name: 'National Weather Service', config: {} };
  },

  connect(ctx) {
    let place = null;
    let forecast = null;
    const poll = poller(ctx, async () => {
      const { lat, lon } = placeOf(ctx.home);
      const { tz } = ctx.home;
      if (!place || Date.now() - place.at > PLACE_KEEPS) {
        const p = (await get(`https://api.weather.gov/points/${lat},${lon}`)).properties;
        const station = await get(p.observationStations).then((s) => s.features?.[0]?.id, () => null);
        place = { at: Date.now(), days: p.forecast, hours: p.forecastHourly, station };
      }
      if (!forecast || Date.now() - forecast.at >= EVERY - 5000) {
        const [hourly, daily, now] = await Promise.all([get(place.hours), get(place.days), place.station ? measured(`${place.station}/observations/latest`) : {}]);
        const hours = hourly.properties.periods.map((p) => ({ at: Date.parse(p.startTime), temperature: celsius(p.temperature, p.temperatureUnit), condition: expected(p), chance: amount(p.probabilityOfPrecipitation), humidity: amount(p.relativeHumidity), wind: kmh(p.windSpeed) })).filter((h) => h.at + 3_600_000 > Date.now());
        const days = byDay(daily.properties.periods, tz);
        // In the evening today's high is gone from the forecast, and the last day misses its night.
        for (const d of days) {
          const own = hours.filter((h) => localTime(new Date(h.at), tz).day === d.day).map((h) => h.temperature);
          d.high ??= own.length ? Math.max(...own) : d.low;
          d.low ??= own.length ? Math.min(...own) : d.high;
        }
        forecast = { at: Date.now(), now: { ...hours[0], ...Object.fromEntries(Object.entries(now).filter(([, v]) => v !== undefined && v !== null)) }, hours, days };
      }
      const alerts = await get(`https://api.weather.gov/alerts/active?point=${lat},${lon}`);
      const warnings = (alerts.features ?? []).map((f) => f.properties).filter((p) => p.status === 'Actual' && p.messageType !== 'Cancel' && !TESTS.test(p.event))
        .map((p) => ({ id: p.id, title: p.event, text: [p.headline, p.description, p.instruction].filter(Boolean).join('\n\n'), until: Date.parse(p.ends ?? p.expires) || null }));
      ctx.setService({ ...forecast, warnings });
    }, { every: 2 * 60_000 });
    return { command() {}, close: poll.close };
  },
};
