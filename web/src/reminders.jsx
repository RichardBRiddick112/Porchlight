// What people should know about: alerts on every page, what there is to do on the home page, and the owner's settings.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AlarmSmoke, BatteryCharging, BatteryLow, Bell, Check, ChevronRight, CircleAlert, Droplet, Droplets, Leaf, Mail, Plus, Settings, WashingMachine, Wind, Wrench } from 'lucide-preact';
import { after, canTell, UNITS } from '../../server/core/reminders.js';
import { attempt, toast } from './client.js';
import { PeopleTicks } from './email.jsx';
import { Button, Confirm, Empty, Field, KindIcon, Sheet } from './ui.jsx';
import { count, placeName } from './words.js';

const ICONS = { bell: Bell, air: Wind, water: Droplet, smoke: AlarmSmoke, battery: BatteryLow, tools: Wrench, washer: WashingMachine, leaf: Leaf };
const IDEAS = [
  ['Replace the air filter', 'air', 3, 'months', 'The size is printed on the frame, such as 20 × 25 × 1'], ['Test the smoke detectors', 'smoke', 1, 'months', 'Hold the test button until it beeps'], ['Replace the smoke detector batteries', 'battery', 1, 'years', 'The kind of battery, such as 9V'],
  ['Replace the water filter', 'water', 6, 'months', 'The model of the filter'], ['Service the heating and cooling', 'tools', 1, 'years', 'Who to call'], ['Clean the dryer vent', 'washer', 1, 'years', ''], ['Clean the gutters', 'leaf', 6, 'months', ''],
];
/** What sensors can say, for the settings. */
const WATCH = {
  leak: ['Water', Droplets, 'Every open screen shows it as soon as one of these finds water.', 'water sensor'],
  smoke: ['Smoke', AlarmSmoke, 'Every open screen shows it as soon as one of these detects smoke. Porchlight only passes it on, so it never takes the place of a smoke detector you can hear.', 'smoke detector that connects to Porchlight'],
  outage: ['Power outage', BatteryCharging, 'Every open screen shows it when one of these runs on its battery.', 'backup battery that connects to Porchlight'],
  battery: ['Low batteries', BatteryLow, 'The home page shows it when 15% or less is left, until the new battery is in.', 'device that says how full its battery is'],
};

/** "March 29", with the year when that could be mistaken for another one. */
const dayWords = (day, today) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', ...(Math.abs(new Date(day) - new Date(today)) > 300 * 86_400_000 && { year: 'numeric' }) }).format(new Date(`${day}T00:00:00Z`));
const often = ({ n, unit }) => (n === 1 ? `Every ${unit.slice(0, -1)}` : `Every ${n} ${unit}`);

// ---- what everyone sees ------------------------------------------------------

/** At the top of every page but the home page, which has its own place for them. A new one also pops up over whatever is open. */
export function Alerts({ home, front }) {
  const { alerts } = home.reminders;
  const known = useRef(new Set(alerts.map((a) => a.key))); // opening another page isn't news
  useEffect(() => {
    if (!front) for (const a of alerts) if (!known.current.has(a.key)) toast(a.title, 'bad');
    known.current = new Set(alerts.map((a) => a.key));
  }, [alerts.map((a) => a.key).join()]);
  return front ? null : alerts.map((a) => <p key={a.key} class="banner" role="alert"><CircleAlert size={18} aria-hidden="true" /><span>{a.title}<span class="banner-more">{a.text}</span></span></p>);
}

/** On the home page, only while there's something to do. */
export function DueButton({ home }) {
  const { due } = home.reminders;
  const [open, setOpen] = useState(false);
  if (!due.length && !open) return null;
  return <>{due.length > 0 && <button type="button" class="front-due" aria-haspopup="dialog" onClick={() => setOpen(true)}><Bell size={20} aria-hidden="true" /><span>{due.length === 1 ? due[0].title : `${due.length} reminders`}</span><ChevronRight size={20} aria-hidden="true" /></button>}
    {open && <DueSheet home={home} onClose={() => setOpen(false)} />}</>;
}

/** Marks something as done and says when it's back. */
async function finish(r, home) {
  const saved = await attempt('reminder.done', { id: r.id });
  if (saved) toast(`Done. The next time is ${dayWords(saved.due, home.reminders.today)}.`);
}

