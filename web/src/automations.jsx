import { useState } from 'preact/hooks';
import { Bot, CalendarDays, Clock, CloudSun, Moon, PersonStanding, Play, Plus, Sunset, Trash2 } from 'lucide-preact';
import { doorNames } from '../../server/core/doors.js';
import { isGarage } from '../../server/core/garage.js';
import { app, attempt } from './client.js';
import { AllowDoors, doorsIn, OpensDoors } from './doors.jsx';
import { emailReady, EmailStep, newEmail } from './email.jsx';
import { SleepChoice, SleepOptions } from './natural-light.jsx';
import { Button, Choice, Confirm, Empty, Field, PageHead, Sheet, Switch } from './ui.jsx';
import { ago, beforeWords, DAYS, EVENTS, fromUnit, ruleWords, speedSteps, toUnit } from './words.js';

const Select = ({ value, onChange, options, label }) => (
  <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)}>
    {!options.some(([v]) => v === value) && <option value="" disabled>{label}</option>}
    {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
  </select>
);

const byRoom = (home, devices) => devices.map((d) => { const room = home.rooms.find((r) => r.id === d.roomId)?.name; return [d.id, room && !d.name.toLowerCase().includes(room.toLowerCase()) ? `${d.name} (${room})` : d.name]; });

/** Everything a device can report that a rule could react to. */
function eventsOf(d) {
  if (!d) return [];
  const props = [];
  if (d.caps.includes('on')) props.push('on');
  if (d.caps.includes('playback')) props.push('playback');
  if (d.caps.includes('locked')) props.push('locked');
  if (d.caps.includes('clean')) props.push('cleaning');
  for (const p of ['motion', 'person', 'vehicle', 'animal', 'line', 'area', 'visitor', 'tamper', 'contact', 'leak', 'smoke', 'outage']) if (d.state[p] !== undefined) props.push(p);
  const out = props.flatMap((p) => EVENTS[p].map(([name, value]) => ({ key: `${p}:${value}`, name, t: { prop: p, op: 'is', value } })));
  if (d.state.temperature !== undefined) out.push({ key: 'temperature:above', name: 'Gets warmer than', t: { prop: 'temperature', op: 'above', value: 25 } }, { key: 'temperature:below', name: 'Gets colder than', t: { prop: 'temperature', op: 'below', value: 17 } });
  if (d.state.humidity !== undefined) out.push({ key: 'humidity:above', name: 'Humidity goes above', t: { prop: 'humidity', op: 'above', value: 65 } });
  if (typeof d.state.power === 'number') for (const op of ['above', 'below']) out.push({ key: `power:${op}`, name: `Power goes ${op}`, t: { prop: 'power', op, value: 100 } });
  if (typeof d.state.value === 'number') for (const op of ['above', 'below']) out.push({ key: `value:${op}`, name: `Goes ${op}`, t: { prop: 'value', op, value: d.state.value } });
  return out;
}
const eventKey = (t) => (t.op === 'is' ? `${t.prop}:${t.value}` : `${t.prop}:${t.op}`);

function Days({ days, onChange }) {
  return <div class="days" role="group" aria-label="Which days">{[1, 2, 3, 4, 5, 6, 0].map((d) => <button type="button" key={d} aria-pressed={!days.length || days.includes(d)}
    onClick={() => { const now = days.length ? days : [0, 1, 2, 3, 4, 5, 6]; const next = now.includes(d) ? now.filter((x) => x !== d) : [...now, d]; if (next.length) onChange(next.length === 7 ? [] : next.sort()); }}>{DAYS[d]}</button>)}</div>;
}

