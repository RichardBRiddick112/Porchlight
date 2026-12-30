// The row of buttons above the arrows. By itself it shows the buttons of the device in charge, the handiest first. Once the owner
// changes it, it's a list of their own (activity.buttons), where a button can do anything a step of an activity can.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, GripVertical, Pencil, Plus, X } from 'lucide-preact';
import { offeredIn, TONES } from '../../server/core/pages.js';
import { app, attempt, command } from './client.js';
import { IconChoice } from './icons.jsx';
import { busy } from './lit.js';
import { LiveText } from './live-text.jsx';
import { shortId, Tool, useDrag, useList } from './page-items.jsx';
import { canDo, commandsFor, roomName, StepList } from './steps.jsx';
import { Button, Field, Sheet } from './ui.jsx';
import { buttonPages, handyFirst, otherKeys, shortName } from './words.js';

const keyStep = (d, k) => ({ type: 'device', deviceId: d.id, set: { key: k.id } });
const MOST = 60; // the server takes no more
/** What the row shows as long as nobody changed it. */
const byItself = (d) => (d ? handyFirst(otherKeys(d)).slice(0, MOST).map((k) => ({ id: `auto-${k.id}`, name: k.short, full: k.name, steps: [keyStep(d, k)] })) : []);
const rowOf = (activity, d) => activity.buttons ?? byItself(d);

/** One press of a device's button goes straight there. Anything more is up to the server, which knows the steps.
 *  @param action what to ask the server for, with `args` */
export function press(b, action, args) {
  const [s] = b.steps;
  const d = b.steps.length === 1 && s.type === 'device' && (s.times ?? 1) === 1 && s.set.raw === undefined && app.home.devices.find((x) => x.id === s.deviceId);
  return d ? command(d, s.set) : attempt(action, args);
}
const pressTop = (activity, b) => press(b, 'activity.press', { id: activity.id, buttonId: b.id });
/** A button works as long as one of the devices it's for does. */
export const works = (b) => { const ids = b.steps.filter((s) => s.type === 'device').map((s) => s.deviceId); return ids.length < b.steps.length || app.home.devices.some((d) => ids.includes(d.id) && d.online); };

const LINE = 46;
const GAP = 8;
/** How many lines there's room for next to everything else, with the arrows as large as they get. */
function linesIn(around, own) {
  const gap = parseFloat(getComputedStyle(around).rowGap) || 0;
  const others = [...around.children].filter((el) => el !== own);
  const ring = Math.max(112, Math.min(around.clientWidth - 140, 300)); // the same as --ring in the styles
  const taken = others.reduce((sum, el) => sum + gap + (el.classList.contains('remote-main') ? ring : el.offsetHeight), 0);
  return Math.max(1, Math.min(3, Math.floor((around.clientHeight - taken + GAP) / (LINE + GAP))));
}

/** @param props.d the device in charge, if there is one */
export function ButtonRow({ d, activity }) {
  const box = useRef();
  const [size, setSize] = useState({ width: 340, lines: 1 });
  const [at, setAt] = useState(0);
  const list = rowOf(activity, d);
  const pages = buttonPages(list.map((b) => b.name), size);
  const page = Math.min(at, pages.length - 1);
  // Every page is as tall as the first, so the arrows below don't jump.
  const tall = pages.length ? pages[0].length * (LINE + GAP) - GAP : 0;
  useLayoutEffect(() => {
    const around = box.current?.parentElement;
    if (!around) return undefined;
    const measure = () => { const next = { width: Math.min(around.clientWidth, 560), lines: linesIn(around, box.current) }; setSize((old) => (old.width === next.width && old.lines === next.lines ? old : next)); };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(around);
    return () => watch.disconnect();
  }, [list.length > 0]);
  // The remote shares out the rest of the space.
  useLayoutEffect(() => { box.current?.parentElement.style.setProperty('--buttons', `${tall}px`); }, [tall]);
  if (!list.length) return null;
  const turn = (by, label, I) => pages.length > 1 && <button type="button" class="remote-turn" aria-label={label} disabled={!pages[page + by]} onClick={() => setAt(page + by)}><I size={24} aria-hidden="true" /></button>;
  return <div class="remote-extra" ref={box} role="group" aria-label={pages.length > 1 ? `Buttons, page ${page + 1} of ${pages.length}` : 'Buttons'}>
    {turn(-1, 'Previous buttons', ChevronLeft)}
    <div class="remote-lines" style={{ height: `${tall}px` }}>{(pages[page] ?? []).map((line) => <div key={line[0]}>{line.map((n) => { const b = list[n]; return <button type="button" key={b.id} class="key-pill" aria-label={b.full ?? b.name} disabled={!works(b)} onClick={() => pressTop(activity, b)}><span>{b.name}</span></button>; })}</div>)}</div>
    {turn(1, 'More buttons', ChevronRight)}
    {pages.length > 1 && <div class="remote-dots" aria-hidden="true">{pages.map((_, n) => <i key={n} class={n === page ? 'is-now' : ''} />)}</div>}
  </div>;
}

