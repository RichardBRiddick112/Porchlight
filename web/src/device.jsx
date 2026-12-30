import { useState } from 'preact/hooks';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronRight, ChevronUp, House, Lock, LockOpen, Minus, Pause, Play, Plus, Settings2, SkipBack, SkipForward, Square, Undo2, Volume1, Volume2, VolumeX } from 'lucide-preact';
import { zoneOf } from '../../server/core/equipment-zones.js';
import { isGarage } from '../../server/core/garage.js';
import { DoorSensor, GarageButtons, GaragePill } from './garage.jsx';
import { app, attempt, command } from './client.js';
import { MusicBox } from './music.jsx';
import { CameraDoors, CameraMove, CameraView, canMove } from './camera.jsx';
import { Button, Choice, Confirm, Field, KindIcon, Sheet, Slider, Switch } from './ui.jsx';
import { ConfigurationButton } from './configuration.jsx';
import { Daylight } from './natural-light.jsx';
import { cameraActivities, hasSecurity } from './endpoints.js';
import { NotesButton } from './notes.jsx';
import { aim, ARROWS, canPress, fromUnit, isOn, KEY_NAMES, KIND_NAMES, nearestStep, speedSteps, status, temp, toUnit } from './words.js';
import { ColorWheel, lightLook, WhiteWheel } from './wheel.jsx';

const glow = (d) => {
  const { color, colorMode, ct } = d.state;
  if (d.kind !== 'light') return undefined;
  if (colorMode === 'color' && color && color.s > 12) return `hsl(${color.h} ${40 + color.s * 0.55}% 60%)`;
  return ct > 4600 ? '#a9cdf0' : undefined;
};
const alarming = (d) => d.state.leak || d.state.smoke || d.state.outage || d.state.alarm;

const AskUnlock = ({ d, onClose }) => <Confirm title={`Unlock ${d.name}?`} text="Anyone at the door will be able to open it." yes="Unlock" danger={false} onYes={() => command(d, { locked: false })} onClose={onClose} />;

/** The one button on a device's tile. */
export function TileControl({ d }) {
  const [asking, setAsking] = useState(false);
  const go = (set) => command(d, set);
  if (!d.online) return null;
  if (d.kind === 'lock') return <><button type="button" class="pill" onClick={() => (d.state.locked ? setAsking(true) : go({ locked: true }))}>{d.state.locked ? 'Unlock' : 'Lock'}</button>
    {asking && <AskUnlock d={d} onClose={() => setAsking(false)} />}</>;
  if (isGarage(d)) return <GaragePill d={d} />;
  if (d.kind === 'cover') {
    const closed = d.state.position === 0;
    return <button type="button" class="pill" onClick={() => go({ move: closed ? 'open' : 'close' })}>{closed ? 'Open' : 'Close'}</button>;
  }
  if (d.kind === 'vacuum') return <button type="button" class="pill" onClick={() => go({ clean: isOn(d) ? 'dock' : 'start' })}>{isOn(d) ? 'Dock' : 'Clean'}</button>;
  if (d.kind === 'climate' && d.caps.includes('target')) return <span class="pill pill-static">{aim(d, app.home.home.units)}</span>;
  if (d.kind === 'switch' && !d.caps.includes('on') && d.meta.extraKeys?.length === 1) return <button type="button" class="pill" aria-label={`${d.meta.extraKeys[0].name} ${d.name}`} onClick={() => go({ key: d.meta.extraKeys[0].id })}>{d.meta.extraKeys[0].name}</button>;
  if (d.caps.includes('on')) return <Switch on={d.state.on} label={`${d.name} on or off`} onChange={(on) => go({ on })} />;
  if (d.caps.includes('playback')) {
    const playing = d.state.playback === 'playing';
    return <button type="button" class="round round-fill" aria-label={playing ? `Pause ${d.name}` : `Play ${d.name}`} onClick={() => go({ playback: playing ? 'pause' : 'play' })}>{playing ? <Pause size={20} /> : <Play size={20} />}</button>;
  }
  return null;
}

