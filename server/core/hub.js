// The heart of the app: it keeps every connection running and turns brand-specific devices into one simple list.
// Nothing here depends on Node, so the same code also powers the in-browser preview.
import { UserError } from './errors.js';
import { captureState, cleanCommand, predict } from './commands.js';
import { Activities } from './activities.js';
import { doorsOpened, notAllowedYet, opensDoor, refuseDoors } from './doors.js';
import { isGarage, saysOpen, sensedState } from './garage.js';
import { Automations } from './automations.js';
import { Mailer } from './mail.js';
import { activitiesFor, customPagesFor, favoritesFor } from './pages.js';
import { followRoom } from './entry.js';
import { unshare } from './equipment-zones.js';
import { newId } from './id.js';
import { Notifications } from './notifications.js';
import { emptyNaturalLight, NaturalLight } from './natural-light.js';
import { emptyReminders, Reminders } from './reminders.js';
import { Services } from './services.js';
import { isDark, sunTimes } from './time.js';

export { newId };
const ACTIVITY_LIMIT = 400;
const RELOCATE_AFTER = 2 * 60_000;
const RELOCATE_EVERY = 15 * 60_000;

export const emptyData = () => ({
  version: 1,
  setupDone: false,
  home: { name: 'My home', city: '', lat: null, lon: null, tz: 'UTC', units: 'F', clock: '12', network: '', photo: 0 },
  homeId: '', // tells homes apart when someone has several, see server/homes.js
  addresses: [], // where owners open this home, newest first. Links in emails for a new password only go there, see server/resets.js
  invites: [], // people who can still make an account, see server/invites.js
  users: [], sessions: [], rooms: [], connections: [], devices: {}, scenes: [], automations: [], activity: [], shared: {},
  equipmentZones: [], // where equipment sits that several rooms use, see equipment-zones.js
  customPages: [], icons: {}, // pages of the household's own in the bar, see pages.js, and icons they added
  esphome: {}, // where ESPHome's builder is, and the rooms for devices that aren't connected yet, see esphome.js
  favorites: [], // on the home page, for everyone. Someone's own are in user.pages.home
  cloud: null, // the key this home has at Porchlight Cloud, see server/cloud.js
  mail: null, // the mail server automations send through, with its password, see mail.js
  voice: null, // the AI that people talk to, with its key, see voice.js
  voiceGuide: { notes: '', keep: false, missed: [] }, // what the owner told that AI, and what it couldn't do
  naturalLight: emptyNaturalLight(), // lights that follow the day, see natural-light.js
  notices: [], pushDevices: [], pushOff: [], pushKeys: null, // what people want to hear about on their phones, see notifications.js
  reminders: emptyReminders(), // leaks, low batteries and upkeep, see reminders.js
  activities: [], current: {}, // current: room id -> the activity that's on there
});

/** Never sent back to the screen: passwords, keys, and files from pairing. */
const isSecret = (f) => f.type === 'password' || f.type === 'files' || Boolean(f.secret);
const same = (a, b) => a === b || JSON.stringify(a) === JSON.stringify(b);

export class Hub {
  /** @param options.web sends a web request to something in the home. @param options.handOut puts a file where a device in the home can fetch it, see server/spoken.js. @param options.mail sends emails, see Mailer. @param options.push sends notifications, see Notifications. Whichever host runs the hub supplies both. */
  constructor({ store, drivers, relocate = null, handOut = null, web = null, mail = null, push = null, speed = 1, log = () => {} }) {
    this.store = store;
    this.drivers = drivers;
    this.relocate = relocate;
    this.web = web;
    this.handOut = handOut;
    this.voice = null; // set by createApi, see voice.js
    this.log = log;
    this.states = new Map(); // device id -> live state
    this.online = new Map(); // device id -> boolean
    this.answering = new Map(); // device id -> whether it responded, as far as automations know
    this.reports = new Map(); // device id -> what the device itself last said, by property: { value, at }
    this.runtime = new Map(); // connection id -> { status, message, api }
    this.listeners = new Set();
    this.services = new Services(this); // the weather and calendars
    this.automations = new Automations(this);
    this.mailer = mail && new Mailer(this, mail);
    this.notifications = push && new Notifications(this, push);
    this.activities = new Activities(this, { speed });
    this.naturalLight = new NaturalLight(this);
    this.reminders = new Reminders(this);
  }

  get data() { return this.store.data; }

  start() {
    for (const c of this.data.connections) this.open(c);
    this.automations.start();
    this.naturalLight.start();
    this.reminders.start();
  }

