// Natural light: lights that follow the day, bright and cool at noon, dim and warm at night. day-curve.js has the curve.
//
// It's off until the owner turns it on. data.naturalLight:
//   on      whether it runs
//   groups  { id, name, deviceIds, ...what day-curve.js needs, hold }. A light is in one group at most, and one that's in none is never touched.
//           `hold` is how many minutes a change by hand lasts, or 0 for until the light goes off
//   holds   device id -> { brightness, ct }: until when each stays the way someone set it. Also ends at the next morning, or when the light goes off
//   asleep  group id -> until when it stays at its dimmest and warmest
//
// Brands can't fade in a way that works for all of them, so a light gets a small step whenever the curve has moved enough to be worth one.
// It never turns a light on: some brands do that when they only get a brightness, so a light has to say it's on first.
import { cleanCommand } from './commands.js';
import { DAY, DEFAULTS, dayOf, LIMITS, lightAt, PLAIN_DAY } from './day-curve.js';
import { UserError } from './errors.js';
import { newId } from './id.js';
import { matches } from './confirm.js';
import { localTime, sunMinutes } from './time.js';

const TICK = 15_000;
const MINUTE = 60_000;
const SETTLES = 10_000; // what a device says this soon after a command is still about that command
const ANSWERS = 90_000; // a device that's asked now and then has told how the last command went by now
const FORGETS = 5 * MINUTE; // a light that lost its power this long starts over
const STEP = { brightness: 2, mired: 5 };
const MOST_GROUPS = 30;
const PROPS = ['brightness', 'ct'];
/** An effect or a saved look has a brightness and colors of its own. */
const LOOKS = ['color', 'key', 'source', 'raw'];

export const emptyNaturalLight = () => ({ on: false, groups: [], holds: {}, asleep: {} });

/** Whether a light can follow the day. */
export const canFollow = (d) => d.kind === 'light' && PROPS.some((p) => d.caps.includes(p));
const mired = (ct) => 1e6 / ct;

export class NaturalLight {
  constructor(hub) {
    this.hub = hub;
    this.lights = new Map(); // device id -> what's known since the app started: see `light`
    this.busy = new Map(); // connection id -> the last step on its way, because small bridges take one at a time
  }

  get data() { return this.hub.data.naturalLight; }
  get running() { return this.data.on; }

  start() {
    this.lights.clear();
    this.timer = setInterval(() => this.tick(), TICK);
    this.timer.unref?.();
  }
  stop() { clearInterval(this.timer); }

  /** sent: what it was last told to be. at: when it last got any command. offAt: when it was told to go off. settled: which properties it has answered about since. lostAt: when it stopped responding. */
  light(id) {
    let l = this.lights.get(id);
    if (!l) { l = { sent: {}, at: 0, offAt: 0, settled: {}, lostAt: 0 }; this.lights.set(id, l); }
    return l;
  }
  groupOf(id) { return this.running ? this.data.groups.find((g) => g.deviceIds.includes(id)) : undefined; }

  // ---- the day -------------------------------------------------------------

  sun(now) {
    return sunMinutes(now, this.hub.data.home) ?? PLAIN_DAY;
  }

  /** When this group's next morning starts. Whatever someone set by hand ends then. */
  morning(group, now) {
    const { minutes } = localTime(now, this.hub.data.home.tz);
    const left = dayOf(group, this.sun(now)).from - minutes;
    return +now + (left > 0 ? left : left + DAY) * MINUTE;
  }

  /** What a light should be now, leaving out what someone set by hand. */
  target(device, group, now) {
    const seconds = (+now % MINUTE) / MINUTE;
    const t = this.data.asleep[group.id] ? { brightness: group.min, ct: group.warm } : lightAt(group, this.sun(now), localTime(now, this.hub.data.home.tz).minutes + seconds);
    const held = this.data.holds[device.id] ?? {};
    const want = Object.fromEntries(PROPS.filter((p) => device.caps.includes(p) && !held[p]).map((p) => [p, t[p]]));
    if (!Object.keys(want).length) return {};
    const { on, ...set } = cleanCommand(device, want);
    return set;
  }

  // ---- what happens to a light -----------------------------------------------

