// Media zones: starting an activity, the page you land on, and where they're set up.
import { useState } from 'preact/hooks';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronLeft, ChevronUp, Ellipsis, House, LayoutGrid, Minus, Music, Pause, Play, Plus, Power, SkipBack, SkipForward, Speaker, Undo2, Volume2, VolumeX, Wrench, Zap } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { ActivityEditor } from './activity-editor.jsx';
import { app, attempt, command } from './client.js';
import { CameraDoors, CameraMove, CameraView, CameraWall, canMove, lostCamera } from './camera.jsx';
import { DeviceSheet, Speakers, together } from './device.jsx';
import { isCamera, isShown, onlyLooks } from './endpoints.js';
import { GarageDoors } from './garage.jsx';
import { used } from './recent.js';
import { goTo } from './route.js';
import { ACTIVITY_ICONS, Button, Empty, PageHead, ROOM_ICONS, Sheet, Slider, Switch } from './ui.jsx';
import { ARROWS, canPress, KEY_NAMES, shortActivity, status, stepWords } from './words.js';

const inRoom = (home, roomId) => home.activities.filter((a) => a.roomId === roomId);
export const ActivityIcon = ({ activity, ...rest }) => { const I = ACTIVITY_ICONS[activity.icon] ?? Zap; return <I aria-hidden="true" {...rest} />; };

/** One tap: start it, and go straight to its page. */
export async function openActivity(home, a) {
  used(`activity:${a.id}`);
  if (onlyLooks(home, a)) {
    goTo(`#/watch/${a.id}`);
    if (a.steps.length) await attempt('activity.start', { id: a.id });
    return;
  }
  goTo(`#/zone/${a.roomId}`);
  if (home.current[a.roomId] !== a.id) await attempt('activity.start', { id: a.id });
}

function Buttons({ home, list }) {
  return <div class="activities">{list.map((a) => { const on = home.current[a.roomId] === a.id; return (
    <button type="button" key={a.id} class={on ? 'is-on' : ''} aria-pressed={on} onClick={() => openActivity(home, a)}><span><ActivityIcon activity={a} size={30} strokeWidth={1.5} /></span>{a.name}</button>); })}</div>;
}

/** The same activity in several rooms, such as "Apple TV" and "Bedroom Apple TV", counts as one. */
export function sameActivities(home) {
  const groups = new Map();
  for (const room of home.rooms) for (const a of inRoom(home, room.id)) {
    const short = shortActivity(a.name).toLowerCase();
    const key = short.replace(room.name.toLowerCase(), '').replace(/\bin( the)?\s*$/, '').trim() || short;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push({ a, room });
  }
  return [...groups.values()];
}

/** For an activity that several rooms have. */
export function RoomPicker({ home, name, group, onClose }) {
  return <Sheet title="Which room?" sub={name} onClose={onClose}>
    <ul class="light-rooms">{group.map(({ a, room }) => { const I = ROOM_ICONS[room.icon] ?? House; const on = home.activities.find((x) => x.id === home.current[room.id]); return <li key={a.id} class={`quick ${on?.id === a.id ? 'is-on' : ''}`}>
      <button type="button" class="list-main" onClick={() => { onClose(); openActivity(home, a); }}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{room.name}</strong>{on && <span class="muted">{on.id === a.id ? 'On now' : `${on.name} is on`}</span>}</span></button></li>; })}</ul>
  </Sheet>;
}

