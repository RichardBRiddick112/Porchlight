// What people add below the main part of a page, and how they arrange it. Everything here belongs to one account.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, ChevronRight, GripVertical, Minus, MoveHorizontal, Pause, Pencil, Play, Plus, SkipBack, SkipForward, SlidersHorizontal, X } from 'lucide-preact';
import { ANYWHERE, locksOf, offeredIn } from '../../server/core/pages.js';
import { SERVICES, visible } from './bar.jsx';
import { MakeButton, press, works } from './buttons.jsx';
import { CameraView, lostCamera } from './camera.jsx';
import { attempt, command, runScene } from './client.js';
import { DeviceSheet, TileControl } from './device.jsx';
import { Icon } from './icons.jsx';
import { isLit } from './lit.js';
import { TextForm } from './live-text.jsx';
import { MusicBox } from './music.jsx';
import { ONLINE } from './outside.js';
import { choicesFor, reading } from './page-choices.js';
import { SleepButton } from './natural-light.jsx';
import { Panel } from './panel.jsx';
import { goTo } from './route.js';
import { roomName } from './steps.jsx';
import { Button, Choice, Confirm, Field, Sheet, Slider } from './ui.jsx';
import { summaries, SUMMARY_NAMES } from './summary.js';
import { say } from './values.js';
import { clock, fromUnit, isOn, nearestStep, placeName, speedSteps, status, temp, toUnit } from './words.js';
import { openActivity } from './zones.jsx';

const capital = (t) => t.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/**
 * The items of a page, and what's needed to change them. Every change is saved right away.
 * @param activity the subsystem whose page itself this is about, which is the same for everyone. Without it, they're someone's own.
 */
export function usePage(home, page, activity) {
  const list = useList((activity ? activity.items : home.pages?.[page]) ?? [], (items) => (activity ? attempt('activity.items', { id: activity.id, items }) : attempt('page.save', { page, items })));
  const everyone = Boolean(activity);
  return { ...list, page, everyone, buttons: everyone || page === 'home' };
}
/** The favorites on the home page that everyone sees. */
export function useFavorites(home) {
  const list = useList(home.favorites, (items) => attempt('favorites.save', { items }));
  return { ...list, page: 'home:all', everyone: true, buttons: true };
}
/** The same for a page of the household's own. */
export function useCustom(p) {
  const list = useList(p.items, (items) => attempt('custom.items', { id: p.id, items }));
  return { ...list, page: `custom:${p.id}`, everyone: true, buttons: true };
}

/** A button has three sizes, and anything else has two. */
const nextSize = (i) => (i.type !== 'button' ? { ...i, wide: !i.wide } : i.small ? { ...i, small: false } : i.wide ? { ...i, wide: false, small: true } : { ...i, wide: true });

export const shortId = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(36);
/** A list that can be arranged. @param store saves it, and gives undefined if that didn't work */
export function useList(saved, store) {
  const [draft, setDraft] = useState(null); // only while editing
  const [picked, pick] = useState(null);
  const editing = draft !== null;
  const items = draft ?? saved;
  const save = async (list) => { if (await store(list) === undefined) setDraft(saved); };
  const put = (list, keep = true) => { setDraft(list); if (keep) save(list); };
  const at = items.findIndex((i) => i.id === picked);
  const swap = (from, to) => { const next = [...items]; next.splice(to, 0, ...next.splice(from, 1)); return next; };
  return {
    items, editing, picked: at < 0 ? null : items[at], pick, at,
    start: () => { setDraft(saved); pick(null); },
    done: () => { setDraft(null); pick(null); },
    move: (by) => put(swap(at, at + by)),
    /** While dragging, nothing is saved until the finger lets go. */
    drag: (id, overId) => { const [from, to] = [id, overId].map((x) => items.findIndex((i) => i.id === x)); if (from >= 0 && to >= 0 && from !== to) put(swap(from, to), false); },
    drop: () => save(items),
    widen: () => put(items.map((i, n) => (n === at ? nextSize(i) : i))),
    remove: () => { pick(items[at + 1]?.id ?? items[at - 1]?.id ?? null); put(items.filter((_, n) => n !== at)); },
    add: (item) => { const next = { id: shortId(), wide: false, ...item }; put([...items, next]); pick(next.id); },
    change: (item) => put(items.map((i) => (i.id === item.id ? item : i))),
    clear: () => { pick(null); put([]); },
  };
}

