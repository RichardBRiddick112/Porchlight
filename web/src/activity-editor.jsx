// Setting up an activity: pick the thing you want to use, say what it's plugged into, and the rest follows from that.
import { useState } from 'preact/hooks';
import { FlaskConical, Gamepad2, LayoutGrid, Zap } from 'lucide-preact';
import { IconChoice } from './icons.jsx';
import { Button, Confirm, Field, KindIcon, Sheet } from './ui.jsx';
import { isGarage } from '../../server/core/garage.js';
import { offeredIn } from '../../server/core/pages.js';
import { attempt } from './client.js';
import { ActivityTest } from './activity-test.jsx';
import { byKind, isInputStep, useDevice, useInput, useMusic, useWiring } from './setup-steps.js';
import { allCameras, blankSubsystem, cameraActivity, cameras, garageActivity, garageDoors, inputsOf, isCamera, isEndpoint, heardFrom, isShown, isSubsystem, securityActivity, speakersFor, looksFor, mediaEndpoints, sameCable, wired, wiring } from './endpoints.js';
import { DoorSensor } from './garage.jsx';
import { goTo } from './route.js';
import { StepList } from './steps.jsx';
import { isLoud, placeName, stepWords } from './words.js';

const PLAYERS = ['tv', 'receiver', 'media'];
const uses = (home, a, is) => home.devices.some((d) => is(d) && a.deviceIds.includes(d.id));
/** A sensor that knows whether a door is open. */
const tells = (d) => d.kind === 'sensor' && d.state.contact !== undefined;

/** Why something isn't in the list, for whoever is looking for it. */
export const Elsewhere = () => <p class="help">Only what’s in this room, or shared with it, is listed. To change where a device belongs, open it under <a href="#/settings/devices">Devices</a> and choose <em>Name and room</em>.</p>;

/** Which thing it's about. A TV that other devices are plugged into comes last, since those are usually what you watch. */
function PickEndpoint({ home, room, onPick, onShow, onBlank, onEmpty }) {
  const eyes = cameras(home, room?.id);
  const doors = garageDoors(home, room?.id);
  const guards = allCameras(home).sort((x, y) => (y.roomId === room?.id) - (x.roomId === room?.id));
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
      {guards.length > 1 && <button type="button" onClick={() => onShow(securityActivity(guards, room.id))}><KindIcon device={guards[0]} size={28} strokeWidth={1.5} /><span>All cameras<span class="muted">In the whole home</span></span></button>}
      {doors.map((d) => <button type="button" key={d.id} onClick={() => onShow(garageActivity([d], room.id))}><KindIcon device={d} size={28} strokeWidth={1.5} /><span>{d.name}{d.roomId !== room?.id && <span class="muted">{placeName(home, d)}</span>}</span></button>)}
      {doors.length > 1 && <button type="button" onClick={() => onShow(garageActivity(doors, room.id))}><KindIcon device={doors[0]} size={28} strokeWidth={1.5} />All garage doors</button>}
      <button type="button" onClick={onEmpty}><LayoutGrid size={28} strokeWidth={1.5} aria-hidden="true" />Empty page</button></div>
    <Elsewhere />
  </>;
}