/** The whole row at once, for a screen without room for it. */
export function AllButtons({ d, activity, onClose }) {
  return <Sheet title="More buttons" onClose={onClose}><div class="chips">{rowOf(activity, d).map((b) => <button type="button" key={b.id} disabled={!works(b)} onClick={() => pressTop(activity, b)}>{b.full ?? b.name}</button>)}</div></Sheet>;
}

// ---- changing the row ----------------------------------------------------

const plain = (list) => list.map(({ id, name, steps }) => ({ id: /^[\w-]{1,40}$/.test(id) ? id : shortId(), name, steps }));

/** The owner's list, or what's there by itself to begin with. Every change is saved right away. */
export function useButtons(activity, d) {
  const list = useList(plain(rowOf(activity, d)), (buttons) => attempt('activity.buttons', { id: activity.id, buttons: plain(buttons) }));
  return {
    ...list, everyone: true, isRow: true, own: Boolean(activity.buttons),
    clear: async () => { if (await attempt('activity.buttons', { id: activity.id, buttons: null })) list.done(); },
  };
}

export function ButtonGrid({ edit }) {
  const [grip] = useDrag(edit);
  return <div class="button-grid">{edit.items.length ? edit.items.map((b) => <div key={b.id} data-item={b.id} class={`button-edit ${edit.picked?.id === b.id ? 'is-picked' : ''}`}>
    <button type="button" aria-pressed={edit.picked?.id === b.id} onClick={() => edit.pick(b.id)}>{b.name}</button><span aria-hidden="true" {...grip(b.id)}><GripVertical size={18} /></span></div>)
    : <p class="items-empty">Choose Add to put a button here, such as a sound mode of your receiver.</p>}</div>;
}

export function ButtonTools({ edit, home, activity, control }) {
  const [form, setForm] = useState(null); // 'add', or the button that's being changed
  const { picked, at, items } = edit;
  const save = (b) => { if (b.id) edit.change(b); else edit.add(b); setForm(null); };
  return <div class="page-tools" role="toolbar" aria-label="Arrange the top buttons">
    <Tool label="Earlier" icon={ArrowLeft} onClick={() => edit.move(-1)} off={!picked || at === 0} /><Tool label="Later" icon={ArrowRight} onClick={() => edit.move(1)} off={!picked || at === items.length - 1} />
    <Tool label="Change" icon={Pencil} onClick={() => setForm(picked)} off={!picked} /><Tool label="Remove" icon={X} onClick={edit.remove} off={!picked} /><Tool label="Add" icon={Plus} onClick={() => setForm('add')} />
    {form === 'add' ? <AddButton home={home} activity={activity} control={control} onPick={setForm} onClose={() => setForm(null)} />
      : form && <ButtonForm button={form} home={home} roomId={activity.roomId} onBack={form.id ? null : () => setForm('add')} onSave={save} onClose={() => setForm(null)} />}
  </div>;
}

const Row = ({ name, now, onClick }) => <li><button type="button" onClick={onClick}><span>{name}</span>{now && <span class="muted">{now}</span>}<ChevronRight size={18} aria-hidden="true" /></button></li>;
const Group = ({ title, children }) => <section><h3>{title}</h3><ul>{children}</ul></section>;

/** Two taps: which device, and which of its commands. */
function AddButton({ home, activity, control, everyone = true, onPick, onClose }) {
  const [id, setId] = useState(null);
  const d = home.devices.find((x) => x.id === id);
  // Sound modes and the like are what these buttons are for, so they come first.
  const order = ([group]) => (group === 'More buttons' ? 0 : group === 'Power' ? 2 : 1);
  if (d) return <Sheet key={d.id} title={d.name} sub="What should the button do?" onClose={onClose} footer={<Button onClick={() => setId(null)}>Back</Button>}><div class="pick-list">
    {commandsFor(d).toSorted((x, y) => order(x) - order(y)).map(([group, list]) => <Group key={group} title={group === 'More buttons' ? 'Its own buttons' : group}>{list.map((c) => <Row key={c.key} name={c.name} onClick={() => onPick({ name: 'raw' in c.set ? '' : shortName(c.name), steps: [{ type: 'device', deviceId: d.id, set: c.set }] })} />)}</Group>)}
    {d.kind === 'lock' && <p class="help">A button like this can’t unlock a door. To unlock it from a page, choose Add there, then {d.name}, then <em>Lock and unlock</em>. It asks before it unlocks.</p>}</div></Sheet>;
  const usable = home.devices.filter((x) => !x.hidden && canDo(x) && (offeredIn(home, activity.roomId, x) || activity.deviceIds.includes(x.id)));
  const [here, others] = [usable.filter((x) => activity.deviceIds.includes(x.id)).sort((x) => (x.id === control?.id ? -1 : 0)), usable.filter((x) => !activity.deviceIds.includes(x.id))];
  const row = (x) => <Row key={x.id} name={roomName(home, x)} onClick={() => setId(x.id)} />;
  return <Sheet title="Add a button" sub={everyone ? 'Everyone in your home will see it.' : 'Only you will see it.'} onClose={onClose}><div class="pick-list">
    {here.length > 0 && <Group title="Used by this activity">{here.map(row)}</Group>}
    {others.length > 0 && <Group title={here.length ? 'Other devices' : 'Devices'}>{others.map(row)}</Group>}
    {home.scenes.length > 0 && <Group title="Scenes">{home.scenes.map((s) => <Row key={s.id} name={s.name} onClick={() => onPick({ name: s.name.slice(0, 20), steps: [{ type: 'scene', sceneId: s.id }] })} />)}</Group>}
    <Group title="Something else"><Row name="Several things at once" onClick={() => onPick({ name: '', steps: [{}] })} />{home.user.role === 'owner' && <Row name="Web request" onClick={() => onPick({ name: '', steps: [{ type: 'web', method: 'GET', url: '', body: '' }] })} />}</Group>
  </div></Sheet>;
}

