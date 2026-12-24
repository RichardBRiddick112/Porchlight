// Media zones: the activity buttons on the home screen, the page you land on, and where they're set up.
import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Check, CircleAlert, Minus, Plus, Power, Volume2, VolumeX, Wrench, Zap } from 'lucide-preact';
import { ActivityEditor } from './activity-editor.jsx';
import { app, attempt, command } from './client.js';
import { MediaControls } from './device.jsx';
import { goTo } from './route.js';
import { ACTIVITY_ICONS, Button, Empty, PageHead, Sheet, Slider, Switch } from './ui.jsx';
import { status, stepWords } from './words.js';

const inRoom = (home, roomId) => home.activities.filter((a) => a.roomId === roomId);
const zonesOf = (home) => home.rooms.map((r) => [r, inRoom(home, r.id)]).filter(([, list]) => list.length);
export const ActivityIcon = ({ activity, ...rest }) => { const I = ACTIVITY_ICONS[activity.icon] ?? Zap; return <I aria-hidden="true" {...rest} />; };

/** One tap: start it, and go straight to its page. */
async function open(home, a) {
  goTo(`#/zone/${a.roomId}`);
  if (home.current[a.roomId] !== a.id) await attempt('activity.start', { id: a.id });
}

function Buttons({ home, list }) {
  return <div class="activities">{list.map((a) => { const on = home.current[a.roomId] === a.id; return (
    <button type="button" key={a.id} class={on ? 'is-on' : ''} aria-pressed={on} onClick={() => open(home, a)}><span><ActivityIcon activity={a} size={30} strokeWidth={1.5} /></span>{a.name}</button>); })}</div>;
}

/** The row of icons on the home screen. Rooms get a heading only when there's more than one. */
export function ActivityBar({ home }) {
  const zones = zonesOf(home);
  if (!zones.length) return null;
  return <div class="zones">{zones.map(([r, list]) => <section key={r.id} aria-label={`Activities in ${r.name}`}>{zones.length > 1 && <h2>{r.name}</h2>}<Buttons home={home} list={list} /></section>)}</div>;
}

function Volume({ d }) {
  const go = (set) => command(d, set);
  const exact = d.caps.includes('volume');
  const max = d.meta.maxVolume ?? 100;
  const now = d.state.volume ?? 0;
  const nudge = (by) => go(exact ? { volume: Math.max(0, Math.min(max, now + by * 2)) } : { key: by > 0 ? 'volumeUp' : 'volumeDown' });
  const mute = d.caps.includes('mute') ? () => go({ muted: !d.state.muted }) : d.caps.includes('keys') && !d.meta.box ? () => go({ key: 'mute' }) : null;
  return <section class="card zone-volume" aria-label={`Volume, ${d.name}`}>
    <div class="row-line"><h2>Volume</h2><span class="muted">{d.name}</span></div>
    <fieldset class="bare" disabled={!d.online}>
      <div class="volume-row"><button type="button" class="key" aria-label="Quieter" onClick={() => nudge(-1)}><Minus size={26} aria-hidden="true" /></button>
        {exact ? <Slider label={d.state.muted ? 'Muted' : ''} name="Volume" max={max} value={now} show={(v) => (d.meta.maxVolume ? String(Math.round(v)) : `${Math.round(v)}%`)} onChange={(volume) => go({ volume })} /> : <span class="muted">Tap to change</span>}
        <button type="button" class="key" aria-label="Louder" onClick={() => nudge(1)}><Plus size={26} aria-hidden="true" /></button>
        {mute && <button type="button" class="key" aria-pressed={Boolean(d.state.muted)} aria-label={d.state.muted ? 'Turn sound back on' : 'Mute'} onClick={mute}>{d.state.muted ? <VolumeX size={24} aria-hidden="true" /> : <Volume2 size={24} aria-hidden="true" />}</button>}</div>
    </fieldset>
  </section>;
}

function Progress({ home, run, name }) {
  const busy = run.phase === 'starting' || run.phase === 'ending';
  const done = run.steps.filter((s) => s.status === 'done' || s.status === 'failed').length;
  if (!busy) return null;
  return <section class="card zone-progress" role="status">
    <h2><span class="spinner" aria-hidden="true" /> {run.phase === 'ending' ? 'Switching off…' : `Starting “${name}”…`}</h2>
    <div class="bar" aria-hidden="true"><i style={{ width: `${run.steps.length ? done / run.steps.length * 100 : 100}%` }} /></div>
    <ol>{run.steps.map((s, i) => <li key={i} class={`is-${s.status}`}><span aria-hidden="true">{s.status === 'done' ? <Check size={18} /> : s.status === 'failed' ? <CircleAlert size={18} /> : s.status === 'working' ? <span class="spinner" /> : <i />}</span>{stepWords(s, home)}{s.message && <em>{s.message}</em>}</li>)}</ol>
  </section>;
}

/** Like the Help button on a universal remote: shows what each device is up to and puts it right. */
function FixSheet({ home, activity, onClose }) {
  const devices = activity.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const inputOf = (d) => activity.steps.find((s) => s.deviceId === d.id && s.set?.source)?.set.source;
  return <Sheet title="What isn’t right?" sub="Fix one device, or do the whole thing again." onClose={onClose} footer={<Button tone="primary" onClick={async () => { onClose(); await attempt('activity.start', { id: activity.id }); }}>Do it all again</Button>}>
    <ul class="fix">{devices.map((d) => { const source = inputOf(d); const name = d.meta.sources?.find((s) => s.id === source)?.name; return <li key={d.id}>
      <div class="row-line"><div><strong>{d.name}</strong><p class="muted">{status(d, home.home)}</p></div>{d.caps.includes('on') && <Switch on={d.state.on} label={`${d.name} on or off`} onChange={(on) => command(d, { on })} />}</div>
      {name && <Button onClick={() => command(d, { source })}>Switch to {name} again</Button>}</li>; })}</ul>
  </Sheet>;
}

