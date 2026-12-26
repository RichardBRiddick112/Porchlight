// "Watch Apple TV" as one tap: everything on, everything on the right input, and only what's no longer needed switched off.
//
// An activity belongs to a room and holds:
//   deviceIds  the devices it uses, which is also what gets switched off afterwards
//   controlId  whose remote the screen shows, volumeId whose volume it changes
//   steps      what to do when it starts, in order. Any command any device has can be a step.
//   endSteps   extra things to do when it ends
//   buttons    the owner's own row above the arrows: [{ id, name, steps }]. Without it, the row follows from the device in charge.
//   endpoint   what it's about: { deviceId }, or { name, out } for something the app can't control. See web/src/endpoints.js
import { isSubsystem } from './subsystems.js';
import { UserError } from './errors.js';

const WAKE_LIMIT = 25_000;
const SETTLE = 1500;
const CHECK_AFTER = 2500;
const TRIES = 3;

/** Thrown inside a run that was replaced by a newer one. */
const STOPPED = Symbol('stopped');

export class Activities {
  constructor(hub, { speed = 1 } = {}) {
    this.hub = hub;
    this.speed = speed; // tests run the clock faster
    this.runs = new Map(); // room id -> the latest run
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

  stopAll() { for (const run of this.runs.values()) this.cancel(run); this.runs.clear(); }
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
    const run = { roomId, activityId, phase, startedAt: Date.now(), steps: steps.map((s) => ({ ...s, status: 'waiting', message: '' })), stopped: false, sleepers: new Set() };
    this.runs.set(roomId, run);
    this.hub.changed();
    run.finished = this.work(run).catch((e) => { if (e !== STOPPED) this.hub.log('activity failed', e); }).then(() => {
      if (run.stopped) return;
      run.phase = run.phase === 'starting' ? 'on' : 'off';
      const failed = run.steps.filter((s) => s.status === 'failed').length;
      if (failed) this.hub.note(`"${this.list.find((a) => a.id === activityId)?.name}": ${failed === 1 ? 'one step' : `${failed} steps`} didn't work`, { icon: 'alert' });
      this.tell();
    });
    return run;
  }

  tell() { this.hub.emit({ type: 'data' }); }

  /** What the screen needs to know about each room's latest run. */
  view() {
    return Object.fromEntries([...this.runs].map(([roomId, r]) => [roomId, { activityId: r.activityId, phase: r.phase, startedAt: r.startedAt, steps: r.steps }]));
  }

  sleep(run, ms) {
    return new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timer); run.sleepers.delete(finish); if (run.stopped) reject(STOPPED); else resolve(); };
      const timer = setTimeout(finish, ms / this.speed);
      run.sleepers.add(finish);
      if (run.stopped) finish();
    });
  }

  mark(run, step, status, message = '') { Object.assign(step, { status, message }); if (!run.stopped) this.tell(); }

  async work(run) {
    // Slow things (a TV waking up, checking an input) carry on per device while the next device gets going.
    const lanes = new Map();
    const woken = new Map();
    const later = (deviceId, job) => {
      const lane = (lanes.get(deviceId) ?? Promise.resolve()).then(job);
      lane.catch(() => {});
      lanes.set(deviceId, lane);
    };
    for (const step of run.steps) {
      if (run.stopped) throw STOPPED;
      this.mark(run, step, 'working');
      try {
        if (step.type === 'wait') await this.sleep(run, step.seconds * 1000);
        else if (step.type !== 'device') {
          const result = await this.hub.act(step, '');
          if (result?.failed?.length) throw new UserError(`${result.failed.join(', ')} didn't respond.`);
        } else {
          const { deviceId, set } = step;
          const d = this.hub.device(deviceId);
          if ('on' in set && Object.keys(set).length === 1 && d.state.on === set.on && d.online && !d.meta.assumed) { this.mark(run, step, 'done', set.on ? 'Already on' : 'Already off'); continue; }
          if (set.on) {
            woken.set(deviceId, true);
            later(deviceId, () => this.wake(run, step));
            continue;
          }
          await lanes.get(deviceId);
          if (set.on !== false) await this.ready(run, deviceId, woken.get(deviceId));
          woken.delete(deviceId);
          await this.hub.command(deviceId, set, '', { quiet: true });
          // Music starts right away or says it can't. Choosing it again would start it from the top.
          if (set.source && !d.meta.music) { later(deviceId, () => this.checkSource(run, step)); continue; }
          for (let i = 1; i < (step.times ?? 1); i++) { await this.sleep(run, 350); await this.hub.command(deviceId, set, '', { quiet: true }); }
        }
        this.mark(run, step, 'done');
      } catch (e) {
        if (e === STOPPED) throw e;
        this.fail(run, step, e);
      }
    }
    await Promise.all(lanes.values());
  }

  fail(run, step, e) {
    if (!(e instanceof UserError)) this.hub.log('activity step failed', e);
    this.mark(run, step, 'failed', e instanceof UserError ? e.message : "That didn't work.");
  }

  async wake(run, step) {
    try {
      const end = Date.now() + WAKE_LIMIT / this.speed;
      for (;;) {
        try { await this.hub.command(step.deviceId, step.set, '', { quiet: true }); break; } catch (e) {
          // Something that was asleep may need a moment before it's back on the network.
          if (e.code !== 'offline' || Date.now() > end) throw e;
          await this.sleep(run, 1500);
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
    try {
      for (let n = 1; ; n++) {
        await this.sleep(run, CHECK_AFTER);
        if (this.hub.device(deviceId).state.source === source) break;
        if (n === TRIES) throw new UserError(`${this.hub.device(deviceId).name} didn't switch to the right input.`);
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