/** A button for a page itself, which also has a look. */
export function MakeButton({ button, home, roomId, everyone, onSave, onClose }) {
  const [form, setForm] = useState(button.id ? button : null);
  if (!form) return <AddButton home={home} everyone={everyone} activity={{ roomId, deviceIds: [] }} onPick={(b) => setForm({ icon: '', tone: 'plain', lit: '', small: false, ...b })} onClose={onClose} />;
  return <ButtonForm look button={form} home={home} roomId={roomId} onBack={form.id ? null : () => setForm(null)} onSave={onSave} onClose={onClose} />;
}

const TONE_NAMES = { plain: 'Dark', amber: 'Amber', green: 'Green', blue: 'Blue', red: 'Red' };
function Looks({ b, set, home, roomId }) {
  const lights = home.devices.filter((d) => !d.hidden && busy(d)).sort((x, y) => x.name.localeCompare(y.name));
  return <><section><h3>Text on the button</h3>
    <LiveText label="Line below the name (optional)" help="Your own words, live values from any device here, or both." placeholder="Type here, or add a live value" parts={b.text ?? []} onChange={(text) => set((old) => ({ ...old, text }))} home={home} roomId={roomId} />
    {b.text?.length > 0 && <ul class="ticks"><li><label><input type="checkbox" checked={Boolean(b.only)} onChange={(e) => set({ ...b, only: e.currentTarget.checked })} /><span>Show this line instead of the name<span class="muted">When there’s nothing to show, the name comes back.</span></span></label></li></ul>}</section>
    <section><IconChoice none value={b.icon} onChange={(icon) => set({ ...b, icon })} />
    <p class="label">Color</p><div class="tones" role="group" aria-label="Color">{TONES.map((t) => <button type="button" key={t} class={`tone-${t}`} aria-label={TONE_NAMES[t]} aria-pressed={b.tone === t} onClick={() => set({ ...b, tone: t })} />)}</div></section>
    <section><Field label="When does it light up?" help="It can follow any device or sensor, whatever its brand.">{(id) => <select id={id} value={b.lit} onChange={(e) => set({ ...b, lit: e.currentTarget.value })}>
      <option value="">When what it does is already on</option><option value="never">Never</option>
      <optgroup label="When…">{lights.map((d) => <option key={d.id} value={d.id}>{`${d.name} ${busy(d)[1]}`}</option>)}</optgroup></select>}</Field></section></>;
}

function ButtonForm({ button, home, roomId, look, onBack, onSave, onClose }) {
  const [b, setB] = useState(button);
  const ready = b.name.trim() && b.steps.length > 0 && b.steps.every((s) => s.type);
  return <Sheet wide title={button.id ? `Change ${button.name}` : 'New button'} onClose={onClose}>
    <form class="rule" onSubmit={(e) => { e.preventDefault(); onSave({ ...b, name: b.name.trim() }); }}>
      <section><Field label="Name on the button" help="Short names fit best." value={b.name} maxLength={20} placeholder="Movie sound" onInput={(e) => setB({ ...b, name: e.currentTarget.value })} required /></section>
      <section><h3>What it does</h3>{home.user.role === 'owner' && <p class="help">The play button tries it right now.</p>}<StepList steps={b.steps} home={home} roomId={roomId} onChange={(steps) => setB({ ...b, steps })} empty="Nothing yet." /></section>
      {look && <Looks b={b} set={setB} home={home} roomId={roomId} />}
      <div class="form-end">{onBack && <Button onClick={onBack}>Back</Button>}<Button type="submit" tone="primary" disabled={!ready}>{button.id ? 'Save' : 'Add button'}</Button></div>
    </form></Sheet>;
}