// ---- one item ------------------------------------------------------------

function Clock({ home }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t); }, []);
  return <strong class="item-value">{clock(now, home.home)}</strong>;
}

function Sources({ d }) {
  const [open, setOpen] = useState(false);
  const now = d.meta.sources?.find((x) => x.id === d.state.source)?.name;
  return <><button type="button" class="item-press" disabled={!d.online} aria-haspopup="dialog" onClick={() => setOpen(true)}><strong class="item-value">{now ?? 'Choose'}</strong><span class="item-name">{d.name}</span></button>
    {open && <Sheet title={d.name} onClose={() => setOpen(false)}><div class="chips">{(d.meta.sources ?? []).map((x) => <button type="button" key={x.id} aria-pressed={x.id === d.state.source} onClick={() => { command(d, { source: x.id }); setOpen(false); }}>{x.name}</button>)}</div></Sheet>}</>;
}

/** The name opens everything else the device can do. */
const Name = ({ d, onOpen, children }) => <button type="button" class="item-name" aria-label={`${d.name}, ${children ?? ''}. Open controls`} onClick={() => onOpen(d.id)}>{d.name}</button>;

function DeviceItem({ d, show, home, onOpen }) {
  const go = (set) => command(d, set);
  const s = d.state;
  const { units } = home.home;
  if (show === 'picture') return d.online ? <div class="item-picture"><CameraView d={d} plain /><button type="button" aria-label={`${d.name}. Open`} onClick={() => onOpen(d.id)}><span>{d.name}</span></button></div> : <p class="item-text">{lostCamera(home, d)}</p>;
  if (show.startsWith('read:')) { const r = reading(d, show.slice(5), home.home); return <button type="button" class={`item-press ${r.alarm ? 'is-alarm' : ''}`} onClick={() => onOpen(d.id)}><strong class="item-value">{r.value}</strong><span class="item-name">{r.name}</span></button>; }
  if (show.startsWith('key:')) { const k = d.meta.extraKeys?.find((x) => x.id === show.slice(4)); return <button type="button" class="item-press" disabled={!d.online || !k} onClick={() => go({ key: k.id })}><strong class="item-value">{k?.name ?? 'Button removed'}</strong><span class="item-name">{d.name}</span></button>; }
  if (show === 'music') return d.meta.browse ? <MusicBox d={d} name /> : <Name d={d} onOpen={onOpen}>controls</Name>;
  if (show === 'source') return <Sources d={d} />;
  if (!d.online) return <button type="button" class="item-press" onClick={() => onOpen(d.id)}><strong class="item-value">Not responding</strong><span class="item-name">{d.name}</span></button>;
  if (show === 'brightness') return <Slider name={`Brightness, ${d.name}`} label={<Name d={d} onOpen={onOpen}>brightness</Name>} min={0} value={isOn(d) ? s.brightness ?? 100 : 0} show={(v) => (v < 1 ? 'Off' : `${Math.round(v)}%`)} onChange={(v) => go(v < 1 && d.caps.includes('on') ? { on: false } : { brightness: Math.max(1, v) })} />;
  if (show === 'volume') return <Slider name={`Volume, ${d.name}`} label={<Name d={d} onOpen={onOpen}>volume</Name>} max={d.meta.maxVolume} show={d.meta.maxVolume ? (v) => String(Math.round(v)) : undefined} value={s.volume ?? 0} onChange={(volume) => go({ volume })} />;
  if (show === 'position') return <Slider name={`How far open, ${d.name}`} label={<Name d={d} onOpen={onOpen}>how far open</Name>} value={s.position ?? 0} onChange={(position) => go({ position })} />;
  if (show === 'speed') return <div class="item-stack"><Name d={d} onOpen={onOpen}>speed</Name><Choice small label={`Speed, ${d.name}`} value={s.on && s.speed ? nearestStep(s.speed, d.meta.speeds).value : 0} options={[...(d.caps.includes('on') ? [{ value: 0, name: 'Off' }] : []), ...speedSteps(d.meta.speeds)]} onChange={(speed) => go(speed ? { speed } : { on: false })} /></div>;
  if (show === 'mode') return <div class="item-stack"><Name d={d} onOpen={onOpen}>mode</Name><Choice small label={`Mode, ${d.name}`} value={s.mode} options={(d.meta.modes ?? []).map((m) => ({ value: m, name: capital(m) }))} onChange={(mode) => go({ mode })} /></div>;
  if (show === 'target') {
    // Set to heat and cool at once, it has two temperatures, and those are in its own controls.
    const one = s.target != null && s.mode !== 'off' && !(d.caps.includes('range') && s.mode === 'auto');
    const nudge = (by) => go({ target: fromUnit(toUnit(s.target, units) + by * (units === 'F' ? 1 : 0.5), units) });
    return <div class="item-line"><button type="button" class="item-press" onClick={() => onOpen(d.id)}><strong class="item-value">{s.temperature == null ? capital(s.mode ?? 'Ready') : `${temp(s.temperature, units)} now`}</strong><span class="item-name">{d.name}</span></button>
      {one ? <div class="item-nudge"><button type="button" class="key" aria-label={`Cooler, ${d.name}`} onClick={() => nudge(-1)}><Minus size={20} aria-hidden="true" /></button><span>{temp(s.target, units)}</span><button type="button" class="key" aria-label={`Warmer, ${d.name}`} onClick={() => nudge(1)}><Plus size={20} aria-hidden="true" /></button></div> : <TileControl d={d} />}</div>;
  }
  if (show === 'playback') {
    const playing = s.playback === 'playing';
    const skip = d.caps.includes('skip');
    const key = (label, I, playback) => <button type="button" class="key" aria-label={`${label}, ${d.name}`} onClick={() => go({ playback })}><I size={20} aria-hidden="true" /></button>;
    return <div class="item-line"><button type="button" class="item-press" onClick={() => onOpen(d.id)}><strong class="item-title">{s.title || status(d, home.home)}</strong><span class="item-name">{s.artist ? `${s.artist}, ${d.name}` : d.name}</span></button><div class="item-nudge">{skip && key('Previous', SkipBack, 'previous')}{key(playing ? 'Pause' : 'Play', playing ? Pause : Play, playing ? 'pause' : 'play')}{skip && key('Next', SkipForward, 'next')}</div></div>;
  }
  // On or off, locks, garage doors and blinds: what it's doing, and the one button that changes it.
  return <div class="item-line"><button type="button" class="item-press" onClick={() => onOpen(d.id)}><strong class="item-value">{show === 'power' ? (isOn(d) ? 'On' : 'Off') : status(d, home.home)}</strong><span class="item-name">{d.name}</span></button><TileControl d={d} /></div>;
}