export function Tile({ device: d, onOpen }) {
  const on = d.online && isOn(d);
  const level = on && (d.caps.includes('brightness') ? d.state.brightness : d.caps.includes('speed') ? d.state.speed : null);
  return (
    <article class={`tile ${on ? 'is-on' : ''} ${d.online ? '' : 'is-lost'} ${alarming(d) ? 'is-alarm' : ''} kind-${d.kind}`} style={on ? { '--glow': glow(d) } : undefined}>
      <button type="button" class="tile-open" onClick={() => onOpen(d.id)} aria-label={`${d.name}, ${status(d, app.home.home)}. Open controls`}>
        <span class="disc"><KindIcon device={d} /></span>
        <span class="tile-text"><strong>{d.name}</strong><span>{status(d, app.home.home)}</span></span>
      </button>
      <TileControl d={d} />
      {level ? <span class="level" aria-hidden="true"><i style={{ width: `${level}%` }} /></span> : null}
    </article>
  );
}

/** The color wheels of a light, and the looks saved for it. */
function LightColor({ d, go }) {
  const both = d.caps.includes('color') && d.caps.includes('ct');
  const [tab, setTab] = useState(d.state.colorMode === 'white' || !d.caps.includes('color') ? 'white' : 'color');
  const color = d.state.color ?? { h: 35, s: 60 };
  const [min, max] = d.meta.ctRange ?? [2200, 6500];
  return <>
    {both && <Choice label="Light type" options={[{ value: 'white', name: 'White' }, { value: 'color', name: 'Color' }]} value={tab} onChange={setTab} />}
    {d.caps.includes('ct') && (!both || tab === 'white') && <WhiteWheel ct={d.state.ct ?? min} min={min} max={max} onChange={(ct) => go({ ct })} />}
    {d.caps.includes('color') && (!both || tab === 'color') && <ColorWheel color={color} onChange={(c) => go({ color: c })} />}
    {d.kind === 'light' && d.meta.extraKeys?.length > 0 && <details class="more-keys"><summary>Saved looks</summary><div class="chips">{d.meta.extraKeys.map((k) => <button type="button" key={k.id} onClick={() => go({ key: k.id })}>{k.name}</button>)}</div></details>}
  </>;
}

const LightControls = ({ d, go }) => <>
  {d.caps.includes('brightness') && <Slider label="Brightness" min={1} value={d.state.brightness ?? 100} onChange={(brightness) => go({ brightness })} />}
  <LightColor d={d} go={go} />
  <Daylight d={d} home={app.home} />
</>;

/** The one setting people change most, without opening the device: volume, brightness or fan speed. */
function QuickSetting({ d }) {
  const go = (set) => command(d, set);
  const has = (c) => d.caps.includes(c);
  if (has('volume')) return <Slider name={`Volume, ${d.name}`} label={d.state.muted ? 'Volume, muted' : 'Volume'} max={d.meta.maxVolume} show={d.meta.maxVolume ? (v) => String(Math.round(v)) : undefined} value={d.state.volume ?? 0} onChange={(volume) => go({ volume })} />;
  if ((d.kind === 'tv' && has('keys') && !d.meta.keys) || (d.kind !== 'media' && d.meta.keys && canPress(d, 'volumeUp', 'volumeDown'))) return <div class="quick-keys"><span>Volume</span>{[['volumeDown', 'Quieter', Volume1], ['volumeUp', 'Louder', Volume2], ['mute', 'Mute', VolumeX]].map(([key, name, I]) => <button type="button" key={key} class="round round-fill" aria-label={`${name}, ${d.name}`} disabled={!canPress(d, key)} onClick={() => go({ key })}><I size={20} aria-hidden="true" /></button>)}</div>;
  if (d.meta.scenes && d.meta.extraKeys.length > 1) return <div class="chips" role="group" aria-label={d.name}>{d.meta.extraKeys.map((k) => <button type="button" key={k.id} onClick={() => go({ key: k.id })}>{k.name}</button>)}</div>;
  if (d.kind === 'light' && has('brightness')) return <Slider name={`Brightness, ${d.name}`} label="Brightness" min={1} value={d.state.on ? d.state.brightness ?? 100 : 1} onChange={(brightness) => go({ brightness })} />;
  if (d.kind === 'fan' && has('speed')) return <Choice small label={`Speed, ${d.name}`} value={d.state.on && d.state.speed ? nearestStep(d.state.speed, d.meta.speeds).value : null} options={speedSteps(d.meta.speeds)} onChange={(speed) => go({ speed })} />;
  return null;
}

