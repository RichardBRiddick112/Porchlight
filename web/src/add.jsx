import { useEffect, useState } from 'preact/hooks';
import { Blinds, Check, ChevronLeft, ChevronRight, Fan, House, Lightbulb, Lock, MonitorPlay, Plug, Plus, Printer, RadioReceiver, RefreshCw, RobotVacuum, Router, Search, Shapes, Speaker, Sprout, Tv, Wand, Cctv, DoorOpen, Thermometer, Warehouse, Zap } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { ActivityEditor } from './activity-editor.jsx';
import { KINDS, brandsFor, searchBrands } from './add-kinds.js';
import { app, attempt, refresh, rpc } from './client.js';
import { DeviceFields, StepNote } from './fields.jsx';
import { EquipmentParts, isShared } from './equipment.jsx';
import { cameraActivity, garageActivity, isDoorbell, looksFor, mediaEndpoints } from './endpoints.js';
import { NetworkDevices } from './network.jsx';
import { NotesButton } from './notes.jsx';
import { behind, RemoteButtons, RemoteSettings } from './remote.jsx';
import { goingBack, goTo } from './route.js';
import { RoomSheet } from './settings.jsx';
import { Button, Field, KindIcon, PageHead } from './ui.jsx';

const ICONS = { lights: Lightbulb, switches: Plug, fans: Fan, tv: Tv, streamers: MonitorPlay, receiver: RadioReceiver, media: Speaker, climate: Thermometer, cameras: Cctv, energy: Zap, garden: Sprout, office: Printer, hubs: Router, demo: Wand };
const KIND_ICON = { ...ICONS, shades: Blinds, vacuums: RobotVacuum, sensors: Lock, else: Shapes };
const CategoryIcon = ({ category }) => { const I = KIND_ICON[category] ?? Plug; return <I size={22} aria-hidden="true" />; };

/** Fills in one brand's details, walks through any button to press, then connects. */
function Connect({ type, start, onDone, onBack }) {
  const [values, setValues] = useState(start?.config ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // a second step, such as a number showing on the TV
  // When the search already found it, only ask for what's still missing.
  const fields = ask?.fields ?? type.fields.filter((f) => !start || (start.ask.includes(f.key) || (error && f.key !== 'host')));
  const connect = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await rpc('connection.add', { type: type.type, config: values });
      if (!result.ask) { onDone(result); return; }
      setAsk(result.ask);
      setValues((v) => ({ ...v, ...Object.fromEntries(result.ask.fields.map((f) => [f.key, f.value ?? ''])) }));
    } catch (x) {
      setError(x.message);
      if (x.code === 'start-over') { setAsk(null); setValues((v) => ({ ...v, pin: '' })); }
    }
    setBusy(false);
  };
  return (
    <form class="card connect" onSubmit={connect}>
      <h2>{start ? start.name : type.name}</h2>
      {(ask ?? type.pairing) && <StepNote step={ask ?? type.pairing} />}
      {!ask && type.note && <p class="muted">{type.note}</p>}
      {type.notes && <div><NotesButton type={type.type}>Step-by-step instructions</NotesButton></div>}
      {type.remembered?.length > 0 && <p class="muted">Your {type.name} sign-in is remembered from last time, so you can leave it empty.</p>}
      <DeviceFields fields={fields} values={values} onChange={setValues} />
      {error && <p class="notice" role="alert">{error}</p>}
      <div class="form-end"><Button onClick={onBack} disabled={busy}>Back</Button><Button type="submit" tone="primary" busy={busy}>{busy ? (type.pairing ? 'Waiting…' : 'Connecting…') : 'Connect'}</Button></div>
    </form>
  );
}

/** One tap for a button in the bar that opens and closes the garage. */
function MakeGarageActivity({ doors, home }) {
  if (home.activities.some((a) => a.deviceIds.some((id) => doors.some((d) => d.id === id)))) return <p class="help">Your garage has an activity, so its button is in the bar at the bottom.</p>;
  const roomId = doors.find((d) => d.roomId)?.roomId;
  return <><Button tone="primary" icon={Warehouse} disabled={!roomId} onClick={() => attempt('activity.save', garageActivity(doors, roomId), 'The activity is ready')}>Make a Garage activity</Button>
    <p class="help">{roomId ? 'This puts a Garage button in the bar at the bottom that shows if the door is open, and opens and closes it.' : 'Choose a room first. Then a button in the bar at the bottom can open and close the garage door.'}</p></>;
}