const linkName = (home, to) => { const [page, id] = to.split('/'); return page === 'page' ? home.customPages.find((p) => p.id === id)?.name : page === 'see' ? (SERVICES[id] ?? ONLINE[id])?.name : home.rooms.find((r) => r.id === id)?.name; };
const Press = ({ label, name, onClick }) => <button type="button" class="item-press" onClick={onClick}><strong class="item-title">{label}</strong><span class="item-name">{name}</span></button>;

function OwnButton({ item, home, page }) {
  const lit = isLit(item, home.devices);
  const line = say(item.text, home);
  return <button type="button" class={`own-button tone-${item.tone} ${lit ? 'is-lit' : ''}`} aria-pressed={lit} aria-label={line ? `${item.name}, ${line}` : undefined} disabled={!works(item)} onClick={() => press(item, 'page.press', { page, id: item.id })}>{item.icon && <Icon name={item.icon} size={item.small ? 24 : 28} strokeWidth={1.5} />}<span class="own-words">{(!line || !item.only) && <b>{item.name}</b>}{line && <small class={item.only ? 'is-only' : ''}>{line}</small>}</span></button>;
}

/** One thing about the whole home, summed up. */
function Summary({ of, home }) {
  const s = summaries(home)[of];
  return <button type="button" class={`item-press item-summary ${s?.alert ? 'is-alert' : ''}`} onClick={() => goTo(`#/see/${of}`)}>{s && <s.icon size={34} strokeWidth={1.3} aria-hidden="true" />}<strong>{s?.title ?? (SERVICES[of] ?? ONLINE[of]).name}</strong><span class="item-name">{s?.text ?? 'Nothing connected'}</span></button>;
}

