// Everything a device can say in words, whatever its brand, and lines of text that mix those with someone's own words.
// A line is saved as a list: 'Now: ' is text, and { deviceId, key } is a value that keeps itself up to date.
import { READINGS } from './page-choices.js';
import { CLEANING, colorName, isOn, nearestStep, status, temp } from './words.js';

const percent = (v) => `${Math.round(v)}%`;
const named = (list, id) => list?.find((x) => x.id === id)?.name;
const has = (d, cap) => d.caps.includes(cap);
const capital = (t) => String(t).replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** key: [name, whether this device has it, how to say it]. An empty text means that there's nothing to say right now. */
const VALUES = {
  status: ['What it’s doing', () => true, (d, home) => status(d, home)],
  title: ['Song or title', (d) => has(d, 'playback') || 'title' in d.state, (d) => d.state.title ?? ''],
  artist: ['Artist', (d) => 'artist' in d.state, (d) => d.state.artist ?? ''],
  app: ['App', (d) => 'app' in d.state, (d) => d.state.app ?? ''],
  source: ['Input or app', (d) => has(d, 'source'), (d) => (d.state.on === false ? '' : named(d.meta.sources, d.state.source) ?? '')],
  soundMode: ['Sound mode', (d) => 'soundMode' in d.state, (d) => (d.state.on === false ? '' : d.state.soundMode ?? '')],
  volume: ['Volume', (d) => has(d, 'volume'), (d) => (d.state.muted ? 'Muted' : d.state.volume == null ? '' : d.meta.maxVolume ? String(Math.round(d.state.volume)) : percent(d.state.volume))],
  playback: ['Playing or paused', (d) => has(d, 'playback'), (d) => ({ playing: 'Playing', paused: 'Paused', idle: 'Stopped' }[d.state.playback] ?? '')],
  on: ['On or off', (d) => has(d, 'on'), (d) => (isOn(d) ? 'On' : 'Off')],
  brightness: ['Brightness', (d) => has(d, 'brightness'), (d) => (isOn(d) && d.state.brightness != null ? percent(d.state.brightness) : 'Off')],
  speed: ['Speed', (d) => has(d, 'speed'), (d) => (isOn(d) && d.state.speed ? nearestStep(d.state.speed, d.meta.speeds).name : 'Off')],
  target: ['Set to', (d) => has(d, 'target'), (d, home) => (d.state.target == null ? (d.state.heatTo == null || d.state.coolTo == null ? '' : `${temp(d.state.heatTo, home.units)} to ${temp(d.state.coolTo, home.units)}`) : temp(d.state.target, home.units))],
  mode: ['Mode', (d) => 'mode' in d.state, (d) => capital(d.state.mode ?? '')],
  note: ['Note', (d) => 'note' in d.state, (d) => d.state.note ?? ''],
  active: ['What’s chosen', (d) => Array.isArray(d.state.active), (d) => d.state.active.map((id) => named(d.meta.extraKeys, id)).filter(Boolean).join(', ')],
  cleaning: ['Cleaning or not', (d) => 'cleaning' in d.state, (d) => CLEANING[d.state.cleaning] ?? ''],
  position: ['How far open', (d) => 'position' in d.state && !d.meta.garage, (d) => (d.state.position == null ? '' : percent(d.state.position))],
};
/** Shown another way, or not something to read. */
const HIDDEN = ['muted', 'locked', 'color', 'ct', 'colorMode', 'with', 'heatTo', 'coolTo', 'press'];
/** What a brand reports under a name of its own, such as "waterLevel", can be shown too. */
const isOther = (d, key) => !VALUES[key] && !READINGS[key] && !HIDDEN.includes(key) && ['string', 'number'].includes(typeof d.state[key]);

const nameOf = (key) => VALUES[key]?.[0] ?? READINGS[key]?.[0] ?? capital(key.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());

export function valueOf(d, key, home) {
  if (!d) return '';
  if (!d.online) return key === 'status' ? 'Not responding' : '';
  if (VALUES[key]) return VALUES[key][2](d, home);
  const v = d.state[key];
  return v == null ? '' : READINGS[key] ? READINGS[key][1](v, home, d) : String(v);
}