function Volume({ d }) {
  const go = (set) => command(d, set);
  const exact = d.caps.includes('volume');
  const max = d.meta.maxVolume ?? 100;
  const now = d.state.volume ?? 0;
  const nudge = (by) => go(exact ? { volume: Math.max(0, Math.min(max, now + by * 2)) } : { key: by > 0 ? 'volumeUp' : 'volumeDown' });
  const mute = d.caps.includes('mute') ? () => go({ muted: !d.state.muted }) : canPress(d, 'mute') && (d.meta.keys || !d.meta.box) ? () => go({ key: 'mute' }) : null;
  return <section class="card zone-volume" aria-label={`Volume, ${d.name}`}>
    <fieldset class="bare" disabled={!d.online}>
      <div class="volume-row"><button type="button" class="key" aria-label="Quieter" onClick={() => nudge(-1)}><Minus size={26} aria-hidden="true" /></button>
        {exact ? <Slider label={d.state.muted ? `${d.name}, muted` : d.name} name="Volume" max={max} value={now} show={(v) => (d.meta.maxVolume ? String(Math.round(v)) : `${Math.round(v)}%`)} onChange={(volume) => go({ volume })} /> : <span class="muted">{d.name}</span>}
        <button type="button" class="key" aria-label="Louder" onClick={() => nudge(1)}><Plus size={26} aria-hidden="true" /></button>
        {mute && <button type="button" class="key" aria-pressed={Boolean(d.state.muted)} aria-label={d.state.muted ? 'Turn sound back on' : 'Mute'} onClick={mute}>{d.state.muted ? <VolumeX size={24} aria-hidden="true" /> : <Volume2 size={24} aria-hidden="true" />}</button>}</div>
    </fieldset>
  </section>;
}

/** One line, so the remote keeps its place while things switch on. */
function Progress({ home, run, name }) {
  if (run.phase !== 'starting' && run.phase !== 'ending') return null;
  const done = run.steps.filter((s) => s.status === 'done' || s.status === 'failed').length;
  const now = run.steps.find((s) => s.status === 'working');
  return <section class="zone-progress" role="status">
    <p><span class="spinner" aria-hidden="true" /><strong>{run.phase === 'ending' ? 'Switching off…' : `Starting “${name}”…`}</strong>{now && <span class="muted">{stepWords(now, home)}</span>}</p>
    <div class="bar" aria-hidden="true"><i style={{ width: `${run.steps.length ? done / run.steps.length * 100 : 100}%` }} /></div>
  </section>;
}

function PickSheet({ title, list, current, onPick, onClose }) {
  return <Sheet title={title} onClose={onClose}><div class="chips">{list.map((x) => <button type="button" key={x.id} aria-pressed={current === undefined ? undefined : x.id === current} onClick={() => onPick(x.id)}>{x.name}</button>)}</div></Sheet>;
}