  /**
   * Someone or something changes a light. Returns the command with what the day adds to it, and a way to take this back if it fails.
   * @param hand whether a person did it. What a scene, an automation or an activity sets stays until the light goes off.
   */
  before(device, clean, { hand = false } = {}) {
    const group = this.groupOf(device.id);
    if (!group || !['on', ...PROPS, ...LOOKS].some((k) => k in clean)) return { clean, undo() {} };
    const now = new Date();
    const l = this.light(device.id);
    const old = this.data.holds[device.id];
    const undo = () => { if (old) this.data.holds[device.id] = old; else delete this.data.holds[device.id]; this.changed(); };
    l.at = +now;
    l.settled = {};
    if (clean.on === false) {
      l.offAt = +now;
      this.forget(device.id);
      return { clean, undo };
    }
    l.offAt = 0;
    if (!device.state.on) this.forget(device.id); // whatever was set before it went off is over
    this.hold(device.id, group, LOOKS.some((k) => k in clean) ? PROPS : PROPS.filter((p) => p in clean), hand, now);
    for (const p of PROPS) if (p in clean) l.sent[p] = clean[p];
    if (device.state.on) return { clean, undo };
    // It comes on the way it should be, instead of correcting itself a moment later.
    const add = this.target(device, group, now);
    Object.assign(l.sent, add);
    return { clean: { ...clean, ...add }, undo };
  }

  hold(id, group, props, hand, now) {
    if (!props.length) return;
    const morning = this.morning(group, now);
    const until = hand && group.hold ? Math.min(+now + group.hold * MINUTE, morning) : morning;
    const old = this.data.holds[id] ?? {};
    this.data.holds[id] = { ...old, ...Object.fromEntries(props.map((p) => [p, until])) };
    // Dragging a slider sends many changes, and every screen only needs to hear of it when there's something new to show.
    if (props.some((p) => Math.abs((old[p] ?? 0) - until) >= MINUTE)) this.changed(); else this.saved();
  }

  /** The light went off, so next time it follows the day again. */
  forget(id) {
    this.light(id).sent = {};
    if (!this.data.holds[id]) return;
    delete this.data.holds[id];
    this.changed();
  }

  /** What a device says about itself, before it's kept. This is how a dimmer on the wall or the brand's own app is noticed. */
  said(id, patch) {
    const group = this.groupOf(id);
    const device = group && this.hub.data.devices[id];
    if (!device) return;
    const now = Date.now();
    const l = this.light(id);
    const was = this.hub.states.get(id) ?? {};
    const fresh = now - l.at < SETTLES;
    if (patch.on === false && was.on !== false && !fresh) this.forget(id);
    if (patch.on === false || !was.on) return;
    const changed = PROPS.concat('color').filter((p) => {
      if (patch[p] == null || (p === 'color' && (patch.colorMode ?? was.colorMode) !== 'color')) return false;
      // The first answer to a command can be a little different from what was asked, such as a lamp that doesn't go below 5%.
      const answered = l.settled[p] || now - l.at > ANSWERS;
      l.settled[p] = true;
      if (fresh) return false;
      if (p === 'color' && was.colorMode !== 'color') return true; // the day only sends whites, so this is never an answer
      if (!answered || was[p] == null) return false;
      return !matches(p, patch[p], was[p]) && !(l.sent[p] !== undefined && matches(p, patch[p], l.sent[p]));
    });
    if (changed.length) this.hold(id, group, changed.includes('color') ? PROPS : changed, true, new Date(now));
  }

  /** After a state changed. A wall switch was used when a light says it's on without being told to. */
  onState(id, prev, next, changed) {
    if (!changed.includes('on') || !next.on || prev.on !== false || !this.groupOf(id)) return;
    const l = this.light(id);
    if (Date.now() - l.at < SETTLES) return;
    l.sent = {};
    this.adjust(id);
  }

  /** A lamp behind an ordinary wall switch loses its power, so coming back is the same as coming on. */
  onOnline(id, on) {
    if (!this.groupOf(id)) return;
    const l = this.light(id);
    if (!on) { l.lostAt = Date.now(); return; }
    if (l.lostAt && Date.now() - l.lostAt > FORGETS) this.forget(id);
    l.lostAt = 0;
    l.sent = {};
    this.adjust(id);
  }

  // ---- following the day -------------------------------------------------------

  tick(now = new Date()) {
    if (!this.running) return;
    const { holds, asleep, groups } = this.data;
    let dirty = false;
    for (const [id, held] of Object.entries(holds)) {
      for (const p of PROPS) if (held[p] <= +now) { delete held[p]; dirty = true; }
      if (!Object.keys(held).length) delete holds[id];
    }
    for (const [id, until] of Object.entries(asleep)) if (until <= +now) { delete asleep[id]; dirty = true; }
    if (dirty) this.changed();
    for (const id of groups.flatMap((g) => g.deviceIds)) this.adjust(id, now);
  }