  async stop() {
    this.automations.stop();
    this.naturalLight.stop();
    this.reminders.stop();
    this.mailer?.stop();
    this.notifications?.stop();
    this.activities.stopAll();
    await Promise.all([...this.runtime.keys()].map((id) => this.close(id)));
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(event) { for (const fn of this.listeners) { try { fn(event); } catch (e) { this.log('listener failed', e); } } }
  /** Call after anything saved changes: writes to disk and refreshes every open screen. */
  changed() { this.store.save(); this.emit({ type: 'data' }); }

  note(text, { icon = 'info', by = '' } = {}) {
    this.data.activity.unshift({ id: newId(), at: Date.now(), text, icon, by });
    this.data.activity.length = Math.min(this.data.activity.length, ACTIVITY_LIMIT);
    this.store.save();
    this.emit({ type: 'activity' });
  }

  // ---- connections -------------------------------------------------------

  /** Something about a connection for the history. Everyone reads that, so whose calendar came and went isn't in it, and neither is a weather service that was busy for a moment. */
  noteAbout(conn, text, options) { if (!conn?.service) this.note(text, options); }

  setStatus(id, status, message = '') {
    const rt = this.runtime.get(id);
    if (!rt || (rt.status === status && rt.message === message)) return;
    const was = rt.status;
    Object.assign(rt, { status, message, since: Date.now() });
    const conn = this.data.connections.find((c) => c.id === id);
    if (status === 'error' && was === 'ok') this.noteAbout(conn, `${conn?.name ?? 'A device'} stopped responding`, { icon: 'alert' });
    if (status === 'ok' && was === 'error') this.noteAbout(conn, `${conn?.name ?? 'A device'} is back`, { icon: 'check' });
    if (status !== 'connecting') for (const d of Object.values(this.data.devices)) if (d.connId === id) this.answers(d.id);
    this.emit({ type: 'data' });
  }

  open(conn) {
    const driver = this.drivers[conn.type];
    const rt = { status: 'connecting', message: '', since: Date.now(), api: null, closed: false, lastSearch: 0 };
    this.runtime.set(conn.id, rt);
    if (!driver) return this.setStatus(conn.id, 'error', 'The integration for this device isn’t loaded. See Settings, Integrations.');
    const hub = this;
    const live = () => !rt.closed && this.runtime.get(conn.id) === rt;
    const ctx = {
      config: conn.config,
      /** Where the home is: its town, time zone and units, for online services. */
      get home() { return hub.data.home; },
      get parts() { return structuredClone(conn.parts ?? []); },
      log: (...a) => this.log(`[${conn.type} ${conn.name}]`, ...a),
      setDevices: (list) => live() && this.setDevices(conn, list),
      setState: (nativeId, patch) => {
        if (!live()) return;
        const id = `${conn.id}:${nativeId}`;
        const right = this.righted(id, patch);
        this.naturalLight.said(id, right);
        this.report(id, right);
        this.setState(id, right);
      },
      setOnline: (nativeId, on) => live() && this.setDeviceOnline(`${conn.id}:${nativeId}`, on),
      /** Someone talked to a device with a microphone. Gives what to play, see voice.js. */
      talk: async (nativeId, sound) => { if (!live() || !hub.voice) throw new UserError('The voice doesn’t work here.'); return hub.voice.through(hub.device(`${conn.id}:${nativeId}`), sound); },
      /** Lets a device fetch a file, such as an answer to play. @param at { host, local } of the connection with it */
      handOut: (bytes, type, at) => { if (!hub.handOut) throw new UserError('This device can’t fetch anything here.'); return hub.handOut(bytes, type, at); },
      setService: (data) => live() && this.services.set(conn, data),
      ok: () => live() && this.setStatus(conn.id, 'ok'),
      fail: (error) => {
        if (!live()) return;
        ctx.log(error?.message ?? error);
        this.setStatus(conn.id, 'error', error instanceof UserError ? error.message : conn.service ? `${conn.name} didn’t answer in a way this app understands. It tries again by itself.`
          : `Can't reach ${conn.name}. Check that it's plugged in and on the same network as this app.`);
        if (Date.now() - rt.since > RELOCATE_AFTER) this.findAgain(conn, rt);
      },
      saveConfig: (patch) => { if (live()) { Object.assign(conn.config, patch); this.store.save(); } },
    };
    try {
      rt.api = driver.connect(ctx);
    } catch (e) { ctx.fail(e); }
  }

  /** Home routers hand out new addresses now and then. If a device vanished, look for it at a new one. */
  async findAgain(conn, rt) {
    if (!this.relocate || !conn.uid || Date.now() - rt.lastSearch < RELOCATE_EVERY) return;
    rt.lastSearch = Date.now();
    try {
      const host = await this.relocate(conn);
      if (!host || host === conn.config.host || rt.closed) return;
      conn.config.host = host;
      this.note(`${conn.name} moved to a new network address and was reconnected`, { icon: 'check' });
      await this.reopen(conn.id);
    } catch (e) { this.log('relocate failed', e); }
  }

  async close(id) {
    const rt = this.runtime.get(id);
    if (!rt) return;
    rt.closed = true;
    this.runtime.delete(id);
    try { await rt.api?.close?.(); } catch (e) { this.log('close failed', e); }
  }

  async reopen(id) {
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new UserError('That connection was already removed.', 'missing');
    await this.close(id);
    this.open(conn);
    this.changed();
  }

  /** Swaps in new brand files while running. Only devices whose own file changed are reconnected. */
  async setDrivers(drivers) {
    const before = this.drivers;
    this.drivers = drivers;
    const types = [...new Set([...Object.keys(before), ...Object.keys(drivers)])].filter((t) => before[t] !== drivers[t]);
    for (const t of types) {
      if (!drivers[t]) this.note(`The ${before[t].name} integration was removed`, { icon: 'minus' });
      else this.note(`The ${drivers[t].name} integration was ${before[t] ? 'updated' : 'added'}`, { icon: before[t] ? 'check' : 'plus' });
    }
    await Promise.all(this.data.connections.filter((c) => types.includes(c.type)).map((c) => this.reopen(c.id)));
    this.emit({ type: 'data' });
  }

  /** @param own what to keep with a service: its kind, and whose it is. See services.js */
  async addConnection(type, input, own = {}) {
    const driver = this.drivers[type];
    if (!driver) throw new UserError("That kind of device isn't supported.");
    const shared = this.data.shared[type] ?? {};
    const config = { ...input };
    for (const key of driver.share ?? []) if (!config[key] && shared[key]) config[key] = shared[key];
    for (const f of driver.fields ?? []) {
      if (typeof config[f.key] === 'string' && f.type !== 'password') config[f.key] = config[f.key].trim();
      if (f.required && !config[f.key]) throw new UserError(`Please fill in "${f.label}".`);
    }
    const found = await this.setUp(driver, config, this.isOwner(own.userId));
    // Some devices need a second step, such as typing a number they're showing.
    if (found.ask) return found;
    const existing = this.data.connections.find((c) => c.type === type && found.uid && c.uid === found.uid && c.userId === own.userId);
    this.remember(driver, found.config);
    if (existing) {
      // Adding the same thing twice just refreshes it, so nobody ends up with doubles.
      existing.config = driver.again?.(existing.config, found.config) ?? found.config;
      await this.reopen(existing.id);
      return existing;
    }
    const conn = { id: newId(), type, name: found.name || driver.name, uid: found.uid ?? '', config: found.config, shared: Boolean(driver.shared), ...own };
    this.data.connections.push(conn);
    this.open(conn);
    this.noteAbout(conn, `${conn.name} was added`, { icon: 'plus' });
    this.changed();
    return conn;
  }

  /** @param owner whether an owner is asking. Anyone can connect a calendar, but only an owner may point the app at things inside the home. */
  async setUp(driver, config, owner = true) {
    const near = this.data.connections.map((c) => c.config.host).filter(Boolean);
    try { return await driver.setup(config, { home: this.data.home, owner, near }); } catch (e) {
      if (e instanceof UserError) throw e;
      this.log(`setup failed for ${driver.type}:`, e.message);
      throw new UserError(driver.service ? `Couldn’t connect to ${driver.name}. Check what you filled in, then try again.` : `Couldn't connect to ${driver.name}. Check that it's switched on, then try again.`);
    }
  }

  isOwner(userId) { return !userId || this.data.users.find((u) => u.id === userId)?.role === 'owner'; }

  /** Keeps what the next device of the same brand can use too, such as an account's email and password. */
  remember(driver, config) {
    if (driver.share) this.data.shared[driver.type] = Object.fromEntries(driver.share.map((k) => [k, config[k]]).filter(([, v]) => v));
  }

  connection(id) {
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new UserError('That connection was already removed.', 'missing');
    const driver = this.drivers[conn.type];
    if (!driver) throw new UserError('The integration for this device isn’t loaded. See Settings, Integrations.');
    return { conn, driver, devices: Object.values(this.data.devices).filter((d) => d.connId === id) };
  }

  /** What someone can change about a connection. Secrets only say that there is one. */
  configuration(id) {
    const { conn, driver, devices } = this.connection(id);
    // An integration that asks for a name uses the one at the top of the form.
    const fields = (driver.fields ?? []).filter((f) => f.key !== 'name').map((f) => (isSecret(f)
      ? { ...f, required: false, saved: f.type === 'files' || Boolean(conn.config[f.key]) }
      : { ...f, value: conn.config[f.key] ?? '' }));
    return { name: devices.length === 1 ? devices[0].name : conn.name, brand: driver.name, version: driver.version ?? '', devices: devices.length, fields, pairing: driver.pairing ?? null };
  }

  /**
   * Changes how a device is reached, and keeps its rooms, activities and scenes.
   * @param change.values only what's different, by field. An empty secret keeps the saved one.
   * @param change.pair pairs again from the start, for a device that was reset or replaced
   * @param change.anyway saves a new address even if the expected device didn't answer there
   * @param change.homeHost checks an address, supplied by whichever host runs the hub
   */
  async configure(id, { name, values = {}, pair = false, anyway = false, homeHost }) {
    const { conn, driver, devices } = this.connection(id);
    const old = conn.config;
    const next = { ...old };
    const changed = [];
    for (const f of driver.fields ?? []) {
      let v = values[f.key];
      if (f.key === 'name') v = name;
      if (typeof v === 'string' && f.type !== 'password') v = v.trim();
      const given = v !== undefined && !(isSecret(f) && !v?.length);
      if (given && v !== (old[f.key] ?? '')) { next[f.key] = v || undefined; changed.push(f.key); }
      else if (pair && isSecret(f)) delete next[f.key]; // a saved key may be the very thing that stopped working
      if (f.required && f.type !== 'files' && !next[f.key]) throw new UserError(`Please fill in "${f.label}".`);
    }
    if (pair) for (const [k, v] of Object.entries(values)) if (!(driver.fields ?? []).some((f) => f.key === k)) next[k] = v; // such as a number on the TV

    if (changed.length || pair) {
      const moved = !pair && changed.length === 1 && changed[0] === 'host';
      if (next.host) next.host = await homeHost(next.host);
      // Setting up again would mean pairing again, so a device that only moved keeps its keys.
      const keepKeys = moved && driver.pairing;
      const result = await (keepKeys ? this.moveTo(conn, driver, next, anyway) : this.setUpAgain(conn, driver, next, { moved, anyway }));
      if (result.ask) return result;
      Object.assign(conn, { config: result.config, uid: result.uid });
      this.remember(driver, conn.config);
      this.noteAbout(conn, `The settings of ${name ?? conn.name} were changed`, { icon: 'check' });
    }
    if (name !== undefined) {
      if (devices.length === 1 && devices[0].name !== name) Object.assign(devices[0], { name, renamed: true });
      conn.name = name;
    }
    if (changed.length || pair) await this.reopen(id); else this.changed();
    return {};
  }

  async moveTo(conn, driver, config, anyway) {
    if (driver.probe && !anyway) {
      let found = null;
      for (const port of config.port ? [config.port] : driver.ports ?? []) {
        found ??= await Promise.resolve(driver.probe({ ...config, port })).catch(() => null);
      }
      if (!found) throw new UserError(`${conn.name} didn't answer at that address. Check the address, and that it's switched on.`, 'anyway');
      if (found.uid && conn.uid && found.uid !== conn.uid) throw new UserError(`There's a different device at that address. To use that one instead of ${conn.name}, choose “Pair again”.`, 'different');
    }
    return { config, uid: conn.uid };
  }

  async setUpAgain(conn, driver, config, { moved, anyway }) {
    // Some devices only talk to one app at a time, so let go of the old connection first.
    await this.close(conn.id);
    let done = false;
    try {
      let found;
      try { found = await this.setUp(driver, config, this.isOwner(conn.userId)); } catch (e) {
        if (!moved) throw e;
        if (!anyway) throw new UserError(e.message, 'anyway');
        found = { config, uid: conn.uid };
      }
      if (found.ask) return found;
      const uid = found.uid ?? '';
      const twin = uid && this.data.connections.find((c) => c !== conn && c.type === conn.type && c.uid === uid && c.userId === conn.userId);
      if (twin) throw new UserError(`That's ${twin.name}, which is already connected.`);
      // Without a serial number, the address is what tells devices apart, so then a new one says nothing.
      const known = conn.uid && uid && !conn.uid.includes(conn.config.host);
      if (moved && !anyway && known && uid !== conn.uid) throw new UserError(`There's a different device at that address: ${found.name}.`, 'anyway');
      done = true;
      return { config: found.config, uid };
    } finally {
      if (!done && this.data.connections.includes(conn)) this.open(conn);
      this.emit({ type: 'data' });
    }
  }

  async removeConnection(id) {
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) return;
    await this.close(id);
    this.services.forget(id);
    // Some devices only accept one owner at a time, so tell them they're free again. It's fine if they don't hear it.
    Promise.resolve(this.drivers[conn.type]?.forget?.(conn.config)).catch((e) => this.log('forget failed', e.message));
    this.data.connections = this.data.connections.filter((c) => c.id !== id);
    for (const d of Object.values(this.data.devices)) if (d.connId === id) this.dropDevice(d.id);
    this.noteAbout(conn, `${conn.name} was removed`, { icon: 'minus' });
    this.changed();
  }

