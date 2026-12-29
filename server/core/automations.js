// "When this happens, do that." Kept deliberately small so every rule can be read as one plain sentence.
import { doorNames } from './doors.js';
import { happened } from './mail.js';
import { eventsDue } from './services.js';
import { rainComing, WEATHER_EVENTS } from './weather.js';
import { inWindow, isDark, localTime, parseClock, sunTimes } from './time.js';
import { matches } from './triggers.js';

const TICK = 10_000;
const CLEARED = 60 * 60_000; // a forecast goes back and forth, so something is only over after an hour
const RUNAWAY = { runs: 10, within: 60_000 };

export class Automations {
  constructor(hub) {
    this.hub = hub;
    this.held = new Map(); // "no motion for 10 minutes" timers, by automation id
    this.recent = new Map(); // automation id -> recent run times
    this.seen = new Map(); // what the weather was like last time, by automation id
    this.last = null;
    this.stopped = true;
    this.waits = new Set();
  }

  /** Notifications are rules too, see notifications.js. */
  get list() { return [...this.hub.data.automations, ...this.hub.data.notices]; }

  start() {
    this.stopped = false;
    this.last = null;
    this.timer = setInterval(() => this.tick(new Date()), TICK);
    this.timer.unref?.();
  }

  stop() {
    this.stopped = true;
    clearInterval(this.timer);
    for (const t of this.held.values()) clearTimeout(t.timer);
    this.held.clear();
    for (const cancel of this.waits) cancel();
  }

  /** Forget half-finished timers when a rule is edited or deleted. */
  reset(id) {
    clearTimeout(this.held.get(id)?.timer);
    this.held.delete(id);
    this.seen.delete(id);
  }

  /** The minute of the day a clock or sun trigger is due, or null if it isn't due that day. */
  dueMinute(trigger, now) {
    const { home } = this.hub.data;
    if (trigger.type === 'time') return parseClock(trigger.at);
    const sun = sunTimes(now, home);
    if (!sun) return null;
    const at = new Date(+sun[trigger.type] + (trigger.offset ?? 0) * 60_000);
    return localTime(at, home.tz).minutes;
  }

  tick(now) {
    const here = localTime(now, this.hub.data.home.tz);
    const { last } = this;
    this.last = { ...here, at: +now };
    if (!last || (last.day === here.day && last.minutes === here.minutes)) return;
    // Look at every minute since the last tick, so a rule isn't skipped when clocks jump forward in spring.
    // After a long sleep, don't replay the hours that were missed.
    let from = last.day === here.day ? last.minutes : -1;
    if (+now - last.at > 5 * 60_000) from = here.minutes - 1;
    for (const a of this.list) {
      if (!a.enabled || !['time', 'sunrise', 'sunset'].includes(a.trigger.type)) continue;
      if (a.trigger.days?.length && !a.trigger.days.includes(here.weekday)) continue;
      const due = this.dueMinute(a.trigger, now);
      if (due === null || due <= from || due > here.minutes) continue;
      // In autumn the same hour happens twice. Once is enough.
      const stamp = `${here.day} ${due}`;
      if (a.lastDue === stamp) continue;
      a.lastDue = stamp;
      this.run(a, now);
    }
    this.lookOutside(now);
    // Like the clock, an event that started while the computer was asleep isn't caught up on.
    this.lookAtCalendar(now, Math.max(last.at, +now - 5 * 60_000));
  }

  /** The weather, once a minute. The first look after starting, or after changing the rule, isn't news. */
  lookOutside(now) {
    const weather = this.hub.services.weather(+now);
    if (!weather) return;
    for (const a of this.list) {
      const t = a.trigger;
      if (!a.enabled || t.type !== 'weather') continue;
      const old = this.seen.get(a.id);
      if (t.event === 'warning') {
        const fresh = old && weather.warnings.filter((w) => !old.ids.includes(w.id));
        this.seen.set(a.id, { ids: [...new Set([...(old?.ids ?? []), ...weather.warnings.map((w) => w.id)])].slice(-100) });
        if (fresh?.length) this.run(a, now, { about: fresh[0] });
        continue;
      }
      const is = WEATHER_EVENTS[t.event].is(weather, t, +now);
      if (is === null) continue;
      const over = !is && (!old || !old.on || +now - old.at >= CLEARED);
      this.seen.set(a.id, over ? { on: false, at: +now } : is ? { on: true, at: +now } : old);
      if (is && old && !old.on) this.run(a, now);
    }
  }

  lookAtCalendar(now, from) {
    if (!this.list.some((a) => a.enabled && a.trigger.type === 'event')) return;
    const events = this.hub.services.shared(+now);
    for (const a of this.list) if (a.enabled && a.trigger.type === 'event') for (const e of eventsDue(events, a.trigger, from, +now)) this.run(a, now, { about: e });
  }