  /** Takes a light one step further, if it's on and the day moved enough. */
  adjust(id, now = new Date()) {
    const group = this.groupOf(id);
    if (!group || !this.hub.data.devices[id]) return undefined;
    const device = this.hub.device(id);
    const l = this.light(id);
    if (!device.online) { l.lostAt ||= +now; return undefined; }
    // The whole bridge was away, which no light says by itself.
    if (l.lostAt) { if (+now - l.lostAt > FORGETS) this.forget(id); l.lostAt = 0; l.sent = {}; }
    if (!device.state.on || +now - l.offAt < SETTLES || !canFollow(device)) return undefined;
    l.offAt = 0;
    const want = this.target(device, group, now);
    const set = Object.fromEntries(Object.entries(want).filter(([p, v]) => this.worthIt(p, v, l.sent[p], group)));
    if (!Object.keys(set).length) return undefined;
    // Remembered right away, so the next look doesn't send it again while it's on its way.
    const old = { ...l.sent };
    Object.assign(l.sent, set);
    l.at = Date.now();
    l.settled = {};
    const job = (this.busy.get(device.connId) ?? Promise.resolve()).then(async () => {
      // Someone may have changed or switched off the light while this waited for its turn.
      const d = this.hub.data.devices[id] && this.hub.device(id);
      const held = this.data.holds[id] ?? {};
      const still = Object.fromEntries(Object.entries(set).filter(([p]) => !held[p]));
      if (!d?.state.on || !d.online || l.offAt || !this.groupOf(id) || !Object.keys(still).length) return;
      try { await this.hub.nudge(id, still); } catch (e) {
        l.sent = old;
        this.hub.log(`natural light, ${device.name}:`, e.message);
      }
    });
    this.busy.set(device.connId, job);
    return job;
  }

  worthIt(prop, want, sent, group) {
    if (sent === undefined) return true;
    if (want === sent) return false;
    // The last bit to the brightest or dimmest is always sent, or a light would stop just before it.
    if (prop === 'brightness') return Math.abs(want - sent) >= STEP.brightness || want === group.max || want === group.min;
    return Math.abs(mired(want) - mired(sent)) >= STEP.mired || want === group.warm;
  }

  // ---- what people ask for -------------------------------------------------------

  need() { if (!this.running) throw new UserError('Natural light is off. The owner of this home can turn it on in Settings, Natural light.'); }
  group(id) {
    const g = this.data.groups.find((x) => x.id === id);
    if (!g) throw new UserError('That group of lights isn’t here any more.', 'missing');
    return g;
  }

  /** Ends a change by hand, and goes to where the day is now. */
  follow(id) {
    this.need();
    this.hub.device(id);
    if (!this.groupOf(id)) throw new UserError('This light isn’t in a group that follows the day.');
    delete this.data.holds[id];
    this.light(id).sent = {};
    this.changed();
    return this.adjust(id);
  }

  /** Everything in a group as dim and as warm as it goes, until someone ends it or the next morning. Lights that are off stay off. */
  sleep(id, on, by = '') {
    this.need();
    const g = this.group(id);
    if (Boolean(this.data.asleep[id]) === on) return undefined;
    if (on) this.data.asleep[id] = this.morning(g, new Date()); else delete this.data.asleep[id];
    for (const d of g.deviceIds) { delete this.data.holds[d]; this.light(d).sent = {}; }
    this.hub.note(`${g.name}: sleep ${on ? 'started' : 'ended'}`, { icon: 'moon', by });
    this.changed();
    return Promise.all(g.deviceIds.map((d) => this.adjust(d)));
  }

  /** Turned on for the first time, every light that can follow the day is in one group. */
  enable(on) {
    const { data } = this;
    if (data.on === on) return;
    Object.assign(data, { on, holds: {}, asleep: {} });
    this.lights.clear();
    if (on && !data.groups.length) data.groups.push({ id: newId(), name: 'Whole home', ...DEFAULTS, deviceIds: this.hub.devices().filter((d) => canFollow(d) && !d.hidden).map((d) => d.id) });
    if (on) for (const g of data.groups) this.keepColors(g, g.deviceIds);
    this.hub.note(`Natural light turned ${on ? 'on' : 'off'}`, { icon: 'sun' });
    this.changed();
    this.tick();
  }