  // ---- shared equipment --------------------------------------------------
  // One box that serves several rooms, such as a receiver with zones or a lighting system. Its parts (zones or loads)
  // are added one by one and kept with the connection. Each becomes a device with a room of its own.

  equipment(id) {
    const conn = this.data.connections.find((c) => c.id === id);
    if (!conn) throw new UserError('That connection was already removed.', 'missing');
    return { conn, spec: this.drivers[conn.type]?.parts, api: this.runtime.get(id)?.api };
  }

  async findParts(id) {
    const { conn, api } = this.equipment(id);
    if (!api?.find) return [];
    try { return await api.find(); } catch (e) {
      if (e instanceof UserError) throw e;
      this.log(`finding parts of ${conn.name} failed:`, e.message);
      throw new UserError(`${conn.name} didn't answer. Check that it's switched on, then try again.`, 'offline');
    }
  }

  /** Adds parts, or changes the ones that are there already. */
  saveParts(id, parts) {
    const { conn, api } = this.equipment(id);
    const list = conn.parts ?? [];
    conn.parts = [...list.map((p) => ({ ...p, ...parts.find((x) => x.id === p.id) })), ...parts.filter((x) => !list.some((p) => p.id === x.id))];
    for (const p of parts) {
      const d = this.data.devices[`${id}:${p.id}`];
      if (d) { Object.assign(d, { name: p.name, roomId: p.roomId, renamed: false }); if (p.roomId) unshare(d); }
    }
    this.refreshParts(conn, api);
  }

