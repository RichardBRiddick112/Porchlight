// Garage doors: kept apart from the shades, because an open one lets people in.

/** A garage door says so itself, or someone chose it in the settings of something that opens and closes. */
export const isGarage = (d) => Boolean(d?.meta?.garage) || (d?.kind === 'cover' && d.section === 'garage');

/** Whether this could open a garage door. A single button does whatever comes next, so that counts too. */
export const opensGarage = (d, set) => isGarage(d) && (set.move === 'open' || set.position > 0 || 'key' in set);

/** Whether a device can tell if a door is open: a door sensor, or an alarm zone that shows up as one. */
export const tellsDoor = (d) => d?.kind === 'sensor' && d.state.contact != null;

/**
 * What a garage door says once a sensor is linked to it. The sensor is right, also when the door itself says something else.
 * When the sensor can't be reached nobody knows, which is better than a guess.
 */
export function sensedState(state, sensor) {
  const contact = sensor?.online ? sensor.state.contact : null;
  if (contact == null) return { ...state, position: null };
  return { ...state, position: contact ? 0 : state.position > 0 ? state.position : 100 };
}

/** Whether an activity with these devices only shows cameras or garage doors, which doesn't change what's on in the room. */
export const standsAlone = (devices) => devices.some((d) => d?.kind === 'camera' || isGarage(d)) && devices.every((d) => ['camera', 'sensor'].includes(d?.kind) || isGarage(d));
