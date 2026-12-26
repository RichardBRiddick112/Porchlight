// "Watch Apple TV" as one tap: everything on, everything on the right input, and only what's no longer needed switched off.
//
// An activity belongs to a room and holds:
//   deviceIds  the devices it uses, which is also what gets switched off afterwards
//   controlId  whose remote the screen shows, volumeId whose volume it changes
//   steps      what to do when it starts, in order. Any command any device has can be a step.
//   endSteps   extra things to do when it ends
//   buttons    the owner's own row above the arrows: [{ id, name, steps }]. Without it, the row follows from the device in charge.
//   endpoint   what it's about: { deviceId }, or { name, out } for something the app can't control. See web/src/endpoints.js
// A device step can have `retries`: how often to send it again when the device doesn't do it.
import { ActivityTest } from './activity-test.js';
import { confirmLimit, expects, heardIt } from './confirm.js';
import { isSubsystem } from './subsystems.js';
import { UserError } from './errors.js';

const WAKE_LIMIT = 25_000;
const SETTLE = 1500;
const CHECK_AFTER = 2500;
const TRIES = 3;
const RETRY_AFTER = 2000;

/** Thrown inside a run that was replaced by a newer one. */
const STOPPED = Symbol('stopped');

export class Activities {
  constructor(hub, { speed = 1 } = {}) {
    this.hub = hub;
    this.speed = speed; // tests run the clock faster
    this.runs = new Map(); // room id -> the latest run
    this.test = new ActivityTest(this);
  }

  get list() { return this.hub.data.activities; }
  get current() { return this.hub.data.current; }

  find(id) {
    const a = this.list.find((x) => x.id === id);
    if (!a) throw new UserError('That activity was deleted.', 'missing');
    return a;
  }

  /** Does what one of the owner's buttons is for. Whoever pressed it is waiting, so it says right away what went wrong. */
  async press(id, buttonId, by = '') {
    return this.pressButton(this.find(id).buttons?.find((b) => b.id === buttonId), by);
  }
  async pressButton(button, by = '') {
    if (!button) throw new UserError('That button was removed.', 'missing');
    for (const step of button.steps) {
      if (step.type === 'wait') { await this.pause(step.seconds * 1000); continue; }
      for (let i = 0; i < (step.times ?? 1); i++) {
        if (i) await this.pause(350);
        const result = await this.hub.act(step, by);
        if (result?.failed?.length) throw new UserError(`${result.failed.join(', ')} didn't respond.`);
      }
    }
  }
  pause(ms) { return new Promise((resolve) => { setTimeout(resolve, ms / this.speed); }); }

  stopAll() { this.test.stop(); for (const run of this.runs.values()) this.cancel(run); this.runs.clear(); }
  cancel(run) { run.stopped = true; for (const wake of run.sleepers) wake(); }

  /** Starts an activity and returns straight away. The screen follows along through the snapshot. */
  start(id, by = '') {
    const next = this.find(id);
    if (this.isSubsystem(next)) {
      // Checking who's at the door doesn't change what's on in the room, so the movie goes on.
      this.hub.note(`"${next.name}" opened`, { icon: 'play', by });
      return this.run(`look:${id}`, id, 'starting', next.steps);
    }
    const before = this.list.find((a) => a.id === this.current[next.roomId]);
    this.current[next.roomId] = id;
    this.hub.note(`"${next.name}" started`, { icon: 'play', by });
    const leaving = before && before.id !== id ? before : null;
    const steps = [
      ...(leaving?.endSteps ?? []),
      ...(leaving ? this.offSteps(leaving, next) : []),
      ...next.steps,
    ];
    return this.run(next.roomId, id, 'starting', steps);
  }

  /** What it does is going on already, started some other way, so it counts as on from now. Nothing is sent to any device. */
  join(id) {
    const a = this.find(id);
    if (this.isSubsystem(a) || this.current[a.roomId]) throw new UserError('Something else is on in that room now. Go back and try again.');
    this.current[a.roomId] = id;
    this.runs.delete(a.roomId);
    this.hub.changed();
  }