const WEATHER = { rain: ['Rain or snow is expected', 3], below: ['It gets colder outside than', 0], above: ['It gets warmer outside than', 25], wind: ['The wind goes above', 50], warning: ['There’s a new weather warning', null] };
function Weather({ t, set, home }) {
  const { units } = home.home;
  const mph = units === 'F' ? 1.609 : 1;
  const number = (shown, save, unit) => <span class="number"><input type="number" aria-label="Number" step="any" value={shown} onChange={(e) => save(Number(e.currentTarget.value))} />{unit}</span>;
  return <>
    {!home.weather && <p class="notice">There is no weather service now, so this doesn’t run. Choose one in <a href="#/settings/online">Settings, Weather and calendars</a>.</p>}
    <div class="sentence"><Select label="What happens" value={t.event} options={Object.entries(WEATHER).map(([k, [name]]) => [k, name])} onChange={(event) => set({ type: 'weather', event, ...(WEATHER[event][1] !== null && { value: WEATHER[event][1] }) })} />
      {t.event === 'rain' && <Select label="How soon" value={String(t.value)} options={[...new Set([1, 2, 3, 6, 12, 24, t.value])].sort((a, b) => a - b).map((n) => [String(n), n === 1 ? 'within an hour' : `within ${n} hours`])} onChange={(v) => set({ ...t, value: Number(v) })} />}
      {['above', 'below'].includes(t.event) && number(Math.round(toUnit(t.value, units) * 10) / 10, (v) => set({ ...t, value: fromUnit(v, units) }), `°${units}`)}
      {t.event === 'wind' && number(Math.round(t.value / mph), (v) => set({ ...t, value: v * mph }), units === 'F' ? 'mph' : 'km/h')}</div>
    {t.event === 'warning' && home.weather && home.weather.type !== 'nws' && <p class="help">{home.weather.name} has no official warnings. In the United States, the National Weather Service does.</p>}
    <p class="help">It runs once, and again after the weather has been different for an hour.</p></>;
}

function Event({ t, set, home }) {
  const shared = home.calendar.events.some((e) => e.everyone) || home.calendar.mine.some((c) => c.calendars.some((x) => x.shows === 'everyone'));
  return <>
    {!shared && <p class="notice">Automations only go by a calendar that everyone sees. Choose that in <a href="#/settings/online">Settings, Weather and calendars</a>.</p>}
    <div class="sentence"><Select label="How long before" value={String(t.before)} options={[...new Set([0, 5, 10, 15, 30, 60, 120, 360, 720, 1440, t.before])].sort((a, b) => a - b).map((n) => [String(n), n ? `${beforeWords(n)} before` : 'When'])} onChange={(v) => set({ ...t, before: Number(v) })} />
      <Select label="Starts or ends" value={t.edge} options={[['start', 'an event starts'], ['end', 'an event ends']]} onChange={(edge) => set({ ...t, edge })} /></div>
    <Field label="Only if its name has these words (optional)" value={t.words} maxLength={60} placeholder="Trash" onInput={(e) => set({ ...t, words: e.currentTarget.value })} help="An event for the whole day starts at midnight, so 6 hours before is 6 PM the evening before." /></>;
}