/** One tap for the thing most people want from a camera: a button in the bar that shows it. */
function MakeCameraActivity({ d, home }) {
  const bell = isDoorbell(d);
  const done = home.activities.find((a) => a.deviceIds.includes(d.id));
  if (done) return <p class="help">{bell ? <>The {done.name} button in the bar at the bottom shows who’s at the door. To change it, go to <a href="#/settings/zones">Settings, Activities</a>.</> : 'It has an activity, so its button is in the bar at the bottom.'}</p>;
  return <><Button tone="primary" icon={bell ? DoorOpen : Cctv} disabled={!d.roomId} onClick={() => attempt('activity.save', cameraActivity([d], d.roomId), 'The activity is ready')}>{bell ? 'Make an Entry activity' : 'Make a camera activity'}</Button>
    <p class="help">{d.roomId ? `This puts ${bell ? 'an Entry button' : 'a button'} in the bar at the bottom that ${bell ? 'shows who’s at the door' : 'opens the live picture'}.` : 'Choose a room first. Then a button in the bar at the bottom can open the live picture.'}</p></>;
}

/** Something to play gets a remote and the volume from an activity, so that's the next thing most people want. */
function MakeMediaActivity({ d, home }) {
  const [open, setOpen] = useState(false);
  const room = home.rooms.find((r) => r.id === d.roomId);
  if (!room || home.activities.some((a) => a.deviceIds.includes(d.id))) return null;
  return <><Button tone="primary" icon={Zap} onClick={() => setOpen(true)}>{d.kind === 'tv' ? `Set up “Watch TV” in ${room.name}` : `Set up an activity for ${d.name}`}</Button>
    <p class="help">One button at the bottom then gets the room ready, with a remote and the volume.</p>
    {open && <ActivityEditor activity={{ roomId: room.id, endpoint: { deviceId: d.id }, ...looksFor(d, d.name, room) }} home={home} onClose={() => setOpen(false)} />}</>;
}

const FEW = 3; // up to this many devices all go in the room someone started from

