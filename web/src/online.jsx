// The pages of the weather and the calendar, and Settings, Weather and calendars.
import { useEffect, useState } from 'preact/hooks';
import { CalendarDays, CalendarPlus, Check, ChevronRight, CloudSun, House, Pencil, RefreshCw, Trash2, TriangleAlert } from 'lucide-preact';
import { app, attempt, rpc, toast } from './client.js';
import { DeviceFields } from './fields.jsx';
import { NotesButton } from './notes.jsx';
import { agenda, conditionIcon, conditionName, dateName, dayName, dayOf, degrees, eventTime, ONLINE, rain, wind } from './outside.js';
import { Button, Choice, Confirm, Empty, Field, PageHead, Sheet } from './ui.jsx';
import { ago, clock } from './words.js';

const HOUR = 3_600_000;
const Settings = ({ children }) => <a class="btn btn-primary" href="#/settings/online">{children}</a>;

/** Time goes on while a page is open, so what's "now" does too. */
function useMinute() {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), 60_000); return () => clearInterval(t); }, []);
}

// ---- weather ---------------------------------------------------------------

function Now({ w, units }) {
  const I = conditionIcon(w.now);
  const [today] = w.days;
  const facts = [
    w.now.wind !== null && ['Wind', <>{wind(w.now.wind, units)}{w.now.gust > w.now.wind + 10 && <span class="if-wide">{`, gusts ${wind(w.now.gust, units)}`}</span>}</>],
    w.now.humidity !== null && ['Humidity', `${w.now.humidity}%`],
    today && (today.chance !== null || today.rain !== null) && [today.condition === 'snow' ? 'Snow today' : 'Rain today', today.rain > 0.1 ? `${rain(today.rain, units)}${today.chance === null ? '' : `, ${today.chance}%`}` : today.chance === null ? 'None' : `${today.chance}%`],
  ].filter(Boolean);
  return <section class="card weather-now" aria-label="Right now">
    <div class="weather-main"><I size={72} strokeWidth={1.1} aria-hidden="true" /><strong>{degrees(w.now.temperature, units)}</strong>
      <div><h2>{conditionName(w.now)}</h2><p class="muted">{[w.now.feels !== null && `Feels like ${degrees(w.now.feels, units)}`, today && `High ${degrees(today.high, units)}, low ${degrees(today.low, units)}`].filter(Boolean).join('. ')}</p></div></div>
    <dl>{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
  </section>;
}

function Hours({ w, home }) {
  const now = Date.now();
  const next = w.hours.filter((h, i) => (w.hours[i + 1]?.at ?? h.at + HOUR) > now && h.at < now + 26 * HOUR);
  if (!next.length) return null;
  return <section class="card weather-hours" aria-label="The next hours" tabIndex={0}><ol>{next.map((h) => { const I = conditionIcon(h); return <li key={h.at}>
    <span class="muted">{h.at <= now ? 'Now' : clock(h.at, home.home).replace(':00', '')}</span><I size={24} strokeWidth={1.5} role="img" aria-label={conditionName(h)} /><strong>{degrees(h.temperature, home.home.units)}</strong><small class={h.chance >= 30 ? 'is-wet' : 'muted'}>{h.chance === null ? '' : `${h.chance}%`}</small></li>; })}</ol></section>;
}

/** Every day has a bar from its low to its high, on one scale, so a warm day stands out. */
function Days({ w, home }) {
  const { units, tz } = home.home;
  const today = dayOf(Date.now(), tz);
  const days = w.days.filter((d) => d.day >= today && d.high !== null && d.low !== null).slice(0, 7);
  const [low, high] = [Math.min(...days.map((d) => d.low)), Math.max(...days.map((d) => d.high))];
  const at = (t) => ((t - low) / Math.max(1, high - low)) * 100;
  return <section class="card weather-days" aria-label="The next days"><ol>{days.map((d) => { const I = conditionIcon(d); return <li key={d.day}>
    <strong>{dayName(d.day, tz, true)}</strong><I size={24} strokeWidth={1.5} role="img" aria-label={conditionName(d)} /><small class={d.chance >= 30 ? 'is-wet' : 'muted'}>{d.chance === null ? '' : `${d.chance}%`}</small>
    <span class="muted" aria-label={`Low ${degrees(d.low, units)}`}>{degrees(d.low, units)}</span><i aria-hidden="true"><b style={{ left: `${at(d.low)}%`, right: `${100 - at(d.high)}%` }} /></i><span aria-label={`High ${degrees(d.high, units)}`}>{degrees(d.high, units)}</span></li>; })}</ol></section>;
}

export function WeatherPage() {
  const { home } = app;
  const [reading, setReading] = useState(null);
  useMinute();
  const { weather } = home;
  const owner = home.user.role === 'owner';
  const w = weather?.data;
  const town = home.home.city.split(',')[0];
  if (!w) return <><PageHead title="Weather" text={town} />
    {!weather ? <Empty icon={CloudSun} title="No weather yet" text={owner ? 'Choose where the weather comes from. The easiest choice needs no account.' : 'The owner of this home can switch this on in Settings.'}>{owner && <Settings>Choose a weather service</Settings>}</Empty>
      : weather.status === 'error' || weather.at ? <Empty icon={CloudSun} title="The weather isn’t known right now" text={weather.message || 'The app tries again by itself.'}>{owner && <Settings>See its settings</Settings>}</Empty> : <p class="looking" role="status"><span class="spinner" />Getting the weather…</p>}</>;
  return <div class="weather">
    <PageHead title={town ? `Weather in ${town}` : 'Weather'} />
    {w.warnings.length > 0 && <ul class="weather-warnings">{w.warnings.map((x) => <li key={x.id}><button type="button" aria-haspopup="dialog" onClick={() => setReading(x)}><TriangleAlert size={22} aria-hidden="true" /><span><strong>{x.title}</strong>{x.until && <span>{`Until ${dayOf(x.until, home.home.tz) === dayOf(Date.now(), home.home.tz) ? '' : `${dayName(dayOf(x.until, home.home.tz), home.home.tz).replace('Tomorrow', 'tomorrow')}, `}${clock(x.until, home.home)}`}</span>}</span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul>}
    <div class="weather-parts"><Now w={w} units={home.home.units} /><Hours w={w} home={home} /><Days w={w} home={home} /></div>
    <p class="fine">{weather.source && <a href={weather.source.url} target="_blank" rel="noreferrer">{weather.source.text}</a>}{weather.status === 'error' && `, last heard ${ago(weather.at, home.home)}`}</p>
    {reading && <Sheet title={reading.title} onClose={() => setReading(null)}><p class="weather-warning">{reading.text || 'The service gave no details.'}</p></Sheet>}
  </div>;
}

// ---- calendar --------------------------------------------------------------

export function CalendarPage() {
  const { home } = app;
  useMinute();
  const { calendar, home: h } = home;
  if (!calendar.any) return <><PageHead title="Calendar" /><Empty icon={CalendarDays} title="No calendar yet" text="Connect your own calendar, such as Google, iCloud or Outlook. Only you see it, unless you share it with everyone at home."><Settings>Connect a calendar</Settings></Empty></>;
  const today = dayOf(Date.now(), h.tz);
  const days = agenda(calendar.events, h.tz);
  if (days[0]?.day !== today) days.unshift({ day: today, events: [] });
  const broken = calendar.mine.filter((c) => c.status === 'error');
  // Whose it is only matters once some of it is for everyone.
  const mixed = calendar.events.some((e) => e.everyone) && calendar.events.some((e) => !e.everyone);
  const many = new Set(calendar.events.map((e) => e.from)).size > 1;
  return <>
    <PageHead title="Calendar" text="The next two weeks" />
    {broken.map((c) => <p key={c.id} class="notice calendar-broken">{c.message} <a href="#/settings/online">Settings</a></p>)}
    <ol class="agenda">{days.map(({ day, events }) => <li key={day}><header><h2>{dayName(day, h.tz)}</h2>{!/\d/.test(dayName(day, h.tz)) && <span class="muted">{dateName(day)}</span>}</header>
      {events.length ? <ul class="card">{events.map((e) => <li key={e.id} class={!e.allDay && e.start <= Date.now() ? 'is-now' : ''}><span class="agenda-time">{eventTime(e, h, day)}</span><div><strong>{e.title}</strong>
        <span class="muted">{[e.place, many && e.from, mixed && !e.everyone && 'only you see this'].filter(Boolean).join(', ')}</span></div></li>)}</ul> : <p class="muted">Nothing planned.</p>}</li>)}</ol>
  </>;
}

// ---- settings --------------------------------------------------------------

/** What a service asks for, when it's added or changed. */
function ServiceSheet({ type, conn, onClose, onDone }) {
  const [about, setAbout] = useState(conn ? null : { name: '', fields: type.fields });
  const [values, setValues] = useState({});
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { if (conn) rpc('service.config', { id: conn.id }).then((a) => { setAbout(a); setName(a.name); setValues(Object.fromEntries(a.fields.filter((f) => !f.saved).map((f) => [f.key, f.value]))); }, (e) => { toast(e.message, 'bad'); onClose(); }); }, []);
  if (!about) return null;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await rpc(conn ? 'service.configure' : 'service.add', conn ? { id: conn.id, name, values } : { type: type.type, config: values });
      onDone?.();
      toast(conn ? 'Saved' : `${type.name} is connected`);
      onClose();
    } catch (x) { setError(x.message); }
    setBusy(false);
  };
  return <Sheet title={conn ? `Change ${conn.name}` : type.name} sub={conn ? undefined : type.blurb} onClose={onClose}><form class="stack" onSubmit={save}>
    <div><NotesButton type={conn?.type ?? type.type}>Step-by-step instructions</NotesButton></div>
    {conn && <Field label="Name" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} required />}
    <DeviceFields fields={about.fields} values={values} onChange={setValues} />
    {error && <p class="notice" role="alert">{error}</p>}
    <div class="form-end"><Button onClick={onClose} disabled={busy}>Cancel</Button><Button type="submit" tone="primary" busy={busy}>{busy ? 'Connecting…' : conn ? 'Save' : 'Connect'}</Button></div>
  </form></Sheet>;
}