function When({ t, set, home }) {
  const device = home.devices.find((d) => d.id === t.deviceId);
  const sources = home.devices.filter((d) => eventsOf(d).length);
  const hasTown = home.home.lat !== null;
  const { units } = home.home;
  return <>
    <Choice label="When" value={t.type === 'sunrise' ? 'sunset' : t.type} options={[{ value: 'time', name: 'A time', icon: Clock }, { value: 'sunset', name: 'Sun', icon: Sunset }, { value: 'device', name: 'A device', icon: PersonStanding }, ...(home.weather || t.type === 'weather' ? [{ value: 'weather', name: 'Weather', icon: CloudSun }] : []), ...(home.calendar.any || t.type === 'event' ? [{ value: 'event', name: 'Calendar', icon: CalendarDays }] : [])]}
      onChange={(type) => set(type === 'time' ? { type, at: '18:00', days: [] } : type === 'sunset' ? { type, offset: 0, days: [] } : type === 'weather' ? { type, event: 'rain', value: 3 } : type === 'event' ? { type, edge: 'start', before: 30, words: '' } : { type, deviceId: '', minutes: 0 })} />
    {t.type === 'weather' && <Weather t={t} set={set} home={home} />}
    {t.type === 'event' && <Event t={t} set={set} home={home} />}
    {t.type === 'time' && <><Field label="Time" type="time" value={t.at} onInput={(e) => set({ ...t, at: e.currentTarget.value })} required /><Days days={t.days} onChange={(days) => set({ ...t, days })} /></>}
    {(t.type === 'sunset' || t.type === 'sunrise') && <>
      {!hasTown && <p class="notice">Set your town first, in <a href="#/settings/home">Settings, Home</a>, so the app knows when the sun sets.</p>}
      <div class="sentence"><Select label="How long" value={String(t.offset)} onChange={(v) => set({ ...t, offset: Number(v) })} options={[-60, -30, -15, 0, 15, 30, 60].concat([-60, -30, -15, 0, 15, 30, 60].includes(t.offset) ? [] : [t.offset]).sort((a, b) => a - b).map((n) => [String(n), n === 0 ? 'At' : `${Math.abs(n)} minutes ${n < 0 ? 'before' : 'after'}`])} />
        <Select label="Sunrise or sunset" value={t.type} onChange={(type) => set({ ...t, type })} options={[['sunset', 'sunset'], ['sunrise', 'sunrise']]} /></div>
      <Days days={t.days} onChange={(days) => set({ ...t, days })} /></>}
    {t.type === 'device' && <div class="sentence">
      <Select label="Choose a device" value={t.deviceId} options={byRoom(home, sources)} onChange={(deviceId) => set({ type: 'device', deviceId, minutes: 0, ...eventsOf(home.devices.find((d) => d.id === deviceId))[0].t })} />
      {device && <Select label="What happens" value={eventKey(t)} options={eventsOf(device).map((e) => [e.key, e.name])} onChange={(k) => set({ type: 'device', deviceId: t.deviceId, minutes: 0, ...eventsOf(device).find((e) => e.key === k).t })} />}
      {device && t.op !== 'is' && <span class="number"><input type="number" aria-label="Number" step="any" value={t.prop === 'temperature' ? Math.round(toUnit(t.value, units) * 10) / 10 : t.value} onChange={(e) => set({ ...t, value: t.prop === 'temperature' ? fromUnit(Number(e.currentTarget.value), units) : Number(e.currentTarget.value) })} />{t.prop === 'temperature' ? `°${units}` : t.prop === 'value' ? device.meta.unit : t.prop === 'power' ? 'W' : '%'}</span>}
      {device && t.op === 'is' && !['leak', 'smoke'].includes(t.prop) && <Select label="How long for" value={String(t.minutes)} onChange={(v) => set({ ...t, minutes: Number(v) })} options={[0, 1, 2, 5, 10, 15, 30, 60].map((n) => [String(n), n ? `and stays that way for ${n} min` : 'right away'])} />}
    </div>}
  </>;
}

/** The handful of things people actually want a rule to do with each kind of device. */
function choicesFor(d, units) {
  const out = [];
  const has = (c) => d.caps.includes(c);
  if (has('on')) { out.push(['On', { on: true }]); out.push(['Off', { on: false }]); }
  if (has('brightness')) for (const b of [10, 25, 50, 75, 100]) out.push([`On at ${b}%`, { on: true, brightness: b }]);
  if (has('speed')) for (const s of speedSteps(d.meta.speeds)) out.push([`On, ${s.name.toLowerCase()}`, { on: true, speed: s.value }]);
  if (has('color')) for (const [n, h] of [['red', 0], ['green', 120], ['blue', 232], ['purple', 275]]) out.push([`On, ${n}`, { on: true, color: { h, s: 90 } }]);
  if (has('coverMove')) out.push(['Open', { move: 'open' }]);
  if (has('coverMove')) out.push(['Close', { move: 'close' }]);
  if (has('position') && !isGarage(d)) out.push(['Half open', { position: 50 }]);
  if (has('locked')) out.push(['Lock', { locked: true }], ['Unlock', { locked: false }]);
  if (isGarage(d) && !has('coverMove')) for (const k of d.meta.extraKeys ?? []) out.push([k.name, { key: k.id }]);
  if (has('clean')) out.push(['Clean', { clean: 'start' }], ['Pause', { clean: 'pause' }], ['Go back to the dock', { clean: 'dock' }]);
  if (has('playback')) out.push(['Play', { playback: 'play' }], ['Pause', { playback: 'pause' }]);
  if (has('volume')) for (const v of [10, 25, 40]) out.push([`Volume ${v}%`, { volume: v }]);
  if (has('source')) for (const s of (d.meta.sources ?? []).slice(0, 30)) out.push([`${d.meta.music ? 'Play' : 'Switch to'} ${s.name}`, { source: s.id }]);
  if (has('group') && d.meta.partners?.length) {
    out.push(['Play by itself', { with: [] }]);
    for (const p of d.meta.partners) out.push([`Play together with ${p.name}`, { with: [p.id] }]);
    if (d.meta.partners.length > 1) out.push(['Play together with all speakers', { with: d.meta.partners.map((p) => p.id) }]);
  }
  if (has('target')) for (let c = units === 'F' ? 60 : 15; c <= (units === 'F' ? 80 : 27); c += units === 'F' ? 2 : 1) out.push([`Set to ${c}°`, { target: Math.round(fromUnit(c, units) * 10) / 10 }]);
  if (d.kind === 'camera') for (const k of d.meta.extraKeys ?? []) if (k.id.startsWith('preset:')) out.push([k.name, { key: k.id }]);
  if (['climate', 'vacuum'].includes(d.kind)) for (const k of d.meta.extraKeys ?? []) out.push([k.group ? `${k.group}: ${k.name}` : k.name, { key: k.id }]);
  if (has('mode')) for (const m of d.meta.modes ?? []) out.push([`Mode: ${m}`, { mode: m }]);
  return out;
}
const canonical = (set) => JSON.stringify(Object.keys(set).sort().map((k) => [k, set[k]]));

