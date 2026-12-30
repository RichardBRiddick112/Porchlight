// What a device can do that sets something off, for automations and notifications: everything it reports, whatever the brand.
// The first lists have words of their own. Anything else a device says is offered as well, under the name its brand gave it.
import { UserError } from './errors.js';
import { isGarage } from './garage.js';

/** What happens, by property: [what people choose, the value it then has]. */
export const EVENTS = {
  on: [['Turns on', true], ['Turns off', false]], motion: [['Sees movement', true], ['Stops seeing movement', false]],
  person: [['Sees a person', true], ['Stops seeing a person', false]], vehicle: [['Sees a vehicle', true], ['Stops seeing a vehicle', false]], animal: [['Sees an animal', true]],
  line: [['Sees something cross the line', true]], area: [['Sees something in the area', true]], visitor: [['Rings: someone is at the door', true]], tamper: [['Is covered or moved', true]],
  contact: [['Opens', false], ['Closes', true]], locked: [['Is unlocked', false], ['Is locked', true]],
  cleaning: [['Starts cleaning', 'cleaning'], ['Is back on its dock', 'docked'], ['Needs help', 'stuck']],
  leak: [['Finds water', true]], smoke: [['Finds smoke', true]], outage: [['Sees the power go out', true], ['Sees the power come back', false]],
  playback: [['Starts playing', 'playing'], ['Is paused', 'paused']], muted: [['Is muted', true], ['Has its sound back', false]],
  press: [['Is pressed', 'single'], ['Is pressed twice', 'double'], ['Is held', 'long']], alarm: [['Raises the alarm', true], ['Stops the alarm', false]],
  online: [['Stops responding', false], ['Responds again', true]],
};
/** The same, once it happened: when it became true, and when it became false. */
const PAST = {
  on: ['turned on', 'turned off'], motion: ['saw movement', 'stopped seeing movement'], person: ['saw a person', 'stopped seeing a person'], vehicle: ['saw a vehicle', 'stopped seeing a vehicle'],
  animal: ['saw an animal', 'stopped seeing an animal'], line: ['saw something cross the line'], area: ['saw something in the area'], visitor: ['rang: someone is at the door'], tamper: ['was covered or moved'],
  contact: ['closed', 'opened'], locked: ['was locked', 'was unlocked'], leak: ['found water'], smoke: ['found smoke'], outage: ['saw the power go out', 'saw the power come back'],
  muted: ['was muted', 'got its sound back'], alarm: ['raised the alarm', 'stopped the alarm'], online: ['responds again', 'stopped responding'],
};
const NAMED = { cleaning: 'started cleaning', docked: 'is back on its dock', stuck: 'needs help', playing: 'started playing', paused: 'was paused', single: 'was pressed', double: 'was pressed twice', long: 'was held' };
/** What a yes or no is right now, for in a message. */
const NOW = {
  on: ['on', 'off'], motion: ['movement', 'no movement'], person: ['a person', 'nobody'], vehicle: ['a vehicle', 'no vehicle'], animal: ['an animal', 'no animal'], line: ['crossed', 'quiet'], area: ['something there', 'quiet'],
  visitor: ['someone rang', 'nobody'], tamper: ['covered or moved', 'fine'], contact: ['closed', 'open'], locked: ['locked', 'unlocked'], leak: ['water', 'dry'], smoke: ['smoke', 'clear'], outage: ['the power is out', 'the power is on'],
  muted: ['muted', 'not muted'], alarm: ['going off', 'quiet'], online: ['responding', 'not responding'],
};
/** Numbers: name, unit, and where to start above and below. */
const NUMBERS = {
  temperature: ['temperature', '°', 25, 17], humidity: ['humidity', '%', 65, 30], power: ['power', 'W', 100, 100], battery: ['battery', '%', 80, 20], value: ['reading', '', null, null],
  volume: ['volume', '%', 60, 10], brightness: ['brightness', '%', 80, 20], speed: ['speed', '%', 80, 20], position: ['position', '%', 50, 50],
  target: ['set temperature', '°', 24, 18], heatTo: ['heating temperature', '°', 22, 17], coolTo: ['cooling temperature', '°', 26, 22], ct: ['white tone', 'K', 4000, 3000],
};
const TEXTS = { mode: 'mode', source: 'input', app: 'app', title: 'title', artist: 'artist', soundMode: 'sound mode', text: 'message', note: 'note' };
/** Not something that happens by itself, or not something to put in words. */
const LEFT_OUT = ['color', 'colorMode', 'with', 'active'];
const RESTLESS = ['temperature', 'humidity', 'power']; // these always change, so only above and below say something

