/*
iCloud and CalDAV calendars
Version 1.0.0

Shows your calendars from iCloud, Fastmail, Nextcloud and any other service that speaks CalDAV.

## How to connect
1. For iCloud: open https://account.apple.com and sign in. Choose “App-Specific Passwords” and make one for Porchlight. Your normal password doesn’t work here.
2. For Fastmail: open Settings, Privacy & Security, “Manage app passwords” and make one with access to calendars.
3. For Nextcloud and others: choose “Another service” and type the address of the server, such as https://cloud.example.com.
4. Fill in your email address or user name and that password, then choose Connect.
5. Choose for each calendar who sees it: only you, everyone at home, or nobody.

## Good to know
- Only you see your calendars, until you choose to show one to everyone at home.
- Porchlight only reads them. To add or change an event, use the app you always use.
- Google Calendar doesn’t allow this way of signing in. Use “Calendar by link” for Google.
- The app looks for changes every 10 minutes, and shows events from yesterday until two weeks from now.
- This was tested against a simulated server, not the real services.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { openLink, SPAN } from '../server/lib/calendars.js';
import { readCalendar } from '../server/lib/ical.js';
import { unescapeXml } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const SERVERS = { icloud: 'https://caldav.icloud.com/', fastmail: 'https://caldav.fastmail.com/' };
const MOST_CALENDARS = 40;

/** Every program gives the tags its own prefix, such as <d:href>, so those go. What's inside a value stays as it is. */
const plain = (xml) => xml.replace(/<(\/?)[\w.-]+:([\w.-]+)/g, '<$1$2');
const inside = (xml, tag) => new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(xml)?.[1];
const value = (xml) => (xml === undefined ? '' : /<!\[CDATA\[/.test(xml) ? xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim() : unescapeXml(xml.trim()));
const answers = (xml) => [...plain(xml).matchAll(/<response(?:\s[^>]*)?>([\s\S]*?)<\/response>/gi)].map((m) => m[1]);

async function ask(config, url, method, depth, body) {
  const res = await openLink(url, { inside: config.inside, method, body: `<?xml version="1.0" encoding="utf-8"?>${body}`, headers: { Authorization: `Basic ${Buffer.from(`${config.user}:${config.password}`).toString('base64')}`, Depth: String(depth), 'Content-Type': 'application/xml; charset=utf-8', Accept: 'application/xml, text/xml' } });
  if (res.status === 401 || res.status === 403) throw new UserError(config.server === 'icloud' ? 'Apple doesn’t accept that. Use your Apple email address and an app-specific password from account.apple.com, not your normal password.' : 'The user name or password isn’t right. Many services need an app password here, which you make in their settings.', 'refused');
  if (res.status !== 207) throw new UserError(res.status >= 500 ? 'The calendar server is busy. The app tries again by itself.' : 'No calendars were found at that address. Check the address of the server.', res.status >= 500 ? 'offline' : 'missing');
  return { url: res.url, list: answers(res.bytes.toString('utf8')) };
}
const props = (what) => `<propfind xmlns="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><prop>${what}</prop></propfind>`;

/** From the server to the person, to where their calendars are. */
async function findHome(config) {
  const start = config.url;
  let me;
  for (const url of [start, new URL('/.well-known/caldav', start).href]) {
    try {
      const { url: from, list } = await ask(config, url, 'PROPFIND', 0, props('<current-user-principal/>'));
      const href = value(inside(inside(list[0] ?? '', 'current-user-principal') ?? '', 'href'));
      if (href) { me = new URL(href, from).href; break; }
    } catch (e) { if (e.code !== 'missing') throw e; }
  }
  if (!me) throw new UserError('No calendars were found at that address. Check the address of the server.', 'missing');
  const { url, list } = await ask(config, me, 'PROPFIND', 0, props('<c:calendar-home-set/>'));
  const href = value(inside(inside(list[0] ?? '', 'calendar-home-set') ?? '', 'href'));
  if (!href) throw new UserError('This account has no calendars.', 'missing');
  return new URL(href, url).href;
}

async function calendarsAt(config) {
  const { url, list } = await ask(config, config.home, 'PROPFIND', 1, props('<displayname/><resourcetype/><c:supported-calendar-component-set/>'));
  return list.filter((r) => /<calendar[\s/>]/i.test(inside(r, 'resourcetype') ?? '')).filter((r) => { const can = inside(r, 'supported-calendar-component-set'); return !can || /name=["']VEVENT["']/i.test(can); })
    .slice(0, MOST_CALENDARS).map((r) => { const at = new URL(value(inside(r, 'href')), url); return { id: at.pathname, url: at.href, name: value(inside(r, 'displayname')) || 'Calendar' }; });
}

const stamp = (t) => new Date(t).toISOString().replace(/[-:]|\.\d+/g, '');
async function eventsOf(config, calendar, { from, to }, tz) {
  const { list } = await ask(config, calendar.url, 'REPORT', 1, `<c:calendar-query xmlns="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><prop><c:calendar-data/></prop><c:filter><c:comp-filter name="VCALENDAR"><c:comp-filter name="VEVENT"><c:time-range start="${stamp(from)}" end="${stamp(to)}"/></c:comp-filter></c:comp-filter></c:filter></c:calendar-query>`);
  return list.flatMap((r) => { const data = value(inside(r, 'calendar-data')); return data ? readCalendar(data, { from, to, tz }).events : []; }).map((e) => ({ ...e, calendar: calendar.id }));
}

export default {
  type: 'caldav', name: 'iCloud and CalDAV', category: 'online', service: 'calendar', order: 2,
  blurb: 'Your own calendars from iCloud, Fastmail, Nextcloud and others.',
  fields: [
    { key: 'server', label: 'Where are your calendars?', type: 'choice', value: 'icloud', options: [{ value: 'icloud', name: 'iCloud' }, { value: 'fastmail', name: 'Fastmail' }, { value: 'other', name: 'Another service' }] },
    { key: 'url', label: 'Address of the server', type: 'text', placeholder: 'https://cloud.example.com', help: 'Only for another service.', when: { server: 'other' } },
    { key: 'user', label: 'Email address or user name', type: 'text', required: true },
    { key: 'password', label: 'App password', type: 'password', required: true, help: 'For iCloud, make an app-specific password at account.apple.com.' },
  ],

  async setup(input, { owner }) {
    const server = String(input.server || 'icloud');
    let url = SERVERS[server];
    if (!url) {
      const typed = String(input.url ?? '').trim();
      if (!typed) throw new UserError('Please type the address of the server, such as https://cloud.example.com.');
      url = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    }
    const config = { server, url, user: String(input.user).trim(), password: String(input.password).trim(), inside: owner };
    config.home = await findHome(config);
    if (!(await calendarsAt(config)).length) throw new UserError('This account has no calendars.');
    return { uid: `${config.home} ${config.user}`, name: { icloud: 'iCloud', fastmail: 'Fastmail' }[server] ?? new URL(url).hostname, config };
  },

  connect(ctx) {
    const poll = poller(ctx, async () => {
      const calendars = await calendarsAt(ctx.config);
      const now = Date.now();
      const events = [];
      for (const c of calendars) events.push(...await eventsOf(ctx.config, c, { from: now - SPAN.before, to: now + SPAN.after }, ctx.home.tz));
      ctx.setService({ calendars, events });
    }, { every: 10 * 60_000 });
    return { command() {}, close: poll.close };
  },
};
