// Unlocking and opening doors. An automation or a scene may only do it when the owner allowed it for that one (`opensDoors`).
// It's checked when it's saved and again when it runs, because a scene can change after an automation was made with it,
// and a shade can become a garage door.
import { UserError } from './errors.js';
import { opensGarage } from './garage.js';

/** Whether this lets people in. */
export const opensDoor = (d, set) => Boolean(set) && (set.locked === false || opensGarage(d, set));

/**
 * The doors that a list of steps, or the items of a scene, would unlock or open, also through a scene it starts.
 * Activities aren't followed: they never open a door.
 * @param device finds a device by its id @returns {object[]} each door once
 */
export function doorsOpened(steps, scenes, device) {
  const found = steps.flatMap((s) => {
    if (s.type === 'scene') return doorsOpened(scenes.find((x) => x.id === s.sceneId)?.items ?? [], scenes, device);
    const d = s.set && device(s.deviceId);
    return d && opensDoor(d, s.set) ? [d] : [];
  });
  return [...new Set(found)];
}

export const doorNames = (doors) => doors.map((d) => d.name).join(' and ');

// What people read when it isn't allowed.
export const refuseDoors = (what, doors) => new UserError(`For safety, ${what} can't unlock or open ${doorNames(doors)}. Do that by hand in the app.`, 'door');
export const askToAllow = (kind, doors) => new UserError(`This ${kind} can't unlock or open ${doorNames(doors)} yet. Tick “Allow this ${kind} to open doors” first.`, 'door');
export const notAllowedYet = (scene, doors) => new UserError(`“${scene.name}” can't open ${doorNames(doors)}, because the owner hasn't allowed that. The owner can do so under Scenes, with Change.`, 'door');