/** A device in a list, with its most used control unless it's `plain`. Its name opens everything else, if there's an `onOpen`. */
export function QuickRow({ device: d, plain, opens = 'Open controls', onOpen }) {
  const [coloring, setColoring] = useState(false);
  const on = d.online && isOn(d);
  const look = d.online && d.kind === 'light' && lightLook(d);
  const about = <><span class="disc"><KindIcon device={d} /></span><span><strong>{d.name}</strong><span class="muted">{status(d, app.home.home)}</span></span></>;
  return <li class={`quick ${on ? 'is-on' : ''}`} style={on ? { '--glow': glow(d) } : undefined}>
    <div class="quick-top">{onOpen ? <button type="button" class="list-main" onClick={() => onOpen(d.id)} aria-label={`${d.name}, ${status(d, app.home.home)}. ${opens}`}>{about}<ChevronRight size={20} aria-hidden="true" /></button> : <div class="list-main">{about}</div>}
      {!plain && look && <button type="button" class="light-look" aria-haspopup="dialog" aria-label={`Color of ${d.name}`} onClick={() => setColoring(true)}><i style={{ background: look }} /></button>}<TileControl d={d} /></div>
    {!plain && d.online && (on || !d.caps.includes('on')) && <QuickSetting d={d} />}
    {coloring && <Sheet title={d.name} sub="Color" onClose={() => setColoring(false)}><div class="controls"><LightColor d={d} go={(set) => command(d, set)} /></div></Sheet>}
  </li>;
}

/** Which other speakers play the same thing. */
export function Speakers({ d }) {
  const now = d.state.with ?? [];
  return <ul class="ticks">{d.meta.partners.map((p) => <li key={p.id}><label><input type="checkbox" checked={now.includes(p.id)} onChange={(e) => command(d, { with: e.currentTarget.checked ? [...now, p.id] : now.filter((x) => x !== p.id) })} /><span>{p.name}</span></label></li>)}</ul>;
}
export const together = (d) => (d.caps.includes('group') && d.meta.partners?.length > 0 ? d.meta.partners.filter((p) => d.state.with?.includes(p.id)) : null);