/** After connecting: names and rooms in one go, while people still remember what's what. */
function Place({ conn, room, onMore, onFinish, finishText }) {
  const { home } = app;
  const [waited, setWaited] = useState(false);
  const [changes, setChanges] = useState({}); // device id -> what someone filled in
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => { const t = setTimeout(() => setWaited(true), 6000); return () => clearTimeout(t); }, []);
  const devices = home.devices.filter((d) => d.connId === conn.id);
  const c = home.connections.find((x) => x.id === conn.id);
  const end = <div class="form-end"><Button onClick={onMore}>Add another</Button>{finishText && <Button tone="primary" onClick={onFinish}>{finishText}</Button>}</div>;
  const head = (text) => <h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{text}</h2>;
  if (c?.shared) return <div class="card section">{head(`${conn.name} is connected`)}<EquipmentParts c={c} home={home} />{end}</div>;
  if (c?.network) return <div class="card section">{head(`${conn.name} is ready`)}<NetworkDevices c={c} home={home} />{end}</div>;
  if (!devices.length) return <div class="card section">{head(`${conn.name} is connected`)}{waited ? <p>It hasn’t reported any devices yet. They’ll appear in Settings, Devices as soon as it does.</p> : <p><span class="spinner" /> Getting its devices…</p>}{end}</div>;
  if (saved) {
    const doors = devices.filter(isGarage);
    const players = devices.filter((d) => ['tv', 'media'].includes(d.kind) && mediaEndpoints(home, d.roomId).includes(d));
    const place = devices.length === 1 && home.rooms.find((r) => r.id === devices[0].roomId)?.name;
    return <div class="card section">{head(place ? `${devices[0].name} is in ${place}` : 'All set')}
      {players.length <= FEW && players.map((d) => <div key={d.id}><MakeMediaActivity d={d} home={home} /></div>)}
      {devices.filter((d) => d.kind === 'camera').map((d) => <div key={d.id}><MakeCameraActivity d={d} home={home} /></div>)}
      {doors.length > 0 && <div><MakeGarageActivity doors={doors} home={home} /></div>}{end}</div>;
  }
  const start = devices.length <= FEW ? room?.id : null;
  const roomOf = (d) => changes[d.id]?.roomId ?? d.roomId ?? start ?? '';
  const nameOf = (d) => changes[d.id]?.name ?? d.name;
  const set = (d, patch) => setChanges((all) => ({ ...all, [d.id]: { ...all[d.id], ...patch } }));
  const homeless = devices.filter((d) => !roomOf(d));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    let ok = true;
    for (const d of devices) {
      const patch = { ...(nameOf(d).trim() !== d.name && { name: nameOf(d).trim() }), ...(roomOf(d) !== (d.roomId ?? '') && { roomId: roomOf(d) || null }) };
      if (ok && Object.keys(patch).length) ok = await attempt('device.update', { id: d.id, ...patch }) !== undefined;
    }
    // A doorbell has its Entry activity now, and the next screen says so.
    if (ok) await refresh();
    setBusy(false);
    if (ok) setSaved(true);
  };
  return <form class="card section" onSubmit={save}>
    {head(`${conn.name} is connected`)}
    <div class="row-line place-head"><p>{devices.length === 1 ? 'What do you call it, and where is it?' : 'What do you call them, and where are they?'}</p>
      {devices.length > FEW && room && homeless.length > 0 && <Button icon={House} onClick={() => setChanges((all) => ({ ...all, ...Object.fromEntries(homeless.map((d) => [d.id, { ...all[d.id], roomId: room.id }])) }))}>{homeless.length === devices.length ? `Put all in ${room.name}` : `Put the rest in ${room.name}`}</Button>}</div>
    <ul class="place">{devices.map((d) => <li key={d.id}><KindIcon device={d} />
      <input aria-label={`Name of ${d.name}`} value={nameOf(d)} maxLength={60} required onInput={(e) => set(d, { name: e.currentTarget.value })} />
      <select aria-label={`Room for ${d.name}`} value={roomOf(d)} onChange={(e) => set(d, { roomId: e.currentTarget.value })}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></li>)}</ul>
    {c?.parts && <p class="help">{`Does it serve more than one room? `}<button type="button" class="link" onClick={() => attempt('connection.share', { id: conn.id, shared: true })}>{`Set up its ${c.parts.word}s`}</button></p>}
    <div class="form-end"><Button type="submit" tone="primary" busy={busy}>Save</Button></div>
  </form>;
}

/** Something with a remote control, behind an infrared adapter. */
function WithRemote({ types, room, onPick, onBack, onFinish, finishText }) {
  const { home } = app;
  const adapters = home.connections.filter(behind);
  const [added, setAdded] = useState(null);
  if (added) return <><div class="card section"><h2><span class="tick"><Check size={20} aria-hidden="true" /></span>It’s added</h2><EquipmentParts c={home.connections.find((x) => x.id === added.c.id) ?? added.c} home={home} /><div class="form-end"><Button onClick={onBack}>Add another</Button>{finishText && <Button tone="primary" onClick={onFinish}>{finishText}</Button>}</div></div>{added.teach && <RemoteButtons c={added.c} home={home} partId={added.id} onClose={() => setAdded({ ...added, teach: false })} />}</>;
  if (!adapters.length) return <div class="card section"><h2>You need an infrared adapter first</h2>
    <p>A TV or receiver without its own network connection is controlled by infrared, like its remote does. An adapter such as a Broadlink RM4 or Global Caché’s IP2IR sends those signals. Add the adapter, then add your TV to it.</p>
    <div class="form-end"><Button onClick={onBack}>Back</Button>{types.filter((t) => ['broadlink', 'globalcache'].includes(t.type)).map((t) => <Button key={t.type} tone="primary" onClick={() => onPick(t)}>{t.name}</Button>)}</div></div>;
  return <RemoteSettings c={adapters[0]} adapters={adapters} home={home} roomId={room?.id} onClose={onBack} onSaved={(id, link, ready, c) => setAdded({ id, c, teach: link !== 'relay' && !ready })} />;
}

const Row = ({ category, name, text, onClick }) => <li><button type="button" onClick={onClick}><span class="disc"><CategoryIcon category={category} /></span><span><strong>{name}</strong><span class="muted">{text}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>;