function Action({ a, set, remove, home, only, trigger }) {
  const { units } = home.home;
  const usable = home.devices.filter((d) => choicesFor(d, units).length);
  const value = a.type === 'device' ? `d:${a.deviceId}` : a.type === 'scene' ? `s:${a.sceneId}` : a.type === 'group' ? `g:${a.target}:${a.roomId ?? ''}` : a.type === 'activity' ? (a.activityId ? `a:${a.activityId}` : `e:${a.roomId}`) : a.type === 'sleep' ? `n:${a.groupId}` : ['wait', 'email'].includes(a.type) ? a.type : '';
  const pick = (v) => {
    const [k, ...rest] = v.split(':');
    if (k === 'wait') set({ type: 'wait', minutes: 5 });
    if (k === 'email') set(newEmail(home));
    if (k === 'a') set({ type: 'activity', activityId: rest[0] });
    if (k === 'e') set({ type: 'activity', activityId: null, roomId: rest[0] });
    if (k === 's') set({ type: 'scene', sceneId: rest[0] });
    if (k === 'n') set({ type: 'sleep', groupId: rest[0], on: true });
    if (k === 'g') set({ type: 'group', target: rest[0], roomId: rest[1] || null, on: false });
    if (k === 'd') { const id = rest.join(':'); set({ type: 'device', deviceId: id, set: choicesFor(home.devices.find((d) => d.id === id), units)[0][1] }); }
  };
  const device = a.type === 'device' && home.devices.find((d) => d.id === a.deviceId);
  const options = device ? choicesFor(device, units) : [];
  const known = options.some(([, s]) => canonical(s) === canonical(a.set ?? {}));
  return (
    <li class="sentence action">
      <select aria-label="What to control" value={value} onChange={(e) => pick(e.currentTarget.value)}>
        <option value="" disabled>Choose what to control</option>
        {a.type === 'device' && !device && <option value={value}>Removed device</option>}
        <optgroup label="Devices">{byRoom(home, usable).map(([id, name]) => <option key={id} value={`d:${id}`}>{name}</option>)}</optgroup>
        {home.scenes.length > 0 && <optgroup label="Scenes">{home.scenes.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}</optgroup>}
        {home.activities.length > 0 && <optgroup label="Activities">{home.activities.map((x) => <option key={x.id} value={`a:${x.id}`}>Start {x.name}</option>)}{home.rooms.filter((r) => home.activities.some((x) => x.roomId === r.id)).map((r) => <option key={r.id} value={`e:${r.id}`}>End what’s on in {r.name}</option>)}</optgroup>}
        <optgroup label="Lots at once"><option value="g:lights:">All the lights</option><option value="g:everything:">Everything</option>{home.rooms.map((r) => <option key={r.id} value={`g:lights:${r.id}`}>All lights in {r.name}</option>)}</optgroup>
        <SleepOptions home={home} />
        <optgroup label="Messages"><option value="email">Send an email</option></optgroup>
        <optgroup label="Timing"><option value="wait">Wait a while</option></optgroup>
      </select>
      {device && <select aria-label="What to do" value={canonical(a.set)} onChange={(e) => set({ ...a, set: options.find(([, s]) => canonical(s) === e.currentTarget.value)[1] })}>
        {!known && <option value={canonical(a.set)}>As set before</option>}{options.map(([n, s]) => <option key={n} value={canonical(s)}>{n}</option>)}</select>}
      {a.type === 'group' && <select aria-label="On or off" value={a.on ? 'on' : 'off'} onChange={(e) => set({ ...a, on: e.currentTarget.value === 'on' })}><option value="off">Off</option><option value="on">On</option></select>}
      {a.type === 'sleep' && <SleepChoice step={a} set={set} />}
      {a.type === 'wait' && <span class="number"><input type="number" min="1" max="720" aria-label="Minutes" value={a.minutes} onInput={(e) => set({ ...a, minutes: Number(e.currentTarget.value) })} />minutes</span>}
      {!only && <button type="button" class="round" aria-label="Remove this step" onClick={remove}><Trash2 size={18} aria-hidden="true" /></button>}
      {a.type === 'email' && <EmailStep a={a} set={set} home={home} trigger={trigger} />}
    </li>
  );
}

