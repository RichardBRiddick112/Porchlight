/*
OpenWeatherMap
Version 1.0.0

The weather for your home from OpenWeatherMap, with a free key of your own.

## How to connect
1. Set your town in Settings, Home, if you haven’t yet.
2. Make a free account at https://home.openweathermap.org/users/sign_up and confirm your email address.
3. Open https://home.openweathermap.org/api_keys and copy the key.
4. Paste the key here and choose Connect. A new key can take up to two hours before it works.

## Good to know
- Every 10 minutes the app asks for the weather at your town, rounded to about a kilometer. Nothing else about your home is sent.
- The free plan is enough. It has the weather now, and the next 5 days in steps of 3 hours.
- It has no official warnings, because those need a paid plan.
- This was tested against simulated answers, not the real service.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { localTime } from '../server/core/time.js';
import { CONDITIONS, placeOf } from '../server/core/weather.js';
import { cloud } from '../server/lib/cloud.js';
import { poller } from '../server/lib/poll.js';

/** Their numbers say what kind of weather it is: https://openweathermap.org/weather-conditions */
function condition(id) {
  if ([502, 503, 504, 522, 314].includes(id)) return 'pouring';
  if ([511, 611, 612, 613, 615, 616].includes(id)) return 'sleet';
  if (id === 771 || id === 781) return 'wind';
  const kind = Math.floor(id / 100);
  return { 2: 'thunder', 3: 'rain', 5: 'rain', 6: 'snow', 7: 'fog' }[kind] ?? (id === 800 ? 'clear' : id <= 802 ? 'partly' : 'cloudy');
}
const KMH = 3.6; // from meters per second

async function get(what, { key }, home) {
  const { lat, lon } = placeOf(home);
  const { status, body } = await cloud('OpenWeatherMap', `https://api.openweathermap.org/data/2.5/${what}?${new URLSearchParams({ lat: String(lat), lon: String(lon), units: 'metric', appid: key })}`);
  if (status === 401) throw new UserError('OpenWeatherMap doesn’t accept this key. A new key can take up to two hours before it works. Check that you copied all of it.', 'refused');
  if (status === 429) throw new UserError('This key has been used too often for now. The app tries again by itself.', 'offline');
  if (status !== 200 || !body) throw new UserError('OpenWeatherMap didn’t give the weather. The app tries again by itself.', 'offline');
  return body;
}

/** They only give steps of three hours, so a day is put together from those. */
function byDay(list, tz) {
  return [...Map.groupBy(list, (x) => localTime(new Date(x.dt * 1000), tz).day)].map(([day, some]) => {
    const kinds = some.map((x) => condition(x.weather[0].id));
    const often = Map.groupBy(kinds, (k) => k);
    const most = [...often].sort((a, b) => Boolean(CONDITIONS[b[0]].wet) - Boolean(CONDITIONS[a[0]].wet) || b[1].length - a[1].length)[0][0];
    return {
      day, high: Math.max(...some.map((x) => x.main.temp_max)), low: Math.min(...some.map((x) => x.main.temp_min)), condition: most,
      chance: Math.max(...some.map((x) => (x.pop ?? 0) * 100)), rain: some.reduce((sum, x) => sum + (x.rain?.['3h'] ?? 0) + (x.snow?.['3h'] ?? 0), 0), wind: Math.max(...some.map((x) => (x.wind?.speed ?? 0) * KMH)),
    };
  });
}

async function look(config, home) {
  const [now, next] = [await get('weather', config, home), await get('forecast', config, home)];
  const days = byDay(next.list, home.tz);
  // What's left of today can be cooler than it is now.
  const today = days.find((d) => d.day === localTime(new Date(), home.tz).day);
  if (today) Object.assign(today, { high: Math.max(today.high, now.main.temp), low: Math.min(today.low, now.main.temp) });
  return {
    now: { temperature: now.main.temp, feels: now.main.feels_like, humidity: now.main.humidity, wind: now.wind?.speed * KMH, gust: now.wind?.gust === undefined ? null : now.wind.gust * KMH, condition: condition(now.weather[0].id) },
    hours: next.list.map((x) => ({ at: x.dt * 1000, temperature: x.main.temp, condition: condition(x.weather[0].id), chance: (x.pop ?? 0) * 100, rain: (x.rain?.['3h'] ?? 0) + (x.snow?.['3h'] ?? 0) })),
    days,
  };
}

export default {
  type: 'openweathermap', name: 'OpenWeatherMap', category: 'online', service: 'weather', order: 3,
  blurb: 'With a free key of your own. Works anywhere.',
  source: { text: 'Weather data by OpenWeather', url: 'https://openweathermap.org/' },
  fields: [{ key: 'key', label: 'Key', type: 'password', required: true, help: 'Under “API keys” in your account at openweathermap.org.' }],

  async setup(input, { home }) {
    const config = { key: String(input.key).trim() };
    await look(config, home);
    return { uid: 'openweathermap', name: 'OpenWeatherMap', config };
  },

  connect(ctx) {
    const poll = poller(ctx, async () => ctx.setService(await look(ctx.config, ctx.home)), { every: 10 * 60_000 });
    return { command() {}, close: poll.close };
  },
};
