/*
Calendar by link
Version 1.0.0

Shows a calendar that has a private or public link: Google Calendar, Outlook, a school, a sports team or trash collection.

## How to connect
1. For Google Calendar: open https://calendar.google.com on a computer, choose the three dots next to the calendar, then “Settings and sharing”. Copy the “Secret address in iCal format” at the bottom.
2. For Outlook: open https://outlook.live.com/calendar on a computer, choose Settings, Calendar, “Shared calendars”. Under “Publish a calendar”, publish it with all details and copy the ICS link.
3. For anything else: look for “Subscribe”, “iCal” or “ICS” and copy that link.
4. Paste the link here and choose Connect.

## Good to know
- Only you see it, until you choose to show it to everyone at home.
- Porchlight only reads the calendar. To add or change an event, use the app you always use.
- Whoever has a secret link can read your calendar, so treat it like a password. Porchlight keeps it and never shows it again.
- The app looks for changes every 15 minutes. Google and Outlook can take some hours to put a change behind the link.
- It shows events from yesterday until two weeks from now.
- This was tested against simulated calendars, not the real services.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { openLink, SPAN } from '../server/lib/calendars.js';
import { readCalendar } from '../server/lib/ical.js';
import { poller } from '../server/lib/poll.js';

async function read(url, inside, headers = {}) {
  const res = await openLink(url, { inside, headers: { Accept: 'text/calendar, */*;q=0.5', ...headers } });
  if (res.status === 304) return { same: true };
  if ([401, 403, 404, 410].includes(res.status)) throw new UserError('That link doesn’t open a calendar any more. Copy it again from your calendar, then connect again.', 'refused');
  if (res.status !== 200) throw new UserError('The calendar didn’t answer. The app tries again by itself.', 'offline');
  const text = res.bytes.toString('utf8');
  if (!/^\uFEFF?\s*BEGIN:VCALENDAR/i.test(text)) throw new UserError('That link opens a page, not a calendar. In Google Calendar, copy the “Secret address in iCal format”. It ends in .ics.');
  return { text, tag: res.headers.etag };
}
const span = (now = Date.now()) => ({ from: now - SPAN.before, to: now + SPAN.after });

export default {
  type: 'calendar-link', name: 'Calendar by link', category: 'online', service: 'calendar', order: 1,
  blurb: 'Google Calendar, Outlook, a school, a team or trash collection.',
  fields: [{ key: 'url', label: 'Link of the calendar', type: 'text', secret: true, required: true, placeholder: 'https://calendar.google.com/…/basic.ics', help: 'In Google Calendar it’s called “Secret address in iCal format”. The instructions show where to find it.' }],

  async setup(input, { home, owner }) {
    const url = String(input.url ?? '').trim();
    const { text } = await read(url, owner);
    return { uid: url, name: readCalendar(text, { ...span(), tz: home.tz }).name || 'Calendar', config: { url, inside: owner } };
  },

  connect(ctx) {
    let last = null; // the file, so days can pass without fetching it again
    const poll = poller(ctx, async () => {
      const got = await read(ctx.config.url, ctx.config.inside, last?.tag ? { 'If-None-Match': last.tag } : {});
      if (!got.same) last = got;
      const { name, events } = readCalendar(last.text, { ...span(), tz: ctx.home.tz });
      ctx.setService({ calendars: [{ id: 'main', name: name || 'Calendar' }], events: events.map((e) => ({ ...e, calendar: 'main' })) });
    }, { every: 15 * 60_000 });
    return { command() {}, close: poll.close };
  },
};
