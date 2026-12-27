// Settings, ESPHome: devices people made themselves. Making one, changing what's on it, and putting that on the device.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Blocks, Check, ChevronLeft, ChevronRight, Cpu, Download, FileCode, Pencil, Plus, RefreshCw, Search, Settings2, Square, Trash2, Usb, Wifi } from 'lucide-preact';
import { fits, PARTS } from '../../server/core/esphome-parts.js';
import { app, attempt, rpc, toast } from './client.js';
import { Addon, NoHelper, useAddons } from './addons.jsx';
import { Links } from './notes.jsx';
import { devicePage } from './device-page.jsx';
import { goTo } from './route.js';
import { Button, Choice, Confirm, Empty, Field, KindIcon, PageHead, Sheet, Switch } from './ui.jsx';
import { status } from './words.js';

const LIST = '#/settings/esphome';
/** The ones people have most. All the others are in the search. */
const COMMON = [['generic-esp32', 'ESP32 board'], ['d1_mini', 'D1 mini'], ['nodemcuv2', 'NodeMCU'], ['generic-esp32c3', 'ESP32-C3 board'], ['generic-esp32s3', 'ESP32-S3 board'], ['m5stack-atom-lite', 'M5Stack Atom Lite'], ['sonoff-basic', 'Sonoff Basic'], ['shelly_1', 'Shelly 1']];

/** What a device is up to, in a few words, and whether that needs someone. */
function lineOf(d, home) {
  if (d.problem) return ['Its configuration has a mistake', true];
  if (d.job?.state === 'busy') return [d.job.waiting ? 'Waiting for its turn' : d.job.sending ? 'Sending it to the device' : 'Building its software'];
  if (!d.installed) return ['Not on a board yet'];
  const room = home.rooms.find((r) => r.id === d.roomId)?.name;
  return [[room, d.online ? 'Connected' : 'Not responding', d.update ? 'update available' : d.changed ? 'has changes to install' : ''].filter(Boolean).join(', ')];
}

function useList(home) {
  const [all, setAll] = useState(null);
  const look = () => rpc('esphome.list').then(setAll, (e) => setAll({ state: 'offline', message: e.message, devices: [], others: [] }));
  const busy = all?.devices.some((d) => d.job?.state === 'busy');
  useEffect(() => { look(); }, [home.connections.length]);
  useEffect(() => { if (!busy) return undefined; const t = setInterval(look, 3000); return () => clearInterval(t); }, [busy]);
  return [all, look];
}