  stop(roomId, by = '') {
    const a = this.list.find((x) => x.id === this.current[roomId]);
    if (!a) return undefined;
    delete this.current[roomId];
    this.hub.note(`"${a.name}" ended`, { icon: 'power', by });
    return this.run(roomId, a.id, 'ending', [...a.endSteps, ...this.offSteps(a, null)]);
  }

  /** The screen has a page for it, and it isn't something that's on in a room. */
  isSubsystem(a) { return isSubsystem(a, (id) => this.hub.data.devices[id]); }

  /** Switches off what `from` used, except anything `to` or another room still needs. */
  offSteps(from, to) {
    const busy = new Set(to?.deviceIds ?? []);
    for (const [roomId, id] of Object.entries(this.current)) {
      if (roomId !== from.roomId) for (const d of this.list.find((a) => a.id === id)?.deviceIds ?? []) busy.add(d);
    }
    // Sources first and the TV and receiver last, the way you'd do it by hand.
    return from.deviceIds.map((id) => this.hub.data.devices[id]).filter((d) => d && !busy.has(d.id) && d.caps.includes('on') && !d.meta.wakeOnly).map((d) => d.id).reverse()
      .map((deviceId) => ({ type: 'device', deviceId, set: { on: false } }));
  }

  run(roomId, activityId, phase, steps) {
    const old = this.runs.get(roomId);
    if (old) this.cancel(old);
    if (this.test.uses(roomId)) this.test.stop();
    const run = { ...this.fresh(steps), roomId, activityId, phase, startedAt: Date.now() };
    this.runs.set(roomId, run);
    this.hub.changed();
    run.finished = this.work(run).catch((e) => { if (e !== STOPPED) this.hub.log('activity failed', e); }).then(() => {
      if (run.stopped) return;
      run.phase = run.phase === 'starting' ? 'on' : 'off';
      const failed = run.steps.filter((s) => s.status === 'failed').length;
      if (failed) this.hub.note(`"${this.list.find((a) => a.id === activityId)?.name ?? 'Activity'}": ${failed === 1 ? 'one step' : `${failed} steps`} didn't work`, { icon: 'alert' });
      this.tell();
    });
    return run;
  }

  /** A list of steps that's ready to be worked through. `watch` also finds out whether each device did what it was told. */
  fresh(steps, watch = false) {
    return { steps: steps.map((s) => ({ ...s, status: 'waiting', message: '' })), stopped: false, sleepers: new Set(), watch };
  }

  tell() { this.hub.emit({ type: 'data' }); }

  /** What the screen needs to know about each room's latest run. */
  view() {
    return Object.fromEntries([...this.runs].map(([roomId, r]) => [roomId, { activityId: r.activityId, phase: r.phase, startedAt: r.startedAt, steps: r.steps.map(({ before, ...s }) => s) }]));
  }