export const isDegrees = (prop) => NUMBERS[prop]?.[1] === '°';
/** "waterLevel" is "water level". */
export const propName = (prop) => NUMBERS[prop]?.[0] ?? TEXTS[prop] ?? prop.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
const capital = (t) => t.replace(/^./, (c) => c.toUpperCase());
export const unitOf = (prop, d, units) => (isDegrees(prop) ? `°${units}` : prop === 'value' ? d?.meta?.unit ?? '' : prop === 'volume' && d?.meta?.maxVolume ? '' : NUMBERS[prop]?.[1] ?? '');

/** Which of the choices this trigger is. */
export const triggerKey = (t) => (t.prop === 'position' && t.op === 'above' && t.value === 0 ? 'position:open' : t.prop === 'position' && t.op === 'is' ? 'position:closed' : t.op === 'is' && EVENTS[t.prop] ? `${t.prop}:${t.value}` : `${t.prop}:${t.op}`);

/** @returns [{ key, name, t }], everything that this device can set something off with. `t` is the part of a trigger to start with. */
export function triggersOf(d) {
  if (!d) return [];
  const out = [];
  const add = (name, prop, op, value) => { const t = { prop, op, ...(op !== 'changes' && { value }) }; out.push({ key: triggerKey(t), name, t }); };
  const has = (c) => d.caps.includes(c);
  const events = (prop) => { for (const [name, value] of EVENTS[prop]) if (prop !== 'press' || !d.meta.presses || d.meta.presses.includes(value)) add(name, prop, 'is', value); }; // not every button knows all three
  const cap = { on: 'on', playback: 'playback', locked: 'locked', cleaning: 'clean', muted: 'mute' };
  for (const prop of ['visitor', 'press', 'alarm', 'contact', 'locked', 'on', 'playback', 'cleaning', 'motion', 'person', 'vehicle', 'animal', 'line', 'area', 'tamper', 'leak', 'smoke', 'outage', 'muted']) if (cap[prop] ? has(cap[prop]) : d.state[prop] !== undefined) events(prop);
  if (d.kind === 'cover' || isGarage(d) || has('position')) { add('Opens', 'position', 'above', 0); add('Closes', 'position', 'is', 0); }
  const known = [...Object.keys(NUMBERS), ...Object.keys(TEXTS)];
  for (const prop of [...known.filter((p) => p in d.state), ...Object.keys(d.state).filter((p) => !known.includes(p))]) {
    const value = d.state[prop];
    if (EVENTS[prop] || LEFT_OUT.includes(prop) || (prop === 'position' && isGarage(d))) continue;
    const name = capital(propName(prop));
    if (typeof value === 'number') {
      const [, , above, below] = NUMBERS[prop] ?? [];
      if (prop === 'temperature') { add('Gets warmer than', prop, 'above', above); add('Gets colder than', prop, 'below', below); continue; }
      for (const [op, start] of [['above', above], ['below', below]]) add(prop === 'value' ? `Goes ${op}` : `${name} goes ${op}`, prop, op, start ?? value);
      if (!RESTLESS.includes(prop)) add(`${name} changes`, prop, 'changes');
    } else if (typeof value === 'string' || (value === null && (TEXTS[prop] || has(prop)))) {
      add(`${name} becomes`, prop, 'is', optionsFor(d, prop)?.[0]?.[0] ?? value ?? '');
      add(`${name} changes`, prop, 'changes');
    } else if (typeof value === 'boolean') {
      add(`${name}: yes`, prop, 'is', true);
      out.at(-1).key = `${prop}:true`;
      add(`${name}: no`, prop, 'is', false);
      out.at(-1).key = `${prop}:false`;
    }
  }
  events('online');
  return out;
}
/** For a property with a fixed set of values: [value, name]. Null when people type it themselves. */
export function optionsFor(d, prop) {
  if (prop === 'source' && d?.meta?.sources?.length) return d.meta.sources.map((s) => [s.id, s.name]);
  if (prop === 'mode' && d?.meta?.modes?.length) return d.meta.modes.map((m) => [m, capital(String(m).replace(/_/g, ' '))]);
  return null;
}
/** The key of a trigger among the choices of this device. A yes or no with a name of its own has one for each. */
export const choiceOf = (t) => (t.op === 'is' && typeof t.value === 'boolean' ? `${t.prop}:${t.value}` : triggerKey(t));