/** One question for each cable, starting at the endpoint. */
function Wiring({ stops, onChange, opens, onOpens, speakers, speaker, onSpeaker }) {
  const ask = (s) => (s.device?.meta.hdmi ? [`What is ${s.name} plugged into?`, 'Nothing yet'] : s.device?.kind === 'receiver' ? [`What is ${s.name} plugged into?`, 'No TV, only sound'] : [`What is ${s.name} plugged into?`, 'Nothing, it works by itself']);
  const rows = stops.filter((s) => s.options.length);
  const tv = stops[0]?.device?.kind === 'tv' && stops[0].device.meta.sources?.length ? stops[0].device : null;
  const [inputs, apps] = tv ? inputsOf(tv) : [[], []];
  const music = stops[0]?.device?.meta.music ? stops[0].device : null;
  const option = (x) => <option key={x.id} value={x.id}>{x.name}</option>;
  return <>
    {tv && <Field label={`What should ${tv.name} show?`} help="If other devices are plugged into it, choose an app or channel here, so it doesn’t stay on one of those.">{(id) => <select id={id} value={opens} onChange={(e) => onOpens(e.currentTarget.value)}><option value="">Leave it as it is</option>{apps.map(option)}{apps.length ? <optgroup label="Inputs">{inputs.map(option)}</optgroup> : inputs.map(option)}</select>}</Field>}
    {music && <Field label={`What should ${music.name} play?`} help="These are your favorites in the speaker’s own app, and its inputs.">{(id) => <select id={id} value={opens} onChange={(e) => onOpens(e.currentTarget.value)}><option value="">Whatever was on last</option>{(music.meta.sources ?? []).map(option)}</select>}</Field>}
    {speakers.length > 0 && <Field label="Which speakers should it use?" help="They’re switched on with this activity, and the volume buttons change them.">{(id) => <select id={id} value={speaker?.id ?? ''} required onChange={(e) => onSpeaker(e.currentTarget.value)}>{!speaker && <option value="">Choose the speakers</option>}{speakers.map(option)}</select>}</Field>}
    {rows.map((s) => { const [label, none] = ask(s); const to = s.options.find((d) => d.id === s.out?.to); const [plugs, others] = to ? inputsOf(to) : [[], []]; return <div class="cable" key={s.key}>
      {!s.fixed && <Field label={label}>{(id) => <select id={id} value={s.out?.to ?? ''} onChange={(e) => onChange(s.key, e.currentTarget.value ? { to: e.currentTarget.value, source: '' } : null)}><option value="">{none}</option>{s.options.map(option)}</select>}</Field>}
      {to && <Field label={s.fixed ? `Which input on ${to.name} plays ${s.name}?` : `Which input on ${to.name}?`}>{(id) => <select id={id} value={s.out.source} required onChange={(e) => onChange(s.key, { to: to.id, source: e.currentTarget.value })}><option value="">Choose the input</option>{plugs.map(option)}{others.length > 0 && <optgroup label="Other">{others.map(option)}</optgroup>}</select>}</Field>}</div>; })}
    <p class="help">{rows.length ? 'You only say once how things are connected. The next activity already knows it.' : speakers.length ? 'There’s nothing else to connect.' : 'There’s no TV or receiver to connect it to, so it works by itself.'}</p>
    {!rows.length && <Elsewhere />}
  </>;
}

export function Devices({ a, set, home, brief }) {
  const [all, setAll] = useState(false);
  const here = (d) => offeredIn(home, a.roomId, d);
  // Cameras aren't tied to the room: watching over the home isn't about one room.
  const shown = (d) => !d.hidden && (isCamera(d) || (here(d) && isGarage(d)));
  const likely = (d) => (isShown(d) && uses(home, a, isShown)) || (tells(d) && uses(home, a, isGarage)) || PLAYERS.includes(d.kind);
  const list = home.devices.filter((d) => a.deviceIds.includes(d.id) || (brief ? shown(d) : here(d) && (likely(d) || (all && d.kind !== 'sensor' && d.kind !== 'lock')))).sort((x, y) => here(y) - here(x) || byKind(x, y));
  return <>
    {list.length ? <ul class="ticks">{list.map((d) => <li key={d.id}><label><input type="checkbox" checked={a.deviceIds.includes(d.id)} onChange={(e) => set(useDevice(a, d, e.currentTarget.checked))} /><KindIcon device={d} /><span>{d.name}<span class="muted">{placeName(home, d)}</span></span></label></li>)}</ul>
      : <p class="muted">{brief ? 'There’s no camera in this home yet, and no garage door in this room.' : 'There’s no TV, receiver or player in this room yet.'}</p>}
    {!all && !brief && <Button tone="quiet" onClick={() => setAll(true)}>Show everything in this room</Button>}
    {brief ? <><p class="help">Tick what to show at the top of the page. Cameras and doorbells can come from any room, garage doors only from this one.</p>{list.filter((d) => isGarage(d) && a.deviceIds.includes(d.id)).map((d) => <DoorSensor key={d.id} d={d} home={home} />)}</> : <p class="help">They’re switched on when the activity starts. Afterwards, only the ones the next activity doesn’t need are switched off.</p>}
  </>;
}

