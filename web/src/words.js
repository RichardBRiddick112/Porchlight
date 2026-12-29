// Turns states and rules into the plain sentences people read.
import { isGarage } from '../../server/core/garage.js';
import { weatherWords } from '../../server/core/weather.js';
import { zoneOf } from '../../server/core/equipment-zones.js';
import { isShared } from '../../server/core/pages.js';

/** Where a device belongs. */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const placeName = (home, d) => home.rooms.find((r) => r.id === d.roomId)?.name ?? (isShared(home, d) ? zoneOf(home, d)?.name ?? (d.rooms ? 'Shared by some rooms' : 'Shared by all rooms') : 'No room yet');
/** A heading for devices that aren't in any room. */
export function looseName(home, devices) {
  if (!devices.length || !devices.every((d) => isShared(home, d))) return 'Not in a room yet';
  const places = new Set(devices.map((d) => placeName(home, d)));
  return places.size === 1 ? [...places][0] : 'Shared equipment';
}
/** Which rooms can use a shared device. */
export function servesWords(home, d) {
  if (!d.rooms) return 'Every room can use it';
  const names = home.rooms.filter((r) => d.rooms.includes(r.id)).map((r) => r.name);
  return names.length ? `For ${new Intl.ListFormat('en').format(names)}` : 'No room can use it yet';
}

export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const KIND_NAMES = { vacuum: 'Robot vacuum', light: 'Light', scenes: 'Lighting scenes', switch: 'Plug or switch', fan: 'Fan', tv: 'TV', receiver: 'AV receiver', media: 'Speaker', cover: 'Blinds', lock: 'Lock', climate: 'Thermostat', garage: 'Garage door', sensor: 'Sensor', camera: 'Camera' };

export const toUnit = (c, units) => (units === 'F' ? c * 9 / 5 + 32 : c);
export const fromUnit = (v, units) => (units === 'F' ? (v - 32) * 5 / 9 : v);
export const temp = (c, units) => `${Math.round(toUnit(c, units) * (units === 'F' ? 1 : 2)) / (units === 'F' ? 1 : 2)}°`;

/** What a thermostat is set to: one temperature, or two when it both heats and cools. */
export function aim(d, units) {
  const s = d.state;
  if (d.caps.includes('range') && s.mode === 'auto' && s.heatTo != null && s.coolTo != null) return `${temp(s.heatTo, units).slice(0, -1)}–${temp(s.coolTo, units)}`;
  return s.target == null ? '' : temp(s.target, units);
}

