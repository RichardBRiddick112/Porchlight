// Activities: starting one, the page you land on, and where they're set up.
import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Cctv, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Ellipsis, FastForward, House, LayoutGrid, Minus, Music, Pause, Play, Plus, Power, Rewind, RotateCcw, RotateCw, SkipBack, SkipForward, Speaker, Undo2, Volume2, VolumeX, Zap } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { AllButtons, ButtonGrid, ButtonRow, ButtonTools, useButtons } from './buttons.jsx';
import { ActivityEditor, TopSheet } from './activity-editor.jsx';
import { app, attempt, command } from './client.js';
import { MusicList } from './music.jsx';
import { CameraDoors, CameraMove, CameraView, CameraWall, canMove, lostCamera } from './camera.jsx';
import { DeviceSheet, Speakers, together } from './device.jsx';
import { amountsTo, isCamera, isShown, isSubsystem } from './endpoints.js';
import { GarageDoors } from './garage.jsx';
import { Icon } from './icons.jsx';
import { used } from './recent.js';
import living from './living.jpg';
import { EditButton, EditHead, EditTools, ItemGrid, PageItems, usePage } from './page-items.jsx';
import { goingBack, goTo } from './route.js';
import { Button, Choice, Empty, PageHead, ROOM_ICONS, Sheet, Slider, Switch } from './ui.jsx';
import { ARROWS, canPress, KEY_NAMES, shortActivity, status, stepWords, numberKeys, otherKeys, windKeys } from './words.js';

const inRoom = (home, roomId) => home.activities.filter((a) => a.roomId === roomId);
import { VoiceButton } from './voice.jsx';
export const ActivityIcon = ({ activity, ...rest }) => <Icon name={activity.icon} {...rest} />;

/** One tap: start it, and go straight to its page. */
export async function openActivity(home, a) {
  used(`activity:${a.id}`);
  if (isSubsystem(home, a)) {
    goTo(`#/watch/${a.id}`);
    if (a.steps.length) await attempt('activity.start', { id: a.id });
    return;
  }
  goTo(`#/zone/${a.roomId}`);
  if (home.current[a.roomId] !== a.id) await attempt('activity.start', { id: a.id });
}

