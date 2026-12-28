import { drivers, internet, until, host, closeAll } from './helpers.js';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { calendar, caldav, event, hourNow, nws, openMeteo, openWeather } from './fake-online.js';
import { site } from './fake-lights.js';

const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { describeHome } = await import('../server/core/home-guide.js');
const { readCalendar } = await import('../server/lib/ical.js');
const { rainComing } = await import('../server/core/weather.js');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const open = [];
after(async () => { for (const c of open) await c(); await closeAll(); });

function makeHome({ town = true } = {}) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  if (town) Object.assign(hub.data.home, { city: 'Chicago', lat: 41.85003, lon: -87.65005, tz: 'UTC' });
  hub.automations.stopped = false;
  const [owner, sam, kim] = [{ id: 'o', name: 'Alex', role: 'owner' }, { id: 's', name: 'Sam', role: 'member' }, { id: 'k', name: 'Kim', role: 'member' }];
  hub.data.users.push(owner, sam, kim);
  open.push(() => hub.stop());
  const api = createApi(hub, { timeZone: () => 'Europe/London' });
  return { hub, owner, sam, kim, call: (name, args, user = owner) => api.call(name, args, user) };
}
const asked = [];
/** Answers for every maker at once, and keeps what they were sent. */
const world = (answers) => internet((url, options) => { asked.push({ url, ...options }); const key = Object.keys(answers).find((k) => url.startsWith(k)); return key ? answers[key](url, options) : [404, {}]; });
const weatherIn = (hub) => until(() => hub.services.weather(), 'the weather');

test('The weather without an account: only the town goes out, and everyone sees it', async () => {
  world({ 'https://api.open-meteo.com/': () => openMeteo({ wet: 3 }) });
  const { hub, call, owner, sam } = makeHome();
  asked.length = 0;
  await call('service.add', { type: 'open-meteo' });
  const w = await weatherIn(hub);
  assert.deepEqual([w.now.temperature, w.now.feels, w.now.condition, w.days.length, w.days[0].low], [3.4, -1.2, 'partly', 7, -4.6]);
  assert.ok(w.hours[0].at <= hourNow() && w.hours.at(-1).at > hourNow() + DAY);
  assert.equal(rainComing(w, 2), null);
  assert.equal(rainComing(w, 6), hourNow() + 3 * HOUR);
  const q = new URL(asked[0].url).searchParams;
  assert.deepEqual([q.get('latitude'), q.get('longitude')], ['41.85', '-87.65'], 'rounded');
  assert.doesNotMatch(JSON.stringify(asked), /Chicago|Alex|My home/);
  for (const user of [owner, sam]) assert.equal(hub.services.view(user).weather.data.now.temperature, 3.4);
  assert.equal(hub.snapshot().connections.length, 0, 'it isn’t one of the devices');
  assert.match(describeHome(hub).now, /Outside it is 38.1°, partly cloudy\. Today: snow, high 41°, low 23.7°, 90% chance/);
  assert.match(describeHome(hub).now, /Rain or snow is likely from/);
});

test('A home without a town says what to do first, and members can’t change the weather', async () => {
  world({ 'https://api.open-meteo.com/': () => openMeteo() });
  const a = makeHome({ town: false });
  await assert.rejects(a.call('service.add', { type: 'open-meteo' }), /Set your town in Settings, Home/);
  const { hub, call, sam } = makeHome();
  await assert.rejects(call('service.add', { type: 'open-meteo' }, sam), /Only the owner/);
  assert.deepEqual([...new Set((await call('service.types', {}, sam)).map((t) => t.service))], ['calendar']);
  assert.equal((await call('service.types', {}))[0].type, 'calendar-link');
  assert.ok(!(await call('connection.types', {})).some((t) => t.category === 'online'), 'and it isn’t among the devices to add');
  const { id } = await call('service.add', { type: 'open-meteo' });
  await assert.rejects(call('service.remove', { id }, sam), /already removed/);
  await assert.rejects(call('connection.add', { type: 'open-meteo' }), /Weather and calendars/);
  // Another town is other weather.
  await weatherIn(hub);
  asked.length = 0;
  await call('home.update', { city: { label: 'London', lat: 51.5074, lon: -0.1278 } });
  await until(() => asked.some((x) => x.url.includes('latitude=51.51')), 'the new town');
});

