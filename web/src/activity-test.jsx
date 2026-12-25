// Testing an activity while setting it up: run it, see what every step did, adjust it, and run it again.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Check, CircleAlert, CircleHelp, Play, Power, SlidersHorizontal, Square } from 'lucide-preact';
import { attempt, rpc, useApp } from './client.js';
import { Button, Field } from './ui.jsx';
import { stepWords } from './words.js';

const seconds = (ms) => { const s = Math.round(ms / 100) / 10; return `${s >= 10 ? Math.round(s) : s} ${s === 1 ? 'second' : 'seconds'}`; };
const PAUSES = [0, 1, 2, 3, 5, 10, 15, 20];
const TRIES = [0, 1, 2, 3, 5];
const canRetry = (s) => s.type === 'device';

/** What a step did, in a few words. `t` counts all the tries so far, `now` is the one that's running or ran last. */
function result(step, t, now, rounds) {
  if (now?.status === 'working') return { tone: 'busy', text: 'Working on it…' };
  const count = t ? t.ok + t.unsure + t.failed : 0;
  if (!count) {
    if (!now?.verdict) return null;
    if (now.verdict === 'failed') return { tone: 'bad', text: now.message };
    return now.verdict === 'ok' ? { tone: 'good', text: step.type === 'wait' ? 'Done' : now.message || 'Confirmed' } : { tone: 'busy', text: 'Sent, waiting for the device…' };
  }
  if (t.failed) return { tone: 'bad', text: rounds > 1 || count > 1 ? `Didn’t work ${t.failed} of ${count} times. ${t.message}` : t.message };
  const extra = now?.tries > 1 ? ` It took ${now.tries} tries.` : '';
  if (t.unsure) return { tone: 'unsure', text: `Sent. The app can’t tell if it worked, so check it yourself.${extra}` };
  if (step.type === 'wait') return { tone: 'good', text: 'Done' };
  if (step.type !== 'device') return { tone: 'good', text: 'Sent without a problem' };
  if (count === 1 && now?.message) return { tone: 'good', text: now.message };
  return { tone: 'good', text: `Confirmed by the device${count > 1 ? ` ${count} times` : ''}, ${t.slowest < 500 ? 'right away' : `${count > 1 ? 'at most ' : ''}${seconds(t.slowest)} after the step began`}.${extra}` };
}
const MARKS = { good: Check, bad: CircleAlert, unsure: CircleHelp };

function Adjust({ steps, i, onChange }) {
  const step = steps[i];
  const before = steps[i - 1]?.type === 'wait' ? steps[i - 1] : null;
  const pause = (n) => {
    if (before) onChange(n ? steps.map((s) => (s === before ? { type: 'wait', seconds: n } : s)) : steps.filter((s) => s !== before));
    else if (n) onChange([...steps.slice(0, i), { type: 'wait', seconds: n }, ...steps.slice(i)]);
  };
  const retry = (n) => { const { retries, ...rest } = step; onChange(steps.map((s) => (s === step ? { ...rest, ...(n ? { retries: n } : {}) } : s))); };
  const move = (by) => { const next = [...steps]; [next[i], next[i + by]] = [next[i + by], next[i]]; onChange(next); };
  const choices = (list, now) => (list.includes(now) ? list : [...list, now].sort((x, y) => x - y));
  return <div class="adjust">
    {step.type === 'wait' ? <Field label="How long">{(id) => <select id={id} value={step.seconds} onChange={(e) => onChange(steps.map((s) => (s === step ? { type: 'wait', seconds: Number(e.currentTarget.value) } : s)))}>{choices(PAUSES.slice(1), step.seconds).map((n) => <option key={n} value={n}>{n} {n === 1 ? 'second' : 'seconds'}</option>)}</select>}</Field>
      : <Field label="Pause before this step">{(id) => <select id={id} value={before?.seconds ?? 0} onChange={(e) => pause(Number(e.currentTarget.value))}>{choices(PAUSES, before?.seconds ?? 0).map((n) => <option key={n} value={n}>{n ? `${n} ${n === 1 ? 'second' : 'seconds'}` : 'No pause'}</option>)}</select>}</Field>}
    {canRetry(step) && <Field label="If it doesn’t work">{(id) => <select id={id} value={step.retries ?? 0} onChange={(e) => retry(Number(e.currentTarget.value))}>{TRIES.map((n) => <option key={n} value={n}>{n ? `Try again, up to ${n} ${n === 1 ? 'time' : 'times'}` : 'Go on with the next step'}</option>)}</select>}</Field>}
    <div class="button-row"><Button icon={ArrowUp} disabled={i === 0} onClick={() => move(-1)}>Earlier</Button><Button icon={ArrowDown} disabled={i === steps.length - 1} onClick={() => move(1)}>Later</Button></div>
  </div>;
}