const Row = ({ icon: I, name, text, busy, onClick }) => <li><button type="button" disabled={busy} onClick={onClick}><span class="disc">{busy ? <span class="spinner" aria-hidden="true" /> : <I size={22} aria-hidden="true" />}</span><span><strong>{name}</strong><span class="muted">{text}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>;

/** Puts the tile on someone's own home page, for as long as it isn't there. */
function OnHomePage({ home, of }) {
  const mine = home.pages.home ?? [];
  if ([...mine, ...home.favorites].some((i) => i.type === 'summary' && i.of === of)) return <p class="help"><Check size={17} aria-hidden="true" /> It’s on your home page.</p>;
  return <Button icon={House} onClick={() => attempt('page.save', { page: 'home', items: [...mine, { id: `${of}-tile`, type: 'summary', of, wide: false }] }, 'It’s on your home page')}>Put it on my home page</Button>;
}

function Connected({ c, title, text, children }) {
  const [changing, setChanging] = useState(false);
  const [removing, setRemoving] = useState(false);
  return <div class="card service">
    <div class="row-line"><div><h3>{title}</h3><p class={`state state-${c.status}`}>{c.status === 'ok' ? 'Working' : c.status === 'connecting' ? 'Connecting…' : 'Not working'}</p></div>
      <div class="card-actions">{c.status === 'error' && <button type="button" class="round" aria-label={`Try ${c.name} again`} onClick={() => attempt('service.retry', { id: c.id }, 'Trying again')}><RefreshCw size={18} aria-hidden="true" /></button>}
        {(c.type !== 'open-meteo' && c.type !== 'nws') && <button type="button" class="round" aria-label={`Change ${c.name}`} onClick={() => setChanging(true)}><Pencil size={18} aria-hidden="true" /></button>}
        <button type="button" class="round" aria-label={`Remove ${c.name}`} onClick={() => setRemoving(true)}><Trash2 size={18} aria-hidden="true" /></button></div></div>
    {c.message && <p class="notice">{c.message}</p>}
    {children}
    {changing && <ServiceSheet conn={c} onClose={() => setChanging(false)} />}
    {removing && <Confirm title={`Remove ${c.name}?`} text={text} yes="Remove" onYes={() => attempt('service.remove', { id: c.id }, `${c.name} removed`)} onClose={() => setRemoving(false)} />}
  </div>;
}

