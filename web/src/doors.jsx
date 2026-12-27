// Automations and scenes that unlock or open a door: the owner allows it for each one, and the lists show which ones do.
import { DoorOpen, ShieldAlert } from 'lucide-preact';
import { doorNames, doorsOpened } from '../../server/core/doors.js';
import { isGarage } from '../../server/core/garage.js';

export const doorsIn = (home, steps) => doorsOpened(steps, home.scenes, (id) => home.devices.find((d) => d.id === id));

/** On an automation or scene in a list. It can also need permission again, after a scene it starts was changed. */
export function OpensDoors({ item, steps, home }) {
  const doors = doorsIn(home, steps);
  if (!doors.length) return null;
  const locks = doors.every((d) => !isGarage(d));
  const I = item.opensDoors ? DoorOpen : ShieldAlert;
  return <p class={`opens-doors ${item.opensDoors ? '' : 'is-blocked'}`}><I size={18} aria-hidden="true" /><span>{item.opensDoors ? `${locks ? 'Unlocks' : 'Opens'} ${doorNames(doors)}` : `Not allowed to open ${doorNames(doors)} yet`}</span></p>;
}

/** Only shown when it would open something. @param kind automation or scene */
export function AllowDoors({ kind, steps, home, on, onChange }) {
  const doors = doorsIn(home, steps);
  if (!doors.length) return null;
  const does = doors.every((d) => !isGarage(d)) ? 'unlocks' : doors.every(isGarage) ? 'opens' : 'unlocks or opens';
  return <ul class="ticks allow-doors"><li><label><input type="checkbox" checked={on} onChange={(e) => onChange(e.currentTarget.checked)} /><DoorOpen size={22} aria-hidden="true" />
    <span>Allow this {kind} to open doors<span class="muted">It {does} {doorNames(doors)} without asking first{kind === 'scene' ? ', whoever starts it' : ', even when nobody is home'}.</span></span></label></li></ul>;
}

/** What a scene does with one door. */
export const doorChoices = (d) => {
  if (d.kind === 'lock') return [['Lock', { locked: true }], ['Unlock', { locked: false }]];
  if (d.caps.includes('coverMove')) return [['Close', { move: 'close' }], ['Open', { move: 'open' }]];
  return (d.meta.extraKeys ?? []).map((k) => [k.name, { key: k.id }]);
};
export const isDoor = (d) => d.kind === 'lock' || isGarage(d);
