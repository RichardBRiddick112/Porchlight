// Choosing when something happens, for automations and notifications: a time, the sun, a device, the weather or a calendar.
import { CalendarDays, Clock, CloudSun, PersonStanding, Sunset } from 'lucide-preact';
import { choiceOf, EVENTS, isDegrees, optionsFor, propName, triggersOf, unitOf } from '../../server/core/triggers.js';
import { Choice, Field } from './ui.jsx';
import { beforeWords, DAYS, fromUnit, toUnit } from './words.js';

export const Select = ({ value, onChange, options, label }) => (
  <select aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)}>
    {!options.some(([v]) => v === value) && <option value="" disabled>{label}</option>}
    {options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}
  </select>
);

export const byRoom = (home, devices) => devices.map((d) => { const room = home.rooms.find((r) => r.id === d.roomId)?.name; return [d.id, room && !d.name.toLowerCase().includes(room.toLowerCase()) ? `${d.name} (${room})` : d.name]; });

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

/** Which device, what it does, and for how long. */
function DeviceDoes({ t, set, home }) {
  const { units } = home.home;
  const device = home.devices.find((d) => d.id === t.deviceId);
  const choices = triggersOf(device);
  const key = t.prop && choiceOf(t);
  // What was chosen stays, also when the device doesn't report it at the moment.
  if (device && key && !choices.some((c) => c.key === key)) choices.push({ key, name: `${propName(t.prop)} ${t.op === 'changes' ? 'changes' : t.op === 'is' ? 'becomes' : `goes ${t.op}`}`.replace(/^./, (c) => c.toUpperCase()), t: { prop: t.prop, op: t.op, value: t.value } });
  const pick = (d, choice) => set({ type: 'device', deviceId: d.id, minutes: 0, ...choice.t });
  const number = t.op === 'above' || t.op === 'below';
  const opens = key === 'position:open' || key === 'position:closed';
  const words = t.op === 'is' && !opens && typeof t.value === 'string' && !EVENTS[t.prop];
  const options = words && optionsFor(device, t.prop);
  return <div class="sentence">
    <Select label="Choose a device" value={t.deviceId} options={byRoom(home, home.devices.filter((d) => !d.hidden || d.id === t.deviceId))} onChange={(id) => { const d = home.devices.find((x) => x.id === id); pick(d, triggersOf(d)[0]); }} />
    {device && <Select label="What happens" value={key} options={choices.map((c) => [c.key, c.name])} onChange={(k) => pick(device, choices.find((c) => c.key === k))} />}
    {device && number && !opens && <span class="number"><input type="number" aria-label="Number" step="any" value={isDegrees(t.prop) ? Math.round(toUnit(t.value, units) * 10) / 10 : t.value} onChange={(e) => { const v = Number(e.currentTarget.value); set({ ...t, value: isDegrees(t.prop) ? fromUnit(v, units) : v }); }} />{unitOf(t.prop, device, units)}</span>}
    {device && options && <Select label="Which one" value={t.value} options={options} onChange={(value) => set({ ...t, value })} />}
    {device && words && !options && <input type="text" class="becomes" aria-label="What it becomes" value={t.value} maxLength={100} placeholder="Type it as the device says it" required onInput={(e) => set({ ...t, value: e.currentTarget.value })} />}
    {device && t.op !== 'changes' && !['leak', 'smoke', 'visitor', 'press', 'alarm'].includes(t.prop) && <Select label="How long for" value={String(t.minutes)} onChange={(v) => set({ ...t, minutes: Number(v) })} options={[...new Set([0, 1, 2, 5, 10, 15, 30, 60, t.minutes])].sort((a, b) => a - b).map((n) => [String(n), n ? `and stays that way for ${n} min` : 'right away'])} />}
  </div>;
}

/** @param deviceFirst for notifications, which are nearly always about a device */
export function When({ t, set, home, deviceFirst }) {
  const hasTown = home.home.lat !== null;
  const kinds = [{ value: 'time', name: 'A time', icon: Clock }, { value: 'sunset', name: 'Sun', icon: Sunset }];
  const device = { value: 'device', name: 'A device', icon: PersonStanding };
  return <>
    <Choice label="When" value={t.type === 'sunrise' ? 'sunset' : t.type} options={[...(deviceFirst ? [device, ...kinds] : [...kinds, device]), ...(home.weather || t.type === 'weather' ? [{ value: 'weather', name: 'Weather', icon: CloudSun }] : []), ...(home.calendar.any || t.type === 'event' ? [{ value: 'event', name: 'Calendar', icon: CalendarDays }] : [])]}
      onChange={(type) => set(type === 'time' ? { type, at: '18:00', days: [] } : type === 'sunset' ? { type, offset: 0, days: [] } : type === 'weather' ? { type, event: 'rain', value: 3 } : type === 'event' ? { type, edge: 'start', before: 30, words: '' } : { type, deviceId: '', minutes: 0 })} />
    {t.type === 'weather' && <Weather t={t} set={set} home={home} />}
    {t.type === 'event' && <Event t={t} set={set} home={home} />}
    {t.type === 'time' && <><Field label="Time" type="time" value={t.at} onInput={(e) => set({ ...t, at: e.currentTarget.value })} required /><Days days={t.days} onChange={(days) => set({ ...t, days })} /></>}
    {(t.type === 'sunset' || t.type === 'sunrise') && <>
      {!hasTown && <p class="notice">Set your town first, in <a href="#/settings/home">Settings, Home</a>, so the app knows when the sun sets.</p>}
      <div class="sentence"><Select label="How long" value={String(t.offset)} onChange={(v) => set({ ...t, offset: Number(v) })} options={[-60, -30, -15, 0, 15, 30, 60].concat([-60, -30, -15, 0, 15, 30, 60].includes(t.offset) ? [] : [t.offset]).sort((a, b) => a - b).map((n) => [String(n), n === 0 ? 'At' : `${Math.abs(n)} minutes ${n < 0 ? 'before' : 'after'}`])} />
        <Select label="Sunrise or sunset" value={t.type} onChange={(type) => set({ ...t, type })} options={[['sunset', 'sunset'], ['sunrise', 'sunrise']]} /></div>
      <Days days={t.days} onChange={(days) => set({ ...t, days })} /></>}
    {t.type === 'device' && <DeviceDoes t={t} set={set} home={home} />}
  </>;
}

/** But only at some times. */
export function OnlyWhen({ c, set, home }) {
  return <><Choice label="But only" value={c.type} options={[{ value: 'always', name: 'Always' }, { value: 'dark', name: 'If it’s dark' }, { value: 'light', name: 'If it’s light' }, { value: 'between', name: 'Between times' }, ...(home.weather || c.type === 'dry' ? [{ value: 'dry', name: 'If it stays dry' }] : [])]} onChange={(type) => set(type === 'between' ? { type, from: '08:00', to: '22:00' } : type === 'dry' ? { type, hours: 12 } : { type })} />
    {c.type === 'dry' && <p class="help">It’s skipped when rain or snow is expected in the next 12 hours. If the weather isn’t known, it does run.</p>}
    {c.type === 'between' && <div class="two"><Field label="From" type="time" value={c.from} onInput={(e) => set({ ...c, from: e.currentTarget.value })} required /><Field label="Until" type="time" value={c.to} onInput={(e) => set({ ...c, to: e.currentTarget.value })} required /></div>}</>;
}
