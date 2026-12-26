import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Boxes, ChevronRight, DatabaseBackup, History, House, ImagePlus, LayoutGrid, Lightbulb, LogOut, MonitorPlay, Palette, PanelBottom, Plus, Puzzle, RefreshCw, Trash2, Users } from 'lucide-preact';
import { app, attempt, onActivity, rpc, start, toast } from './client.js';
import { BarSection } from './bar.jsx';
import { DevicePage, devicePage } from './device-page.jsx';
import { ConfigurationButton } from './configuration.jsx';
import { NetworkButton } from './network.jsx';
import { NotesButton, NotesSheet } from './notes.jsx';
import { inputsOf, likelySound, speakersIn, wired, wiring } from './endpoints.js';
import { retuned } from './setup-steps.js';
import { EquipmentList, EquipmentPage, isShared, SharedEquipment } from './equipment.jsx';
import { Button, Choice, Confirm, Empty, Field, IconPicker, KindIcon, NoteIcon, PageHead, ROOM_ICONS, Sheet, Switch } from './ui.jsx';
import { ago, listedAs, looseName, placeName, status } from './words.js';
import { ZonesSection } from './zones.jsx';
import { theme, setTheme, motion, setMotion } from './theme.js';

export function TownPicker({ value, onPick }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState(null);
  useEffect(() => {
    if (query.trim().length < 2) { setResults(null); return undefined; }
    let live = true;
    const t = setTimeout(() => rpc('city.search', { query }).then((r) => live && setResults(r), () => {}), 250);
    return () => { live = false; clearTimeout(t); };
  }, [query]);
  return <div class="town">
    <Field label="Your town or nearest city" help={value ? `Set to ${value}. Used for sunrise, sunset and the right time.` : 'Used for sunrise, sunset and the right time. It stays on this app and is never sent anywhere.'} value={query} placeholder={value || 'Start typing, like Portland'} autoComplete="off" onInput={(e) => setQuery(e.currentTarget.value)} />
    {results && <ul class="results">{results.length ? results.map((c) => <li key={c.label + c.lat}><button type="button" onClick={() => { setQuery(''); onPick(c); }}>{c.label}</button></li>) : <li class="muted">No match. Try a bigger town nearby.</li>}</ul>}
  </div>;
}

function HomeSection({ home }) {
  const { home: h } = home;
  const [name, setName] = useState(h.name);
  const save = (patch, note = 'Saved') => attempt('home.update', patch, note);
  return <div class="card stack">
    <form class="inline-form" onSubmit={(e) => { e.preventDefault(); save({ name }); }}><Field label="Name of your home" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={60} required /><Button type="submit" disabled={name === h.name}>Save</Button></form>
    <TownPicker value={h.city} onPick={(city) => save({ city }, `Town set to ${city.label}`)} />
    <div class="row-line"><strong>Temperature</strong><Choice small label="Temperature" value={h.units} options={[{ value: 'F', name: '°F' }, { value: 'C', name: '°C' }]} onChange={(units) => save({ units })} /></div>
    <div class="row-line"><strong>Clock</strong><Choice small label="Clock" value={h.clock} options={[{ value: '12', name: '2:30 PM' }, { value: '24', name: '14:30' }]} onChange={(clock) => save({ clock })} /></div>
  </div>;
}

