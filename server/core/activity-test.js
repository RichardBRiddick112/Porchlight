// Testing an activity while setting it up: runs the whole thing, once or many times in a row, and keeps what each step did.
//
// Every step ends up as one of these:
//   ok      the device itself said it did it, or there was nothing to check, such as a pause
//   unsure  it was sent, but this device can't say whether it worked
//   failed  it didn't work, or something undid it right afterwards
import { matches, expects } from './confirm.js';

const OFF_LIMIT = 20_000;
const REST = 8000; // TVs need a moment in standby before they listen again
const SETTLE = 4000;
const LASTING = ['on', 'source', 'volume', 'muted']; // what shouldn't change by itself once it's right

const verdict = (s) => (s.status === 'failed' ? 'failed' : s.type === 'device' && !s.already && s.check !== 'yes' ? 'unsure' : 'ok');

export class ActivityTest {
  constructor(activities) {
    this.activities = activities;
    this.latest = null;
  }

  get running() { return this.latest?.phase === 'off' || this.latest?.phase === 'starting'; }
  uses(roomId) { return this.running && this.latest.activity.roomId === roomId; }

  start(activity, { rounds = 1, fromOff = true, saved = false, by = '' } = {}) {
    const { activities } = this;
    this.stop();
    const { roomId } = activity;
    const old = activities.runs.get(roomId);
    if (old) activities.cancel(old);
    activities.runs.delete(roomId);
    const before = activities.list.find((a) => a.id === activities.current[roomId]);
    delete activities.current[roomId];
    const test = {
      id: globalThis.crypto.randomUUID().slice(0, 8), activity, saved, rounds, round: 1, phase: 'off', run: null, results: [], troubles: [],
      tally: activity.steps.map(() => ({ ok: 0, unsure: 0, failed: 0, slowest: 0, message: '' })),
    };
    this.latest = test;
    activities.hub.changed();
    test.finished = this.work(test, before, fromOff).then(() => this.finish(test, by), (e) => {
      if (!test.stopped) { activities.hub.log('activity test failed', e); this.finish(test, by); }
    });
    return test.id;
  }

  /** Works through a list and stays reachable for `stop`. */
  async go(test, steps, watch) {
    if (test.stopped) throw new Error('stopped');
    test.run = this.activities.fresh(steps, watch);
    this.activities.tell();
    await this.activities.work(test.run);
    return test.run;
  }

  async work(test, before, fromOff) {
    const { activities } = this;
    const { activity } = test;
    for (; ; test.round++) {
      test.phase = 'off';
      const again = test.round > 1;
      const leaving = !again && before && before.id !== activity.id ? [...before.endSteps, ...activities.offSteps(before, activity)] : [];
      const off = again || fromOff ? activities.offSteps(activity, null) : [];
      const steps = [...leaving, ...(again ? activity.endSteps : []), ...off];
      if (steps.length) await this.switchOff(test, steps, off);

      if (test.stopped) return;
      test.phase = 'starting';
      const from = Date.now();
      const run = await this.go(test, activity.steps, true);
      const took = Math.max(0, ...run.steps.map((s) => (s.heardAt ?? s.doneAt) - from));
      await activities.sleep(run, SETTLE);
      this.undone(run);
      this.count(test, run, took);
      if (test.round >= test.rounds) return;
    }
  }

  /** Every round starts the way an evening does: with everything off. */
  async switchOff(test, steps, off) {
    const { activities } = this;
    const { hub } = activities;
    const run = await this.go(test, steps, false);
    // Something that's asleep may not answer when it's told to go to sleep, and that's fine.
    const troubles = run.steps.filter((s) => s.status === 'failed' && !(s.set?.on === false && hub.states.get(s.deviceId)?.on === false)).map((s) => s.message);
    const awake = () => off.map((s) => s.deviceId).filter((id) => hub.data.devices[id] && !hub.data.devices[id].meta.assumed && hub.reports.get(id)?.on?.value === true);
    const end = Date.now() + OFF_LIMIT / activities.speed;
    while (awake().length && Date.now() < end) await activities.sleep(run, 200);
    troubles.push(...awake().map((id) => `${hub.device(id).name} didn't switch off.`));
    for (const t of troubles) if (!test.troubles.includes(t)) test.troubles.push(t);
    if (off.length && run.steps.some((s) => s.set?.on === false && !s.already)) await activities.sleep(run, REST);
  }