  part(id, partId) {
    const part = this.equipment(id).conn.parts?.find((p) => p.id === partId);
    if (!part) throw new UserError("That device isn't here any more.", 'missing');
    return part;
  }

  removePart(id, partId) {
    const { conn, api } = this.equipment(id);
    if (!conn.parts?.some((p) => p.id === partId)) return;
    conn.parts = conn.parts.filter((p) => p.id !== partId);
    this.dropDevice(`${id}:${partId}`);
    this.refreshParts(conn, api);
  }

  refreshParts(conn, api) {
    try { api?.refresh?.(); } catch (e) { this.log(`[${conn.type} ${conn.name}]`, e.message); }
    this.changed();
  }

  // ---- devices -----------------------------------------------------------

  dropDevice(id) {
    delete this.data.devices[id];
    this.states.delete(id);
    this.online.delete(id);
    this.reports.delete(id);
    this.answering.delete(id);
    for (const s of this.data.scenes) s.items = s.items.filter((i) => i.deviceId !== id);
    for (const d of Object.values(this.data.devices)) { if (d.out?.to === id) delete d.out; if (d.sensor === id) { delete d.sensor; delete d.reverse; } }
    this.activities.forget(id);
    this.naturalLight.drop(id);
    this.reminders.drop(id);
  }