export function clock(value, home) {
  const [h, m] = typeof value === 'string' ? value.split(':').map(Number)
    : new Intl.DateTimeFormat('en-US', { timeZone: home.tz, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(value).split(':').map(Number);
  if (home.clock === '24') return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** "Watch Apple TV" becomes "Apple TV", and "Listen to music" becomes "music". */
export const shortActivity = (name) => name.replace(/^(watch|play|listen to|see)( an?| the)? (?=\S)/i, '');
export const localHour = (home) => Number(new Intl.DateTimeFormat('en-US', { timeZone: home.tz, hourCycle: 'h23', hour: '2-digit' }).format(new Date()));

export function ago(at, home) {
  const s = (Date.now() - at) / 1000;
  if (s < 60) return 'Just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: home.tz }).format(d);
  if (day(at) === day(Date.now())) return clock(at, home);
  if (day(at) === day(Date.now() - 86400000)) return `Yesterday, ${clock(at, home)}`;
  return `${new Intl.DateTimeFormat('en-US', { timeZone: home.tz, month: 'short', day: 'numeric' }).format(at)}, ${clock(at, home)}`;
}

/** Where a device is listed. The light on a ceiling fan can sit with the fans instead of the lights. Scenes made for the lights are next to them, but aren't lights. */
export const listedAs = (d) => (isGarage(d) ? 'garage' : d.meta.scenes ? 'scenes' : d.kind === 'light' && d.section === 'fans' ? 'fan' : d.kind);
export const isOn = (d) => (d.kind === 'vacuum' ? d.state.cleaning === 'cleaning' : d.kind === 'media' && !d.caps.includes('on') ? d.state.playback === 'playing' : Boolean(d.state.on));

/** What a camera can notice, most telling first. */
const SEEN = [['tamper', 'Covered or moved'], ['visitor', 'Someone rang'], ['person', 'Sees a person'], ['vehicle', 'Sees a vehicle'], ['animal', 'Sees an animal'], ['area', 'Something in the area'], ['line', 'Line crossed'], ['motion', 'Movement now']];

/** A number the way its maker writes it, such as "612 ppm". */
export const withUnit = (v, unit = '') => `${v}${unit && !/^[%°]/.test(unit) ? ' ' : ''}${unit}`;

/** What a robot vacuum is doing. */
export const CLEANING = { cleaning: 'Cleaning', paused: 'Paused', returning: 'Going back to its dock', docked: 'On its dock', stopped: 'Stopped', stuck: 'Needs help' };

/** One short line about how a device is doing. */
export function status(d, home) {
  const s = d.state;
  if (!d.online) return 'Not responding';
  if (d.kind === 'sensor') {
    const bits = [];
    if (s.motion !== undefined) bits.push(s.motion ? 'Movement now' : 'No movement');
    if (s.contact !== undefined) bits.push(s.contact ? 'Closed' : 'Open');
    if (s.leak !== undefined) bits.push(s.leak ? 'Water detected' : 'Dry');
    if (s.smoke !== undefined) bits.push(s.smoke ? 'Smoke detected' : 'All clear');
    if (s.outage !== undefined) bits.push(s.outage ? 'Power is out' : 'Power is on');
    if (s.temperature !== undefined) bits.push(temp(s.temperature, home.units));
    if (s.humidity !== undefined) bits.push(`${Math.round(s.humidity)}% humidity`);
    if (s.power !== undefined) bits.push(`${Math.round(s.power)} W`);
    if (s.value !== undefined) bits.push(withUnit(s.value, d.meta.unit));
    if (s.text) bits.push(s.text);
    return bits.join(', ') || 'Waiting for a reading';
  }
  if (d.kind === 'camera') return SEEN.find(([k]) => s[k])?.[1] ?? 'Live';
  if (d.kind === 'lock') return s.locked === undefined ? 'Waiting for a reading' : s.locked ? 'Locked' : 'Unlocked';
  if (d.kind === 'cover' || (isGarage(d) && s.position != null)) return s.position == null ? 'Ready' : s.position === 0 ? 'Closed' : s.position === 100 ? 'Open' : `${s.position}% open`;
  if (d.kind === 'vacuum') return [CLEANING[s.cleaning] ?? 'Ready', s.cleaning === 'cleaning' || s.cleaning === 'stuck' ? s.text : ''].filter(Boolean).join(', ');
  if (d.kind === 'climate') return s.temperature === undefined ? (s.mode ?? 'Ready') : `${temp(s.temperature, home.units)} now${s.note ? `, ${s.note}` : ''}`;
  if (['tv', 'media', 'receiver'].includes(d.kind)) {
    if (d.caps.includes('on') && !s.on) return 'Off';
    if (s.title) return s.artist ? `${s.title}, ${s.artist}` : s.title;
    const source = d.meta.sources?.find((x) => x.id === s.source)?.name ?? s.app;
    return source || { playing: 'Playing', paused: 'Paused' }[s.playback] || (d.caps.includes('on') ? 'On' : d.meta.assumed ? 'Ready' : 'Not playing');
  }
  if (d.kind === 'switch' && !d.caps.includes('on') && d.meta.extraKeys) return s.value !== undefined ? withUnit(s.value, d.meta.unit) : d.meta.extraKeys.find((k) => s.active?.includes(k.id))?.name ?? 'Ready';
  if (!s.on) return 'Off';
  if (d.kind === 'light' && s.brightness && d.caps.includes('brightness')) return `On, ${s.brightness}%`;
  if (d.kind === 'fan' && s.speed && d.caps.includes('speed')) return speedName(s.speed, d.meta.speeds);
  if (s.power > 1) return `On, using ${Math.round(s.power)} W`;
  return 'On';
}

export function speedSteps(speeds) {
  const n = speeds >= 2 && speeds <= 6 ? speeds : 3;
  const names = { 2: ['Low', 'High'], 3: ['Low', 'Medium', 'High'], 4: ['Low', 'Medium', 'High', 'Max'] }[n] ?? Array.from({ length: n }, (_, i) => String(i + 1));
  return names.map((name, i) => ({ name, value: Math.round((i + 1) / n * 100) }));
}
export const nearestStep = (value, speeds) => speedSteps(speeds).reduce((a, b) => (Math.abs(b.value - value) < Math.abs(a.value - value) ? b : a));
const speedName = (value, speeds) => (Number.isNaN(Number(nearestStep(value, speeds).name)) ? nearestStep(value, speeds).name : `Speed ${nearestStep(value, speeds).name}`);

export function colorName({ h, s }) {
  if (s < 12) return 'white';
  return [[15, 'red'], [40, 'orange'], [68, 'yellow'], [160, 'green'], [190, 'teal'], [220, 'sky blue'], [250, 'blue'], [290, 'purple'], [340, 'pink'], [361, 'red']].find(([max]) => h < max)[1];
}

/** Some devices only have a few of the usual buttons, such as one that was taught them from its remote. */
export const canPress = (d, ...keys) => d.caps.includes('keys') && (!d.meta.keys || keys.some((k) => d.meta.keys.includes(k)));
/** Something with a volume of its own. */
export const isLoud = (d) => d.caps.includes('volume') || canPress(d, 'volumeUp', 'volumeDown');
export const ARROWS = ['up', 'down', 'left', 'right', 'select'];
export const KEY_NAMES = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'OK', back: 'Back', home: 'Home', volumeUp: 'Volume up', volumeDown: 'Volume down', mute: 'Mute', channelUp: 'Channel up', channelDown: 'Channel down' };

/** The buttons to move through what's playing, which brands list under their own ids: { back, ahead, seconds }. */
export function windKeys(d) {
  const find = (name) => d.meta.extraKeys?.find((k) => name.test(k.name));
  const [rewind, forward] = [find(/^rewind$/i), find(/^fast forward$/i)];
  if (rewind || forward) return { back: rewind, ahead: forward };
  return { back: find(/^(skip|jump) back/i), ahead: find(/^(skip|jump) ahead/i), seconds: true };
}

/** The buttons of the number pad, or null when a device doesn't have all ten: { digits, dash, enter }. It's on a page next to the arrows. */
export function numberKeys(d) {
  if (!canPress(d, ...ARROWS)) return null;
  const find = (name) => d.meta.extraKeys?.find((k) => name.test(k.name));
  const digits = Array.from({ length: 10 }, (_, n) => find(new RegExp(`^(number )?${n}$`, 'i')));
  return digits.every(Boolean) ? { digits, dash: find(/^(dash|-)$/i), enter: find(/^enter$/i) } : null;
}

/** A device's buttons without a place of their own on the remote. */
export function otherKeys(d) {
  const { back, ahead } = windKeys(d);
  const pad = numberKeys(d);
  const placed = [back, ahead, ...(pad ? [...pad.digits, pad.dash, pad.enter] : [])];
  return (d.meta.extraKeys ?? []).filter((k) => !placed.includes(k) && !(d.meta.toggle && ['playPause', 'previous', 'next'].includes(k.id)));
}

// What people reach for most comes first. Numbers, and what the volume and inputs already do, come last.
const HANDY = [/guide/i, /^menu$/i, /^settings menu$/i, /^info$/i, /^options/i, /^exit$/i, /^search$/i, /caption|subtitle/i, /^control center$/i, /replay/i, /^stop$/i];
const RARELY = /^(number )?\d$|^volume|^enter$|^hdmi|^sound mode/i;
const SHORT = { 'TV guide': 'Guide', 'Settings menu': 'Menu', 'Instant replay': 'Replay' };
/** What to write on a button that does this: "Sound mode: Movie" is just "Movie". */
export const shortName = (name) => (SHORT[name] ?? name.replace(/^(sound mode|mode|speed|input): |^(switch to|press) |^number (?=\d$)/i, '').replace(/ \(.*\)$|…$/g, '')).replace(/^./, (c) => c.toUpperCase()).slice(0, 20).trim();
/** A device's other buttons, the handiest first, each with a label that fits in a row. */
export function handyFirst(keys) {
  const rank = (k) => { const at = HANDY.findIndex((r) => r.test(k.name)); return at >= 0 ? at : RARELY.test(k.name) ? HANDY.length + 1 : HANDY.length; };
  return keys.toSorted((a, b) => rank(a) - rank(b)).map((k) => ({ ...k, short: shortName(k.name) }));
}

const SPACE = 8; // between two buttons
export const ARROW = 40; // on each side when there's more than one page
/**
 * Divides the buttons above the arrows into pages of a few lines, so that every name fits whole.
 * @returns a list of pages, each a list of lines, each a list of positions in `names`
 */
export function buttonPages(names, { width, lines }) {
  const small = width < 330; // matches the smaller buttons in the styles
  const wide = (name) => name.length * (small ? 7.2 : 8) + (small ? 22 : 34);
  const fill = (room) => {
    const rows = [];
    let left = 0;
    names.forEach((name, n) => {
      const w = wide(name);
      if (rows.length && w + SPACE <= left) { rows.at(-1).push(n); left -= w + SPACE; } else { rows.push([n]); left = room - w; }
    });
    return rows;
  };
  const whole = fill(width);
  if (whole.length <= lines) return whole.length ? [whole] : [];
  const rows = fill(width - 2 * (ARROW + SPACE));
  return Array.from({ length: Math.ceil(rows.length / lines) }, (_, p) => rows.slice(p * lines, (p + 1) * lines));
}

/** "turn on Corner lamp at 60%" */
export function setWords(d, set, home) {
  const name = d?.name ?? 'a removed device';
  if ('locked' in set) return `${set.locked ? 'lock' : 'unlock'} ${name}`;
  if (set.clean) return { start: `start cleaning with ${name}`, pause: `pause ${name}`, dock: `send ${name} back to its dock` }[set.clean];
  if (set.move) return `${set.move} ${name}`;
  if ('position' in set) return set.position === 0 ? `close ${name}` : set.position === 100 ? `open ${name}` : `open ${name} to ${set.position}%`;
  if ('target' in set) return `set ${name} to ${temp(set.target, home.units)}`;
  if ('heatTo' in set || 'coolTo' in set) return `set ${name} to ${[set.heatTo, set.coolTo].filter((x) => x !== undefined).map((x) => temp(x, home.units)).join('–')}`;
  if (set.mode) return `set ${name} to ${set.mode}`;
  if (set.on === false) return `turn off ${name}`;
  if (set.playback) return `${{ next: 'skip ahead on', previous: 'skip back on' }[set.playback] ?? set.playback} ${name}`;
  if (set.source) { const s = d?.meta?.sources?.find((x) => x.id === set.source)?.name ?? 'an app or input'; return d?.meta?.music ? `play ${s} on ${name}` : d?.meta?.box ? `open ${s} on ${name}` : `switch ${name} to ${s}`; }
if (set.with) { const names = set.with.map((id) => d?.meta?.partners?.find((p) => p.id === id)?.name ?? 'a removed speaker'); return names.length ? `play ${name} together with ${names.join(', ')}` : `play ${name} by itself`; }
  if (set.key) return `press ${d?.meta?.extraKeys?.find((k) => k.id === set.key)?.name ?? KEY_NAMES[set.key] ?? set.key} on ${name}`;
  if ('raw' in set) return `send “${set.raw}” to ${name}`;
  if ('muted' in set) return set.muted ? `mute ${name}` : `turn the sound back on for ${name}`;
  if ('volume' in set && !('on' in set)) return `set ${name} volume to ${set.volume}${d?.meta?.maxVolume ? '' : '%'}`;
  const extra = [set.brightness && `at ${set.brightness}%`, set.speed && `on ${speedName(set.speed, d?.meta?.speeds).toLowerCase()}`, set.color && `in ${colorName(set.color)}`].filter(Boolean).join(' ');
  return `turn on ${name}${extra ? ` ${extra}` : ''}`;
}

export function actionWords(a, home) {
  if (a.type === 'device') return setWords(home.devices.find((d) => d.id === a.deviceId), a.set, home.home);
  if (a.type === 'scene') return `start the ${home.scenes.find((s) => s.id === a.sceneId)?.name ?? 'removed'} scene`;
  if (a.type === 'activity') return a.activityId ? `start “${home.activities.find((x) => x.id === a.activityId)?.name ?? 'a removed activity'}”` : `end what’s on in ${home.rooms.find((r) => r.id === a.roomId)?.name ?? 'a removed room'}`;
  if (a.type === 'email') {
    const names = [...a.people.map((id) => home.people.find((p) => p.id === id)?.name).filter(Boolean), ...a.others.filter((x) => x.trim())];
    const camera = a.cameraId && (home.devices.find((d) => d.id === a.cameraId)?.name ?? 'a removed camera');
    return `email ${names.join(' and ') || 'nobody'}${camera ? ` a picture from ${camera}` : ''}`;
  }
  if (a.type === 'sleep') { const name = home.naturalLight.groups.find((g) => g.id === a.groupId)?.name ?? 'a removed group'; return a.on ? `start sleep in ${name}` : `end sleep in ${name}`; }
  if (a.type === 'wait') return `wait ${a.minutes} ${a.minutes === 1 ? 'minute' : 'minutes'}`;
  const room = home.rooms.find((r) => r.id === a.roomId)?.name;
  return `turn ${a.on ? 'on' : 'off'} ${a.target === 'lights' ? 'all the lights' : 'everything'}${a.roomId ? ` in ${room ?? 'a removed room'}` : ''}`;
}

/** One step of an activity as a sentence: "Turn on Living room TV" */
export function stepWords(s, home) {
  const text = s.type === 'wait' ? `wait ${s.seconds} ${s.seconds === 1 ? 'second' : 'seconds'}` : s.type === 'web' ? `send a web request to ${s.url?.replace(/^https?:\/\//, '').split('/')[0]}` : s.type ? actionWords(s, home) : 'choose what to do';
  return `${text.replace(/^./, (c) => c.toUpperCase())}${s.times > 1 ? `, ${s.times} times` : ''}`;
}

export function daysWords(days) {
  if (!days?.length || days.length === 7) return 'every day';
  const key = days.join();
  if (key === '1,2,3,4,5') return 'on weekdays';
  if (key === '0,6') return 'at weekends';
  return `on ${days.map((d) => DAYS[d]).join(', ')}`;
}

export const EVENTS = {
  on: [['Turns on', true], ['Turns off', false]], motion: [['Sees movement', true], ['Stops seeing movement', false]],
  person: [['Sees a person', true], ['Stops seeing a person', false]], vehicle: [['Sees a vehicle', true], ['Stops seeing a vehicle', false]], animal: [['Sees an animal', true]],
  line: [['Sees something cross the line', true]], area: [['Sees something in the area', true]], visitor: [['Rings: someone is at the door', true]], tamper: [['Is covered or moved', true]],
  contact: [['Opens', false], ['Closes', true]], locked: [['Is unlocked', false], ['Is locked', true]],
  cleaning: [['Starts cleaning', 'cleaning'], ['Is back on its dock', 'docked'], ['Needs help', 'stuck']],
  leak: [['Finds water', true]], smoke: [['Finds smoke', true]], outage: [['Sees the power go out', true], ['Sees the power come back', false]], playback: [['Starts playing', 'playing'], ['Is paused', 'paused']],
};

/** 90 minutes, or 6 hours. */
export const beforeWords = (minutes) => (minutes % 60 || !minutes ? `${minutes} minutes` : minutes === 60 ? 'an hour' : minutes === 1440 ? 'a day' : `${minutes / 60} hours`);

export function triggerWords(t, home) {
  if (t.type === 'time') return `At ${clock(t.at, home.home)} ${daysWords(t.days)}`;
  if (t.type === 'sunrise' || t.type === 'sunset') {
    const o = t.offset ? `${Math.abs(t.offset)} minutes ${t.offset < 0 ? 'before' : 'after'} ${t.type}` : `At ${t.type}`;
    return `${o} ${daysWords(t.days)}`;
  }
  if (t.type === 'weather') return `When ${weatherWords(t, home.home.units)}`;
  if (t.type === 'event') return `${t.before ? `${beforeWords(t.before)} before` : 'When'} ${t.words ? `an event with “${t.words}”` : 'an event'} ${t.edge === 'end' ? 'ends' : 'starts'}`.replace(/^./, (c) => c.toUpperCase());
  const d = home.devices.find((x) => x.id === t.deviceId);
  const name = d?.name ?? 'a removed device';
  if (t.prop === 'value') return `When ${name} goes ${t.op} ${withUnit(t.value, d?.meta.unit)}`;
  if (t.op !== 'is') return `When ${name} ${t.prop} goes ${t.op} ${t.prop === 'temperature' ? temp(t.value, home.home.units) : t.prop === 'power' ? `${t.value} W` : `${t.value}%`}`;
  const event = EVENTS[t.prop]?.find((e) => e[1] === t.value)?.[0].toLowerCase() ?? 'changes';
  return `When ${name} ${event}${t.minutes ? ` for ${t.minutes} minutes` : ''}`;
}

export function ruleWords(a, home) {
  const c = a.condition ?? {};
  const only = { dark: ', if it’s dark', light: ', if it’s light out', between: `, between ${clock(c.from ?? '0:0', home.home)} and ${clock(c.to ?? '0:0', home.home)}`, dry: `, if no rain or snow is expected in the next ${c.hours} hours` }[c.type] ?? '';
  return `${triggerWords(a.trigger, home)}${only}, ${a.actions.map((x) => actionWords(x, home)).join(', then ')}.`;
}
