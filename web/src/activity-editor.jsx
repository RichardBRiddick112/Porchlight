// Setting up an activity the way a universal remote does: what do you want to do, with which devices, on which input.
import { useState } from 'preact/hooks';
import { ACTIVITY_ICONS, Button, Confirm, Field, IconPicker, KindIcon, Sheet } from './ui.jsx';
import { attempt } from './client.js';
import { StepList } from './steps.jsx';
import { stepWords } from './words.js';

const IDEAS = [
  { name: 'Watch Apple TV', icon: 'apple', uses: /apple/i }, { name: 'Watch TV', icon: 'tv', uses: /cable|satellite|box/i }, { name: 'Watch Roku', icon: 'stream', uses: /roku/i },
  { name: 'Play a game', icon: 'game', uses: /playstation|xbox|switch|console/i }, { name: 'Watch a disc', icon: 'disc', uses: /blu|dvd/i }, { name: 'Listen to music', icon: 'music', uses: /sonos|speaker/i, noTv: true },
  { name: '', icon: 'zap', uses: /^$/, bare: true, title: 'Something else' },
];
const RANK = { tv: 0, receiver: 1, media: 2 };
const byKind = (x, y) => (RANK[x.kind] ?? 3) - (RANK[y.kind] ?? 3);
const PLAYERS = ['tv', 'receiver', 'media'];
const isOnStep = (s) => s.type === 'device' && s.set?.on === true && Object.keys(s.set).length === 1;
const isInputStep = (s) => s.type === 'device' && 'source' in (s.set ?? {});
const lastOf = (steps, test) => steps.reduce((at, s, i) => (test(s) ? i : at), -1);
const insert = (steps, at, step) => [...steps.slice(0, at), step, ...steps.slice(at)];
const loud = (d) => d.caps.includes('volume') || d.caps.includes('keys');

/** Ticking a device adds "turn it on" near the start. Unticking takes out everything it did. */
function useDevice(a, d, on) {
  if (!on) {
    const drop = (list) => list.filter((s) => s.deviceId !== d.id);
    return { ...a, deviceIds: a.deviceIds.filter((x) => x !== d.id), steps: drop(a.steps), endSteps: drop(a.endSteps), controlId: a.controlId === d.id ? null : a.controlId, volumeId: a.volumeId === d.id ? null : a.volumeId };
  }
  const steps = d.caps.includes('on') ? insert(a.steps, lastOf(a.steps, isOnStep) + 1, { type: 'device', deviceId: d.id, set: { on: true } }) : a.steps;
  return { ...a, deviceIds: [...a.deviceIds, d.id], steps };
}
function useInput(a, deviceId, source) {
  const at = a.steps.findIndex((s) => isInputStep(s) && s.deviceId === deviceId);
  if (!source) return { ...a, steps: a.steps.filter((_, i) => i !== at) };
  const step = { type: 'device', deviceId, set: { source } };
  if (at >= 0) return { ...a, steps: a.steps.map((s, i) => (i === at ? step : s)) };
  return { ...a, steps: insert(a.steps, Math.max(lastOf(a.steps, isOnStep), lastOf(a.steps, isInputStep)) + 1, step) };
}
/** Picks the volume and remote people would expect: sound from the receiver if there is one, buttons for the thing being watched. */
function guess(a, home, idea) {
  const used = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const kind = (k) => used.find((d) => d.kind === k);
  const matching = used.find((d) => idea?.uses.test(`${d.name} ${d.model}`));
  return { ...a, volumeId: a.volumeId ?? (kind('receiver') ?? used.find((d) => d.caps.includes('volume')) ?? used.find(loud))?.id ?? null, controlId: a.controlId ?? (matching ?? used.find((d) => d.meta.box) ?? (idea?.icon === 'game' || idea?.icon === 'disc' ? null : kind('tv') ?? kind('media')))?.id ?? null };
}

function Devices({ a, set, home }) {
  const [all, setAll] = useState(false);
  const here = (d) => d.roomId === a.roomId;
  const likely = (d) => a.deviceIds.includes(d.id) || (PLAYERS.includes(d.kind) && here(d));
  const list = home.devices.filter((d) => (all ? d.kind !== 'sensor' && d.kind !== 'lock' : likely(d))).sort((x, y) => here(y) - here(x) || byKind(x, y));
  return <>
    {list.length ? <ul class="ticks">{list.map((d) => <li key={d.id}><label><input type="checkbox" checked={a.deviceIds.includes(d.id)} onChange={(e) => set(useDevice(a, d, e.currentTarget.checked))} /><KindIcon device={d} /><span>{d.name}<span class="muted">{home.rooms.find((r) => r.id === d.roomId)?.name ?? 'No room yet'}</span></span></label></li>)}</ul>
      : <p class="muted">There’s no TV, receiver or player in this room yet.</p>}
    {!all && <Button tone="quiet" onClick={() => setAll(true)}>Show devices from the whole home</Button>}
    <p class="help">They’re switched on when the activity starts. Afterwards, only the ones the next activity doesn’t need are switched off.</p>
  </>;
}

