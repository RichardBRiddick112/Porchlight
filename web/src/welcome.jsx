import { useState } from 'preact/hooks';
import { Check, Plus } from 'lucide-preact';
import { AddDevices } from './add.jsx';
import { accountHome, app, attempt, leaveFor, refresh, rpc, start, update } from './client.js';
import { TownPicker } from './settings.jsx';
import { goTo } from './route.js';
import { Button, Choice, Field, Mark, ROOM_ICONS } from './ui.jsx';

function Entry({ title, text, button, onSubmit, isNew, problem = '', children }) {
  const [form, setForm] = useState({ name: '', password: '', again: '' });
  const [error, setError] = useState(problem);
  const [busy, setBusy] = useState(false);
  const bind = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.currentTarget.value }) });
  const go = async (e) => {
    e.preventDefault();
    if (isNew && form.password !== form.again) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    setError('');
    try { await onSubmit({ name: form.name, password: form.password }); } catch (x) { setError(x.message); setBusy(false); }
  };
  return <main class="entry"><form class="card" onSubmit={go}><Mark /><h1>{title}</h1><p class="muted">{text}</p>
    <Field label={isNew ? 'Your name' : 'Your name or email address'} autoComplete="username" autoCapitalize={isNew ? undefined : 'none'} maxLength={isNew ? 40 : 200} required {...bind('name')} />
    <Field label="Password" type="password" autoComplete={isNew ? 'new-password' : 'current-password'} minLength={isNew ? 8 : undefined} help={isNew ? 'At least 8 characters. Write it down somewhere safe.' : undefined} required {...bind('password')} />
    {isNew && <Field label="Password again" type="password" autoComplete="new-password" required {...bind('again')} />}
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">{button}</Button>{children}</form></main>;
}

export const Welcome = () => <Entry isNew title="Welcome to Porchlight" text="Let’s set up your home. It takes about five minutes. First, make an account so only your household can control it." button="Create account" onSubmit={async (f) => { await rpc('claim', f); await start(); }} />;
export function SignIn() {
  const from = accountHome(); // this browser came in from another home before
  return <Entry title={app.hello?.homeName || 'Welcome back'} text="Sign in to control this home." button="Sign in" problem={app.hello?.problem} onSubmit={async (f) => { await rpc('sign-in', f); await start(); }}>
    {from && <Button class="btn-wide" onClick={() => leaveFor(`${from.url}/#/homes/open/${app.hello.homeId}`)}>{`Continue with ${from.name}`}</Button>}</Entry>;
}

const ROOMS = [['Living room', 'sofa'], ['Kitchen', 'utensils'], ['Bedroom', 'bed'], ['Bathroom', 'bath'], ['Hallway', 'door'], ['Dining room', 'armchair'], ['Kids’ room', 'baby'], ['Office', 'briefcase'], ['Laundry', 'washer'], ['Garage', 'car'], ['Garden', 'trees']];

export function Wizard() {
  const { home } = app;
  const [step, setStep] = useState(home.rooms.length ? 3 : home.home.city ? 2 : 1);
  const [name, setName] = useState(home.home.name);
  const [rooms, setRooms] = useState(new Set(['Living room', 'Kitchen', 'Bedroom']));
  const [extra, setExtra] = useState([]);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const toggle = (n) => { const s = new Set(rooms); if (s.has(n)) s.delete(n); else s.add(n); setRooms(s); };
  const addRoom = () => { const n = typed.trim().slice(0, 30); if (!n) return; if (![...ROOMS, ...extra].some((r) => r[0].toLowerCase() === n.toLowerCase())) setExtra([...extra, [n, 'home']]); setRooms(new Set([...rooms, n])); setTyped(''); };
  const saveHome = async (e) => { e.preventDefault(); if (await attempt('home.update', { name })) setStep(2); };
  const saveRooms = async () => {
    setBusy(true);
    const have = new Set(app.home.rooms.map((r) => r.name));
    for (const [n, icon] of [...ROOMS, ...extra]) if (rooms.has(n) && !have.has(n) && !(await attempt('room.save', { name: n, icon }))) { setBusy(false); return; }
    await refresh();
    setBusy(false);
    setStep(3);
  };
  const finish = async () => { if (await attempt('setup.finish')) { await refresh(); update({ phase: 'main' }); goTo('#/'); } };
  const titles = ['About your home', 'Your rooms', 'Your devices'];
  return <main class="wizard">
    <header><Mark /><p class="muted">Step {step} of 3</p><h1>{titles[step - 1]}</h1><div class="progress" aria-hidden="true">{titles.map((t, i) => <i key={t} class={i < step ? 'done' : ''} />)}</div></header>
    {step === 1 && <form class="card stack" onSubmit={saveHome}><Field label="Name of your home" help="Anything you like, such as “Maple Street”." value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} required />
      <TownPicker value={home.home.city} onPick={(city) => attempt('home.update', { city, units: /United States/.test(city.label) ? 'F' : 'C' })} />
      <div class="row-line"><strong>Temperature</strong><Choice small label="Temperature" value={home.home.units} options={[{ value: 'F', name: '°F' }, { value: 'C', name: '°C' }]} onChange={(units) => attempt('home.update', { units })} /></div>
      <div class="form-end"><Button type="submit" tone="primary">Next</Button></div></form>}
    {step === 2 && <div class="card stack"><p>Tap the rooms you have. You can add or rename them later.</p>
      <div class="chips" role="group" aria-label="Rooms">{[...ROOMS, ...extra].map(([n, icon]) => { const I = ROOM_ICONS[icon]; return <button type="button" key={n} aria-pressed={rooms.has(n)} onClick={() => toggle(n)}>{rooms.has(n) ? <Check size={18} aria-hidden="true" /> : <I size={18} aria-hidden="true" />}{n}</button>; })}</div>
      <form class="inline-form" onSubmit={(e) => { e.preventDefault(); addRoom(); }}><Field label="Another room" value={typed} onInput={(e) => setTyped(e.currentTarget.value)} maxLength={30} /><Button type="submit" icon={Plus}>Add</Button></form>
      <div class="form-end"><Button onClick={() => setStep(1)}>Back</Button><Button tone="primary" busy={busy} disabled={!rooms.size} onClick={saveRooms}>Next</Button></div></div>}
    {step === 3 && <><AddDevices onFinish={finish} finishText={null} /><div class="form-end"><Button onClick={() => setStep(2)}>Back</Button><Button tone={home.connections.length ? 'primary' : 'plain'} onClick={finish}>{home.connections.length ? 'Finish setup' : 'Skip for now'}</Button></div></>}
  </main>;
}
