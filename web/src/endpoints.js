// An endpoint is the thing you actually want to use: an Apple TV, a speaker, a console, a light. TVs and receivers are
// usually only on the way there. A TV is an endpoint too when nothing is plugged into it, and otherwise if someone wants
// it to be, for its own apps and channels.
//
// Each device remembers where it's plugged in, as `out: { to, source }`: the next device, and the input on that one.
// Following those from an endpoint gives everything an activity has to switch on. For a TV, `out` is where its sound goes.
import { isGarage } from '../../server/core/garage.js';
import { offeredIn } from '../../server/core/pages.js';
import * as subsystems from '../../server/core/subsystems.js';
import { isLoud, isOn, shortActivity } from './words.js';

const THING = 'thing'; // the key for something the app can't control, such as a games console
const find = (home, id) => home.devices.find((d) => d.id === id);
const isHub = (d) => (d.kind === 'tv' || d.kind === 'receiver') && d.caps.includes('source');
/** A receiver that plays sound. An HDMI switch only passes on what's plugged into it. */
const isReceiver = (d) => d.kind === 'receiver' && !d.meta.hdmi;
const isPlayer = (d) => ['tv', 'receiver', 'media'].includes(d.kind);

/** The names of what's plugged into a device, whether the app can control it or not. */
export const pluggedInto = (home, id) => [
  ...home.devices.filter((d) => d.out?.to === id).map((d) => d.name),
  ...home.activities.filter((a) => a.endpoint?.out?.to === id).map((a) => a.endpoint.name),
];

/** Whether it's an endpoint without anyone saying so. */
export function isEndpoint(home, d) {
  if (d.kind === 'receiver') return false;
  // A receiver that only plays the TV's sound isn't plugged into it, so it doesn't count here.
  return d.kind !== 'tv' || !pluggedInto(home, d.id).length;
}
export const isCamera = (d) => d.kind === 'camera';
/** A camera with a bell button, such as an intercom. It says so itself, or it has told that it can ring. */
export const isDoorbell = (d) => isCamera(d) && (Boolean(d.meta.doorbell) || d.state.visitor !== undefined);
/** What has a page of its own to look at, and nothing to plug in or switch on. */
export const isShown = (d) => Boolean(d) && (isCamera(d) || isGarage(d));
/** Whether an activity is a page about something the house has, which doesn't change what's on in the room. */
export const isSubsystem = (home, a) => subsystems.isSubsystem(a, (id) => find(home, id));
/** An activity that shows cameras, or who's at the door. It has nothing to switch on. */
export const cameraActivity = (cameras, roomId) => ({ ...(cameras.every(isDoorbell) ? { name: 'Entry', icon: 'entry' } : { name: 'Security camera', icon: 'camera' }), subsystem: true, roomId, endpoint: { deviceId: cameras[0].id }, deviceIds: cameras.map((d) => d.id), controlId: cameras[0].id, volumeId: null, steps: [], endSteps: [] });
/** A subsystem's page to fill with buttons, such as for an alarm or a pool. */
export const blankSubsystem = (roomId) => ({ name: '', icon: 'zap', subsystem: true, roomId, endpoint: null, deviceIds: [], controlId: null, volumeId: null, steps: [], endSteps: [] });
/** An activity that shows whether the garage doors are open, and opens and closes them. */
export const garageActivity = (doors, roomId) => ({ ...cameraActivity(doors, roomId), name: 'Garage', icon: 'garage' });

/** What an activity can be about, TVs that also show other devices included. Lights, shades and the like are endpoints too, but have pages of their own. */
export const mediaEndpoints = (home, roomId) => home.devices.filter((d) => offeredIn(home, roomId, d) && isPlayer(d) && !d.hidden && (d.kind === 'tv' || isEndpoint(home, d)));
export const cameras = (home, roomId) => home.devices.filter((d) => offeredIn(home, roomId, d) && isCamera(d) && !d.hidden);
export const garageDoors = (home, roomId) => home.devices.filter((d) => offeredIn(home, roomId, d) && isGarage(d) && !d.hidden);

const words = (s) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
/** Receivers often name their inputs after what's plugged in, so a matching name is a good first guess. */
const matching = (to, name) => (to.meta.sources ?? []).find((s) => words(s.name).some((w) => words(name).includes(w)))?.id ?? '';

