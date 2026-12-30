// When someone rings, their door comes up from the bottom over whatever is on the screen. Closing it uncovers the same page again.
import { onPage } from './fit.js';
import { useEffect, useRef, useState } from 'preact/hooks';
import { BellRing, X } from 'lucide-preact';
import { locksOf } from '../../server/core/pages.js';
import { CameraDoors, CameraView } from './camera.jsx';
import { isDoorbell, isSubsystem } from './endpoints.js';
import { ItemGrid } from './page-items.jsx';

const PATIENCE = 45_000; // how long an untouched call stays after the ringing stops
const LEAVING = 300;

/** @param props.watching the camera activity on the screen, if any. When it already shows this door, nothing needs to come up. */
export function DoorCalls({ home, watching }) {
  const [calls, setCalls] = useState([]); // ids, the first one is showing
  const before = useRef({});
  const bells = home.devices.filter((d) => isDoorbell(d) && !d.hidden);
  const ringing = bells.filter((d) => d.online && d.state.visitor === true).map((d) => d.id);
  useEffect(() => {
    const showing = home.activities.find((a) => a.id === watching)?.deviceIds ?? [];
    const fresh = ringing.filter((id) => !before.current[id] && !showing.includes(id));
    before.current = Object.fromEntries(ringing.map((id) => [id, true]));
    if (fresh.length) setCalls((list) => [...list, ...fresh.filter((id) => !list.includes(id))]);
  }, [ringing.join()]);
  const d = bells.find((x) => x.id === calls[0]);
  // A door that was removed in the meantime makes way for the next one.
  useEffect(() => { if (calls.length && !d) setCalls((list) => list.slice(1)); }, [calls[0], !d]);
  const next = bells.find((x) => x.id === calls[1]);
  return d ? <DoorCall key={d.id} d={d} home={home} next={next} onClose={() => setCalls((list) => list.filter((id) => id !== d.id))} /> : null;
}

function DoorCall({ d, home, next, onClose }) {
  const box = useRef();
  const [leaving, setLeaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const [pulled, setPulled] = useState(0);
  const from = useRef(null);
  const ringing = d.state.visitor === true;
  useEffect(() => { const el = box.current; el.showModal(); return () => el.close(); }, []);
  useEffect(() => {
    if (!leaving) return undefined;
    const t = setTimeout(onClose, document.documentElement.classList.contains('still') ? 0 : LEAVING);
    return () => clearTimeout(t);
  }, [leaving]);
  useEffect(() => {
    if (touched || ringing) return undefined;
    const t = setTimeout(() => setLeaving(true), PATIENCE);
    return () => clearTimeout(t);
  }, [touched, ringing]);
  const close = () => setLeaving(true);
  // What the owner put on this door's page helps here too. Buttons that open another page would stay hidden behind this one.
  const items = home.activities.filter((a) => isSubsystem(home, a) && a.deviceIds.includes(d.id)).flatMap((a) => a.items ?? []).filter((i) => !['link', 'activity'].includes(i.type));
  // Someone is waiting, so its locks are here by themselves. Once the owner chose which ones are on the page, it's only those.
  const chosen = locksOf(home.devices, [d.id]).some((x) => items.some((i) => i.type === 'device' && i.show === 'lock' && i.deviceId === x.id));
  const letGo = (e) => { if (from.current === null) return; if (onPage(e.clientY - from.current) > 90) close(); else setPulled(0); from.current = null; };
  return <dialog ref={box} class={`door-call ${leaving ? 'is-leaving' : ''} ${pulled && !leaving ? 'is-pulled' : ''}`} aria-label={`Someone is at the door, ${d.name}`} style={pulled && !leaving ? { transform: `translateY(${pulled}px)` } : undefined}
    onCancel={(e) => { if (e.target !== box.current) return; e.preventDefault(); close(); }} onPointerDown={() => setTouched(true)} onKeyDown={() => setTouched(true)}>
    <div class="door-grip" aria-hidden="true" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); from.current = e.clientY; }}
      onPointerMove={(e) => { if (from.current !== null) setPulled(Math.max(0, onPage(e.clientY - from.current))); }} onPointerUp={letGo} onPointerCancel={letGo}><i /></div>
    <header><BellRing size={28} strokeWidth={1.5} class={ringing ? 'live-bell' : ''} aria-hidden="true" />
      <div><h2>{ringing ? 'Someone is at the door' : 'Someone rang'}</h2><p class="muted">{next ? `${d.name}. ${next.name} is next` : d.name}</p></div>
      <button type="button" class="round round-fill" aria-label="Close" onClick={close}><X size={22} aria-hidden="true" /></button></header>
    {d.online ? <CameraView d={d} fill /> : <p class="notice">{d.name} isn’t responding any more.</p>}
    {d.online && <CameraDoors d={d} home={home} locks={!chosen} onEnd={close} />}
    {items.length > 0 && <div class="page-buttons"><ItemGrid edit={{ items }} home={home} /></div>}
  </dialog>;
}
