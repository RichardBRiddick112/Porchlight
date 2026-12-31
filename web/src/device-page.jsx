// Settings of one device: what it's called, where it belongs and how it's reached. Also lists everything it can be told and everything it tells.
import { useEffect, useState } from 'preact/hooks';
import { Lightbulb, ListChecks, Play, RefreshCw, SlidersHorizontal, Trash2 } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { isShared } from '../../server/core/pages.js';
import { attempt, command, rpc, toast } from './client.js';
import { ConfigurationButton } from './configuration.jsx';
import { DeviceSettings, DeviceSheet } from './device.jsx';
import { NotesButton } from './notes.jsx';
import { goTo } from './route.js';
import { commandsFor } from './steps.jsx';
import { Button, Choice, Confirm, Empty, Field, PageHead, Sheet, Switch } from './ui.jsx';
import { everyValue } from './values.js';
import { fromUnit, placeName, status, toUnit } from './words.js';

// An id can hold any character a brand uses, so it can't go into an address as it is.
export const devicePage = (d) => `#/settings/device-${encodeURIComponent(d.id)}`;

/** Commands for the list only: an activity can't use these. */
function allCommands(d) {
  const range = d.caps.includes('range') && ['Heat and cool', [['heatTo', 'Heat to…'], ['coolTo', 'Cool to…']].map(([key, name]) => ({ key, name, set: { [key]: d.state[key] ?? 21 }, edit: { temp: true } }))];
  return [...commandsFor(d), ...(range ? [range] : [])];
}

function CommandRow({ c, d, home }) {
  const { units } = home.home;
  const typed = c.edit || c.key === 'raw';
  const first = c.set[c.key];
  const [value, setValue] = useState(c.edit?.temp ? Math.round(toUnit(d.state[c.key] ?? first, units) * 2) / 2 : c.edit ? Math.round(d.state[c.key] ?? first) : first);
  const send = async (e) => {
    e.preventDefault();
    const set = !typed ? c.set : { [c.key]: c.edit?.temp ? fromUnit(Number(value), units) : c.edit ? Number(value) : value };
    if (await command(d, set)) toast('Sent');
  };
  const name = c.name.replace(/…$/, '');
  return <li><form onSubmit={send}><span>{name}</span>
    {c.edit && <span class="number"><input type="number" aria-label={name} step={c.edit.temp ? 'any' : 1} min={c.edit.min} max={c.edit.max} value={value} onInput={(e) => setValue(e.currentTarget.value)} required />{c.edit.temp ? `°${units}` : c.edit.unit}</span>}
    {c.key === 'raw' && <input class="code" aria-label="Custom code" value={value} onInput={(e) => setValue(e.currentTarget.value)} maxLength={200} spellcheck={false} autoComplete="off" autoCapitalize="off" required />}
    {/* A garage door only moves from its own controls, which ask first. */}
    {!isGarage(d) && <button type="submit" class="round" aria-label={`Try: ${name}`} title="Try it now" disabled={!d.online}><Play size={18} aria-hidden="true" /></button>}</form></li>;
}

function EverythingSheet({ d, home, onClose }) {
  const [tab, setTab] = useState('commands');
  const [find, setFind] = useState('');
  const matches = (...texts) => texts.join(' ').toLowerCase().includes(find.trim().toLowerCase());
  const all = allCommands(d);
  const values = everyValue(d, home.home);
  const count = all.reduce((n, [, list]) => n + list.length, 0);
  const groups = all.map(([group, list]) => [group === 'More buttons' ? 'Its own buttons' : group, list]).map(([group, list]) => [group, list.filter((c) => matches(group, c.name))]).filter(([, list]) => list.length);
  const shown = values.filter((v) => matches(v.name, v.key, v.now));
  const commands = tab === 'commands';
  const total = commands ? count : values.length;
  return <Sheet wide title={d.name} sub="Everything it can do and everything it reports" onClose={onClose}><div class="everything">
    <Choice label="What to show" value={tab} options={[{ value: 'commands', name: `Commands (${count})` }, { value: 'values', name: `Variables (${values.length})` }]} onChange={(v) => { setTab(v); setFind(''); }} />
    {!d.online && <p class="notice">{`${d.name} isn’t responding, so you can’t try anything right now.`}</p>}
    {total > 12 && <Field label="Find" type="search" value={find} onInput={(e) => setFind(e.currentTarget.value)} />}
    {commands ? <>
      {!count && <p class="muted">It only reports things. There’s nothing to tell it.</p>}
      {isGarage(d) && <p class="help">The door opens by hand only, from its controls. That’s also where you can try it.</p>}
      {d.caps.includes('locked') && <p class="help">Unlocking is done by hand only, from its controls.</p>}
      {d.caps.includes('raw') && d.meta.rawHelp && matches('Send a custom code') && <p class="help">{d.meta.rawHelp}</p>}
      <div class="pick-list command-list">{groups.map(([group, list]) => <section key={group}><h3>{group}</h3><ul>{list.map((c) => <CommandRow key={c.key} c={c} d={d} home={home} />)}</ul></section>)}</div>
    </> : <>
      <p class="help">These change by themselves. You can show most of them on buttons and pages.</p>
      <dl class="value-list">{shown.map((v) => <div key={v.key}><dt>{v.name}<code>{v.key}</code></dt><dd class={v.now ? '' : 'muted'}>{v.now || 'Nothing right now'}</dd></div>)}</dl>
    </>}
    {total > 0 && !(commands ? groups : shown).length && <p class="muted">Nothing matches. Try another word.</p>}
  </div></Sheet>;
}