test('OpenWeatherMap: a wrong key says so, and a new service takes the place of the old one', async () => {
  const good = (url, answer) => (new URL(url).searchParams.get('appid') === 'good' ? answer() : [401, { message: 'Invalid API key' }]);
  world({ 'https://api.open-meteo.com/': () => openMeteo(), 'https://api.openweathermap.org/data/2.5/weather': (u) => good(u, openWeather.weather), 'https://api.openweathermap.org/data/2.5/forecast': (u) => good(u, openWeather.forecast) });
  const { hub, call } = makeHome();
  await call('service.add', { type: 'open-meteo' });
  await assert.rejects(call('service.add', { type: 'openweathermap', config: { key: 'bad' } }), /two hours/);
  assert.deepEqual(hub.data.connections.map((c) => c.type), ['open-meteo'], 'the old one stays until the new one works');
  const { id } = await call('service.add', { type: 'openweathermap', config: { key: 'good' } });
  assert.deepEqual(hub.data.connections.map((c) => c.type), ['openweathermap']);
  const w = await until(() => hub.services.weather()?.now.temperature === 8.2 && hub.services.weather(), 'the weather');
  assert.deepEqual([w.now.wind, w.now.gust, w.now.condition], [18, 36, 'cloudy']);
  const wet = w.days.find((d) => d.chance === 90);
  assert.deepEqual([wet.condition, wet.rain], ['pouring', 6]);
  assert.equal(rainComing(w, 24), hourNow() + 9 * HOUR);
  const { fields } = await call('service.config', { id });
  assert.deepEqual([fields[0].saved, fields[0].value], [true, undefined], 'the key never goes to the screen');
});

test('National Weather Service: measured now, a low chance isn’t rain, and warnings', async () => {
  const fake = nws({ alerts: [{ id: 'w1', event: 'Winter Storm Warning', headline: 'Until 6 PM', description: 'Heavy snow.', instruction: 'Stay home.', ends: new Date(Date.now() + 5 * HOUR).toISOString() }, { id: 't', event: 'Test Message', status: 'Test' }] });
  world({ 'https://api.weather.gov': fake.answer });
  const { hub, call, sam } = makeHome();
  await call('service.add', { type: 'nws' });
  const w = await weatherIn(hub);
  assert.deepEqual([w.now.temperature, w.now.feels, w.now.humidity, w.now.wind, w.now.condition], [4, 0.6, 60, 20, 'cloudy']);
  assert.deepEqual([w.hours[1].temperature, w.hours[1].condition, w.hours[4].condition, w.hours[4].temperature], [5, 'cloudy', 'thunder', 5]);
  assert.ok(w.days.length >= 7 && w.days.slice(1, 6).every((d) => d.high === 5 && d.low === -5));
  assert.deepEqual(w.warnings.map((x) => x.title), ['Winter Storm Warning']);
  assert.match(w.warnings[0].text, /Heavy snow\.\n\nStay home\./);
  assert.equal(hub.services.view(sam).weather.source.url, 'https://www.weather.gov/');
  assert.ok(fake.seen.every((x) => x.agent === 'Porchlight home app'));
  const abroad = makeHome();
  Object.assign(abroad.hub.data.home, { lat: 51.51, lon: -0.13 });
  await assert.rejects(abroad.call('service.add', { type: 'nws' }), /only covers the United States/);
});