export function ZonePage({ roomId }) {
  const { home } = app;
  const [fixing, setFixing] = useState(false);
  const room = home.rooms.find((r) => r.id === roomId);
  const list = inRoom(home, roomId);
  if (!room || !list.length) return <Empty icon={Zap} title="Nothing here yet" text="Activities you set up for this room show up here." />;
  const activity = list.find((a) => a.id === home.current[roomId]);
  const run = home.runs[roomId];
  const device = (id) => home.devices.find((d) => d.id === id);
  const control = activity && device(activity.controlId);
  const volume = activity && device(activity.volumeId);
  const failed = activity && run?.activityId === activity.id && run.phase === 'on' ? run.steps.filter((s) => s.status === 'failed') : [];
  const conn = control && home.connections.find((c) => c.id === control.connId);
  return <>
    <PageHead title={activity?.name ?? room.name} text={activity ? room.name : 'What would you like to do?'} back={['#/', 'Home']}>
      {activity && <><Button icon={Wrench} onClick={() => setFixing(true)}>Fix it</Button><Button tone="primary" icon={Power} onClick={() => attempt('activity.stop', { roomId })}>Turn off</Button></>}
    </PageHead>
    {run && <Progress home={home} run={run} name={activity?.name} />}
    {failed.length > 0 && <div class="notice zone-failed" role="alert"><div><strong>{failed.length === 1 ? 'One step didn’t work' : `${failed.length} steps didn’t work`}</strong><ul>{failed.map((s, i) => <li key={i}>{stepWords(s, home)}: {s.message}</li>)}</ul></div><Button onClick={() => attempt('activity.start', { id: activity.id })}>Try again</Button></div>}
    {activity && <div class="zone">
      {volume && <Volume d={volume} />}
      {control ? <section class="card zone-remote" aria-label={`Remote, ${control.name}`}><h2>{control.name}</h2>
        {!control.online && <p class="notice">{conn?.message || `${control.name} isn’t responding yet.`}</p>}
        <fieldset class="bare" disabled={!control.online}><div class="controls"><MediaControls d={control} go={(set) => command(control, set)} noVolume={Boolean(volume)} /></div></fieldset></section>
        : <section class="card"><h2>You’re all set</h2><p class="muted">Use the device’s own controller. {volume ? 'The volume is right here.' : ''}</p></section>}
    </div>}
    <section class="zone-switch"><h2>{activity ? 'Switch to' : 'Activities'}</h2><Buttons home={home} list={list.filter((a) => a.id !== activity?.id)} />{activity && list.length === 1 && <p class="muted">This is the only activity in this room.</p>}</section>
    {fixing && activity && <FixSheet home={home} activity={activity} onClose={() => setFixing(false)} />}
  </>;
}

export function ZonesSection({ home }) {
  const [editing, setEditing] = useState(null);
  const [more, setMore] = useState('');
  if (!home.rooms.length) return <Empty icon={Zap} title="Add a room first" text="A media zone is a room with something to watch or listen to."><a class="btn btn-primary" href="#/settings/rooms">Go to Rooms</a></Empty>;
  const playable = (r) => home.devices.some((d) => d.roomId === r.id && ['tv', 'receiver', 'media'].includes(d.kind));
  const shown = home.rooms.filter((r) => inRoom(home, r.id).length || playable(r));
  const rest = home.rooms.filter((r) => !shown.includes(r));
  const move = (list, i, by) => { const ids = list.map((a) => a.id); [ids[i], ids[i + by]] = [ids[i + by], ids[i]]; attempt('activity.order', { ids }); };
  return <>
    <p>An activity is one button that gets a room ready. “Watch Apple TV” can turn on the TV and receiver, set both to the right input, and open the Apple TV remote.</p>
    {shown.map((r) => { const list = inRoom(home, r.id); return <section class="card zone-setup" key={r.id}>
      <div class="row-line"><h2>{r.name}</h2><Button icon={Plus} onClick={() => setEditing({ roomId: r.id })}>Add an activity</Button></div>
      {list.length ? <ul class="list">{list.map((a, i) => <li key={a.id}><button type="button" class="list-main" onClick={() => setEditing(a)}><span class="disc"><ActivityIcon activity={a} size={22} /></span><span><strong>{a.name}</strong><span class="muted">{a.steps.length === 1 ? '1 step' : `${a.steps.length} steps`}{a.volumeId && `, volume on ${home.devices.find((d) => d.id === a.volumeId)?.name}`}</span></span></button>
        <button type="button" class="round" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => move(list, i, -1)}><ArrowUp size={18} aria-hidden="true" /></button><button type="button" class="round" aria-label={`Move ${a.name} down`} disabled={i === list.length - 1} onClick={() => move(list, i, 1)}><ArrowDown size={18} aria-hidden="true" /></button></li>)}</ul>
        : <p class="muted">No activities yet.</p>}
    </section>; })}
    {!shown.length && <p class="notice notice-calm">None of your rooms has a TV, receiver or player in it yet. Put them in a room under <a href="#/settings/rooms">Rooms</a>, or pick a room below.</p>}
    {rest.length > 0 && <div class="sentence"><select aria-label="Another room" value={more} onChange={(e) => { setMore(''); setEditing({ roomId: e.currentTarget.value }); }}><option value="">Set up another room…</option>{rest.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
    {editing && <ActivityEditor activity={editing} home={home} onClose={() => setEditing(null)} />}
  </>;
}