  setDevices(conn, list) {
    let dirty = false;
    const ids = new Set(list.map((d) => `${conn.id}:${d.nativeId}`));
    for (const d of Object.values(this.data.devices)) {
      if (d.connId === conn.id && !ids.has(d.id)) { this.dropDevice(d.id); dirty = true; }
    }
    for (const d of list) {
      const id = `${conn.id}:${d.nativeId}`;
      const old = this.data.devices[id];
      const next = {
        // A plug is often a fridge or a router, so "everything off" leaves plugs alone until told otherwise.
        name: d.name, roomId: null, hidden: false, keepOn: d.kind === 'switch', kindChoice: null, order: Object.keys(this.data.devices).length,
        ...old,
        id, connId: conn.id, nativeId: d.nativeId, factoryName: d.name, kind: d.kind, caps: d.caps, meta: d.meta ?? {}, model: d.model ?? '',
      };
      if (old && !old.renamed) next.name = d.name;
      const part = conn.parts?.find((p) => p.id === d.nativeId);
      if (!old && part?.roomId) next.roomId = this.data.rooms.find((r) => r.id === part.roomId)?.id ?? null;
      else if (!old && d.roomHint) next.roomId = this.data.rooms.find((r) => r.name.toLowerCase() === d.roomHint.toLowerCase())?.id ?? null;
      if (!same(old, next)) { this.data.devices[id] = next; dirty = true; }
      if (!old) followRoom(this, id);
      if (!this.online.has(id)) this.online.set(id, true);
    }
    if (dirty) this.changed();
  }