/** A tap on something that's playing: the page of its activity, or one like it when it has none. */
export async function openPlaying(home, d) {
  const running = home.activities.find((a) => home.current[a.roomId] === a.id && [...a.deviceIds, a.volumeId].includes(d.id));
  if (running) { goTo(`#/zone/${running.roomId}`); return; }
  const a = amountsTo(home, d);
  if (a && await attempt('activity.join', { id: a.id })) goTo(`#/zone/${a.roomId}`);
  else goTo(`#/play/${encodeURIComponent(d.id)}`);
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
  const mute = d.caps.includes('mute') ? () => go({ muted: !d.state.muted }) : canPress(d, 'mute') && (d.meta.keys || !d.meta.box) ? () => go({ key: 'mute' }) : null;
  const Sound = d.state.muted ? VolumeX : Volume2;
  return <section class="zone-volume" aria-label={`Volume, ${d.name}`}>
    <fieldset class="bare" disabled={!d.online}>
      <div class="volume-row">
        {mute ? <button type="button" class="key" aria-pressed={Boolean(d.state.muted)} aria-label={d.state.muted ? 'Turn sound back on' : 'Mute'} onClick={mute}><Sound aria-hidden="true" /></button> : <span class="key is-static"><Volume2 aria-hidden="true" /></span>}
        {exact ? <Slider label={d.state.muted ? `${d.name}, muted` : d.name} name="Volume" max={max} value={now} show={(v) => (d.meta.maxVolume ? String(Math.round(v)) : `${Math.round(v)}%`)} onChange={(volume) => go({ volume })} /> : <span class="muted">{d.name}</span>}
        {!exact && <><button type="button" class="key" aria-label="Quieter" onClick={() => go({ key: 'volumeDown' })}><Minus aria-hidden="true" /></button><button type="button" class="key" aria-label="Louder" onClick={() => go({ key: 'volumeUp' })}><Plus aria-hidden="true" /></button></>}</div>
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

/**
 * The buttons for the device in charge. They share out the space there is, so nothing ends up off the screen. With arrows,
 * the most used buttons sit on either side of them. Without, everything is in rows.
 */
function Remote({ d, activity }) {
  const [picking, setPicking] = useState('');
  const [page, setPage] = useState('arrows'); // or 'numbers', for a device that has them
  const go = (set) => command(d, set);
  const has = (c) => d.caps.includes(c);
  const s = d.state;
  const playing = s.playback === 'playing';
  const off = !d.online;
  const Key = ({ label, icon: I, set, main }) => <button type="button" class={`key ${main ? 'key-main' : ''}`} aria-label={label} disabled={off || Boolean(set.key) && set.key in KEY_NAMES && !canPress(d, set.key)} onClick={() => go(set)}><I aria-hidden="true" /></button>;
  const sources = has('source') ? d.meta.sources ?? [] : [];
  const wind = windKeys(d);
  const extra = otherKeys(d);
  const numbers = numberKeys(d);
  const pad = numbers && page === 'numbers';
  const mates = together(d);
  const inputs = d.meta.music ? 'Music' : d.kind === 'receiver' ? 'Inputs' : 'Apps';
  const arrows = canPress(d, ...ARROWS);
  const music = d.meta.browse && !arrows; // the music itself fills the page, and the buttons are below it
  const SourceIcon = d.meta.music ? Music : LayoutGrid;
  const back = canPress(d, 'back') && <Key label="Back" icon={Undo2} set={{ key: 'back' }} />;
  const home = canPress(d, 'home') && <Key label="Home" icon={House} set={{ key: 'home' }} />;
  const play = has('playback') ? <Key label={playing ? 'Pause' : 'Play'} icon={playing ? Pause : Play} set={{ playback: playing ? 'pause' : 'play' }} main /> : d.meta.toggle && <Key label="Play or pause" icon={Play} set={{ key: 'playPause' }} main />;
  const skips = has('playback') ? has('skip') && ['previous', 'next'].map((playback) => ({ playback })) : d.meta.toggle && ['previous', 'next'].map((key) => ({ key }));
  const previous = skips && <Key label="Previous" icon={SkipBack} set={skips[0]} />;
  const next = skips && <Key label="Next" icon={SkipForward} set={skips[1]} />;
  const [BackIcon, AheadIcon] = wind.seconds ? [RotateCcw, RotateCw] : [Rewind, FastForward];
  const rewind = wind.back && <Key label={wind.back.name} icon={BackIcon} set={{ key: wind.back.id }} />;
  const forward = wind.ahead && <Key label={wind.ahead.name} icon={AheadIcon} set={{ key: wind.ahead.id }} />;
  const transport = (play || previous || rewind || forward) && <div class="transport">{previous}{rewind}{play}{forward}{next}</div>;
  const channels = d.meta.keys && canPress(d, 'channelUp', 'channelDown');
  const pills = [
    !arrows && !d.meta.browse && sources.length > 0 && <button type="button" key="sources" class="key-pill" disabled={off} onClick={() => setPicking('sources')}><SourceIcon size={18} aria-hidden="true" />{inputs}</button>,
    !music && mates && <button type="button" key="mates" class="key-pill" disabled={off} onClick={() => setPicking('speakers')}><Speaker size={18} aria-hidden="true" />{mates.length ? `${mates.length + 1} speakers` : 'Speakers'}</button>,
    channels && canPress(d, 'channelDown') && <button type="button" key="down" class="key-pill" aria-label="Channel down" disabled={off} onClick={() => go({ key: 'channelDown' })}><ChevronDown size={18} aria-hidden="true" />Channel</button>,
    channels && canPress(d, 'channelUp') && <button type="button" key="up" class="key-pill" aria-label="Channel up" disabled={off} onClick={() => go({ key: 'channelUp' })}><ChevronUp size={18} aria-hidden="true" />Channel</button>,
    !arrows && !activity.buttons && extra.length > 0 && <button type="button" key="extra" class="key-pill" disabled={off} onClick={() => setPicking('extra')}><Ellipsis size={18} aria-hidden="true" />More</button>,
  ].filter(Boolean);
  return <>
    <div class={`remote-fit ${arrows ? 'has-dpad' : ''} ${pad ? 'has-pad' : ''} ${music ? 'has-music' : ''}`}>
      {music && (off ? <div class="music" /> : <MusicList d={d}>{mates && <button type="button" class="key-pill" onClick={() => setPicking('speakers')}><Speaker size={18} aria-hidden="true" />{mates.length ? `${mates.length + 1} speakers` : 'Speakers'}</button>}</MusicList>)}
      {music ? <p class="now-playing"><strong>{s.title || 'Nothing is playing'}</strong><span>{s.artist}</span></p> : (s.title || s.artist) && <p class="now-playing"><strong>{s.title}</strong><span>{s.artist}</span></p>}
      {/* Without arrows, the row is only there when the owner made one. The rest is behind More. */}
      {(arrows || activity.buttons) && <ButtonRow d={d} activity={activity} />}
      {arrows ? <>
        <div class="remote-main">
          <div class="remote-side">{pad ? <button type="button" class="key" aria-label="Back to the arrows" onClick={() => setPage('arrows')}><ChevronLeft aria-hidden="true" /></button> : <>{back}{home}</>}</div>
          {pad ? <NumberPad numbers={numbers} off={off} onPress={(k) => go({ key: k.id })} /> : <div class="dpad" role="group" aria-label="Arrows"><Key label="Up" icon={ChevronUp} set={{ key: 'up' }} /><Key label="Left" icon={ChevronLeft} set={{ key: 'left' }} /><button type="button" class="key key-ok" disabled={off || !canPress(d, 'select')} onClick={() => go({ key: 'select' })}>OK</button><Key label="Right" icon={ChevronRight} set={{ key: 'right' }} /><Key label="Down" icon={ChevronDown} set={{ key: 'down' }} /></div>}
          <div class="remote-side">{numbers && !pad && <button type="button" class="key key-123" aria-label="Numbers" onClick={() => setPage('numbers')}>123</button>}{sources.length > 0 && <button type="button" class="key" aria-label={inputs} disabled={off} onClick={() => setPicking('sources')}><SourceIcon aria-hidden="true" /></button>}{(extra.length > 0 || activity.buttons?.length > 0) && <button type="button" class="key only-tight" aria-label="More buttons" onClick={() => setPicking('extra')}><Ellipsis aria-hidden="true" /></button>}</div>
        </div>
        {transport}
        {pills.length > 0 && <div class="remote-row">{pills}</div>}
      </> : <>
        {transport}
        {(back || home || pills.length > 0) && <div class="remote-row">{back}{home}{pills}</div>}
      </>}
    </div>
    {picking === 'sources' && <PickSheet title={d.kind === 'tv' ? 'Apps and inputs' : inputs} list={sources} current={s.source ?? null} onClose={() => setPicking('')} onPick={(source) => { go({ source }); setPicking(''); }} />}
    {picking === 'speakers' && <Sheet title="Play together" sub={`These play the same as ${d.name}.`} onClose={() => setPicking('')}><Speakers d={d} /></Sheet>}
    {picking === 'extra' && <AllButtons d={d} activity={activity} onClose={() => setPicking('')} />}
  </>;
}

function NumberPad({ numbers: { digits, dash, enter }, off, onPress }) {
  const key = (k, text) => (k ? <button type="button" class="key" aria-label={k.name} disabled={off} onClick={() => onPress(k)}>{text}</button> : <span />);
  return <div class="number-pad" role="group" aria-label="Numbers">{digits.slice(1).map((k, n) => key(k, n + 1))}{key(dash, '–')}{key(digits[0], 0)}{key(enter, 'Enter')}</div>;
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

export const Back = () => <a class="zone-button is-round" href={goingBack()} aria-label="Back"><ChevronLeft size={24} aria-hidden="true" /></a>;

export function ZonePage({ roomId }) {
  const { home } = app;
  const room = home.rooms.find((r) => r.id === roomId);
  const list = inRoom(home, roomId);
  if (!room || !list.length) return <Empty icon={Zap} title="Nothing here yet" text="Activities you set up for this room show up here."><a class="btn btn-primary" href={goingBack()}>Go back</a></Empty>;
  const activity = list.find((a) => a.id === home.current[roomId]);
  const run = home.runs[roomId];
  if (!activity) return <>
    <PageHead title={room.name} text="What would you like to do?" back={['#/', 'Home']} />
    {run && <Progress home={home} run={run} />}
    <Buttons home={home} list={list} />
  </>;
  return <LivePage key={activity.id} home={home} room={room} list={list} activity={activity} run={run} />;
}

/** The page of the activity that's on. The remote and volume are the same for everyone; what's below is up to each person. */
function LivePage({ home, room, list, activity, run }) {
  const [fixing, setFixing] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [openId, setOpen] = useState(null);
  const owner = home.user.role === 'owner';
  const device = (id) => home.devices.find((d) => d.id === id);
  const control = device(activity.controlId);
  const mine = usePage(home, `activity:${activity.id}`);
  const top = useButtons(activity, control);
  const hasTop = !control || (!isCamera(control) && !isGarage(control)); // a picture or a garage door has no remote
  const edit = [top, mine].find((e) => e.editing);
  const change = (next) => { edit?.done(); next.start(); };
  const cameras = control && isCamera(control) ? activity.deviceIds.map(device).filter((d) => d && isCamera(d)) : [];
  // Without a chosen volume device, the one in charge handles the sound if it can.
  const volume = device(activity.volumeId) ?? (control && (control.caps.includes('volume') || canPress(control, 'volumeUp', 'volumeDown')) ? control : null);
  const failed = run?.activityId === activity.id && run.phase === 'on' ? run.steps.filter((s) => s.status === 'failed') : [];
  const conn = control && home.connections.find((c) => c.id === control.connId);
  const name = shortActivity(activity.name).replace(/^./, (c) => c.toUpperCase());
  return <div class={`zone-live ${edit ? 'is-editing' : ''}`}>
    <img class="zone-picture" src={living} alt="" />
    <header class="zone-head">{edit ? <EditHead key={edit.everyone} edit={edit} /> : <><Back />
      <div class="zone-name"><h1>{room.name}</h1>{list.length > 1 ? <button type="button" aria-haspopup="dialog" aria-label={`${name}. Choose another activity`} onClick={() => setSwitching(true)}><span>{name}</span><ChevronDown size={18} aria-hidden="true" /></button> : <p>{name}</p>}</div>
      <VoiceButton head />
      <EditButton onClick={() => change(owner && hasTop ? top : mine)} />
      <button type="button" class="zone-button" aria-label="Turn off" onClick={() => attempt('activity.stop', { roomId: room.id })}><Power size={20} aria-hidden="true" /><span>Off</span></button></>}</header>
    {edit && owner && hasTop && <div class="zone-tabs"><Choice label="What to change" value={edit.everyone} options={[{ value: true, name: 'Top buttons' }, { value: false, name: 'My widgets bar' }]} onChange={(all) => { if (all !== edit.everyone) change(all ? top : mine); }} />
      <p class="muted">{edit.everyone ? 'Everyone in your home sees these.' : 'Only you see these.'}</p></div>}
    {top.editing && <ButtonGrid edit={top} />}
    {run && <Progress home={home} run={run} name={activity.name} />}
    {failed.length > 0 && <div class="notice zone-alert" role="alert"><strong>{failed.length === 1 ? 'One step didn’t work' : `${failed.length} steps didn’t work`}</strong><Button onClick={() => setFixing(true)}>See why</Button></div>}
    <div class="zone-fixed" inert={Boolean(edit)}>
      {cameras.length > 0 ? <Cameras home={home} cameras={cameras} onOpen={setOpen} />
        : control && isGarage(control) ? <GarageDoors home={home} devices={activity.deviceIds.map(device).filter(Boolean)} doors={activity.deviceIds.map(device).filter(isGarage)} />
        : control ? <section class="zone-remote" aria-label={`Remote, ${control.name}`}>
        {!control.online && <p class="notice">{conn?.message || `${control.name} isn’t responding yet.`}</p>}
        <div class="zone-fit"><Remote d={control} activity={activity} /></div></section>
        : <section class="zone-remote zone-plain"><h2>You’re all set</h2><p class="muted">Use the device’s own controller.{volume && ' The volume is right below.'}</p><ButtonRow activity={activity} /></section>}
      {volume && <Volume d={volume} />}
    </div>
    {!top.editing && <PageItems edit={mine} home={home} />}
    {top.editing && <ButtonTools edit={top} home={home} activity={activity} control={control} />}
    {mine.editing && <EditTools edit={mine} home={home} roomId={room.id} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
    {fixing && <FixSheet home={home} activity={activity} failed={failed} onClose={() => setFixing(false)} />}
    {switching && <Sheet title="What would you like to do?" sub={room.name} onClose={() => setSwitching(false)}><Buttons home={home} list={list} /></Sheet>}
  </div>;
}

/** Something that's playing without an activity: the same screen, with only the device itself on it. */
export function PlayPage({ id }) {
  const { home } = app;
  const d = home.devices.find((x) => x.id === id);
  if (!d) return <Empty icon={Music} title="This isn’t here any more" text="It may have been removed."><a class="btn btn-primary" href={goingBack()}>Go back</a></Empty>;
  const conn = home.connections.find((c) => c.id === d.connId);
  const room = home.rooms.find((r) => r.id === d.roomId)?.name;
  const loud = d.caps.includes('volume') || canPress(d, 'volumeUp', 'volumeDown');
  return <div class="zone-live" key={id}>
    <img class="zone-picture" src={living} alt="" />
    <header class="zone-head"><Back /><div class="zone-name"><h1>{room ?? d.name}</h1>{room && <p>{d.name}</p>}</div><VoiceButton head />
      {d.caps.includes('on') && <button type="button" class="zone-button" aria-label={d.state.on ? 'Turn off' : 'Turn on'} disabled={!d.online} onClick={() => command(d, { on: !d.state.on })}><Power size={20} aria-hidden="true" /><span>{d.state.on ? 'Off' : 'On'}</span></button>}</header>
    <div class="zone-fixed">
      <section class="zone-remote" aria-label={`Remote, ${d.name}`}>
        {!d.online && <p class="notice">{conn?.message || `${d.name} isn’t responding yet.`}</p>}
        <div class="zone-fit"><Remote d={d} activity={{}} /></div></section>
      {loud && <Volume d={d} />}
    </div>
  </div>;
}

function Cameras({ home, cameras, onOpen }) {
  const [d] = cameras;
  return <section class="zone-remote zone-cameras" aria-label="Cameras">{cameras.length > 1 ? <CameraWall home={home} cameras={cameras} onOpen={onOpen} fill />
    : d.online ? <><CameraView key={d.id} d={d} fill />{canMove(d) && <CameraMove d={d} />}<CameraDoors d={d} home={home} locks={false} /></> : <p class="notice">{lostCamera(home, d)}</p>}</section>;
}

/** The page of a subsystem. What's playing in the room goes on, so there's nothing to switch off. */
export function WatchPage({ id }) {
  const { home } = app;
  const activity = home.activities.find((a) => a.id === id);
  if (!activity || !isSubsystem(home, activity)) return <Empty icon={Zap} title="Nothing here any more" text="This activity or its device was removed."><a class="btn btn-primary" href={goingBack()}>Go back</a></Empty>;
  return <WatchLive key={id} home={home} activity={activity} />;
}

/** Cameras and doors on top, then the buttons the owner put on the page for everyone, and everyone's own widgets bar. */
function WatchLive({ home, activity }) {
  const [openId, setOpen] = useState(null);
  const [choosing, setChoosing] = useState(false); // what's at the top
  const page = `activity:${activity.id}`;
  const owner = home.user.role === 'owner';
  const ours = usePage(home, page, activity);
  const mine = usePage(home, page);
  const edit = [ours, mine].find((e) => e.editing);
  const change = (next) => { edit?.done(); next.start(); };
  const devices = activity.deviceIds.map((x) => home.devices.find((d) => d.id === x)).filter(Boolean);
  const [cameras, doors] = [devices.filter(isCamera), devices.filter(isGarage)];
  const main = doors.length ? doors : cameras;
  const room = home.rooms.find((r) => r.id === activity.roomId)?.name;
  const about = main.length > 1 ? `${main.length} ${doors.length ? 'doors' : 'cameras'}` : !main.length || doors.length ? (room === activity.name ? '' : room) : room === main[0].name ? '' : main[0].name;
  return <div class={`zone-live zone-watch ${main.length ? '' : 'is-plain'} ${edit ? 'is-editing' : ''}`}>
    <header class="zone-head">{edit ? <EditHead key={edit.everyone} edit={edit} /> : <><Back /><div class="zone-name"><h1>{activity.name}</h1><p class="muted">{about}</p></div><VoiceButton head /><EditButton onClick={() => change(owner ? ours : mine)} /></>}</header>
    {edit && owner && <div class="zone-tabs"><Choice label="What to change" value={edit.everyone} options={[{ value: true, name: 'On the page' }, { value: false, name: 'My widgets bar' }]} onChange={(all) => { if (all !== edit.everyone) change(all ? ours : mine); }} />
      {edit.everyone ? <Button icon={Cctv} onClick={() => setChoosing(true)}>Cameras and doors</Button> : <p class="muted">Only you see these.</p>}</div>}
    {choosing && <TopSheet activity={activity} home={home} onClose={() => setChoosing(false)} />}
    {main.length > 0 && <div class="zone-fixed" inert={Boolean(edit)}>
      {cameras.length > 0 && <Cameras home={home} cameras={cameras} onOpen={setOpen} />}
      {doors.length > 0 && <GarageDoors home={home} devices={devices} doors={doors} slim={cameras.length > 0} />}
    </div>}
    {(ours.items.length > 0 || ours.editing || !main.length) && <section key={ours.editing /* back to the top when done */} class={`page-buttons ${mine.editing ? 'is-behind' : ''}`} aria-label="Buttons on this page" inert={mine.editing}>
      {!ours.items.length && !ours.editing ? <p class="items-empty">{owner ? 'This page is empty. Choose Edit, then Add, to put buttons and readings on it.' : 'This page is empty. The owner of this home can put buttons on it.'}</p> : <ItemGrid edit={ours} home={home} />}</section>}
    {!ours.editing && <PageItems edit={mine} home={home} />}
    {edit && <EditTools key={edit.everyone} edit={edit} home={home} roomId={activity.roomId} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </div>;
}

export function ZonesSection({ home }) {
  const [editing, setEditing] = useState(null);
  const [more, setMore] = useState('');
  if (!home.rooms.length) return <Empty icon={Zap} title="Add a room first" text="Every activity belongs to a room, such as “Watch TV” in the living room."><a class="btn btn-primary" href="#/settings/rooms">Go to Rooms</a></Empty>;
  const playable = (r) => home.devices.some((d) => d.roomId === r.id && (isShown(d) || ['tv', 'receiver', 'media'].includes(d.kind)));
  const shown = home.rooms.filter((r) => inRoom(home, r.id).length || playable(r));
  const rest = home.rooms.filter((r) => !shown.includes(r));
  const move = (list, a, other) => attempt('activity.order', { ids: list.map((x) => (x === a ? other : x === other ? a : x).id) });
  const about = (a) => {
    const uses = (is) => home.devices.some((d) => is(d) && a.deviceIds.includes(d.id));
    const buttons = a.items?.length ?? 0;
    return [uses(isGarage) ? 'Shows the garage door' : uses(isCamera) && 'Shows the camera', a.steps.length > 0 && `${a.steps.length} ${a.steps.length === 1 ? 'step' : 'steps'}`, buttons > 0 && `${buttons} ${buttons === 1 ? 'item' : 'items'} on the page`, a.volumeId && `plays through ${home.devices.find((d) => d.id === a.volumeId)?.name}`]
      .filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase()) || 'Empty page';
  };
  return <>
    <p><strong>Media activities</strong> get a room ready. “Watch Apple TV” turns on the TV and receiver, picks the inputs, and opens a remote with the volume.</p>
    <p><strong>Subsystem activities</strong> are pages for things like an entry, cameras or a garage. What’s playing stays on, and you choose the buttons on the page.</p>
    {shown.map((r) => { const list = inRoom(home, r.id); return <section class="card zone-setup" key={r.id}>
      <div class="row-line"><h2>{r.name}</h2><Button icon={Plus} onClick={() => setEditing({ roomId: r.id })}>Add an activity</Button></div>
      {[['Media', list.filter((a) => !isSubsystem(home, a))], ['Subsystems', list.filter((a) => isSubsystem(home, a))]].filter(([, some]) => some.length).map(([kind, some]) => <div key={kind}><h3 class="muted">{kind}</h3>
        <ul class="list">{some.map((a, i) => <li key={a.id}><button type="button" class="list-main" onClick={() => setEditing(a)}><span class="disc"><ActivityIcon activity={a} size={22} /></span><span><strong>{a.name}</strong><span class="muted">{about(a)}</span></span></button>
          <button type="button" class="round" aria-label={`Move ${a.name} up`} disabled={i === 0} onClick={() => move(list, a, some[i - 1])}><ArrowUp size={18} aria-hidden="true" /></button><button type="button" class="round" aria-label={`Move ${a.name} down`} disabled={i === some.length - 1} onClick={() => move(list, a, some[i + 1])}><ArrowDown size={18} aria-hidden="true" /></button></li>)}</ul></div>)}
      {!list.length && <p class="muted">No activities yet.</p>}
    </section>; })}
    {!shown.length && <p class="notice notice-calm">None of your rooms has a TV, receiver or player in it yet. Put them in a room under <a href="#/settings/rooms">Rooms</a>, or pick a room below.</p>}
    {rest.length > 0 && <div class="sentence"><select aria-label="Another room" value={more} onChange={(e) => { setMore(''); setEditing({ roomId: e.currentTarget.value }); }}><option value="">Set up another room…</option>{rest.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></div>}
    {editing && <ActivityEditor activity={editing} home={home} onClose={() => setEditing(null)} />}
  </>;
}
