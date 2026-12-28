// Pretend online services: the weather from three of them, and a calendar server that speaks CalDAV.
import { site } from './fake-lights.js';

const iso = (t) => new Date(t).toISOString();
const HOUR = 3_600_000;
export const hourNow = () => Math.floor(Date.now() / HOUR) * HOUR;

/** Open-Meteo for a home on UTC. `wet` is the hour from now in which rain starts. */
export function openMeteo({ temperature = 3.4, wet = null, code = 2 } = {}) {
  const midnight = Math.floor(Date.now() / (24 * HOUR)) * 24 * HOUR;
  const times = Array.from({ length: 168 }, (_, i) => midnight + i * HOUR);
  const rains = (t) => wet !== null && t >= hourNow() + wet * HOUR;
  const days = Array.from({ length: 7 }, (_, i) => iso(midnight + i * 24 * HOUR).slice(0, 10));
  return {
    utc_offset_seconds: 0, current: { time: iso(Date.now()).slice(0, 16), temperature_2m: temperature, apparent_temperature: -1.2, relative_humidity_2m: 81, weather_code: code, wind_speed_10m: 18.4, wind_gusts_10m: 36 },
    hourly: { time: times.map((t) => iso(t).slice(0, 16)), temperature_2m: times.map(() => 2), weather_code: times.map((t) => (rains(t) ? 61 : 3)), precipitation_probability: times.map((t) => (rains(t) ? 80 : 5)), precipitation: times.map((t) => (rains(t) ? 1.2 : 0)) },
    daily: { time: days, weather_code: days.map(() => 73), temperature_2m_max: days.map(() => 5), temperature_2m_min: days.map(() => -4.6), precipitation_sum: days.map(() => 2.4), precipitation_probability_max: days.map(() => 90), wind_speed_10m_max: days.map(() => 30) },
  };
}

export const openWeather = {
  weather: () => ({ weather: [{ id: 803 }], main: { temp: 8.2, feels_like: 6, humidity: 70 }, wind: { speed: 5, gust: 10 } }),
  forecast: () => ({ list: Array.from({ length: 40 }, (_, i) => ({ dt: (hourNow() + (i + 1) * 3 * HOUR) / 1000, main: { temp: 6, temp_min: 5, temp_max: 7 }, weather: [{ id: i === 2 ? 502 : 800 }], wind: { speed: 4 }, pop: i === 2 ? 0.9 : 0, ...(i === 2 && { rain: { '3h': 6 } }) })) }),
};

export function nws({ alerts = [] } = {}) {
  const at = 'https://api.weather.gov';
  const seen = [];
  const period = (t, isDaytime, more) => ({ startTime: iso(t), isDaytime, temperature: 41, temperatureUnit: 'F', windSpeed: '5 to 10 mph', probabilityOfPrecipitation: { value: 20 }, shortForecast: 'Slight Chance Light Rain', icon: `${at}/icons/land/day/rain,20?size=small`, ...more });
  return {
    seen, alerts,
    answer(url, { headers }) {
      seen.push({ url, agent: headers['user-agent'] });
      const path = url.slice(at.length);
      if (path === '/points/51.51,-0.13') return [404, {}];
      if (path.startsWith('/points/')) return { properties: { forecast: `${at}/gridpoints/LOT/1,2/forecast`, forecastHourly: `${at}/gridpoints/LOT/1,2/forecast/hourly`, observationStations: `${at}/gridpoints/LOT/1,2/stations` } };
      if (path.endsWith('/stations')) return { features: [{ id: `${at}/stations/KMDW` }] };
      if (path.endsWith('/observations/latest')) return { properties: { timestamp: iso(Date.now() - 600_000), temperature: { value: 4, unitCode: 'wmoUnit:degC' }, relativeHumidity: { value: 60.4 }, windSpeed: { value: 20, unitCode: 'wmoUnit:km_h-1' }, windGust: { value: null }, windChill: { value: 0.6, unitCode: 'wmoUnit:degC' }, heatIndex: { value: null } } };
      if (path.endsWith('/hourly')) return { properties: { periods: Array.from({ length: 60 }, (_, i) => period(hourNow() + i * HOUR, true, i === 4 ? { icon: `${at}/icons/land/day/tsra,70?size=small`, probabilityOfPrecipitation: { value: 70 }, temperature: { value: 5, unitCode: 'wmoUnit:degC' } } : {})) } };
      if (path.endsWith('/forecast')) return { properties: { periods: Array.from({ length: 14 }, (_, i) => period(hourNow() + i * 12 * HOUR, i % 2 === 0, { temperature: i % 2 ? 23 : 41 })) } };
      if (path.startsWith('/alerts/active?point=')) return { features: alerts.map((p) => ({ properties: { status: 'Actual', messageType: 'Alert', ...p } })) };
      return [404, {}];
    },
  };
}

const stamp = (t) => iso(t).replace(/[-:]|\.\d+/g, '');
export const event = ({ uid = 'e1', title = 'Dentist', start, end = start + HOUR, extra = '' }) => `BEGIN:VEVENT\r\nUID:${uid}\r\nSUMMARY:${title}\r\nDTSTART:${stamp(start)}\r\nDTEND:${stamp(end)}\r\n${extra}END:VEVENT\r\n`;
export const calendar = (events, name = '') => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${name && `X-WR-CALNAME:${name}\r\n`}${events.join('')}END:VCALENDAR\r\n`;

/** A CalDAV server with a calendar, a second one, and a list of tasks that isn't one. It uses prefixes the way Apple and Nextcloud do. */
export async function caldav({ password = 'right-pass' } = {}) {
  const got = [];
  const events = { '/cal/sam/home/': [], '/cal/sam/work/': [] };
  const multi = (inner) => [207, `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:cal="urn:ietf:params:xml:ns:caldav">${inner}</d:multistatus>`];
  const row = (href, props) => `<d:response><d:href>${href}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const box = (href, name, type, comp) => row(href, `<d:displayname>${name}</d:displayname><d:resourcetype><d:collection/>${type}</d:resourcetype><cal:supported-calendar-component-set><cal:comp name="${comp}"/></cal:supported-calendar-component-set>`);
  const server = await site(({ method, path, body, headers }) => {
    got.push({ method, path, body, depth: headers.depth });
    if (path === '/.well-known/caldav') return [301, '', { Location: '/dav/' }];
    if (Buffer.from((headers.authorization ?? '').replace('Basic ', ''), 'base64').toString() !== `sam@example.com:${password}`) return [401, ''];
    if (path === '/dav/') return multi(row('/dav/', '<d:current-user-principal><d:href>/principals/sam/</d:href></d:current-user-principal>'));
    if (path === '/principals/sam/') return multi(row(path, '<cal:calendar-home-set><d:href>/cal/sam/</d:href></cal:calendar-home-set>'));
    if (path === '/cal/sam/') return multi(row(path, '<d:resourcetype><d:collection/></d:resourcetype>') + box('/cal/sam/home/', 'Home &amp; kids', '<cal:calendar/>', 'VEVENT') + box('/cal/sam/work/', 'Work', '<cal:calendar/>', 'VEVENT') + box('/cal/sam/tasks/', 'Tasks', '<cal:calendar/>', 'VTODO'));
    if (method === 'REPORT' && events[path]) return multi(events[path].map((e, i) => row(`${path}${i}.ics`, `<cal:calendar-data>${calendar([e]).replace(/&/g, '&amp;').replace(/\r/g, '&#13;')}</cal:calendar-data>`)).join(''));
    return [404, ''];
  });
  return { ...server, got, events, setPassword: (p) => { password = p; } };
}