  device(id) {
    const d = this.data.devices[id];
    if (!d) throw new UserError("That device isn't here any more.", 'missing');
    return this.view(d);
  }

  /** The device as people see it: a plug that runs a lamp counts as a light. */
  view(d) {
    const rt = this.runtime.get(d.connId);
    const state = this.states.get(d.id) ?? {};
    const sensor = isGarage(d) && d.sensor && this.data.devices[d.sensor];
    return {
      ...d, kind: (!d.meta.scenes && d.kindChoice) || d.kind, factoryKind: d.kind,
      online: rt?.status === 'ok' && this.online.get(d.id) !== false,
      daylight: this.naturalLight.view(d.id),
      state: sensor ? sensedState(state, this.view(sensor), Boolean(d.reverse)) : state,
    };
  }

  devices() { return Object.values(this.data.devices).map((d) => this.view(d)); }

  setDeviceOnline(id, on) {
    if (this.online.get(id) === on) return;
    this.online.set(id, on);
    this.answers(id);
    this.emitState(id);
    this.naturalLight.onOnline(id, on);
  }

  /** Whether a device responds is something that happens too. Connecting again, such as after a restart, isn't. */
  answers(id) {
    const d = this.data.devices[id];
    const status = this.runtime.get(d?.connId)?.status;
    if (!d || !status || status === 'connecting') return;
    const now = status === 'ok' && this.online.get(id) !== false;
    const was = this.answering.get(id);
    this.answering.set(id, now);
    if (was !== undefined && was !== now) this.automations.onState(id, { online: was }, { online: now }, ['online']);
  }

  emitState(id) {
    const d = this.data.devices[id];
    if (!d) return;
    const v = this.view(d);
    this.emit({ type: 'state', id, state: v.state, online: v.online });
    for (const door of Object.values(this.data.devices)) if (door.sensor === id) this.emitState(door.id);
  }

  /** Some contacts are wired the other way around, so they're closed while the door is open. */
  righted(id, patch) {
    return this.data.devices[id]?.opposite && patch.contact != null ? { ...patch, contact: !patch.contact } : patch;
  }

  /** Says that a contact is wired the other way around, or not any more. No door moved, so no automation hears of it. */
  setOpposite(id, on) {
    const d = this.data.devices[id];
    if (Boolean(d.opposite) === on) return;
    if (on) d.opposite = true; else delete d.opposite;
    const state = this.states.get(id);
    if (state?.contact != null) this.states.set(id, { ...state, contact: !state.contact });
    const said = this.reports.get(id);
    if (said?.contact?.value != null) said.contact = { ...said.contact, value: !said.contact.value };
    this.emitState(id);
  }

  /** The live state also holds what a command should lead to. This only keeps what the device said. */
  report(id, patch) {
    if (!this.data.devices[id]) return;
    const said = this.reports.get(id) ?? {};
    for (const [k, value] of Object.entries(patch)) if (value !== undefined) said[k] = { value, at: Date.now() };
    this.reports.set(id, said);
  }

  /** What a device last said about itself. A garage door with a sensor goes by that sensor. */
  said(id) {
    const d = this.data.devices[id];
    const own = this.reports.get(id) ?? {};
    if (!isGarage(d) || !d.sensor) return own;
    const { position, ...rest } = own;
    const sensor = this.device(d.sensor);
    const prop = saysOpen(sensor);
    const heard = this.reports.get(d.sensor)?.[prop];
    if (heard?.value == null) return rest;
    const { position: sensed } = sensedState({}, { ...sensor, online: true, state: { [prop]: heard.value } }, Boolean(d.reverse));
    return { ...rest, position: { value: sensed, at: heard.at } };
  }