// A receiver with zones is several devices here, but one box: what's plugged into it can play in every zone, on the same input.
// Devices with a remote (`meta.keys`) only share the adapter that sends their codes, so those are boxes of their own.
const sameBox = (a, b) => a.connId === b.connId && [a, b].every((d) => d.kind === 'receiver' && !d.meta.keys);
/** The zone of a receiver that serves this room, if there is one. */
const zoneIn = (home, d, roomId) => (d?.kind !== 'receiver' || d.roomId === roomId ? d : home.devices.find((x) => sameBox(x, d) && x.roomId === roomId && !x.hidden && x.caps.includes('source')) ?? d);
/** Whether two answers mean the same cable, whichever zone was named. */
export function sameCable(home, a, b) {
  if (!a || !b) return !a && !b;
  const [x, y] = [find(home, a.to), find(home, b.to)];
  return a.source === b.source && (a.to === b.to || Boolean(x && y && sameBox(x, y)));
}

/** What can play sound in a room: its own devices first, then the ones that every room shares. A streaming box plays through something else. */
export const speakersIn = (home, roomId) => home.devices.filter((d) => isPlayer(d) && isLoud(d) && !d.meta.box && !d.hidden && offeredIn(home, roomId, d)).sort((a, b) => Boolean(b.roomId) - Boolean(a.roomId));

/** A room has two kinds of sound, which can come from different speakers: `video` for TVs and what's plugged into them, and `music`. */
export const soundKind = (endpoint) => (endpoint?.kind === 'media' && !endpoint.meta.box ? 'music' : 'video');
/** What the owner chose in the room's settings. One that has moved to another room doesn't count any more. */
export const chosenSound = (home, room, kind) => speakersIn(home, room?.id).find((d) => d.id === room?.sound?.[kind]) ?? null;
/** Without a choice: what the room's activities use already, or else a guess. Something shared is never assumed to be this room's. */
export function likelySound(home, roomId, kind) {
  const own = speakersIn(home, roomId).filter((d) => d.roomId);
  const used = home.activities.filter((a) => a.roomId === roomId && a.endpoint && !isSubsystem(home, a) && soundKind(find(home, a.endpoint.deviceId)) === kind).map((a) => own.find((d) => d.id === a.volumeId)).find(Boolean);
  if (used) return used;
  const first = (kinds) => kinds.map((k) => own.find((d) => d.kind === k)).find(Boolean) ?? null;
  if (kind === 'video') return first(['receiver', 'tv', 'media']);
  const speaker = first(['media', 'receiver', 'tv']);
  // A speaker that's plugged into a receiver is heard through that one.
  return own.find((d) => d.kind === 'receiver' && d.id === speaker?.out?.to) ?? speaker;
}
export const soundOf = (home, room, kind) => chosenSound(home, room, kind) ?? likelySound(home, room?.id, kind);
/** The input of a sound bar or receiver that plays what the TV shows. */
export const tvInput = (d) => (d.meta.sources ?? []).find((s) => /\btv\b/i.test(s.name) && !/apple/i.test(s.name))?.id ?? '';

/**
 * Where the sound of a TV or a speaker goes when the room's settings say so, or undefined when they don't. Those win over
 * what was said for one activity.
 */
function roomSays(home, from, saved, roomId, taken) {
  if (from.kind !== 'tv' && soundKind(from) !== 'music') return undefined;
  const to = chosenSound(home, home.rooms.find((r) => r.id === roomId), soundKind(from));
  if (!to || taken.some((id) => id !== from.id && sameBox(find(home, id) ?? {}, to))) return undefined;
  if (!isReceiver(to) || !isHub(to)) return from.kind === 'tv' || to.id === from.id ? null : undefined;
  const same = saved && find(home, saved.to) && (saved.to === to.id || sameBox(find(home, saved.to), to));
  return { to: to.id, source: same ? saved.source : from.kind === 'tv' ? tvInput(to) : matching(to, from.name) };
}

/** Where a device goes when nobody has said so yet: through the receiver if the room has one, otherwise into the TV. */
function guess(home, from, roomId, taken) {
  const here = home.devices.filter((d) => isHub(d) && !d.hidden && d.roomId === roomId && !taken.includes(d.id));
  const receiver = here.find(isReceiver);
  const tv = here.find((d) => d.kind === 'tv');
  if (from.kind === 'tv') return receiver ? { to: receiver.id, source: tvInput(receiver) } : null;
  if (isShown(from) || (from.kind === 'media' && !from.meta.box)) return null;
  const chosen = chosenSound(home, home.rooms.find((r) => r.id === roomId), 'video');
  // The room's own choice of sound says which way to go: through that receiver, or straight into the TV.
  const via = chosen && isHub(chosen) && !taken.includes(chosen.id) ? (isReceiver(chosen) ? chosen : tv) : null;
  const to = isReceiver(from) ? tv : via ?? receiver ?? tv;
  return to ? { to: to.id, source: matching(to, from.name) } : null;
}

