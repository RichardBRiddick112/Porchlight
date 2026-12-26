// Setting up an activity: pick the thing you want to use, say what it's plugged into, and the rest follows from that.
import { useState } from 'preact/hooks';
import { FlaskConical, Gamepad2, LayoutGrid, Zap } from 'lucide-preact';
import { ACTIVITY_ICONS, Button, Confirm, Field, IconPicker, KindIcon, Sheet } from './ui.jsx';
import { isGarage } from '../../server/core/garage.js';
import { offeredIn } from '../../server/core/pages.js';
import { attempt } from './client.js';
import { ActivityTest } from './activity-test.jsx';
import { blankSubsystem, cameraActivity, cameras, garageActivity, garageDoors, inputsOf, isCamera, isDoorbell, isEndpoint, isShown, isSubsystem, looksFor, mediaEndpoints, sameCable, wired, wiring } from './endpoints.js';
import { DoorSensor } from './garage.jsx';
import { goTo } from './route.js';
import { StepList } from './steps.jsx';
import { canPress, placeName, stepWords } from './words.js';

const RANK = { tv: 0, receiver: 1, media: 2 };
const byKind = (x, y) => (RANK[x.kind] ?? 3) - (RANK[y.kind] ?? 3);
const PLAYERS = ['tv', 'receiver', 'media'];
const uses = (home, a, is) => home.devices.some((d) => is(d) && a.deviceIds.includes(d.id));
/** A sensor that knows whether a door is open. */
const tells = (d) => d.kind === 'sensor' && d.state.contact !== undefined;
const isOnStep = (s) => s.type === 'device' && s.set?.on === true && Object.keys(s.set).length === 1;
const isInputStep = (s) => s.type === 'device' && 'source' in (s.set ?? {});
const lastOf = (steps, test) => steps.reduce((at, s, i) => (test(s) ? i : at), -1);
const insert = (steps, at, step) => [...steps.slice(0, at), step, ...steps.slice(at)];
const loud = (d) => d.caps.includes('volume') || canPress(d, 'volumeUp', 'volumeDown');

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
/** A speaker starts to play something, and goes quiet when the activity ends. */
function useMusic(a, d, source) {
  const step = (playback) => ({ type: 'device', deviceId: d.id, set: { playback } });
  const plays = (s) => s.deviceId === d.id && s.set?.playback === 'play';
  const next = useInput({ ...a, steps: a.steps.filter((s) => !plays(s)) }, d.id, source);
  return { ...next, steps: source ? next.steps : [...next.steps, step('play')], endSteps: next.endSteps.some((s) => s.deviceId === d.id && s.set?.playback === 'pause') ? next.endSteps : [...next.endSteps, step('pause')] };
}
/** Uses exactly the devices on the way from the endpoint, each on the right input. Steps someone added by hand stay. */
function useWiring(a, home, stops, before = []) {
  const chain = stops.map((s) => s.device).filter(Boolean).sort(byKind);
  let next = a;
  for (const id of before) if (!chain.some((d) => d.id === id)) { const d = home.devices.find((x) => x.id === id); if (d) next = useDevice(next, d, false); }
  for (const d of chain) if (!next.deviceIds.includes(d.id)) next = useDevice(next, d, true);
  // From the TV back to the source, so the picture is ready first.
  for (const s of [...stops].reverse()) if (s.out) next = useInput(next, s.out.to, s.out.source);
  const endpoint = stops[0].device;
  const receiver = chain.find((d) => d.kind === 'receiver' && loud(d));
  const hears = receiver ?? stops.slice(1).map((s) => s.device).find(loud) ?? (endpoint && loud(endpoint) ? endpoint : null);
  return { ...next, volumeId: next.volumeId ?? hears?.id ?? null, controlId: next.controlId ?? endpoint?.id ?? null };
}

/** Why something isn't in the list, for whoever is looking for it. */
export const Elsewhere = () => <p class="help">Only what’s in this room, or shared by all rooms, is listed. To change where a device belongs, open it under <a href="#/settings/devices">Devices</a> and choose <em>Name and room</em>.</p>;

