// Garage doors: whether they're open, and the buttons that move them.
import { useEffect, useState } from 'preact/hooks';
import { ChevronDown, ChevronUp, Square, Warehouse } from 'lucide-preact';
import { command } from './client.js';
import { Button, Confirm } from './ui.jsx';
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

function Door({ d, sensor, home }) {
  const [moving, setMoving] = useState('');
  const open = doorOpen(d, sensor);
  const there = d.state.position != null ? d.state.position === (moving === 'open' ? 100 : 0) : open === (moving === 'open');
  // A door takes a while, and what it says is only right once it's there.
  useEffect(() => { if (moving && there) setMoving(''); }, [moving, there]);
  useEffect(() => { if (!moving) return undefined; const t = setTimeout(() => setMoving(''), 30_000); return () => clearTimeout(t); }, [moving]);
  const line = !d.online ? 'Not responding' : moving && open !== undefined ? (moving === 'open' ? 'Opening…' : 'Closing…') : open === undefined ? 'The app can’t see if it’s open' : d.state.position != null ? status(d, home.home) : open ? 'Open' : 'Closed';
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
  const mine = doors.length === 1 && sensors.length === 1 && doors[0].state.position == null ? sensors[0] : undefined;
  const others = sensors.filter((s) => s !== mine);
  return <section class={`card zone-remote garage ${slim ? 'is-slim' : ''} ${doors.length === 1 && !slim ? 'is-one' : ''}`} aria-label="Garage doors">
    <div class="garage-doors">{doors.map((d) => <Door key={d.id} d={d} sensor={mine} home={home} />)}</div>
    {others.length > 0 && <p class="muted">{others.map((s) => `${s.name}: ${status(s, home.home).toLowerCase()}`).join(', ')}</p>}
  </section>;
}