/**
 * Follows the cables from an endpoint.
 * @param endpoint `{ deviceId }`, or `{ name, out }` for something the app can't control
 * @param changes answers given just now, by key, which win over what's saved
 * @returns one entry for each stop: its key, the device (null for a thing), where it goes, where it could go, and whether the room's settings decide that (`fixed`)
 */
export function wiring(home, endpoint, roomId, changes = {}) {
  const stops = [];
  let key = endpoint.deviceId ?? THING;
  while (key && !stops.some((s) => s.key === key)) {
    const device = key === THING ? null : find(home, key);
    if (key !== THING && !device) break;
    const from = device ?? { kind: 'thing', name: endpoint.name ?? '', meta: {} };
    const taken = [...stops.map((s) => s.key), key];
    const saved = device ? device.out : endpoint.out;
    const says = device ? roomSays(home, device, saved, roomId, taken) : undefined;
    let out = key in changes ? changes[key] : says !== undefined ? says : saved !== undefined ? saved : guess(home, from, roomId, taken);
    // Music stops at the receiver: nobody needs the TV on for that.
    const ends = isReceiver(from) && soundKind(find(home, endpoint.deviceId)) === 'music';
    if (ends) out = null;
    if (out) out = { ...out, to: zoneIn(home, find(home, out.to), roomId)?.id ?? out.to };
    // The sound of a TV can go to a receiver whose picture goes to that TV. That cable is known, so it isn't asked about or changed.
    const loops = Boolean(out && taken.includes(out.to));
    const options = loops || ends || says === null || isShown(device) ? [] : home.devices.filter((d) => isHub(d) && !taken.includes(d.id) && (!says || d.id === out?.to) && (!d.hidden || d.id === out?.to) && zoneIn(home, d, roomId) === d && (offeredIn(home, roomId, d) || d.id === out?.to) && (device?.kind !== 'tv' || isReceiver(d)));
    if (out && !options.some((d) => d.id === out.to)) out = null;
    stops.push({ key, device, name: from.name, fixed: Boolean(says), out, options: options.sort((a, b) => (b.roomId === roomId) - (a.roomId === roomId)) });
    key = out?.to ?? null;
  }
  return stops;
}
export const wired = (stops) => stops.every((s) => !s.out || s.out.source);

/** Splits a TV's list into real inputs and the apps that come with it. */
export function inputsOf(d) {
  const all = d.meta.sources ?? [];
  if (d.kind !== 'tv') return [all, []];
  const real = all.filter((s) => /hdmi|input|\bav\b|component|composite|display ?port|optical|antenna|tuner/i.test(`${s.name} ${s.id}`));
  return real.length ? [real, all.filter((s) => !real.includes(s))] : [all, []];
}

const LOOKS = [[/apple/i, 'apple'], [/playstation|\bps ?[3-6]\b|xbox|nintendo|switch|console|steam|game/i, 'game'], [/blu|dvd|disc/i, 'disc'], [/roku|fire|shield|chromecast|google|stream/i, 'stream'], [/cable|satellite|antenna|\btv\b/i, 'tv']];
/** The name and icon an activity starts out with. */
export function looksFor(device, name, room) {
  const icon = LOOKS.find(([re]) => re.test(`${name} ${device?.model ?? ''}`))?.[1];
  if (device?.kind === 'tv') return { name: 'Watch TV', icon: 'tv' };
  if (device && !device.meta.box) return { name: 'Listen to music', icon: 'music' };
  // "Living Room Apple TV" is just "Apple TV" to someone in the living room.
  const short = (room && name.toLowerCase().startsWith(`${room.name.toLowerCase()} `) ? name.slice(room.name.length + 1) : name).trim() || name;
  return { name: (device ? `Watch ${short}` : shortActivity(short)).slice(0, 30), icon: icon ?? (device ? 'stream' : 'zap') };
}

/**
 * The activity that a playing device amounts to, though nobody started it here, such as music started from a phone.
 * Everything it uses has to be on, and it has to be clear which one it is. What's on in its room already comes first.
 */
export function amountsTo(home, d) {
  const could = home.activities.filter((a) => a.controlId === d.id && !isSubsystem(home, a) && !home.current[a.roomId]
    && [...a.deviceIds, a.volumeId].map((id) => find(home, id)).filter(Boolean).every((x) => x.online && (!x.caps.includes('on') || isOn(x))));
  const inputOf = (a) => a.steps.findLast((s) => s.deviceId === d.id && s.set?.source)?.set.source;
  const exact = could.filter((a) => inputOf(a) && inputOf(a) === d.state.source);
  const open = could.filter((a) => !inputOf(a));
  return exact.length === 1 ? exact[0] : !exact.length && open.length === 1 ? open[0] : null;
}