  setState(id, patch) {
    if (!this.data.devices[id]) return;
    const prev = this.states.get(id) ?? {};
    const next = { ...prev };
    const changed = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || same(prev[k], v)) continue;
      next[k] = v;
      changed.push(k);
    }
    if (!changed.length) return;
    // A garage door with a sensor moves when its sensor says so.
    const doors = Object.values(this.data.devices).filter((d) => d.sensor === id && isGarage(d));
    const before = doors.map((d) => this.view(d).state);
    this.states.set(id, next);
    this.emitState(id);
    const own = this.data.devices[id];
    this.automations.onState(id, prev, next, isGarage(own) && own.sensor ? changed.filter((k) => k !== 'position') : changed);
    doors.forEach((d, i) => { const after = this.view(d).state; if (before[i].position != null && before[i].position !== after.position) this.automations.onState(d.id, before[i], after, ['position']); });
    this.notifications?.onState(id, prev, next, changed);
    this.activities.onState(id, changed);
    this.naturalLight.onState(id, prev, next, changed);
    this.reminders.onState(id, changed);
  }

  /** @param options.hand a person did this with the light itself, instead of with a scene or a button. See natural-light.js */
  async command(id, patch, by = '', { quiet = false, hand = false } = {}) {
    const device = this.device(id);
    const asked = cleanCommand(device, patch);
    this.reach(device);
    const { clean, undo } = this.naturalLight.before(device, asked, { hand });
    try { await this.send(device, clean); } catch (e) { undo(); throw e; }
    const became = clean.on !== undefined && clean.on !== Boolean(device.state.on);
    if (!quiet && became) this.note(`${device.name} turned ${clean.on ? 'on' : 'off'}`, { icon: device.kind, by });
    if (!quiet && clean.locked !== undefined) this.note(`${device.name} ${clean.locked ? 'locked' : 'unlocked'}`, { icon: 'lock', by });
    if (!quiet && isGarage(device)) this.note(clean.key ? `${device.name}: button pressed` : `${device.name} told to ${clean.move ?? 'move'}`, { icon: 'garage', by });
  }

  /** A small step that isn't anyone's doing: the light has to be on already, and it isn't in the history. */
  nudge(id, set) {
    const device = this.device(id);
    const { on, ...clean } = cleanCommand(device, set);
    return this.send(device, clean);
  }

  reach(device) {
    const api = this.runtime.get(device.connId)?.api;
    if (!api || !device.online) throw new UserError(`${device.name} isn't responding right now.`, 'offline');
    return api;
  }

  /** Shows what the command should lead to right away, and takes that back when it fails. */
  async send(device, clean) {
    const { id, state: before } = device;
    const api = this.reach(device);
    const expected = predict(clean);
    // A garage door takes its time and can be stopped by something in the way, so only the door itself says it's closed.
    if (isGarage(device)) delete expected.position;
    this.setState(id, expected);
    try {
      await api.command(device.nativeId, clean, device);
    } catch (e) {
      this.log(`command failed for ${device.name}:`, e.message);
      const undo = {};
      const now = this.states.get(id) ?? {};
      for (const k of Object.keys(expected)) if (same(now[k], expected[k])) undo[k] = before[k] ?? null;
      this.setState(id, undo);
      throw e instanceof UserError ? e : new UserError(`${device.name} didn't respond. Check that it's switched on, then try again.`, 'offline');
    }
  }

  /** Runs one change per device. One device being unplugged never stops the others. */
  async commandMany(items, by) {
    const results = await Promise.allSettled(items.map((i) => this.command(i.deviceId, i.set, by, { quiet: !opensDoor(this.data.devices[i.deviceId], i.set) })));
    const failed = items.filter((_, n) => results[n].status === 'rejected').map((i) => this.data.devices[i.deviceId]?.name).filter(Boolean);
    return { done: results.length - failed.length, failed };
  }

  /**
   * Changes lots of devices at once. target: lights, everything, shades (on = open), locks (always locks) or music (always pauses).
   */
  async group({ target, roomId, on }, by) {
    const has = (d, c) => d.caps.includes(c);
    const changes = {
      // A light someone moved to the Fans section isn't one of "all lights".
      lights: (d) => d.kind === 'light' && d.section !== 'fans' && has(d, 'on') && Boolean(d.state.on) !== on && { on },
      // A garage door isn't one of "all shades", and never opens along with them.
      shades: (d) => d.kind === 'cover' && !isGarage(d) && has(d, 'coverMove') && d.state.position !== (on ? 100 : 0) && { move: on ? 'open' : 'close' },
      locks: (d) => d.kind === 'lock' && !d.state.locked && { locked: true },
      music: (d) => has(d, 'playback') && d.state.playback === 'playing' && (!has(d, 'on') || d.state.on) && { playback: 'pause' },
      everything: (d) => {
        if (!['light', 'fan', 'tv', 'media', 'receiver', 'switch'].includes(d.kind) || (!on && d.keepOn)) return null;
        if (has(d, 'on')) return Boolean(d.state.on) !== on && { on };
        return !on && d.state.playback === 'playing' && has(d, 'playback') && { playback: 'pause' };
      },
    };
    const change = Object.hasOwn(changes, target) && changes[target];
    if (!change) throw new UserError("That can't be done all at once.");
    const items = this.devices()
      .filter((d) => !d.hidden && d.online && (!roomId || d.roomId === roomId))
      .map((d) => ({ deviceId: d.id, set: change(d) }))
      .filter((i) => i.set);
    const result = await this.commandMany(items, by);
    const where = roomId ? this.data.rooms.find((r) => r.id === roomId)?.name ?? 'Room' : 'Home';
    const what = { lights: `lights turned ${on ? 'on' : 'off'}`, everything: `everything turned ${on ? 'on' : 'off'}`, shades: `shades ${on ? 'opened' : 'closed'}`, locks: 'doors locked', music: 'music paused' }[target];
    if (items.length) this.note(`${where}: ${what}`, { icon: { shades: 'cover', locks: 'lock', music: 'media' }[target] ?? 'power', by });
    return result;
  }

  async runScene(id, by) {
    const scene = this.data.scenes.find((s) => s.id === id);
    if (!scene) throw new UserError('That scene was deleted.', 'missing');
    const doors = this.doorsOpened(scene.items);
    if (doors.length && !scene.opensDoors) throw notAllowedYet(scene, doors);
    this.note(`"${scene.name}" scene started`, { icon: 'scene', by });
    return this.commandMany(scene.items, by);
  }

  /** The doors that these steps, or the items of a scene, would unlock or open. */
  doorsOpened(steps) { return doorsOpened(steps, this.data.scenes, (id) => this.data.devices[id]); }

  /**
   * Does one step of an automation or activity. Waiting is up to whoever runs the list.
   * @param options.opensDoors whether the owner allowed this automation to open doors
   */
  act(step, by, { opensDoors = false } = {}) {
    const doors = opensDoors ? [] : this.doorsOpened([step]);
    if (doors.length) throw refuseDoors('this', doors);
    // Opening a door is always in the history, whoever or whatever did it.
    if (step.type === 'device') return this.command(step.deviceId, step.set, by, { quiet: !opensDoor(this.data.devices[step.deviceId], step.set) });
    if (step.type === 'scene') return this.runScene(step.sceneId, by);
    if (step.type === 'group') return this.group({ target: step.target, roomId: step.roomId, on: step.on }, by);
    if (step.type === 'activity') { if (step.activityId) this.activities.start(step.activityId, by); else this.activities.stop(step.roomId, by); return undefined; }
    if (step.type === 'sleep') return this.naturalLight.sleep(step.groupId, step.on, by)?.then(() => undefined);
    if (step.type === 'web') {
      if (!this.web) throw new UserError("Web requests don't work here.");
      return this.web(step);
    }
    throw new UserError("That step isn't supported.");
  }

  capture(deviceIds) {
    return deviceIds.map((id) => {
      const d = this.device(id);
      const set = captureState(d, d.state);
      return set && { deviceId: id, set };
    }).filter(Boolean);
  }

  // ---- what the screen sees ---------------------------------------------

  snapshot() {
    const now = new Date();
    const { home } = this.data;
    const sun = sunTimes(now, home);
    return {
      home, rooms: this.data.rooms, equipmentZones: this.data.equipmentZones, scenes: this.data.scenes, automations: this.data.automations,
      customPages: customPagesFor(this.data), favorites: favoritesFor(this.data), activities: activitiesFor(this.data), current: this.data.current, runs: this.activities.view(), test: this.activities.test.view(),
      devices: this.devices(), naturalLight: this.naturalLight.snapshot(), reminders: this.reminders.snapshot(now),
      people: this.data.users.map((u) => ({ id: u.id, name: u.name, hasEmail: Boolean(u.email), local: Boolean(u.local) })),
      voice: this.data.voice && { ai: this.data.voice.ai, problem: Boolean(this.data.voice.problem), keep: Boolean(this.data.voiceGuide?.keep) },
      mail: this.data.mail && { problem: Boolean(this.data.mail.problem) },
      connections: this.data.connections.filter((c) => !c.service).map((c) => {
        const rt = this.runtime.get(c.id);
        return { id: c.id, type: c.type, name: c.name, host: c.config.host ?? '', status: rt?.status ?? 'connecting', message: rt?.message ?? '',
          shared: Boolean(c.shared), zoneId: c.zoneId ?? null, parts: this.drivers[c.type]?.parts ?? null, network: this.drivers[c.type]?.network ?? null, added: (c.parts ?? []).map(({ id, kind, link, output, relay, buttons }) => ({ id, kind, ...(link ? { link, uses: [output, relay?.close, relay?.stop].filter(Boolean), buttons: buttons?.length } : {}) })) };
      }),
      sun: sun && { sunrise: +sun.sunrise, sunset: +sun.sunset },
      dark: isDark(now, home),
    };
  }
}