function Item({ item, home, onOpen, page }) {
  if (item.type === 'summary') return <Summary of={item.of} home={home} />;
  if (item.type === 'button') return <OwnButton item={item} home={home} page={page} />;
  if (item.type === 'text') return <p class="item-words">{say(item.text, home) || '–'}</p>;
  if (item.type === 'heading') return <h2 class="item-heading">{item.text}</h2>;
  if (item.type === 'clock') return <div class="item-press"><Clock home={home} /><span class="item-name">{new Intl.DateTimeFormat('en-US', { timeZone: home.home.tz, weekday: 'long', month: 'long', day: 'numeric' }).format(new Date())}</span></div>;
  if (item.type === 'link') return <Press label={linkName(home, item.to)} name="Go to this page" onClick={() => goTo(`#/${item.to}`)} />;
  if (item.type === 'sleep') return <SleepButton id={item.groupId} home={home} />;
  if (item.type === 'scene') { const scene = home.scenes.find((s) => s.id === item.sceneId); return scene && <Press label={scene.name} name="Scene" onClick={() => runScene(scene)} />; }
  if (item.type === 'activity') { const a = home.activities.find((x) => x.id === item.activityId); return a && <Press label={a.name} name="Activity" onClick={() => openActivity(home, a)} />; }
  const d = home.devices.find((x) => x.id === item.deviceId);
  return d && <DeviceItem d={d} show={item.show} home={home} onOpen={onOpen} />;
}

/** What to call an item while arranging, for people who can't see it. */
function itemName(item, home) {
  if (item.type === 'device') { const d = home.devices.find((x) => x.id === item.deviceId); return d ? `${d.name}, ${choicesFor(d, home.home).find((c) => c.show === item.show)?.name ?? 'reading'}` : 'Removed device'; }
  return { summary: SUMMARY_NAMES[item.of], sleep: `Sleep, ${home.naturalLight.groups.find((g) => g.id === item.groupId)?.name ?? ''}`, button: item.name, text: item.type === 'text' && (say(item.text, home) || 'Text'), heading: item.text, clock: 'Clock', link: item.type === 'link' && linkName(home, item.to), scene: home.scenes.find((s) => s.id === item.sceneId)?.name, activity: home.activities.find((a) => a.id === item.activityId)?.name }[item.type] ?? 'Item';
}

// ---- adding --------------------------------------------------------------

