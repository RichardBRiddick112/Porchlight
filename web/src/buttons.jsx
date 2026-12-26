// The row of buttons above the arrows. By itself it shows what people use most on the device in charge. Once the owner
// changes it, it's a list of their own (activity.buttons), where a button can do anything a step of an activity can.
import { useState } from 'preact/hooks';
import { ArrowLeft, ArrowRight, ChevronRight, GripVertical, Pencil, Plus, X } from 'lucide-preact';
import { offeredIn } from '../../server/core/pages.js';
import { app, attempt, command } from './client.js';
import { shortId, Tool, useDrag, useList } from './page-items.jsx';
import { canDo, commandsFor, roomName, StepList } from './steps.jsx';
import { Button, Field, Sheet } from './ui.jsx';
import { fitInRow, handyFirst, otherKeys, shortName } from './words.js';

const keyStep = (d, k) => ({ type: 'device', deviceId: d.id, set: { key: k.id } });
const WIDE = 5; // how many the app shows by itself on a wider screen
/** What the row shows as long as nobody changed it. */
const byItself = (d) => (d ? handyFirst(otherKeys(d)).slice(0, WIDE).map((k) => ({ id: `auto-${k.id}`, name: k.short, full: k.name, steps: [keyStep(d, k)] })) : []);
const rowOf = (activity, d) => activity.buttons ?? byItself(d);

/** One press of a device's button goes straight there. Anything more is up to the server, which knows the steps. */
function press(activity, b) {
  const [s] = b.steps;
  const d = b.steps.length === 1 && s.type === 'device' && (s.times ?? 1) === 1 && s.set.raw === undefined && app.home.devices.find((x) => x.id === s.deviceId);
  return d ? command(d, s.set) : attempt('activity.press', { id: activity.id, buttonId: b.id });
}
/** A button works as long as one of the devices it's for does. */
const works = (b) => { const ids = b.steps.filter((s) => s.type === 'device').map((s) => s.deviceId); return ids.length < b.steps.length || app.home.devices.some((d) => ids.includes(d.id) && d.online); };

/** @param props.d the device in charge, if there is one */
export function ButtonRow({ d, activity }) {
  const [all, setAll] = useState(false);
  const list = rowOf(activity, d);
  const others = d ? otherKeys(d).length > (activity.buttons ? 0 : list.length) : false;
  if (!list.length && !others) return null;
  const names = list.map((b) => b.name);
  const fit = fitInRow(names, { more: others });
  // The owner's own list may take a second line on a phone that's tall enough.
  const tall = activity.buttons ? fit + (fit < list.length ? fitInRow(names.slice(fit), { more: others }) : 0) : fit;
  const wide = fitInRow(names, { more: others, room: 1.5 });
  const where = (test) => [test(fit) && 'on-phone', test(tall) && 'on-tall', test(wide) && 'on-wide'].filter(Boolean).join(' ');
  return <div class={`remote-extra ${tall > fit ? 'has-two' : ''}`}>
    {list.map((b, n) => <button type="button" key={b.id} class={`key-pill ${where((count) => n < count)}`} aria-label={b.full ?? b.name} disabled={!works(b)} onClick={() => press(activity, b)}><span>{b.name}</span></button>)}
    {(others || Math.min(fit, wide) < list.length) && <button type="button" class={`key-pill ${where((count) => others || count < list.length)}`} onClick={() => setAll(true)}>More</button>}
    {all && <AllButtons d={d} activity={activity} onClose={() => setAll(false)} />}
  </div>;
}