/** After the sound of a room is set another way: the activities it already has can follow, once it's clear which inputs to use. */
function RetuneSheet({ was, home, room, onClose }) {
  const [cables, setCables] = useState({});
  const [busy, setBusy] = useState(false);
  const { list, asks } = retuned(was, home, room.id, cables);
  const name = (id) => home.devices.find((d) => d.id === id)?.name;
  const ready = list.every((a) => wired(wiring(home, a.endpoint, room.id, cables)));
  const update = async (e) => {
    e.preventDefault();
    setBusy(true);
    let ok = true;
    for (const s of asks) ok = ok && Boolean(await attempt('device.update', { id: s.key, out: s.out }));
    for (const a of list) ok = ok && Boolean(await attempt('activity.save', a));
    setBusy(false);
    if (ok) { toast(list.length === 1 ? 'Activity updated' : 'Activities updated'); onClose(); }
  };
  return <Sheet title="Update its activities too?" sub={room.name} onClose={onClose}><form onSubmit={update} class="stack-fields">
    <p>{list.length === 1 ? 'This activity still uses the sound from before:' : 'These activities still use the sound from before:'}</p>
    <ul class="lines">{list.map((a) => <li key={a.id}><strong>{a.name}</strong>{a.volumeId && `: sound and volume on ${name(a.volumeId)}`}</li>)}</ul>
    {asks.map((s) => { const to = s.options.find((d) => d.id === s.out.to); const [plugs, others] = to ? inputsOf(to) : [[], []]; const option = (x) => <option key={x.id} value={x.id}>{x.name}</option>;
      return to && <Field key={s.key} label={`Which input on ${to.name} plays ${s.name}?`}>{(id) => <select id={id} required value={s.out.source} onChange={(e) => setCables({ ...cables, [s.key]: { to: to.id, source: e.currentTarget.value } })}><option value="">Choose the input</option>{plugs.map(option)}{others.length > 0 && <optgroup label="Other">{others.map(option)}</optgroup>}</select>}</Field>; })}
    <div class="form-end"><Button onClick={onClose} disabled={busy}>Leave them</Button><Button type="submit" tone="primary" busy={busy} disabled={!ready}>{list.length === 1 ? 'Update it' : 'Update them'}</Button></div></form></Sheet>;
}