function AddSheet({ home, roomId, page, everyone, buttons, onButton, onText, onAdd, onClose }) {
  const [step, setStep] = useState(null); // a device, 'heading' or 'link'
  const [text, setText] = useState('');
  const room = home.rooms.find((r) => r.id === roomId);
  const atDoor = locksOf(visible(home), home.activities.find((a) => `activity:${a.id}` === page)?.deviceIds ?? []);
  const devices = visible(home).filter((d) => !atDoor.includes(d) && offeredIn(home, roomId, d) && choicesFor(d, home.home).length);
  const Row = ({ name, now, onClick }) => <li><button type="button" onClick={onClick}><span>{name}</span><span class="muted">{now}</span><ChevronRight size={18} aria-hidden="true" /></button></li>;
  const Group = ({ title, children }) => <section><h3>{title}</h3><ul>{children}</ul></section>;
  const add = (item) => { onAdd(item); onClose(); };
  if (step === 'heading') return <Sheet title="Heading" onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); add({ type: 'heading', text: text.trim(), wide: true }); }}>
    <Field label="What should it say?" value={text} maxLength={40} placeholder="Lights" onInput={(e) => setText(e.currentTarget.value)} required /><div class="form-end"><Button onClick={() => setStep(null)}>Back</Button><Button type="submit" tone="primary" disabled={!text.trim()}>Add</Button></div></form></Sheet>;
  if (step === 'link') return <Sheet title="Shortcut" sub="Which page should it open?" onClose={onClose}><div class="pick-list">
    <Group title="Whole home">{Object.entries(SERVICES).filter(([, s]) => home.devices.some((d) => !d.hidden && s.has(d))).map(([key, s]) => <Row key={key} name={s.name} onClick={() => add({ type: 'link', to: `see/${key}` })} />)}{[home.weather && 'weather', home.calendar.any && 'calendar'].filter(Boolean).map((key) => <Row key={key} name={ONLINE[key].name} onClick={() => add({ type: 'link', to: `see/${key}` })} />)}</Group>
    <Group title="Rooms">{home.rooms.map((r) => <Row key={r.id} name={r.name} onClick={() => add({ type: 'link', to: `rooms/${r.id}` })} />)}</Group>
    {home.customPages.some((p) => `custom:${p.id}` !== page) && <Group title="Your own pages">{home.customPages.filter((p) => `custom:${p.id}` !== page).map((p) => <Row key={p.id} name={p.name} onClick={() => add({ type: 'link', to: `page/${p.id}` })} />)}</Group>}</div></Sheet>;
  const d = step && home.devices.find((x) => x.id === step);
  if (d) return <Sheet title={d.name} sub="What do you want to show?" onClose={onClose} footer={<Button onClick={() => setStep(null)}>Back</Button>}><div class="pick-list"><ul>{choicesFor(d, home.home).map((c) => <Row key={c.show} name={c.name} now={c.now} onClick={() => add({ type: 'device', deviceId: d.id, show: c.show, wide: Boolean(c.wide) })} />)}</ul></div></Sheet>;
  const row = (x) => <Row key={x.id} name={roomId === ANYWHERE ? roomName(home, x) : x.name} now={status(x, home.home)} onClick={() => setStep(x.id)} />;
  const [here, shared] = [devices.filter((x) => x.roomId), devices.filter((x) => !x.roomId)];
  const others = home.activities.filter((a) => (roomId === ANYWHERE || a.roomId === roomId) && `activity:${a.id}` !== page);
  return <Sheet title="Add to this page" sub={everyone ? 'Everyone in your home will see it.' : 'Only you will see it.'} onClose={onClose}><div class="pick-list">
    {buttons && <Group title="Make your own"><Row name="Button" now="Any command, or several" onClick={onButton} /></Group>}
    {roomId === ANYWHERE && <Group title="Whole home">{Object.entries(summaries(home)).map(([of, s]) => <Row key={of} name={SUMMARY_NAMES[of]} now={s.title} onClick={() => add({ type: 'summary', of })} />)}</Group>}
    {roomId === ANYWHERE && !(home.weather && home.calendar.any) && <p class="help">{home.weather || home.user.role !== 'owner' ? 'Your calendar' : home.calendar.any ? 'The weather' : 'The weather and your calendar'} can be here too. Connect {home.weather || home.calendar.any || home.user.role !== 'owner' ? 'it' : 'them'} in <a href="#/settings/online">Settings, Weather and calendars</a>.</p>}
    {atDoor.length > 0 && <Group title="Open this door">{atDoor.map(row)}</Group>}
    {here.length > 0 && <Group title={room?.name ?? 'Your devices'}>{here.map(row)}</Group>}
    {Object.entries(Object.groupBy(shared, (x) => (room ? placeName(home, x) : 'Shared or without a room'))).map(([title, list]) => <Group key={title} title={title}>{list.map(row)}</Group>)}
    {others.length > 0 && <Group title="Activities">{others.map((a) => <Row key={a.id} name={a.name} now={room ? '' : home.rooms.find((r) => r.id === a.roomId)?.name} onClick={() => add({ type: 'activity', activityId: a.id })} />)}</Group>}
    {home.scenes.length > 0 && <Group title="Scenes">{home.scenes.map((s) => <Row key={s.id} name={s.name} onClick={() => add({ type: 'scene', sceneId: s.id })} />)}</Group>}
    {home.naturalLight.on && home.naturalLight.groups.length > 0 && <Group title="Natural light">{home.naturalLight.groups.map((g) => <Row key={g.id} name={`Sleep, ${g.name}`} now="Dim and warm until morning" onClick={() => add({ type: 'sleep', groupId: g.id })} />)}</Group>}
    <Group title="Other"><Row name="Heading" onClick={() => setStep('heading')} /><Row name="Text" now="Your words or live values" onClick={onText} /><Row name="Clock" onClick={() => add({ type: 'clock' })} /><Row name="Shortcut to another page" onClick={() => setStep('link')} /></Group>
    {home.user.role === 'owner' && room && <p class="help">Missing something from another room? Open it under <a href="#/settings/devices">Devices</a>, choose <em>Name and room</em>, and set its room to “Shared by rooms”.</p>}
  </div></Sheet>;
}