/** @returns [{ key, name, now }], what a device can say */
export const valuesFor = (d, home) => [
  ...Object.keys(VALUES).filter((k) => VALUES[k][1](d)),
  ...Object.keys(READINGS).filter((k) => d.state[k] != null),
  ...Object.keys(d.state).filter((k) => isOther(d, k)),
].map((key) => ({ key, name: nameOf(key), now: valueOf(d, key, home) }));

/** Everything in a device's state, also what other lists leave out because a screen shows it another way. */
const MORE = {
  muted: ['Sound off', (d) => has(d, 'mute'), (v) => (v ? 'Yes' : 'No')],
  locked: ['Locked', (d) => has(d, 'locked'), (v) => (v ? 'Yes' : 'No')],
  heatTo: ['Heat to', (d) => has(d, 'range'), (v, d, home) => temp(v, home.units)],
  coolTo: ['Cool to', (d) => has(d, 'range'), (v, d, home) => temp(v, home.units)],
  color: ['Color', (d) => has(d, 'color'), (v) => capital(colorName(v))],
  ct: ['Kind of white', (d) => has(d, 'ct'), (v) => `${Math.round(v)} K`],
  colorMode: ['Shows a color or white', () => false, (v) => (v === 'color' ? 'Color' : 'White')],
  with: ['Playing together with', (d) => has(d, 'group'), (v, d) => [v].flat().map((id) => named(d.meta.partners, id) ?? id).join(', ')],
};
const plain = (v) => (v == null ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'object' ? JSON.stringify(v) : String(v));
export function everyValue(d, home) {
  const list = valuesFor(d, home);
  const add = (key) => { if (!list.some((v) => v.key === key)) list.push({ key, name: MORE[key]?.[0] ?? nameOf(key), now: !d.online || d.state[key] == null ? '' : MORE[key] ? MORE[key][2](d.state[key], d, home) : READINGS[key] || VALUES[key] ? valueOf(d, key, home) : plain(d.state[key]) }); };
  Object.keys(MORE).filter((k) => MORE[k][1](d)).forEach(add);
  Object.keys(d.state).forEach(add);
  return list;
}

/** The line as it reads now. When none of its values has anything to say, neither has the line: "Playing" by itself is no use. */
export function say(parts, home) {
  let live = 0;
  let said = 0;
  const text = (parts ?? []).map((p) => {
    if (typeof p === 'string') return p;
    live += 1;
    const v = valueOf(home.devices.find((d) => d.id === p.deviceId), p.key, home.home);
    if (v) said += 1;
    return v;
  }).join('');
  return live && !said ? '' : text.trim();
}

// ---- typing a line -------------------------------------------------------
// While someone types, a value is written as [Kitchen speaker: Song or title].

const tidy = (t) => t.replace(/[[\]]/g, '');
/** Finds the label of each value and the other way around, also when two devices have the same name. */
export function labels(home, parts = []) {
  const byLabel = new Map();
  const byValue = new Map();
  const add = (d, key) => {
    const id = JSON.stringify([d.id, key]);
    if (byValue.has(id)) return;
    let label = `${tidy(d.name)}: ${tidy(nameOf(key))}`;
    for (let n = 2; byLabel.has(label); n++) label = `${tidy(d.name)} ${n}: ${tidy(nameOf(key))}`;
    byLabel.set(label, { deviceId: d.id, key });
    byValue.set(id, label);
  };
  for (const d of home.devices) for (const { key } of valuesFor(d, home.home)) add(d, key);
  // A value that's in the line already stays, even if the device doesn't report it at the moment.
  for (const p of parts) { const d = typeof p === 'object' && home.devices.find((x) => x.id === p.deviceId); if (d) add(d, p.key); }
  return {
    write: (list) => (list ?? []).map((p) => { if (typeof p === 'string') return p; const l = byValue.get(JSON.stringify([p.deviceId, p.key])); return l ? `[${l}]` : ''; }).join(''),
    read: (text) => text.split(/(\[[^[\]]+\])/).map((t) => (/^\[.+\]$/.test(t) && byLabel.get(t.slice(1, -1))) || t).filter(Boolean),
  };
}