function MediaControls({ d, go }) {
  if (d.meta.keys && !d.caps.length && !d.meta.extraKeys?.length) return <p class="muted">It has no buttons yet. Add them in Settings, Rooms: open the adapter under Shared equipment and choose Buttons.</p>;
  const has = (c) => d.caps.includes(c);
  const playing = d.state.playback === 'playing';
  const mates = together(d);
  const key = (name, label, I) => <button type="button" class="key" aria-label={label} disabled={name in KEY_NAMES && !canPress(d, name)} onClick={() => go({ key: name })}><I size={22} aria-hidden="true" /></button>;
  return <>
    {d.meta.browse ? <MusicBox d={d} /> : (d.state.title || d.state.artist) && <p class="now-playing"><strong>{d.state.title}</strong><span>{d.state.artist}</span></p>}
    {d.meta.toggle && <div class="transport">{key('previous', 'Previous', SkipBack)}<button type="button" class="key key-main" aria-label="Play or pause" onClick={() => go({ key: 'playPause' })}><Play size={24} aria-hidden="true" /></button>{key('next', 'Next', SkipForward)}</div>}
    {has('playback') && <div class="transport">
      {has('skip') && <button type="button" class="key" aria-label="Previous" onClick={() => go({ playback: 'previous' })}><SkipBack size={22} /></button>}
      <button type="button" class="key key-main" aria-label={playing ? 'Pause' : 'Play'} onClick={() => go({ playback: playing ? 'pause' : 'play' })}>{playing ? <Pause size={26} /> : <Play size={26} />}</button>
      {has('skip') && <button type="button" class="key" aria-label="Next" onClick={() => go({ playback: 'next' })}><SkipForward size={22} /></button>}
    </div>}
    {has('volume') && <div class="with-button"><Slider label="Volume" max={d.meta.maxVolume} show={d.meta.maxVolume ? (v) => String(Math.round(v)) : undefined} value={d.state.volume ?? 0} onChange={(volume) => go({ volume })} />
      {has('mute') && <button type="button" class="round" aria-pressed={Boolean(d.state.muted)} aria-label={d.state.muted ? 'Turn sound back on' : 'Mute'} onClick={() => go({ muted: !d.state.muted })}>{d.state.muted ? <VolumeX size={22} /> : <Volume2 size={22} />}</button>}</div>}
    {has('source') && !d.meta.browse && d.meta.sources?.length > 0 && <Field label={d.meta.music ? 'Music' : d.kind === 'light' ? 'Scenes and effects' : d.meta.box && !d.meta.keys ? 'Apps' : d.kind === 'receiver' || d.meta.keys ? 'Input' : 'Apps and inputs'}>{(id) => (
      <select id={id} value={d.state.source ?? ''} onChange={(e) => e.currentTarget.value && go({ source: e.currentTarget.value })}>
        {!d.meta.sources.some((s) => s.id === d.state.source) && <option value="">Choose one</option>}
        {d.meta.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>)}</Field>}
    {mates && <details class="more-keys"><summary>{mates.length ? `Playing together with ${mates.map((p) => p.name).join(', ')}` : 'Play together with other speakers'}</summary><Speakers d={d} /></details>}
    {has('keys') && <div class="remote" role="group" aria-label="Remote control">
      {canPress(d, ...ARROWS) && <div class="dpad">{key('up', 'Up', ArrowUp)}{key('left', 'Left', ArrowLeft)}<button type="button" class="key key-ok" disabled={!canPress(d, 'select')} onClick={() => go({ key: 'select' })}>OK</button>{key('right', 'Right', ArrowRight)}{key('down', 'Down', ArrowDown)}</div>}
      <div class="remote-row">{canPress(d, 'back') && key('back', 'Back', Undo2)}{canPress(d, 'home') && key('home', 'Home', House)}{!has('volume') && <>{canPress(d, 'volumeDown') && key('volumeDown', 'Quieter', Volume1)}{canPress(d, 'volumeUp') && key('volumeUp', 'Louder', Volume2)}{canPress(d, 'mute') && (d.meta.keys || !d.meta.box) && key('mute', 'Mute', VolumeX)}</>}</div>
      {d.meta.keys && canPress(d, 'channelUp', 'channelDown') && <div class="remote-row">{canPress(d, 'channelDown') && <button type="button" class="key-pill" onClick={() => go({ key: 'channelDown' })}><ChevronDown size={18} aria-hidden="true" />Channel down</button>}{canPress(d, 'channelUp') && <button type="button" class="key-pill" onClick={() => go({ key: 'channelUp' })}><ChevronUp size={18} aria-hidden="true" />Channel up</button>}</div>}
    </div>}
    {d.kind === 'light' && d.meta.extraKeys?.length > 0 && <details class="more-keys"><summary>More buttons</summary><div class="chips">{d.meta.extraKeys.map((k) => <button type="button" key={k.id} onClick={() => go({ key: k.id })}>{k.name}</button>)}</div></details>}
  </>;
}

function Dial({ label, value, units, onChange }) {
  const nudge = (by) => onChange(fromUnit(toUnit(value ?? 20, units) + by, units));
  const step = units === 'F' ? 1 : 0.5;
  const what = label === 'Set to' ? '' : `, ${label.toLowerCase()}`;
  return <div class="dial"><button type="button" class="round round-fill" aria-label={`Cooler${what}`} onClick={() => nudge(-step)}><Minus /></button>
    <p><strong>{value == null ? '…' : temp(value, units)}</strong><span>{label}</span></p>
    <button type="button" class="round round-fill" aria-label={`Warmer${what}`} onClick={() => nudge(step)}><Plus /></button></div>;
}

/** A thermostat's own buttons, such as Home, Sleep and Away. The one in effect is lit. */
function ClimateKeys({ d, go }) {
  const keys = d.meta.extraKeys ?? [];
  const active = d.state.active ?? [];
  const groups = [...new Set(keys.map((k) => k.group).filter(Boolean))];
  return <>
    {groups.map((g) => { const list = keys.filter((k) => k.group === g); return <div class="key-group" key={g}><span class="muted">{g}</span><Choice label={g} value={list.find((k) => active.includes(k.id))?.id} options={list.map((k) => ({ value: k.id, name: k.name }))} onChange={(key) => go({ key })} /></div>; })}
    {keys.filter((k) => !k.group).map((k) => <Button key={k.id} onClick={() => go({ key: k.id })}>{k.name}</Button>)}
  </>;
}

function Controls({ d, home }) {
  const go = (set) => command(d, set);
  const has = (c) => d.caps.includes(c);
  const s = d.state;
  const { units } = home.home;
  const [asking, setAsking] = useState(false);
  const both = has('range') && s.mode === 'auto';
  return <div class="controls">
    {has('on') && <div class="row-line big-power"><span>{s.on ? 'On' : 'Off'}</span><Switch on={s.on} label={`${d.name} on or off`} onChange={(on) => go({ on })} /></div>}
    {(has('brightness') || has('color') || has('ct')) && <LightControls d={d} go={go} />}
    {has('speed') && <Choice label="Fan speed" value={s.on ? nearestStep(s.speed ?? 0, d.meta.speeds).value : null} options={speedSteps(d.meta.speeds)} onChange={(speed) => go({ speed })} />}
    {(['tv', 'media', 'receiver'].includes(d.kind) || has('playback')) && <MediaControls d={d} go={go} />}
    {isGarage(d) && <GarageButtons d={d} />}
    {d.kind === 'switch' && !d.caps.length && s.value !== undefined && <p class="reading">{status(d, home.home)}</p>}
    {d.kind === 'switch' && s.active ? <Choice label={d.name} value={s.active[0]} options={d.meta.extraKeys.map((k) => ({ value: k.id, name: k.name }))} onChange={(key) => go({ key })} /> : d.kind === 'switch' && !isGarage(d) && d.meta.extraKeys?.map((k, i, all) => <Button key={k.id} tone={all.length > 1 ? 'plain' : 'primary'} onClick={() => go({ key: k.id })}>{k.name}</Button>)}
    {has('coverMove') && !isGarage(d) && <div class="three"><Button icon={ChevronUp} onClick={() => go({ move: 'open' })}>Open</Button><Button icon={Square} onClick={() => go({ move: 'stop' })}>Stop</Button><Button icon={ChevronDown} onClick={() => go({ move: 'close' })}>Close</Button></div>}
    {has('clean') && <><p class="reading">{status(d, home.home)}</p><div class="three"><Button icon={Play} onClick={() => go({ clean: 'start' })}>Clean</Button><Button icon={Pause} disabled={s.cleaning !== 'cleaning'} onClick={() => go({ clean: 'pause' })}>Pause</Button><Button icon={House} onClick={() => go({ clean: 'dock' })}>Dock</Button></div></>}
    {has('position') && !isGarage(d) && <Slider label="How far open" value={s.position ?? 0} onChange={(position) => go({ position })} />}
    {both ? <div class="dials"><Dial label="Heat to" value={s.heatTo} units={units} onChange={(heatTo) => go({ heatTo })} /><Dial label="Cool to" value={s.coolTo} units={units} onChange={(coolTo) => go({ coolTo })} /></div>
      : has('target') && !(has('range') && s.mode === 'off') && <Dial label="Set to" value={s.target} units={units} onChange={(target) => go({ target })} />}
    {has('mode') && <Choice label="Mode" value={s.mode} options={d.meta.modes.map((m) => ({ value: m, name: m.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) }))} onChange={(mode) => go({ mode })} />}
    {['climate', 'vacuum'].includes(d.kind) && <ClimateKeys d={d} go={go} />}
    {has('locked') && <Button tone={s.locked ? 'plain' : 'primary'} icon={s.locked ? LockOpen : Lock} onClick={() => (s.locked ? setAsking(true) : go({ locked: true }))}>{s.locked ? 'Unlock the door' : 'Lock the door'}</Button>}
    {d.kind === 'camera' && d.online && <><CameraView d={d} />{canMove(d) && <CameraMove d={d} />}<CameraDoors d={d} home={home} />{d.meta.deaf && <p class="muted">{d.meta.deaf}</p>}</>}
    {!d.caps.length && d.kind !== 'camera' && !(s.alarm === false && !s.text) && <p class="reading">{status(d, home.home)}</p>}
    {s.battery !== undefined && <p class={`muted ${s.battery < 20 ? 'warn' : ''}`}>Battery {Math.round(s.battery)}%{s.battery >= 20 ? '' : d.meta.charges || d.kind === 'vacuum' ? '. Time to charge it.' : '. Time to change it soon.'}</p>}
    {asking && <AskUnlock d={d} onClose={() => setAsking(false)} />}
  </div>;
}