// ---- the page's own parts ------------------------------------------------

export const EditButton = ({ onClick }) => <button type="button" class="zone-button" aria-label="Edit" onClick={onClick}><SlidersHorizontal size={20} aria-hidden="true" /><span>Edit</span></button>;

/** What the header shows while editing. */
export function EditHead({ edit }) {
  const [asking, setAsking] = useState(false);
  const atHome = edit.page?.startsWith('home');
  return <><button type="button" class="zone-button is-filled" disabled={edit.isRow ? !edit.own : !edit.items.length} onClick={() => setAsking(true)}>{edit.isRow ? 'Start over' : edit.everyone || atHome ? 'Remove all' : 'Back to simple'}</button><span class="zone-gap" /><button type="button" class="zone-button is-main" onClick={edit.done}>Done</button>
    {asking && edit.isRow && <Confirm title="Go back to the standard buttons?" text="The buttons you added or moved go away for everyone in your home." yes="Start over" onYes={edit.clear} onClose={() => setAsking(false)} />}
    {asking && !edit.isRow && <Confirm title={edit.everyone && !atHome ? 'Remove every button from this page?' : edit.everyone ? 'Remove the favorites for everyone?' : 'Remove everything you added?'} text={edit.everyone && atHome ? 'They go away for everyone in your home. Favorites that people added for themselves stay.' : edit.everyone ? 'They go away for everyone in your home. What people added to their own widgets bar stays.' : 'This page goes back to how it started. Only your own view changes.'} yes="Remove everything" onYes={edit.clear} onClose={() => setAsking(false)} />}</>;
}

/** Moving things around by their dots. @returns what each grip needs, given the id of what it moves */
export function useDrag(edit) {
  const dragging = useRef(null);
  const over = (e) => {
    const drag = dragging.current;
    if (!drag) return;
    const id = document.elementsFromPoint(e.clientX, e.clientY).map((el) => el.closest?.('[data-item]')?.dataset.item).find((x) => x && x !== drag.id);
    // Items have different sizes, so after trading places the finger can still be on the same one. It counts again once it has left.
    if (id !== drag.last) { drag.last = id; if (id) { drag.moved = true; edit.drag(drag.id, id); } }
  };
  const letGo = () => { const drag = dragging.current; dragging.current = null; if (drag?.moved) edit.drop(); };
  const grip = (id) => ({ onPointerDown: (e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); dragging.current = { id }; edit.pick(id); }, onPointerMove: over, onPointerUp: letGo, onPointerCancel: letGo });
  return [grip, dragging];
}

