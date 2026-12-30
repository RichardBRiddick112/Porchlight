// What can be added to a page about a device: its controls, its readings and its own buttons.
import { isGarage } from '../../server/core/garage.js';
import { aim, isOn, speedSteps, status, temp, withUnit } from './words.js';

const yes = (on, off) => (v) => (v ? on : off);
/** Everything a device can tell, with what to call it and how to say it. */
export const READINGS = {
  temperature: ['Temperature', (v, home) => temp(v, home.units)],
  humidity: ['Humidity', (v) => `${Math.round(v)}%`],
  motion: ['Movement', yes('Movement', 'No movement')],
  person: ['Whether it sees a person', yes('A person', 'Nobody')],
  vehicle: ['Whether it sees a vehicle', yes('A vehicle', 'No vehicle')],
  animal: ['Whether it sees an animal', yes('An animal', 'No animal')],
  visitor: ['Whether someone rings', yes('Someone rang', 'Nobody')],
  line: ['Whether something crosses the line', yes('Line crossed', 'All quiet')],
  area: ['Whether something is in the area', yes('Something there', 'All quiet')],
  tamper: ['Whether it’s covered or moved', yes('Covered or moved', 'All good')],
  contact: ['Open or closed', yes('Closed', 'Open')],
  leak: ['Water', yes('Water detected', 'Dry')],
  smoke: ['Smoke', yes('Smoke detected', 'All clear')],
  outage: ['Whether the power is out', yes('Power is out', 'Power is on')],
  alarm: ['Whether the alarm is going off', yes('Alarm is going off', 'All quiet')],
  power: ['Power use', (v) => `${Math.round(v)} W`],
  battery: ['Battery', (v) => `${Math.round(v)}%`],
  value: ['Reading', (v, home, d) => withUnit(v, d.meta.unit)],
  text: ['What it says', String],
};
/** These say what they are by themselves. The others need it next to the name of the device. */
const PLAIN = ['temperature', 'motion', 'contact', 'person', 'leak', 'smoke', 'outage', 'value', 'text'];

export function reading(d, key, home) {
  const [name, say] = READINGS[key] ?? ['Reading', String];
  const value = d.state[key];
  return { value: !d.online ? 'Not responding' : value == null ? 'No reading yet' : say(value, home, d), name: PLAIN.includes(key) ? d.name : `${d.name}, ${name.toLowerCase()}`, alarm: d.online && ['leak', 'smoke', 'outage', 'visitor', 'alarm'].includes(key) && Boolean(value) };
}

/** @returns [{ show, name, now, wide }], where `now` is what it would say at this moment */
export function choicesFor(d, home) {
  const has = (c) => d.caps.includes(c);
  const s = d.state;
  const garage = isGarage(d);
  const now = status(d, home);
  const percent = (v) => (v == null ? '' : `${Math.round(v)}%`);
  const list = [
    has('brightness') && { show: 'brightness', name: 'Brightness', now: s.on ? percent(s.brightness) : 'Off', wide: true },
    has('on') && { show: 'power', name: 'On or off', now: isOn(d) ? 'On' : 'Off' },
    has('speed') && speedSteps(d.meta.speeds).length > 0 && { show: 'speed', name: 'Speed', now: s.on ? now : 'Off', wide: true },
    has('target') && { show: 'target', name: 'Set the temperature', now: aim(d, home.units), wide: true },
    has('mode') && { show: 'mode', name: 'Mode', now: s.mode ?? '', wide: true },
    has('locked') && { show: 'lock', name: 'Lock and unlock', now },
    has('clean') && { show: 'clean', name: 'Clean and dock', now },
    garage && { show: 'garage', name: 'Open and close', now },
    has('coverMove') && !garage && { show: 'cover', name: 'Open and close', now },
    has('position') && !garage && { show: 'position', name: 'How far open', now: percent(s.position), wide: true },
    has('volume') && { show: 'volume', name: 'Volume', now: s.volume == null ? '' : `${Math.round(s.volume)}${d.meta.maxVolume ? '' : '%'}`, wide: true },
    d.meta.browse && { show: 'music', name: 'What’s playing, and browse music', now: s.title ?? '', wide: true },
    has('playback') && { show: 'playback', name: 'Play and pause', now: s.title ?? '', wide: true },
    has('source') && d.meta.sources?.length > 0 && { show: 'source', name: d.meta.music ? 'Choose music' : d.meta.box ? 'Choose an app' : 'Choose an input', now: d.meta.sources.find((x) => x.id === s.source)?.name ?? '' },
    d.kind === 'camera' && { show: 'picture', name: 'Live picture', now: 'Video', wide: true },
    ...Object.entries(READINGS).filter(([k]) => s[k] != null && k in s).map(([k, [name]]) => ({ show: `read:${k}`, name, now: reading(d, k, home).value })),
    // The one button of a garage door is under "Open and close", which asks first.
    ...(garage ? [] : d.meta.extraKeys ?? []).map((k) => ({ show: `key:${k.id}`, name: `Button: ${k.group ? `${k.group}, ` : ''}${k.name}`, now: '' })),
  ];
  return list.filter(Boolean);
}
