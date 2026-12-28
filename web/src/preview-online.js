// The weather and the calendar of the pretend home. Nothing here comes from the internet.
import { dayStart, localTime } from '../../server/core/time.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function weather() {
  const now = Math.floor(Date.now() / HOUR) * HOUR;
  const kinds = ['partly', 'partly', 'cloudy', 'cloudy', 'snow', 'snow', 'snow', 'cloudy', 'partly', 'clear'];
  const hours = Array.from({ length: 30 }, (_, i) => {
    const condition = kinds[Math.min(Math.floor(i / 2), 9)];
    return { at: now + i * HOUR, temperature: Math.round((1.5 - 5 * Math.sin((i / 24) * Math.PI)) * 10) / 10, condition, chance: condition === 'snow' ? 70 : condition === 'cloudy' ? 20 : 0 };
  });
  const days = [['partly', 3, -4, 60, 3], ['snow', 0, -7, 80, 6], ['cloudy', 1, -6, 20, 0], ['clear', 4, -5, 0, 0], ['partly', 7, -1, 10, 0], ['rain', 9, 3, 75, 8], ['cloudy', 6, 1, 25, 0]];
  return (tz) => ({ now: { temperature: 1.5, feels: -2.6, humidity: 64, wind: 18, gust: 34, condition: 'partly' }, hours, days: days.map(([condition, high, low, chance, rain], i) => ({ day: localTime(new Date(Date.now() + i * DAY), tz).day, condition, high, low, chance, rain })) });
}

function events(tz) {
  const at = (day, hour) => dayStart(localTime(new Date(Date.now() + day * DAY), tz).day, tz) + hour * HOUR;
  const list = [['family', 'Trash and recycling', 1, null], ['family', 'Soccer practice', 1, 17, 1.5, 'Lincoln Park'], ['work', 'Design review', 1, 10, 1], ['family', 'Dinner with Jordan', 0, Math.min(23, (Date.now() - at(0, 0)) / HOUR + 2 | 0), 0.9], ['work', 'Dentist', 2, 8.5, 1, '12 Main Street'], ['family', 'Grandma’s birthday', 4, null], ['work', 'Quarterly planning', 5, 9, 3], ['family', 'Piano lesson', 6, 16, 0.75], ['family', 'Trash and recycling', 8, null], ['family', 'School break', 9, null, 72]];
  // Things that come back every week, so other weeks and months have something too.
  const weekly = [['family', 'Trash and recycling', 1, null], ['family', 'Soccer practice', 1, 17, 1.5, 'Lincoln Park'], ['family', 'Piano lesson', 6, 16, 0.75], ['work', 'Team lunch', 3, 12, 1]];
  for (let w = -9; w < 56; w++) if (w < 0 || w > 1) for (const [calendar, title, day, ...rest] of weekly) list.push([calendar, title, day + w * 7, ...rest]);
  list.push(['family', 'Ski trip', 19, null, 96], ['work', 'Conference', 24, 9, 32, 'Denver'], ['family', 'Movie night', 12, 19, 2.5]);
  return list.map(([calendar, title, day, hour, long = hour === null ? 24 : 1, place = ''], i) => ({ id: String(i), calendar, title, start: at(day, hour ?? 0), end: at(day, hour ?? 0) + long * HOUR, allDay: hour === null, place }));
}

export function online(stubs, data) {
  const service = (what) => (ctx) => { ctx.setService(what(ctx.home.tz)); ctx.ok(); return { command() {}, close() {} }; };
  stubs['open-meteo'].setup = async () => ({ uid: 'open-meteo', name: 'Open-Meteo', config: {} });
  stubs['open-meteo'].connect = service(weather());
  stubs.nws.setup = async () => ({ uid: 'nws', name: 'National Weather Service', config: {} });
  // Somewhere there's always a storm on its way, so its warning can be seen here.
  stubs.nws.connect = service((tz) => ({ ...weather()(tz), warnings: [{ id: 'w', title: 'Winter Storm Warning', text: 'Heavy snow expected. Total snow accumulations of 5 to 8 inches.\n\nTravel could be very difficult.', until: Date.now() + 9 * HOUR }] }));
  stubs.caldav.connect = service((tz) => ({ calendars: [{ id: 'family', name: 'Family' }, { id: 'work', name: 'Work' }], events: events(tz) }));
  data.connections.push(
    { id: 'outside', type: 'open-meteo', name: 'Open-Meteo', uid: 'open-meteo', config: {}, service: 'weather' },
    { id: 'icloud', type: 'caldav', name: 'iCloud', uid: 'icloud', config: { server: 'icloud', user: 'alex@example.com', password: 'pretend' }, service: 'calendar', userId: 'you', shows: { family: 'everyone' } },
  );
}
