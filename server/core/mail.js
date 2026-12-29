// Emails that automations and reminders send: the mail server they go through, what they say, and trying again when one doesn't get out.
// Whoever runs the hub supplies `deliver`, which talks to the mail server, and `picture`, which takes one from a camera.
import { UserError } from './errors.js';
import { localTime } from './time.js';
import { weatherWords } from './weather.js';

const WAITS = [1, 2, 5, 10, 15, 15, 12].map((m) => m * 60_000); // an hour in total
const MOST_WAITING = 50;
const MOST_RECIPIENTS = 20;
export const SECURITY = [{ value: 'tls', name: 'SSL/TLS (usually port 465)' }, { value: 'starttls', name: 'STARTTLS (usually port 587)' }, { value: 'none', name: 'None (only inside your home)' }];

/**
 * What someone can choose from. `steps` are shown on the screen, each with a link if there's a page to open.
 * None of these accept the password people normally sign in with.
 */
export const PROVIDERS = [
  {
    id: 'google', name: 'Google (Gmail)', host: 'smtp.gmail.com', port: 465, security: 'tls', address: 'you@gmail.com', password: 'App password from Google',
    intro: 'Google doesn’t accept your normal password here. Create an app password, which only Porchlight uses:',
    steps: [
      { text: 'Turn on 2-Step Verification for your Google account, if it isn’t on yet.', link: 'https://support.google.com/accounts/answer/185839', label: 'How to turn it on' },
      { text: 'Open the app passwords page and sign in.', link: 'https://myaccount.google.com/apppasswords', label: 'Open app passwords' },
      { text: 'Type “Porchlight” as the name and choose Create.' },
      { text: 'Copy the 16 letters Google shows and paste them below. Google shows them only once.' },
    ],
    notes: ['If Google says app passwords aren’t available, you’re probably using a work or school account, Advanced Protection, or only security keys. Use another email account to send from.', 'When you change your Google password, Google cancels the app password. Create a new one and type it here.'],
    refused: 'Google refused the sign-in. Check your address, and use the 16-letter app password instead of your normal Google password.',
  },
  {
    id: 'icloud', name: 'Apple (iCloud Mail)', host: 'smtp.mail.me.com', port: 587, security: 'starttls', address: 'you@icloud.com', password: 'App-specific password from Apple',
    intro: 'Apple doesn’t accept your normal password here. Create an app-specific password, which only Porchlight uses:',
    steps: [
      { text: 'Check that two-factor authentication is on for your Apple Account.', link: 'https://support.apple.com/en-us/102660', label: 'How to turn it on' },
      { text: 'Sign in to your Apple Account.', link: 'https://account.apple.com', label: 'Open Apple Account' },
      { text: 'Under Sign-In and Security, choose App-Specific Passwords, then generate one with the name “Porchlight”.' },
      { text: 'Copy the password Apple shows and paste it below.' },
    ],
    notes: ['Use your iCloud Mail address, which ends in icloud.com, me.com or mac.com.', 'When you change your Apple Account password, Apple cancels the app-specific one. Create a new one and type it here.'],
    refused: 'Apple refused the sign-in. Check your iCloud Mail address, and use an app-specific password instead of your normal one.',
  },
  {
    id: 'yahoo', name: 'Yahoo Mail', host: 'smtp.mail.yahoo.com', port: 465, security: 'tls', address: 'you@yahoo.com', password: 'App password from Yahoo',
    intro: 'Yahoo doesn’t accept your normal password here. Create an app password, which only Porchlight uses:',
    steps: [
      { text: 'Open your Yahoo Account Security page and sign in.', link: 'https://login.yahoo.com/account/security', label: 'Open Account Security' },
      { text: 'Under External connections, choose Create app password.' },
      { text: 'Type “Porchlight” as the name and choose Generate password.' },
      { text: 'Copy the password Yahoo shows and paste it below.' },
    ],
    notes: ['Not every Yahoo account has this option. If you don’t see it, use another email account to send from.'],
    refused: 'Yahoo refused the sign-in. Check your address, and use an app password instead of your normal Yahoo password.',
  },
  {
    id: 'microsoft', name: 'Microsoft (Outlook, Hotmail)', unavailable: true,
    intro: 'Microsoft no longer lets apps like Porchlight send with a password, not even an app password. Choose another provider to send from. A free Gmail account works well.',
    steps: [], notes: ['Outlook and Hotmail addresses can still receive the emails.'],
  },
  {
    id: 'other', name: 'Another mail server', port: 587, security: 'starttls', address: 'you@example.com', password: 'Password',
    intro: 'Use this for any other provider, or a mail server of your own:',
    steps: [
      { text: 'Look for “SMTP” or “outgoing mail” in your provider’s help pages. You need the server’s name, its port and the kind of security.' },
      { text: 'Check if your provider wants an app password. Many do when you sign in with a code as well.' },
      { text: 'Fill in what you found below. Leave the user name and password empty if the server doesn’t ask for them.' },
    ],
    notes: [], refused: 'The mail server refused the sign-in. Check the user name and password. Some providers want an app password here.',
  },
];
const providerOf = (id) => PROVIDERS.find((p) => p.id === id);
const line = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