  /** A TV that switches on can pull the receiver to another input a moment after it was right. */
  undone(run) {
    const { hub } = this.activities;
    const settled = new Set();
    const loose = new Set(); // devices that got a button or code afterwards, which can change anything on them
    for (const step of [...run.steps].reverse()) {
      if (step.type === 'wait') continue;
      if (step.type !== 'device') return; // a scene or web request may have changed the rest on purpose
      if (step.set.key || step.set.raw) loose.add(step.deviceId);
      if (loose.has(step.deviceId)) continue;
      let target;
      try { target = expects(hub, step.deviceId, step.set) ?? {}; } catch { continue; }
      for (const [k, wanted] of Object.entries(target)) {
        const key = `${step.deviceId} ${k}`;
        if (settled.has(key)) continue;
        settled.add(key);
        const said = hub.reports.get(step.deviceId)[k].value;
        if (!LASTING.includes(k) || step.status !== 'done' || !(step.check === 'yes' || step.already) || matches(k, said, wanted)) continue;
        const d = hub.device(step.deviceId);
        const input = k === 'source' && d.meta.sources?.find((s) => s.id === said)?.name;
        Object.assign(step, { status: 'failed', message: k === 'on' ? `It worked, but then ${d.name} switched ${said ? 'on' : 'off'} again.` : `It worked, but then ${d.name} changed ${input ? `to ${input}` : 'again'}.` });
      }
    }
  }

  count(test, run, took) {
    const seen = run.steps.map(verdict);
    run.steps.forEach((s, i) => {
      const t = test.tally[i];
      t[seen[i]]++;
      if (seen[i] === 'failed') t.message = s.message;
      else t.slowest = Math.max(t.slowest, (s.heardAt ?? s.doneAt) - s.startedAt);
    });
    test.results.push({ verdict: seen.includes('failed') ? 'failed' : seen.includes('unsure') ? 'unsure' : 'ok', took });
    this.activities.tell();
  }

  finish(test, by) {
    if (test.stopped) return;
    test.phase = 'done';
    const { activity, results } = test;
    const { hub, list, current } = this.activities;
    // What's on now is the activity, so its room shows it and can switch it off.
    if (list.some((a) => a.id === activity.id)) current[activity.roomId] = activity.id;
    const good = results.filter((r) => r.verdict !== 'failed').length;
    hub.note(`"${activity.name}" was tested: ${results.length === 1 ? (good ? 'nothing failed' : 'something didn’t work') : `nothing failed in ${good} of ${results.length} tries`}`, { icon: good === results.length ? 'check' : 'alert', by });
    hub.changed();
  }

  stop({ off = false } = {}) {
    const test = this.latest;
    if (!test) return;
    const { activities } = this;
    if (this.running) {
      const started = test.phase === 'starting';
      Object.assign(test, { stopped: true, phase: 'stopped' });
      if (test.run) activities.cancel(test.run);
      if (started && activities.list.some((a) => a.id === test.activity.id)) activities.current[test.activity.roomId] = test.activity.id;
      activities.hub.changed();
    }
    if (off) {
      const { activity } = test;
      this.latest = null;
      delete activities.current[activity.roomId];
      activities.run(activity.roomId, activity.id, 'ending', [...activity.endSteps, ...activities.offSteps(activity, null)]);
    }
  }

  view() {
    const t = this.latest;
    if (!t) return null;
    const starting = t.phase !== 'off' && t.run?.watch;
    return {
      id: t.id, activityId: t.saved ? t.activity.id : null, name: t.activity.name, phase: t.phase, round: t.round, rounds: t.rounds, results: t.results, troubles: t.troubles, tally: t.tally,
      steps: starting ? t.run.steps.map((s) => ({ status: s.status, message: s.message, check: s.check ?? '', tries: s.tries ?? 1, took: s.status === 'done' || s.status === 'failed' ? (s.heardAt ?? s.doneAt) - s.startedAt : null, verdict: s.status === 'done' || s.status === 'failed' ? verdict(s) : null })) : [],
    };
  }
}