  save(input) {
    const { groups } = this.data;
    const old = input.id ? this.group(input.id) : null;
    if (!old && groups.length >= MOST_GROUPS) throw new UserError(`There’s room for ${MOST_GROUPS} groups. Delete one first.`);
    const name = String(input.name ?? old?.name ?? '').trim().slice(0, 30);
    if (!name) throw new UserError('Please give it a name.');
    if (groups.some((g) => g !== old && g.name.toLowerCase() === name.toLowerCase())) throw new UserError('You already have a group with that name.');
    const number = (key, [min, max], what) => {
      const n = input[key] === undefined ? (old ?? DEFAULTS)[key] : Number(input[key]);
      if (!Number.isFinite(n) || n < min || n > max) throw new UserError(`${what} should be between ${min} and ${max}.`);
      return Math.round(n);
    };
    const given = input.earliest === undefined ? (old ?? DEFAULTS).earliest : input.earliest;
    const g = {
      id: old?.id ?? newId(), name,
      max: number('max', LIMITS.brightness, 'The brightest'), min: number('min', LIMITS.brightness, 'The dimmest'),
      cool: number('cool', LIMITS.white, 'The coolest'), warm: number('warm', LIMITS.white, 'The warmest'),
      rise: number('rise', [-DAY, DAY], 'The morning'), set: number('set', [-DAY, DAY], 'The evening'),
      earliest: given === null ? null : number('earliest', LIMITS.set, 'The time the evening waits for'),
      hold: number('hold', [0, DAY], 'The minutes'),
      deviceIds: [...new Set(input.deviceIds ?? old?.deviceIds ?? [])].map((id) => {
        const d = this.hub.device(id);
        if (!canFollow(d)) throw new UserError(`${d.name} can’t dim or change its white tone, so it can’t follow the day.`);
        return id;
      }),
    };
    if (g.min > g.max) throw new UserError('The dimmest can’t be brighter than the brightest.');
    if (g.warm > g.cool) throw new UserError('The warmest can’t be cooler than the coolest.');
    if (!g.deviceIds.length) throw new UserError('Choose at least one light for this group.');
    const before = new Set(old?.deviceIds);
    const left = [...before].filter((id) => !g.deviceIds.includes(id));
    for (const other of groups) if (other !== old) other.deviceIds = other.deviceIds.filter((id) => !g.deviceIds.includes(id));
    if (old) Object.assign(old, g); else groups.push(g);
    for (const id of left) delete this.data.holds[id];
    if (this.running) this.keepColors(g, g.deviceIds.filter((id) => !before.has(id)));
    this.changed();
    this.tick();
    return g;
  }

  /** A light that shows a color when it joins keeps it until it goes off. Nobody expects a red lamp to turn white by itself. */
  keepColors(group, ids) {
    const now = new Date();
    for (const id of ids) { const s = this.hub.states.get(id); if (s?.on && s.colorMode === 'color') this.hold(id, group, PROPS, false, now); }
  }

  remove(id) {
    const g = this.group(id);
    this.data.groups = this.data.groups.filter((x) => x !== g);
    delete this.data.asleep[id];
    for (const d of g.deviceIds) delete this.data.holds[d];
    this.changed();
  }

  /** The device is gone for good. */
  drop(id) {
    this.lights.delete(id);
    delete this.data.holds[id];
    for (const g of this.data.groups) g.deviceIds = g.deviceIds.filter((d) => d !== id);
  }

  saved() { this.hub.store.save(); }
  changed() { this.hub.changed(); }

  // ---- what the screen sees --------------------------------------------------------

  /** For one light: which group it's in, and until when it stays as someone set it. `untilOff` says that only the light going off or the morning ends that. */
  view(id) {
    const g = this.groupOf(id);
    if (!g) return null;
    const held = this.data.holds[id] ? Math.max(...Object.values(this.data.holds[id])) : null;
    return { groupId: g.id, held, untilOff: held !== null && held >= this.morning(g, new Date()) - MINUTE, asleep: Boolean(this.data.asleep[g.id]) };
  }
  snapshot() {
    const { on, groups, asleep } = this.data;
    return { on, groups: groups.map((g) => ({ ...g, asleep: asleep[g.id] ?? null })) };
  }
}
