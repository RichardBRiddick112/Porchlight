// One account for several homes: joining with an invitation, adding a home, and switching between them. How it works is in server/homes.js.
import { useEffect, useState } from 'preact/hooks';
import { Check, ChevronRight, House, Pencil, Plus, Trash2 } from 'lucide-preact';
import { app, attempt, leaveFor, rpc, start, toast } from './client.js';
import { phone } from './native.js';
import { CloudCard } from './cloud.jsx';
import { goTo } from './route.js';
import { Button, Confirm, Field, Mark, PageHead, Sheet } from './ui.jsx';

/** What homes send each other in an address. */
const pack = (value) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unpack = (text) => { try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))); } catch { return null; } };
/** Secrets shouldn't stay in the address, or in the browser's history. */
const tidyAddress = (hash = '#/') => history.replaceState(null, '', hash);
const short = (url) => String(url).replace(/^https?:\/\//, '');
const Card = ({ title, children }) => <main class="entry"><div class="card"><Mark /><h1>{title}</h1>{children}</div></main>;
const Address = (props) => <Field label="Address of the other home" placeholder="http://192.168.1.20:8300" help="What you see in the browser when you open that home." inputMode="url" autoComplete="off" autoCapitalize="none" spellcheck={false} required {...props} />;

/** Goes to another home. */
export async function switchTo(home) {
  if (home.how === 'open') { const r = await attempt('home.open', { id: home.id }); if (r) leaveFor(r.go); } else leaveFor(`${home.url}/${home.via ? `#/via/${encodeURIComponent(home.via)}` : ''}`);
}

// ---- before someone is signed in ------------------------------------------

/** Behind the link in an invitation. */
export function JoinPage({ token }) {
  const [invite, setInvite] = useState(null);
  const [problem, setProblem] = useState('');
  const [form, setForm] = useState({ name: '', password: '', again: '' });
  const [other, setOther] = useState(null); // the address of the home where they have an account already
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { rpc('invite.look', { token }).then(setInvite, (e) => setProblem(e.message)); }, [token]);
  const bind = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.currentTarget.value }) });
  if (problem) return <Card title="This link doesn’t work"><p>{problem}</p><Button tone="primary" class="btn-wide" onClick={() => { tidyAddress(); start(); }}>Go to sign in</Button></Card>;
  if (!invite) return <main class="entry"><Mark /></main>;
  const join = async (e) => {
    e.preventDefault();
    if (form.password !== form.again) { setError('The two passwords don’t match.'); return; }
    setBusy(true);
    setError('');
    try { await rpc('invite.accept', { token, name: form.name, password: form.password }); tidyAddress(); await start(); } catch (x) { if (x.code === 'invite') setProblem(x.message); setError(x.message); setBusy(false); }
  };
  const elsewhere = (e) => {
    e.preventDefault();
    const typed = other.trim();
    // The other home checks it properly. Without a port it's one at home, which uses 8300.
    const url = /^https?:\/\//i.test(typed) ? typed : /^[\d.]+$|^[^.]+$|\.(local|lan|home|internal)$/i.test(typed) ? `http://${typed}:8300` : `${/:\d+$/.test(typed) ? 'http' : 'https'}://${typed}`;
    let to;
    try { to = new URL(url).origin; } catch { setError('That address doesn’t look right. It should look like http://192.168.1.20:8300.'); return; }
    const here = app.hello?.address ?? location.origin;
    if (to === here || to === location.origin) { setError('That’s the address of this home. Type the address of the home where you have an account.'); return; }
    leaveFor(`${to}/#/homes/add/${pack({ url: here, name: invite.homeName, invite: token })}`);
  };
  const swap = (value) => { setOther(value); setError(''); };
  if (other !== null) return <main class="entry"><form class="card" onSubmit={elsewhere}><Mark /><h1>Use the account you have</h1>
    <p class="muted">{`Then you switch between your homes and ${invite.homeName} without signing in again.`}</p>
    <Address label="Address of the home with your account" value={other} onInput={(e) => setOther(e.currentTarget.value)} />
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" class="btn-wide">Continue</Button><Button class="btn-wide" onClick={() => swap(null)}>Make a new account instead</Button></form></main>;
  return <main class="entry entry-join"><form class="card" onSubmit={join}><Mark /><h1>{`Join ${invite.homeName}`}</h1>
    <p class="muted">{`${invite.by} invited you${app.hello?.user ? `. You’re signed in as ${app.hello.user.name} now, and this makes another account` : ''}. Your email address is ${invite.email}.`}</p>
    <Field label="Your name" autoComplete="name" maxLength={40} required {...bind('name')} />
    <div class="two"><Field label="Password" type="password" autoComplete="new-password" minLength={8} required {...bind('password')} />
      <Field label="Password again" type="password" autoComplete="new-password" required {...bind('again')} /></div>
    <p class="help">Use at least 8 characters.</p>
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">Make my account</Button>
    <Button tone="quiet" onClick={() => swap('')}>I have an account in another home</Button></form></main>;
}

