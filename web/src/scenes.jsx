import { useState } from 'preact/hooks';
import { Pencil, Play, Plus, Sparkles } from 'lucide-preact';
import { app, attempt, runScene } from './client.js';
import { AllowDoors, doorChoices, isDoor, OpensDoors } from './doors.jsx';
import { Button, Confirm, Empty, Field, IconPicker, KindIcon, PageHead, SCENE_ICONS, Sheet } from './ui.jsx';
import { setWords, status } from './words.js';

const IDEAS = [['Movie night', 'film'], ['Good morning', 'sun'], ['Dinner', 'utensils'], ['Bedtime', 'moon']];

function SceneEditor({ scene, onClose }) {
  const { home } = app;
  const [name, setName] = useState(scene.name ?? '');
  const [icon, setIcon] = useState(scene.icon ?? 'sparkles');
  const [chosen, setChosen] = useState(new Set(scene.items?.map((i) => i.deviceId) ?? []));
  const [recapture, setRecapture] = useState(!scene.id);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const usable = home.devices.filter((d) => !['sensor', 'camera'].includes(d.kind) && !isDoor(d) && !d.hidden);
  const toggle = (id) => { const next = new Set(chosen); if (next.has(id)) next.delete(id); else next.add(id); setChosen(next); };
  const doors = home.devices.filter((d) => isDoor(d) && (!d.hidden || scene.items?.some((i) => i.deviceId === d.id)));
  const kept = scene.items?.filter((i) => home.devices.some((d) => d.id === i.deviceId && !isDoor(d))) ?? [];
  const [atDoors, setAtDoors] = useState(() => Object.fromEntries((scene.items ?? []).filter((i) => doors.some((d) => d.id === i.deviceId)).map((i) => [i.deviceId, i.set])));
  const [opensDoors, setOpensDoors] = useState(Boolean(scene.opensDoors));
  const doorItems = Object.entries(atDoors).map(([deviceId, set]) => ({ deviceId, set }));
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('scene.save', { id: scene.id, name, icon, opensDoors, ...(recapture ? { deviceIds: [...chosen].filter((d) => !doors.some((x) => x.id === d)), items: doorItems } : { items: [...kept, ...doorItems] }) }, 'Scene saved');
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Sheet wide title={scene.id ? `Change ${scene.name}` : 'New scene'} onClose={onClose}>
      <form onSubmit={save}>
        <Field label="Name" value={name} maxLength={30} onInput={(e) => setName(e.currentTarget.value)} placeholder="Movie night" required />
        <p class="label">Icon</p><IconPicker label="Icon" icons={SCENE_ICONS} value={icon} onChange={setIcon} />
        {!recapture ? <><p class="label">What it does</p><ul class="lines">{kept.map((i) => <li key={i.deviceId}>{setWords(home.devices.find((d) => d.id === i.deviceId), i.set, home.home).replace(/^./, (c) => c.toUpperCase())}</li>)}</ul>
          <Button onClick={() => setRecapture(true)}>Set it up again from how things are now</Button></> : <>
          <p class="label">Set your home the way you want it, then tick what to include</p>
          <p class="help">The scene remembers each ticked device exactly as it is right now: on or off, how bright, and what color.</p>
          <ul class="ticks">{usable.map((d) => <li key={d.id}><label><input type="checkbox" checked={chosen.has(d.id)} disabled={!d.online} onChange={() => toggle(d.id)} /><KindIcon device={d} /><span>{d.name}<span class="muted">{home.rooms.find((r) => r.id === d.roomId)?.name}</span></span><em>{status(d, home.home)}</em></label></li>)}</ul></>}
        {doors.length > 0 && <><p class="label">Doors</p><ul class="ticks parts">{doors.map((d) => { const does = doorChoices(d); const at = does.findIndex(([, set]) => JSON.stringify(set) === JSON.stringify(atDoors[d.id])); return (
          <li key={d.id}><label for={`door-${d.id}`}><KindIcon device={d} /><span>{d.name}</span></label>
            <select id={`door-${d.id}`} value={at} onChange={(e) => { const { [d.id]: _, ...rest } = atDoors; const n = Number(e.currentTarget.value); setAtDoors(n < 0 ? rest : { ...rest, [d.id]: does[n][1] }); }}>
              <option value={-1}>{atDoors[d.id] && at < 0 ? 'As set before' : 'Leave as it is'}</option>{does.map(([name], n) => <option key={name} value={n}>{name}</option>)}</select></li>); })}</ul>
          <AllowDoors kind="scene" steps={doorItems} home={home} on={opensDoors} onChange={setOpensDoors} /></>}
        <div class="form-end">{scene.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!doorItems.length && recapture && !chosen.size}>Save scene</Button></div>
      </form>
      {deleting && <Confirm title={`Delete ${scene.name}?`} text="The devices in it aren’t affected." yes="Delete" onYes={async () => { if (await attempt('scene.delete', { id: scene.id }, 'Scene deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
    </Sheet>
  );
}

export function ScenesPage() {
  const { home } = app;
  const [editing, setEditing] = useState(null);
  const owner = home.user.role === 'owner';
  return <>
    <PageHead title="Scenes" text="One tap that sets lots of things at once.">{owner && home.devices.length > 0 && <Button tone="primary" icon={Plus} onClick={() => setEditing({})}>New scene</Button>}</PageHead>
    {!home.scenes.length && <Empty icon={Sparkles} title="No scenes yet" text="Get the lights just right for a film, then save it as a scene to bring it back any time.">
      {owner && home.devices.length > 0 && <div class="ideas">{IDEAS.map(([name, icon]) => <Button key={name} icon={SCENE_ICONS[icon]} onClick={() => setEditing({ name, icon })}>{name}</Button>)}</div>}</Empty>}
    <ul class="cards">{home.scenes.map((s) => { const I = SCENE_ICONS[s.icon] ?? Sparkles; return (
      <li key={s.id} class="card scene"><span class="disc"><I size={24} aria-hidden="true" /></span><div><h2>{s.name}</h2><p class="muted">{s.items.map((i) => home.devices.find((d) => d.id === i.deviceId)?.name).filter(Boolean).join(', ') || 'Nothing left in this scene'}</p></div>
        <OpensDoors item={s} steps={s.items} home={home} />
        <div class="card-actions"><Button tone="primary" icon={Play} onClick={() => runScene(s)}>Start</Button>{owner && <Button icon={Pencil} aria-label={`Change ${s.name}`} onClick={() => setEditing(s)}>Change</Button>}</div></li>); })}</ul>
    {editing && <SceneEditor scene={editing} onClose={() => setEditing(null)} />}
  </>;
}