/** Which rooms can use something they share. Null is every room. */
export function RoomAccess({ home, rooms, onChange }) {
  const flip = (id) => onChange(rooms.includes(id) ? rooms.filter((r) => r !== id) : [...rooms, id]);
  return <div class="room-access"><p class="label">Which rooms can use it?</p>
    <Choice label="Which rooms can use it?" value={rooms ? 'some' : 'all'} options={[{ value: 'all', name: 'Every room' }, { value: 'some', name: 'Only some' }]} onChange={(v) => onChange(v === 'all' ? null : rooms ?? [])} />
    {rooms && <ul class="ticks zone-rooms">{home.rooms.map((r) => <li key={r.id}><label><input type="checkbox" checked={rooms.includes(r.id)} onChange={() => flip(r.id)} /><span>{r.name}</span></label></li>)}</ul>}</div>;
}

/** Only that choice, for going through a list of devices one by one. */
export function RoomAccessSheet({ d, home, onClose }) {
  const [rooms, setRooms] = useState(d.rooms ?? null);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('device.update', { id: d.id, ...(d.roomId ? { roomId: null } : {}), rooms }, 'Saved');
    setBusy(false);
    if (ok) onClose();
  };
  return <Sheet title={d.name} sub="Shared equipment" onClose={onClose}><form onSubmit={save}><RoomAccess home={home} rooms={rooms} onChange={setRooms} /><div class="form-end"><Button type="submit" tone="primary" busy={busy} disabled={rooms?.length === 0}>Save</Button></div></form></Sheet>;
}