function DueSheet({ home, onClose }) {
  const { due } = home.reminders;
  return <Sheet title="Reminders" onClose={onClose}>
    {due.length ? <ul class="due">{due.map((r) => { const I = ICONS[r.icon] ?? Bell; return <li key={r.key}>
      <span class="disc"><I size={22} aria-hidden="true" /></span><div><strong>{r.title}</strong><p class="muted">{r.text}</p>{r.note && <p>{r.note}</p>}{!r.id && <p class="help">This goes away by itself once the new battery is in.</p>}</div>
      <div class="button-row">{r.id && <Button tone="primary" icon={Check} aria-label={`Done: ${r.title}`} onClick={() => finish(r, home)}>Done</Button>}<Button aria-label={`Remind me of this in a week: ${r.title}`} onClick={() => attempt('reminder.later', { key: r.key }, 'You’ll see it again in a week')}>In a week</Button></div></li>; })}</ul>
      : <Empty icon={Check} title="All done" text="There’s nothing left to do right now." />}
    {home.user.role === 'owner' && <a class="btn btn-quiet due-all" href="#/settings/reminders"><Settings size={20} aria-hidden="true" />All reminders</a>}
  </Sheet>;
}

// ---- the owner's settings ----------------------------------------------------

export function RemindersSection({ home }) {
  const { list, today, people, skip, alerts, due } = home.reminders;
  const [editing, setEditing] = useState(null);
  const [watching, setWatching] = useState('');
  const [mailing, setMailing] = useState(false);
  const names = people.map((id) => home.people.find((p) => p.id === id)?.name).filter(Boolean);
  const line = (r) => { const late = r.due <= today; return late ? due.find((d) => d.id === r.id)?.text ?? 'Put off for a week' : `${often(r.every)}, next on ${dayWords(r.due, today)}`; };
  const watchLine = (what) => {
    const able = home.devices.filter((d) => !d.hidden && canTell(d, what));
    const on = able.filter((d) => !skip.includes(`${what}:${d.id}`));
    if (!able.length) return 'No sensors yet';
    if (!on.length) return 'Off';
    const now = alerts.filter((a) => a.what === what).length + (what === 'battery' ? due.filter((r) => r.key.startsWith('battery:')).length : 0);
    const silent = on.filter((d) => !d.online).length;
    return now ? `${now === 1 ? '1 needs' : `${now} need`} attention` : silent ? `${silent} not responding` : on.length === 1 ? on[0].name : count(on.length, what === 'battery' ? 'device' : 'sensor');
  };
  return <div class="reminders">
    <section class="reminders-part"><h2>To do in your home</h2>
      {list.length ? <ul class="list">{list.map((r) => { const I = ICONS[r.icon] ?? Bell; const late = r.due <= today; return <li key={r.id} class={late ? 'is-due' : ''}>
        <button type="button" class="list-main" onClick={() => setEditing(r)}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{r.name}</strong><span class="muted">{line(r)}</span></span>{!late && <ChevronRight size={20} aria-hidden="true" />}</button>
        {late && <Button icon={Check} aria-label={`Done: ${r.name}`} onClick={() => finish(r, home)}>Done</Button>}</li>; })}</ul>
        : <p class="muted">Such as replacing the air filter or testing the smoke detectors. On the day, everyone sees it on the home page.</p>}
      <Button tone="primary" icon={Plus} onClick={() => setEditing({})}>Add a reminder</Button></section>
    <div><section class="reminders-part"><h2>Alerts from your sensors</h2>
      <ul class="list watch-list">{Object.entries(WATCH).map(([what, [name, I]]) => <li key={what}><button type="button" class="list-main" onClick={() => setWatching(what)}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{name}</strong><span class="muted">{watchLine(what)}</span></span></button></li>)}</ul></section>
    <section class="reminders-part"><h2>Also by email</h2>
      <ul class="list"><li><button type="button" class="list-main" onClick={() => setMailing(true)}><span class="disc"><Mail size={22} aria-hidden="true" /></span><span><strong>{names.length ? new Intl.ListFormat('en').format(names) : 'Nobody yet'}</strong><span class="muted">{names.length && !home.mail ? 'Email isn’t set up any more' : 'For when Porchlight isn’t open on their phone'}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li></ul></section></div>
    {editing && <ReminderSheet r={editing} home={home} onClose={() => setEditing(null)} />}
    {watching && <WatchSheet what={watching} home={home} onClose={() => setWatching('')} />}
    {mailing && <MailSheet home={home} onClose={() => setMailing(false)} />}
  </div>;
}