/** The value as people say it: "72°F", "20%", "Netflix", "open". */
export function valueWords(prop, value, d, home) {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return (NOW[prop] ?? ['yes', 'no'])[value ? 0 : 1];
  if (typeof value === 'number') {
    const n = isDegrees(prop) && home.units === 'F' ? value * 9 / 5 + 32 : value;
    const unit = unitOf(prop, d, home.units);
    const shown = prop === 'value' ? n : isDegrees(prop) ? Math.round(home.units === 'F' ? n : n * 2) / (home.units === 'F' ? 1 : 2) : Math.round(n);
    return `${shown}${unit && !/^[%°]/.test(unit) ? ' ' : ''}${unit}`;
  }
  if (typeof value !== 'string') return '';
  return { cleaning: { cleaning: 'cleaning', docked: 'on its dock', stuck: 'needs help' }[value], press: { single: 'pressed', double: 'pressed twice', long: 'held' }[value], source: optionsFor(d, 'source')?.find(([id]) => id === value)?.[1], mode: capital(value.replace(/_/g, ' ')) }[prop] ?? value;
}

/** "the battery goes below 20%", after "When Front door lock:" and the like. */
export function deviceTriggerWords(t, d, home) {
  const name = d?.name ?? 'a removed device';
  const event = t.op === 'is' && EVENTS[t.prop]?.find((e) => e[1] === t.value)?.[0].toLowerCase();
  const key = triggerKey(t);
  const long = t.minutes ? ` and stays that way for ${t.minutes} ${t.minutes === 1 ? 'minute' : 'minutes'}` : '';
  if (event) return `When ${name} ${event}${long}`;
  if (key === 'position:open' || key === 'position:closed') return `When ${name} ${key === 'position:open' ? 'opens' : 'closes'}${long}`;
  const value = valueWords(t.prop, t.value, d, home) || '…';
  if (t.prop === 'value' && t.op !== 'changes') return `When ${name} goes ${t.op} ${value}${long}`;
  return `When ${name} ${propName(t.prop)} ${t.op === 'changes' ? 'changes' : t.op === 'is' ? `becomes “${value}”` : `goes ${t.op} ${value}`}${long}`;
}

/** What happened, after the name of the device: "opened", "went above 25°C". @param now what it said at that moment */
export function pastWords(t, d, home, now) {
  const key = triggerKey(t);
  if (key === 'position:open') return 'opened';
  if (key === 'position:closed') return 'closed';
  if (t.op === 'is' && typeof t.value === 'boolean' && PAST[t.prop]?.[t.value ? 0 : 1]) return PAST[t.prop][t.value ? 0 : 1];
  if (t.op === 'is' && EVENTS[t.prop] && NAMED[t.value]) return NAMED[t.value];
  if (t.op === 'above' || t.op === 'below') return `${['temperature', 'value', 'humidity', 'power'].includes(t.prop) ? '' : `${propName(t.prop)} `}went ${t.op} ${valueWords(t.prop, t.value, d, home)}`;
  const value = valueWords(t.prop, t.op === 'is' ? t.value : now, d, home);
  return `${propName(t.prop)} changed${value ? ` to ${value}` : ''}`;
}

/** Whether this is the case now. Text is compared the way people type it. */
export function matches(t, state) {
  const value = state[t.prop];
  if (value === undefined || value === null) return false;
  if (t.op === 'above') return value > t.value;
  if (t.op === 'below') return value < t.value;
  if (typeof t.value === 'boolean') return Boolean(value) === t.value;
  if (typeof t.value === 'string' && typeof value === 'string') return value.trim().toLowerCase() === t.value.trim().toLowerCase();
  return value === t.value;
}

/** The part of a trigger that's about a device, checked. A brand may report anything, so any plain name will do. */
export function cleanDeviceTrigger(d, t) {
  const wrong = () => new UserError('Please choose what should happen.');
  if (typeof t.prop !== 'string' || !/^[a-z][\w]{0,40}$/i.test(t.prop) || t.prop in {} || LEFT_OUT.includes(t.prop)) throw wrong();
  const minutes = Number(t.minutes ?? 0);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 1440) throw new UserError('Minutes should be between 0 and 1440.');
  const base = { type: 'device', deviceId: d.id, prop: t.prop, op: t.op };
  if (t.op === 'changes') return { ...base, minutes: 0 };
  if (t.op === 'above' || t.op === 'below') {
    const value = Number(t.value);
    const [min, max] = NUMBERS[t.prop] && !['value', 'power', 'ct'].includes(t.prop) ? [-50, 150] : [-1e9, 1e9];
    if (t.value === '' || t.value === null || !Number.isFinite(value) || value < min || value > max) throw new UserError(`The number should be between ${min} and ${max}.`);
    return { ...base, value, minutes };
  }
  if (t.op !== 'is' || !['string', 'number', 'boolean'].includes(typeof t.value)) throw wrong();
  const value = typeof t.value === 'string' ? t.value.trim().slice(0, 100) : t.value;
  if (value === '') throw new UserError(`Please fill in what the ${propName(t.prop)} should become.`);
  return { ...base, value, minutes };
}