const NEW = 'new'; // the home has no activity for security cameras yet
/** The activities this camera could be on, as [id, name, line below it, whether it's there now]. Every camera can be on each of them, a doorbell too. */
function placesFor(home, d) {
  const all = cameraActivities(home);
  const twin = (a) => all.some((x) => x !== a && x.name === a.name);
  const list = all.map((a) => { const room = home.rooms.find((r) => r.id === a.roomId)?.name; return [a.id, twin(a) ? `${a.name}, ${room}` : a.name, `Activity in ${room}`, a.deviceIds.includes(d.id)]; });
  return hasSecurity(home) ? list : [...list, [NEW, 'Security camera', 'A new activity, with a button at the bottom.', false]];
}
const showOn = (d, id, on, done) => attempt('activity.camera', { deviceId: d.id, on, ...(id !== NEW && { id }) }, done);

/** Where a camera can be seen, saved with every tick. For right after connecting it. */
export function CameraPlaces({ d, home }) {
  const [busy, setBusy] = useState(false);
  const change = (save) => async (e) => { const box = e.currentTarget; const on = box.checked; setBusy(true); if (await save(on) === undefined) box.checked = !on; setBusy(false); };
  const row = (key, name, line, on, save) => <li key={key}><label><input type="checkbox" checked={on} disabled={busy} onChange={change(save)} /><span>{name}<span class="muted">{line}</span></span></label></li>;
  return <fieldset class="bare camera-places"><legend>Where should {d.name} show?</legend><ul class="ticks">
    {row('security', 'Security page', 'Behind the Security button at the bottom.', !d.offSecurity, (on) => attempt('device.update', { id: d.id, offSecurity: !on }, 'Saved'))}
    {placesFor(home, d).map(([id, name, line, on]) => row(id, name, line, on, (next) => showOn(d, id, next, 'Saved')))}</ul></fieldset>;
}

