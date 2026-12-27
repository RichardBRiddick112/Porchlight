// Places where equipment sits that several rooms use, such as a media closet and a rack in the basement.
// data.equipmentZones: a list of { id, name }. A zone only says where things are. Which rooms can use something is up to each device:
// `rooms` holds the ids of the rooms that can, and without it every room can. A device with a room of its own has no `rooms`.
// A box with parts of its own (a connection) or a single device is in a zone when it's `shared` and has the zone's `zoneId`.
// Shared without a zone means that every room can use it, so nobody needs a zone to share something, or to choose its rooms.
import { UserError } from './errors.js';

/** The zone a shared device is in, if there is one. A device that's shared by itself doesn't follow the box it belongs to. */
export function zoneOf(home, d) {
  const id = d.shared ? d.zoneId : home.connections.find((c) => c.id === d.connId)?.zoneId;
  return (id && home.equipmentZones?.find((z) => z.id === id)) || null;
}

/** Whether this shared device is for that room. */
export const serves = (d, roomId) => !d.rooms || d.rooms.includes(roomId);

/** For a device that gets a room of its own. */
export function unshare(d) { delete d.shared; delete d.zoneId; delete d.rooms; }

export function putInZone(data, x, zoneId) {
  if (!zoneId) { delete x.zoneId; return; }
  if (!data.equipmentZones.some((z) => z.id === zoneId)) throw new UserError("That equipment zone isn't here any more.", 'missing');
  x.zoneId = zoneId;
}

/** Which rooms can use a shared device. Null is every room. */
export function chooseRooms(data, d, rooms) {
  if (rooms === null) { delete d.rooms; return; }
  const known = data.rooms.map((r) => r.id).filter((id) => Array.isArray(rooms) && rooms.includes(id));
  if (!known.length) throw new UserError('Choose at least one room that can use it.');
  d.rooms = known;
}

/** Makes these exactly what's in the zone. What was in it before stays shared, by the same rooms. */
export function fillZone(data, id, connIds, deviceIds) {
  for (const c of data.connections) {
    if (connIds.includes(c.id)) Object.assign(c, { shared: true, zoneId: id }); else if (c.zoneId === id) delete c.zoneId;
  }
  for (const d of Object.values(data.devices)) {
    if (deviceIds.includes(d.id)) { Object.assign(d, { roomId: null, shared: true, zoneId: id }); delete d.offRoom; } else if (d.zoneId === id) delete d.zoneId;
  }
}
