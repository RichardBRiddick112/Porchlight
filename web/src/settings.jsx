import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Bell, BellRing, Boxes, Building2, ChevronRight, Blocks, CircleAlert, CloudSun, Cpu, DatabaseBackup, History, House, ImagePlus, LayoutGrid, Lightbulb, Mail, Mic, MonitorPlay, Palette, PanelBottom, Plus, Puzzle, RefreshCw, SunMoon, Trash2, Users } from 'lucide-preact';
import { offeredIn } from '../../server/core/pages.js';
import { app, attempt, onActivity, rpc, start, toast } from './client.js';
import { BarSection } from './bar.jsx';
import { DevicePage, devicePage } from './device-page.jsx';
import { AddonsSection } from './addons.jsx';
import { EsphomePage, EsphomeSection } from './esphome.jsx';
import { EmailSection } from './email.jsx';
import { OnlineSection } from './online.jsx';
import { HomesSection } from './homes.jsx';
import { saveFile } from './native.js';
import { PeopleSection } from './people.jsx';
import { ConfigurationButton } from './configuration.jsx';
import { NaturalPage, NaturalSection } from './natural-light.jsx';
import { NetworkButton } from './network.jsx';
import { NotificationsSection } from './notifications.jsx';
import { RemindersSection } from './reminders.jsx';
import { NotesButton, NotesSheet } from './notes.jsx';
import { EquipmentGroup, EquipmentList, EquipmentPage, groupsOf, isShared, SharedEquipment } from './equipment.jsx';
import { Button, Choice, Confirm, Empty, Field, IconPicker, KindIcon, NoteIcon, PageHead, ROOM_ICONS, Sheet, Switch } from './ui.jsx';
import { ago, listedAs, looseName, placeName, status } from './words.js';
import { UpdateSection, UpdateTag } from './update.jsx';
import { VoiceSection } from './voice-settings.jsx';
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
    <Field label="Your town or nearest city" help={value ? `Set to ${value}. Used for sunrise, sunset and the right time.` : 'Used for sunrise, sunset and the right time. It stays in this app, unless you choose a weather service in Settings.'} value={query} placeholder={value || 'Start typing, like Portland'} autoComplete="off" onInput={(e) => setQuery(e.currentTarget.value)} />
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
  const serving = home.devices.filter((d) => !d.roomId && !d.hidden && offeredIn(home, room.id, d)).map((d) => d.name);
  const [deleting, setDeleting] = useState(false);
  const save = async (e) => { e.preventDefault(); if (await attempt('room.save', { id: room.id, name, icon, deviceIds: [...inside] }, 'Room saved')) onClose(); };
  return <Sheet wide title={room.id ? room.name : 'New room'} onClose={onClose}><form onSubmit={save}>
    <Field label="Name" value={name} onInput={(e) => setName(e.currentTarget.value)} maxLength={30} placeholder="Living room" required />
    <p class="label">Icon</p><IconPicker label="Icon" icons={ROOM_ICONS} value={icon} onChange={setIcon} />
    <p class="label">What’s in this room?</p>
    {devices.length ? <ul class="ticks">{devices.map((d) => <li key={d.id}><label><input type="checkbox" checked={inside.has(d.id)} onChange={() => toggle(d.id)} /><KindIcon device={d} /><span>{d.name}<span class="muted">{d.roomId === room.id && room.id ? 'In this room' : d.roomId ? `Now in ${home.rooms.find((r) => r.id === d.roomId)?.name}` : looseName(home, [d])}</span></span></label></li>)}</ul> : <p class="muted">You haven’t added any devices yet. <a href="#/add">Add one</a></p>}
    {room.id && serving.length > 0 && <p class="help">{`Shared with this room: ${serving.join(', ')}.`}</p>}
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
  // Rooms open with a tap, so the whole home fits on the screen. With only a few devices there's nothing to save.
  const fold = (id, I, name, n, children, open) => <details key={id} class="card conn fold" open={open || home.devices.length <= 8}><summary><I size={22} aria-hidden="true" /><strong>{name}</strong><span class="muted">{n}</span><ChevronRight size={20} aria-hidden="true" /></summary>{children}</details>;
  const inRoom = (r) => home.devices.filter((d) => !isShared(home, d) && !d.shared && roomOf(d)?.id === r?.id).sort((a, b) => a.name.localeCompare(b.name));
  // Devices without a room come first, because those still need something done.
  const rooms = [[{ id: 'none', name: 'Not in a room yet', icon: 'home' }, inRoom(undefined)], ...home.rooms.map((r) => [r, inRoom(r)])].filter(([, ds]) => ds.length);
  const broken = home.connections.filter((c) => c.status === 'error');
  // Only the devices that are in trouble by themselves. One broken connection already says it for everything behind it.
  const silent = home.devices.filter((d) => !d.online && !d.hidden && home.connections.find((c) => c.id === d.connId)?.status === 'ok');
  return <>
    <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add a device</a>
    {!home.connections.length ? <Empty icon={Lightbulb} title="Nothing connected yet" text="Everything you add shows up here." />
      : <Choice label="Sort devices" value={view} options={[{ value: 'room', name: 'By room' }, { value: 'connection', name: 'By connection' }]} onChange={setView} />}
    {broken.map((c) => <section key={c.id} class="card conn"><ConnectionHead c={c} onRemove={setRemoving} /></section>)}
    {silent.length > 0 && <section class="card conn"><h2 class="room-title"><CircleAlert size={22} aria-hidden="true" />Not responding</h2>{rows(silent, (d) => placeName(home, d))}<p class="help">Check that they have power and are in reach.</p></section>}
    {view === 'room' ? <>
      <div class="folds">{rooms.map(([r, ds]) => fold(r.id, ROOM_ICONS[r.icon] ?? House, r.name, ds.length, rows(ds, () => ''), r.id === 'none'))}
      {groupsOf(home).map((g) => fold(`shared-${g.zone?.id ?? ''}`, Boxes, g.zone?.name ?? 'Shared equipment', g.connections.length + g.devices.length, <EquipmentGroup home={home} group={g} />))}</div>
    </> : home.connections.filter((c) => !broken.includes(c)).map((c) => <section key={c.id} class="card conn"><ConnectionHead c={c} onRemove={setRemoving} />{c.shared ? <EquipmentList home={home} connections={[c]} /> : rows(home.devices.filter((d) => d.connId === c.id), (d) => `${placeName(home, d)}${listedAs(d) !== d.kind ? ', under Fans' : ''}`)}</section>)}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="Its devices disappear from this app, along with their names and rooms. The devices themselves keep working." yes="Remove" onYes={() => attempt('connection.remove', { id: removing.id }, `${removing.name} removed`)} onClose={() => setRemoving(null)} />}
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
    saveFile(`porchlight-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json', JSON.stringify(backup, null, 1));
  };
  const read = async (e) => {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!f) return;
    try { setPending(JSON.parse(await f.text())); } catch { toast("That file isn't a Porchlight backup.", 'bad'); }
  };
  return <div class="card stack">
    <div><h2>Save a backup</h2><p>Keeps your rooms, devices, activities, scenes, automations and people in one file.</p><p class="help">Keep the file private. It holds the keys to your devices, your AI and your other homes, the password of your email account, and what people filled in to connect their calendars.</p><Button tone="primary" icon={DatabaseBackup} onClick={save}>Save backup file</Button></div>
    <div><h2>Bring back a backup</h2><p>Use this after moving to a new computer, or if something went wrong.</p><Button onClick={() => file.current.click()}>Choose a backup file</Button><input ref={file} type="file" accept="application/json,.json" hidden onChange={read} /></div>
    {pending && <Confirm title="Replace everything with this backup?" text="Your current rooms, devices, scenes, automations and people are replaced. You’ll sign in again with the name and password from the backup." yes="Replace everything" onYes={async () => { if (await attempt('backup.restore', { backup: pending }, 'Backup restored. Please sign in.')) start(); }} onClose={() => setPending(null)} />}
  </div>;
}

/** The categories on the page, and what's in each. Everything stays one tap away. */
const GROUPS = [
  ['Devices and rooms', ['devices', 'rooms', 'integrations', 'esphome']],
  ['Activities and control', ['zones', 'natural', 'voice']],
  ['On your screens', ['look', 'bar', 'online']],
  ['Messages', ['notifications', 'reminders', 'email']],
  ['Home and people', ['home', 'people', 'homes']],
  ['System', ['update', 'backup', 'history', 'addons']],
];

const SECTIONS = {
  devices: ['Devices', 'Add, rename, fix or remove', Lightbulb, DevicesSection, true],
  rooms: ['Rooms', 'Names, order, and equipment that rooms share', LayoutGrid, RoomsSection, true],
  zones: ['Activities', 'One tap for “Watch Apple TV”, cameras or the garage', MonitorPlay, ZonesSection, true],
  natural: ['Natural light', 'Lights that are bright by day and warm at night', SunMoon, NaturalSection, true],
  reminders: ['Reminders', 'Leaks, low batteries, and when to replace a filter', Bell, RemindersSection, true],
  notifications: ['Notifications', 'On your phone, in your own words', BellRing, NotificationsSection, false],
  esphome: ['ESPHome', 'Make your own devices, and change or update them', Cpu, EsphomeSection, true],
  addons: ['Add-ons', 'Programs that run next to Porchlight', Blocks, AddonsSection, true],
  bar: ['Bottom bar', 'Your own pages, and which button comes first', PanelBottom, BarSection, true],
  home: ['Home', 'Name, town, temperature and clock', House, HomeSection, true],
  people: ['People', 'Who can use this home', Users, PeopleSection, false],
  homes: ['Homes', 'Open them from anywhere, with one account', Building2, HomesSection, false],
  voice: ['Voice', 'Talk to your home, and which AI listens', Mic, VoiceSection, true],
  online: ['Weather and calendars', 'On your home page, and for automations', CloudSun, OnlineSection, false],
  email: ['Email', 'For invitations, new passwords, reminders and automations', Mail, EmailSection, true],
  look: ['Look', 'Background photo, light or dark', Palette, LookSection, false],
  history: ['History', 'What happened and when', History, HistorySection, false],
  integrations: ['Integrations', 'The brands this app knows, and your own', Puzzle, IntegrationsSection, true],
  update: ['Update', 'Get what’s new', RefreshCw, UpdateSection, true],
  backup: ['Backup', 'Save or bring back your setup', DatabaseBackup, BackupSection, true],
};

/** @param detail what comes after the section in the address */
export function SettingsPage({ section, detail }) {
  const { home } = app;
  if (section?.startsWith('equipment-') && home.user.role === 'owner') return <EquipmentPage id={section.slice(10)} home={home} />;
  if (section?.startsWith('device-') && home.user.role === 'owner') return <DevicePage id={decodeURIComponent(section.slice(7))} home={home} />;
  if (section?.startsWith('natural-') && home.user.role === 'owner') return <NaturalPage id={section.slice(8)} home={home} />;
  if (section?.startsWith('esphome-') && home.user.role === 'owner') return <EsphomePage what={decodeURIComponent(section.slice(8))} />;
  const mine = Object.entries(SECTIONS).filter(([, s]) => !s[4] || home.user.role === 'owner').filter(([k]) => k !== 'homes' || !home.user.local);
  const picked = mine.find(([k]) => k === section);
  if (picked) { const [, [title, text, , Body]] = picked; return <><PageHead title={title} text={text} back={['#/settings', 'Settings']} /><div class="section"><Body home={home} answer={detail} /></div></>; }
  const broken = home.connections.filter((c) => c.status === 'error').length;
  const wrong = {
    devices: broken > 0 && `${broken} not working`,
    online: [...home.calendar.mine, ...(home.user.role === 'owner' && home.weather ? [home.weather] : [])].some((c) => c.status === 'error') && 'Not working',
    email: home.mail?.problem && 'Not working',
    voice: home.voice?.problem && 'Not working',
  };
  const named = new Set(GROUPS.flatMap(([, keys]) => keys));
  const groups = GROUPS.map(([name, keys]) => [name, [...keys, ...(name === 'System' ? Object.keys(SECTIONS).filter((k) => !named.has(k)) : [])].map((k) => mine.find(([m]) => m === k)).filter(Boolean)]).filter(([, list]) => list.length);
  return <><PageHead title="Settings" /><div class="menu">{groups.map(([name, list], n) => <section key={name} aria-labelledby={`settings-${n}`}><h2 id={`settings-${n}`}>{name}</h2><ul>{list.map(([k, [title, text, I]]) => <li key={k}><a href={`#/settings/${k}`}>
    <span class="disc"><I size={20} aria-hidden="true" /></span><span class="menu-name"><strong>{title}</strong><span class="muted">{text}</span></span>
    {k === 'update' && <UpdateTag />}{wrong[k] && <span class="tag tag-bad">{wrong[k]}</span>}<ChevronRight size={18} aria-hidden="true" /></a></li>)}</ul></section>)}</div></>;
}
