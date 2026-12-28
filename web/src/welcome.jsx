import { useEffect, useState } from 'preact/hooks';
import { Check, Plus } from 'lucide-preact';
import { AddDevices } from './add.jsx';
import { accountHome, app, attempt, leaveFor, refresh, rpc, start, toast, update } from './client.js';
import { TownPicker } from './settings.jsx';
import { phone } from './native.js';
import { goTo } from './route.js';
import { Button, Choice, Field, Mark, ROOM_ICONS } from './ui.jsx';

/** A page with one card, before someone is signed in. */
const Card = ({ title, children, onSubmit }) => <main class="entry"><form class="card" onSubmit={onSubmit}><Mark /><h1>{title}</h1>{children}</form></main>;

function Entry({ title, text, button, onSubmit, isNew, problem = '', children }) {
  const [form, setForm] = useState({ name: '', email: '', password: '', again: '' });
  const [error, setError] = useState(problem);
  const [busy, setBusy] = useState(false);
  const bind = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.currentTarget.value }) });
  const go = async (e) => {
    e.preventDefault();
    if (isNew && form.password !== form.again) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    setError('');
    try { await onSubmit({ name: form.name, password: form.password, ...(isNew && { email: form.email }) }); } catch (x) { setError(x.message); setBusy(false); }
  };
  return <main class={`entry ${isNew ? 'entry-join' : ''}`}><form class="card" onSubmit={go}><Mark /><h1>{title}</h1><p class="muted">{text}</p>
    <Field label={isNew ? 'Your name' : 'Your name or email address'} autoComplete="username" autoCapitalize={isNew ? undefined : 'none'} maxLength={isNew ? 40 : 200} required {...bind('name')} />
    {isNew && <Field label="Email address (optional)" type="email" autoComplete="email" help="For a new password, if you ever forget it." {...bind('email')} />}
    {isNew ? <><div class="two"><Field label="Password" type="password" autoComplete="new-password" minLength={8} required {...bind('password')} />
      <Field label="Password again" type="password" autoComplete="new-password" required {...bind('again')} /></div><p class="help">Use at least 8 characters.</p></>
      : <Field label="Password" type="password" autoComplete="current-password" required {...bind('password')} />}
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">{button}</Button>{children}</form></main>;
}

export const Welcome = () => <Entry isNew title="Welcome to Porchlight" text="Let’s set up your home. First, make your account, so only your household can control it." button="Create account" onSubmit={async (f) => { await rpc('claim', f); await start(); }} />;

/** Asks for a link by email. The answer is the same for every address, so nobody can find out who lives here. */
function Forgot({ onBack }) {
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const back = <Button class="btn-wide" onClick={onBack}>Back to sign in</Button>;
  const go = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { await rpc('password.forgot', { email }); setSent(true); } catch (x) { setError(x.message); }
    setBusy(false);
  };
  if (!app.hello?.resets) return <Card title="Forgot your password?"><p>Ask the owner of this home to give you a new one, in Settings, People.</p><p class="help">Are you the owner? The README that came with Porchlight shows how to set a new password on the computer it runs on.</p>{back}</Card>;
  if (sent) return <Card title="Check your email"><p>{`If ${email.trim()} belongs to someone here, a link is on its way. It works for an hour.`}</p><p class="help">Nothing after a few minutes? Look in your spam folder, or ask the owner of this home to give you a new password.</p>{back}</Card>;
  return <Card title="Forgot your password?" onSubmit={go}><p class="muted">Type the email address of your account. You get a link to choose a new password.</p>
    <Field label="Your email address" type="email" autoComplete="email" value={email} onInput={(e) => setEmail(e.currentTarget.value)} required />
    <p class="help">Is this a shared screen with a local account? Then the owner sets a new password, in Settings, People.</p>
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">Send the link</Button>{back}</Card>;
}

/** Behind the link in that email. */
export function ResetPage({ token }) {
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const [form, setForm] = useState({ password: '', again: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const leave = () => { history.replaceState(null, '', '#/'); return start(); };
  useEffect(() => { rpc('password.look', { token }).then((r) => setName(r.name), (e) => setProblem(e.message)); }, [token]);
  const bind = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.currentTarget.value }) });
  const go = async (e) => {
    e.preventDefault();
    if (form.password !== form.again) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    setError('');
    try { await rpc('password.reset', { token, password: form.password }); await leave(); toast('Your new password is saved. Other phones and computers have to sign in again.'); } catch (x) { if (x.code === 'reset') setProblem(x.message); setError(x.message); setBusy(false); }
  };
  if (problem) return <Card title="This link doesn’t work"><p>{problem}</p><Button tone="primary" class="btn-wide" onClick={leave}>Go to sign in</Button></Card>;
  if (!name) return <main class="entry"><Mark /></main>;
  return <Card title="Choose a new password" onSubmit={go}><p class="muted">{`For ${name} at ${app.hello?.homeName}.`}</p>
    <input type="text" autoComplete="username" value={name} readOnly hidden />
    <Field label="New password" type="password" autoComplete="new-password" minLength={8} help="At least 8 characters." required {...bind('password')} />
    <Field label="New password again" type="password" autoComplete="new-password" required {...bind('again')} />
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">Save and sign in</Button></Card>;
}

export function SignIn() {
  const [forgot, setForgot] = useState(false);
  const from = accountHome(); // this browser came in from another home before
  if (forgot) return <Forgot onBack={() => setForgot(false)} />;
  return <Entry title={app.hello?.homeName || 'Welcome back'} text="Sign in to control this home." button="Sign in" problem={app.hello?.problem} onSubmit={async (f) => { await rpc('sign-in', f); await start(); }}>
    {from && <Button class="btn-wide" onClick={() => leaveFor(`${from.url}/#/homes/open/${app.hello.homeId}`)}>{`Continue with ${from.name}`}</Button>}
    <Button tone="quiet" onClick={() => setForgot(true)}>Forgot your password?</Button>
    {phone && <Button tone="quiet" onClick={() => phone.homes()}>Choose another home</Button>}</Entry>;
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