export function cleanAddress(value) {
  const address = String(value ?? '').trim();
  if (address.length > 200 || !/^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+$/.test(address)) throw new UserError(address ? `“${address.slice(0, 60)}” isn’t a complete email address. It should look like name@example.com.` : 'Please type an email address, such as name@example.com.');
  return address;
}

/** Turns what was typed into settings. An empty password keeps the saved one, but only for the same account on the same server. */
export function cleanMail(input = {}, saved = null) {
  const provider = providerOf(input.provider);
  if (!provider) throw new UserError('Please choose who your email is with.');
  if (provider.unavailable) throw new UserError(provider.intro);
  const from = cleanAddress(input.from);
  const own = provider.id === 'other';
  const host = own ? line(input.host, 200).replace(/^[a-z]+:\/\//i, '').replace(/\/.*$/, '') : provider.host;
  if (!/^[\w.-]+$/.test(host)) throw new UserError('Please type the name of the mail server, such as smtp.example.com.');
  const port = own ? Number(input.port) : provider.port;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new UserError('Please type the port of the mail server. It’s usually 587 or 465.');
  const security = own ? input.security : provider.security;
  if (!SECURITY.some((s) => s.value === security)) throw new UserError('Please choose the kind of security.');
  const user = own ? line(input.user, 200) : from;
  let password = String(input.password ?? '').slice(0, 500);
  if (!own) password = password.replace(/\s/g, ''); // shown in groups of four, but the spaces aren't part of it
  if (!password && user && saved?.password) {
    if (saved.host !== host || saved.user !== user || saved.port !== port || saved.security !== security) throw new UserError('Please type the password again, because the account or server changed.');
    password = saved.password;
  }
  if (user && !password) throw new UserError(own ? 'Please type the password, or leave the user name empty too.' : `Please type the ${provider.password.replace(/^A/, 'a')}.`);
  if (!user && password) throw new UserError('Please type the user name that goes with the password.');
  return { provider: provider.id, host, port, security, user, password, from };
}

/** For the settings screen. The password never leaves the server. */
export const publicMail = (mail) => mail && { provider: mail.provider, host: mail.host, port: mail.port, security: mail.security, user: mail.user, from: mail.from, problem: mail.problem ?? '' };

/** The part of an automation that sends an email. */
export function cleanEmailStep(data, a) {
  if (!data.mail) throw new UserError('Set up a mail server first, in Settings, Email.');
  const people = [...new Set(Array.isArray(a.people) ? a.people : [])].map((id) => data.users.find((u) => u.id === id)).filter(Boolean);
  const without = people.find((u) => !u.email);
  if (without) throw new UserError(`${without.name} has no email address yet. Add it in Settings, People.`);
  const others = [...new Set((Array.isArray(a.others) ? a.others : []).filter((x) => String(x).trim()).map(cleanAddress))];
  if (!people.length && !others.length) throw new UserError('Choose who gets the email.');
  if (people.length + others.length > MOST_RECIPIENTS) throw new UserError(`An email can go to ${MOST_RECIPIENTS} people at most.`);
  const camera = a.cameraId ? data.devices[a.cameraId] : null;
  if (a.cameraId && camera?.kind !== 'camera') throw new UserError('That camera isn’t here any more. Choose another one, or no picture.');
  return { type: 'email', people: people.map((u) => u.id), others, subject: line(a.subject, 150), message: String(a.message ?? '').trim().slice(0, 4000), cameraId: camera?.id ?? null };
}

// ---- what it says ---------------------------------------------------------

const PAST = {
  on: ['turned on', 'turned off'], motion: ['saw movement', 'stopped seeing movement'], person: ['saw a person', 'stopped seeing a person'], vehicle: ['saw a vehicle', 'stopped seeing a vehicle'],
  animal: ['saw an animal', 'stopped seeing an animal'], line: ['saw something cross the line'], area: ['saw something in the area'], visitor: ['rang: someone is at the door'], tamper: ['was covered or moved'],
  contact: ['closed', 'opened'], locked: ['was locked', 'was unlocked'], leak: ['found water'], smoke: ['found smoke'], outage: ['saw the power go out', 'saw the power come back'],
};
/** A moment on the clock, such as 6:42 PM. */
export const clockWords = (at, home) => {
  const { minutes } = localTime(at, home.tz);
  const [h, m] = [Math.floor(minutes / 60), String(minutes % 60).padStart(2, '0')];
  return home.clock === '24' ? `${String(h).padStart(2, '0')}:${m}` : `${h % 12 || 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
};
const dayWords = (at, home) => new Intl.DateTimeFormat('en-US', { timeZone: home.tz || 'UTC', weekday: 'long', month: 'long', day: 'numeric' }).format(at);

/** What set off an automation: "Front door opened at 6:42 PM" */
export function happened(data, automation, at, { tried = false, about = null } = {}) {
  const { home } = data;
  const t = automation.trigger;
  const time = clockWords(at, home);
  if (tried) return `You tried this automation at ${time}`;
  if (t.type === 'sunrise' || t.type === 'sunset') return `It’s ${time}, ${t.offset ? `${Math.abs(t.offset)} minutes ${t.offset < 0 ? 'before' : 'after'} ${t.type}` : t.type}`;
  if (t.type === 'weather') { const said = weatherWords(t, home.units); return t.event === 'warning' && about ? `There’s a weather warning: ${about.title}` : said.replace(/^./, (c) => c.toUpperCase()); }
  if (t.type === 'event') return `“${about?.title ?? 'An event'}” ${about?.allDay ? `is on ${dayWords(about.start, home)}` : `${t.edge === 'start' ? 'starts' : 'ends'} at ${clockWords(about?.[t.edge] ?? at, home)}`}`;
  if (t.type !== 'device') return `It’s ${time}`;
  const name = data.devices[t.deviceId]?.name ?? 'A device';
  let did = PAST[t.prop]?.[t.value ? 0 : 1] ?? 'changed';
  if (t.prop === 'playback') did = t.value === 'playing' ? 'started playing' : t.value === 'paused' ? 'was paused' : 'changed';
  if (t.op !== 'is') {
    const value = t.prop === 'temperature' ? `${Math.round(home.units === 'F' ? t.value * 9 / 5 + 32 : t.value)}°${home.units}` : `${t.value}${t.prop === 'value' ? ` ${data.devices[t.deviceId]?.meta?.unit ?? ''}`.trimEnd() : t.prop === 'power' ? ' W' : '%'}`;
    did = `went ${t.op} ${value}`;
  }
  return `${name} ${did}${t.minutes ? ` and stayed that way for ${t.minutes} ${t.minutes === 1 ? 'minute' : 'minutes'},` : ''} at ${time}`;
}

const html = (s) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]).replace(/\n/g, '<br>');

/** The email itself, for one or more people. `picture` is a JPEG, or null when there should have been one. */
export function compose(data, step, event, { picture, late = false } = {}) {
  const facts = `${event.what}, ${dayWords(event.at, data.home)}.`;
  const small = [step.message && facts, step.cameraId && !picture && 'The camera didn’t give a picture.', late && 'This email is late, because it couldn’t be sent right away.', event.from ?? `Sent by the automation “${event.name}” at ${data.home.name}.`].filter(Boolean);
  const main = step.message || facts;
  return {
    subject: step.subject || event.what,
    text: [main, small.join('\n')].join('\n\n'),
    html: `<div style="font:16px/1.5 sans-serif"><p>${html(main)}</p>${picture ? '<p><img src="cid:picture" alt="Picture from the camera" style="max-width:100%;border-radius:8px"></p>' : ''}<p style="color:#666;font-size:14px">${small.map(html).join('<br>')}</p></div>`,
    picture: picture ?? null,
  };
}

/** An email with one button. `inside` when its address only works in that home. */
function linkMail({ home, subject, what, button, link, inside, after }) {
  const small = [inside && `Open the link on a phone or computer that’s on the Wi-Fi of ${home}. It doesn’t work anywhere else.`, after].filter(Boolean);
  return {
    subject,
    text: [what, `${button}: ${link}`, small.join('\n')].join('\n\n'),
    html: `<div style="font:16px/1.5 sans-serif"><p>${html(what)}</p><p><a href="${html(link)}" style="display:inline-block;padding:12px 24px;border-radius:24px;background:#855312;color:#fff;text-decoration:none">${html(button)}</a></p><p style="color:#666;font-size:14px">${small.map(html).join('<br>')}<br><br>If the button doesn’t work, copy this address into your browser:<br>${html(link)}</p></div>`,
    picture: null,
  };
}

/** Someone is asked to join a home. */
export const inviteMail = ({ home, by, link, inside }) => linkMail({
  home, link, inside, subject: `${by} invited you to ${home}`, button: 'Make my account',
  what: `${by} invited you to ${home}. Make your own account to control the home from your phone or computer.`,
  after: 'The link works once, for 7 days. If you didn’t expect this email, you can ignore it.',
});
/** Someone forgot their password. */
export const resetMail = ({ home, name, link, inside }) => linkMail({
  home, link, inside, subject: `Choose a new password for ${home}`, button: 'Choose a new password',
  what: `Hi ${name}, someone asked for a new password for your account at ${home}.`,
  after: 'The link works once, for an hour. If it wasn’t you, you can ignore this email. Your password stays the same.',
});

// ---- sending --------------------------------------------------------------

/**
 * @param options.deliver sends one message to one address with the given settings. Its errors have `reason`: "sign-in" and
 * "address" (no use trying again), or anything else for trouble that may pass.
 * @param options.picture resolves to a JPEG from a camera.
 */
export class Mailer {
  constructor(hub, { deliver, picture = async () => null, waits = WAITS }) {
    this.hub = hub;
    this.deliver = deliver;
    this.picture = picture;
    this.waits = waits;
    this.waiting = new Set(); // emails that aren't out yet
  }

  /** The words for a failure, which say what to do next. */
  explain(e, mail) {
    if (e instanceof UserError) return e.message;
    if (e.reason === 'sign-in') return providerOf(mail.provider)?.refused ?? 'The mail server refused the sign-in.';
    if (e.reason === 'address') return 'The mail server refused an address. Check that it’s spelled right.';
    if (e.reason === 'refused') return `The mail server refused the email${e.said ? ` and said: ${line(e.said, 200)}` : '. Check the address you send from.'}`;
    if (e.reason === 'name') return `Couldn’t find ${mail.host}. Check ${mail.provider === 'other' ? 'the name of the mail server and ' : ''}your internet connection.`;
    if (e.reason === 'security') return `Couldn’t make a safe connection to ${mail.host}. ${mail.provider === 'other' ? 'Check the port and the kind of security.' : 'Try again in a few minutes.'}`;
    return `${mail.host} didn’t answer. Check ${mail.provider === 'other' ? 'the port, the security and ' : ''}your internet connection.`;
  }

  setProblem(text) {
    const { mail } = this.hub.data;
    if (!mail || (mail.problem ?? '') === text) return;
    if (text) mail.problem = text; else delete mail.problem;
    this.hub.changed();
  }

  /** Sends one right away and says what's wrong if that doesn't work. */
  async sendNow(mail, to, message) {
    try {
      await this.deliver({ ...mail, name: this.hub.data.home.name }, to, message);
    } catch (e) {
      this.hub.log('email failed:', e.message);
      throw new UserError(this.explain(e, mail));
    }
  }

  test(mail, to) {
    const { home } = this.hub.data;
    return this.sendNow(mail, to, { subject: 'Porchlight can send you email', text: `This is a test from ${home.name}. Your automations can now send emails.`, html: `<p>This is a test from ${html(home.name)}. Your automations can now send emails.</p>`, picture: null });
  }

  /** Sends the email of an automation, or of reminders.js, without holding up anything else. @param event `from` says who sends it, when it isn't an automation. */
  async send(step, event) {
    const { data } = this.hub;
    const fail = (why) => this.hub.note(`"${event.name}" couldn’t send its email. ${why}`, { icon: 'alert' });
    if (!data.mail) return fail('Set up a mail server in Settings, Email.');
    const to = new Map([...step.people.map((id) => data.users.find((u) => u.id === id)).filter((u) => u?.email).map((u) => [u.email, u.name]), ...step.others.map((a) => [a, a])]);
    if (!to.size) return fail('Nobody it goes to has an email address. Add an address in Settings, People.');
    if (this.waiting.size >= MOST_WAITING) return fail('Too many emails are waiting already.');
    const job = { step, event, to, sent: [], refused: [], began: Date.now(), tries: 0 };
    this.waiting.add(job);
    // Taken now, because a picture from an hour later wouldn't show what happened.
    if (step.cameraId) job.picture = await this.picture(step.cameraId).catch((e) => { this.hub.log('no picture for an email:', e.message); return null; });
    if (this.waiting.has(job)) await this.attempt(job);
    return undefined;
  }

  async attempt(job) {
    const { data } = this.hub;
    const { mail } = data;
    let trouble = null;
    if (!mail) trouble = { final: true, text: 'Set up a mail server in Settings, Email.' };
    const message = compose(data, job.step, job.event, { picture: job.picture, late: job.tries > 0 });
    for (const [address, name] of trouble ? [] : [...job.to]) {
      try {
        await this.deliver({ ...mail, name: data.home.name }, address, message);
        job.to.delete(address);
        job.sent.push(name);
      } catch (e) {
        this.hub.log('email failed:', e.message);
        if (e.reason === 'address') { job.to.delete(address); job.refused.push(name); continue; }
        trouble = { final: ['sign-in', 'refused'].includes(e.reason), text: this.explain(e, mail) };
        break; // the others would run into the same thing
      }
      if (!this.waiting.has(job)) return;
    }
    if (!this.waiting.has(job)) return; // stopped in the meantime
    if (data.mail === mail) this.setProblem(trouble?.text ?? '');
    if (trouble && !trouble.final && job.tries < this.waits.length) {
      job.timer = setTimeout(() => this.attempt(job), this.waits[job.tries]);
      job.timer.unref?.();
      job.tries += 1;
      return;
    }
    this.waiting.delete(job);
    const { name } = job.event;
    if (job.sent.length) this.hub.note(`"${name}" emailed ${job.sent.join(', ')}`, { icon: 'mail' });
    if (job.refused.length) this.hub.note(`"${name}" couldn’t email ${job.refused.join(', ')}. Check that the address is spelled right.`, { icon: 'alert' });
    if (trouble) this.hub.note(`"${name}" couldn’t email ${[...job.to.values()].join(', ')}. ${trouble.text}`, { icon: 'alert' });
  }

  stop() {
    for (const job of this.waiting) clearTimeout(job.timer);
    this.waiting.clear();
  }
}
