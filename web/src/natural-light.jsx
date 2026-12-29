// Lights that follow the day: the owner's settings with the graph, what a light says about it, and sleep.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ChevronRight, Lightbulb, Moon, Plus, RotateCcw, SunMoon, Undo2 } from 'lucide-preact';
import { DAY, dayOf, DEFAULTS, lightAt, LIMITS, PLAIN_DAY } from '../../server/core/day-curve.js';
import { localTime, sunMinutes } from '../../server/core/time.js';
import { attempt } from './client.js';
import { goTo } from './route.js';
import { Button, Choice, Confirm, Empty, Field, KindIcon, PageHead, Sheet, Switch } from './ui.jsx';
import { clock, count, looseName } from './words.js';
import { whiteLook } from './wheel.jsx';

const canFollow = (d) => d.kind === 'light' && ['brightness', 'ct'].some((c) => d.caps.includes(c));
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const time = (minute, home) => { const m = ((Math.round(minute) % DAY) + DAY) % DAY; return clock(`${Math.floor(m / 60)}:${m % 60}`, home); };

// ---- what everyone sees ------------------------------------------------------

/** On a light's own controls: whether it follows the day, and the way back after someone changed it. */
export function Daylight({ d, home }) {
  const { daylight } = d;
  if (!daylight || !d.online || !d.state.on) return null;
  const { held, untilOff, asleep } = daylight;
  return <div class="row-line daylight"><div><strong>{held ? 'Set by hand' : asleep ? 'Sleep' : 'Follows the day'}</strong>
    <p class="help">{held ? (untilOff ? 'Until it goes off, or until morning.' : `Follows the day again at ${clock(held, home.home)}.`) : asleep ? 'Dim and warm until morning.' : 'Bright by day, dim and warm at night.'}</p></div>
    {held && <Button onClick={() => attempt('natural.follow', { id: d.id })}>Follow again</Button>}</div>;
}

/** On a page: a group as dim and warm as it goes, until someone taps again or until morning. */
export function SleepButton({ id, home }) {
  const g = home.naturalLight.groups.find((x) => x.id === id);
  if (!g) return null;
  return <button type="button" class={`item-press item-sleep ${g.asleep ? 'is-on' : ''}`} aria-pressed={Boolean(g.asleep)} aria-label={`Sleep, ${g.name}`} onClick={() => attempt('natural.sleep', { id, on: !g.asleep })}>
    <Moon size={34} strokeWidth={1.3} aria-hidden="true" /><strong class="item-title">Sleep</strong><span class="item-name">{g.asleep ? `${g.name}, until ${clock(g.asleep, home.home)}` : g.name}</span></button>;
}

/** For the lists of steps, of automations and of activities. */
export const SleepOptions = ({ home }) => home.naturalLight.on && home.naturalLight.groups.length > 0 && <optgroup label="Natural light">{home.naturalLight.groups.map((g) => <option key={g.id} value={`n:${g.id}`}>Sleep in {g.name}</option>)}</optgroup>;
export const SleepChoice = ({ step, set }) => <select aria-label="Start or end" value={step.on ? 'on' : 'off'} onChange={(e) => set({ ...step, on: e.currentTarget.value === 'on' })}><option value="on">Start</option><option value="off">End</option></select>;

// ---- the owner's settings ----------------------------------------------------