function Inputs({ a, set, home }) {
  const list = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter((d) => d?.caps.includes('source') && d.meta.sources?.length).sort(byKind);
  if (!list.length) return <p class="muted">None of these devices has inputs to choose.</p>;
  return list.map((d) => <Field key={d.id} label={d.meta.music ? `Music on ${d.name}` : d.meta.box ? `Open an app on ${d.name}` : `${d.name} goes to`}>{(id) => (
    <select id={id} value={a.steps.find((s) => isInputStep(s) && s.deviceId === d.id)?.set.source ?? ''} onChange={(e) => set(useInput(a, d.id, e.currentTarget.value))}>
      <option value="">{d.meta.box ? 'Don’t open anything' : 'Leave it as it is'}</option>{d.meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>)}</Field>);
}

function Remotes({ a, set, home, onSpeaker }) {
  const used = a.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const others = home.devices.filter((d) => isLoud(d) && !used.includes(d) && (offeredIn(home, a.roomId, d) || d.id === a.volumeId));
  return <>
    <Field label="Speakers for this activity" help="They’re switched on with it, and the volume buttons change them.">{(id) => <select id={id} value={a.volumeId ?? ''} onChange={(e) => onSpeaker(e.currentTarget.value || null)}><option value="">None</option>{used.filter(isLoud).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}{others.length > 0 && <optgroup label="Not used yet">{others.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</optgroup>}</select>}</Field>
    <Field label="Show the remote for" help="Its buttons fill the screen once everything is on.">{(id) => <select id={id} value={a.controlId ?? ''} onChange={(e) => set({ ...a, controlId: e.currentTarget.value || null })}><option value="">No remote (I use its own controller)</option>{used.filter((d) => d.kind !== 'light').map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>
  </>;
}

const Looks = ({ a, set }) => <><Field label="Name" value={a.name} maxLength={30} onInput={(e) => set({ ...a, name: e.currentTarget.value })} placeholder="Watch Apple TV" required />
  <IconChoice value={a.icon} onChange={(icon) => set({ ...a, icon })} /></>;

export function ActivityEditor({ activity, home, onClose }) {
  const [a, setA] = useState({ name: '', icon: 'tv', deviceIds: [], controlId: null, volumeId: null, steps: [], endSteps: [], endpoint: null, ...activity });
  const [page, setPage] = useState(activity.id ? 'all' : activity.endpoint ? 'wiring' : 'what');
  const [back, setBack] = useState('all'); // where the test was opened from
  const [cables, setCables] = useState({}); // answers from this visit, saved together with the activity
  const [opens, setOpens] = useState(activity.steps?.find((s) => isInputStep(s) && s.deviceId === activity.endpoint?.deviceId)?.set.source ?? ''); // what a TV shows when it's the endpoint
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const room = home.rooms.find((r) => r.id === a.roomId);
  const ready = (a.steps.length > 0 || a.subsystem || uses(home, a, isShown)) && [...a.steps, ...a.endSteps].every((s) => s.type);
  const [picked, setPicked] = useState(activity.volumeId ?? null); // the speakers someone chose; until then it's what you'd hear
  const route = (id, answers = cables) => (a.endpoint ? wiring(home, a.endpoint, a.roomId, answers, id ?? heardFrom(wiring(home, a.endpoint, a.roomId, answers))?.id) : []);
  const stops = route(picked);
  const speaker = home.devices.find((d) => d.id === picked) ?? heardFrom(stops);
  const speakers = a.endpoint ? speakersFor(home, a.endpoint, a.roomId) : [];
  if (speaker && !speakers.includes(speaker)) speakers.push(speaker);
  // What the activity used until now for its picture and sound, which goes when the new way doesn't need it.
  const used = () => [...[{}, cables].flatMap((answers) => wiring(home, a.endpoint, a.roomId, answers, a.volumeId)).map((s) => s.key), ...(a.volumeId ? [a.volumeId] : [])];
  /** Other speakers, on the page with everything. When it isn't known which input they need, that's asked first. */
  const listen = (id) => {
    setPicked(id);
    const d = home.devices.find((x) => x.id === id);
    if (!d) { setA({ ...a, volumeId: null }); return; }
    if (!a.endpoint) { setA({ ...(a.deviceIds.includes(id) ? a : useDevice(a, d, true)), volumeId: id }); return; }
    const next = route(id);
    if (wired(next)) setA(useWiring(a, home, next, used(), d)); else setPage('wiring');
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    let ok = true;
    for (const s of stops) {
      // A stop without choices was never asked about, so what's saved stays.
      if (ok && s.device && s.options.length && (!s.out || s.out.source) && !sameCable(home, s.device.out ?? null, s.out)) ok = await attempt('device.update', { id: s.device.id, out: s.out });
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
      const [was, now] = [{}, moved].map((changes) => wiring(home, other.endpoint, other.roomId, changes, other.volumeId));
      const path = (list) => JSON.stringify(list.map((s) => [s.key, s.out]));
      if (wired(now) && path(was) !== path(now)) await attempt('activity.save', useWiring(other, home, now, was.map((s) => s.key)));
    }
  };
  const pick = (endpoint) => {
    const device = home.devices.find((d) => d.id === endpoint.deviceId);
    setCables({});
    setPicked(null);
    setOpens('');
    setA({ ...a, subsystem: false, ...looksFor(device, device?.name ?? endpoint.name, room), endpoint, deviceIds: [], steps: [], endSteps: [], controlId: null, volumeId: null });
    setPage('wiring');
  };
  const connect = (e) => {
    e.preventDefault();
    // A new activity starts clean each time, so going back and forth doesn't leave anything behind.
    const next = activity.id ? useWiring(a, home, stops, used(), speaker) : useWiring({ ...a, deviceIds: [], steps: [], endSteps: [], controlId: null, volumeId: null }, home, stops, [], speaker);
    setA(stops[0].device?.meta.music ? useMusic(next, stops[0].device, opens) : stops[0].device?.kind === 'tv' ? useInput(next, stops[0].key, opens) : next);
    setPage(activity.id ? 'all' : 'check');
  };

  if (page === 'what') return <Sheet wide title={`What do you want to use in ${room?.name ?? 'this room'}?`} sub="Pick the thing itself. How it’s connected comes next." onClose={onClose}>
    <PickEndpoint home={home} room={room} onPick={pick} onShow={(next) => { setA({ ...a, ...next }); setPage('check'); }} onBlank={() => { setA({ ...a, subsystem: false, name: '', icon: 'zap', endpoint: null }); setPage('all'); }} onEmpty={() => { setA({ ...a, ...blankSubsystem(room.id) }); setPage('all'); }} /></Sheet>;
  if (page === 'wiring') return <Sheet wide title="How is it connected?" sub={a.name} onClose={onClose}><form onSubmit={connect}>
    <Wiring stops={stops} onChange={(key, out) => setCables({ ...cables, [key]: out })} opens={opens} onOpens={setOpens} speakers={speakers} speaker={speaker} onSpeaker={setPicked} />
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
      {a.deviceIds.length > 0 && !isSubsystem(home, a) && <section><h3>Sound and remote</h3><Remotes a={a} set={setA} home={home} onSpeaker={listen} /></section>}
      {checking && (uses(home, a, isGarage) || (uses(home, a, isCamera) && allCameras(home).length > 1)) && <section><h3>Show with it</h3><Devices a={a} set={setA} home={home} brief /></section>}
      <section><h3>{subsystem ? 'What happens when it opens' : 'What happens when it starts'}</h3>
        {checking ? <>{a.steps.length ? <ol class="lines">{a.steps.map((s, i) => <li key={i}>{stepWords(s, home)}</li>)}</ol> : <p>{uses(home, a, isGarage) ? 'It shows if the door is open, with buttons to open and close it.' : a.deviceIds.length > 1 ? 'It shows the live pictures.' : 'It shows the live picture.'} What’s playing in the room stays on.</p>}<Button tone="quiet" onClick={() => setPage('all')}>Change or add steps</Button></>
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