/** The buttons for the device in charge. They share out the height there is, so nothing ends up off the screen. */
function Remote({ d }) {
  const [picking, setPicking] = useState('');
  const go = (set) => command(d, set);
  const has = (c) => d.caps.includes(c);
  const s = d.state;
  const playing = s.playback === 'playing';
  const Key = ({ label, icon: I, set, main }) => <button type="button" class={`key ${main ? 'key-main' : ''}`} aria-label={label} disabled={Boolean(set.key) && set.key in KEY_NAMES && !canPress(d, set.key)} onClick={() => go(set)}><I aria-hidden="true" /></button>;
  const sources = has('source') ? d.meta.sources ?? [] : [];
  const extra = d.meta.extraKeys ?? [];
  const mates = together(d);
  const inputs = d.meta.music ? 'Music' : d.kind === 'receiver' ? 'Inputs' : 'Apps';
  return <>
    <fieldset class={`bare remote-fit ${canPress(d, ...ARROWS) ? 'has-dpad' : ''}`} disabled={!d.online}>
      {canPress(d, ...ARROWS) && <div class="dpad" role="group" aria-label="Arrows"><Key label="Up" icon={ArrowUp} set={{ key: 'up' }} /><Key label="Left" icon={ArrowLeft} set={{ key: 'left' }} /><button type="button" class="key key-ok" disabled={!canPress(d, 'select')} onClick={() => go({ key: 'select' })}>OK</button><Key label="Right" icon={ArrowRight} set={{ key: 'right' }} /><Key label="Down" icon={ArrowDown} set={{ key: 'down' }} /></div>}
      <div class="remote-side">
        {(s.title || s.artist) && <p class="now-playing"><strong>{s.title}</strong><span>{s.artist}</span></p>}
        {(canPress(d, 'back', 'home') || sources.length > 0 || extra.length > 0 || mates) && <div class="remote-row">
          {canPress(d, 'back') && <Key label="Back" icon={Undo2} set={{ key: 'back' }} />}{canPress(d, 'home') && <Key label="Home" icon={House} set={{ key: 'home' }} />}
          {sources.length > 0 && <button type="button" class="key-pill" onClick={() => setPicking('sources')}>{d.meta.music ? <Music size={18} aria-hidden="true" /> : <LayoutGrid size={18} aria-hidden="true" />}{inputs}</button>}
          {mates && <button type="button" class="key-pill" onClick={() => setPicking('speakers')}><Speaker size={18} aria-hidden="true" />{mates.length ? `${mates.length + 1} speakers` : 'Speakers'}</button>}
          {extra.length > 0 && <button type="button" class="key-pill" onClick={() => setPicking('extra')}><Ellipsis size={18} aria-hidden="true" />More</button>}
        </div>}
        {d.meta.keys && canPress(d, 'channelUp', 'channelDown') && <div class="remote-row">{canPress(d, 'channelDown') && <button type="button" class="key-pill" onClick={() => go({ key: 'channelDown' })}><ChevronDown size={18} aria-hidden="true" />Channel down</button>}{canPress(d, 'channelUp') && <button type="button" class="key-pill" onClick={() => go({ key: 'channelUp' })}><ChevronUp size={18} aria-hidden="true" />Channel up</button>}</div>}
        {d.meta.toggle && <div class="transport"><Key label="Previous" icon={SkipBack} set={{ key: 'previous' }} /><Key label="Play or pause" icon={Play} set={{ key: 'playPause' }} main /><Key label="Next" icon={SkipForward} set={{ key: 'next' }} /></div>}
        {has('playback') && <div class="transport">{has('skip') && <Key label="Previous" icon={SkipBack} set={{ playback: 'previous' }} />}<Key label={playing ? 'Pause' : 'Play'} icon={playing ? Pause : Play} set={{ playback: playing ? 'pause' : 'play' }} main />{has('skip') && <Key label="Next" icon={SkipForward} set={{ playback: 'next' }} />}</div>}
      </div>
    </fieldset>
    {picking === 'sources' && <PickSheet title={d.kind === 'tv' ? 'Apps and inputs' : inputs} list={sources} current={s.source ?? null} onClose={() => setPicking('')} onPick={(source) => { go({ source }); setPicking(''); }} />}
    {picking === 'speakers' && <Sheet title="Play together" sub={`These play the same as ${d.name}.`} onClose={() => setPicking('')}><Speakers d={d} /></Sheet>}
    {picking === 'extra' && <PickSheet title="More buttons" list={extra} onClose={() => setPicking('')} onPick={(key) => go({ key })} />}
  </>;
}

/** Like the Help button on a universal remote: shows what each device is up to and puts it right. */
function FixSheet({ home, activity, failed, onClose }) {
  const devices = activity.deviceIds.map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
  const inputOf = (d) => activity.steps.find((s) => s.deviceId === d.id && s.set?.source)?.set.source;
  return <Sheet title="What isn’t right?" sub="Fix one device, or do the whole thing again." onClose={onClose} footer={<Button tone="primary" onClick={async () => { onClose(); await attempt('activity.start', { id: activity.id }); }}>Do it all again</Button>}>
    {failed.length > 0 && <div class="notice zone-failed"><strong>{failed.length === 1 ? 'This step didn’t work' : 'These steps didn’t work'}</strong><ul>{failed.map((s, i) => <li key={i}>{stepWords(s, home)}: {s.message}</li>)}</ul></div>}
    <ul class="fix">{devices.map((d) => { const source = inputOf(d); const name = d.meta.sources?.find((s) => s.id === source)?.name; return <li key={d.id}>
      <div class="row-line"><div><strong>{d.name}</strong><p class="muted">{status(d, home.home)}</p></div>{d.caps.includes('on') && <Switch on={d.state.on} label={`${d.name} on or off`} onChange={(on) => command(d, { on })} />}</div>
      {name && <Button onClick={() => command(d, { source })}>Switch to {name} again</Button>}</li>; })}</ul>
  </Sheet>;
}

