// Which activities show cameras, and putting a camera on one or taking it off. An activity that shows cameras can have any
// camera in the home, doorbells and other rooms included: watching over a home isn't about one room.
import { isShared } from './pages.js';
import { cameraActivity } from './entry.js';
import { serves } from './equipment-zones.js';
import { UserError } from './errors.js';
import { isGarage } from './garage.js';
import { newId } from './id.js';
import { isSubsystem } from './subsystems.js';

const isCamera = (d) => d?.kind === 'camera';
const CAMERA = 'camera'; // the icon a security camera activity starts out with

/** An activity to watch cameras, also when there's a doorbell among them. */
export const securityActivity = (cameras, roomId) => ({ ...cameraActivity(cameras, roomId), name: 'Security camera', icon: CAMERA });

/** The activities a camera can be on: the ones that show cameras, and one whose last camera was taken off. */
export const cameraActivities = (activities, deviceOf) => activities.filter((a) => isSubsystem(a, deviceOf) && (a.icon === CAMERA || a.deviceIds.some((id) => isCamera(deviceOf(id)))));
/** Whether one of them is for watching over the home, instead of only the front door or the garage. */
export const hasSecurity = (activities, deviceOf) => cameraActivities(activities, deviceOf).some((a) => a.icon !== 'entry' && !a.deviceIds.some((id) => { const d = deviceOf(id); return d && isGarage(d); }));

/**
 * Puts a camera on an activity that shows cameras, or takes it off.
 * @param activityId without it, the home gets a security camera activity with this camera
 */
export function showCamera(hub, deviceId, activityId, on) {
  const { activities, rooms } = hub.data;
  const deviceOf = (id) => hub.data.devices[id];
  const d = hub.device(deviceId);
  if (!isCamera(d)) throw new UserError(`${d.name} isn’t a camera.`);
  if (!activityId) {
    const room = rooms.find((r) => r.id === d.roomId) || (isShared(hub.data, d) && rooms.find((r) => serves(d, r.id))) || rooms[0];
    if (!room) throw new UserError('Add a room first, under Settings, Rooms. Every activity belongs to one.');
    activities.push({ id: newId(), ...securityActivity([d], room.id) });
    return;
  }
  const a = cameraActivities(activities, deviceOf).find((x) => x.id === activityId);
  if (!a) throw new UserError('That activity doesn’t show cameras any more. Reload the page and choose again.', 'missing');
  if (!on) a.deviceIds = a.deviceIds.filter((id) => id !== d.id); else if (!a.deviceIds.includes(d.id)) a.deviceIds.push(d.id);
  a.subsystem = true; // it stays a page to look at, also without cameras
  const first = a.deviceIds.find((id) => isCamera(deviceOf(id))) ?? a.deviceIds[0] ?? null;
  if (!a.deviceIds.includes(a.controlId)) a.controlId = first;
  if (!a.endpoint || (a.endpoint.deviceId && !a.deviceIds.includes(a.endpoint.deviceId))) a.endpoint = first ? { deviceId: first } : null;
}