/** The items themselves, which can be picked and dragged while editing. @param props.usable how many of them react */
export function ItemGrid({ edit, home, usable = Infinity }) {
  const [openId, setOpen] = useState(null);
  const box = useRef();
  const [grip, dragging] = useDrag(edit);
  const { items, editing, picked } = edit;
  useEffect(() => { if (editing && picked && !dragging.current) box.current?.querySelector('.is-picked')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); }, [picked?.id, editing]);
  if (!items.length) return editing ? <p class="items-empty">{edit.page.startsWith('home') ? 'No favorites yet. Choose Add to put a button, light or reading here.' : edit.everyone ? 'This page is blank. Choose Add to put your first button, light or reading here.' : 'Choose Add to put lights, readings or buttons here.'}</p> : null;
  return <><div class="items" ref={box}>{items.map((item, n) => <div key={`${item.page ?? ''}${item.id}`} data-item={item.id} class={`item ${item.wide || item.type === 'heading' ? 'is-wide' : item.small ? 'is-small' : ''} ${item.type === 'button' ? 'is-button' : ''} ${item.type === 'heading' ? 'is-heading' : ''} ${editing && picked?.id === item.id ? 'is-picked' : ''}`}>
      <div class="item-in" inert={editing || n >= usable}><Item item={item} home={home} page={item.page ?? edit.page} onOpen={setOpen} /></div>
      {editing && <><button type="button" class="item-pick" aria-pressed={picked?.id === item.id} aria-label={itemName(item, home)} onClick={() => edit.pick(item.id)} />
        <span class="item-grip" aria-hidden="true" {...grip(item.id)}><GripVertical size={20} /></span></>}
    </div>)}</div>
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}</>;
}

/** The widgets bar: someone's own items, in the panel that slides up. */
export const PageItems = ({ edit, home }) => (edit.items.length || edit.editing) && <Panel editing={edit.editing} count={edit.items.length} order={edit.items.map((i) => `${i.id}${i.wide}`).join()}>{(usable) => <ItemGrid edit={edit} home={home} usable={usable} />}</Panel>;

export const Tool = ({ label, icon: I, onClick, off }) => <button type="button" disabled={off} onClick={onClick}><I size={22} aria-hidden="true" />{label}</button>;

/** The buttons at the bottom while editing. */
export function EditTools({ edit, home, roomId }) {
  const [adding, setAdding] = useState(false);
  const [making, setMaking] = useState(null); // the button that's being made or changed
  const { picked, at, items } = edit;
  const tool = (label, icon, onClick, off) => <Tool label={label} icon={icon} onClick={onClick} off={off} />;
  return <div class="page-tools" role="toolbar" aria-label="Arrange this page">
    {tool('Earlier', ArrowUp, () => edit.move(-1), !picked || at === 0)}{tool('Later', ArrowDown, () => edit.move(1), !picked || at === items.length - 1)}
    {tool(picked?.type === 'button' ? 'Size' : picked?.wide ? 'Narrower' : 'Wider', MoveHorizontal, edit.widen, !picked || picked.type === 'heading')}{(edit.buttons || picked?.type === 'text') && tool('Change', Pencil, () => setMaking(picked), !['button', 'text'].includes(picked?.type))}{tool('Remove', X, edit.remove, !picked)}{tool('Add', Plus, () => setAdding(true))}
    {adding && <AddSheet home={home} roomId={roomId} page={edit.page} everyone={edit.everyone} buttons={edit.buttons} onButton={() => { setAdding(false); setMaking({}); }} onText={() => { setAdding(false); setMaking({ type: 'text', wide: true }); }} onAdd={edit.add} onClose={() => setAdding(false)} />}
    {making?.type === 'text' ? <TextForm item={making} home={home} roomId={roomId} onSave={(t) => { if (t.id) edit.change(t); else edit.add(t); setMaking(null); }} onClose={() => setMaking(null)} />
      : making && <MakeButton key={making.id ?? 'new'} button={making} everyone={edit.everyone} home={home} roomId={roomId} onSave={(b) => { if (b.id) edit.change(b); else edit.add({ ...b, type: 'button' }); setMaking(null); }} onClose={() => setMaking(null)} />}
  </div>;
}