/** Which thing it's about. A TV that other devices are plugged into comes last, since those are usually what you watch. */
function PickEndpoint({ home, room, onPick, onShow, onBlank, onEmpty }) {
  const eyes = cameras(home, room?.id);
  const doors = garageDoors(home, room?.id);
  const guards = eyes.filter((d) => !isDoorbell(d));
  const [name, setName] = useState(null);
  const list = mediaEndpoints(home, room?.id).sort((x, y) => (y.roomId === room?.id) - (x.roomId === room?.id) || isEndpoint(home, y) - isEndpoint(home, x) || byKind(y, x));
  if (name !== null) return <form onSubmit={(e) => { e.preventDefault(); onPick({ name: name.trim() }); }}>
    <Field label="What is it?" help="Something without its own connection to this app, such as a game console, cable box or disc player." value={name} maxLength={30} onInput={(e) => setName(e.currentTarget.value)} placeholder="PlayStation" required />
    <div class="form-end"><Button onClick={() => setName(null)}>Back</Button><Button type="submit" tone="primary" disabled={!name.trim()}>Next</Button></div></form>;
  return <>
    <div class="what-head"><h3>Media activity</h3><p class="help">Gets the room ready, with a remote and the volume.</p></div>
    <div class="what">
      {list.map((d) => <button type="button" key={d.id} onClick={() => onPick({ deviceId: d.id })}><KindIcon device={d} size={28} strokeWidth={1.5} /><span>{d.name}{d.roomId !== room?.id && <span class="muted">{placeName(home, d)}</span>}{!isEndpoint(home, d) && <span class="muted">Its own apps and channels</span>}</span></button>)}
      <button type="button" onClick={() => setName('')}><Gamepad2 size={28} strokeWidth={1.5} aria-hidden="true" />Something not listed</button>
      <button type="button" onClick={onBlank}><Zap size={28} strokeWidth={1.5} aria-hidden="true" />Start from scratch</button></div>
    <div class="what-head"><h3>Subsystem activity</h3><p class="help">A page where you choose the buttons. What’s playing stays on.</p></div>
    <div class="what">
      {eyes.map((d) => <button type="button" key={d.id} onClick={() => onShow(cameraActivity([d], room.id))}><KindIcon device={d} size={28} strokeWidth={1.5} /><span>{d.name}{d.roomId !== room?.id && <span class="muted">{placeName(home, d)}</span>}</span></button>)}
      {guards.length > 1 && <button type="button" onClick={() => onShow(cameraActivity(guards, room.id))}><KindIcon device={guards[0]} size={28} strokeWidth={1.5} />All cameras</button>}
      {doors.map((d) => <button type="button" key={d.id} onClick={() => onShow(garageActivity([d], room.id))}><KindIcon device={d} size={28} strokeWidth={1.5} /><span>{d.name}{d.roomId !== room?.id && <span class="muted">{placeName(home, d)}</span>}</span></button>)}
      {doors.length > 1 && <button type="button" onClick={() => onShow(garageActivity(doors, room.id))}><KindIcon device={doors[0]} size={28} strokeWidth={1.5} />All garage doors</button>}
      <button type="button" onClick={onEmpty}><LayoutGrid size={28} strokeWidth={1.5} aria-hidden="true" />Empty page</button></div>
    <Elsewhere />
  </>;
}

/** One question for each cable, starting at the endpoint. */
function Wiring({ stops, onChange, opens, onOpens }) {
  const ask = (s) => (s.device?.kind === 'tv' ? [`Where does the sound of ${s.name} come from?`, 'Its own speakers'] : s.device?.meta.hdmi ? [`What is ${s.name} plugged into?`, 'Nothing yet'] : s.device?.kind === 'receiver' ? [`What is ${s.name} plugged into?`, 'No TV, only sound'] : [`What is ${s.name} plugged into?`, 'Nothing, it works by itself']);
  const rows = stops.filter((s) => s.options.length);
  const tv = stops[0]?.device?.kind === 'tv' && stops[0].device.meta.sources?.length ? stops[0].device : null;
  const [inputs, apps] = tv ? inputsOf(tv) : [[], []];
  const music = stops[0]?.device?.meta.music ? stops[0].device : null;
  const option = (x) => <option key={x.id} value={x.id}>{x.name}</option>;
  return <>
    {tv && <Field label={`What should ${tv.name} show?`} help="If other devices are plugged into it, choose an app or channel here, so it doesn’t stay on one of those.">{(id) => <select id={id} value={opens} onChange={(e) => onOpens(e.currentTarget.value)}><option value="">Leave it as it is</option>{apps.map(option)}{apps.length ? <optgroup label="Inputs">{inputs.map(option)}</optgroup> : inputs.map(option)}</select>}</Field>}
    {music && <Field label={`What should ${music.name} play?`} help="These are your favorites in the speaker’s own app, and its inputs.">{(id) => <select id={id} value={opens} onChange={(e) => onOpens(e.currentTarget.value)}><option value="">Whatever was on last</option>{(music.meta.sources ?? []).map(option)}</select>}</Field>}
    {rows.map((s) => { const [label, none] = ask(s); const to = s.options.find((d) => d.id === s.out?.to); const [plugs, others] = to ? inputsOf(to) : [[], []]; return <div class="cable" key={s.key}>
      <Field label={label}>{(id) => <select id={id} value={s.out?.to ?? ''} onChange={(e) => onChange(s.key, e.currentTarget.value ? { to: e.currentTarget.value, source: '' } : null)}><option value="">{none}</option>{s.options.map(option)}</select>}</Field>
      {to && <Field label={`Which input on ${to.name}?`}>{(id) => <select id={id} value={s.out.source} required onChange={(e) => onChange(s.key, { to: to.id, source: e.currentTarget.value })}><option value="">Choose the input</option>{plugs.map(option)}{others.length > 0 && <optgroup label="Other">{others.map(option)}</optgroup>}</select>}</Field>}</div>; })}
    <p class="help">{tv && !rows.length ? 'Its sound comes from its own speakers.' : rows.length ? 'You only say this once. The next activity already knows it.' : 'There’s no TV or receiver to connect it to, so it works by itself.'}</p>
    {!rows.length && <Elsewhere />}
  </>;
}