export function NaturalSection({ home }) {
  const { on, groups } = home.naturalLight;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const able = home.devices.filter((d) => canFollow(d) && !d.hidden);
  if (!able.length && !groups.length) return <Empty icon={SunMoon} title="No lights that can follow the day" text="It needs a light that can dim or change its white tone. Once you’ve added one, come back here."><a class="btn btn-primary" href="#/add">Add a device</a></Empty>;
  const flip = async (v) => { setBusy(true); await attempt('natural.enable', { on: v }); setBusy(false); };
  if (!on) return <div class="card stack"><div><h2>Let your lights follow the day</h2><p>They’re bright and cool while the sun is up, and get dimmer and warmer in the evening, a little at a time.</p></div>
    <ul class="points"><li>Lights that are off stay off. When someone turns one on, it comes on the way it should be at that hour.</li><li>Change a light by hand and it stays that way for 10 minutes. You can choose how long.</li><li>{groups.length ? 'Your groups are still here.' : `It starts with ${count(able.length, 'light')}, in one group. You can leave some out or make more groups.`}</li></ul>
    <div class="form-end"><Button tone="primary" icon={SunMoon} busy={busy} onClick={() => flip(true)}>Turn on</Button></div></div>;
  const inside = new Set(groups.flatMap((g) => g.deviceIds));
  const left = able.filter((d) => !inside.has(d.id));
  return <>
    <div class="card row-line"><div><strong>Lights follow the day</strong><p class="help">Each group has its own brightness, white tones and times.</p></div><Switch on={on} label="Lights follow the day" onChange={flip} /></div>
    {home.home.lat === null && <p class="notice">Set your town in <a href="#/settings/home">Settings, Home</a>, so the lights go by your own sunrise and sunset. Until then, the day is from {time(PLAIN_DAY.rise, home.home)} to {time(PLAIN_DAY.set, home.home)}.</p>}
    <ul class="list">{groups.map((g) => <li key={g.id}><a class="list-main" href={`#/settings/natural-${g.id}`}><span class="disc"><SunMoon size={22} aria-hidden="true" /></span><span><strong>{g.name}</strong><span class="muted">{`${g.deviceIds.length ? count(g.deviceIds.length, 'light') : 'No lights'}, ${g.min}% to ${g.max}%${g.asleep ? ', asleep' : ''}`}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>)}</ul>
    {left.length > 0 && <p class="help">{`In no group, so never changed: ${left.map((d) => d.name).join(', ')}.`}</p>}
    <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>Add a group</Button>
    {adding && <GroupSheet home={home} onClose={() => setAdding(false)} />}
  </>;
}

