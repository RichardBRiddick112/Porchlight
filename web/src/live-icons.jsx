// The icons in the bar that show what's going on: a garage door that rolls up, a bulb that lights, a fan that turns.
import { BellRing, DoorClosed, DoorOpen, Lightbulb, Shield, ShieldAlert, ShieldCheck } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { isOn, listedAs } from './words.js';

const Drawing = ({ size, strokeWidth, children, ...rest }) => (
  <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={strokeWidth} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" {...rest}>{children}</svg>
);
const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

/** @param props.open 0 to 100 */
function GarageIcon({ open, ...rest }) {
  return <Drawing {...rest} class={open ? 'live-warm' : ''}>
    <path d="M2.5 21V8.6a2 2 0 0 1 1.1-1.8l7.5-3.6a2 2 0 0 1 1.8 0l7.5 3.6a2 2 0 0 1 1.1 1.8V21" /><path d="M6 21V11h12v10" />
    <svg x="6" y="11" width="12" height="11" viewBox="0 0 12 11"><g class="live-door" style={{ transform: `translateY(${-open * 0.08}px)` }}><path d="M0 2.5h12M0 5h12M0 7.5h12M0 10h12" /></g></svg>
  </Drawing>;
}

/** @param props.open 0 to 100: how far up the shades are on average */
function ShadesIcon({ open, ...rest }) {
  const down = Math.round((100 - open) / 20);
  return <Drawing {...rest}><path d="M3 3h18M5 3v18h14V3" />{[6, 9, 12, 15, 18].map((y, i) => <path key={y} class="live-slat" d={`M5 ${y}h14`} style={{ opacity: i < down ? 1 : 0 }} />)}</Drawing>;
}

/** @param props.speed 0 to 100, or 0 when it's off */
function FanIcon({ speed, ...rest }) {
  return <Drawing {...rest} class={speed ? 'live-fan' : ''} style={speed ? { animationDuration: `${(4 - speed * 0.028).toFixed(1)}s` } : undefined}>
    <path d="M10.827 16.379a6.082 6.082 0 0 1-8.618-7.002l5.412 1.45a6.082 6.082 0 0 1 7.002-8.618l-1.45 5.412a6.082 6.082 0 0 1 8.618 7.002l-5.412-1.45a6.082 6.082 0 0 1-7.002 8.618l1.45-5.412Z" /><path d="M12 12v.01" />
  </Drawing>;
}

const LOOKS = {
  garage(devices) {
    const doors = devices.filter((d) => isGarage(d) && d.state.position != null);
    // A sensor in the same activity knows it for a door that can't say so itself.
    const open = devices.some((d) => d.kind === 'sensor' && d.state.contact === false && !doors.some((x) => x.sensor)) ? 100 : Math.max(0, ...doors.map((d) => d.state.position));
    return [GarageIcon, { open }, open ? 'open' : doors.length || devices.some((d) => d.kind === 'sensor' && d.state.contact) ? 'closed' : ''];
  },
  entry(devices) {
    if (devices.some((d) => d.state.visitor)) return [BellRing, { class: 'live-bell live-warm' }, 'someone is at the door'];
    if (devices.some((d) => d.state.contact === false)) return [DoorOpen, { class: 'live-warm' }, 'open'];
    if (devices.some((d) => d.state.locked === false)) return [DoorOpen, { class: 'live-warm' }, 'unlocked'];
    return [DoorClosed, {}, ''];
  },
  lights(all) {
    const devices = all.filter((d) => listedAs(d) === 'light');
    const on = devices.filter(isOn).length;
    // The more of them are on, the brighter the bulb.
    return [Lightbulb, on ? { class: 'live-bulb', style: { '--lit': `${Math.round(35 + on / devices.length * 65)}%` } } : {}, on ? `${on} on` : devices.length ? 'off' : ''];
  },
  shades(devices) {
    const known = devices.map((d) => d.state.position).filter((p) => p != null);
    const open = known.length ? average(known) : 0;
    return [ShadesIcon, { open }, !known.length ? '' : open === 0 ? 'closed' : open === 100 ? 'open' : `${Math.round(open)}% open`];
  },
  fans(devices) {
    const on = devices.filter(isOn);
    return [FanIcon, { speed: on.length ? average(on.map((d) => d.state.speed || 50)) : 0 }, on.length ? `${on.length} on` : 'off'];
  },
  security(devices, active) {
    const guards = devices.filter((d) => d.kind === 'lock' || isGarage(d) ? d.state.locked != null || d.state.position != null : d.state.contact != null || d.state.leak != null || d.state.smoke != null || d.state.alarm != null);
    if (devices.some((d) => d.state.leak || d.state.smoke || d.state.alarm)) return [ShieldAlert, { class: 'live-alarm' }, 'needs attention'];
    if (guards.some(active)) return [ShieldAlert, { class: 'live-warm' }, 'something is open or unlocked'];
    return guards.length ? [ShieldCheck, {}, 'closed and locked'] : [Shield, {}, ''];
  },
};

/**
 * How a button in the bar looks right now, as [icon, props, words], or null when it always looks the same.
 * @param kind garage, entry, lights, shades, fans or security @param devices what it's about @param active tells which ones are open or unlocked
 */
export const liveLook = (kind, devices, active) => (Object.hasOwn(LOOKS, kind) ? LOOKS[kind](devices.filter((d) => d.online), active) : null);