test('Automations go by the weather once, not every minute', async () => {
  let give = { temperature: 3, wet: null };
  world({ 'https://api.open-meteo.com/': () => openMeteo(give) });
  const { hub, call } = makeHome();
  const { id } = await call('service.add', { type: 'open-meteo' });
  await weatherIn(hub);
  const rule = (name, trigger, condition) => call('automation.save', { name, trigger, condition, actions: [{ type: 'wait', minutes: 1 }] });
  await rule('Rain', { type: 'weather', event: 'rain', value: 3 });
  await rule('Frost', { type: 'weather', event: 'below', value: 0 });
  await rule('Sprinklers', { type: 'time', at: '00:00', days: [] }, { type: 'dry', hours: 12 });
  await assert.rejects(rule('x', { type: 'weather', event: 'rain', value: 99 }), /between 1 and 24/);
  await assert.rejects(rule('x', { type: 'weather', event: 'constructor' }), /what the weather/);
  const ran = [];
  hub.automations.run = (a) => { ran.push(a.name); };
  let t = Date.now();
  const minute = (n = 1) => { t += n * 60_000; hub.automations.lookOutside(new Date(t)); };
  const change = async (next) => { give = next; await call('service.retry', { id }); await until(() => hub.services.weather()?.now.temperature === next.temperature, 'new weather'); };
  minute(); minute();
  assert.deepEqual(ran, [], 'the first look isn’t news');
  await change({ temperature: -2, wet: 1 });
  minute(); minute();
  assert.deepEqual(ran, ['Rain', 'Frost']);
  const dry = hub.data.automations.find((a) => a.name === 'Sprinklers');
  assert.equal(hub.automations.allowed(dry, new Date()), false, 'rain is on its way');
  // A forecast that goes back and forth doesn't set it off again.
  await change({ temperature: 1, wet: null });
  minute();
  assert.equal(hub.automations.allowed(dry, new Date()), true);
  await change({ temperature: -1, wet: 1 });
  minute();
  assert.deepEqual(ran, ['Rain', 'Frost']);
  await change({ temperature: 1, wet: null });
  minute(); minute(61);
  await change({ temperature: -1, wet: 1 });
  minute();
  assert.deepEqual(ran, ['Rain', 'Frost', 'Rain', 'Frost']);
  assert.equal(hub.automations.allowed(dry, new Date(Date.now() + 4 * HOUR)), true, 'weather that’s hours old counts as unknown, and then it runs');
});

test('A new weather warning sets something off, and an old one doesn’t', async () => {
  const fake = nws({ alerts: [{ id: 'w1', event: 'Wind Advisory' }] });
  world({ 'https://api.weather.gov': fake.answer });
  const { hub, call } = makeHome();
  const { id } = await call('service.add', { type: 'nws' });
  await weatherIn(hub);
  await call('automation.save', { name: 'Warn', trigger: { type: 'weather', event: 'warning' }, actions: [{ type: 'wait', minutes: 1 }] });
  const ran = [];
  hub.automations.run = (a, now, { about }) => { ran.push(about.title); };
  hub.automations.lookOutside(new Date());
  fake.alerts.push({ id: 'w2', event: 'Tornado Warning' });
  await call('service.retry', { id });
  await until(() => hub.services.weather().warnings.length === 2, 'the second warning');
  hub.automations.lookOutside(new Date());
  hub.automations.lookOutside(new Date());
  assert.deepEqual(ran, ['Tornado Warning']);
});

test('A calendar belongs to whoever connects it, until they show it to everyone', async () => {
  const start = hourNow() + 5 * HOUR;
  let text = calendar([event({ title: 'Surprise party', start })], 'Sam’s plans');
  const link = 'https://calendar.google.com/calendar/ical/secret-123/basic.ics';
  world({ [link]: () => [200, text], 'https://example.com/moved.ics': () => [302, '', { Location: link }], 'https://example.com/page': () => [200, '<html></html>'], 'https://calendar.google.com/gone.ics': () => [404, ''] });
  const { hub, call, owner, sam, kim } = makeHome();
  const { id, name } = await call('service.add', { type: 'calendar-link', config: { url: link.replace('https', 'webcal') } }, sam);
  assert.equal(name, 'Sam’s plans');
  const sees = (user) => hub.services.view(user).calendar.events.map((e) => e.title);
  await until(() => sees(sam).length, 'the events');
  assert.deepEqual([sees(sam), sees(owner), sees(kim)], [['Surprise party'], [], []]);
  // The owner sets up the home, but can't reach into someone's calendar, or even see that it's there.
  assert.doesNotMatch(JSON.stringify([hub.snapshot(), hub.services.view(owner), await call('history.list', {})]), /Sam’s plans|secret-123|calendar-link/);
  for (const op of ['service.config', 'service.remove', 'service.retry', 'connection.config', 'connection.remove', 'connection.retry']) await assert.rejects(call(op, { id }), /already removed/, op);
  assert.doesNotMatch(JSON.stringify([await call('service.config', { id }, sam), hub.services.view(sam)]), /secret-123/, 'the link isn’t shown again');
  assert.deepEqual(hub.services.shared(), [], 'automations don’t go by it either');
  await assert.rejects(call('service.show', { id, calendar: 'main', who: 'everyone' }), /already removed/);
  await call('service.show', { id, calendar: 'main', who: 'everyone' }, sam);
  assert.deepEqual([sees(owner), sees(kim)], [['Surprise party'], ['Surprise party']]);
  await call('service.show', { id, calendar: 'main', who: 'off' }, sam);
  assert.deepEqual([sees(sam), sees(kim)], [[], []]);
  await call('service.show', { id, calendar: 'main', who: 'me' }, sam);
  text = calendar([event({ title: 'Canceled after all', start })]);
  await call('service.retry', { id }, sam);
  await until(() => sees(sam)[0] === 'Canceled after all', 'the change');

  await call('service.add', { type: 'calendar-link', config: { url: 'https://example.com/moved.ics' } }, kim);
  for (const [url, words] of [['https://example.com/page', /opens a page, not a calendar/], ['https://calendar.google.com/gone.ics', /Copy it again/], ['nonsense', /whole link/], ['http://example.com/a.ics', /https/], ['file:///etc/passwd', /https/]]) await assert.rejects(call('service.add', { type: 'calendar-link', config: { url } }, kim), words, url);
  // Someone who moves out takes their calendars along.
  await hub.services.forgetPerson('s');
  assert.deepEqual(hub.data.connections.map((c) => c.userId), ['k']);
});

