// Shared equipment: one box that serves several rooms, such as a receiver with zones or a lighting system like RadioRA 2.
// It's listed above the rooms in Settings, by equipment zone (core/equipment-zones.js) for homes that have those. Its zones or loads are added on its own page, and each one gets a room.
import { useEffect, useState } from 'preact/hooks';
import { Boxes, ChevronRight, Grid3x3, LayoutGrid, Lightbulb, Plus, RadioReceiver, RefreshCw, Settings2, Trash2 } from 'lucide-preact';
import { zoneOf } from '../../server/core/equipment-zones.js';
import { attempt, rpc } from './client.js';
import { ConfigurationButton } from './configuration.jsx';
import { DeviceSheet, RoomAccessSheet } from './device.jsx';
import { devicePage } from './device-page.jsx';
import { NotesButton } from './notes.jsx';
import { behind, RelaySettings, RemoteButtons, RemoteSettings } from './remote.jsx';
import { goTo } from './route.js';
import { Button, Confirm, Empty, Field, KindIcon, PageHead, Sheet } from './ui.jsx';
import { listedAs, placeName, servesWords, status } from './words.js';

const partsOf = (home, c) => home.devices.filter((d) => d.connId === c.id);
const wordFor = (c) => c.parts?.word ?? 'device';
const count = (n, word) => (n === 1 ? `1 ${word}` : `${n} ${word}s`);
const page = (c) => `#/settings/equipment-${c.id}`;
export const isShared = (home, d) => Boolean(home.connections.find((c) => c.id === d.connId)?.shared);
/** Worth offering as shared equipment: it has zones or loads to add, or already brought several devices. */
const canShare = (home, c) => Boolean(c.parts) || partsOf(home, c).length > 1;

function EquipmentIcon({ home, c }) {
  const kinds = partsOf(home, c).map((d) => d.kind);
  const I = c.parts?.word === 'load' || (kinds.length && kinds.every((k) => k === 'light')) ? Lightbulb : kinds.includes('receiver') ? RadioReceiver : Boxes;
  return <I size={22} aria-hidden="true" />;
}

function summary(home, c) {
  const parts = partsOf(home, c);
  const rooms = new Set(parts.flatMap((d) => d.roomId ?? d.rooms ?? [])).size;
  const homeless = parts.filter((d) => !d.roomId && !d.rooms).length;
  if (c.status === 'error') return 'Not working';
  if (!parts.length) return `No ${wordFor(c)}s added yet`;
  return [count(parts.length, wordFor(c)), rooms ? `in ${count(rooms, 'room')}` : ''].filter(Boolean).join(' ') + (homeless ? `, ${homeless} for every room` : '');
}

/** One line for each piece of equipment, and for each device that rooms share. */
export const EquipmentList = ({ home, connections, devices = [], onRooms }) => <ul class="list shared-list">{connections.map((c) => <li key={c.id}>
  <a class="list-main" href={page(c)}><span class="disc"><EquipmentIcon home={home} c={c} /></span><span><strong>{c.name}</strong><span class="muted">{summary(home, c)}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>)}
  {devices.map((d) => <li key={d.id}><a class="list-main" href={devicePage(d)}><span class="disc"><KindIcon device={d} /></span><span><strong>{d.name}</strong><span class="muted">{[servesWords(home, d), d.hidden ? 'hidden' : !d.online && 'not responding'].filter(Boolean).join(', ')}</span></span>{!onRooms && <ChevronRight size={20} aria-hidden="true" />}</a>{onRooms && <Button icon={LayoutGrid} aria-label={`Rooms for ${d.name}`} onClick={() => onRooms(d)}>Rooms</Button>}</li>)}</ul>;

