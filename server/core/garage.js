// Garage doors: kept apart from the shades, because an open one lets people in.

/** A garage door says so itself, or someone chose it in the settings of something that opens and closes. */
export const isGarage = (d) => Boolean(d?.meta?.garage) || (d?.kind === 'cover' && d.section === 'garage');

/** Whether this could open a garage door. A single button does whatever comes next, so that counts too. */
export const opensGarage = (d, set) => isGarage(d) && (set.move === 'open' || set.position > 0 || 'key' in set);

/** Whether an activity with these devices only shows cameras or garage doors, which doesn't change what's on in the room. */
export const standsAlone = (devices) => devices.some((d) => d?.kind === 'camera' || isGarage(d)) && devices.every((d) => ['camera', 'sensor'].includes(d?.kind) || isGarage(d));
