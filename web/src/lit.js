// When a button on a page is lit. By itself that's when the home already is the way the button makes it, such as a TV that's on
// the button's input. The owner can also choose a device, whatever its brand, or that it never lights up.
import { isGarage } from '../../server/core/garage.js';
import { isOn } from './words.js';

/** What a device does that's worth a light, as [is it now, in words], or null if it has nothing like that. */
export function busy(d) {
  const s = d.state;
  if (isGarage(d) || d.caps.includes('position')) return [s.position > 0, 'is open'];
  if (d.kind === 'lock') return [s.locked === false, 'is unlocked'];
  if (d.kind === 'vacuum') return [isOn(d), 'is cleaning'];
  if (d.caps.includes('on') || d.caps.includes('playback')) return [isOn(d), d.caps.includes('on') ? 'is on' : 'is playing'];
  for (const [key, on, words] of [['contact', false, 'is open'], ['leak', true, 'detects water'], ['smoke', true, 'detects smoke'], ['outage', true, 'sees that the power is out'], ['alarm', true, 'raises the alarm'], ['visitor', true, 'rings'], ['motion', true, 'sees movement']]) if (s[key] !== undefined) return [s[key] === on, words];
  return null;
}

const SHOWN = ['on', 'source', 'muted', 'mode', 'locked', 'speed', 'position'];
export function isLit(button, devices) {
  if (button.lit === 'never') return false;
  const find = (id) => devices.find((d) => d.id === id);
  if (button.lit) { const d = find(button.lit); return Boolean(d?.online && busy(d)?.[0]); }
  // The last word on each part of each device counts: a button can switch something on and off again.
  const want = new Map();
  for (const s of button.steps) if (s.type === 'device') for (const k of SHOWN) if (k in s.set) want.set(`${s.deviceId} ${k}`, [s.deviceId, k, s.set[k]]);
  // A sound mode is a button of the receiver, which may also say which one is on.
  const modes = button.steps.flatMap((s) => { const d = s.set?.key && find(s.deviceId); const [, mode] = /^Sound mode: (.+)$/.exec((d && d.meta.extraKeys?.find((k) => k.id === s.set.key)?.name) ?? '') ?? []; return mode && d.state.soundMode ? [d.online && d.state.on !== false && d.state.soundMode.toLowerCase() === mode.toLowerCase()] : []; });
  if (modes.length && !modes.at(-1)) return false;
  const all = [...want.values()];
  // Something that's off isn't a reason to light up.
  return (modes.length > 0 || all.some(([, , v]) => v)) && all.every(([id, k, v]) => { const d = find(id); return d?.online && (d.state[k] === v || (k === 'on' && !v && !d.state.on)) && (k !== 'source' || d.state.on !== false); });
}
