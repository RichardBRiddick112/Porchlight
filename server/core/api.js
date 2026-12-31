// Every action the screen can ask for. "member" actions are for everyone in the home, "owner" actions change settings.
import { showCamera } from './cameras.js';
import { followRoom } from './entry.js';
import { chooseRooms, fillZone, putInZone, unshare } from './equipment-zones.js';
import { UserError } from './errors.js';
import { newId } from './hub.js';
import { cleanNotifyStep } from './notifications.js';
import { cleanCommand } from './commands.js';
import { askToAllow, refuseDoors } from './doors.js';
import { isGarage, saysOpen } from './garage.js';
import { cleanIcon, saveIcon } from './icons.js';
import { forgetGroup, forgetScene, groupUsedOn, sceneUsedOn } from './item-lists.js';
import { cleanAddress, cleanEmailStep, cleanMail, publicMail } from './mail.js';
import { musicApi } from './music.js';
import { buttonOn, isShared, saveCustom, saveFavorites, saveItems, savePage } from './pages.js';
import { cleanButton, cleanRemote, contactsOf, libraryButtons, orderToTry, REMOTE_KINDS, TESTS } from './remote.js';
import { Services } from './services.js';
import { parseClock } from './time.js';
import { cleanDeviceTrigger } from './triggers.js';
import { Voice } from './voice.js';
import { WEATHER_EVENTS } from './weather.js';

const text = (value, what, max = 60) => {
  const t = String(value ?? '').trim();
  if (!t) throw new UserError(`Please give it a ${what}.`);
  return t.slice(0, max);
};
const number = (value, min, max, what) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${what} should be between ${min} and ${max}.`);
  return n;
};
/** What someone filled in on a form: text, or the text of files. */
const strings = (values) => Object.fromEntries(Object.entries(values ?? {}).filter(([, v]) => typeof v === 'string' || Array.isArray(v)));
const upsert = (list, item) => {
  const at = list.findIndex((x) => x.id === item.id);
  if (at < 0) list.push(item); else list[at] = item;
  return item;
};
const find = (list, id, what) => list.find((x) => x.id === id) ?? (() => { throw new UserError(`That ${what} isn't here any more.`, 'missing'); })();

