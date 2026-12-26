// Two kinds of activities. A media activity is what's on in a room: it switches things on, and its page is a remote with the
// volume. A subsystem is something the house has, such as an entry, cameras or a garage: opening its page changes nothing
// about what's on, and the owner decides which buttons are on it.
import { standsAlone } from './garage.js';

/** @param deviceOf finds a device by its id. Activities from before there were two kinds go by what they show. */
export const isSubsystem = (a, deviceOf) => Boolean(a.subsystem) || standsAlone(a.deviceIds.map(deviceOf));