  onState(deviceId, prev, next, changed) {
    if (this.stopped) return;
    for (const a of this.list) {
      const t = a.trigger;
      if (!a.enabled || t.type !== 'device' || t.deviceId !== deviceId || !changed.includes(t.prop)) continue;
      if (t.op === 'changes') { if (prev[t.prop] !== undefined && next[t.prop] != null) this.run(a, new Date(), { about: { value: next[t.prop] } }); continue; }
      const now = matches(t, next);
      if (!now) { this.reset(a.id); continue; }
      // The first report after a restart is not news, so it doesn't count as something happening.
      if (prev[t.prop] === undefined || matches(t, prev)) continue;
      if (!t.minutes) { this.run(a, new Date(), { about: { value: next[t.prop] } }); continue; }
      this.reset(a.id);
      const timer = setTimeout(() => {
        this.held.delete(a.id);
        const device = this.hub.data.devices[deviceId] && this.hub.device(deviceId);
        const current = device ? { ...device.state, online: device.online } : {};
        if (this.list.includes(a) && a.enabled && matches(t, current)) this.run(a, new Date(), { about: { value: current[t.prop] } });
      }, t.minutes * 60_000);
      timer.unref?.();
      this.held.set(a.id, { timer });
    }
  }

  allowed(a, now) {
    const c = a.condition ?? { type: 'always' };
    const { home } = this.hub.data;
    if (c.type === 'dark') return isDark(now, home);
    if (c.type === 'light') return !isDark(now, home);
    if (c.type === 'between') return inWindow(localTime(now, home.tz).minutes, parseClock(c.from), parseClock(c.to));
    // Watering a garden that didn't need it beats one that dried out, so it also runs when the weather isn't known.
    if (c.type === 'dry') { const w = this.hub.services.weather(+now); return !w || rainComing(w, c.hours, +now) === null; }
    return true;
  }

  /** @param options.about the event or the weather warning that set it off */
  async run(a, now = new Date(), { force = false, about = null } = {}) {
    if (!force && !this.allowed(a, now)) return;
    const notice = this.hub.data.notices.includes(a);
    if (notice && !force && a.every && a.lastRun && +now - a.lastRun < a.every * 60_000) return;
    const runs = (this.recent.get(a.id) ?? []).filter((t) => +now - t < RUNAWAY.within);
    if (!force && runs.length >= RUNAWAY.runs) {
      a.enabled = false;
      // What someone made for themselves isn't in the history that everyone reads.
      if (notice) a.problem = 'Switched off, because it went off 10 times in a minute.';
      else this.hub.note(`"${a.name}" kept triggering itself, so it was switched off`, { icon: 'alert' });
      this.hub.changed();
      return;
    }
    this.recent.set(a.id, [...runs, +now]);
    a.lastRun = +now;
    if (!notice) this.hub.note(`"${a.name}" ran`, { icon: 'automation' });
    this.hub.changed();
    const failed = [];
    const event = { name: a.name, at: now, value: about?.value, what: happened(this.hub.data, a, now, { tried: force, about }) };
    for (const step of a.actions) {
      if (this.stopped) return;
      try {
        const doors = a.opensDoors ? [] : this.hub.doorsOpened([step]);
        if (doors.length) { this.hub.note(`"${a.name}" didn't open ${doorNames(doors)}, because the owner hasn't allowed that`, { icon: 'alert' }); continue; }
        const result = await this.step(step, event, a);
        failed.push(...(result?.failed ?? []));
      } catch (e) {
        failed.push(this.hub.data.devices[step.deviceId]?.name ?? 'a step');
        this.hub.log(`automation "${a.name}":`, e.message);
      }
    }
    if (failed.length) this.hub.note(`"${a.name}" couldn't reach ${[...new Set(failed)].join(', ')}`, { icon: 'alert' });
  }

  /** @param event the automation's name, when it ran and what set it off, for emails and notifications. */
  step(step, event, a) {
    // Not waited for, because a mail server can take a while.
    if (step.type === 'email') { this.hub.mailer?.send(step, event).catch((e) => this.hub.log('email failed:', e.message)); return undefined; }
    if (step.type === 'notify') { this.hub.notifications?.run(step, event, a); return undefined; }
    if (step.type !== 'wait') return this.hub.act(step, event.name, { opensDoors: a.opensDoors });
    return new Promise((resolve) => {
      const done = () => { clearTimeout(timer); this.waits.delete(done); resolve(); };
      const timer = setTimeout(done, step.minutes * 60_000);
      this.waits.add(done);
    });
  }
}