function cleanTrigger(hub, t = {}) {
  const days = [...new Set((t.days ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (t.type === 'time') {
    if (parseClock(t.at) === null) throw new UserError('Please pick a time.');
    return { type: 'time', at: t.at, days };
  }
  if (t.type === 'sunrise' || t.type === 'sunset') {
    if (hub.data.home.lat === null) throw new UserError('Set your town in Settings first, so sunrise and sunset are right.');
    return { type: t.type, offset: number(t.offset ?? 0, -180, 180, 'Minutes'), days };
  }
  if (t.type === 'device') {
    const d = hub.device(t.deviceId);
    return cleanDeviceTrigger(d, t);
  }
  if (t.type === 'weather') {
    const event = Object.hasOwn(WEATHER_EVENTS, String(t.event)) && WEATHER_EVENTS[t.event];
    if (!event) throw new UserError('Please choose what the weather should do.');
    return { type: 'weather', event: t.event, ...(event.number && { value: number(t.value, ...event.number) }) };
  }
  if (t.type === 'event') return { type: 'event', edge: t.edge === 'end' ? 'end' : 'start', before: number(t.before ?? 0, 0, 2880, 'Minutes'), words: String(t.words ?? '').trim().slice(0, 60) };
  throw new UserError('Please choose when this should happen.');
}

function cleanCondition(c = { type: 'always' }) {
  if (c.type === 'between') {
    if (parseClock(c.from) === null || parseClock(c.to) === null) throw new UserError('Please pick both times.');
    return { type: 'between', from: c.from, to: c.to };
  }
  if (c.type === 'dry') return { type: 'dry', hours: number(c.hours ?? 12, 1, 24, 'The number of hours') };
  return { type: ['dark', 'light'].includes(c.type) ? c.type : 'always' };
}

/** @param opens whether this list may open doors at all. Whoever saves it checks that the owner allowed it. */
function cleanAction(hub, a = {}, { opens = false } = {}) {
  const checked = (step) => {
    const doors = opens ? [] : hub.doorsOpened([step]);
    if (doors.length) throw refuseDoors('an activity or a button', doors);
    return step;
  };
  if (a.type === 'device') {
    const d = hub.device(a.deviceId);
    const set = cleanCommand(d, a.set);
    return checked({ type: 'device', deviceId: d.id, set });
  }
  if (a.type === 'scene') return checked({ type: 'scene', sceneId: find(hub.data.scenes, a.sceneId, 'scene').id });
  if (a.type === 'group') {
    if (a.roomId) find(hub.data.rooms, a.roomId, 'room');
    return { type: 'group', target: a.target === 'lights' ? 'lights' : 'everything', roomId: a.roomId || null, on: Boolean(a.on) };
  }
  if (a.type === 'activity') {
    if (a.activityId) return { type: 'activity', activityId: find(hub.data.activities, a.activityId, 'activity').id };
    return { type: 'activity', activityId: null, roomId: find(hub.data.rooms, a.roomId, 'room').id };
  }
  if (a.type === 'sleep') return { type: 'sleep', groupId: hub.naturalLight.group(a.groupId).id, on: Boolean(a.on) };
  if (a.type === 'email') return cleanEmailStep(hub.data, a);
  if (a.type === 'notify') return cleanNotifyStep(hub.data, a);
  if (a.type === 'wait') return { type: 'wait', minutes: number(a.minutes, 1, 720, 'Minutes') };
  throw new UserError('Please choose what to do.');
}

/** Keeps that the owner allowed it, but only while it opens something, so a door that's added later is asked about again. */
function allowDoors(hub, item, kind, steps, allowed) {
  const doors = hub.doorsOpened(steps);
  if (!doors.length) return;
  if (allowed !== true) throw askToAllow(kind, doors);
  item.opensDoors = true;
}

/** A step of an activity. Unlike an automation it counts in seconds, can repeat a button and can send web requests. */
function cleanStep(hub, a = {}) {
  if (a.type === 'wait') return { type: 'wait', seconds: number(a.seconds, 0.5, 600, 'Seconds') };
  if (a.type === 'web') {
    let url;
    try { url = new URL(String(a.url).trim()); } catch { throw new UserError('Please type a full web address, such as http://192.168.1.20/on.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new UserError('The web address should start with http:// or https://.');
    const method = ['GET', 'POST', 'PUT'].includes(a.method) ? a.method : 'GET';
    return { type: 'web', method, url: url.href.slice(0, 1000), body: method === 'GET' ? '' : String(a.body ?? '').slice(0, 4000) };
  }
  if (a.type === 'email') throw new UserError('Only automations can send emails.');
  if (a.type === 'notify') throw new UserError('Only automations can send notifications.');
  if (a.type === 'activity') throw new UserError("An activity can't start another activity.");
  const step = cleanAction(hub, a);
  if (step.type === 'device' && Number(a.retries) > 0) step.retries = Math.round(number(a.retries, 1, 5, 'The number of extra tries'));
  if (step.set?.key || step.set?.raw) step.times = Math.round(number(a.times ?? 1, 1, 30, 'The number of presses'));
  return step;
}

function cleanActivity(hub, input, old) {
  const known = (id) => (id ? hub.device(id).id : null);
  const steps = (list) => (Array.isArray(list) ? list : []).slice(0, 60).map((s) => cleanStep(hub, s));
  const a = {
    id: old?.id ?? newId(), name: text(input.name, 'name', 30), icon: cleanIcon(hub.data, input.icon, 'tv'), roomId: find(hub.data.rooms, input.roomId, 'room').id,
    deviceIds: [...new Set((input.deviceIds ?? []).map(known))], controlId: known(input.controlId), volumeId: known(input.volumeId),
    endpoint: cleanEndpoint(hub, input.endpoint), steps: steps(input.steps), endSteps: steps(input.endSteps),
    ...(input.subsystem === true && { subsystem: true }), ...(old?.items && { items: old.items }), ...(old?.buttons && { buttons: old.buttons }),
  };
  if (!a.steps.length && !a.subsystem && !a.deviceIds.some((id) => hub.device(id).kind === 'camera' || isGarage(hub.device(id)))) throw new UserError('Choose at least one device or step for this activity.');
  return a;
}

const MOST_BUTTONS = 60;
const LONGEST_WAIT = 10;
/** The owner's buttons above the arrows. Each has a name and does one thing or a few in a row. */
function cleanButtons(hub, list) {
  if (!Array.isArray(list)) throw new UserError('Please choose the buttons to show.');
  if (list.length > MOST_BUTTONS) throw new UserError(`There’s room for ${MOST_BUTTONS} buttons. Remove one first.`);
  const clean = list.map((b) => cleanOwnButton(hub, b));
  if (new Set(clean.map((b) => b.id)).size < clean.length) throw new UserError('Each button can only be there once.');
  return clean;
}
/** A name, and one thing to do or a few in a row. */
function cleanOwnButton(hub, b) {
  const steps = (Array.isArray(b?.steps) ? b.steps : []).slice(0, 10).map((s) => cleanStep(hub, s));
  const name = text(b?.name, 'name for the button', 20);
  if (!steps.some((s) => s.type !== 'wait')) throw new UserError(`Choose what “${name}” should do.`);
  if (steps.reduce((sum, s) => sum + (s.type === 'wait' ? s.seconds : 0), 0) > LONGEST_WAIT) throw new UserError(`A button can wait ${LONGEST_WAIT} seconds at most.`);
  return { id: /^[\w-]{1,40}$/.test(b.id ?? '') ? b.id : newId(), name, steps };
}

/** A button someone makes for themselves. Anyone can switch the devices, but reaching other things in the network is up to the owner. */
function cleanFavorite(hub, b, user) {
  const clean = cleanOwnButton(hub, b);
  if (user.role !== 'owner' && clean.steps.some((s) => s.type === 'web')) throw new UserError('Only the owner of this home can make buttons that send a web request.');
  return clean;
}

/** Where a device is plugged in: the next device and the input on that one, or null for nowhere. */
function cleanOut(hub, out, id = null) {
  if (!out) return null;
  const to = hub.device(out.to);
  if (to.id === id) throw new UserError("A device can't be plugged into itself.");
  if (!to.caps.includes('source')) throw new UserError(`${to.name} has no inputs.`);
  return { to: to.id, source: text(out.source, 'input', 200) };
}
/** What an activity is about: a device, or the name of something the app can't control. */
function cleanEndpoint(hub, e) {
  if (!e) return null;
  if (e.deviceId) return { deviceId: hub.device(e.deviceId).id };
  return { name: text(e.name, 'name', 30), out: cleanOut(hub, e.out) };
}

function adapter(hub, id) {
  const { conn, api } = hub.equipment(id);
  if (!api?.outputs) throw new UserError(`${conn.name} isn't connected right now. Check that it has power.`, 'offline');
  return api;
}
function codesFor(codes, kind) {
  if (!codes || !REMOTE_KINDS.some((k) => k.value === kind)) throw new UserError('There are no codes for that kind of device.');
  return codes;
}
/** A radio network of our own, such as Zigbee, that devices are added to. */
function radio(hub, id) {
  const { conn, api } = hub.equipment(id);
  if (!api?.network) throw new UserError(`${conn.name} isn't connected right now.`, 'offline');
  return api.network;
}
async function codeSet(codes, { kind, brand, file }) {
  const found = (await codesFor(codes, kind).sets(kind, brand)).find((s) => s.file === file);
  if (!found) throw new UserError('Those codes aren’t in the list any more.', 'missing');
  return found;
}
/** Adds or changes a device behind an adapter. Its buttons are saved one by one, with `part.button`. */
async function saveRemote(hub, conn, spec, input, codes) {
  const old = conn.parts?.find((p) => p.id === input.id);
  if (input.id && !old) throw new UserError("That device isn't here any more.", 'missing');
  if (!spec.kinds.some((k) => k.value === input.kind)) throw new UserError('Please choose what it is.');
  const part = {
    id: old?.id ?? `r${newId()}`, name: text(input.name, 'name'), kind: input.kind, roomId: input.roomId ? find(hub.data.rooms, input.roomId, 'room').id : null,
    ...cleanRemote({ kind: input.kind, link: input.link ?? old?.link, output: input.output ?? old?.output, repeat: input.repeat, serial: input.serial, relay: input.relay, buttons: old?.buttons ?? [] }, old),
  };
  const twin = part.link === 'serial' && conn.parts?.find((p) => p.id !== part.id && p.link === 'serial' && p.output === part.output);
  if (twin) throw new UserError(`${twin.name} already uses that serial port. Only one device fits on it.`);
  const rival = conn.parts?.find((p) => p.id !== part.id && contactsOf(p).some((o) => contactsOf(part).includes(o)));
  if (rival) throw new UserError(`${rival.name} already uses that relay.`);
  if (input.codes) {
    if (part.link !== 'ir') throw new UserError('Codes from the list are for infrared outputs.');
    part.buttons = libraryButtons(await codeSet(codes, input.codes), part.buttons, newId);
  }
  hub.saveParts(conn.id, [part]);
  return { id: part.id, buttons: part.buttons?.length };
}

const usesActivity = (hub, test) => hub.data.automations.find((a) => a.actions.some((s) => s.type === 'activity' && test(s)));

export const publicDriver = (d) => ({
  type: d.type, name: d.name, category: d.category ?? 'other', blurb: d.blurb ?? '', steps: d.steps ?? [], fields: d.fields ?? [], pairing: d.pairing ?? null, note: d.note ?? '', shared: Boolean(d.shared), parts: d.parts ?? null, network: d.network ?? null, version: d.version ?? '', notes: d.notes ?? '',
  ...(d.service && { service: d.service, order: d.order ?? 9, source: d.source ?? null }),
});

/** @param services.discover / services.searchCities are supplied by whichever host runs the hub. */
export function createApi(hub, services) {
  const voice = new Voice(hub, services.voice);
  hub.voice = voice;
  /** A device that people can talk through, such as Home Assistant Voice. */
  const talker = (id) => {
    const d = hub.device(id);
    const api = hub.runtime.get(d.connId)?.api;
    if (!d.meta.voice || !api?.voice) throw new UserError(`Nobody can talk through ${d.name}.`);
    return { d, api };
  };
  const told = () => { if (!hub.notifications) throw new UserError('Notifications don’t work here.'); return hub.notifications; };
  const member = {
    // Everyone has notifications of their own, see notifications.js.
    'push.key': () => ({ key: told().key(), home: hub.data.homeId, name: hub.data.home.name }),
    'push.add': (args, user) => told().add(args, user),
    'push.remove': ({ id }, user) => told().remove(id, user),
    'push.test': (args, user) => told().test(args, user),
    'notice.save': (args, user) => told().save(args, { trigger: cleanTrigger(hub, args.trigger), condition: cleanCondition(args.condition) }, user),
    'notice.toggle': (args, user) => told().toggle(args, user),
    'notice.delete': ({ id }, user) => told().delete(id, user),
    'notice.tells': ({ what, on }, user) => told().setTells(what, on, user),
    'device.command': ({ id, set }, user) => {
      if (set?.raw !== undefined && user.role !== 'owner') throw new UserError('Only the owner of this home can send custom codes.', 'forbidden');
      return hub.command(id, set, user.name, { hand: true });
    },
    ...musicApi(hub),
    'activity.start': ({ id }, user) => { hub.activities.start(id, user.name); },
    /** For something that's playing already. */
    'activity.join': ({ id }) => { hub.activities.join(id); return { joined: true }; },
    'activity.stop': ({ roomId }, user) => { hub.activities.stop(roomId, user.name); },
    /** One of the owner's buttons. Anyone may press it, also when it sends a custom code, because the owner chose what it does. */
    'activity.press': ({ id, buttonId }, user) => hub.activities.press(id, buttonId, user.name),
    /** A button on a page itself, by the page's name: "custom:<id>", "activity:<id>", "home" for someone's own favorites or "home:all" for everyone's. */
    'page.press': ({ page, id }, user) => hub.activities.pressButton(buttonOn(hub.data, page, id, user), user.name),
    'icon.get': ({ id }) => ({ image: (Object.hasOwn(hub.data.icons, id) && hub.data.icons[id].image) || '' }),
    'group.command': ({ target, roomId, on }, user) => hub.group({ target, roomId, on: Boolean(on) }, user.name),
    'scene.run': ({ id }, user) => hub.runScene(id, user.name),
    /** Lights that follow the day: ending a change by hand, and making a group as dim and warm as it goes. */
    'natural.follow': ({ id }) => { hub.naturalLight.follow(id); },
    'natural.sleep': ({ id, on }, user) => { hub.naturalLight.sleep(id, Boolean(on), user.name); },
    /** Anyone can do what there is to do, or put it off for a week. */
    'reminder.done': ({ id }, user) => hub.reminders.done(id, user.name),
    'reminder.later': ({ key }) => { hub.reminders.later(String(key)); },
    /** What this person added below the main part of a page, or to their home page. Only their own account changes. */
    'page.save': ({ page, items }, user) => { savePage(hub.data, user, String(page), items, (b) => cleanFavorite(hub, b, user)); hub.changed(); },
    /** Someone said something. The answer is meant to be heard. */
    'voice.say': (args, user) => voice.say(args, user),
    'history.list': () => hub.data.activity,
    // The weather and calendars, in services.js. A calendar belongs to whoever connects it, so everyone can.
    'service.types': (_, user) => Object.values(hub.drivers).filter((d) => d.service && Services.may(user, d.service)).map(publicDriver).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)),
    'service.add': async ({ type, config }, user) => { const { id, name } = await hub.services.add(type, config ?? {}, user); return { id, name }; },
    'service.config': ({ id }, user) => hub.configuration(hub.services.own(id, user).id),
    'service.configure': ({ id, name, values }, user) => hub.configure(hub.services.own(id, user).id, { name: name === undefined ? undefined : text(name, 'name'), values: strings(values), homeHost: services.homeHost }),
    'service.show': ({ id, calendar, who }, user) => hub.services.show(id, calendar, who, user),
    'calendar.events': (range, user) => hub.services.look(user, range),
    'service.retry': ({ id }, user) => hub.reopen(hub.services.own(id, user).id),
    'service.remove': ({ id }, user) => hub.removeConnection(hub.services.own(id, user).id),
    /** What the comment at the top of an integration file says: how to connect it, and what changed. */
    'integration.notes': ({ type }, user) => {
      const d = Object.hasOwn(hub.drivers, String(type)) ? hub.drivers[type] : null;
      if (user.role !== 'owner' && d?.service !== 'calendar') throw new UserError('Only the owner of this home can change that.', 'forbidden');
      if (!d) throw new UserError('The integration for this device isn’t loaded. See Settings, Integrations.', 'missing');
      return { name: d.name, version: d.version ?? '', notes: d.notes ?? '' };
    },
  };
  const owner = {
    'home.update': async (args) => {
      const { home } = hub.data;
      if (args.name !== undefined) home.name = text(args.name, 'name');
      if (args.units !== undefined) home.units = args.units === 'C' ? 'C' : 'F';
      if (args.clock !== undefined) home.clock = args.clock === '24' ? '24' : '12';
      if (args.network !== undefined) home.network = services.cleanNetwork(args.network);
      if (args.city) {
        const lat = number(args.city.lat, -90, 90, 'Latitude');
        const lon = number(args.city.lon, -180, 180, 'Longitude');
        Object.assign(home, { city: text(args.city.label, 'town'), lat, lon, tz: services.timeZone(lat, lon) });
      }
      hub.changed();
      if (args.city) await hub.services.moved();
    },
    /** The bar along the bottom: the order of its buttons, and whether the last one used moves to the front. */
    'home.bar': ({ order, recent }) => {
      const bar = { ...hub.data.home.bar };
      if (order !== undefined) {
        if (!Array.isArray(order)) throw new UserError('Please choose an order.');
        bar.order = [...new Set(order.map((k) => String(k).slice(0, 80)))].slice(0, 200);
      }
      if (recent !== undefined) bar.recent = Boolean(recent);
      hub.data.home.bar = bar;
      hub.changed();
    },
    'setup.finish': () => { hub.data.setupDone = true; hub.changed(); },
    'city.search': ({ query }) => services.searchCities(String(query ?? '')),

    'device.update': ({ id, name, roomId, shared, zoneId, rooms, hidden, offRoom, offSecurity, keepOn, inBar, out, section, kind, sensor, opposite }) => {
      hub.device(id);
      const d = hub.data.devices[id];
      if (name !== undefined) { d.name = text(name, 'name'); d.renamed = true; }
      const before = d.roomId;
      if (roomId !== undefined) d.roomId = roomId ? find(hub.data.rooms, roomId, 'room').id : null;
      // Not on its room's page, such as a receiver that activities take care of. Everything else still offers it.
      if (offRoom !== undefined) d.offRoom = Boolean(offRoom);
      if (d.roomId !== before || !d.offRoom) delete d.offRoom;
      // A camera that isn't on the Security page. Activities and everything else still have it.
      if (offSecurity !== undefined) { if (offSecurity && d.kind === 'camera') d.offSecurity = true; else delete d.offSecurity; }
      // Seen by every room, or only some. Choosing a room for it ends that.
      if (shared && !d.roomId) { if (zoneId !== undefined) putInZone(hub.data, d, zoneId); d.shared = true; }
      else if (shared !== undefined || d.roomId) { const { rooms: before } = d; unshare(d); if (before && isShared(hub.data, d)) d.rooms = before; }
      if (rooms !== undefined && isShared(hub.data, d)) chooseRooms(hub.data, d, rooms);
      if (hidden !== undefined) d.hidden = Boolean(hidden);
      if (out !== undefined) d.out = cleanOut(hub, out, id);
      if (section !== undefined) {
        const next = (section === 'fans' && d.kind !== 'cover') || (section === 'garage' && d.kind === 'cover') ? section : null;
        // Until now the app only guessed where it is, unless it can be sent to an exact position.
        if (next === 'garage' && d.section !== 'garage' && !d.caps.includes('position')) hub.setState(id, { position: null });
        d.section = next;
      }
      // Which sensor knows whether this garage door is open.
      if (sensor) {
        if (!isGarage(d)) throw new UserError(`${d.name} isn’t a garage door. Choose “A garage door or gate” under Name and room first.`);
        const s = hub.device(sensor);
        if (d.sensor !== s.id && !saysOpen(s)) throw new UserError(`${s.name} can’t tell if a door is open. Choose a sensor, an alarm zone, or something that’s on or off.`);
        if (d.sensor !== s.id) delete d.reverse;
        d.sensor = s.id;
      } else if (sensor === null || !isGarage(d)) { delete d.sensor; delete d.reverse; }
      // Said about the door, because that's where people see that it's wrong.
      if (opposite !== undefined && d.sensor) {
        if (saysOpen(hub.device(d.sensor)) === 'contact') hub.setOpposite(d.sensor, Boolean(opposite));
        else if (opposite) d.reverse = true; else delete d.reverse;
      }
      if (inBar !== undefined) d.inBar = Boolean(inBar);
      if (keepOn !== undefined) d.keepOn = Boolean(keepOn);
      if (kind !== undefined) {
        if (d.kind !== 'switch' || !['light', 'fan', 'media', 'switch'].includes(kind)) throw new UserError("That can't be changed for this device.");
        d.kindChoice = kind === 'switch' ? null : kind;
        d.keepOn = kind === 'switch';
      }
      if (d.roomId !== before) followRoom(hub, id, before);
      hub.changed();
    },

    'room.save': ({ id, name, icon, deviceIds }) => {
      const room = { id: id ?? newId(), name: text(name, 'name', 30), icon: String(icon ?? 'home').slice(0, 20) };
      if (hub.data.rooms.some((r) => r.id !== room.id && r.name.toLowerCase() === room.name.toLowerCase())) throw new UserError('You already have a room with that name.');
      const rows = hub.data.rooms.find((r) => r.id === id)?.rows;
      if (rows) room.rows = rows;
      upsert(hub.data.rooms, room);
      if (Array.isArray(deviceIds)) {
        for (const d of Object.values(hub.data.devices)) {
          if (deviceIds.includes(d.id)) {
            const before = d.roomId;
            if (before !== room.id) delete d.offRoom;
            d.roomId = room.id;
            unshare(d);
            followRoom(hub, d.id, before);
          } else if (d.roomId === room.id) { d.roomId = null; delete d.offRoom; }
        }
      }
      hub.changed();
      return room;
    },
    'room.delete': ({ id }) => {
      if (hub.data.activities.some((a) => a.roomId === id)) throw new UserError('This room has activities. Delete them first, in Settings, Activities.');
      hub.data.rooms = hub.data.rooms.filter((r) => r.id !== id);
      for (const d of Object.values(hub.data.devices)) if (d.roomId === id) d.roomId = null;
      // A device that was only for this room is for none now, instead of suddenly for all of them.
      for (const d of Object.values(hub.data.devices)) if (d.rooms) d.rooms = d.rooms.filter((r) => r !== id);
      hub.changed();
    },
    /** The order of the rows (lights, fans, and so on) on a room's page, or on all of them. */
    'room.rows': ({ id, rows, everywhere }) => {
      const room = find(hub.data.rooms, id, 'room');
      if (!Array.isArray(rows)) throw new UserError('Please choose an order.');
      const order = [...new Set(rows.map((r) => String(r).slice(0, 20)))].slice(0, 20);
      if (everywhere) {
        hub.data.home.rows = order;
        for (const r of hub.data.rooms) delete r.rows;
      } else room.rows = order;
      hub.changed();
    },
    'room.order': ({ ids }) => {
      hub.data.rooms.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      hub.changed();
    },

    'scene.save': ({ id, name, icon, deviceIds, items, opensDoors }) => {
      const kept = (items ?? []).map((i) => ({ deviceId: hub.device(i.deviceId).id, set: cleanCommand(hub.device(i.deviceId), i.set) }));
      // Doors are chosen one by one, next to what the other devices are doing right now.
      const scene = { id: id ?? newId(), name: text(name, 'name', 30), icon: String(icon ?? 'sparkles').slice(0, 20), items: [...(deviceIds ? hub.capture(deviceIds.filter((d) => !kept.some((i) => i.deviceId === d))) : []), ...kept] };
      if (!scene.items.length) throw new UserError('Choose at least one device for this scene.');
      allowDoors(hub, scene, 'scene', scene.items, opensDoors);
      upsert(hub.data.scenes, scene);
      hub.changed();
      return scene;
    },
    'activity.save': (input) => {
      const old = hub.data.activities.find((a) => a.id === input.id);
      const a = cleanActivity(hub, input, old);
      if (old && old.roomId !== a.roomId && hub.data.current[old.roomId] === a.id) delete hub.data.current[old.roomId];
      upsert(hub.data.activities, a);
      hub.changed();
      return a;
    },
    /** The buttons on a subsystem's page itself, the same for everyone. */
    'activity.items': ({ id, items }) => { saveItems(hub.data, find(hub.data.activities, id, 'activity'), items, (b) => cleanOwnButton(hub, b)); hub.changed(); },
    /** The row above the arrows, the same for everyone. Without a list, it goes back to choosing the buttons by itself. */
    'activity.buttons': ({ id, buttons }) => {
      const a = find(hub.data.activities, id, 'activity');
      if (buttons === null) delete a.buttons; else a.buttons = cleanButtons(hub, buttons);
      hub.changed();
    },
    /** Does a single step right away, so it can be tried out while setting up. */
    'activity.try': async ({ step }, user) => {
      const s = cleanStep(hub, step);
      if (s.type === 'wait') return;
      const result = await hub.act(s, user.name);
      if (result?.failed?.length) throw new UserError(`${result.failed.join(', ')} didn't respond.`);
    },
    /** Runs the whole activity as it is on the screen, saved or not. The results are in the snapshot, under `test`. */
    'activity.test': ({ activity = {}, rounds = 1, fromOff = true }, user) => {
      const old = hub.data.activities.find((a) => a.id === activity.id);
      const a = cleanActivity(hub, { ...activity, name: String(activity.name ?? '').trim() || 'New activity' }, old);
      if (!a.steps.length || hub.activities.isSubsystem(a)) throw new UserError('This activity has no steps to test.');
      return { id: hub.activities.test.start(a, { rounds: Math.round(number(rounds, 1, 20, 'The number of times')), fromOff: Boolean(fromOff), saved: Boolean(old), by: user.name }) };
    },
    /** Ends the test. `off` also switches off what it used. */
    'activity.testStop': ({ off = false }) => { hub.activities.test.stop({ off: Boolean(off) }); },
    'activity.delete': ({ id }) => {
      const user = usesActivity(hub, (s) => s.activityId === id);
      if (user) throw new UserError(`"${user.name}" uses this activity. Change that automation first.`);
      hub.data.activities = hub.data.activities.filter((a) => a.id !== id);
      for (const [room, current] of Object.entries(hub.data.current)) if (current === id) delete hub.data.current[room];
      hub.changed();
    },
    /** Puts a camera on an activity that shows cameras, or takes it off. Without an activity, it makes the one for security cameras. */
    'activity.camera': ({ deviceId, id, on }) => { showCamera(hub, deviceId, id, Boolean(on)); hub.changed(); },
    'activity.order': ({ ids }) => {
      const at = (a) => { const i = ids.indexOf(a.id); return i < 0 ? Infinity : i; };
      hub.data.activities.sort((a, b) => at(a) - at(b) || 0);
      hub.changed();
    },

    /** A page of the household's own, which starts blank. Its button is in the bar at the bottom. */
    'custom.save': ({ id, name, icon }) => {
      const old = id && find(hub.data.customPages, id, 'page');
      if (!old && hub.data.customPages.length >= 30) throw new UserError('There’s room for 30 pages. Delete one first.');
      const page = { id: old ? old.id : newId(), name: text(name, 'name', 20), icon: cleanIcon(hub.data, icon, 'sparkles'), items: old ? old.items : [] };
      upsert(hub.data.customPages, page);
      hub.changed();
      return page;
    },
    'custom.items': ({ id, items }) => { saveCustom(hub.data, find(hub.data.customPages, id, 'page'), items, (b) => cleanOwnButton(hub, b)); hub.changed(); },
    /** The favorites on the home page that everyone sees. */
    'favorites.save': ({ items }) => { saveFavorites(hub.data, items, (b) => cleanOwnButton(hub, b)); hub.changed(); },
    'custom.delete': ({ id }) => { hub.data.customPages = hub.data.customPages.filter((p) => p.id !== id); hub.changed(); },
    'icon.save': ({ image }) => { const saved = saveIcon(hub.data, image); hub.changed(); return saved; },

    'scene.delete': ({ id }) => {
      const on = sceneUsedOn(hub.data, id);
      if (on) throw new UserError(`A button ${on} uses this scene. Change that button first.`);
      const act = hub.data.activities.find((a) => [...a.steps, ...a.endSteps, ...(a.buttons ?? []).flatMap((b) => b.steps)].some((s) => s.sceneId === id));
      if (act) throw new UserError(`"${act.name}" uses this scene. Change that activity first.`);
      const user = hub.data.automations.find((a) => a.actions.some((s) => s.sceneId === id));
      if (user) throw new UserError(`"${user.name}" uses this scene. Change that automation first.`);
      hub.data.scenes = hub.data.scenes.filter((s) => s.id !== id);
      forgetScene(hub.data, id);
      hub.changed();
    },

    'natural.enable': ({ on }) => hub.naturalLight.enable(Boolean(on)),
    'natural.save': (group) => hub.naturalLight.save(group),
    'natural.delete': ({ id }) => {
      const uses = (s) => s.groupId === id;
      const on = groupUsedOn(hub.data, id);
      if (on) throw new UserError(`A button ${on} uses this group. Change that button first.`);
      const act = hub.data.activities.find((a) => [...a.steps, ...a.endSteps, ...(a.buttons ?? []).flatMap((b) => b.steps)].some(uses));
      if (act) throw new UserError(`"${act.name}" uses this group. Change that activity first.`);
      const rule = hub.data.automations.find((a) => a.actions.some(uses));
      if (rule) throw new UserError(`"${rule.name}" uses this group. Change that automation first.`);
      hub.naturalLight.remove(id);
      forgetGroup(hub.data, id);
      hub.changed();
    },

    'reminder.save': (args) => hub.reminders.save(args),
    'reminder.delete': ({ id }) => { hub.reminders.remove(id); },
    /** Which sensors to hear about, and who also gets an email. */
    'reminder.watch': ({ what, deviceIds }) => { hub.reminders.watch(what, deviceIds); },
    'reminder.people': ({ people }) => { hub.reminders.setPeople(people); },

    'voice.get': () => voice.get(),
    /** The models that AI software in the home has. */
    'voice.models': ({ url }) => voice.models(url),
    /** Only saved once the AI answered. */
    'voice.save': ({ values }) => voice.save(values),
    'voice.remove': () => { hub.data.voice = null; voice.keep(false); },
    /** What the AI reads about this home, what the owner added to it, and what didn't work. */
    'voice.guide': () => voice.guide(),
    'voice.notes': ({ notes }) => voice.saveNotes(notes),
    'voice.keep': ({ on }) => voice.keep(on),
    'voice.forget': () => voice.forget(),
    /** A device with a microphone: whether it listens, its wake words, and what keeps it from working. */
    'voice.device': ({ id }) => { const { d, api } = talker(id); return api.voice(d.nativeId); },
    'voice.device.save': async ({ id, on, word }) => {
      const { d, api } = talker(id);
      hub.reach(d);
      await api.setVoice(d.nativeId, { ...(on !== undefined && { on: Boolean(on) }), ...(word !== undefined && { word: String(word) }) });
    },

    'mail.get': () => publicMail(hub.data.mail),
    /** Only saved once a test email got out, so a wrong password shows up here and not when something happens. */
    'mail.save': async ({ values, to }) => {
      const mail = cleanMail(values, hub.data.mail);
      await hub.mailer.test(mail, cleanAddress(to));
      hub.data.mail = mail;
      hub.changed();
    },
    'mail.remove': () => { hub.data.mail = null; hub.changed(); },

    'automation.save': (input) => {
      if (!input.actions?.length) throw new UserError('Choose at least one thing to do.');
      const old = hub.data.automations.find((a) => a.id === input.id);
      const a = {
        id: old?.id ?? newId(), name: text(input.name, 'name'), enabled: input.enabled !== false,
        trigger: cleanTrigger(hub, input.trigger), condition: cleanCondition(input.condition),
        actions: input.actions.slice(0, 20).map((s) => cleanAction(hub, s, { opens: true })), lastRun: old?.lastRun ?? null,
      };
      allowDoors(hub, a, 'automation', a.actions, input.opensDoors);
      hub.automations.reset(a.id);
      upsert(hub.data.automations, a);
      hub.changed();
      return a;
    },
    'automation.toggle': ({ id, enabled }) => {
      find(hub.data.automations, id, 'automation').enabled = Boolean(enabled);
      hub.automations.reset(id);
      hub.changed();
    },
    'automation.run': ({ id }) => { hub.automations.run(find(hub.data.automations, id, 'automation'), new Date(), { force: true }); },
    'automation.delete': ({ id }) => {
      hub.automations.reset(id);
      hub.data.automations = hub.data.automations.filter((a) => a.id !== id);
      hub.changed();
    },

    'connection.types': () => Object.values(hub.drivers).filter((d) => !d.service).map((d) => ({ ...publicDriver(d), remembered: Object.keys(hub.data.shared[d.type] ?? {}).filter((k) => d.fields?.some((f) => f.key === k)) })),
    'connection.add': async ({ type, config }) => {
      if (hub.drivers[type]?.service) throw new UserError('Add this in Settings, Weather and calendars.');
      const conn = await hub.addConnection(type, config ?? {});
      return conn.ask ? { ask: conn.ask } : { id: conn.id, name: conn.name };
    },
    'connection.config': ({ id }) => hub.configuration(id),
    'connection.configure': ({ id, name, values, pair, anyway }) => {
      return hub.configure(id, { name: name === undefined ? undefined : text(name, 'name'), values: strings(values), pair: Boolean(pair), anyway: Boolean(anyway), homeHost: services.homeHost });
    },
    'connection.retry': ({ id }) => hub.reopen(id),
    'connection.rename': ({ id, name }) => { find(hub.data.connections, id, 'connection').name = text(name, 'name'); hub.changed(); },
    /** Marks something as shared by several rooms, or as an ordinary device again. */
    'connection.share': ({ id, shared, zoneId }) => {
      const { conn } = hub.equipment(id);
      if (!shared) delete conn.zoneId; else if (zoneId !== undefined) putInZone(hub.data, conn, zoneId);
      conn.shared = Boolean(shared);
      if (!shared) for (const d of Object.values(hub.data.devices)) if (d.connId === id && !d.shared) delete d.rooms;
      hub.changed();
    },
    /** `connIds` and `deviceIds` are everything that's in it. */
    'equipmentZone.save': ({ id, name, connIds, deviceIds }) => {
      const zones = hub.data.equipmentZones;
      if (id) find(zones, id, 'equipment zone');
      else if (zones.length >= 30) throw new UserError('There’s room for 30 equipment zones. Delete one first.');
      const zone = { id: id ?? newId(), name: text(name, 'name', 30) };
      if (zones.some((z) => z.id !== zone.id && z.name.toLowerCase() === zone.name.toLowerCase())) throw new UserError('You already have an equipment zone with that name.');
      upsert(zones, zone);
      if (Array.isArray(connIds) && Array.isArray(deviceIds)) fillZone(hub.data, zone.id, connIds, deviceIds);
      hub.changed();
      return zone;
    },
    'equipmentZone.delete': ({ id }) => {
      fillZone(hub.data, id, [], []);
      hub.data.equipmentZones = hub.data.equipmentZones.filter((z) => z.id !== id);
      hub.changed();
    },
    'part.find': ({ id }) => hub.findParts(id),
    /** Adds loads or zones, or changes them. `roomName` makes that room if it isn't there yet. */
    'part.save': async ({ id, parts, check }) => {
      const { conn, spec, api } = hub.equipment(id);
      if (!spec) throw new UserError(`${conn.name} has nothing to add.`);
      // A box can be an adapter for other devices, or have those next to its own zones.
      const first = parts?.[0] ?? {};
      const adapterFor = spec.outputs ? spec : first.link || conn.parts?.find((p) => p.id === first.id)?.link ? spec.behind : null;
      if (adapterFor) return saveRemote(hub, conn, adapterFor, first, services.codes);
      if (!Array.isArray(parts) || !parts.length) throw new UserError(`Choose at least one ${spec.word}.`);
      const clean = parts.slice(0, 300).map((p) => {
        const key = String(p.id ?? '').trim();
        if (!/^[\w-]{1,40}$/.test(key) || key === 'main' || (spec.manual && !/^[1-9]\d{0,8}$/.test(key))) throw new UserError(`Please type the ${spec.manual?.label ?? 'number'}, such as 12.`);
        if (spec.kinds && !spec.kinds.some((k) => k.value === p.kind)) throw new UserError(`Please choose what kind of ${spec.word} it is.`);
        return { id: key, name: text(p.name, 'name'), kind: spec.kinds ? p.kind : '', roomId: p.roomId ? find(hub.data.rooms, p.roomId, 'room').id : null, roomName: p.roomId ? '' : String(p.roomName ?? '').trim().slice(0, 30) };
      });
      if (new Set(clean.map((p) => p.id)).size < clean.length) throw new UserError(`Each ${spec.word} can only be added once.`);
      if (check) for (const p of clean) await api?.check?.(p);
      for (const p of clean) {
        const { roomName } = p;
        delete p.roomName;
        if (!roomName) continue;
        const room = hub.data.rooms.find((r) => r.name.toLowerCase() === roomName.toLowerCase()) ?? upsert(hub.data.rooms, { id: newId(), name: roomName, icon: 'home' });
        p.roomId = room.id;
      }
      hub.saveParts(id, clean);
    },
    // For equipment behind an infrared or serial adapter. Each part is a device made of buttons, and each button is a code.
    'part.get': ({ id, partId }) => hub.part(id, partId),
    'part.outputs': ({ id }) => adapter(hub, id).outputs(),
    'part.learn': async ({ id, stop }) => {
      const api = adapter(hub, id);
      if (stop) { api.stopLearning?.(); return null; }
      return { code: await api.learn() };
    },
    /** Sends a code before it's saved, to see if the device reacts. */
    'part.try': ({ id, partId, code }) => {
      const part = hub.part(id, partId);
      return adapter(hub, id).send(part, cleanButton(part, { name: 'Test', code }, newId).code);
    },
    // Codes for the remotes of many brands, so most people don't have to teach any buttons.
    'codes.brands': ({ kind }) => codesFor(services.codes, kind).brands(kind),
    /** `models` are the files with a model number. `order` is what to try, one after the other, when it isn't one of those. */
    'codes.sets': async ({ kind, brand }) => {
      const sets = await codesFor(services.codes, kind).sets(kind, brand);
      const show = ({ file, model, notes, buttons }) => ({ file, model: model ?? null, notes, count: Object.keys(buttons).length, has: TESTS.filter((b) => buttons[b]), inputs: Object.keys(buttons).filter((b) => b.startsWith('input:')).map((b) => b.slice(6)) });
      return { models: sets.filter((s) => s.model).map(show).sort((a, b) => a.model.localeCompare(b.model, 'en', { numeric: true, sensitivity: 'base' })), order: orderToTry(sets).map(show) };
    },
    /** Sends one button of a set through an output, to find out which set a device listens to. */
    'codes.try': async ({ id, output, repeat, kind, brand, file, button }) => {
      const api = adapter(hub, id);
      const part = { name: 'Test', kind, ...cleanRemote({ kind, link: 'ir', output, repeat, buttons: [] }) };
      const found = libraryButtons(await codeSet(services.codes, { kind, brand, file }), [], newId).find((b) => b.id === button || (b.id.startsWith('input-') && `input:${b.name}` === button));
      if (!found) throw new UserError('This set of codes doesn’t have that button.');
      return api.send(part, found.code);
    },
    'part.button': ({ id, partId, button, remove }) => {
      const part = hub.part(id, partId);
      if (remove) part.buttons = (part.buttons ?? []).filter((b) => b.id !== remove);
      else {
        if (part.buttons?.length >= 150) throw new UserError('That’s as many buttons as one device can have.');
        const clean = cleanButton(part, button ?? {}, newId);
        upsert(part.buttons, clean);
      }
      hub.refreshParts(hub.equipment(id).conn, hub.equipment(id).api);
      return part;
    },
    'part.remove': ({ id, partId }) => hub.removePart(id, partId),
    // For a network of our own, such as Zigbee: what's on it, letting new devices in, and removing them.
    'network.about': ({ id }) => radio(hub, id).about(),
    'network.open': ({ id, seconds }) => radio(hub, id).open(number(seconds ?? 0, 0, 254, 'The time')),
    'network.remove': ({ id, deviceId }) => radio(hub, id).remove(String(deviceId)),
    'network.retry': ({ id, deviceId }) => radio(hub, id).retry(String(deviceId)),
    'connection.remove': ({ id }) => hub.removeConnection(id),
    // Programs that run in a container of their own, next to the app.
    'addon.list': () => services.addons.list(),
    'addon.act': (args) => services.addons.act(args),
    // A newer version of Porchlight itself.
    'update.about': async ({ fresh }) => {
      const [release, going] = await Promise.all([services.releases.look({ fresh: fresh === true }), services.addons.updating()]);
      return { ...release, helper: Boolean(going), step: going?.step ?? '', problem: going?.problem ?? '', kept: Boolean(going?.kept) };
    },
    'update.start': () => services.addons.update(),
    // Making and changing ESPHome devices, in core/esphome.js.
    ...Object.fromEntries(['list', 'where', 'boards', 'board', 'create', 'device', 'addPart', 'check', 'save', 'rename', 'wifi', 'build', 'updateAll', 'job', 'stop', 'join', 'remove'].map((k) => [`esphome.${k}`, (args) => services.esphome[k](args)])),
    'discover': (args, user, request) => services.discover(args ?? {}, request),
  };

  return {
    async call(name, args, user, request) {
      const op = member[name] ?? (Object.hasOwn(owner, name) ? owner[name] : null);
      if (!op || !(Object.hasOwn(member, name) || Object.hasOwn(owner, name))) throw new UserError('Unknown action.', 'missing');
      if (!Object.hasOwn(member, name) && user.role !== 'owner') throw new UserError('Only the owner of this home can change that.', 'forbidden');
      // Someone's calendar isn't one of the home's devices, so nothing meant for those reaches it, whoever asks.
      if (/^(connection|part|network)\./.test(name) && hub.data.connections.some((c) => c.service && c.id === args?.id)) throw new UserError('That connection was already removed.', 'missing');
      return (await op(args ?? {}, user, request)) ?? null;
    },
  };
}