/** Where ESPHome is, for people who had it already. */
function WhereSheet({ all, onSaved, onClose }) {
  const [form, setForm] = useState({ url: all.url, user: all.user, password: '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.currentTarget.value });
  const save = async (e) => { e?.preventDefault(); setBusy(true); const ok = await attempt('esphome.where', form, 'Connected to ESPHome'); setBusy(false); if (ok) { onSaved(); onClose(); } };
  return <Sheet title="Your own ESPHome" sub="If it runs somewhere else in your home already" onClose={onClose}><form class="stack-fields" onSubmit={save}>
    <Field label="Address" help="Where you open ESPHome in your browser. Leave it empty to use the add-on." placeholder="192.168.1.20:6052" value={form.url} onInput={set('url')} autoComplete="off" autoCapitalize="off" spellcheck={false} />
    <Field label="Name to sign in with" help="Only if ESPHome asks for one." value={form.user} onInput={set('user')} autoComplete="off" autoCapitalize="off" />
    <Field label="Password" type="password" value={form.password} onInput={set('password')} autoComplete="new-password" />
    <div class="form-end"><Button type="submit" tone="primary" busy={busy}>Connect</Button></div></form></Sheet>;
}

function WifiSheet({ onSaved, onClose }) {
  const [form, setForm] = useState({ ssid: '', password: '' });
  const save = async (e) => { e.preventDefault(); if (await attempt('esphome.wifi', form, 'Saved for the next time you install')) { onSaved?.(); onClose(); } };
  return <Sheet title="Wi-Fi for your devices" sub="All of them use this network" onClose={onClose}><form onSubmit={save}>
    <WifiFields value={form} onChange={setForm} />
    <p class="help">A device that’s in use changes over when you install its software again. Do that before the old Wi-Fi goes away.</p>
    <div class="form-end"><Button type="submit" tone="primary">Save</Button></div></form></Sheet>;
}
const WifiFields = ({ value, onChange }) => <>
  <Field label="Name of your Wi-Fi" help="These boards only see 2.4 GHz networks." value={value.ssid} onInput={(e) => onChange({ ...value, ssid: e.currentTarget.value })} maxLength={32} autoComplete="off" autoCapitalize="off" required />
  <Field label="Wi-Fi password" type="password" value={value.password} onInput={(e) => onChange({ ...value, password: e.currentTarget.value })} autoComplete="new-password" />
</>;

export function EsphomeSection({ home }) {
  const [all, look] = useList(home);
  const [open, setOpen] = useState('');
  const [addons, lookAgain] = useAddons();
  const addon = addons?.addons.find((a) => a.id === 'esphome');
  const starting = all && all.state !== 'ready' && !all.url && addon?.state === 'running' && !addon.doing;
  useEffect(() => { if (!starting) return undefined; const t = setInterval(look, 2000); look(); return () => clearInterval(t); }, [starting]);
  if (!all) return <p class="looking" role="status"><span class="spinner" />Looking for ESPHome…</p>;
  const sheets = <>{open === 'where' && <WhereSheet all={all} onSaved={look} onClose={() => setOpen('')} />}{open === 'wifi' && <WifiSheet onSaved={look} onClose={() => setOpen('')} />}</>;
  const own = <Button key="own" onClick={() => setOpen('where')}>I have ESPHome already</Button>;
  if (all.state !== 'ready' && (all.state === 'password' || all.url)) {
    const [title, text, change] = all.state === 'password' ? ['ESPHome wants a password', 'Fill in the name and password you chose for it.', 'Fill it in']
      : ['Your ESPHome isn’t answering', `Check that it’s running at ${all.url}, or change the address.`, 'Change the address'];
    return <><div class="card stack"><div><h2>{title}</h2><p>{text}</p></div>
      <div class="form-end"><Button icon={RefreshCw} onClick={() => { toast('Looking again'); look(); }}>Look again</Button><Button tone="primary" onClick={() => setOpen('where')}>{change}</Button></div></div>{sheets}</>;
  }
  if (all.state !== 'ready') {
    if (!addons) return null;
    return <>{starting && <p class="looking" role="status"><span class="spinner" />Starting ESPHome. This takes up to a minute…</p>}
      {addon ? <Addon a={addon} look={lookAgain} here>{addon.state === 'absent' && own}</Addon> : <NoHelper>{own}</NoHelper>}{sheets}</>;
  }
  const due = all.devices.filter((d) => d.update && d.online && d.job?.state !== 'busy');
  return <>
    <div class="button-row"><a class="btn btn-primary" href={`${LIST}-new`}><Plus size={20} aria-hidden="true" />Make a new device</a>
      {due.length > 1 && <Button icon={RefreshCw} onClick={async () => { const r = await attempt('esphome.updateAll'); if (r) { toast(`Updating ${r.count} devices, one by one`); look(); } }}>{`Update all ${due.length}`}</Button>}</div>
    {all.devices.length > 0 ? <ul class="list">{all.devices.map((d) => { const [line, bad] = lineOf(d, home); const first = home.devices.find((x) => x.id === d.deviceIds[0]); return <li key={d.configuration}><a class="list-main" href={`${LIST}-${encodeURIComponent(d.configuration)}`}><span class="disc">{first ? <KindIcon device={first} /> : <Cpu size={22} aria-hidden="true" />}</span><span><strong>{d.title}</strong><span class="muted">{line}</span></span>
      {bad ? <span class="tag tag-bad">Look at this</span> : d.job?.state === 'busy' ? <span class="spinner" aria-hidden="true" /> : (d.update || (d.changed && d.installed)) && <span class="tag">{d.update ? 'Update' : 'Install'}</span>}<ChevronRight size={20} aria-hidden="true" /></a></li>; })}</ul>
      : <Empty icon={Cpu} title="Nothing made yet" text="Take a small board such as an ESP32, connect a relay or a sensor to it, and it becomes a device in your home." />}
    {all.others.length > 0 && <section class="card conn"><h2>Made somewhere else</h2><p class="help">These work in Porchlight, but how they were made isn’t in this ESPHome, so they can’t be changed here.</p>
      <ul class="list">{all.others.map((o) => { const d = home.devices.find((x) => x.id === o.deviceIds[0]); return <li key={o.id}><a class="list-main" href={d ? devicePage(d) : '#/settings/devices'}><span class="disc">{d ? <KindIcon device={d} /> : <Cpu size={22} aria-hidden="true" />}</span><span><strong>{o.name}</strong><span class="muted">{o.online ? 'Connected' : 'Not responding'}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>; })}</ul></section>}
    <div class="button-row"><Button tone="quiet" icon={Wifi} onClick={() => setOpen('wifi')}>Wi-Fi</Button><Button tone="quiet" icon={Settings2} onClick={() => setOpen('where')}>Your own ESPHome</Button>{addon && addon.state !== 'absent' && <a class="btn btn-quiet" href="#/settings/addons"><Blocks size={20} aria-hidden="true" />{addon.update ? 'Add-on: update available' : 'Add-on'}</a>}</div>
    <p class="fine">{`ESPHome ${all.version}. A board that has ESPHome already is added under Settings, Devices.`}</p>
    {sheets}</>;
}

// ---- parts --------------------------------------------------------------

/** Chooses one thing that's connected to the board, and on which pin. */
function PartSheet({ pins, platform, used = [], names = [], onAdd, onClose }) {
  const [kind, setKind] = useState(null);
  const [form, setForm] = useState({ name: '', pin: '', count: '30', reversed: false });
  const [busy, setBusy] = useState(false);
  const pick = (p) => { let name = p.called; for (let n = 2; names.some((x) => x.toLowerCase() === name.toLowerCase()); n += 1) name = `${p.called} ${n}`; setKind(p); setForm({ ...form, name }); };
  if (!kind) return <Sheet title="What’s connected?" onClose={onClose}><div class="brands"><ul class="part-kinds">{PARTS.filter((p) => !p.only || p.only.includes(platform)).map((p) => <li key={p.id}><button type="button" onClick={() => pick(p)}><span><strong>{p.name}</strong><span class="muted">{p.does}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul></div></Sheet>;
  const free = pins.filter((p) => fits(p, kind.pins[0]) && !used.includes(p.gpio));
  const option = (p) => <option key={p.gpio} value={p.gpio}>{p.label.toUpperCase() === `GPIO${p.gpio}` ? p.label : `${p.label} (GPIO${p.gpio})`}</option>;
  const save = async (e) => { e.preventDefault(); setBusy(true); const ok = await onAdd({ kind: kind.id, ...form, name: form.name.trim(), pin: Number(form.pin) }); setBusy(false); if (ok) onClose(); };
  return <Sheet title={kind.name} sub={kind.does} onClose={onClose}><form onSubmit={save}>
    <Field label="What do you call it?" value={form.name} maxLength={40} required onInput={(e) => setForm({ ...form, name: e.currentTarget.value })} />
    <Field label="Which pin is it on?" help="The number is printed on the board, next to the pin.">{(id) => pins.length ? <select id={id} value={form.pin} required onChange={(e) => setForm({ ...form, pin: e.currentTarget.value })}><option value="" disabled>Choose a pin</option>
      <optgroup label="Good choices">{free.filter((p) => !p.careful).map(option)}</optgroup>{free.some((p) => p.careful) && <optgroup label="Can disturb starting up">{free.filter((p) => p.careful).map(option)}</optgroup>}</select>
      : <input id={id} type="number" min="0" max="60" value={form.pin} required onInput={(e) => setForm({ ...form, pin: e.currentTarget.value })} />}</Field>
    {kind.count && <Field label="How many lights are on the strip?" type="number" min="1" max="1000" value={form.count} required onInput={(e) => setForm({ ...form, count: e.currentTarget.value })} />}
    {kind.reversible && <div class="row-line"><div><strong>It works the other way around</strong><p class="help">{['relay', 'press'].includes(kind.id) ? 'For relay boards that switch on when the pin is low.' : 'Turn this on if you see the opposite of what happens.'}</p></div><Switch on={form.reversed} label="It works the other way around" onChange={(reversed) => setForm({ ...form, reversed })} /></div>}
    {['relay', 'press'].includes(kind.id) && <p class="help">For anything on mains power, use a relay made for it and have an electrician connect it.</p>}
    <div class="form-end"><Button onClick={() => setKind(null)}>Back</Button><Button type="submit" tone="primary" busy={busy}>Add</Button></div></form></Sheet>;
}

// ---- making a new one -----------------------------------------------------

function BoardStep({ onPick }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => {
    if (query.trim().length < 2) { setFound(null); return undefined; }
    let here = true;
    const t = setTimeout(() => rpc('esphome.boards', { query }).then((r) => here && setFound(r), (e) => toast(e.message, 'bad')), 300);
    return () => { here = false; clearTimeout(t); };
  }, [query]);
  const pick = async (id) => { setBusy(id); const b = await attempt('esphome.board', { id }); setBusy(''); if (b) onPick(b); };
  return <section class="brands kinds"><h2>Which board or product is it?</h2>
    <div class="music-search"><label><Search size={18} aria-hidden="true" /><input type="search" aria-label="Search for a board or product" placeholder="Search, such as Sonoff or ESP32" value={query} onInput={(e) => setQuery(e.currentTarget.value)} /></label></div>
    {!found ? <><ul class="squares">{COMMON.map(([id, name]) => <li key={id}><button type="button" disabled={Boolean(busy)} onClick={() => pick(id)}>{busy === id ? <span class="spinner" /> : <Cpu size={24} strokeWidth={1.5} aria-hidden="true" />}{name}</button></li>)}</ul><p class="help">Not sure? The name is printed on the metal cover of the chip or on the back. ESPHome knows more than a thousand boards, plugs and switches.</p></>
      : found.boards.length ? <ul>{found.boards.slice(0, 20).map((b) => <li key={b.id}><button type="button" disabled={Boolean(busy)} onClick={() => pick(b.id)}><span class="disc">{busy === b.id ? <span class="spinner" /> : <Cpu size={22} aria-hidden="true" />}</span><span><strong>{b.name}</strong><span class="muted">{[b.maker, b.chip.toUpperCase()].filter(Boolean).join(', ')}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul>
        : <p class="muted">No board has that name. Try the name of its chip, such as ESP32-C3.</p>}
  </section>;
}

function NewDevice({ home }) {
  const [board, setBoard] = useState(null);
  const [form, setForm] = useState({ title: '', roomId: '', wifi: { ssid: '', password: '' } });
  const [parts, setParts] = useState([]);
  const [adding, setAdding] = useState(false);
  const [hasWifi, setHasWifi] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { rpc('esphome.list').then((a) => { if (a.state !== 'ready') goTo(LIST); else setHasWifi(a.wifi); }, () => goTo(LIST)); }, []);
  if (!board) return <BoardStep onPick={(b) => { setBoard(b); setParts([]); }} />;
  const make = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt('esphome.create', { title: form.title, roomId: form.roomId || null, boardId: board.id, parts, wifi: hasWifi ? null : form.wifi });
    setBusy(false);
    if (!r) return;
    if (r.problem) toast(`It’s made, but something doesn’t fit: ${r.problem}`, 'bad');
    goTo(`${LIST}-${encodeURIComponent(r.configuration)}`);
  };
  return <form class="card new-esp" onSubmit={make}>
    <div class="kind-head"><button type="button" class="round" aria-label="Back to all boards" onClick={() => setBoard(null)}><ChevronLeft size={22} aria-hidden="true" /></button><h2>{board.name}</h2></div>
    <div class="two-fields"><Field label="What do you call it?" placeholder="Garage door" value={form.title} maxLength={40} required onInput={(e) => setForm({ ...form, title: e.currentTarget.value })} />
      <Field label="Room">{(id) => <select id={id} value={form.roomId} onChange={(e) => setForm({ ...form, roomId: e.currentTarget.value })}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</Field></div>
    {!hasWifi && <div class="two-fields"><WifiFields value={form.wifi} onChange={(wifi) => setForm({ ...form, wifi })} /></div>}
    <div><p class="label">What’s connected to it?</p>
      {board.builtIn.length > 0 && <p class="help">{`Already in it: ${board.builtIn.join(', ')}.`}</p>}
      {parts.length > 0 && <ul class="esp-parts">{parts.map((p) => <li key={p.name}><span><strong>{p.name}</strong><span class="muted">{`${PARTS.find((x) => x.id === p.kind).name}, pin ${p.pin}`}</span></span><button type="button" class="round" aria-label={`Remove ${p.name}`} onClick={() => setParts(parts.filter((x) => x !== p))}><Trash2 size={18} /></button></li>)}</ul>}
      <Button icon={Plus} onClick={() => setAdding(true)}>{parts.length ? 'Add another part' : 'Add a part'}</Button></div>
    <div class="form-end"><Button type="submit" tone="primary" busy={busy} disabled={!parts.length && !board.builtIn.length}>Make it</Button></div>
    {adding && <PartSheet pins={board.pins} platform={board.platform} used={parts.map((p) => p.pin)} names={parts.map((p) => p.name)} onAdd={(p) => { if (parts.some((x) => x.name.toLowerCase() === p.name.toLowerCase())) { toast('Another part has that name already.', 'bad'); return false; } setParts([...parts, p]); return true; }} onClose={() => setAdding(false)} />}
  </form>;
}

// ---- one device -------------------------------------------------------------

/** The whole configuration as text, which ESPHome checks before it's saved. */
function ConfigSheet({ d, onSaved, onClose }) {
  const [content, setContent] = useState(d.content);
  const [problems, setProblems] = useState(null);
  const [busy, setBusy] = useState('');
  const [leaving, setLeaving] = useState(false);
  const area = useRef();
  const run = async (what) => {
    setBusy(what);
    const r = await attempt(`esphome.${what}`, { configuration: d.configuration, content, before: d.content });
    setBusy('');
    if (!r) return;
    setProblems(r.problems);
    if (what === 'save' && !r.problems.length) { toast('Saved. Install it to use it.'); onSaved(); onClose(); }
  };
  const show = (line) => {
    const el = area.current;
    const lines = content.split('\n');
    const start = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
    el.focus();
    el.setSelectionRange(start, start + (lines[line - 1]?.length ?? 0));
    el.scrollTop = Math.max(0, (line - 4) * parseFloat(getComputedStyle(el).lineHeight));
  };
  const tab = (e) => { if (e.key !== 'Tab' || e.shiftKey) return; e.preventDefault(); const el = e.currentTarget; el.setRangeText('  ', el.selectionStart, el.selectionEnd, 'end'); setContent(el.value); };
  const changed = content !== d.content;
  return <Sheet wide title="Configuration" sub={d.title} onClose={() => (changed ? setLeaving(true) : onClose())}
    footer={<><Button busy={busy === 'check'} onClick={() => run('check')}>Check</Button><Button tone="primary" busy={busy === 'save'} disabled={!changed} onClick={() => run('save')}>Save</Button></>}>
    <div class="esp-config"><p class="help"><Links text="Everything ESPHome can do goes in here. What to type is explained on https://esphome.io/components/ and it’s checked before it’s saved." /></p>
      {problems && (problems.length ? <ul class="esp-problems" role="alert">{problems.map((p, i) => <li key={i}>{p.line ? <button type="button" class="link" onClick={() => show(p.line)}>{`Line ${p.line}`}</button> : null}<span>{p.text}</span></li>)}</ul> : <p class="state state-ok" role="status">No mistakes found.</p>)}
      <textarea ref={area} aria-label="Configuration" value={content} spellcheck={false} autoCapitalize="off" autoComplete="off" wrap="off" onKeyDown={tab} onInput={(e) => { setContent(e.currentTarget.value); setProblems(null); }} /></div>
    {leaving && <Confirm title="Leave without saving?" text="Your changes to the configuration are lost." yes="Leave" onYes={onClose} onClose={() => setLeaving(false)} />}
  </Sheet>;
}

function NameSheet({ d, home, onSaved, onClose }) {
  const [title, setTitle] = useState(d.title);
  const [roomId, setRoom] = useState(d.roomId ?? '');
  const save = async (e) => { e.preventDefault(); if (await attempt('esphome.rename', { configuration: d.configuration, title, ...(!d.connected && { roomId: roomId || null }) }, 'Saved')) { onSaved(); onClose(); } };
  return <Sheet title="Name" onClose={onClose}><form onSubmit={save}><Field label="Name" help={d.installed ? 'The device uses the new name after you install it again.' : undefined} value={title} maxLength={40} required onInput={(e) => setTitle(e.currentTarget.value)} />
    {d.connected ? <p class="help">Its rooms are chosen per part, under Settings, Devices.</p> : <Field label="Room">{(id) => <select id={id} value={roomId} onChange={(e) => setRoom(e.currentTarget.value)}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</Field>}
    <div class="form-end"><Button type="submit" tone="primary">Save</Button></div></form></Sheet>;
}

/** Shows how far the builder is, and what it says for whoever wants to know. */
function Progress({ d, job, onStop }) {
  const what = job.waiting ? 'Waiting for its turn' : job.sending ? 'Sending it to the device' : 'Building the software';
  return <div class="esp-job"><div class="row-line"><strong role="status">{what}{job.percent != null && `, ${job.percent}%`}</strong><Button tone="quiet" icon={Square} onClick={onStop}>Stop</Button></div>
    <progress max="100" value={job.percent ?? undefined} aria-label={what} />
    <p class="help">{job.sending ? `Keep ${d.title} switched on.` : 'The first time takes longest, because ESPHome gets its tools. You can leave this page, it goes on by itself.'}</p>
    {job.lines?.length > 0 && <Log lines={job.lines} />}</div>;
}
const Log = ({ lines, open }) => <details class="esp-log" open={open}><summary>What ESPHome says</summary><pre ref={(el) => { if (el) el.scrollTop = el.scrollHeight; }}>{lines.slice(-80).join('\n')}</pre></details>;

/** After installing: waits until the device turns up on the network, then says what it became. */
function Joining({ d, onJoined }) {
  const [tries, setTries] = useState(0);
  const [host, setHost] = useState('');
  const [problem, setProblem] = useState('');
  const ask = async (extra) => {
    try { const r = await rpc('esphome.join', { configuration: d.configuration, ...extra }); if (r.joined) { onJoined(); return true; } setProblem(''); } catch (e) { setProblem(e.message); }
    return false;
  };
  useEffect(() => {
    let here = true;
    let timer;
    const go = async () => { const ok = await ask(); if (here && !ok) { setTries((n) => n + 1); timer = setTimeout(go, 6000); } };
    timer = setTimeout(go, 1500);
    return () => { here = false; clearTimeout(timer); };
  }, []);
  return <div class="esp-job"><p class="looking" role="status"><span class="spinner" />{`Waiting for ${d.title} to join your Wi-Fi…`}</p>
    {problem && <p class="notice">{problem}</p>}
    {tries > 2 && <><p class="help">{`Still nothing? Check the Wi-Fi name and password. If the board can’t connect, it makes a network of its own called “${d.title} Fallback Hotspot”, where you can fill them in again. The password for that is in the configuration, under “ap”.`}</p>
      <form class="inline-form" onSubmit={(e) => { e.preventDefault(); ask({ host }); }}><Field label="Or type its address" help="From your router’s list of devices." placeholder="192.168.1.20" value={host} onInput={(e) => setHost(e.currentTarget.value)} required /><Button type="submit">Connect</Button></form></>}</div>;
}

/** Getting the software onto the board: over Wi-Fi once it's in use, with a cable the first time. */
function Install({ d, reload }) {
  const [job, setJob] = useState(d.job);
  const ways = [d.online && { value: 'wifi', name: 'Wi-Fi', icon: Wifi }, { value: 'file', name: 'USB cable', icon: Usb }, d.ports.length > 0 && { value: 'usb', name: 'USB on the server', icon: Usb }].filter(Boolean);
  const [picked, setWay] = useState('');
  const way = ways.some((w) => w.value === picked) ? picked : d.online ? 'wifi' : d.ports.length ? 'usb' : 'file';
  const [port, setPort] = useState(d.ports[0]?.port ?? '');
  const [phase, setPhase] = useState(''); // '', 'made', 'joining' or 'in'
  const [busy, setBusy] = useState(false);
  const active = job?.state === 'busy';
  const before = useRef(d.content);
  // A change makes an earlier file, or an earlier "it's done", out of date.
  useEffect(() => { if (before.current !== d.content) { before.current = d.content; setPhase(''); if (!active) setJob(null); } }, [d.content]);
  useEffect(() => {
    if (!active) return undefined;
    let here = true;
    const look = async () => {
      const j = await rpc('esphome.job', { configuration: d.configuration }).catch(() => null);
      if (!here || !j) return;
      setJob(j);
      if (j.state === 'done') { setPhase(j.sends ? 'joining' : 'made'); reload(); }
    };
    look();
    const t = setInterval(look, 1500);
    return () => { here = false; clearInterval(t); };
  }, [active]);
  const start = async (how) => {
    setBusy(true);
    setPhase('');
    const ok = await attempt('esphome.build', { configuration: d.configuration, how, port });
    setBusy(false);
    if (ok) setJob({ state: 'busy', waiting: true, percent: null, lines: [] });
  };
  const stop = async () => { await attempt('esphome.stop', { configuration: d.configuration }, 'Stopped'); setJob(null); };
  if (active) return <section class="card"><Progress d={d} job={job} onStop={stop} /></section>;
  if (phase === 'joining') return <section class="card"><Joining d={d} onJoined={() => { setPhase('in'); reload(); }} /></section>;
  if (phase === 'in') return <section class="card"><h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{`${d.title} is in your home`}</h2><p class="muted">You can use its parts in rooms, activities, buttons and automations now.</p></section>;
  const file = way === 'file';
  const failed = job?.state === 'failed' && !phase;
  const pico = d.platform.startsWith('rp2');
  const current = d.installed && !d.changed && !d.update;
  return <section class="card esp-install"><h2>{!d.installed ? 'Put it on the board' : d.update ? 'Update available' : d.changed ? 'Changes to install' : 'It’s up to date'}</h2>
    {current && <p class="muted">{`ESPHome ${d.version || d.newest}. Nothing has changed since it was installed.`}</p>}
    {failed && <><p class="notice" role="alert">{job.sending ? `It’s built, but it couldn’t be sent to ${d.title}. Check that it has power and try again.` : 'ESPHome couldn’t build this. The last lines below say why.'}</p><FailedLog configuration={d.configuration} /></>}
    {ways.length > 1 && <Choice small label="How to install" value={way} options={ways} onChange={(v) => { setWay(v); setPhase(''); }} />}
    {way === 'usb' && d.ports.length > 1 && <Field label="Which USB port?">{(id) => <select id={id} value={port} onChange={(e) => setPort(e.currentTarget.value)}>{d.ports.map((p) => <option key={p.port} value={p.port}>{p.name}</option>)}</select>}</Field>}
    {file ? <ol class="esp-steps">
      <li class={phase === 'made' ? 'is-done' : ''}><span>Make the file with the software.</span>{phase !== 'made' && <Button tone="primary" busy={busy} onClick={() => start('file')}>Make the file</Button>}</li>
      <li><span>Download it to a computer with a USB port.</span>{phase === 'made' && (__PREVIEW__ ? <Button tone="primary" icon={Download} onClick={() => toast('The preview has no real file. The app downloads one here.')}>Download</Button> : <a class="btn btn-primary" href={`/esphome/${encodeURIComponent(d.configuration)}`} download><Download size={20} aria-hidden="true" />Download</a>)}</li>
      {pico ? <li><span>Hold the BOOTSEL button while you plug the board in. It shows up as a drive: copy the file to it.</span></li>
        : <li><span><Links text="Plug the board in with a USB cable. Open https://web.esphome.io in Chrome or Edge, choose Connect, then Install, and pick the file." /></span></li>}
      <li><span>When that’s finished, Porchlight adds it to your home.</span>{phase === 'made' && <Button onClick={() => setPhase('joining')}>It’s on the board</Button>}</li></ol>
      : <div class="form-end"><Button tone={current ? 'plain' : 'primary'} icon={way === 'wifi' ? Wifi : Usb} busy={busy} onClick={() => start(way)}>{current ? 'Install again' : d.update && way === 'wifi' ? 'Update' : 'Install'}</Button></div>}
    {!file && !d.connected && d.online && <div class="form-end"><Button onClick={() => setPhase('joining')}>Add it to Porchlight</Button></div>}
  </section>;
}
function FailedLog({ configuration }) {
  const [lines, setLines] = useState([]);
  useEffect(() => { rpc('esphome.job', { configuration }).then((j) => setLines(j?.lines ?? []), () => {}); }, [configuration]);
  return lines.length > 0 && <Log lines={lines} open />;
}

function OneDevice({ configuration, home }) {
  const [d, setD] = useState(null);
  const [gone, setGone] = useState('');
  const [open, setOpen] = useState('');
  const load = () => rpc('esphome.device', { configuration }).then(setD, (e) => setGone(e.message));
  useEffect(() => { load(); }, [configuration]);
  const back = [LIST, 'ESPHome'];
  if (gone) return <><PageHead title="ESPHome" back={back} /><Empty icon={Cpu} title="Can’t show this device" text={gone} /></>;
  if (!d) return <><PageHead title="ESPHome" back={back} /><p class="looking" role="status"><span class="spinner" />Opening it…</p></>;
  const close = () => setOpen('');
  const mine = home.devices.filter((x) => d.deviceIds.includes(x.id));
  return <><PageHead title={d.title} text={[lineOf({ ...d, job: null }, home)[0], d.boardName].filter(Boolean).join(', ')} back={back} icons><Button tone="danger-quiet" icon={Trash2} onClick={() => setOpen('remove')}>Remove</Button></PageHead><div class="section">
    {d.problem && <p class="notice">{`Its configuration has a mistake: ${d.problem}`}</p>}
    <div class="button-row"><Button icon={Plus} onClick={() => setOpen('part')}>Add a part</Button><Button icon={FileCode} onClick={() => setOpen('config')}>Configuration</Button><Button icon={Pencil} onClick={() => setOpen('name')}>{d.connected ? 'Name' : 'Name and room'}</Button></div>
    <Install key={d.configuration} d={d} reload={load} />
    {mine.length > 0 && <section class="card conn"><h2>In your home</h2><ul class="list">{mine.map((x) => <li key={x.id}><a class="list-main" href={devicePage(x)}><span class="disc"><KindIcon device={x} /></span><span><strong>{x.name}</strong><span class="muted">{status(x, home.home)}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>)}</ul></section>}
  </div>
  {open === 'part' && <PartSheet pins={d.pins} platform={d.platform} onClose={close} onAdd={async (part) => { const ok = await attempt('esphome.addPart', { configuration, part }, `${part.name} is added. Install it to use it.`); if (ok) await load(); return ok; }} />}
  {open === 'config' && <ConfigSheet d={d} onSaved={load} onClose={close} />}
  {open === 'name' && <NameSheet d={d} home={home} onSaved={load} onClose={close} />}
  {open === 'remove' && <Confirm title={`Remove ${d.title}?`} text={d.connected ? 'Its configuration is deleted, and it disappears from rooms, activities, scenes and automations. The board itself keeps running what’s on it.' : 'Its configuration is deleted. The board itself keeps running what’s on it.'} yes="Remove" onClose={close} onYes={async () => { if (await attempt('esphome.remove', { configuration, disconnect: true }, `${d.title} removed`)) goTo(LIST); }} />}
  </>;
}

/** Everything below Settings, ESPHome: "new", or the name of a configuration. */
export function EsphomePage({ what }) {
  const { home } = app;
  if (what === 'new') return <><PageHead title="Make a new device" back={[LIST, 'ESPHome']} /><div class="section"><NewDevice home={home} /></div></>;
  return <OneDevice key={what} configuration={what} home={home} />;
}
