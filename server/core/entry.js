// Entry: the page that shows who's at the door. A doorbell or an intercom, of any brand, gets one by itself the first time
// it has a room. After that it's the owner's: what they change stays, and one they delete doesn't come back.
import { newId } from './id.js';

const LONGEST_NAME = 30;

const isCamera = (d) => d.kind === 'camera';
/** A camera with a bell button, such as an intercom. It says so itself, or it has told that it can ring. */
export const isDoorbell = (d) => isCamera(d) && (Boolean(d.meta.doorbell) || d.state.visitor !== undefined);

/** An activity that shows cameras, or who's at the door. It has nothing to switch on. */
export const cameraActivity = (cameras, roomId) => ({ ...(cameras.every(isDoorbell) ? { name: 'Entry', icon: 'entry' } : { name: 'Security camera', icon: 'camera' }), subsystem: true, roomId, endpoint: { deviceId: cameras[0].id }, deviceIds: cameras.map((d) => d.id), controlId: cameras[0].id, volumeId: null, steps: [], endSteps: [] });

/** Nobody put anything on this page, so it can go to another room. */
const isPlain = (a) => !a.steps.length && !a.endSteps.length && !a.items?.length;

/**
 * Call after a device got another room, before `hub.changed()`.
 * @param before the room it was in until now
 */
export function followRoom(hub, id, before = null) {
  const saved = hub.data.devices[id];
  const { roomId } = saved;
  const d = hub.view(saved);
  if (!roomId || roomId === before || !isDoorbell(d)) return;
  const { activities } = hub.data;
  const mine = activities.filter((a) => a.deviceIds.includes(id));
  // Such as when the maker's own app had it in another room.
  for (const a of mine) if (a.roomId === before && a.deviceIds.length === 1 && isPlain(a)) a.roomId = roomId;
  // Being among the security cameras (core/cameras.js) isn't the same as having a page for who's at the door.
  if (!mine.some((a) => a.icon !== 'camera')) {
    if (saved.hadEntry || before || saved.hidden) return;
    const next = cameraActivity([d], roomId);
    // A doorbell that was removed and added again goes back on the page it left empty.
    const empty = activities.filter((a) => a.subsystem && a.icon === next.icon && !a.deviceIds.length);
    const old = empty.find((a) => a.roomId === roomId) ?? empty.find(isPlain);
    // With a second doorbell in the same room, its own name tells them apart.
    const taken = activities.some((a) => a.roomId === roomId && a.name.toLowerCase() === next.name.toLowerCase());
    if (old) Object.assign(old, { roomId, endpoint: next.endpoint, deviceIds: next.deviceIds, controlId: next.controlId });
    else activities.push({ id: newId(), ...next, ...(taken && { name: d.name.slice(0, LONGEST_NAME) }) });
  }
  saved.hadEntry = true;
}