/** Removes only this device where that's possible. Behind a hub it isn't, so it says what else goes. */
function RemoveDevice({ d, c, home, back, onClose }) {
  const mates = home.devices.filter((x) => x.connId === c.id && x.id !== d.id);
  const part = c.added.some((p) => p.id === d.nativeId);
  const gone = 'It disappears from rooms, activities, scenes and automations.';
  const done = (ok) => { if (ok !== undefined) goTo(back); };
  if (c.network) return <Confirm title={`Remove ${d.name}?`} text={`It leaves the ${c.network.word} network. ${gone} To use it again, add it like a new device.`} yes="Remove" onClose={onClose} onYes={async () => {
    const about = await rpc('network.about', { id: c.id }).catch(() => null);
    const it = about?.devices.find((x) => x.parts.includes(d.nativeId));
    if (it) done(await attempt('network.remove', { id: c.id, deviceId: it.id }, `${d.name} removed`)); else toast(`The ${c.network.word} network isn’t answering. Check that its stick is plugged in, then try again.`);
  }} />;
  if (part) return <Confirm title={`Remove ${d.name}?`} text={`${gone} You can add it again later.`} yes="Remove" onClose={onClose} onYes={async () => done(await attempt('part.remove', { id: c.id, partId: d.nativeId }, `${d.name} removed`))} />;
  const names = mates.slice(0, 4).map((x) => x.name).join(', ') + (mates.length > 4 ? ` and ${mates.length - 4} more` : '');
  return <Confirm title={`Remove ${mates.length ? c.name : d.name}?`} yes={mates.length ? 'Remove all' : 'Remove'} onClose={onClose}
    text={mates.length ? `${d.name} came with ${c.name}, so this also removes ${names}. To lose only this one, cancel and turn on “Hide this device everywhere”.` : `${gone} The device itself keeps working.`}
    onYes={async () => done(await attempt('connection.remove', { id: c.id }, `${mates.length ? c.name : d.name} removed`))} />;
}

/** For a device people can talk to, such as Home Assistant Voice. */
function TalkCard({ d, home }) {
  const [about, setAbout] = useState(null);
  const look = () => rpc('voice.device', { id: d.id }).then(setAbout, () => setAbout(null));
  useEffect(() => { look(); const timer = setInterval(look, 5000); return () => clearInterval(timer); }, [d.id, d.online]);
  if (!about) return null;
  const save = async (args, done) => { await attempt('voice.device.save', { id: d.id, ...args }, done); look(); };
  const word = about.words.find((w) => w.id === about.word)?.name;
  const problem = about.on && (home.voice ? about.problem : 'Nobody is listening yet. First choose an AI.');
  return <div class="card stack talk-card">
    <div class="row-line"><div><strong>Talk to your home through this</strong><p class="help">{about.on ? `Say ${word ? `“${word}”` : 'its wake word'} and what you want.${d.roomId ? '' : ' Choose a room below, so it knows which lights you mean.'}` : 'If another system listens through it now, such as Home Assistant, turning this on ends that.'}</p></div><Switch on={about.on} label="Talk to your home through this" onChange={(on) => save({ on }, on ? 'It’s listening for its wake word' : 'It no longer listens for Porchlight')} /></div>
    {problem && <div class="notice"><p>{problem}</p>{!home.voice && <Button onClick={() => goTo('#/settings/voice')}>Choose an AI</Button>}</div>}
    {about.on && about.words.length > 1 && <Field label="Wake word">{(id) => <select id={id} value={about.word} disabled={!d.online} onChange={(e) => save({ word: e.currentTarget.value }, 'Saved')}>{!word && <option value="">Choose one</option>}{about.words.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select>}</Field>}
  </div>;
}

export function DevicePage({ id, home }) {
  const [open, setOpen] = useState(null);
  const d = home.devices.find((x) => x.id === id);
  if (!d) return <><PageHead title="Device" back={['#/settings/devices', 'Devices']} /><Empty icon={Lightbulb} title="This isn’t here any more" text="It may have been removed." /></>;
  const c = home.connections.find((x) => x.id === d.connId);
  const back = isShared(home, d) ? [`#/settings/equipment-${c.id}`, c.name] : ['#/settings/devices', 'Devices'];
  const close = () => setOpen(null);
  return <><PageHead title={d.name} text={[placeName(home, d), status(d, home.home)].join(', ')} back={back} icons>{c && <Button tone="danger-quiet" icon={Trash2} onClick={() => setOpen('remove')}>Remove</Button>}</PageHead><div class="section device-page">
    {(!d.online || c?.status === 'error') && <div class="notice"><p>{c?.message || `${d.name} isn’t responding. Check that it has power.`}</p>{c?.status === 'error' && <Button icon={RefreshCw} onClick={() => attempt('connection.retry', { id: c.id }, 'Trying again')}>Try again</Button>}</div>}
    <div class="device-tools"><Button icon={ListChecks} onClick={() => setOpen('everything')}>Commands and variables</Button><Button icon={SlidersHorizontal} onClick={() => setOpen('controls')}>Controls</Button>{c && <><ConfigurationButton c={c} label="Connection" /><NotesButton type={c.type} /></>}</div>
    {d.meta.voice && <TalkCard d={d} home={home} />}
    <div class="card"><DeviceSettings key={d.id} d={d} home={home} onDone={() => {}} /></div>
  </div>
  {open === 'remove' && c && <RemoveDevice d={d} c={c} home={home} back={back[0]} onClose={close} />}
  {open === 'everything' && <EverythingSheet d={d} home={home} onClose={close} />}
  {open === 'controls' && <DeviceSheet id={d.id} home={home} plain onClose={close} />}</>;
}
