// An endpoint is the thing you actually want to use: an Apple TV, a speaker, a console, a light. TVs and receivers are
// usually only on the way there. A TV is an endpoint too when nothing is plugged into it, and otherwise if someone wants
// it to be, for its own apps and channels.
//
// Each device remembers where it's plugged in, as `out: { to, source }`: the next device, and the input on that one.
// Following those from an endpoint gives everything an activity has to switch on. For a TV, `out` is where its sound goes.
import * as onCamera from '../../server/core/cameras.js';
import { cameraActivity, isDoorbell } from '../../server/core/entry.js';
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
export { cameraActivity, isDoorbell };
export const { securityActivity } = onCamera;
/** The activities a camera can be on, and whether one of them is for watching over the home. */
export const cameraActivities = (home) => onCamera.cameraActivities(home.activities, (id) => find(home, id));
export const hasSecurity = (home) => onCamera.hasSecurity(home.activities, (id) => find(home, id));
export const isCamera = (d) => d.kind === 'camera';
/** What has a page of its own to look at, and nothing to plug in or switch on. */
export const isShown = (d) => Boolean(d) && (isCamera(d) || isGarage(d));
/** Whether an activity is a page about something the house has, which doesn't change what's on in the room. */
export const isSubsystem = (home, a) => subsystems.isSubsystem(a, (id) => find(home, id));
/** A subsystem's page to fill with buttons, such as for an alarm or a pool. */
export const blankSubsystem = (roomId) => ({ name: '', icon: 'zap', subsystem: true, roomId, endpoint: null, deviceIds: [], controlId: null, volumeId: null, steps: [], endSteps: [] });
/** An activity that shows whether the garage doors are open, and opens and closes them. */
export const garageActivity = (doors, roomId) => ({ ...cameraActivity(doors, roomId), name: 'Garage', icon: 'garage' });

/** What an activity can be about, TVs that also show other devices included. Lights, shades and the like are endpoints too, but have pages of their own. */
export const mediaEndpoints = (home, roomId) => home.devices.filter((d) => offeredIn(home, roomId, d) && isPlayer(d) && !d.hidden && (d.kind === 'tv' || isEndpoint(home, d)));
export const cameras = (home, roomId) => home.devices.filter((d) => offeredIn(home, roomId, d) && isCamera(d) && !d.hidden);
/** An activity that shows cameras can have every camera in the home, whichever room it's in. */
export const allCameras = (home) => home.devices.filter((d) => isCamera(d) && !d.hidden);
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

/** Whether it's about music. A streaming box is for watching. */
export const isMusic = (endpoint) => endpoint?.kind === 'media' && !endpoint.meta.box;
/** The input of a sound bar or receiver that plays what the TV shows. */
export const tvInput = (d) => (d.meta.sources ?? []).find((s) => /\btv\b/i.test(s.name) && !/apple/i.test(s.name))?.id ?? '';

/**
 * Where the sound of a TV or a speaker goes when the activity's speakers say so, or undefined when they don't. The same TV
 * can use its own speakers in one activity and the receiver in another, so this wins over the cable that's saved.
 */
function speakersSay(home, from, saved, to, taken) {
  if (!to || (from.kind !== 'tv' && !isMusic(from)) || taken.some((id) => id !== from.id && sameBox(find(home, id) ?? {}, to))) return undefined;
  if (!isReceiver(to) || !isHub(to)) return from.kind === 'tv' || to.id === from.id ? null : undefined;
  const same = saved && find(home, saved.to) && (saved.to === to.id || sameBox(find(home, saved.to), to));
  return { to: to.id, source: same ? saved.source : from.kind === 'tv' ? tvInput(to) : matching(to, from.name) };
}

/** Where a device goes when nobody has said so yet: through the receiver if the room has one, otherwise into the TV. */
function guess(home, from, roomId, taken, speaker) {
  const here = home.devices.filter((d) => isHub(d) && !d.hidden && d.roomId === roomId && !taken.includes(d.id));
  const receiver = here.find(isReceiver);
  const tv = here.find((d) => d.kind === 'tv');
  if (from.kind === 'tv') return receiver ? { to: receiver.id, source: tvInput(receiver) } : null;
  if (isShown(from) || (from.kind === 'media' && !from.meta.box)) return null;
  // The speakers say which way to go: through that receiver, or straight into the TV.
  const via = speaker && isHub(speaker) && !taken.includes(speaker.id) ? (isReceiver(speaker) ? speaker : tv) : null;
  const to = isReceiver(from) ? tv : via ?? receiver ?? tv;
  return to ? { to: to.id, source: matching(to, from.name) } : null;
}

/**
 * Follows the cables from an endpoint.
 * @param endpoint `{ deviceId }`, or `{ name, out }` for something the app can't control
 * @param changes answers given just now, by key, which win over what's saved
 * @param speakerId the activity's speakers, once they're known
 * @returns one entry for each stop: its key, the device (null for a thing), where it goes, where it could go, and whether the speakers decide that (`fixed`)
 */
export function wiring(home, endpoint, roomId, changes = {}, speakerId = null) {
  const speaker = speakerId && find(home, speakerId);
  const stops = [];
  let key = endpoint.deviceId ?? THING;
  while (key && !stops.some((s) => s.key === key)) {
    const device = key === THING ? null : find(home, key);
    if (key !== THING && !device) break;
    const from = device ?? { kind: 'thing', name: endpoint.name ?? '', meta: {} };
    const taken = [...stops.map((s) => s.key), key];
    const saved = device ? device.out : endpoint.out;
    const says = device ? speakersSay(home, device, saved, speaker, taken) : undefined;
    let out = key in changes ? changes[key] : says !== undefined ? says : saved !== undefined ? saved : guess(home, from, roomId, taken, speaker);
    // Music stops at the receiver: nobody needs the TV on for that.
    const ends = isReceiver(from) && isMusic(find(home, endpoint.deviceId));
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

/** What you'd hear with these cables: the receiver, or else the TV, or else the thing itself. */
export function heardFrom(stops) {
  const devices = stops.map((s) => s.device).filter(Boolean);
  return devices.find((d) => d.kind === 'receiver' && isLoud(d)) ?? stops.slice(1).map((s) => s.device).find((d) => d && isLoud(d)) ?? (stops[0]?.device && isLoud(stops[0].device) ? stops[0].device : null);
}
/** The speakers to choose from. Music from a speaker is heard there, or through the receiver it's plugged into. */
export function speakersFor(home, endpoint, roomId) {
  const from = endpoint && find(home, endpoint.deviceId);
  return speakersIn(home, roomId).filter((d) => !isMusic(from) || d.id === from.id || (isReceiver(d) && isHub(d)));
}