test('Only an owner can use a calendar server inside the home', async () => {
  world({});
  let opened = 0;
  const server = await site(() => { opened += 1; return [200, calendar([event({ start: hourNow() })], 'At home')]; });
  open.push(server.close);
  const { call, sam } = makeHome();
  const url = `http://${host}:${server.port}/a.ics`;
  await assert.rejects(call('service.add', { type: 'calendar-link', config: { url } }, sam), /https/);
  assert.equal(opened, 0);
  assert.equal((await call('service.add', { type: 'calendar-link', config: { url } })).name, 'At home');
});

test('CalDAV: finds the calendars, and each has its own choice of who sees it', async () => {
  const server = await caldav();
  open.push(server.close);
  const start = hourNow() + 2 * HOUR;
  server.events['/cal/sam/home/'].push(event({ uid: 'a', title: 'Soccer & snacks', start, extra: 'LOCATION:Main St 1\\, Springfield\r\n' }));
  server.events['/cal/sam/work/'].push(event({ uid: 'b', title: 'Review', start: start + HOUR }));
  const { hub, call, owner, kim } = makeHome();
  const config = { server: 'other', url: `http://${host}:${server.port}`, user: 'sam@example.com', password: 'right-pass' };
  await assert.rejects(call('service.add', { type: 'caldav', config: { ...config, password: 'wrong' } }), /app password/);
  await assert.rejects(call('service.add', { type: 'caldav', config: { ...config, url: '' } }), /address of the server/);
  const { id } = await call('service.add', { type: 'caldav', config });
  const view = await until(() => { const v = hub.services.view(owner).calendar; return v.events.length === 2 && v; }, 'the events');
  assert.deepEqual(view.events.map((e) => [e.title, e.from, e.place]), [['Soccer & snacks', 'Home & kids', 'Main St 1, Springfield'], ['Review', 'Work', '']]);
  assert.deepEqual(view.mine[0].calendars.map((c) => [c.name, c.shows]), [['Home & kids', 'me'], ['Work', 'me']]);
  await call('service.show', { id, calendar: view.mine[0].calendars[0].id, who: 'everyone' });
  assert.deepEqual(hub.services.view(kim).calendar.events.map((e) => e.title), ['Soccer & snacks']);
  // A password that's no longer right is tried once, not over and over.
  server.setPassword('changed');
  server.got.length = 0;
  await call('service.retry', { id });
  await until(() => hub.services.view(owner).calendar.mine[0].status === 'error', 'the sentence about the password');
  await new Promise((r) => { setTimeout(r, 1300); });
  assert.equal(server.got.length, 1);
  assert.ok(!hub.data.activity.some((x) => /CalDAV|127/.test(x.text)));
});

test('iCloud: the password only goes to Apple', async () => {
  const xml = (inner) => [207, `<multistatus xmlns="DAV:"><response><href>/</href><propstat><prop>${inner}</prop></propstat></response></multistatus>`];
  world({
    'https://caldav.icloud.com/123/principal/': () => xml('<calendar-home-set xmlns="urn:ietf:params:xml:ns:caldav"><href xmlns="DAV:">https://p34-caldav.icloud.com:443/123/calendars/</href></calendar-home-set>'),
    'https://caldav.icloud.com/': () => xml('<current-user-principal><href>/123/principal/</href></current-user-principal>'),
    'https://p34-caldav.icloud.com/123/calendars/': (u, { method }) => (method === 'REPORT' ? [207, '<multistatus xmlns="DAV:"/>'] : xml('<displayname>Family</displayname><resourcetype><collection/><calendar xmlns="urn:ietf:params:xml:ns:caldav"/></resourcetype>')),
  });
  asked.length = 0;
  const { call, sam } = makeHome();
  assert.equal((await call('service.add', { type: 'caldav', config: { user: 'sam@example.com', password: 'abcd-efgh' } }, sam)).name, 'iCloud');
  assert.ok(asked.every((x) => x.headers.authorization && new URL(x.url).hostname.endsWith('icloud.com')));
});