/** Devices that are connected already but have no room, so they're one tap away from this one. */
function Waiting({ room }) {
  const { home } = app;
  const [moving, setMoving] = useState(false);
  const loose = home.devices.filter((d) => !d.roomId && !d.shared && !d.hidden && !isShared(home, d));
  return <div class="waiting">
    {loose.length > 0 && <><h2>Already connected, without a room</h2>
      <div class="chips">{loose.map((d) => <button type="button" key={d.id} onClick={() => attempt('device.update', { id: d.id, roomId: room.id }, `${d.name} is in ${room.name}`)}><Plus size={17} aria-hidden="true" />{d.name}</button>)}</div></>}
    {home.devices.some((d) => d.roomId && d.roomId !== room.id) && <button type="button" class="link" onClick={() => setMoving(true)}>Move a device here from another room</button>}
    {moving && <RoomSheet room={room} home={home} onClose={() => setMoving(false)} />}
  </div>;
}

// What to say about an address someone typed, when no brand was recognized there.
const MISSING = {
  silent: (host) => `Nothing answered at ${host}. If that’s the missing device, check that it’s on, that the address is right, and that it’s on the same network as the computer Porchlight runs on, not on a guest network.`,
  unknown: (host) => `Something is at ${host}, but I don’t recognize it. Choose its brand below and type that address there. It then says what’s needed.`,
};