/** Name, icon, and which devices are in the room. */
export function RoomSheet({ room, home, onClose }) {
  const [name, setName] = useState(room.name ?? '');
  const [icon, setIcon] = useState(room.icon ?? 'home');
  const [inside, setInside] = useState(() => new Set(room.id ? home.devices.filter((d) => d.roomId === room.id).map((d) => d.id) : []));
  const toggle = (id) => { const next = new Set(inside); if (next.has(id)) next.delete(id); else next.add(id); setInside(next); };
  // Keep the order steady while ticking: what's here now, then what has no room, then the rest.
  const rank = (d) => (room.id && d.roomId === room.id ? 0 : d.roomId ? 2 : 1);
  // Loads and zones get their room on the page of the equipment they belong to, which keeps this list short.
  const devices = home.devices.filter((d) => !isShared(home, d)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  const shared = home.connections.map((c) => [c.name, home.devices.filter((d) => c.shared && d.connId === c.id && room.id && d.roomId === room.id)]).filter(([, ds]) => ds.length);
  const [deleting, setDeleting] = useState(false);
  // The way the room will be with the ticks as they are now.
  const id = room.id ?? 'new';
  const soon = { ...home, devices: home.devices.map((d) => (isShared(home, d) || (d.roomId === id && shared.some(([, ds]) => ds.includes(d))) ? d : { ...d, roomId: inside.has(d.id) ? id : d.roomId === id ? null : d.roomId })) };
  const speakers = speakersIn(soon, id);
  const [sound, setSound] = useState(room.sound ?? {});
  const picked = Object.fromEntries(['video', 'music'].map((k) => [k, speakers.some((d) => d.id === sound[k]) ? sound[k] : null]));
  const [after, setAfter] = useState(null); // the home from before and after, when activities may need the new sound
  const save = async (e) => {
    e.preventDefault();
    if (!await attempt('room.save', { id: room.id, name, icon, deviceIds: [...inside], sound: picked }, 'Room saved')) return;
    const next = { ...soon, rooms: home.rooms.map((r) => (r.id === id ? { ...r, sound: picked } : r)) };
    if (room.id && retuned(home, next, id).list.length) setAfter([home, next]); else onClose();
  };
  if (after) return <RetuneSheet was={after[0]} home={after[1]} room={room} onClose={onClose} />;
  const choose = (kind, label, help) => { const likely = likelySound(soon, id, kind); return <Field label={label} help={help}>{(f) => <select id={f} value={picked[kind] ?? ''} onChange={(e) => setSound({ ...sound, [kind]: e.currentTarget.value || null })}><option value="">{likely ? `Automatic (${likely.name})` : 'Automatic'}</option>{speakers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>}</Field>; };
  return <Sheet wide title={room.id ? room.name : 'New room'} onClose={onClose}><form onSubmit={save}>
    <Field label="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={30} placeholder="Living room" required />
    <p class="label">Icon</p><IconPicker label="Icon" icons={ROOM_ICONS} value={icon} onChange={setIcon} />
    {speakers.length > 1 && <>{choose('video', 'TV and movies play through')}{choose('music', 'Music plays through', 'Activities in this room switch it on, pick its input and change its volume.')}</>}
    <p class="label">What’s in this room?</p>
    {devices.length ? <ul class="ticks">{devices.map((d) => <li key={d.id}><label><input type="checkbox" checked={inside.has(d.id)} onChange={() => toggle(d.id)} /><KindIcon device={d} /><span>{d.name}<span class="muted">{d.roomId === room.id && room.id ? 'In this room' : d.roomId ? `Now in ${home.rooms.find((r) => r.id === d.roomId)?.name}` : looseName(home, [d])}</span></span></label></li>)}</ul> : <p class="muted">You haven’t added any devices yet. <a href="#/add">Add one</a></p>}
    {shared.map(([from, ds]) => <p key={from} class="help">{`Also here, from ${from}: ${ds.map((d) => d.name).join(', ')}.`}</p>)}
    <div class="form-end">{room.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary">Save room</Button></div></form>
    {deleting && <Confirm title={`Delete ${room.name}?`} text="Its devices stay connected. They move to “Not in a room yet”." yes="Delete room" onYes={async () => { if (await attempt('room.delete', { id: room.id }, 'Room deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

function RoomsSection({ home }) {
  const [editing, setEditing] = useState(null);
  const move = (i, by) => { const ids = home.rooms.map((r) => r.id); [ids[i], ids[i + by]] = [ids[i + by], ids[i]]; attempt('room.order', { ids }); };
  return <>
    <SharedEquipment home={home} />
    <h2>Rooms</h2>
    <ul class="list">{home.rooms.map((r, i) => { const I = ROOM_ICONS[r.icon] ?? House; const n = home.devices.filter((d) => d.roomId === r.id).length; return <li key={r.id}>
      <button type="button" class="list-main" onClick={() => setEditing(r)}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{r.name}</strong><span class="muted">{n === 1 ? '1 device' : `${n} devices`}</span></span></button>
      <button type="button" class="round" aria-label={`Move ${r.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={18} /></button><button type="button" class="round" aria-label={`Move ${r.name} down`} disabled={i === home.rooms.length - 1} onClick={() => move(i, 1)}><ArrowDown size={18} /></button></li>; })}</ul>
    <Button tone="primary" icon={Plus} onClick={() => setEditing({})}>Add a room</Button>
    {editing && <RoomSheet room={editing} home={home} onClose={() => setEditing(null)} />}
  </>;
}

/** What a connection is up to, with a way to try again when it's broken. */
function ConnectionHead({ c, onRemove }) {
  return <>
    <div class="row-line"><div><h2>{c.name}</h2><p class={`state state-${c.status}`}>{c.status === 'ok' ? 'Working' : c.status === 'connecting' ? 'Connecting…' : 'Not working'}</p></div>
      <div class="card-actions">{c.status === 'error' && <Button icon={RefreshCw} onClick={() => attempt('connection.retry', { id: c.id }, 'Trying again')}>Try again</Button>}{c.network && <NetworkButton c={c} />}<NotesButton type={c.type} tone="quiet" /><ConfigurationButton c={c} tone="quiet" /><button type="button" class="round" aria-label={`Remove ${c.name}`} onClick={() => onRemove(c)}><Trash2 size={18} /></button></div></div>
    {c.message && <p class="notice">{c.message}</p>}
  </>;
}

function DevicesSection({ home }) {
  const [removing, setRemoving] = useState(null);
  const [view, setView] = useState('room');
  const roomOf = (d) => home.rooms.find((r) => r.id === d.roomId);
  const rows = (list, line) => <ul class="list">{list.map((d) => <li key={d.id}><a class="list-main" href={devicePage(d)}><span class="disc"><KindIcon device={d} /></span><span><strong>{d.name}</strong><span class="muted">{[line(d), d.hidden ? 'hidden' : status(d, home.home)].filter(Boolean).join(', ')}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>)}</ul>;
  const inRoom = (r) => home.devices.filter((d) => !isShared(home, d) && !d.shared && roomOf(d)?.id === r?.id).sort((a, b) => a.name.localeCompare(b.name));
  const common = home.devices.filter((d) => d.shared && !isShared(home, d));
  // Devices without a room come first, because those still need something done.
  const rooms = [[{ id: 'none', name: 'Not in a room yet', icon: 'home' }, inRoom(undefined)], ...home.rooms.map((r) => [r, inRoom(r)])].filter(([, ds]) => ds.length);
  const broken = home.connections.filter((c) => c.status === 'error');
  return <>
    <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add a device</a>
    {!home.connections.length ? <Empty icon={Lightbulb} title="Nothing connected yet" text="Everything you add shows up here." />
      : <Choice label="Sort devices" value={view} options={[{ value: 'room', name: 'By room' }, { value: 'connection', name: 'By connection' }]} onChange={setView} />}
    {view === 'room' ? <>
      {broken.map((c) => <section key={c.id} class="card conn"><ConnectionHead c={c} onRemove={setRemoving} /></section>)}
      {rooms.map(([r, ds]) => { const I = ROOM_ICONS[r.icon] ?? House; return <section key={r.id} class="card conn"><h2 class="room-title"><I size={22} aria-hidden="true" />{r.name}</h2>{rows(ds, () => '')}</section>; })}
      {(home.connections.some((c) => c.shared) || common.length > 0) && <section class="card conn"><h2 class="room-title"><Boxes size={22} aria-hidden="true" />Shared equipment</h2><EquipmentList home={home} />{rows(common, () => '')}</section>}
      {home.connections.length > 0 && <p class="help">To remove a device, choose “By connection”.</p>}
    </> : home.connections.map((c) => <section key={c.id} class="card conn"><ConnectionHead c={c} onRemove={setRemoving} />{c.shared ? <EquipmentList home={{ ...home, connections: [c] }} /> : rows(home.devices.filter((d) => d.connId === c.id), (d) => `${placeName(home, d)}${listedAs(d) !== d.kind ? ', under Fans' : ''}`)}</section>)}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="Its devices disappear from this app, along with their names and rooms. The devices themselves keep working." yes="Remove" onYes={() => attempt('connection.remove', { id: removing.id }, `${removing.name} removed`)} onClose={() => setRemoving(null)} />}
  </>;
}

function PasswordSheet({ person, self, onClose }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const save = async (e) => {
    e.preventDefault();
    const r = await attempt('user.password', { id: person.id, current, password }, self ? 'Password changed. Please sign in again.' : `${person.name} can now sign in with the new password`);
    if (r) { onClose(); if (r.signInAgain) start(); }
  };
  return <Sheet title={self ? 'Change your password' : `New password for ${person.name}`} onClose={onClose}><form onSubmit={save}>
    {self && <Field label="Current password" type="password" autoComplete="current-password" value={current} onInput={(e) => setCurrent(e.currentTarget.value)} required />}
    <Field label="New password" type="password" autoComplete="new-password" minLength={8} help="At least 8 characters." value={password} onInput={(e) => setPassword(e.currentTarget.value)} required />
    <div class="form-end"><Button type="submit" tone="primary">Save password</Button></div></form></Sheet>;
}

function PeopleSection({ home }) {
  const owner = home.user.role === 'owner';
  const [people, setPeople] = useState(owner ? [] : [home.user]);
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [form, setForm] = useState({ name: '', password: '', role: 'member' });
  const load = () => owner && rpc('user.list').then(setPeople, (e) => toast(e.message, 'bad'));
  useEffect(() => { load(); }, []);
  const add = async (e) => { e.preventDefault(); if (await attempt('user.add', form, `${form.name} can now sign in`)) { setAdding(false); setForm({ name: '', password: '', role: 'member' }); load(); } };
  return <>
    <ul class="list">{people.map((p) => <li key={p.id}><span class="list-main"><span class="disc disc-letter">{p.name[0]?.toUpperCase()}</span><span><strong>{p.name}{p.id === home.user.id && ' (you)'}</strong><span class="muted">{p.role === 'owner' ? 'Owner, can change settings' : 'Can control the home'}</span></span></span>
      <Button onClick={() => setChanging(p)}>Password</Button>{owner && p.id !== home.user.id && <button type="button" class="round" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}><Trash2 size={18} /></button>}</li>)}</ul>
    <div class="button-row">{owner && <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>Add a person</Button>}<Button icon={LogOut} onClick={async () => { if (await attempt('sign-out')) start(); }}>Sign out</Button></div>
    {adding && <Sheet title="Add a person" onClose={() => setAdding(false)}><form onSubmit={add}>
      <Field label="Name" value={form.name} onInput={(e) => setForm({ ...form, name: e.currentTarget.value })} maxLength={40} autoComplete="off" required />
      <Field label="Password" help="At least 8 characters. They can change it after signing in." type="password" autoComplete="new-password" minLength={8} value={form.password} onInput={(e) => setForm({ ...form, password: e.currentTarget.value })} required />
      <p class="label">What can they do?</p><Choice label="What can they do?" value={form.role} options={[{ value: 'member', name: 'Control the home' }, { value: 'owner', name: 'Change settings too' }]} onChange={(role) => setForm({ ...form, role })} />
      <div class="form-end"><Button type="submit" tone="primary">Add person</Button></div></form></Sheet>}
    {changing && <PasswordSheet person={changing} self={changing.id === home.user.id} onClose={() => setChanging(null)} />}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="They’ll be signed out everywhere and can’t get back in." yes="Remove" onYes={async () => { await attempt('user.remove', { id: removing.id }, `${removing.name} removed`); load(); }} onClose={() => setRemoving(null)} />}
  </>;
}

/** Shrinks a photo in the browser, so a 12-megapixel phone picture doesn't slow the home screen down. */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.82);
}

function PhotoPicker({ home }) {
  const file = useRef();
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!f) return;
    setBusy(true);
    let image;
    try { image = await shrink(f); } catch { toast("That picture couldn't be opened. Try a JPEG or PNG.", 'bad'); }
    if (image) await attempt('photo.save', { image }, 'Your photo is on the home screen');
    setBusy(false);
  };
  return <div><p class="label">Home screen background</p><p class="help">Use a photo of your own home, or keep the house that comes with Porchlight.</p>
    <div class="button-row"><Button icon={ImagePlus} busy={busy} onClick={() => file.current.click()}>{home.home.photo ? 'Change photo' : 'Use my own photo'}</Button>{home.home.photo ? <Button onClick={() => attempt('photo.remove', {}, 'Back to Porchlight’s own picture')}>Use Porchlight’s own picture</Button> : null}</div>
    <input ref={file} type="file" accept="image/*" hidden onChange={pick} /></div>;
}

function LookSection({ home }) {
  const [now, setNow] = useState(theme());
  const [still, setStill] = useState(!motion());
  return <div class="card stack">{home.user.role === 'owner' && <PhotoPicker home={home} />}<div><p class="label">Colors</p><Choice label="Colors" value={now} options={[{ value: 'night', name: 'Dark' }, { value: 'day', name: 'Light' }, { value: 'auto', name: 'Follow the sun' }]} onChange={(v) => { setTheme(v); setNow(v); }} />
    <p class="help">“Follow the sun” is light in the day and dark after sunset. This is remembered on this device only.</p></div>
    <div class="row-line"><div><strong>Reduce movement</strong><p class="help">Turns off animations like spinning fans.</p></div><Switch on={still} label="Reduce movement" onChange={(v) => { setMotion(!v); setStill(v); }} /></div></div>;
}

function HistorySection({ home }) {
  const [items, setItems] = useState(null);
  useEffect(() => { const load = () => rpc('history.list').then(setItems, () => {}); load(); return onActivity(load); }, []);
  if (!items) return null;
  if (!items.length) return <Empty icon={History} title="Nothing yet" text="When lights are switched or automations run, you’ll see it here." />;
  return <ul class="log">{items.map((a) => <li key={a.id}><NoteIcon name={a.icon} /><span>{a.text}{a.by && <span class="muted"> by {a.by}</span>}</span><time>{ago(a.at, home.home)}</time></li>)}</ul>;
}

function IntegrationsSection({ home }) {
  const [files, setFiles] = useState(null);
  const [reading, setReading] = useState(null);
  // "home" is new whenever something changed on the server, such as a file being added.
  useEffect(() => { rpc('integration.list').then(setFiles, (e) => toast(e.message, 'bad')); }, [home]);
  if (!files) return null;
  return <>
    <p>Choose one to read its instructions and what changed. Each brand is one JavaScript file in the <strong>integrations</strong> folder, next to the file you start Porchlight with. Add, change or remove a file there and it takes effect within a few seconds. No restart needed.</p>
    <p class="help">To make your own, copy <strong>_template.js</strong> in that folder and follow the notes inside. It works best in VS Code, which underlines mistakes as you type. A file can do anything the app can, so only add ones you trust.</p>
    {files.length ? <ul class="list files">{files.map((f) => <li key={f.file}><button type="button" class="list-main" disabled={!f.type} onClick={() => setReading(f.type)}><span class="disc"><Puzzle size={22} aria-hidden="true" /></span><span><strong>{f.name}</strong><span class="muted">{[f.file, f.version && `version ${f.version}`, f.inUse > 0 && 'in use'].filter(Boolean).join(', ')}</span>
      {f.problem && <span class="file-problem">{f.problem}{f.stillWorking && ' The last working version is still in use.'}</span>}</span>{f.problem && <span class="tag tag-bad">Has a mistake</span>}{f.type && <ChevronRight size={20} aria-hidden="true" />}</button></li>)}</ul>
      : <p class="notice">The integrations folder is empty, so no devices can connect. Copy it again from the Porchlight download.</p>}
    {reading && <NotesSheet type={reading} onClose={() => setReading(null)} />}
  </>;
}

function BackupSection() {
  const file = useRef();
  const [pending, setPending] = useState(null);
  const save = async () => {
    const backup = await attempt('backup.save');
    if (!backup) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 1)], { type: 'application/json' }));
    a.download = `porchlight-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  };
  const read = async (e) => {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!f) return;
    try { setPending(JSON.parse(await f.text())); } catch { toast("That file isn't a Porchlight backup.", 'bad'); }
  };
  return <div class="card stack">
    <div><h2>Save a backup</h2><p>Keeps your rooms, devices, activities, scenes, automations and people in one file.</p><p class="help">Keep the file private. It holds the keys to your devices.</p><Button tone="primary" icon={DatabaseBackup} onClick={save}>Save backup file</Button></div>
    <div><h2>Bring back a backup</h2><p>Use this after moving to a new computer, or if something went wrong.</p><Button onClick={() => file.current.click()}>Choose a backup file</Button><input ref={file} type="file" accept="application/json,.json" hidden onChange={read} /></div>
    {pending && <Confirm title="Replace everything with this backup?" text="Your current rooms, devices, scenes, automations and people are replaced. You’ll sign in again with the name and password from the backup." yes="Replace everything" onYes={async () => { if (await attempt('backup.restore', { backup: pending }, 'Backup restored. Please sign in.')) start(); }} onClose={() => setPending(null)} />}
  </div>;
}

const SECTIONS = {
  devices: ['Devices', 'Add, rename, fix or remove', Lightbulb, DevicesSection, true],
  rooms: ['Rooms', 'Names, order, and equipment that rooms share', LayoutGrid, RoomsSection, true],
  zones: ['Activities', 'One tap for “Watch Apple TV”, cameras or the garage', MonitorPlay, ZonesSection, true],
  bar: ['Bottom bar', 'Your own pages, and which button comes first', PanelBottom, BarSection, true],
  home: ['Home', 'Name, town, temperature and clock', House, HomeSection, true],
  people: ['People', 'Who can use this app', Users, PeopleSection, false],
  look: ['Look', 'Background photo, light or dark', Palette, LookSection, false],
  history: ['History', 'What happened and when', History, HistorySection, false],
  integrations: ['Integrations', 'The brands this app knows, and your own', Puzzle, IntegrationsSection, true],
  backup: ['Backup', 'Save or bring back your setup', DatabaseBackup, BackupSection, true],
};

export function SettingsPage({ section }) {
  const { home } = app;
  if (section?.startsWith('equipment-') && home.user.role === 'owner') return <EquipmentPage id={section.slice(10)} home={home} />;
  if (section?.startsWith('device-') && home.user.role === 'owner') return <DevicePage id={decodeURIComponent(section.slice(7))} home={home} />;
  const mine = Object.entries(SECTIONS).filter(([, s]) => !s[4] || home.user.role === 'owner');
  const picked = mine.find(([k]) => k === section);
  if (picked) { const [, [title, text, , Body]] = picked; return <><PageHead title={title} text={text} back={['#/settings', 'Settings']} /><div class="section"><Body home={home} /></div></>; }
  const broken = home.connections.filter((c) => c.status === 'error').length;
  return <><PageHead title="Settings" /><ul class="menu">{mine.map(([k, [title, text, I]]) => <li key={k}><a href={`#/settings/${k}`}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{title}</strong><span class="muted">{text}</span></span>
    {k === 'devices' && broken > 0 && <span class="tag tag-bad">{broken} not working</span>}<ChevronRight size={20} aria-hidden="true" /></a></li>)}</ul></>;
}