export function Devices({ a, set, home, brief }) {
  const [all, setAll] = useState(false);
  const here = (d) => offeredIn(home, a.roomId, d);
  const likely = (d) => (isShown(d) && uses(home, a, isShown)) || (tells(d) && uses(home, a, isGarage)) || PLAYERS.includes(d.kind);
  const list = home.devices.filter((d) => a.deviceIds.includes(d.id) || (here(d) && (brief ? isShown(d) : likely(d) || (all && d.kind !== 'sensor' && d.kind !== 'lock')))).sort((x, y) => here(y) - here(x) || byKind(x, y));
  return <>
    {list.length ? <ul class="ticks">{list.map((d) => <li key={d.id}><label><input type="checkbox" checked={a.deviceIds.includes(d.id)} onChange={(e) => set(useDevice(a, d, e.currentTarget.checked))} /><KindIcon device={d} /><span>{d.name}<span class="muted">{placeName(home, d)}</span></span></label></li>)}</ul>
      : <p class="muted">{brief ? 'There’s no camera or garage door in this room.' : 'There’s no TV, receiver or player in this room yet.'}</p>}
    {!all && !brief && <Button tone="quiet" onClick={() => setAll(true)}>Show everything in this room</Button>}
    {brief ? <><p class="help">Tick a camera or a garage door to show it at the top of the page.{!list.some(isCamera) && ' Is your camera missing? Open the camera, choose Name and room, and pick this room or “Shared by all rooms”.'}</p>{list.filter((d) => isGarage(d) && a.deviceIds.includes(d.id)).map((d) => <DoorSensor key={d.id} d={d} home={home} />)}</> : <p class="help">They’re switched on when the activity starts. Afterwards, only the ones the next activity doesn’t need are switched off.</p>}
  </>;
}

