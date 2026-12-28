/*
Open-Meteo
Version 1.0.0

The weather for your home, without an account. It works anywhere in the world.

## How to connect
1. Set your town in Settings, Home, if you haven’t yet.
2. Choose Connect. There is nothing to fill in.

## Good to know
- Every 15 minutes the app asks for the weather at your town, rounded to about a kilometer. Nothing else about your home is sent.
- It’s free for use at home. Open-Meteo asks companies and paid products to take a plan.
- It has no official warnings. In the United States, choose National Weather Service to get those.
- The weather data is by Open-Meteo.com, under the license CC BY 4.0.
- This was tested against simulated answers, not the real service.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { dayStart, wallTime } from '../server/core/time.js';
import { placeOf } from '../server/core/weather.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

// The numbers that weather stations use, from the World Meteorological Organization.
const CODES = { 0: 'clear', 1: 'clear', 2: 'partly', 3: 'cloudy', 45: 'fog', 48: 'fog', 51: 'rain', 53: 'rain', 55: 'rain', 56: 'sleet', 57: 'sleet', 61: 'rain', 63: 'rain', 65: 'pouring', 66: 'sleet', 67: 'sleet', 71: 'snow', 73: 'snow', 75: 'snow', 77: 'snow', 80: 'rain', 81: 'rain', 82: 'pouring', 85: 'snow', 86: 'snow', 95: 'thunder', 96: 'thunder', 99: 'thunder' };

async function look(home) {
  const { lat, lon } = placeOf(home);
  const tz = home.tz || 'UTC';
  const ask = new URLSearchParams({
    latitude: String(lat), longitude: String(lon), timezone: tz, forecast_days: '7',
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_gusts_10m',
    hourly: 'temperature_2m,weather_code,precipitation_probability,precipitation',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max',
  });
  const { status, body } = await cloud('Open-Meteo', `https://api.open-meteo.com/v1/forecast?${ask}`);
  if (status === 429) throw new UserError('Open-Meteo is busy. The app tries again by itself.', 'offline');
  if (status !== 200 || !body?.current || !body.hourly?.time || !body.daily?.time) throw new UserError('Open-Meteo didn’t give the weather. The app tries again by itself.', 'offline');
  const { current: c, hourly: h, daily: d } = body;
  // It gives times by the clock at home, such as "2026-12-28T14:00".
  const at = (t) => wallTime(Date.parse(`${t}:00Z`), tz);
  const from = dayStart(d.time[0], tz);
  return {
    now: { temperature: c.temperature_2m, feels: c.apparent_temperature, humidity: c.relative_humidity_2m, wind: c.wind_speed_10m, gust: c.wind_gusts_10m, condition: CODES[c.weather_code] },
    hours: h.time.map((t, i) => ({ at: at(t), temperature: h.temperature_2m[i], condition: CODES[h.weather_code[i]], chance: h.precipitation_probability?.[i], rain: h.precipitation?.[i] })).filter((x) => x.at >= from && x.temperature !== null),
    days: d.time.map((day, i) => ({ day, high: d.temperature_2m_max[i], low: d.temperature_2m_min[i], condition: CODES[d.weather_code[i]], chance: d.precipitation_probability_max?.[i], rain: d.precipitation_sum?.[i], wind: d.wind_speed_10m_max?.[i] })),
  };
}

export default {
  type: 'open-meteo', name: 'Open-Meteo', category: 'online', service: 'weather', order: 1,
  blurb: 'Works anywhere, without an account. The easiest choice.',
  source: { text: 'Weather data by Open-Meteo.com', url: 'https://open-meteo.com/' },
  fields: [],

  async setup(_, { home }) {
    await look(home);
    return { uid: 'open-meteo', name: 'Open-Meteo', config: {} };
  },

  connect(ctx) {
    const poll = poller(ctx, async () => ctx.setService(await look(ctx.home)), { every: 15 * 60_000 });
    return { command() {}, close: poll.close };
  },
};
