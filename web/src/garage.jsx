// Garage doors: whether they're open, and the buttons that move them.
import { useEffect, useState } from 'preact/hooks';
import { ChevronDown, ChevronUp, Square, Warehouse } from 'lucide-preact';
import { saysOpen } from '../../server/core/garage.js';
import { attempt, command } from './client.js';
import { Button, Confirm, Field } from './ui.jsx';
import { status } from './words.js';

const oneButton = (d) => !d.caps.includes('coverMove');
/** Whether a door is open, or undefined when nothing can tell. A sensor on the door knows it for one that can't say so itself. */
export function doorOpen(d, sensor) {
  if (d.state.position != null) return d.state.position > 0;
  return sensor?.online && sensor.state.contact != null ? !sensor.state.contact : undefined;
}

const press = (d) => command(d, { key: d.meta.extraKeys[0].id });
function AskFirst({ d, onYes, onClose }) {
  return oneButton(d) ? <Confirm title={`Press the button of ${d.name}?`} text="The door opens, stops or closes. Make sure nobody is in the way." yes="Press" danger={false} onYes={onYes} onClose={onClose} />
    : <Confirm title={`Open ${d.name}?`} text="Anyone outside will be able to come in." yes="Open" danger={false} onYes={onYes} onClose={onClose} />;
}

/** The one button a door has on its tile. */
export function GaragePill({ d }) {
  const [asking, setAsking] = useState(false);
  const one = oneButton(d);
  const closed = d.state.position === 0;
  return <><button type="button" class="pill" onClick={() => (one || closed ? setAsking(true) : command(d, { move: 'close' }))}>{one ? 'Press' : closed ? 'Open' : 'Close'}</button>
    {asking && <AskFirst d={d} onYes={() => (one ? press(d) : command(d, { move: 'open' }))} onClose={() => setAsking(false)} />}</>;
}

/** @param props.sensor a door sensor that tells whether this door is open @param props.onMove hears which way it was sent */
export function GarageButtons({ d, sensor, onMove = () => {} }) {
  const [asking, setAsking] = useState(false);
  const go = async (move) => { onMove(move); if (!await command(d, { move })) onMove(''); };
  const open = doorOpen(d, sensor);
  return <>
    {oneButton(d) ? <Button tone="primary" onClick={() => setAsking(true)}>Open or close</Button>
      : <div class="three"><Button tone={open === false ? 'primary' : 'plain'} icon={ChevronUp} onClick={() => setAsking(true)}>Open</Button><Button icon={Square} onClick={() => go('stop')}>Stop</Button><Button tone={open ? 'primary' : 'plain'} icon={ChevronDown} onClick={() => go('close')}>Close</Button></div>}
    {asking && <AskFirst d={d} onYes={() => (oneButton(d) ? press(d) : go('open'))} onClose={() => setAsking(false)} />}
  </>;
}

/** Which sensor tells if a garage door is open. It's part of the door, so every page, tile and the Security list follow it. Saved right away. */
export function DoorSensor({ d, home }) {
  const linked = home.devices.find((s) => s.id === d.sensor);
  const usable = home.devices.filter((s) => saysOpen(s) || s === linked);
  const change = (patch) => attempt('device.update', { id: d.id, ...patch }, 'Saved');
  const own = d.caps.includes('coverMove') && !d.sensor && d.state.position != null;
  const place = (s) => home.rooms.find((r) => r.id === s.roomId)?.name;
  const group = (label, is) => { const some = usable.filter(is); return some.length > 0 && <optgroup label={label}>{some.map((s) => <option key={s.id} value={s.id}>{[s.name, place(s)].filter(Boolean).join(', ')}</option>)}</optgroup>; };
  const open = doorOpen(d);
  const help = linked ? (open === undefined ? `${linked.name} isn’t responding, so the app can’t see if the door is open.` : `Right now it says the door is ${open ? 'open' : 'closed'}. Open the door once to check that this changes.`)
    : usable.length ? 'Any brand works: a door sensor, an alarm zone, or an input that’s on or off.' : 'Connect a sensor or alarm zone under Settings, Devices first. Then you can choose it here.';
  return <div class="door-sensor"><Field label={`What tells if ${d.name} is open?`} help={help}>{(id) => <select id={id} value={linked?.id ?? ''} onChange={(e) => change({ sensor: e.currentTarget.value || null })}>
    <option value="">{own ? 'The door itself' : 'No sensor'}</option>{group('Sensors and alarm zones', (s) => s.kind === 'sensor')}{group('On or off', (s) => s.kind !== 'sensor')}</select>}</Field>
    {linked && <ul class="ticks"><li><label><input type="checkbox" checked={Boolean(linked.opposite || d.reverse)} onChange={(e) => change({ opposite: e.currentTarget.checked })} /><span>It’s wired the other way around<span class="muted">Tick this if the app says open while the door is closed.</span></span></label></li></ul>}</div>;
}

function Door({ d, sensor, home }) {
  const [moving, setMoving] = useState('');
  const open = doorOpen(d, sensor);
  const there = d.state.position != null ? d.state.position === (moving === 'open' ? 100 : 0) : open === (moving === 'open');
  // A door takes a while, and what it says is only right once it's there.
  useEffect(() => { if (moving && there) setMoving(''); }, [moving, there]);
  useEffect(() => { if (!moving) return undefined; const t = setTimeout(() => setMoving(''), 30_000); return () => clearTimeout(t); }, [moving]);
  const line = !d.online ? 'Not responding' : moving && open !== undefined ? (moving === 'open' ? 'Opening…' : 'Closing…') : open === undefined ? (d.sensor ? 'The door sensor isn’t responding' : 'The app can’t see if it’s open') : d.state.position != null ? status(d, home.home) : open ? 'Open' : 'Closed';
  return <article class={`garage-door ${d.online && open ? 'is-open' : ''}`}>
    <span class="disc"><Warehouse aria-hidden="true" strokeWidth={1.4} /></span>
    <div><h2>{d.name}</h2><p role="status">{line}</p></div>
    <fieldset class="bare" disabled={!d.online}><GarageButtons d={d} sensor={sensor} onMove={(m) => setMoving(m === 'stop' ? '' : m)} /></fieldset>
  </article>;
}

/** The doors of an activity. With a camera above them they take as little room as they can. */
export function GarageDoors({ home, devices, doors, slim }) {
  const sensors = devices.filter((d) => d.kind === 'sensor');
  // With one door and one sensor there's no doubt that they belong together.
  const mine = doors.length === 1 && sensors.length === 1 && !doors[0].sensor && doors[0].state.position == null ? sensors[0] : undefined;
  const others = sensors.filter((s) => s !== mine && !doors.some((d) => d.sensor === s.id));
  return <section class={`card zone-remote garage ${slim ? 'is-slim' : ''} ${doors.length === 1 && !slim ? 'is-one' : ''}`} aria-label="Garage doors">
    <div class="garage-doors">{doors.map((d) => <Door key={d.id} d={d} sensor={mine} home={home} />)}</div>
    {others.length > 0 && <p class="muted">{others.map((s) => `${s.name}: ${status(s, home.home).toLowerCase()}`).join(', ')}</p>}
  </section>;
}
