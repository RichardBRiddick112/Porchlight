// Every action the screen can ask for. "member" actions are for everyone in the home, "owner" actions change settings.
import { UserError } from './errors.js';
import { newId } from './hub.js';
import { cleanCommand } from './commands.js';
import { parseClock } from './time.js';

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
    if (!['on', 'motion', 'contact', 'leak', 'smoke', 'locked', 'temperature', 'humidity', 'playback'].includes(t.prop)) throw new UserError('Please choose what should happen.');
    if (!['is', 'above', 'below'].includes(t.op)) throw new UserError('Please choose what should happen.');
    const value = t.op === 'is' ? t.value : number(t.value, -50, 150, 'The number');
    return { type: 'device', deviceId: d.id, prop: t.prop, op: t.op, value, minutes: number(t.minutes ?? 0, 0, 1440, 'Minutes') };
  }
  throw new UserError('Please choose when this should happen.');
}

function cleanCondition(c = { type: 'always' }) {
  if (c.type === 'between') {
    if (parseClock(c.from) === null || parseClock(c.to) === null) throw new UserError('Please pick both times.');
    return { type: 'between', from: c.from, to: c.to };
  }
  return { type: ['dark', 'light'].includes(c.type) ? c.type : 'always' };
}

function cleanAction(hub, a = {}) {
  if (a.type === 'device') {
    const d = hub.device(a.deviceId);
    const set = cleanCommand(d, a.set);
    if (set.locked === false) throw new UserError("For safety, automations can lock doors but can't unlock them.");
    return { type: 'device', deviceId: d.id, set };
  }
  if (a.type === 'scene') return { type: 'scene', sceneId: find(hub.data.scenes, a.sceneId, 'scene').id };
  if (a.type === 'group') {
    if (a.roomId) find(hub.data.rooms, a.roomId, 'room');
    return { type: 'group', target: a.target === 'lights' ? 'lights' : 'everything', roomId: a.roomId || null, on: Boolean(a.on) };
  }
  if (a.type === 'wait') return { type: 'wait', minutes: number(a.minutes, 1, 720, 'Minutes') };
  throw new UserError('Please choose what to do.');
}

export const publicDriver = (d) => ({
  type: d.type, name: d.name, category: d.category, blurb: d.blurb, steps: d.steps ?? [], fields: d.fields ?? [], pairing: d.pairing ?? null, note: d.note ?? '',
});

/** @param services.discover / services.searchCities are supplied by whichever host runs the hub. */
export function createApi(hub, services) {
  const member = {
    'device.command': ({ id, set }, user) => hub.command(id, set, user.name),
    'group.command': ({ target, roomId, on }, user) => hub.group({ target, roomId, on: Boolean(on) }, user.name),
    'scene.run': ({ id }, user) => hub.runScene(id, user.name),
    'activity.list': () => hub.data.activity,
    'device.favorite': ({ id, favorite }) => { hub.device(id); hub.data.devices[id].favorite = Boolean(favorite); hub.changed(); },
  };
  const owner = {
    'home.update': (args) => {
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
    },
    'setup.finish': () => { hub.data.setupDone = true; hub.changed(); },
    'city.search': ({ query }) => services.searchCities(String(query ?? '')),

    'device.update': ({ id, name, roomId, hidden, keepOn, kind }) => {
      hub.device(id);
      const d = hub.data.devices[id];
      if (name !== undefined) { d.name = text(name, 'name'); d.renamed = true; }
      if (roomId !== undefined) d.roomId = roomId ? find(hub.data.rooms, roomId, 'room').id : null;
      if (hidden !== undefined) d.hidden = Boolean(hidden);
      if (keepOn !== undefined) d.keepOn = Boolean(keepOn);
      if (kind !== undefined) {
        if (d.kind !== 'switch' || !['light', 'fan', 'media', 'switch'].includes(kind)) throw new UserError("That can't be changed for this device.");
        d.kindChoice = kind === 'switch' ? null : kind;
        d.keepOn = kind === 'switch';
      }
      hub.changed();
    },

    'room.save': ({ id, name, icon }) => {
      const room = { id: id ?? newId(), name: text(name, 'name', 30), icon: String(icon ?? 'home').slice(0, 20) };
      if (hub.data.rooms.some((r) => r.id !== room.id && r.name.toLowerCase() === room.name.toLowerCase())) throw new UserError('You already have a room with that name.');
      upsert(hub.data.rooms, room);
      hub.changed();
      return room;
    },
    'room.delete': ({ id }) => {
      hub.data.rooms = hub.data.rooms.filter((r) => r.id !== id);
      for (const d of Object.values(hub.data.devices)) if (d.roomId === id) d.roomId = null;
      hub.changed();
    },
    'room.order': ({ ids }) => {
      hub.data.rooms.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
      hub.changed();
    },

    'scene.save': ({ id, name, icon, deviceIds, items }) => {
      const kept = (items ?? []).map((i) => ({ deviceId: hub.device(i.deviceId).id, set: cleanCommand(hub.device(i.deviceId), i.set) }));
      const scene = { id: id ?? newId(), name: text(name, 'name', 30), icon: String(icon ?? 'sparkles').slice(0, 20), items: deviceIds ? hub.capture(deviceIds) : kept };
      if (!scene.items.length) throw new UserError('Choose at least one device for this scene.');
      if (scene.items.some((i) => i.set.locked === false)) throw new UserError("For safety, scenes can't unlock doors.");
      upsert(hub.data.scenes, scene);
      hub.changed();
      return scene;
    },
    'scene.delete': ({ id }) => {
      const user = hub.data.automations.find((a) => a.actions.some((s) => s.sceneId === id));
      if (user) throw new UserError(`"${user.name}" uses this scene. Change that automation first.`);
      hub.data.scenes = hub.data.scenes.filter((s) => s.id !== id);
      hub.changed();
    },

    'automation.save': (input) => {
      if (!input.actions?.length) throw new UserError('Choose at least one thing to do.');
      const old = hub.data.automations.find((a) => a.id === input.id);
      const a = {
        id: old?.id ?? newId(), name: text(input.name, 'name'), enabled: input.enabled !== false,
        trigger: cleanTrigger(hub, input.trigger), condition: cleanCondition(input.condition),
        actions: input.actions.slice(0, 20).map((s) => cleanAction(hub, s)), lastRun: old?.lastRun ?? null,
      };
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

    'connection.types': () => Object.values(hub.drivers).map((d) => ({ ...publicDriver(d), remembered: Object.keys(hub.data.shared[d.type] ?? {}) })),
    'connection.add': async ({ type, config }) => {
      const conn = await hub.addConnection(type, config ?? {});
      return { id: conn.id, name: conn.name };
    },
    'connection.retry': ({ id }) => hub.reopen(id),
    'connection.rename': ({ id, name }) => { find(hub.data.connections, id, 'connection').name = text(name, 'name'); hub.changed(); },
    'connection.remove': ({ id }) => hub.removeConnection(id),
    'discover': (args, user, request) => services.discover(args ?? {}, request),
  };

  return {
    async call(name, args, user, request) {
      const op = member[name] ?? (Object.hasOwn(owner, name) ? owner[name] : null);
      if (!op || !(Object.hasOwn(member, name) || Object.hasOwn(owner, name))) throw new UserError('Unknown action.', 'missing');
      if (!Object.hasOwn(member, name) && user.role !== 'owner') throw new UserError('Only the owner of this home can change that.', 'forbidden');
      return (await op(args ?? {}, user, request)) ?? null;
    },
  };
}