const ready = (r, home) => (r.trigger.type !== 'device' || r.trigger.prop) && r.actions.every((a) => a.type && (a.type !== 'email' || (home.mail && emailReady(a, home))));

function Editor({ rule, onClose }) {
  const { home } = app;
  const [r, setR] = useState({ condition: { type: 'always' }, actions: [{}], ...rule });
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const patch = (p) => setR({ ...r, ...p });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('automation.save', r, 'Automation saved');
    setBusy(false);
    if (ok) onClose();
  };
  const c = r.condition;
  return (
    <Sheet wide title={rule.id ? `Change ${rule.name}` : 'New automation'} onClose={onClose}>
      <form onSubmit={save} class="rule">
        <section><h3>When this happens</h3><When t={r.trigger} set={(trigger) => patch({ trigger })} home={home} /></section>
        <section><h3>But only</h3><Choice label="But only" value={c.type} options={[{ value: 'always', name: 'Always' }, { value: 'dark', name: 'If it’s dark' }, { value: 'light', name: 'If it’s light' }, { value: 'between', name: 'Between times' }, ...(home.weather || c.type === 'dry' ? [{ value: 'dry', name: 'If it stays dry' }] : [])]} onChange={(type) => patch({ condition: type === 'between' ? { type, from: '08:00', to: '22:00' } : type === 'dry' ? { type, hours: 12 } : { type } })} />
          {c.type === 'dry' && <p class="help">It’s skipped when rain or snow is expected in the next 12 hours. If the weather isn’t known, it does run.</p>}
          {c.type === 'between' && <div class="two"><Field label="From" type="time" value={c.from} onInput={(e) => patch({ condition: { ...c, from: e.currentTarget.value } })} required /><Field label="Until" type="time" value={c.to} onInput={(e) => patch({ condition: { ...c, to: e.currentTarget.value } })} required /></div>}</section>
        <section><h3>Do this</h3><ol class="actions">{r.actions.map((a, i) => <Action key={i} a={a} home={home} trigger={r.trigger} only={r.actions.length === 1} set={(x) => patch({ actions: r.actions.map((y, j) => (j === i ? x : y)) })} remove={() => patch({ actions: r.actions.filter((_, j) => j !== i) })} />)}</ol>
          <Button tone="quiet" icon={Plus} onClick={() => patch({ actions: [...r.actions, {}] })}>Add another step</Button></section>
        <AllowDoors kind="automation" steps={r.actions} home={home} on={Boolean(r.opensDoors)} onChange={(opensDoors) => patch({ opensDoors })} />
        <Field label="Name" value={r.name ?? ''} maxLength={60} onInput={(e) => patch({ name: e.currentTarget.value })} placeholder="Lamp on at sunset" required />
        {ready(r, home) && <p class="readback"><strong>In plain words</strong>{ruleWords(r, home)}</p>}
        <div class="form-end">{rule.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!ready(r, home)}>Save automation</Button></div>
      </form>
      {deleting && <Confirm title={`Delete ${rule.name}?`} text="It will stop running straight away." yes="Delete" onYes={async () => { if (await attempt('automation.delete', { id: rule.id }, 'Automation deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
    </Sheet>
  );
}

function ideas(home) {
  const light = home.devices.find((d) => d.kind === 'light');
  const motion = home.devices.find((d) => d.state.motion !== undefined);
  const lightOn = light ? [{ type: 'device', deviceId: light.id, set: { on: true } }] : [{}];
  return [
    { icon: Sunset, title: 'Lights on at sunset', rule: { name: 'Lights on at sunset', trigger: { type: 'sunset', offset: 0, days: [] }, actions: lightOn } },
    { icon: Moon, title: 'Everything off at bedtime', rule: { name: 'Everything off at bedtime', trigger: { type: 'time', at: '23:00', days: [] }, actions: [{ type: 'group', target: 'everything', roomId: null, on: false }] } },
    motion && { icon: PersonStanding, title: 'Light on when someone walks by', rule: { name: 'Light on when someone walks by', trigger: { type: 'device', deviceId: motion.id, prop: 'motion', op: 'is', value: true, minutes: 0 }, condition: { type: 'dark' }, actions: lightOn } },
  ].filter(Boolean);
}

export function AutomationsPage() {
  const { home } = app;
  const [editing, setEditing] = useState(null);
  const [asking, setAsking] = useState(null);
  const tryIt = (a) => attempt('automation.run', { id: a.id }, `Trying “${a.name}”`);
  const owner = home.user.role === 'owner';
  const blank = { trigger: { type: 'time', at: '18:00', days: [] } };
  return <>
    <PageHead title="Automations" text="Things your home does by itself.">{owner && home.devices.length > 0 && <Button tone="primary" icon={Plus} onClick={() => setEditing(blank)}>New automation</Button>}</PageHead>
    {!home.devices.length ? <Empty icon={Bot} title="Add a device first" text="Automations need something to control. Once you’ve added a light or a plug, come back here.">{owner && <a class="btn btn-primary" href="#/add">Add a device</a>}</Empty>
      : !home.automations.length && <Empty icon={Bot} title="No automations yet" text="Start with one of these, then change anything you like." />}
    <ul class="cards cards-one">{home.automations.map((a) => (
      <li key={a.id} class={`card automation ${a.enabled ? '' : 'is-paused'}`}>
        <div><h2>{a.name}</h2><p>{ruleWords(a, home)}</p><OpensDoors item={a} steps={a.actions} home={home} /></div>
        <div class="card-actions"><p class="fine">{a.enabled ? (a.lastRun ? `Last ran: ${ago(a.lastRun, home.home)}` : 'Hasn’t run yet') : 'Switched off'}</p>{owner && <><Switch on={a.enabled} label={`${a.name} on or off`} onChange={(enabled) => attempt('automation.toggle', { id: a.id, enabled })} /><Button icon={Play} onClick={() => (a.opensDoors ? setAsking(a) : tryIt(a))}>Try it</Button><Button aria-label={`Change ${a.name}`} onClick={() => setEditing(a)}>Change</Button></>}</div>
      </li>))}</ul>
    {owner && home.devices.length > 0 && home.automations.length < 3 && <section class="ideas-block"><h2>Ideas to start from</h2><div class="ideas">{ideas(home).map((i) => <Button key={i.title} icon={i.icon} onClick={() => setEditing(i.rule)}>{i.title}</Button>)}</div></section>}
    {asking && <Confirm title={`Try ${asking.name}?`} text={`This really opens ${doorNames(doorsIn(home, asking.actions))}.`} yes="Try it" danger={false} onYes={() => tryIt(asking)} onClose={() => setAsking(null)} />}
    {editing && <Editor rule={editing} onClose={() => setEditing(null)} />}
  </>;
}