  sleep(run, ms) {
    return new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); run.sleepers.delete(finish); if (run.stopped) reject(STOPPED); else resolve(); };
      const timer = setTimeout(finish, ms / this.speed);
      run.sleepers.add(finish);
      if (run.stopped) finish();
    });
  }

  mark(run, step, status, message = '') { Object.assign(step, { status, message, doneAt: Date.now() }); if (!run.stopped) this.tell(); }

  async work(run) {
    // Slow things (a TV waking up, checking an input) carry on per device while the next device gets going.
    const lanes = new Map();
    const woken = new Map();
    const watching = [];
    const later = (deviceId, job) => {
      const lane = (lanes.get(deviceId) ?? Promise.resolve()).then(job);
      lane.catch(() => {});
      lanes.set(deviceId, lane);
      return lane;
    };
    /** With retries, the next step for the same device waits for the answer. When testing, nothing waits, so the timing stays real. */
    const follow = (step, sent) => {
      if (step.retries) later(step.deviceId, () => this.confirm(run, step));
      else if (run.watch) {
        const seen = sent.then(() => this.confirm(run, step));
        seen.catch(() => {}); // stopped along with the run
        watching.push(seen);
      }
    };
    for (const step of run.steps) {
      if (run.stopped) throw STOPPED;
      this.mark(run, step, 'working');
      step.startedAt = Date.now();
      try {
        if (step.type === 'wait') await this.sleep(run, step.seconds * 1000);
        else if (step.type !== 'device') {
          const result = await this.hub.act(step, '');
          if (result?.failed?.length) throw new UserError(`${result.failed.join(', ')} didn't respond.`);
        } else {
          const { deviceId, set } = step;
          const d = this.hub.device(deviceId);
          if ('on' in set && Object.keys(set).length === 1 && d.state.on === set.on && d.online && !d.meta.assumed) { step.already = true; this.mark(run, step, 'done', set.on ? 'Already on' : 'Already off'); continue; }
          step.before = d.state;
          if (set.on) {
            woken.set(deviceId, true);
            follow(step, later(deviceId, () => this.wake(run, step)));
            continue;
          }
          await lanes.get(deviceId);
          if (set.on !== false) await this.ready(run, deviceId, woken.get(deviceId));
          woken.delete(deviceId);
          await this.send(run, step);
          // Music starts right away or says it can't. Choosing it again would start it from the top.
          if (set.source && !d.meta.music) { follow(step, later(deviceId, () => this.checkSource(run, step))); continue; }
          this.mark(run, step, 'done');
          follow(step, Promise.resolve());
          continue;
        }
        this.mark(run, step, 'done');
      } catch (e) {
        if (e === STOPPED) throw e;
        this.fail(run, step, e);
      }
    }
    await Promise.all([...lanes.values(), ...watching]);
  }

  /** Sends a step, with every press of a repeated button. After a failure it goes on with the press that didn't work. */
  async send(run, step) {
    let left = step.retries ?? 0;
    for (let i = 0; i < (step.times ?? 1);) {
      if (i) await this.sleep(run, 350);
      try { await this.hub.command(step.deviceId, step.set, '', { quiet: true }); step.sentAt = Date.now(); i++; } catch (e) {
        if (!left--) throw e;
        await this.again(run, step);
      }
    }
  }

  async again(run, step) {
    await this.sleep(run, RETRY_AFTER);
    step.tries = (step.tries ?? 1) + 1;
  }

  /**
   * Finds out from the device itself whether it did a step, and sends it again if it didn't and the step has retries.
   * step.check becomes 'yes', 'no', or 'unsure' for devices that don't tell.
   */
  async confirm(run, step) {
    if (step.status !== 'done') return;
    const { hub } = this;
    const { deviceId, set } = step;
    let left = step.retries ?? 0;
    let target = null;
    try { target = expects(hub, deviceId, set); } catch { /* it was removed, or lost that input, in the meantime */ }
    if (!target) { step.check = 'unsure'; this.tell(); return; }
    for (;;) {
      const end = Date.now() + confirmLimit(set) / this.speed;
      let at;
      while ((at = heardIt(hub, step, target)) === null && Date.now() < end) await this.sleep(run, 200);
      if (at !== null) { step.check = 'yes'; step.heardAt = Math.max(at, step.sentAt); this.tell(); return; }
      // An input was already tried again while checking it.
      if (left-- <= 0 || set.source) break;
      await this.again(run, step);
      try { await hub.command(deviceId, set, '', { quiet: true }); } catch (e) { if (left <= 0) return this.fail(run, step, e); }
    }
    step.check = 'no';
    return this.fail(run, step, new UserError(`${hub.device(deviceId).name} didn't do this, or didn't say so.`));
  }

  fail(run, step, e) {
    if (!(e instanceof UserError)) this.hub.log('activity step failed', e);
    this.mark(run, step, 'failed', e instanceof UserError ? e.message : "That didn't work.");
  }

  async wake(run, step) {
    try {
      const end = Date.now() + WAKE_LIMIT / this.speed;
      let left = step.retries ?? 0;
      for (;;) {
        try { await this.hub.command(step.deviceId, step.set, '', { quiet: true }); step.sentAt = Date.now(); break; } catch (e) {
          // Something that was asleep may need a moment before it's back on the network.
          if (e.code === 'offline' && Date.now() <= end) await this.sleep(run, 1500);
          else if (left-- > 0) await this.again(run, step);
          else throw e;
        }
      }
      this.mark(run, step, 'done');
    } catch (e) {
      if (e === STOPPED) throw e;
      this.fail(run, step, e);
    }
  }

  /** Waits until a device is awake enough to listen. If it never gets there, the step is tried anyway and reports for itself. */
  async ready(run, deviceId, justWoken) {
    const end = Date.now() + WAKE_LIMIT / this.speed;
    const awake = () => { const d = this.hub.device(deviceId); return d.online && (!d.caps.includes('on') || d.state.on !== false); };
    while (!awake() && Date.now() < end && justWoken) await this.sleep(run, 300);
    if (justWoken) await this.sleep(run, SETTLE);
  }

  /** Devices sometimes miss an input change while they're starting up, so look again and repeat it if needed. */
  async checkSource(run, step) {
    const { deviceId, set: { source } } = step;
    const tries = Math.max(TRIES, 1 + (step.retries ?? 0));
    try {
      for (let n = 1; ; n++) {
        await this.sleep(run, CHECK_AFTER);
        if (this.hub.device(deviceId).state.source === source) break;
        if (n >= tries) throw new UserError(`${this.hub.device(deviceId).name} didn't switch to the right input.`);
        step.tries = n + 1;
        await this.hub.command(deviceId, { source }, '', { quiet: true });
      }
      this.mark(run, step, 'done');
    } catch (e) {
      if (e === STOPPED) throw e;
      this.fail(run, step, e);
    }
  }

  /** If someone switches everything off with the old remotes, the activity is over. */
  onState(deviceId, changed) {
    if (!changed.includes('on')) return;
    for (const [roomId, id] of Object.entries(this.current)) {
      const a = this.list.find((x) => x.id === id);
      if (!a?.deviceIds.includes(deviceId) || this.runs.get(roomId)?.phase === 'starting') continue;
      const states = a.deviceIds.filter((d) => this.hub.data.devices[d]?.caps.includes('on')).map((d) => this.hub.states.get(d)?.on);
      if (states.length && states.every((on) => on === false)) { delete this.current[roomId]; this.runs.delete(roomId); this.hub.changed(); }
    }
  }

  /** Takes a removed device out of every activity. */
  forget(deviceId) {
    const keep = (steps) => steps.filter((s) => s.deviceId !== deviceId);
    for (const x of [...this.list, ...this.hub.data.customPages]) if (x.items) {
      x.items = x.items.map((i) => (i.type === 'button' ? { ...i, steps: keep(i.steps), lit: i.lit === deviceId ? '' : i.lit } : i)).filter((i) => i.type !== 'button' || i.steps.some((s) => s.type !== 'wait'));
    }
    for (const a of this.list) {
      a.deviceIds = a.deviceIds.filter((d) => d !== deviceId);
      a.steps = keep(a.steps);
      a.endSteps = keep(a.endSteps);
      if (a.buttons) a.buttons = a.buttons.map((b) => ({ ...b, steps: keep(b.steps) })).filter((b) => b.steps.some((s) => s.type !== 'wait'));
      if (a.controlId === deviceId) a.controlId = null;
      if (a.volumeId === deviceId) a.volumeId = null;
      if (a.endpoint?.deviceId === deviceId) a.endpoint = null;
      if (a.endpoint?.out?.to === deviceId) a.endpoint.out = null;
    }
  }
}