/** Another home asks to open this one. The person shows here who they are: with their password, or their invitation. */
export function LinkPage({ value }) {
  const [ask] = useState(() => unpack(value));
  const [form, setForm] = useState({ name: ask?.invite ? ask.person : app.hello?.user?.name ?? '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cancel = () => { tidyAddress(); start(); };
  if (!ask?.from || !ask.state) return <Card title="This link doesn’t work"><p>Go back to your other home and add this one again, in Settings, Homes.</p><Button tone="primary" class="btn-wide" onClick={cancel}>Go to sign in</Button></Card>;
  const bind = (k) => ({ value: form[k], onInput: (e) => setForm({ ...form, [k]: e.currentTarget.value }) });
  const go = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try { const r = await rpc('home.link', { ...ask, ...form }); tidyAddress(); leaveFor(r.go, true); } catch (x) { setError(x.message); setBusy(false); }
  };
  const here = app.hello?.homeName;
  return <main class="entry"><form class="card" onSubmit={go}><Mark /><h1>{ask.invite ? `Join ${here}` : `Sign in to ${here} one last time`}</h1>
    <p class="muted">{`From then on, your account from ${ask.home} opens this home too. Only continue if you know this address:`} <strong class="where">{short(ask.from)}</strong></p>
    <Field label={ask.invite ? 'Your name here' : 'Your name or email address here'} autoComplete="username" maxLength={ask.invite ? 40 : 200} required {...bind('name')} />
    {!ask.invite && <Field label="Password for this home" type="password" autoComplete="current-password" required {...bind('password')} />}
    {error && <p class="notice" role="alert">{error}</p>}
    <Button type="submit" tone="primary" busy={busy} class="btn-wide">{ask.invite ? 'Join' : 'Add this home to my account'}</Button><Button class="btn-wide" onClick={cancel}>Cancel</Button></form></main>;
}

// ---- in the home where the account is --------------------------------------

/** Where another home, or this one, sends the browser: #/homes/add, added and open. */
export function HomesPage({ what, value }) {
  const [ask] = useState(() => (what === 'open' ? null : unpack(value ?? '')));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const open = async (id) => leaveFor((await rpc('home.open', { id })).go, true);
  useEffect(() => {
    const work = {
      open: () => open(value),
      added: async () => {
        tidyAddress();
        const home = await rpc('home.added', ask ?? {});
        if (ask.invited) return open(home.id);
        toast(`${home.name} is part of your account now`);
        return goTo('#/settings/homes');
      },
    }[what];
    work?.().catch((e) => setError(e.message));
  }, []);
  const add = async () => {
    setBusy(true);
    setError('');
    try { leaveFor((await rpc('home.add', { url: ask.url, invite: ask.invite })).go, true); } catch (e) { setError(e.message); setBusy(false); }
  };
  const body = what === 'add' && ask?.url ? <><p>{`${ask.name || 'That home'} gets your name, ${app.home.user.name}, and lets you in from now on. Your password stays here. Only continue if you know this address:`} <strong class="where">{short(ask.url)}</strong></p>
    {error && <p class="notice" role="alert">{error}</p>}
    <div class="form-end"><a class="btn btn-plain" href="#/">Cancel</a><Button tone="primary" busy={busy} onClick={add}>Add this home</Button></div></>
    : error || !['open', 'added'].includes(what) ? <><p class="notice" role="alert">{error || 'That link doesn’t work. Try again from Settings, Homes.'}</p><div class="form-end"><a class="btn btn-primary" href="#/settings/homes">Your homes</a></div></>
      : <p class="muted" role="status">One moment…</p>;
  return <><PageHead title={what === 'add' ? `Add ${ask?.name || 'a home'} to your account?` : 'Your homes'} /><div class="section"><div class="card stack">{body}</div></div></>;
}

/** The name of the home on the home page. With more than one home it's also how to switch. */
export function HomeName({ home }) {
  const [choosing, setChoosing] = useState(false);
  if (!home.homes.length) return <h1>{home.home.name}</h1>;
  return <><h1><button type="button" class="home-name" aria-haspopup="dialog" aria-label={`${home.home.name}. Switch to another home`} onClick={() => setChoosing(true)}>{home.home.name}<ChevronRight aria-hidden="true" /></button></h1>
    {choosing && <Sheet title="Your homes" onClose={() => setChoosing(false)}>
      <ul class="list home-list"><li><span class="list-main"><span class="disc"><House size={22} aria-hidden="true" /></span><span><strong>{home.home.name}</strong><span class="muted">You’re here</span></span><Check size={20} aria-hidden="true" /></span></li>
        {home.homes.map((h) => <li key={h.id}><button type="button" class="list-main" onClick={() => switchTo(h)}><span class="disc"><House size={22} aria-hidden="true" /></span><span><strong>{h.name}</strong><span class="muted">{short(h.url)}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul>
      <div class="form-end"><a class="btn btn-plain" href="#/settings/homes">Add or change homes</a></div></Sheet>}</>;
}

export function HomesSection({ home }) {
  const [adding, setAdding] = useState(false);
  const [moving, setMoving] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const account = home.homes.find((h) => h.how === 'account');
  const attached = home.cloud.attached && home.homes.find((h) => h.how === 'account' && h.url.endsWith(`//${home.cloud.site}`)); // has a line of its own
  const homes = home.homes.filter((h) => h !== attached);
  const guest = !home.user.hasPassword && account; // the account itself is in the other home
  const add = async (e) => {
    e.preventDefault();
    setBusy(true);
    const r = await attempt('home.add', { url });
    if (r) leaveFor(r.go); else setBusy(false);
  };
  const move = async (e) => { e.preventDefault(); if (await attempt('home.move', { id: moving.id, url }, 'Address saved')) setMoving(null); };
  const says = { open: '', account: 'Your account opens this home', via: `Through ${account?.name}` };
  return <>
    <CloudCard home={home} account={attached} />
    <p>{guest ? `You come in with your account from ${account.name}. Add more homes there.` : homes.length ? 'Tap a home to open it. On the home page, tap the name of the home to switch.' : 'Do you have Porchlight in another home, such as a vacation house? Add it here, and your account opens both.'}</p>
    {homes.length > 0 && <ul class="list home-list">{homes.map((h) => <li key={h.id}><button type="button" class="list-main" onClick={() => switchTo(h)}><span class="disc"><House size={22} aria-hidden="true" /></span><span><strong>{h.name}</strong><span class="muted">{[says[h.how], short(h.url)].filter(Boolean).join(', ')}</span></span></button>
      {h.how === 'open' && <button type="button" class="round" aria-label={`Change the address of ${h.name}`} onClick={() => { setUrl(h.url); setMoving(h); }}><Pencil size={18} aria-hidden="true" /></button>}
      {h.how !== 'via' && !(guest && h === account) && <button type="button" class="round" aria-label={`Remove ${h.name}`} onClick={() => setRemoving(h)}><Trash2 size={18} aria-hidden="true" /></button>}</li>)}</ul>}
    {!guest && <Button tone="primary" icon={Plus} onClick={() => { setUrl(''); setAdding(true); }}>Add a home</Button>}
    {phone && <Button onClick={() => phone.homes()}>Find homes on this Wi-Fi</Button>}
    <p class="help">Every home runs its own Porchlight. In a browser, a home only opens when this phone or computer can reach it: on its Wi-Fi, or through a VPN to it.</p>
    {adding && <Sheet title="Add a home" sub="You sign in there one last time. After that, your account from here opens it." onClose={() => setAdding(false)}><form onSubmit={add}>
      <Address value={url} onInput={(e) => setUrl(e.currentTarget.value)} />
      <div class="form-end"><Button type="submit" tone="primary" busy={busy}>Continue</Button></div></form></Sheet>}
    {moving && <Sheet title={`Address of ${moving.name}`} onClose={() => setMoving(null)}><form onSubmit={move}>
      <Address label="Address" value={url} onInput={(e) => setUrl(e.currentTarget.value)} /><div class="form-end"><Button type="submit" tone="primary">Save</Button></div></form></Sheet>}
    {removing && <Confirm title={`Remove ${removing.name}?`} text={removing.how === 'open' ? 'It’s no longer part of your account here. Nothing changes in that home, and you can add it again.' : `Your account from ${removing.name} can’t open this home any more. You sign in here with your password.`} yes="Remove" onYes={() => attempt('home.forget', { id: removing.id }, `${removing.name} removed`)} onClose={() => setRemoving(null)} />}
  </>;
}