function Inputs({ a, set, home }) {
  const list = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter((d) => d?.caps.includes('source') && d.meta.sources?.length).sort(byKind);
  if (!list.length) return <p class="muted">None of these devices has inputs to choose.</p>;
  return list.map((d) => <Field key={d.id} label={d.meta.box ? `Open an app on ${d.name}` : `${d.name} goes to`}>{(id) => (
    <select id={id} value={a.steps.find((s) => isInputStep(s) && s.deviceId === d.id)?.set.source ?? ''} onChange={(e) => set(useInput(a, d.id, e.currentTarget.value))}>
      <option value="">{d.meta.box ? 'Don’t open anything' : 'Leave it as it is'}</option>{d.meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>)}</Field>);
}

function Remotes({ a, set, home }) {
  const used = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const others = home.devices.filter((d) => loud(d) && !used.includes(d));
  return <>
    <Field label="Volume buttons change" help="This is the device you hear, usually the receiver or sound bar.">{(id) => <select id={id} value={a.volumeId ?? ''} onChange={(e) => set({ ...a, volumeId: e.currentTarget.value || null })}><option value="">Nothing</option>{used.filter(loud).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}{others.length > 0 && <optgroup label="Not part of this activity">{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>}</select>}</Field>
    <Field label="Show the remote for" help="Its buttons fill the screen once everything is on.">{(id) => <select id={id} value={a.controlId ?? ''} onChange={(e) => set({ ...a, controlId: e.currentTarget.value || null })}><option value="">No remote (I use its own controller)</option>{used.filter((d) => d.kind !== 'light').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
  </>;
}

const Looks = ({ a, set }) => <><Field label="Name" value={a.name} maxLength={30} onInput={(e) => set({ ...a, name: e.currentTarget.value })} placeholder="Watch Apple TV" required />
  <p class="label">Icon</p><IconPicker label="Icon" icons={ACTIVITY_ICONS} value={a.icon} onChange={(icon) => set({ ...a, icon })} /></>;

export function ActivityEditor({ activity, home, onClose }) {
  const [a, setA] = useState({ name: '', icon: 'tv', deviceIds: [], controlId: null, volumeId: null, steps: [], endSteps: [], ...activity });
  const [page, setPage] = useState(activity.id ? 'all' : 'what');
  const [idea, setIdea] = useState(null);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const room = home.rooms.find((r) => r.id === a.roomId);
  const ready = a.steps.length > 0 && [...a.steps, ...a.endSteps].every((s) => s.type);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('activity.save', a, `${a.name} is ready`);
    setBusy(false);
    if (ok) onClose();
  };
  const choose = (i) => {
    let next = { ...a, name: i.name, icon: i.icon, deviceIds: [], steps: [], endSteps: [], controlId: null, volumeId: null };
    if (!i.bare) {
      const here = home.devices.filter((d) => d.roomId === a.roomId && PLAYERS.includes(d.kind) && !d.hidden);
      const wanted = here.filter((d) => (d.kind === 'tv' && !i.noTv) || d.kind === 'receiver' || i.uses.test(`${d.name} ${d.model}`)).sort(byKind);
      for (const d of wanted) next = useDevice(next, d, true);
    }
    setIdea(i);
    setA(next);
    setPage(i.bare ? 'all' : 'devices');
  };
  const wizard = {
    devices: ['Which devices does it use?', <Devices a={a} set={setA} home={home} />, 'what', 'inputs'],
    inputs: ['Which input is right?', <Inputs a={a} set={setA} home={home} />, 'devices', 'remotes'],
    remotes: ['Volume and remote', <Remotes a={a} set={setA} home={home} />, 'inputs', 'check'],
  }[page];

  if (page === 'what') return <Sheet wide title={`What do you want to do in ${room?.name ?? 'this room'}?`} onClose={onClose}>
    <div class="what">{IDEAS.map((i) => { const I = ACTIVITY_ICONS[i.icon]; return <button type="button" key={i.icon} onClick={() => choose(i)}><I size={28} strokeWidth={1.5} aria-hidden="true" />{i.title ?? i.name}</button>; })}</div></Sheet>;
  if (wizard) return <Sheet wide title={wizard[0]} sub={a.name} onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); if (page === 'inputs') setA(guess(a, home, idea)); setPage(wizard[3]); }}>
    {wizard[1]}<div class="form-end"><Button onClick={() => setPage(wizard[2])}>Back</Button><Button type="submit" tone="primary" disabled={page === 'devices' && !a.deviceIds.length}>Next</Button></div></form></Sheet>;
  const checking = page === 'check';
  return <Sheet wide title={checking ? 'Ready to save' : activity.id ? `Change ${activity.name}` : 'New activity'} sub={room?.name} onClose={onClose}>
    <form onSubmit={save} class="rule">
      <section><Looks a={a} set={setA} /></section>
      {!checking && <><section><h3>Devices it uses</h3><Devices a={a} set={setA} home={home} /></section>
        {a.deviceIds.length > 0 && <><section><h3>Inputs</h3><Inputs a={a} set={setA} home={home} /></section>
          <section><h3>Volume and remote</h3><Remotes a={a} set={setA} home={home} /></section></>}</>}
      <section><h3>What happens when it starts</h3>
        {checking ? <><ol class="lines">{a.steps.map((s, i) => <li key={i}>{stepWords(s, home)}</li>)}</ol><Button tone="quiet" onClick={() => setPage('all')}>Change or add steps</Button></>
          : <><p class="help">In this order. Add any command from any device, including lights and scenes. The play button tries a step right now.</p><StepList steps={a.steps} home={home} onChange={(steps) => setA({ ...a, steps })} empty="Nothing yet." /></>}</section>
      {!checking && <section><h3>What else happens when it ends</h3><p class="help">Devices the next activity doesn’t need are switched off by themselves.</p><StepList steps={a.endSteps} home={home} onChange={(endSteps) => setA({ ...a, endSteps })} empty="Nothing else." /></section>}
      <div class="form-end">{activity.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}{checking && <Button onClick={() => setPage('remotes')}>Back</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!ready}>Save activity</Button></div>
    </form>
    {deleting && <Confirm title={`Delete ${activity.name}?`} text="Its button disappears from the bar at the bottom. Your devices stay as they are." yes="Delete" onYes={async () => { if (await attempt('activity.delete', { id: activity.id }, 'Activity deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}
