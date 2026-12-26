// Turns answers about a room into the steps of an activity: what to switch on, which inputs, and whose volume.
import { heardFrom, isMusic, tvInput } from './endpoints.js';

const RANK = { tv: 0, receiver: 1, media: 2 };
export const byKind = (x, y) => (RANK[x.kind] ?? 3) - (RANK[y.kind] ?? 3);
const isOnStep = (s) => s.type === 'device' && s.set?.on === true && Object.keys(s.set).length === 1;
export const isInputStep = (s) => s.type === 'device' && 'source' in (s.set ?? {});
const lastOf = (steps, test) => steps.reduce((at, s, i) => (test(s) ? i : at), -1);
const insert = (steps, at, step) => [...steps.slice(0, at), step, ...steps.slice(at)];

/** Ticking a device adds "turn it on" near the start. Unticking takes out everything it did. */
export function useDevice(a, d, on) {
  if (!on) {
    const drop = (list) => list.filter((s) => s.deviceId !== d.id);
    return { ...a, deviceIds: a.deviceIds.filter((x) => x !== d.id), steps: drop(a.steps), endSteps: drop(a.endSteps), controlId: a.controlId === d.id ? null : a.controlId, volumeId: a.volumeId === d.id ? null : a.volumeId };
  }
  const steps = d.caps.includes('on') ? insert(a.steps, lastOf(a.steps, isOnStep) + 1, { type: 'device', deviceId: d.id, set: { on: true } }) : a.steps;
  return { ...a, deviceIds: [...a.deviceIds, d.id], steps };
}
export function useInput(a, deviceId, source) {
  const at = a.steps.findIndex((s) => isInputStep(s) && s.deviceId === deviceId);
  if (!source) return { ...a, steps: a.steps.filter((_, i) => i !== at) };
  const step = { type: 'device', deviceId, set: { source } };
  if (at >= 0) return { ...a, steps: a.steps.map((s, i) => (i === at ? step : s)) };
  return { ...a, steps: insert(a.steps, Math.max(lastOf(a.steps, isOnStep), lastOf(a.steps, isInputStep)) + 1, step) };
}
/** A speaker starts to play something, and goes quiet when the activity ends. */
export function useMusic(a, d, source) {
  const step = (playback) => ({ type: 'device', deviceId: d.id, set: { playback } });
  const plays = (s) => s.deviceId === d.id && s.set?.playback === 'play';
  const next = useInput({ ...a, steps: a.steps.filter((s) => !plays(s)) }, d.id, source);
  return { ...next, steps: source ? next.steps : [...next.steps, step('play')], endSteps: next.endSteps.some((s) => s.deviceId === d.id && s.set?.playback === 'pause') ? next.endSteps : [...next.endSteps, step('pause')] };
}
/**
 * Uses exactly the devices on the way from the endpoint, each on the right input, and the activity's speakers. Steps someone
 * added by hand stay. Without `speaker`, the volume stays on what it was, or goes to what you'd hear.
 */
export function useWiring(a, home, stops, before = [], speaker = null) {
  const chain = stops.map((s) => s.device).filter(Boolean).sort(byKind);
  const endpoint = stops[0].device;
  // Such as a sound bar, which is on no cable the app asks about.
  const extra = speaker && !chain.includes(speaker) ? speaker : null;
  const all = extra ? [...chain, extra] : chain;
  let next = a;
  for (const id of before) if (!all.some((d) => d.id === id)) { const d = home.devices.find((x) => x.id === id); if (d) next = useDevice(next, d, false); }
  for (const d of all) if (!next.deviceIds.includes(d.id)) next = useDevice(next, d, true);
  // From the TV back to the source, so the picture is ready first.
  for (const s of [...stops].reverse()) if (s.out) next = useInput(next, s.out.to, s.out.source);
  const input = extra && !isMusic(endpoint) && tvInput(extra);
  if (input) next = useInput(next, extra.id, input);
  return { ...next, volumeId: speaker?.id ?? next.volumeId ?? heardFrom(stops)?.id ?? null, controlId: next.controlId ?? endpoint?.id ?? null };
}