test('Automations before an event, only from a calendar everyone sees', async () => {
  const start = hourNow() + 10 * HOUR;
  const link = 'https://example.com/trash.ics';
  const day = new Date(start).toISOString().slice(0, 10);
  world({ [link]: () => [200, calendar([event({ uid: 't', title: 'Trash pickup', start }), `BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Recycling\r\nDTSTART;VALUE=DATE:${day.replaceAll('-', '')}\r\nEND:VEVENT\r\n`])] });
  const { hub, call, owner } = makeHome();
  const { id } = await call('service.add', { type: 'calendar-link', config: { url: link } });
  await until(() => hub.services.view(owner).calendar.events.length === 2, 'the events');
  const [allDay, timed] = hub.services.view(owner).calendar.events;
  assert.deepEqual([allDay.allDay, allDay.start, allDay.end - allDay.start], [true, Date.parse(day), DAY]);
  assert.equal(timed.start, start);
  await call('automation.save', { name: 'Bins', trigger: { type: 'event', edge: 'start', before: 30, words: 'TRASH' }, actions: [{ type: 'wait', minutes: 1 }] });
  const ran = [];
  hub.automations.run = (a, now, { about }) => { ran.push(about.title); };
  const at = start - 30 * 60_000;
  const look = () => { hub.automations.lookAtCalendar(new Date(at - 60_000), at - 120_000); hub.automations.lookAtCalendar(new Date(at), at - 60_000); hub.automations.lookAtCalendar(new Date(at + 60_000), at); };
  look();
  assert.deepEqual(ran, []);
  await call('service.show', { id, calendar: 'main', who: 'everyone' });
  look();
  assert.deepEqual(ran, ['Trash pickup']);
});

test('Reads what real calendars contain', () => {
  const from = Date.parse('2026-03-01T00:00:00Z');
  const read = (lines, tz = 'America/Chicago', days = 31) => readCalendar(['BEGIN:VCALENDAR', ...lines, 'END:VCALENDAR'].join('\r\n'), { from, to: from + days * DAY, tz }).events.map((e) => [e.title, new Date(e.start).toISOString().slice(0, 16), (e.end - e.start) / HOUR]);
  const vevent = (...l) => ['BEGIN:VEVENT', ...l, 'END:VEVENT'];
  // Weekly at 9 by the clock, also after the clocks change. One day is moved and one is dropped.
  assert.deepEqual(read([...vevent('UID:a', 'SUMMARY:Yoga\\, slow', ' ly', 'DTSTART;TZID=Central Standard Time:20260104T090000', 'DTEND;TZID=Central Standard Time:20260104T100000', 'RRULE:FREQ=WEEKLY;BYDAY=SU', 'EXDATE;TZID=Central Standard Time:20260315T090000', 'BEGIN:VALARM', 'SUMMARY:Not this', 'TRIGGER:-PT15M', 'END:VALARM'),
    ...vevent('UID:a', 'SUMMARY:Yoga late', 'RECURRENCE-ID;TZID=Central Standard Time:20260322T090000', 'DTSTART;TZID=Central Standard Time:20260322T200000', 'DURATION:PT1H30M')]),
  [['Yoga, slowly', '2026-03-01T15:00', 1], ['Yoga, slowly', '2026-03-08T14:00', 1], ['Yoga late', '2026-03-23T01:00', 1.5], ['Yoga, slowly', '2026-03-29T14:00', 1]]);
  // A whole day follows the home, and the day the clocks change has 23 hours.
  assert.deepEqual(read(vevent('UID:b', 'SUMMARY:Off', 'DTSTART;VALUE=DATE:20260308', 'DTEND;VALUE=DATE:20260309')), [['Off', '2026-03-08T06:00', 23]]);
  assert.deepEqual(read(vevent('UID:c', 'SUMMARY:Gone', 'STATUS:CANCELLED', 'DTSTART:20260305T100000Z')), []);
  assert.deepEqual(read(vevent('UID:d', 'SUMMARY:Holiday', 'DTSTART;VALUE=DATE:20260220', 'DTEND;VALUE=DATE:20260303')).length, 1, 'something that’s underway');
  assert.deepEqual(read(vevent('UID:e', 'SUMMARY:Odd', 'DTSTART;TZID="Made up, zone":20260305T100000', 'RRULE:FREQ=HOURLY')), [['Odd', '2026-03-05T16:00', 0]]);
  assert.deepEqual(read(['junk', 'BEGIN:VEVENT', 'DTSTART:never', 'END:VEVENT']), []);
  const slow = Date.now();
  read(vevent('UID:f', `X-A;P=${','.repeat(5000)}`, 'DTSTART:19000101T000000Z', 'RRULE:FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30'));
  assert.ok(Date.now() - slow < 2000);
});