const SHARED = 'shared:'; // in the list of rooms, followed by the equipment zone if there is one
export function DeviceSettings({ d, home, onDone }) {
  const [name, setName] = useState(d.name);
  const [roomId, setRoom] = useState(d.roomId ?? (d.shared ? SHARED + (zoneOf(home, d)?.id ?? '') : ''));
  const shared = roomId.startsWith(SHARED);
  const zone = shared ? home.equipmentZones.find((z) => SHARED + z.id === roomId) : null;
  const conn = home.connections.find((c) => c.id === d.connId);
  const [rooms, setRooms] = useState(d.rooms ?? null);
  // Part of a shared box, so without a room of its own it's shared as well.
  const forRooms = shared || (!roomId && conn?.shared);
  const place = { roomId: shared ? null : roomId || null, shared, zoneId: zone?.id ?? null, ...(forRooms && { rooms }) };
  const [kind, setKind] = useState(d.kind);
  const [keepOn, setKeep] = useState(d.keepOn);
  const [hidden, setHidden] = useState(d.hidden);
  const [section, setSection] = useState(d.section ?? (d.kind === 'cover' ? 'shades' : 'lights'));
  const [inBar, setInBar] = useState(Boolean(d.inBar));
  const [onRoom, setOnRoom] = useState(!d.offRoom);
  const [onSecurity, setOnSecurity] = useState(!d.offSecurity);
  const places = d.kind === 'camera' ? placesFor(home, d) : [];
  const [ticked, setTicked] = useState({}); // activity id -> whether this camera should be on it
  // A load of shared equipment, such as a Lutron dimmer, can turn out to be something else.
  const added = conn?.parts?.kinds && conn.added.find((p) => p.id === d.nativeId);
  const [load, setLoad] = useState(added?.kind);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    // The kind goes first, because choosing it also resets what "everything off" does.
    let ok = (load === added?.kind || await attempt('part.save', { id: conn.id, parts: [{ id: d.nativeId, name, kind: load, roomId: place.roomId }] })) && (kind === d.kind || await attempt('device.update', { id: d.id, kind })) && await attempt('device.update', { id: d.id, name, ...place, hidden, keepOn, inBar, offRoom: !onRoom, ...(d.kind === 'camera' && { offSecurity: !onSecurity }), ...(['light', 'cover'].includes(kind) ? { section } : {}) }, 'Saved');
    for (const [id, , , was] of places) if (ok && (ticked[id] ?? was) !== was) ok = await showOn(d, id, ticked[id]) !== undefined;
    setBusy(false);
    if (ok) onDone();
  };
  return <form onSubmit={save}>
    <Field label="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} required />
    <Field label="Room">{(id) => <select id={id} value={roomId} onChange={(e) => setRoom(e.currentTarget.value)}><option value="">{conn?.shared ? `Shared with ${conn.name}` : 'No room yet'}</option><option value={SHARED}>Shared by rooms</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}{home.equipmentZones.length > 0 && <optgroup label="Equipment zones">{home.equipmentZones.map((z) => <option key={z.id} value={SHARED + z.id}>{z.name}</option>)}</optgroup>}</select>}</Field>
    {forRooms && <RoomAccess home={home} rooms={rooms} onChange={setRooms} />}
    {added && <Field label="What is it?">{(id) => <select id={id} value={load} onChange={(e) => setLoad(e.currentTarget.value)}>{conn.parts.kinds.map((k) => <option key={k.value} value={k.value}>{k.name}</option>)}</select>}</Field>}
    {d.kind === 'cover' && !d.meta.garage && <Field label="What does it open?" help="A garage door is listed under Security, asks before it opens, and stays out of “all shades”.">{(id) => (
      <select id={id} value={section} onChange={(e) => setSection(e.currentTarget.value)}><option value="shades">Blinds, shades or a screen</option><option value="garage">A garage door or gate</option></select>)}</Field>}
    {isGarage(d) && <DoorSensor d={d} home={home} />}
    {d.factoryKind === 'switch' && !d.meta.garage && !d.meta.scenes && <Field label="What does it control?" help="This picks the right icon and decides which “all lights” buttons include it.">{(id) => (
      <select id={id} value={kind} onChange={(e) => { setKind(e.currentTarget.value); setKeep(e.currentTarget.value === 'switch'); }}><option value="switch">Something else</option><option value="light">A light or lamp</option><option value="fan">A fan</option><option value="media">A speaker or TV</option></select>)}</Field>}
    {d.caps.includes('on') && d.kind !== 'light' && <div class="row-line"><div><strong>Leave alone when turning everything off</strong><p class="help">Good for fridges, routers and anything that must keep running.</p></div><Switch on={keepOn} label="Leave alone when turning everything off" onChange={setKeep} /></div>}
    {kind === 'light' && (d.section === 'fans' || home.devices.some((x) => x.kind === 'fan')) && <Field label="Show this light under" help="For the light on a ceiling fan. Under Fans, it isn’t switched by the “all lights” buttons.">{(id) => (
      <select id={id} value={section} onChange={(e) => setSection(e.currentTarget.value)}><option value="lights">Lighting</option><option value="fans">Fans</option></select>)}</Field>}
    <ul class="ticks">{place.roomId && <li><label><input type="checkbox" checked={onRoom && !hidden} disabled={hidden} onChange={(e) => setOnRoom(e.currentTarget.checked)} /><span>Show on its room’s page</span></label></li>}<li><label><input type="checkbox" checked={inBar && !hidden} disabled={hidden} onChange={(e) => setInBar(e.currentTarget.checked)} /><span>Show on the bottom bar<span class="muted">Gives it a button of its own that opens its controls.</span></span></label></li>
      {d.kind === 'camera' && <li><label><input type="checkbox" checked={onSecurity && !hidden} disabled={hidden} onChange={(e) => setOnSecurity(e.currentTarget.checked)} /><span>Show on the Security page<span class="muted">Behind the Security button at the bottom.</span></span></label></li>}
      {places.map(([id, name, line, was]) => <li key={id}><label><input type="checkbox" checked={(ticked[id] ?? was) && !hidden} disabled={hidden} onChange={(e) => setTicked({ ...ticked, [id]: e.currentTarget.checked })} /><span>Show in {name}<span class="muted">{line}</span></span></label></li>)}</ul>
    <div class="row-line"><div><strong>Hide this device everywhere</strong><p class="help">You can still find it in Settings, under Devices.</p></div><Switch on={hidden} label="Hide this device" onChange={setHidden} /></div>
    <div class="form-end"><Button type="submit" tone="primary" busy={busy}>Save</Button></div>
  </form>;
}