export function ZonePage({ roomId }) {
  const { home } = app;
  const [fixing, setFixing] = useState(false);
  const [openId, setOpen] = useState(null);
  const room = home.rooms.find((r) => r.id === roomId);
  const list = inRoom(home, roomId);
  if (!room || !list.length) return <Empty icon={Zap} title="Nothing here yet" text="Activities you set up for this room show up here." />;
  const activity = list.find((a) => a.id === home.current[roomId]);
  const run = home.runs[roomId];
  const device = (id) => home.devices.find((d) => d.id === id);
  const control = activity && device(activity.controlId);
  const cameras = control && isCamera(control) ? activity.deviceIds.map(device).filter((d) => d && isCamera(d)) : [];
  // Without a chosen volume device, the one in charge handles the sound if it can.
  const volume = activity && (device(activity.volumeId) ?? (control && (control.caps.includes('volume') || canPress(control, 'volumeUp', 'volumeDown')) ? control : null));
  const failed = activity && run?.activityId === activity.id && run.phase === 'on' ? run.steps.filter((s) => s.status === 'failed') : [];
  const conn = control && home.connections.find((c) => c.id === control.connId);
  const progress = run && <Progress home={home} run={run} name={activity?.name} />;
  if (!activity) return <>
    <PageHead title={room.name} text="What would you like to do?" back={['#/', 'Home']} />
    {progress}
    <Buttons home={home} list={list} />
  </>;
  return <div class="zone-live">
    <header class="zone-head">
      <a class="round" href="#/" aria-label="Back to Home"><ChevronLeft size={24} aria-hidden="true" /></a>
      <div><h1>{activity.name}</h1><p class="muted">{room.name}</p></div>
      <Button icon={Wrench} aria-label="Fix it" onClick={() => setFixing(true)}><span class="wide-only">Fix it</span></Button>
      <Button tone="primary" icon={Power} aria-label="Turn off" onClick={() => attempt('activity.stop', { roomId })}><span class="wide-only">Turn off</span><span class="narrow-only">Off</span></Button>
    </header>
    {progress}
    {failed.length > 0 && <div class="notice zone-alert" role="alert"><strong>{failed.length === 1 ? 'One step didn’t work' : `${failed.length} steps didn’t work`}</strong><Button onClick={() => setFixing(true)}>See why</Button></div>}
    {cameras.length > 0 ? <Cameras home={home} cameras={cameras} onOpen={setOpen} />
      : control && isGarage(control) ? <GarageDoors home={home} devices={activity.deviceIds.map(device).filter(Boolean)} doors={activity.deviceIds.map(device).filter(isGarage)} />
      : control ? <section class="card zone-remote" aria-label={`Remote, ${control.name}`}>
      {!control.online && <p class="notice">{conn?.message || `${control.name} isn’t responding yet.`}</p>}
      <div class="zone-fit"><Remote d={control} /></div></section>
      : <section class="card zone-remote zone-plain"><h2>You’re all set</h2><p class="muted">Use the device’s own controller.{volume && ' The volume is right below.'}</p></section>}
    {volume && <Volume d={volume} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
    {fixing && <FixSheet home={home} activity={activity} failed={failed} onClose={() => setFixing(false)} />}
  </div>;
}

function Cameras({ home, cameras, onOpen }) {
  const [d] = cameras;
  return <section class="zone-remote zone-cameras" aria-label="Cameras">{cameras.length > 1 ? <CameraWall home={home} cameras={cameras} onOpen={onOpen} fill />
    : d.online ? <><CameraView key={d.id} d={d} fill />{canMove(d) && <CameraMove d={d} />}<CameraDoors d={d} home={home} /></> : <p class="notice">{lostCamera(home, d)}</p>}</section>;
}

/** The page of an activity that shows cameras or garage doors. What's playing in the room goes on, so there's nothing to switch off. */
export function WatchPage({ id }) {
  const { home } = app;
  const [openId, setOpen] = useState(null);
  const activity = home.activities.find((a) => a.id === id);
  const devices = activity ? activity.deviceIds.map((x) => home.devices.find((d) => d.id === x)).filter(Boolean) : [];
  const [cameras, doors] = [devices.filter(isCamera), devices.filter(isGarage)];
  const main = doors.length ? doors : cameras;
  if (!main.length) return <Empty icon={Zap} title="Nothing here any more" text="This activity or its device was removed." />;
  const room = home.rooms.find((r) => r.id === activity.roomId)?.name;
  return <div class="zone-live zone-watch">
    <header class="zone-head"><a class="round" href="#/" aria-label="Back to Home"><ChevronLeft size={24} aria-hidden="true" /></a><div><h1>{activity.name}</h1><p class="muted">{main.length > 1 ? `${main.length} ${doors.length ? 'doors' : 'cameras'}` : doors.length ? (room === activity.name ? '' : room) : room === main[0].name ? '' : main[0].name}</p></div></header>
    {cameras.length > 0 && <Cameras home={home} cameras={cameras} onOpen={setOpen} />}
    {doors.length > 0 && <GarageDoors home={home} devices={devices} doors={doors} slim={cameras.length > 0} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </div>;
}

export function ZonesSection({ home }) {
  const [editing, setEditing] = useState(null);
  const [more, setMore] = useState('');
  if (!home.rooms.length) return <Empty icon={Zap} title="Add a room first" text="A media zone is a room with something to watch or listen to."><a class="btn btn-primary" href="#/settings/rooms">Go to Rooms</a></Empty>;
  const playable = (r) => home.devices.some((d) => d.roomId === r.id && (isShown(d) || ['tv', 'receiver', 'media'].includes(d.kind)));
  const shown = home.rooms.filter((r) => inRoom(home, r.id).length || playable(r));
  const rest = home.rooms.filter((r) => !shown.includes(r));
  const move = (list, i, by) => { const ids = list.map((a) => a.id); [ids[i], ids[i + by]] = [ids[i + by], ids[i]]; attempt('activity.order', { ids }); };
  return <>
    <p>An activity is one button that gets a room ready. “Watch Apple TV” can turn on the TV and receiver, set both to the right input, and open the Apple TV remote.</p>
    {shown.map((r) => { const list = inRoom(home, r.id); return <section class="card zone-setup" key={r.id}>
      <div class="row-line"><h2>{r.name}</h2><Button icon={Plus} onClick={() => setEditing({ roomId: r.id })}>Add an activity</Button></div>
      {list.length ? <ul class="list">{list.map((a, i) => <li key={a.id}><button type="button" class="list-main" onClick={() => setEditing(a)}><span class="disc"><ActivityIcon activity={a} size={22} /></span><span><strong>{a.name}</strong><span class="muted">{a.steps.length === 1 ? '1 step' : a.steps.length ? `${a.steps.length} steps` : home.devices.some((d) => isGarage(d) && a.deviceIds.includes(d.id)) ? 'Shows the garage door' : 'Shows the camera'}{a.volumeId && `, volume on ${home.devices.find((d) => d.id === a.volumeId)?.name}`}</span></span></button>
        <button type="button" class="round" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => move(list, i, -1)}><ArrowUp size={18} aria-hidden="true" /></button><button type="button" class="round" aria-label={`Move ${a.name} down`} disabled={i === list.length - 1} onClick={() => move(list, i, 1)}><ArrowDown size={18} aria-hidden="true" /></button></li>)}</ul>
        : <p class="muted">No activities yet.</p>}
    </section>; })}
    {!shown.length && <p class="notice notice-calm">None of your rooms has a TV, receiver or player in it yet. Put them in a room under <a href="#/settings/rooms">Rooms</a>, or pick a room below.</p>}
    {rest.length > 0 && <div class="sentence"><select aria-label="Another room" value={more} onChange={(e) => { setMore(''); setEditing({ roomId: e.currentTarget.value }); }}><option value="">Set up another room…</option>{rest.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
    {editing && <ActivityEditor activity={editing} home={home} onClose={() => setEditing(null)} />}
  </>;
}