/** @param props.room where someone started from, which is filled in for what they add */
export function AddDevices({ room, onFinish, finishText = 'Done' }) {
  const { home } = app;
  const [types, setTypes] = useState([]);
  const [step, setStep] = useState({ name: 'find' });
  const [kind, setKind] = useState(null);
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState({ state: 'idle' });
  const [network, setNetwork] = useState('');

  const loadTypes = () => rpc('connection.types').then(setTypes, () => {});
  useEffect(() => { loadTypes(); }, []);
  const look = async (typed) => {
    const before = search.found ?? [];
    setSearch({ state: 'busy', typed });
    try {
      const now = await rpc('discover', typed ? { network: typed } : {});
      // Someone who typed the address of one device still wants to see the others.
      const others = now.device?.state === 'found' ? before.filter((b) => !now.found.some((f) => f.type === b.type && f.config.host === b.config.host)) : [];
      setSearch({ state: 'done', ...now, found: [...now.found, ...others] });
    } catch (x) { setSearch({ state: 'failed', message: x.message, found: before }); }
  };
  useEffect(() => { look(); }, []);

  const start = () => { setKind(null); setQuery(''); setStep({ name: 'find' }); };
  const back = () => setStep({ name: 'find' }); // to the brands someone was looking at
  const done = (conn) => { setSearch((s) => ({ ...s, found: s.found?.map((f) => (f === step.start ? { ...f, added: true } : f)) })); loadTypes(); setStep({ name: 'place', conn }); };
  if (step.name === 'connect') return <Connect key={step.type.type} type={step.type} start={step.start} onDone={done} onBack={back} />;
  if (step.name === 'place') return <Place key={step.conn.id} conn={step.conn} room={room} finishText={finishText} onFinish={onFinish} onMore={start} />;
  if (step.name === 'network') return <div class="card section"><h2>{`Add ${step.c.network.word} devices`}</h2><NetworkDevices c={home.connections.find((x) => x.id === step.c.id) ?? step.c} home={home} /><div class="form-end"><Button onClick={back}>Back</Button></div></div>;
  if (step.name === 'remote') return <WithRemote types={types} room={room} onFinish={onFinish} finishText={finishText} onPick={(t) => setStep({ name: 'connect', type: t })} onBack={back} />;

  const pick = (type, found) => setStep({ name: 'connect', type, start: found });
  const row = (t) => <Row key={t.type} category={t.category === 'other' ? kind?.id : t.category} name={t.name} text={t.blurb} onClick={() => pick(t)} />;
  const own = home.connections.filter((c) => c.network).map((c) => <Row key={c.id} category="hubs" name={`${c.network.word} device`} text={`Any brand that connects to ${c.name}.`} onClick={() => setStep({ name: 'network', c })} />);
  const infrared = <Row key="remote" category="tv" name="Any brand with a remote control" text="By infrared, through an adapter such as Global Caché." onClick={() => setStep({ name: 'remote' })} />;
  if (kind) return <section class="brands"><div class="kind-head"><button type="button" class="round" aria-label="Back to all kinds" onClick={() => setKind(null)}><ChevronLeft size={22} aria-hidden="true" /></button><div><h2>{kind.name}</h2><p class="muted">Which brand is it?</p></div></div><ul>{kind.network && own}{brandsFor(kind, types).map(row)}{kind.remote && infrared}</ul></section>;
  const typed = query.trim();
  const hits = searchBrands(typed, types);
  const demo = types.find((t) => t.category === 'demo' && !home.connections.some((c) => c.type === t.type));
  return <div class="add-start">
    <section class="finder">
      <div class="row-line"><h2>Found in your home</h2>{search.state !== 'busy' && <Button tone="quiet" icon={RefreshCw} onClick={() => look()}>Look again</Button>}</div>
      {search.state === 'busy' && <p class="looking" role="status"><Search size={20} aria-hidden="true" />{search.typed ? `Looking at ${search.typed} first, then around it.` : 'Looking around your network.'} This can take a minute or two.</p>}
      {search.state === 'failed' && <p class="notice" role="alert">{search.message}</p>}
      {search.state === 'done' && <>
        {search.found.length > 0 ? <ul class="squares">{search.found.map((f) => <li key={f.type + f.config.host}><button type="button" disabled={f.added || !types.length} onClick={() => pick(types.find((t) => t.type === f.type), f)}>{f.added ? <Check size={22} aria-hidden="true" /> : <CategoryIcon category={f.category} />}<span>{f.name}<span class="muted">{f.added ? 'Added' : f.brand}</span></span></button></li>)}</ul>
          : !search.device && <p>{search.networks.length ? 'Nothing new turned up. Make sure your devices are switched on and on the same Wi-Fi.' : 'I couldn’t tell which network your home uses.'}</p>}
        {search.device && MISSING[search.device.state] && <p class="notice" role="status">{MISSING[search.device.state](search.device.host)}</p>}
      </>}
      {(search.state === 'done' || search.state === 'failed') && <details open={search.state === 'failed' || !search.networks.length || Boolean(MISSING[search.device?.state])}><summary>Something missing?</summary>
        <form class="inline-form" onSubmit={(e) => { e.preventDefault(); look(network.trim()); }}><Field label="The device’s address" help="It’s in the device’s own network settings, and looks like 192.168.1.20. Your phone’s Wi-Fi address works too: then I look at everything near it." placeholder="192.168.1.20" value={network} onInput={(e) => setNetwork(e.currentTarget.value)} required /><Button type="submit">Search there</Button></form></details>}
    </section>
    <section class="brands kinds"><h2>Or choose what it is</h2>
      <div class="music-search"><label><Search size={18} aria-hidden="true" /><input type="search" aria-label="Search for a brand" placeholder="Or search for a brand" value={query} onInput={(e) => setQuery(e.currentTarget.value)} /></label></div>
      {typed ? <>{/weather|calendar|google cal|forecast|icloud|outlook/i.test(typed) && <p>The weather and calendars are in <a href="#/settings/online">Settings, Weather and calendars</a>.</p>}{hits.length ? <ul>{hits.map(row)}</ul> : <><p>No brand matches that. If it has an infrared remote, it can still work.</p><ul>{infrared}</ul></>}</>
        : <><ul class="squares">{KINDS.map((k) => { const I = KIND_ICON[k.id]; return <li key={k.id}><button type="button" disabled={!types.length} onClick={() => setKind(k)}><I size={24} strokeWidth={1.5} aria-hidden="true" />{k.name}</button></li>; })}</ul>
          {demo && <p class="help">Just looking? <button type="button" class="link" onClick={() => pick(demo)}>Add pretend devices</button></p>}</>}
    </section>
    {room && <Waiting room={room} />}
  </div>;
}

/** Started from a room, it goes back there, and what's added goes in that room. */
export function AddPage({ roomId }) {
  const { home } = app;
  const room = home.rooms.find((r) => r.id === roomId);
  const [from] = useState(() => (room ? `#/rooms/${room.id}` : goingBack()));
  const name = room?.name ?? { '#/settings/devices': 'Devices', '#/rooms': 'Rooms', '#/settings/rooms': 'Rooms' }[from] ?? 'the last page';
  return <><PageHead title={room ? `Add to ${room.name}` : 'Add a device'} back={[from, name]} /><AddDevices room={room} onFinish={() => goTo(from)} /></>;
}