test('A week or a month: asked for by itself, with only what this person may see', async () => {
  const { addDays, daysOf, eventsByDay, firstWeekday, monthStart, periodName } = await import('../web/src/outside.js');
  const [soon, far] = [hourNow() + 3 * HOUR, hourNow() + 200 * DAY];
  const link = 'https://calendar.google.com/calendar/ical/secret-9/basic.ics';
  let title = 'Surprise party';
  world({ [link]: () => [200, calendar([event({ uid: 'a', title, start: far }), event({ uid: 'b', title: 'Lunch', start: soon })])] });
  const { hub, call, owner, sam } = makeHome();
  const { id } = await call('service.add', { type: 'calendar-link', config: { url: link } }, sam);
  await until(() => hub.services.view(sam).calendar.events.length === 1, 'only the next two weeks');
  const range = { from: far - DAY, to: far + 20 * DAY };
  const sees = async (user) => (await call('calendar.events', range, user)).map((e) => e.title);
  assert.deepEqual([await sees(sam), await sees(owner)], [['Surprise party'], []]);
  // The screen knows when to ask again, also when only something far away changed.
  const before = hub.services.view(sam).calendar.version;
  assert.equal(hub.services.view(owner).calendar.version, '');
  title = 'Canceled party';
  await call('service.retry', { id }, sam);
  await until(() => hub.services.view(sam).calendar.version !== before, 'a new version');
  assert.deepEqual(await sees(sam), ['Canceled party']);
  await call('service.show', { id, calendar: 'main', who: 'everyone' }, sam);
  assert.deepEqual(await sees(owner), ['Canceled party']);
  for (const bad of [{}, { from: 0, to: 9e12 }, { from: 5, to: 1 }, { from: 'x', to: 'y' }]) await assert.rejects(call('calendar.events', bad), /week or a month/);

  assert.deepEqual([firstWeekday('en-US'), firstWeekday('nl-NL'), firstWeekday('???')], [0, 1, 0]);
  const month = daysOf('month', '2027-01-17', 0);
  assert.deepEqual([month[0], month.at(-1), month.length], ['2026-12-27', '2027-02-06', 42]);
  assert.deepEqual([daysOf('month', '2027-02-10', 1).length, daysOf('week', '2026-12-28', 1)[0], daysOf('week', '2026-12-28', 0)[0]], [28, '2026-12-28', '2026-12-27']);
  assert.deepEqual([monthStart('2026-12-28', 1), monthStart('2027-01-31', -1), addDays('2028-02-28', 1)], ['2027-01-01', '2026-12-01', '2028-02-29']);
  assert.deepEqual([periodName('month', '2027-01-17', month), periodName('week', '2026-12-28', daysOf('week', '2026-12-28', 0))], ['January 2027', 'Dec 27 to Jan 2']);
  // A trip is on each of its days, also when it began before this month. It ends at midnight, so not on the day after.
  const tz = 'America/Chicago';
  const on = eventsByDay([{ title: 'Trip', allDay: true, start: Date.parse('2026-12-20T06:00Z'), end: Date.parse('2026-12-29T06:00Z') }, { title: 'Late', allDay: false, start: Date.parse('2026-12-29T05:30Z'), end: Date.parse('2026-12-29T07:00Z') }], month, tz);
  assert.deepEqual(['2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30'].map((d) => on.get(d).map((e) => e.title)), [['Trip'], ['Trip', 'Late'], ['Late'], []]);
});