/** The whole row, and then everything else the device in charge can do. */
export function AllButtons({ d, activity, onClose }) {
  const own = activity.buttons ?? [];
  const placed = new Set(own.flatMap((b) => (b.steps.length === 1 && b.steps[0].deviceId === d?.id ? [b.steps[0].set?.key] : [])));
  const rest = d ? handyFirst(otherKeys(d)).filter((k) => !placed.has(k.id)) : [];
  return <Sheet title="More buttons" onClose={onClose}><div class="more-buttons">
    {own.length > 0 && <div class="chips">{own.map((b) => <button type="button" key={b.id} disabled={!works(b)} onClick={() => press(activity, b)}>{b.name}</button>)}</div>}
    {rest.length > 0 && <>{own.length > 0 && <h3>{d.name}</h3>}<div class="chips">{rest.map((k) => <button type="button" key={k.id} disabled={!d.online} onClick={() => command(d, { key: k.id })}>{k.name}</button>)}</div></>}
  </div></Sheet>;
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
function AddButton({ home, activity, control, onPick, onClose }) {
  const [id, setId] = useState(null);
  const d = home.devices.find((x) => x.id === id);
  // Sound modes and the like are what these buttons are for, so they come first.
  const order = ([group]) => (group === 'More buttons' ? 0 : group === 'Power' ? 2 : 1);
  if (d) return <Sheet key={d.id} title={d.name} sub="What should the button do?" onClose={onClose} footer={<Button onClick={() => setId(null)}>Back</Button>}><div class="pick-list">
    {commandsFor(d).toSorted((x, y) => order(x) - order(y)).map(([group, list]) => <Group key={group} title={group === 'More buttons' ? 'Its own buttons' : group}>{list.map((c) => <Row key={c.key} name={c.name} onClick={() => onPick({ name: 'raw' in c.set ? '' : shortName(c.name), steps: [{ type: 'device', deviceId: d.id, set: c.set }] })} />)}</Group>)}</div></Sheet>;
  const usable = home.devices.filter((x) => !x.hidden && canDo(x) && (offeredIn(home, activity.roomId, x) || activity.deviceIds.includes(x.id)));
  const [here, others] = [usable.filter((x) => activity.deviceIds.includes(x.id)).sort((x) => (x.id === control?.id ? -1 : 0)), usable.filter((x) => !activity.deviceIds.includes(x.id))];
  const row = (x) => <Row key={x.id} name={roomName(home, x)} onClick={() => setId(x.id)} />;
  return <Sheet title="Add a button" sub="Everyone in your home will see it." onClose={onClose}><div class="pick-list">
    {here.length > 0 && <Group title="Used by this activity">{here.map(row)}</Group>}
    {others.length > 0 && <Group title="Other devices">{others.map(row)}</Group>}
    {home.scenes.length > 0 && <Group title="Scenes">{home.scenes.map((s) => <Row key={s.id} name={s.name} onClick={() => onPick({ name: s.name.slice(0, 20), steps: [{ type: 'scene', sceneId: s.id }] })} />)}</Group>}
    <Group title="Something else"><Row name="Several things at once" onClick={() => onPick({ name: '', steps: [{}] })} /><Row name="Web request" onClick={() => onPick({ name: '', steps: [{ type: 'web', method: 'GET', url: '', body: '' }] })} /></Group>
  </div></Sheet>;
}

function ButtonForm({ button, home, roomId, onBack, onSave, onClose }) {
  const [b, setB] = useState(button);
  const ready = b.name.trim() && b.steps.length > 0 && b.steps.every((s) => s.type);
  return <Sheet wide title={button.id ? `Change ${button.name}` : 'New button'} onClose={onClose}>
    <form class="rule" onSubmit={(e) => { e.preventDefault(); onSave({ ...b, name: b.name.trim() }); }}>
      <section><Field label="Name on the button" help="Short names fit best." value={b.name} maxLength={20} placeholder="Movie sound" onInput={(e) => setB({ ...b, name: e.currentTarget.value })} required /></section>
      <section><h3>What it does</h3><p class="help">The play button tries it right now.</p><StepList steps={b.steps} home={home} roomId={roomId} onChange={(steps) => setB({ ...b, steps })} empty="Nothing yet." /></section>
      <div class="form-end">{onBack && <Button onClick={onBack}>Back</Button>}<Button type="submit" tone="primary" disabled={!ready}>{button.id ? 'Save' : 'Add button'}</Button></div>
    </form></Sheet>;
}