function Inputs({ a, set, home }) {
  const list = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter((d) => d?.caps.includes('source') && d.meta.sources?.length).sort(byKind);
  if (!list.length) return <p class="muted">None of these devices has inputs to choose.</p>;
  return list.map((d) => <Field key={d.id} label={d.meta.music ? `Music on ${d.name}` : d.meta.box ? `Open an app on ${d.name}` : `${d.name} goes to`}>{(id) => (
    <select id={id} value={a.steps.find((s) => isInputStep(s) && s.deviceId === d.id)?.set.source ?? ''} onChange={(e) => set(useInput(a, d.id, e.currentTarget.value))}>
      <option value="">{d.meta.box ? 'Don’t open anything' : 'Leave it as it is'}</option>{d.meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>)}</Field>);
}

function Remotes({ a, set, home }) {
  const used = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const others = home.devices.filter((d) => loud(d) && !used.includes(d) && (offeredIn(home, a.roomId, d) || d.id === a.volumeId));
  return <>
    <Field label="Volume buttons change" help="This is the device you hear, usually the receiver or sound bar.">{(id) => <select id={id} value={a.volumeId ?? ''} onChange={(e) => set({ ...a, volumeId: e.currentTarget.value || null })}><option value="">Nothing</option>{used.filter(loud).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}{others.length > 0 && <optgroup label="Not part of this activity">{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>}</select>}</Field>
    <Field label="Show the remote for" help="Its buttons fill the screen once everything is on.">{(id) => <select id={id} value={a.controlId ?? ''} onChange={(e) => set({ ...a, controlId: e.currentTarget.value || null })}><option value="">No remote (I use its own controller)</option>{used.filter((d) => d.kind !== 'light').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
  </>;
}

const Looks = ({ a, set }) => <><Field label="Name" value={a.name} maxLength={30} onInput={(e) => set({ ...a, name: e.currentTarget.value })} placeholder="Watch Apple TV" required />
  <p class="label">Icon</p><IconPicker label="Icon" icons={ACTIVITY_ICONS} value={a.icon} onChange={(icon) => set({ ...a, icon })} /></>;

export function ActivityEditor({ activity, home, onClose }) {
  const [a, setA] = useState({ name: '', icon: 'tv', deviceIds: [], controlId: null, volumeId: null, steps: [], endSteps: [], endpoint: null, ...activity });
  const [page, setPage] = useState(activity.id ? 'all' : 'what');
  const [back, setBack] = useState('all'); // where the test was opened from
  const [cables, setCables] = useState({}); // answers from this visit, saved together with the activity
  const [opens, setOpens] = useState(activity.steps?.find((s) => isInputStep(s) && s.deviceId === activity.endpoint?.deviceId)?.set.source ?? ''); // what a TV shows when it's the endpoint
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const room = home.rooms.find((r) => r.id === a.roomId);
  const ready = (a.steps.length > 0 || a.subsystem || uses(home, a, isShown)) && [...a.steps, ...a.endSteps].every((s) => s.type);
  const stops = a.endpoint ? wiring(home, a.endpoint, a.roomId, cables) : [];
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    let ok = true;
    for (const s of stops) {
      // A stop without choices was never asked about, so what's saved stays.
      if (ok && s.device && s.options.length && !sameCable(home, s.device.out ?? null, s.out)) ok = await attempt('device.update', { id: s.device.id, out: s.out });
    }
    const endpoint = a.endpoint && !a.endpoint.deviceId ? { ...a.endpoint, out: stops[0].out } : a.endpoint;
    const saved = ok && await attempt('activity.save', { ...a, endpoint }, `${a.name} is ready`);
    ok = Boolean(saved);
    if (ok) await followUp();
    setBusy(false);
    if (!ok) return;
    onClose();
    // An empty page is only useful with something on it, so go there.
    if (!a.id && a.subsystem && !a.deviceIds.length) goTo(`#/watch/${saved.id}`);
  };
  /** A receiver moved to another TV input moves there for every activity that goes through it. */
  const followUp = async () => {
    const moved = Object.fromEntries(stops.filter((s) => s.device && s.options.length).map((s) => [s.key, s.out]));
    for (const other of home.activities) {
      if (!other.endpoint || other.id === a.id) continue;
      const [was, now] = [wiring(home, other.endpoint, other.roomId), wiring(home, other.endpoint, other.roomId, moved)];
      const route = (list) => JSON.stringify(list.map((s) => [s.key, s.out]));
      if (wired(now) && route(was) !== route(now)) await attempt('activity.save', useWiring(other, home, now, was.map((s) => s.key)));
    }
  };
  const pick = (endpoint) => {
    const device = home.devices.find((d) => d.id === endpoint.deviceId);
    setCables({});
    setOpens('');
    setA({ ...a, subsystem: false, ...looksFor(device, device?.name ?? endpoint.name, room), endpoint, deviceIds: [], steps: [], endSteps: [], controlId: null, volumeId: null });
    setPage('wiring');
  };
  const connect = (e) => {
    e.preventDefault();
    // A new activity starts clean each time, so going back and forth doesn't leave anything behind.
    const next = activity.id ? useWiring(a, home, stops, wiring(home, a.endpoint, a.roomId).map((s) => s.key)) : useWiring({ ...a, deviceIds: [], steps: [], controlId: null, volumeId: null }, home, stops);
    setA(stops[0].device?.meta.music ? useMusic(next, stops[0].device, opens) : stops[0].device?.kind === 'tv' ? useInput(next, stops[0].key, opens) : next);
    setPage(activity.id ? 'all' : 'check');
  };

  if (page === 'what') return <Sheet wide title={`What do you want to use in ${room?.name ?? 'this room'}?`} sub="Pick the thing itself. How it’s connected comes next." onClose={onClose}>
    <PickEndpoint home={home} room={room} onPick={pick} onShow={(next) => { setA({ ...a, ...next }); setPage('check'); }} onBlank={() => { setA({ ...a, subsystem: false, name: '', icon: 'zap', endpoint: null }); setPage('all'); }} onEmpty={() => { setA({ ...a, ...blankSubsystem(room.id) }); setPage('all'); }} /></Sheet>;
  if (page === 'wiring') return <Sheet wide title="How is it connected?" sub={a.name} onClose={onClose}><form onSubmit={connect}>
    <Wiring stops={stops} onChange={(key, out) => setCables({ ...cables, [key]: out })} opens={opens} onOpens={setOpens} />
    <div class="form-end"><Button onClick={() => setPage(activity.id ? 'all' : 'what')}>Back</Button><Button type="submit" tone="primary" disabled={!wired(stops)}>Next</Button></div></form></Sheet>;
  if (page === 'test') return <Sheet wide title={`Test ${a.name || 'this activity'}`} sub={room?.name} onClose={onClose}><form onSubmit={save} class="rule"><ActivityTest a={a} setA={setA} busy={busy} onBack={() => setPage(back)} /></form></Sheet>;
  const checking = page === 'check';
  const subsystem = isSubsystem(home, a);
  return <Sheet wide title={checking ? 'Ready to save' : activity.id ? `Change ${activity.name}` : 'New activity'} sub={room?.name} onClose={onClose}>
    <form onSubmit={save} class="rule">
      <section><Looks a={a} set={setA} /></section>
      {!checking && <>
        {a.endpoint && !isShown(stops[0]?.device) && <section><h3>How it’s connected</h3><p>{[stops[0]?.name, ...stops.slice(1).map((s) => s.name)].filter(Boolean).join(' → ')}</p><Button onClick={() => setPage('wiring')}>Change the connection</Button></section>}
        {subsystem ? <section><h3>Show at the top</h3><Devices a={a} set={setA} home={home} brief /></section> : <section><h3>Devices it uses</h3><Devices a={a} set={setA} home={home} /></section>}
        {!subsystem && a.deviceIds.length > 0 && <section><h3>Inputs</h3><Inputs a={a} set={setA} home={home} /></section>}</>}
      {a.deviceIds.length > 0 && !isSubsystem(home, a) && <section><h3>Volume and remote</h3><Remotes a={a} set={setA} home={home} /></section>}
      {checking && uses(home, a, isGarage) && <section><h3>Show with it</h3><Devices a={a} set={setA} home={home} brief /></section>}
      <section><h3>{subsystem ? 'What happens when it opens' : 'What happens when it starts'}</h3>
        {checking ? <>{a.steps.length ? <ol class="lines">{a.steps.map((s, i) => <li key={i}>{stepWords(s, home)}</li>)}</ol> : <p>{uses(home, a, isGarage) ? 'It shows if the door is open, with buttons to open and close it.' : 'It shows the live picture.'} What’s playing in the room stays on.</p>}<Button tone="quiet" onClick={() => setPage('all')}>Change or add steps</Button></>
          : <><p class="help">In this order. Add any command of a device in this room or a shared one, including lights, and scenes. The play button tries a step right now.</p><StepList steps={a.steps} home={home} roomId={a.roomId} onChange={(steps) => setA({ ...a, steps })} empty="Nothing yet." /></>}
        {a.steps.length > 0 && !isSubsystem(home, a) && <div class="try-it"><Button icon={FlaskConical} disabled={!ready} onClick={() => { setBack(page); setPage('test'); }}>Test and adjust</Button><p class="help">Runs it on your real devices and shows which steps worked.</p></div>}</section>
      {!checking && !isSubsystem(home, a) && <section><h3>What else happens when it ends</h3><p class="help">Devices the next activity doesn’t need are switched off by themselves.</p><StepList steps={a.endSteps} home={home} roomId={a.roomId} onChange={(endSteps) => setA({ ...a, endSteps })} empty="Nothing else." /></section>}
      <div class="form-end">{activity.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}{checking && <Button onClick={() => setPage(a.endpoint && isShown(stops[0]?.device) ? 'what' : 'wiring')}>Back</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!ready}>Save activity</Button></div>
    </form>
    {deleting && <Confirm title={`Delete ${activity.name}?`} text="Its button disappears from the bar at the bottom. Your devices stay as they are." yes="Delete" onYes={async () => { if (await attempt('activity.delete', { id: activity.id }, 'Activity deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

/** What a subsystem's page shows at the top, changed from the page itself. */
export function TopSheet({ activity, home, onClose }) {
  const [a, setA] = useState(activity);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('activity.save', { ...activity, subsystem: true, deviceIds: a.deviceIds }, 'Saved');
    setBusy(false);
    if (ok) onClose();
  };
  return <Sheet title="Cameras and doors" sub="Everyone in your home will see them." onClose={onClose}><form onSubmit={save} class="rule">
    <section><Devices a={a} set={setA} home={home} brief /></section>
    <div class="form-end"><Button type="submit" tone="primary" busy={busy}>Save</Button></div></form></Sheet>;
}
