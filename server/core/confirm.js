// Whether a device did what it was told, going by what it reports and not by what the app assumes.
import { cleanCommand, predict } from './commands.js';

/** How far a number may be off, because devices round in their own way. */
const SLACK = { brightness: 2, volume: 2, speed: 2, position: 3, ct: 150, target: 0.6, heatTo: 0.6, coolTo: 0.6 };

export function matches(prop, said, wanted) {
  if (prop === 'color') return Math.abs(((said?.h - wanted.h + 540) % 360) - 180) <= 6 && Math.abs(said?.s - wanted.s) <= 6;
  if (prop === 'with') return Array.isArray(said) && said.length === wanted.length && wanted.every((x) => said.includes(x));
  if (typeof wanted === 'number') return typeof said === 'number' && Math.abs(said - wanted) <= (SLACK[prop] ?? 0);
  return said === wanted;
}

/** What the device should report after a command, or null if it can't tell: a button press, or a device that only listens. */
export function expects(hub, deviceId, set) {
  const device = hub.device(deviceId);
  if (device.meta.assumed) return null;
  const said = hub.reports.get(deviceId) ?? {};
  const known = Object.entries(predict(cleanCommand(device, set))).filter(([k]) => k !== 'colorMode' && k in said);
  return known.length ? Object.fromEntries(known) : null;
}

/** When the device said it did the step, or null if it hasn't. What was already right before the step doesn't need to be said again. */
export function heardIt(hub, step, target) {
  const said = hub.reports.get(step.deviceId) ?? {};
  let at = 0;
  for (const [k, wanted] of Object.entries(target)) {
    const r = said[k];
    if (!r || !matches(k, r.value, wanted)) return null;
    if (r.at < step.startedAt && !matches(k, step.before?.[k], wanted)) return null;
    at = Math.max(at, r.at);
  }
  return at;
}

/** Turning on and moving take longer than the rest. */
export const confirmLimit = (set) => ('position' in set || set.move ? 60_000 : 'on' in set ? 20_000 : 10_000);