function Summary({ test, home }) {
  const { phase, round, rounds, results, troubles, steps } = test;
  const bad = results.filter((r) => r.verdict === 'failed').length;
  const unsure = results.some((r) => r.verdict === 'unsure');
  const count = results.length;
  if (phase === 'off' || phase === 'starting') {
    const done = steps.filter((s) => s.status === 'done' || s.status === 'failed').length;
    return <section class="zone-progress" role="status">
      <p><span class="spinner" aria-hidden="true" /><strong>{rounds > 1 ? `Try ${round} of ${rounds}` : 'Testing'}</strong><span class="muted">{phase === 'off' ? 'Switching everything off first' : done === steps.length ? 'Checking that it stays right' : 'Starting the activity'}</span></p>
      <div class="bar" aria-hidden="true"><i style={{ width: `${((round - 1 + (phase === 'off' ? 0 : done / steps.length)) / rounds) * 100}%` }} /></div>
      {count > 0 && <p class="muted">{bad ? `Something didn’t work in ${bad} of ${count} so far.` : `Nothing failed in ${count} so far.`}</p>}
    </section>;
  }
  const stopped = phase === 'stopped';
  if (!count) return <p role="status">{stopped ? 'You stopped the test before it was finished.' : 'The test didn’t finish. Please try again.'}</p>;
  const slowest = Math.max(...results.map((r) => r.took));
  const title = count === 1 ? (bad ? 'Something didn’t work' : unsure ? 'Nothing failed, but check the steps marked below' : 'It works') : bad ? `It worked ${count - bad} of ${count} times` : `Nothing failed in ${count} tries`;
  return <section class={`verdict ${bad ? 'is-bad' : unsure ? 'is-unsure' : 'is-good'}`} role="status">
    <h3>{title}</h3>
    <p>{bad ? 'Choose Adjust on a marked step to give it more time or let it try again. Then test once more.' : `Ready in ${count > 1 ? 'at most ' : ''}${seconds(slowest)}.${unsure && count > 1 ? ' Some steps can’t be checked by the app, so look at them yourself.' : ''}${count === 1 ? ' Now try it several times in a row.' : ''}`}</p>
    {troubles.length > 0 && <p>While switching off: {troubles.join(' ')}</p>}
    {stopped && <p class="muted">You stopped the test early.</p>}
  </section>;
}

export function ActivityTest({ a, setA, onBack, busy }) {
  const { home } = useApp();
  const [mine, setMine] = useState(null); // { id, steps }: the test from this visit, and the steps it was started with
  const [fromOff, setFromOff] = useState(true);
  const [open, setOpen] = useState(-1);
  const [starting, setStarting] = useState(false);
  const test = mine && home.test?.id === mine.id ? home.test : null;
  const running = test?.phase === 'off' || test?.phase === 'starting';
  const live = useRef(false);
  live.current = running;
  // Leaving the page also ends the test, so nothing keeps switching on and off by itself.
  useEffect(() => () => { if (live.current) rpc('activity.testStop', {}).catch(() => {}); }, []);
  const top = useRef();
  // Start at the top, where the outcome is.
  useEffect(() => { for (let el = top.current; el; el = el.parentElement) el.scrollTop = 0; }, [running]);
  const go = async (rounds) => {
    setStarting(true);
    setOpen(-1);
    const steps = a.steps;
    const started = await attempt('activity.test', { activity: a, rounds, fromOff });
    if (started) setMine({ id: started.id, steps });
    setStarting(false);
  };
  const stop = (off) => attempt('activity.testStop', { off }).then((ok) => { if (ok && off) setMine(null); });
  const changed = test && (a.steps.length !== mine.steps.length || a.steps.some((s, i) => s !== mine.steps[i]));
  return <div class="testing" ref={top}>
    {test ? <Summary test={test} home={home} /> : <p>This runs the whole activity on your real devices, and shows what each step did.</p>}
    {running ? <Button icon={Square} onClick={() => stop(false)}>Stop the test</Button> : <>
      <label class="check"><input type="checkbox" checked={fromOff} onChange={(e) => setFromOff(e.currentTarget.checked)} /><span>Switch everything off first</span></label>
      <div class="button-row"><Button tone="primary" icon={Play} busy={starting} onClick={() => go(1)}>{changed ? 'Test the changes' : test ? 'Test again' : 'Test once'}</Button><Button disabled={starting} onClick={() => go(5)}>5 times</Button><Button disabled={starting} onClick={() => go(20)}>20 times</Button></div>
      <p class="help">With 5 or 20 times, everything switches off and on again each time. Keep this page open until it’s done.</p></>}
    <ol class="steps">{a.steps.map((s, i) => {
      const at = test ? mine.steps.indexOf(s) : -1;
      const r = at >= 0 ? result(s, test.tally[at], test.steps[at], test.rounds) : null;
      const Mark = MARKS[r?.tone];
      return <li key={i} class={`step tested ${r ? `is-${r.tone}` : ''}`}>
        <span class="step-n" aria-hidden="true">{r?.tone === 'busy' ? <span class="spinner" /> : Mark ? <Mark size={22} /> : i + 1}</span>
        <div><strong>{stepWords(s, home)}</strong>
          {r ? <p class="step-result">{r.text}</p> : test && at < 0 && <p class="step-result">Changed since the last test</p>}
          {s.retries > 0 && <p class="muted">Tries again up to {s.retries} {s.retries === 1 ? 'time' : 'times'}</p>}</div>
        {!running && <button type="button" class="round" aria-expanded={open === i} aria-label={`Adjust step ${i + 1}`} title="Adjust" onClick={() => setOpen(open === i ? -1 : i)}><SlidersHorizontal size={20} aria-hidden="true" /></button>}
        {open === i && !running && <Adjust steps={a.steps} i={i} onChange={(steps) => { setA({ ...a, steps }); setOpen(steps.indexOf(s) >= 0 ? steps.indexOf(s) : Math.min(i, steps.length - 1)); }} />}
      </li>;
    })}</ol>
    <div class="form-end"><Button onClick={onBack} disabled={running}>Back</Button>{test && !running && <Button icon={Power} onClick={() => stop(true)}>Switch it all off</Button>}<Button type="submit" tone="primary" busy={busy} disabled={running}>Save activity</Button></div>
  </div>;
}