/** What's shared, by equipment zone. What has no zone comes last, and is left out when there's nothing. */
export function groupsOf(home) {
  const box = (d) => home.connections.find((c) => c.id === d.connId && c.shared);
  // A part of a box is listed with the box, unless someone put it somewhere else.
  const alone = home.devices.filter((d) => d.shared && !(box(d) && (box(d).zoneId ?? null) === (d.zoneId ?? null))).sort((a, b) => a.name.localeCompare(b.name));
  const group = (zone) => ({ zone, connections: home.connections.filter((c) => c.shared && (c.zoneId ?? null) === (zone?.id ?? null)), devices: alone.filter((d) => zoneOf(home, d) === zone) });
  const rest = group(null);
  return [...home.equipmentZones.map(group), ...(rest.connections.length || rest.devices.length ? [rest] : [])];
}
export const EquipmentGroup = ({ home, group: g, onRooms }) => (g.connections.length || g.devices.length ? <EquipmentList home={home} connections={g.connections} devices={g.devices} onRooms={onRooms} /> : <p class="muted">Nothing in it yet.</p>);

/** An equipment zone: its name and what's in it. */
function ZoneSheet({ zone, home, onClose }) {
  const [name, setName] = useState(zone.name ?? '');
  const [inside, setInside] = useState(() => new Set([...home.connections.filter((c) => zone.id && c.shared && c.zoneId === zone.id), ...home.devices.filter((d) => zone.id && d.shared && d.zoneId === zone.id)].map((x) => x.id)));
  const [started] = useState(inside);
  const [deleting, setDeleting] = useState(false);
  const [busy, setBusy] = useState(false);
  const flip = (id) => { const next = new Set(inside); if (next.has(id)) next.delete(id); else next.add(id); setInside(next); };
  // A box with zones or loads goes in as a whole. Its parts keep their rooms.
  const boxes = home.connections.filter((c) => c.shared || c.parts);
  const single = home.devices.filter((d) => started.has(d.id) || (!d.hidden && !boxes.some((c) => c.id === d.connId)));
  const placeOf = (x) => { const z = home.equipmentZones.find((y) => y.id === x.zoneId); return z && z.id !== zone.id ? `Now in ${z.name}` : ''; };
  // Steady while ticking: what's in it now, then what rooms share already, then the rest.
  const things = [
    ...boxes.map((c) => ({ id: c.id, name: c.name, about: placeOf(c) || summary(home, c), icon: <EquipmentIcon home={home} c={c} />, rank: c.shared ? 1 : 2 })),
    ...single.map((d) => ({ id: d.id, name: d.name, about: d.shared && d.zoneId === zone.id && zone.id ? 'In this zone' : d.roomId || d.shared ? `Now in ${placeName(home, d)}`.replace('Now in Shared', 'Shared') : placeName(home, d), icon: <KindIcon device={d} />, rank: d.shared ? 1 : 2 })),
  ].sort((a, b) => (started.has(a.id) ? 0 : a.rank) - (started.has(b.id) ? 0 : b.rank) || a.name.localeCompare(b.name));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('equipmentZone.save', { id: zone.id, name, connIds: boxes.filter((c) => inside.has(c.id)).map((c) => c.id), deviceIds: single.filter((d) => inside.has(d.id)).map((d) => d.id) }, 'Equipment zone saved');
    setBusy(false);
    if (ok) onClose();
  };
  return <Sheet wide title={zone.id ? zone.name : 'New equipment zone'} sub="A place with equipment that several rooms use" onClose={onClose}><form onSubmit={save}>
    <Field label="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={30} placeholder="Media closet" required />
    <p class="label">What’s in it?</p>
    {things.length ? <ul class="ticks">{things.map((t) => <li key={t.id}><label><input type="checkbox" checked={inside.has(t.id)} onChange={() => flip(t.id)} />{t.icon}<span>{t.name}<span class="muted">{t.about}</span></span></label></li>)}</ul> : <p class="muted">You haven’t added any devices yet. <a href="#/add">Add one</a></p>}
    <p class="help">A device you tick leaves its room and is shared instead. After saving, choose Rooms next to it if only some rooms should use it. The zones or loads of a bigger box keep their rooms. What you untick stays shared.</p>
    <div class="form-end">{zone.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy}>Save zone</Button></div></form>
    {deleting && <Confirm title={`Delete ${zone.name}?`} text="Its equipment stays connected, and the same rooms can use it." yes="Delete zone" onYes={async () => { if (await attempt('equipmentZone.delete', { id: zone.id }, 'Equipment zone deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

/** The part above the rooms in Settings. */
export function SharedEquipment({ home }) {
  const [adding, setAdding] = useState(false);
  const [zone, setZone] = useState(null);
  const [choosing, setChoosing] = useState(null);
  const groups = groupsOf(home);
  const others = home.connections.filter((c) => !c.shared && canShare(home, c));
  return <section class="shared">
    <div class="row-line"><h2>Shared equipment</h2><Button icon={Plus} onClick={() => setAdding(true)}>Add</Button></div>
    {home.equipmentZones.length ? groups.map((g) => <div class="equipment-zone" key={g.zone?.id ?? 'rest'}>
      <div class="row-line"><h3>{g.zone?.name ?? 'Not in a zone'}</h3>{g.zone && <Button icon={Settings2} aria-label={`Change ${g.zone.name}`} onClick={() => setZone(g.zone)}>Change</Button>}</div>
      <EquipmentGroup home={home} group={g} onRooms={setChoosing} /></div>)
      : groups.length ? <EquipmentGroup home={home} group={groups[0]} onRooms={setChoosing} /> : <p class="muted">For one box that serves several rooms, such as a receiver with zones or a Lutron lighting system.</p>}
    <div><Button icon={Plus} onClick={() => setZone({})}>Add an equipment zone</Button>{!home.equipmentZones.length && <p class="help">For equipment in more than one place, such as a media closet and a basement rack. You choose for each device which rooms can use it.</p>}</div>
    {choosing && <RoomAccessSheet d={choosing} home={home} onClose={() => setChoosing(null)} />}
    {zone && <ZoneSheet zone={zone} home={home} onClose={() => setZone(null)} />}
    {adding && <Sheet title="Add shared equipment" sub="Something that serves more than one room" onClose={() => setAdding(false)}>
      {others.length > 0 && <><p class="label">Already connected</p><ul class="list plain">{others.map((c) => <li key={c.id}><button type="button" class="list-main" onClick={async () => { if (await attempt('connection.share', { id: c.id, shared: true }, `${c.name} is shared equipment now`)) goTo(page(c)); }}>
        <span class="disc"><EquipmentIcon home={home} c={c} /></span><span><strong>{c.name}</strong><span class="muted">{count(partsOf(home, c).length, 'device')}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul></>}
      <p>{others.length ? 'Not in the list? Connect it first.' : 'Connect it first, then it can be shared.'}</p>
      <div class="form-end"><Button tone="primary" icon={Plus} onClick={() => goTo('#/add')}>Connect something new</Button></div></Sheet>}
  </section>;
}

const NEW = 'new:';
/** `area` is what the equipment itself calls the room, which can become a room here with one choice. */
function RoomSelect({ id, home, value, area, label, onChange }) {
  const fresh = area && !home.rooms.some((r) => r.name.toLowerCase() === area.toLowerCase());
  return <select id={id} aria-label={label} value={value ?? ''} onChange={(e) => onChange(e.currentTarget.value)}>
    <option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    {fresh && <option value={NEW + area}>{`New: ${area}`}</option>}</select>;
}
const SOME = 'some';
const SEVERAL = 'several';
/** The room of a part of a shared box, or several rooms that can use it. */
function PartRoom({ d, home, onSeveral }) {
  const value = d.roomId ?? (d.rooms ? SOME : '');
  const choose = (e) => {
    const picked = e.currentTarget.value;
    if (picked === SEVERAL) { e.currentTarget.value = value; onSeveral(d); return; }
    attempt('device.update', { id: d.id, roomId: picked || null, ...(!picked && { rooms: null }) }, `${d.name} moved`);
  };
  return <select aria-label={`Room for ${d.name}`} value={value} onChange={choose}>
    <option value="">Every room</option>{d.rooms && <option value={SOME}>{servesWords(home, d).replace('For ', '')}</option>}{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}<option value={SEVERAL}>Several rooms…</option></select>;
}
const roomFrom = (value = '') => (value.startsWith(NEW) ? { roomName: value.slice(NEW.length) } : { roomId: value || null });

/** For equipment that numbers its loads. Stays open, so the next one can be typed right away. */
function ByNumber({ c, home }) {
  const { word, manual, kinds } = c.parts;
  const empty = { id: '', name: '', kind: kinds?.[0].value };
  const [form, setForm] = useState(empty);
  const [room, setRoom] = useState('');
  const [busy, setBusy] = useState(false);
  const known = c.added.some((p) => p.id === form.id.trim());
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    if (await attempt('part.save', { id: c.id, check: true, parts: [{ ...form, ...roomFrom(room) }] }, `${form.name} was added`)) setForm({ ...empty, kind: form.kind });
    setBusy(false);
  };
  return <form onSubmit={save}>
    <Field label={manual.label} help={manual.help} inputMode="numeric" autoComplete="off" value={form.id} onInput={(e) => setForm({ ...form, id: e.currentTarget.value })} placeholder="12" required />
    {known && <p class="notice">You already added this {word}. Saving changes its name, type and room.</p>}
    <Field label="Name" value={form.name} maxLength={60} onInput={(e) => setForm({ ...form, name: e.currentTarget.value })} placeholder="Kitchen pendants" required />
    {kinds && <Field label="What is it?">{(id) => <select id={id} value={form.kind} onChange={(e) => setForm({ ...form, kind: e.currentTarget.value })}>{kinds.map((k) => <option key={k.value} value={k.value}>{k.name}</option>)}</select>}</Field>}
    <Field label="Room">{(id) => <RoomSelect id={id} home={home} value={room} onChange={setRoom} />}</Field>
    <div class="form-end"><Button type="submit" tone="primary" busy={busy}>{`Add ${word}`}</Button></div>
  </form>;
}

function AddParts({ c, home, onClose }) {
  const { word, manual } = c.parts;
  const [found, setFound] = useState(null);
  const [problem, setProblem] = useState('');
  const [typing, setTyping] = useState(false);
  const [picked, setPicked] = useState({}); // id -> the room chosen for it
  const [busy, setBusy] = useState(false);
  useEffect(() => { let here = true; rpc('part.find', { id: c.id }).then((r) => here && setFound(r), (e) => { if (here) { setFound([]); setProblem(e.message); } }); return () => { here = false; }; }, []);
  const left = (found ?? []).filter((p) => !c.added.some((a) => a.id === p.id));
  const roomLike = (area) => home.rooms.find((r) => r.name.toLowerCase() === area?.toLowerCase())?.id ?? '';
  const toggle = (p) => { const next = { ...picked }; if (p.id in next) delete next[p.id]; else next[p.id] = roomLike(p.area); setPicked(next); };
  const chosen = left.filter((p) => p.id in picked);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('part.save', { id: c.id, parts: chosen.map((p) => ({ id: p.id, name: p.name, kind: p.kind, ...roomFrom(picked[p.id]) })) }, `${count(chosen.length, word)} added`);
    setBusy(false);
    if (ok) onClose();
  };
  if (typing) return <Sheet title={`Add a ${word}`} sub={c.name} onClose={onClose}><ByNumber c={c} home={home} /></Sheet>;
  return <Sheet wide title={`Add ${word}s`} sub={c.name} onClose={onClose}>
    {!found && <p class="looking" role="status"><span class="spinner" />Asking {c.name} what it has. This can take a minute.</p>}
    {problem && <p class="notice" role="alert">{problem}</p>}
    {found && !problem && !left.length && <p>{found.length ? `You’ve added every ${word} it has.` : `${c.name} has no ${word}s to add.`}</p>}
    {left.length > 0 && <form onSubmit={save}>
      <div class="row-line"><p>Tick what you want to use, and choose its room.</p>{left.length > 2 && <Button tone="quiet" onClick={() => setPicked(chosen.length === left.length ? {} : { ...Object.fromEntries(left.map((p) => [p.id, roomLike(p.area)])), ...picked })}>{chosen.length === left.length ? 'Untick all' : 'Tick all'}</Button>}</div>
      <ul class="ticks parts">{left.map((p) => <li key={p.id}><label><input type="checkbox" checked={p.id in picked} onChange={() => toggle(p)} /><span>{p.name}<span class="muted">{[p.area, p.about ?? c.parts.kinds?.find((k) => k.value === p.kind)?.name].filter(Boolean).join(', ')}</span></span></label>
        {p.id in picked && <RoomSelect home={home} label={`Room for ${p.name}`} area={p.area} value={picked[p.id]} onChange={(v) => setPicked({ ...picked, [p.id]: v })} />}</li>)}</ul>
      <div class="form-end"><Button type="submit" tone="primary" busy={busy} disabled={!chosen.length}>{chosen.length ? `Add ${count(chosen.length, word)}` : `Add ${word}s`}</Button></div></form>}
    {manual && <Button tone="quiet" onClick={() => setTyping(true)}>{`Add a ${word} by its number`}</Button>}
  </Sheet>;
}

/** Everything a piece of equipment controls, each with its room. Also shown right after connecting one. */
export function EquipmentParts({ c, home, settings }) {
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [several, setSeveral] = useState(null);
  const place = (d) => { const i = home.rooms.findIndex((r) => r.id === d.roomId); return i; }; // no room comes first
  const parts = partsOf(home, c).sort((a, b) => place(a) - place(b) || a.name.localeCompare(b.name));
  const word = wordFor(c);
  // Devices made of buttons, behind an infrared or serial adapter. Some boxes have those and zones of their own.
  const adapter = Boolean(c.parts?.outputs);
  const made = (d) => Boolean(c.added.find((p) => p.id === d.nativeId)?.link);
  const [connecting, setConnecting] = useState(false);
  const [buttons, setButtons] = useState(null);
  const [relay, setRelay] = useState(null);
  const onRelay = (d) => c.added.find((p) => p.id === d.nativeId)?.link === 'relay';
  const buttonCount = (d) => { const n = c.added.find((p) => p.id === d.nativeId)?.buttons; return n === undefined ? '' : n ? count(n, 'button') : 'no buttons yet'; };
  const kind = (d) => (made(d) ? behind(c) : c.parts)?.kinds?.find((k) => k.value === c.added.find((p) => p.id === d.nativeId)?.kind)?.name;
  return <>
    {c.parts && <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>{adapter ? `Add a ${word}` : `Add ${word}s`}</Button>}
    {c.parts?.behind && <Button icon={Plus} onClick={() => setConnecting(true)}>{`Add a ${c.parts.behind.word}`}</Button>}
    {parts.length ? <ul class={`list parts-list ${parts.some(made) ? 'remote-list' : ''}`}>{parts.map((d) => <li key={d.id}>
      <button type="button" class="list-main" onClick={() => (settings ? goTo(devicePage(d)) : setOpen(d.id))}><span class="disc"><KindIcon device={d} /></span><span><strong>{d.name}</strong><span class="muted">{[kind(d), buttonCount(d), d.hidden ? 'hidden' : !kind(d) && status(d, home.home), { fan: d.kind === 'light' && 'under Fans', garage: d.section === 'garage' && 'garage door' }[listedAs(d)]].filter(Boolean).join(', ')}</span></span></button>
      {c.shared ? <PartRoom d={d} home={home} onSeveral={setSeveral} /> : <RoomSelect home={home} label={`Room for ${d.name}`} value={d.roomId} onChange={(roomId) => attempt('device.update', { id: d.id, roomId: roomId || null }, `${d.name} moved`)} />}
      {made(d) && (onRelay(d) ? <Button icon={Settings2} aria-label={`Settings of ${d.name}`} onClick={() => setRelay(d.nativeId)}>Settings</Button> : <Button icon={Grid3x3} aria-label={`Buttons of ${d.name}`} onClick={() => setButtons(d.nativeId)}>Buttons</Button>)}
      {c.added.some((p) => p.id === d.nativeId) && <button type="button" class="round" aria-label={`Remove ${d.name}`} onClick={() => setRemoving(d)}><Trash2 size={18} /></button>}</li>)}</ul>
      : <p class="muted">{`Nothing here yet. Add the ${word}s you want to use and choose a room for each one.`}</p>}
    {adding && !adapter && <AddParts c={c} home={home} onClose={() => setAdding(false)} />}
    {(connecting || (adding && adapter)) && <RemoteSettings c={c} home={home} onClose={() => { setAdding(false); setConnecting(false); }} onSaved={(id, link, ready) => { setAdding(false); setConnecting(false); if (link !== 'relay' && !ready) setButtons(id); }} />}
    {relay && <RelaySettings c={c} home={home} partId={relay} onClose={() => setRelay(null)} />}
    {buttons && <RemoteButtons c={c} home={home} partId={buttons} onClose={() => setButtons(null)} />}
    {several && <RoomAccessSheet d={several} home={home} onClose={() => setSeveral(null)} />}
    {open && <DeviceSheet id={open} home={home} onClose={() => setOpen(null)} />}
    {removing && <Confirm title={`Remove ${removing.name}?`} text={made(removing) && !onRelay(removing) ? 'Its buttons and their codes are deleted, and it disappears from activities, scenes and automations.' : `It also disappears from activities, scenes and automations. The ${made(removing) ? 'device' : word} itself keeps working, and you can add it again later.`} yes="Remove" onYes={() => attempt('part.remove', { id: c.id, partId: removing.nativeId }, `${removing.name} removed`)} onClose={() => setRemoving(null)} />}
  </>;
}

export function EquipmentPage({ id, home }) {
  const c = home.connections.find((x) => x.id === id);
  const back = ['#/settings/rooms', 'Rooms'];
  if (!c) return <><PageHead title="Shared equipment" back={back} /><Empty icon={Boxes} title="This isn’t here any more" text="It may have been removed." /></>;
  return <><PageHead title={c.name} text="Shared equipment" back={back} /><div class="section">
    {c.status === 'error' && <div class="notice"><p>{c.message}</p><Button icon={RefreshCw} onClick={() => attempt('connection.retry', { id: c.id }, 'Trying again')}>Try again</Button></div>}
    {c.shared && home.equipmentZones.length > 0 && <Field label="Equipment zone">{(fid) => <select id={fid} value={c.zoneId ?? ''} onChange={(e) => attempt('connection.share', { id: c.id, shared: true, zoneId: e.currentTarget.value || null }, `${c.name} moved`)}><option value="">Not in a zone</option>{home.equipmentZones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select>}</Field>}
    <EquipmentParts c={c} home={home} settings />
    <div class="card-actions"><NotesButton type={c.type} /><ConfigurationButton c={c} /></div>
    {c.shared && <div><Button tone="quiet" onClick={async () => { if (await attempt('connection.share', { id: c.id, shared: false }, `${c.name} is an ordinary device again`)) goTo('#/settings/rooms'); }}>Stop sharing</Button><p class="help">{`Nothing is lost. What it controls goes back to the devices list. To remove ${c.name} completely, go to Settings, Devices.`}</p></div>}
  </div></>;
}