function ReminderSheet({ r, home, onClose }) {
  const { today, list } = home.reminders;
  const [v, setV] = useState({ name: r.name ?? '', icon: r.icon ?? 'bell', note: r.note ?? '', n: String(r.every?.n ?? 3), unit: r.every?.unit ?? 'months', due: r.due ?? '' });
  const [example, setExample] = useState('');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const patch = (p) => setV((old) => ({ ...old, ...p }));
  const every = { n: Number(v.n), unit: v.unit };
  const good = Number.isInteger(every.n) && every.n >= 1 && every.n <= UNITS[v.unit];
  const next = v.due || (good ? after(today, every) : '');
  const ideas = IDEAS.filter(([name]) => !list.some((x) => x.name === name));
  const pick = ([name, icon, n, unit, hint]) => { patch({ name, icon, n: String(n), unit }); setExample(hint); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('reminder.save', { id: r.id, name: v.name, icon: v.icon, note: v.note, every, due: v.due }, 'Reminder saved');
    setBusy(false);
    if (ok) onClose();
  };
  return <Sheet title={r.id ? r.name : 'New reminder'} sub={r.done ? `Last done on ${dayWords(new Intl.DateTimeFormat('en-CA', { timeZone: home.home.tz }).format(r.done.at), today)} by ${r.done.by}` : undefined} onClose={onClose}><form onSubmit={save}>
    {!r.id && ideas.length > 0 && <div class="chips reminder-ideas" role="group" aria-label="Ideas">{ideas.map((i) => { const I = ICONS[i[1]]; return <button type="button" key={i[0]} aria-pressed={v.name === i[0]} onClick={() => pick(i)}><I size={18} aria-hidden="true" />{i[0]}</button>; })}</div>}
    <Field label="What should be done?" value={v.name} maxLength={60} placeholder="Replace the air filter" onInput={(e) => patch({ name: e.currentTarget.value })} required />
    <Field label="Every">{(id) => <div class="how-often"><input id={id} type="number" inputMode="numeric" min="1" max={UNITS[v.unit]} value={v.n} onInput={(e) => patch({ n: e.currentTarget.value })} required />
      <select aria-label="Days, weeks, months or years" value={v.unit} onChange={(e) => patch({ unit: e.currentTarget.value })}>{Object.keys(UNITS).map((u) => <option key={u} value={u}>{Number(v.n) === 1 ? u.slice(0, -1) : u}</option>)}</select></div>}</Field>
    <Field label="Next time" type="date" value={next} help="After that, it counts from the day someone marks it as done." onInput={(e) => patch({ due: e.currentTarget.value })} />
    <Field label="Note (optional)" value={v.note} maxLength={200} placeholder={example || 'What to buy, or where it is'} onInput={(e) => patch({ note: e.currentTarget.value })} />
    <div class="form-end">{r.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!good}>Save</Button></div></form>
    {deleting && <Confirm title={`Delete “${r.name}”?`} text="Nobody is reminded of it any more." yes="Delete" onYes={async () => { if (await attempt('reminder.delete', { id: r.id }, 'Reminder deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

function WatchSheet({ what, home, onClose }) {
  const [name, I, text, thing] = WATCH[what];
  const able = home.devices.filter((d) => !d.hidden && canTell(d, what));
  const on = able.filter((d) => !home.reminders.skip.includes(`${what}:${d.id}`)).map((d) => d.id);
  const toggle = (id) => attempt('reminder.watch', { what, deviceIds: on.includes(id) ? on.filter((x) => x !== id) : [...on, id] });
  return <Sheet title={name} onClose={onClose}>
    {able.length ? <><p>{text}</p><ul class="ticks watch-ticks">{able.map((d) => <li key={d.id}><label><input type="checkbox" checked={on.includes(d.id)} onChange={() => toggle(d.id)} /><KindIcon device={d} /><span>{d.name}<span class="muted">{[placeName(home, d), !d.online ? 'not responding' : what === 'battery' && `${Math.round(d.state.battery)}%`].filter(Boolean).join(', ')}</span></span></label></li>)}</ul>
      <p class="help">New ones you add later count by themselves.</p></>
      : <Empty icon={I} title="No sensors yet" text={`Add a ${thing}, and it counts by itself.`}><a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add a device</a></Empty>}
  </Sheet>;
}

function MailSheet({ home, onClose }) {
  const { people } = home.reminders;
  return <Sheet title="Also by email" onClose={onClose}>
    <p>An alert is sent right away. What there is to do comes at 9 in the morning, and again every week until it’s done.</p>
    {home.mail || people.length > 0 ? <PeopleTicks home={home} people={people} onChange={(next) => attempt('reminder.people', { people: next })} /> : null}
    {!home.mail && <p class="notice mail-first">Set up the account to send from first, in <a href="#/settings/email">Settings, Email</a>.</p>}
  </Sheet>;
}
