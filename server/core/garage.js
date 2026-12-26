// Garage doors: kept apart from the shades, because an open one lets people in.

/** A garage door says so itself, or someone chose it in the settings of something that opens and closes. */
export const isGarage = (d) => Boolean(d?.meta?.garage) || (d?.kind === 'cover' && d.section === 'garage');

/** Whether this could open a garage door. A single button does whatever comes next, so that counts too. */
export const opensGarage = (d, set) => isGarage(d) && (set.move === 'open' || set.position > 0 || 'key' in set);

/**
 * What a device says that can mean "open" or "closed", whatever its brand: a contact, an alarm zone that shows up as movement,
 * or something that's on or off, such as an input on a relay board.
 * @returns {'contact' | 'motion' | 'on' | undefined}
 */
export function saysOpen(d) {
  if (d?.kind === 'sensor') return d.state.contact != null ? 'contact' : d.state.motion != null ? 'motion' : undefined;
  return d?.kind === 'switch' && !isGarage(d) && d.caps.includes('on') && d.state.on != null ? 'on' : undefined;
}

/**
 * What a garage door says once a sensor is linked to it. The sensor is right, also when the door itself says something else.
 * When the sensor can't be reached nobody knows, which is better than a guess.
 * @param reverse for a zone or input that's on while the door is closed. A contact is turned around where it's read: hub.setOpposite.
 */
export function sensedState(state, sensor, reverse = false) {
  const prop = sensor?.online && saysOpen(sensor);
  if (!prop) return { ...state, position: null };
  const open = prop === 'contact' ? !sensor.state.contact : Boolean(sensor.state[prop]) !== reverse;
  return { ...state, position: !open ? 0 : state.position > 0 ? state.position : 100 };
}

/** Whether an activity with these devices only shows cameras or garage doors, which doesn't change what's on in the room. */
export const standsAlone = (devices) => devices.some((d) => d?.kind === 'camera' || isGarage(d)) && devices.every((d) => ['camera', 'sensor'].includes(d?.kind) || isGarage(d));