export function OnlineSection({ home }) {
  const [types, setTypes] = useState([]);
  const [adding, setAdding] = useState(null);
  const [busy, setBusy] = useState('');
  const [more, setMore] = useState(''); // whose list of choices is open: weather or calendar
  useEffect(() => { rpc('service.types').then(setTypes, (e) => toast(e.message, 'bad')); }, []);
  const owner = home.user.role === 'owner';
  const { weather, calendar } = home;
  const add = async (t) => {
    if (t.fields.length) { setAdding(t); return; }
    setBusy(t.type);
    if (await attempt('service.add', { type: t.type }, `${t.name} is connected`)) setMore('');
    setBusy('');
  };
  const choices = (kind) => <div class="brands"><ul>{types.filter((t) => t.service === kind && t.type !== weather?.type).map((t) => <Row key={t.type} icon={ONLINE[kind].icon} name={t.name} text={t.blurb} busy={busy === t.type} onClick={() => add(t)} />)}</ul></div>;
  return <>
    {owner && <>
      <h2>Weather</h2>
      {home.home.lat === null ? <p>To get the weather, first set your town in <a href="#/settings/home">Settings, Home</a>.</p>
        : weather ? <Connected c={weather} title={weather.name} text="The weather disappears from everyone’s pages, and automations stop going by it.">
          <p class="help">{weather.data ? `${degrees(weather.data.now.temperature, home.home.units)} and ${conditionName(weather.data.now).toLowerCase()} in ${home.home.city.split(',')[0]}. ` : ''}Only the place of your town is sent, rounded to about a kilometer.</p>
          <div class="button-row"><OnHomePage home={home} of="weather" /><Button tone="quiet" onClick={() => setMore(more === 'weather' ? '' : 'weather')}>Use another service</Button></div></Connected>
          : <p>Where should it come from? Only the place of your town is sent there, rounded to about a kilometer.</p>}
      {home.home.lat !== null && (!weather || more === 'weather') && choices('weather')}
      <h2>Your calendars</h2></>}
    {calendar.mine.length === 0 && <p>Only you see your calendar, until you show it to everyone at home. Porchlight reads it and never changes it.</p>}
    {calendar.mine.map((c) => <Connected key={c.id} c={c} title={c.name} text="Its events disappear from Porchlight. The calendar itself stays as it is.">
      {c.calendars.length > 0 && <ul class="who-sees">{c.calendars.map((x) => <li key={x.id}><span>{c.calendars.length > 1 ? x.name : 'Who sees it?'}</span>
        <Choice small label={`Who sees ${x.name}`} value={x.shows} options={[{ value: 'me', name: 'Only me' }, { value: 'everyone', name: 'Everyone' }, ...(c.calendars.length > 1 ? [{ value: 'off', name: 'Nobody' }] : [])]} onChange={(who) => attempt('service.show', { id: c.id, calendar: x.id, who })} /></li>)}</ul>}
    </Connected>)}
    {calendar.mine.length > 0 && <><p class="help">Automations can only go by a calendar that everyone sees.</p><div class="button-row"><OnHomePage home={home} of="calendar" /><Button icon={CalendarPlus} onClick={() => setMore(more === 'calendar' ? '' : 'calendar')}>Connect another</Button></div></>}
    {(calendar.mine.length === 0 || more === 'calendar') && choices('calendar')}
    {adding && <ServiceSheet type={adding} onDone={() => setMore('')} onClose={() => setAdding(null)} />}
  </>;
}