const HOLDS = [[5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes'], [60, 'An hour'], [120, '2 hours'], [240, '4 hours'], [0, 'Until the light goes off']];

/** A group's name, its lights, and how long a change by hand lasts. */
function GroupSheet({ g, home, onClose }) {
  const [name, setName] = useState(g?.name ?? '');
  const [hold, setHold] = useState(g?.hold ?? DEFAULTS.hold);
  const [inside, setInside] = useState(() => new Set(g?.deviceIds));
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { groups } = home.naturalLight;
  const able = home.devices.filter((d) => canFollow(d) && (!d.hidden || inside.has(d.id)));
  const places = [...home.rooms.map((r) => [r.name, able.filter((d) => d.roomId === r.id)]), ['Without a room', able.filter((d) => !home.rooms.some((r) => r.id === d.roomId))]].filter(([, ds]) => ds.length);
  const put = (ds, on) => { const next = new Set(inside); for (const d of ds) if (on) next.add(d.id); else next.delete(d.id); setInside(next); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const saved = await attempt('natural.save', { id: g?.id, name, hold, deviceIds: [...inside] }, 'Saved');
    setBusy(false);
    if (!saved) return;
    onClose();
    if (!g) goTo(`#/settings/natural-${saved.id}`);
  };
  return <Sheet wide title={g ? g.name : 'New group'} onClose={onClose}><form onSubmit={save}>
    <Field label="Name" value={name} maxLength={30} placeholder="Bedrooms" onInput={(e) => setName(e.currentTarget.value)} required />
    <Field label="When someone changes a light by hand" help="Counted from the last change. Turning the light off ends it as well, and so does the morning.">{(id) => <select id={id} value={String(hold)} onChange={(e) => setHold(Number(e.currentTarget.value))}>{(HOLDS.some(([m]) => m === hold) ? HOLDS : [[hold, `${hold} minutes`], ...HOLDS]).map(([m, n]) => <option key={m} value={String(m)}>{m ? `It stays that way for ${n.replace(/^An/, 'an')}` : 'It stays that way until it goes off'}</option>)}</select>}</Field>
    <p class="label">Which lights?</p>
    <p class="help">Choosing a room chooses the lights that are in it now. A light can be in one group, and one that’s in none is never changed.</p>
    {places.map(([place, ds]) => { const all = ds.every((d) => inside.has(d.id)); return <fieldset key={place} class="bare light-room"><ul class="ticks">
      <li class="light-room-all"><label><input type="checkbox" checked={all} ref={(el) => { if (el) el.indeterminate = !all && ds.some((d) => inside.has(d.id)); }} onChange={() => put(ds, !all)} /><span><strong>{place}</strong></span></label></li>
      {ds.map((d) => { const other = groups.find((x) => x.id !== g?.id && x.deviceIds.includes(d.id)); return <li key={d.id}><label><input type="checkbox" checked={inside.has(d.id)} onChange={() => put([d], !inside.has(d.id))} /><KindIcon device={d} /><span>{d.name}{(other || place === 'Without a room') && <span class="muted">{other ? `Now in ${other.name}` : looseName(home, [d])}</span>}</span></label></li>; })}</ul></fieldset>; })}
    <div class="form-end">{g && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!inside.size}>Save</Button></div></form>
    {deleting && <Confirm title={`Delete ${g.name}?`} text="Its lights stay as they are now, and no longer follow the day." yes="Delete group" onYes={async () => { if (await attempt('natural.delete', { id: g.id }, 'Group deleted')) goTo('#/settings/natural'); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

// ---- the graph -----------------------------------------------------------------

const CURVE = ['max', 'min', 'cool', 'warm', 'rise', 'set', 'earliest'];
const only = (g) => Object.fromEntries(CURVE.map((k) => [k, g[k]]));
const same = (a, b) => CURVE.every((k) => a[k] === b[k]);

/** Every way to change a value goes through here, so dragging and typing can't disagree. Times are minutes of the day that's on the screen. */
export function changed(v, sun, key, x) {
  const step = (n) => Math.round(x / n) * n;
  const day = dayOf(v, sun);
  const [lo, hi] = LIMITS.set;
  switch (key) {
    case 'max': return { ...v, max: clamp(step(1), v.min, 100) };
    case 'min': return { ...v, min: clamp(step(1), 1, v.max) };
    case 'cool': return { ...v, cool: clamp(step(50), v.warm, LIMITS.white[1]) };
    case 'warm': return { ...v, warm: clamp(step(50), LIMITS.white[0], v.cool) };
    case 'rise': return { ...v, rise: clamp(Math.round(x), ...LIMITS.rise) - sun.rise };
    case 'set': {
      const to = clamp(Math.round(x), lo, hi);
      // While the set time decides when the evening starts, that's what moves. Going earlier than the sun would, both do.
      if (!day.held) return { ...v, set: to - sun.set };
      return { ...v, earliest: to, ...(to < sun.set + v.set && { set: to - sun.set }) };
    }
    case 'earliest': return { ...v, earliest: x === null ? null : clamp(Math.round(x), lo, hi) };
    default: return v;
  }
}
const valueOf = (v, sun, key) => { if (key === 'rise') return dayOf(v, sun).from; if (key === 'set') return dayOf(v, sun).to; return v[key]; };
const isTime = (key) => ['rise', 'set', 'earliest'].includes(key);
const shown = (v, sun, key, home) => { const x = valueOf(v, sun, key); return isTime(key) ? time(x, home) : ['max', 'min'].includes(key) ? `${x}%` : `${x} K`; };
/** What someone typed, as a number, or NaN. "7" for the evening is 7 PM. */
export function typed(text, key) {
  if (!isTime(key)) return parseFloat(text);
  const m = /^\s*(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?/i.exec(text);
  if (!m || Number(m[1]) > 23 || Number(m[2] ?? 0) > 59) return NaN;
  const h = Number(m[1]);
  const pm = m[3] ? /p/i.test(m[3]) : key !== 'rise' && h < 12;
  return (m[3] || pm ? (h % 12) + (pm ? 12 : 0) : h) * 60 + Number(m[2] ?? 0);
}

const LEFT = 26;
const TOP = 46;
const BOTTOM = 62;
const NAMES = { max: 'Brightest', min: 'Dimmest', cool: 'Coolest', warm: 'Warmest', rise: 'Start of the day', set: 'Start of the evening' };
const REACH = { max: (v) => [v.min, 100], min: (v) => [1, v.max], cool: (v) => [v.warm, LIMITS.white[1]], warm: (v) => [LIMITS.white[0], v.cool], rise: () => LIMITS.rise, set: () => LIMITS.set };

function Graph({ v, sun, kind, home, at, setAt, onChange, onDone }) {
  const svg = useRef();
  const drag = useRef(null);
  const [[W, H], setSize] = useState([0, 0]);
  const [holding, setHolding] = useState('');
  useEffect(() => {
    const watch = new ResizeObserver(([e]) => setSize([e.target.clientWidth, e.target.clientHeight]));
    watch.observe(svg.current);
    return () => watch.disconnect();
  }, []);
  const bright = kind === 'brightness';
  const [low, high] = bright ? [0, 100] : LIMITS.white;
  const base = H - BOTTOM;
  const X = (t) => LEFT + (W - 2 * LEFT) * t / DAY;
  const Y = (x) => TOP + (base - TOP) * (1 - (x - low) / (high - low));
  const level = (t) => lightAt(v, sun, t)[bright ? 'brightness' : 'ct'];
  const { from, to } = dayOf(v, sun);
  const noon = (from + to) / 2;
  const midnight = (noon + DAY / 2) % DAY;
  const [top, bottom] = bright ? ['max', 'min'] : ['cool', 'warm'];
  const spots = { [top]: [X(noon), Y(v[top])], [bottom]: [X(midnight), Math.min(Y(v[bottom]), base - 14)], rise: [X(from), base + 18], set: [X(to), base + 18] };

  /** Where a finger is in the graph. The page can be drawn larger or smaller, see fit.js. */
  const spot = (e) => { const box = svg.current.getBoundingClientRect(); const k = W / box.width; return [(e.clientX - box.left) * k, (e.clientY - box.top) * k]; };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const at = spot(e);
    const [x, y] = [at[0] - d.dx, at[1] - d.dy];
    const minute = Math.round(clamp((x - LEFT) / (W - 2 * LEFT) * DAY, 0, DAY - 5) / 5) * 5;
    if (!d.key) setAt(minute); else onChange(d.key, isTime(d.key) ? minute : low + (high - low) * (1 - (y - TOP) / (base - TOP)));
  };
  const down = (e) => {
    const key = e.target.closest('[data-key]')?.dataset.key ?? '';
    const [x, y] = spot(e);
    // Keeps the point where it is until the finger moves, wherever on it someone took hold.
    drag.current = { key, dx: key ? x - spots[key][0] : 0, dy: key && !isTime(key) ? y - Y(v[key]) : 0 };
    svg.current.setPointerCapture(e.pointerId);
    setHolding(key);
    if (!key) move(e);
  };
  const up = () => { if (drag.current?.key) onDone(); drag.current = null; setHolding(''); };
  const press = (key) => (e) => {
    const by = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1 }[e.key];
    if (!by) return;
    e.preventDefault();
    onChange(key, valueOf(v, sun, key) + by * (isTime(key) ? 5 : bright ? 1 : 50));
    onDone();
  };

  const wide = W > 620;
  const line = [];
  if (W) for (let t = 0; t <= DAY; t += 5) line.push(`${X(t).toFixed(1)} ${Y(level(t)).toFixed(1)}`);
  const words = wide ? (bright ? ['Fully bright from ', 'Dims from '] : ['Cooler from ', 'Warmest from ']) : ['', ''];
  const near = X(to) - X(from) < (wide ? 290 : 150);
  const hours = wide ? [0, 3, 6, 9, 12, 15, 18, 21, 24] : [0, 6, 12, 18, 24];
  const hour = (h) => (h === 12 ? 'Noon' : home.clock === '24' ? `${h}:00` : h % 24 ? `${h % 12} ${h < 12 ? 'AM' : 'PM'}` : wide ? 'Midnight' : '12 AM');
  const end = midnight > DAY / 2;
  return <svg ref={svg} class="day-graph" role="group" aria-label={bright ? 'Brightness through the day' : 'White tone through the day'} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
    {W > 0 && <>
      <defs><linearGradient id="day-fill" gradientUnits="userSpaceOnUse" x1={X(0)} x2={X(DAY)}>{Array.from({ length: 49 }, (_, i) => { const l = lightAt(v, sun, i * 30); return <stop key={i} offset={i / 48} stop-color={whiteLook(l.ct)} stop-opacity={0.12 + 0.68 * (l.brightness / 100) ** 0.7} />; })}</linearGradient></defs>
      <rect class="day-sun" x={X(from)} y={TOP - 14} width={X(to) - X(from)} height={base - TOP + 14} />
      <path d={`M${X(0)} ${base} L${line.join(' L')} L${X(DAY)} ${base}Z`} fill="url(#day-fill)" />
      <path class="day-line" d={`M${line.join(' L')}`} />
      <line class="day-base" x1={X(0)} x2={X(DAY)} y1={base} y2={base} />
      {hours.map((h) => <text key={h} class="day-hour" x={X(h * 60) + (h === 0 ? -10 : h === 24 ? 10 : 0)} y={H - 12} text-anchor={h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}>{hour(h)}</text>)}
      {[[from, words[0], near ? 'end' : 'middle'], [to, words[1], near ? 'start' : 'middle']].map(([t, w, anchor], i) => <g key={i}><line class="day-mark" x1={X(t)} x2={X(t)} y1={TOP - 14} y2={base} /><text x={X(t)} y={TOP - 22} text-anchor={anchor}>{w}{time(t, home)}</text></g>)}
      <line class="day-at" x1={X(at)} x2={X(at)} y1={TOP - 8} y2={base} /><circle class="day-dot" cx={X(at)} cy={Y(level(at))} r="6" fill={whiteLook(lightAt(v, sun, at).ct)} />
      <text x={spots[top][0]} y={spots[top][1] - 22} text-anchor="middle">{shown(v, sun, top, home)}</text>
      <text x={spots[bottom][0] + (end ? 14 : -14)} y={spots[bottom][1] - 22} text-anchor={end ? 'end' : 'start'}>{shown(v, sun, bottom, home)}</text>
      {Object.entries(spots).map(([key, [x, y]]) => { const [min, max] = REACH[key](v); return <g key={key} class={`day-grip ${holding === key ? 'is-held' : ''}`} data-key={key} transform={`translate(${x} ${y})`} tabIndex={0} role="slider" aria-orientation={isTime(key) ? 'horizontal' : 'vertical'} aria-label={NAMES[key]} aria-valuemin={min} aria-valuemax={max} aria-valuenow={valueOf(v, sun, key)} aria-valuetext={shown(v, sun, key, home)} onKeyDown={press(key)}>
        <circle r="24" fill="transparent" /><circle class="day-ring" r="18" /><circle class="day-knob" r="14" /><path d={isTime(key) ? 'M-3 -4 L-7 0 L-3 4 M3 -4 L7 0 L3 4' : 'M-4 -3 L0 -7 L4 -3 M-4 3 L0 7 L4 3'} /></g>; })}
    </>}
  </svg>;
}

const STEPS = { max: 5, min: 1, cool: 100, warm: 100, rise: 15, set: 15, earliest: 15 };
function Value({ name, label = name, k, v, sun, home, help, onChange, onDone, hide }) {
  const [text, setText] = useState(null);
  const now = shown(v, sun, k, home);
  const nudge = (by) => { setText(null); onChange(k, valueOf(v, sun, k) + by * STEPS[k]); onDone(); };
  const type = (t) => {
    setText(t);
    // Numbers move the curve while typing. A half-typed time would jump around, so that waits.
    const x = typed(t, k);
    if (!isTime(k) && x >= REACH[k](v)[0] && x <= REACH[k](v)[1]) onChange(k, x);
  };
  const done = () => { if (text === null) return; const x = typed(text, k); if (!Number.isNaN(x)) onChange(k, x); setText(null); onDone(); };
  const id = `day-${k}`;
  return <div class="day-value">{!hide && <label for={id}>{label}</label>}
    <div class="day-step"><button type="button" aria-label={`${name}, less`} onClick={() => nudge(-1)}>−</button>
      <input id={id} aria-label={hide ? name : undefined} inputMode={isTime(k) ? undefined : 'numeric'} autoComplete="off" value={text ?? now} onFocus={(e) => e.currentTarget.select()} onInput={(e) => type(e.currentTarget.value)} onBlur={done}
        onKeyDown={(e) => { const by = { ArrowUp: 1, ArrowDown: -1 }[e.key]; if (by) { e.preventDefault(); nudge(by); } if (e.key === 'Enter') e.currentTarget.blur(); }} />
      <button type="button" aria-label={`${name}, more`} onClick={() => nudge(1)}>+</button></div>
    {help && <p class="help">{help}</p>}</div>;
}

const away = (minutes, what) => {
  if (!minutes) return `At ${what}`;
  const n = Math.abs(minutes);
  return `${[n >= 60 && `${Math.floor(n / 60)} h`, n % 60 > 0 && `${n % 60} min`].filter(Boolean).join(' ')} ${minutes < 0 ? 'before' : 'after'} ${what}`;
};

/** Sunrise and sunset on the shortest and the longest day, which are the other way around south of the equator. */
function days(home) {
  const year = new Date().getFullYear();
  const [june, december] = [5, 11].map((m) => sunMinutes(new Date(Date.UTC(year, m, 21, 12)), home) ?? PLAIN_DAY);
  const [short, long] = december.set - december.rise < june.set - june.rise ? [december, june] : [june, december];
  return { today: sunMinutes(new Date(), home) ?? PLAIN_DAY, short, long };
}

export function NaturalPage({ id, home }) {
  const g = home.naturalLight.groups.find((x) => x.id === id);
  if (!g || !home.naturalLight.on) return <><PageHead title="Natural light" back={['#/settings/natural', 'Natural light']} /><Empty icon={SunMoon} title={g ? 'Natural light is off' : 'This group isn’t here any more'} text={g ? 'Turn it on first, and your groups are back.' : 'Someone deleted it.'}><a class="btn btn-primary" href="#/settings/natural">See your groups</a></Empty></>;
  return <GroupPage key={id} g={g} home={home} />;
}

function GroupPage({ g, home }) {
  const { home: h } = home;
  const [draft, setDraft] = useState(null); // while something is being dragged, typed or saved
  const [past, setPast] = useState([]);
  const [kind, setKind] = useState('brightness');
  const [season, setSeason] = useState('today');
  const [at, setAt] = useState(() => localTime(new Date(), h.tz).minutes);
  const [editing, setEditing] = useState(false);
  const latest = useRef(null);
  const saves = useRef(0);
  const waiting = useRef(false);
  const sun = days(h)[season];
  const saved = only(g);
  const v = draft ?? saved;
  // What was saved takes a moment to come back. Until then the graph keeps what's on the screen, instead of jumping back and forth.
  useEffect(() => { if (draft && !waiting.current && latest.current === draft && same(draft, saved)) { latest.current = null; setDraft(null); } });
  const show = (next) => { latest.current = next; setDraft(next); };
  const save = async (next) => {
    const n = ++saves.current;
    show(next);
    waiting.current = true;
    const ok = await attempt('natural.save', { id: g.id, ...next });
    if (n !== saves.current) return;
    waiting.current = false;
    if (!ok && latest.current === next) { latest.current = null; before.current = only(g); setDraft(null); }
  };
  const change = (key, x) => show(changed(latest.current ?? saved, sun, key, x));
  /** Let go, or done typing. Everything is saved right away, so the lights can be seen following along. */
  const before = useRef(saved);
  const done = () => {
    const next = latest.current;
    if (!next) return;
    if (same(next, before.current)) { if (!waiting.current) { latest.current = null; setDraft(null); } return; }
    const was = before.current;
    before.current = next;
    setPast((p) => [...p, was]);
    save(next);
  };
  const undo = () => { const last = past.at(-1); setPast(past.slice(0, -1)); before.current = last; save(last); };
  const plain = only(DEFAULTS);
  const { from, to, held } = dayOf(v, sun);
  const now = lightAt(v, sun, at);
  const field = { v, sun, home: h, onChange: change, onDone: done };
  const lights = g.deviceIds.map((x) => home.devices.find((d) => d.id === x)).filter(Boolean);
  return <div class="day-page">
    <PageHead title={g.name} text={lights.length ? count(lights.length, 'light') : 'No lights yet'} back={['#/settings/natural', 'Natural light']} icons>
      <Button icon={Undo2} aria-label="Undo" disabled={!past.length} onClick={undo}><span>Undo</span></Button>
      <Button icon={RotateCcw} aria-label="Start over" disabled={same(v, plain)} onClick={() => { show(plain); done(); }}><span>Start over</span></Button>
      <Button icon={Lightbulb} aria-label="Name and lights" onClick={() => setEditing(true)}><span>Name and lights</span></Button>
    </PageHead>
    <section class="day-picture" data-look="night"><header>
      <Choice label="What the graph shows" value={kind} options={[{ value: 'brightness', name: 'Brightness' }, { value: 'white', name: 'White tone' }]} onChange={setKind} />
      <p><i style={{ background: whiteLook(now.ct), opacity: 0.3 + 0.7 * now.brightness / 100 }} />{time(at, h)}: {Math.round(now.brightness)}%, {Math.round(now.ct / 50) * 50} K</p>
      <select aria-label="Which day to show" value={season} onChange={(e) => setSeason(e.currentTarget.value)}><option value="today">Today</option><option value="short">Shortest day</option><option value="long">Longest day</option></select></header>
      <Graph {...field} kind={kind} at={at} setAt={setAt} /></section>
    <section class="card day-values">
      {kind === 'brightness' ? <><Value {...field} k="max" name="Brightest" help="All day" /><Value {...field} k="min" name="Dimmest" help="Late at night" /></>
        : <><Value {...field} k="cool" name="Coolest" help="Around noon" /><Value {...field} k="warm" name="Warmest" help="All night" /></>}
      <Value {...field} k="rise" name={NAMES.rise} label={kind === 'brightness' ? 'Fully bright from' : 'Cooler from'} help={away(from - sun.rise, 'sunrise')} />
      <Value {...field} k="set" name={NAMES.set} label={kind === 'brightness' ? 'Dims from' : 'Warmest from'} help={held ? 'Waits for the set time' : away(to - sun.set, 'sunset')} />
      <div class="day-earliest"><Switch on={v.earliest !== null} label="The evening never starts before a set time" onChange={(on) => { change('earliest', on ? 18 * 60 : null); done(); }} /><span>{v.earliest === null ? 'Not before a set time in winter' : 'Not before'}</span>{v.earliest !== null && <Value {...field} k="earliest" name="Set time" hide />}</div>
    </section>
    {editing && <GroupSheet g={g} home={home} onClose={() => setEditing(false)} />}
  </div>;
}