export function DeviceSheet({ id, home, plain, onClose }) {
  const [editing, setEditing] = useState(false);
  const d = home.devices.find((x) => x.id === id);
  if (!d) return null;
  const room = home.rooms.find((r) => r.id === d.roomId)?.name;
  const conn = home.connections.find((c) => c.id === d.connId);
  return (
    <Sheet title={d.name} sub={editing ? 'Change how this device appears' : [room, status(d, home.home)].filter(Boolean).join(', ')} onClose={onClose}
      footer={!plain && !editing && home.user.role === 'owner' && <>{conn && <><NotesButton type={conn.type} tone="quiet" /><ConfigurationButton c={conn} tone="quiet" /></>}<Button icon={Settings2} onClick={() => setEditing(true)}>Name and room</Button></>}>
      {editing ? <DeviceSettings d={d} home={home} onDone={() => setEditing(false)} /> : <>
        {!d.online && <p class="notice">{conn?.message || `${d.name} isn't responding. Check that it has power.`}</p>}
        <fieldset class="bare" disabled={!d.online}><Controls d={d} home={home} /></fieldset>
        <p class="fine">{d.meta.box ? 'Streaming box' : d.meta.hdmi ? 'HDMI switch' : KIND_NAMES[['alarm', 'button'].includes(d.meta.icon) ? d.meta.icon : isGarage(d) ? 'garage' : d.meta.scenes ? 'scenes' : d.kind]}{d.model && `, ${d.model}`}</p>
      </>}
    </Sheet>
  );
}
