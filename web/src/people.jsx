// Settings, People: who can use this home, and inviting someone new.
import { Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { Link2, LogOut, Mail, Plus, Send, Tablet, Trash2 } from 'lucide-preact';
import { attempt, rpc, start, toast } from './client.js';
import { EmailAddress } from './email.jsx';
import { forgetHere } from './notifications.jsx';
import { Button, Choice, Confirm, Field, Sheet, Switch } from './ui.jsx';

const ROLES = [{ value: 'member', name: 'Control the home' }, { value: 'owner', name: 'Change settings too' }];
const Role = ({ value, onChange }) => <><p class="label">What can they do?</p><Choice label="What can they do?" value={value} options={ROLES} onChange={onChange} /></>;
const day = (at) => new Date(at).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
const onlyHere = /^(localhost|127\.|\[::1\])/;

function PasswordSheet({ person, self, onClose }) {
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const save = async (e) => {
    e.preventDefault();
    const r = await attempt('user.password', { id: person.id, current, password }, self ? 'Password saved. Please sign in again.' : `${person.name} can now sign in with the new password`);
    if (r) { onClose(); if (r.signInAgain) start(); }
  };
  return <Sheet title={!self ? `New password for ${person.name}` : person.hasPassword ? 'Change your password' : 'Choose a password for this home'} onClose={onClose}><form onSubmit={save}>
    {self && person.hasPassword && <Field label="Current password" type="password" autoComplete="current-password" value={current} onInput={(e) => setCurrent(e.currentTarget.value)} required />}
    <Field label="New password" type="password" autoComplete="new-password" minLength={8} help="At least 8 characters." value={password} onInput={(e) => setPassword(e.currentTarget.value)} required />
    <div class="form-end"><Button type="submit" tone="primary">Save password</Button></div></form></Sheet>;
}

/** For an iPad on the wall, or someone without email: a name and a password that the owner chooses. */
function LocalSheet({ onDone, onClose }) {
  const [form, setForm] = useState({ name: '', password: '', local: true, role: 'member' });
  const set = (k) => (e) => setForm({ ...form, [k]: e.currentTarget.value });
  const make = async (e) => { e.preventDefault(); if (await attempt('user.add', form, `${form.name.trim()} can now sign in`)) onDone(); };
  return <Sheet title="Add a local account" sub="For an iPad on the wall, or anything else the household shares." onClose={onClose}><form onSubmit={make}>
    <Field label="Name to sign in with" placeholder="Kitchen iPad" value={form.name} onInput={set('name')} maxLength={40} autoComplete="off" required />
    <Field label="Password" type="password" autoComplete="new-password" minLength={8} help={`At least 8 characters. ${form.local ? 'Only an owner can change it.' : 'They can change it after signing in.'}`} value={form.password} onInput={set('password')} required />
    <div class="row-line"><div><strong>Only on the home network</strong><p class="help">{form.local ? 'It can control the home, but not change settings, and it doesn’t work anywhere else.' : 'It works anywhere Porchlight can be reached, like an account that someone made with an invitation.'}</p></div><Switch on={form.local} label="Only on the home network" onChange={(local) => setForm({ ...form, local })} /></div>
    {!form.local && <Role value={form.role} onChange={(role) => setForm({ ...form, role })} />}
    <div class="form-end"><Button type="submit" tone="primary">Add account</Button></div></form></Sheet>;
}

/** The accounts from Porchlight Cloud, or another home, that open this home as this person. */
function LinkedSheet({ person, onDone, onClose }) {
  const remove = async (f) => { if (await attempt('user.unlink', { id: person.id, from: f.id }, `${person.name} can’t sign in with ${f.name} any more`)) onDone(); };
  return <Sheet title={`How ${person.name} signs in`} sub="These accounts open this home without a password." onClose={onClose}>
    <ul class="list">{person.from.map((f) => <li key={f.id}><span class="list-main"><span class="disc"><Link2 size={22} aria-hidden="true" /></span><span><strong>{f.name}</strong>{f.email && <span class="muted where">{f.email}</span>}</span></span>{person.hasPassword && <Button onClick={() => remove(f)}>Remove</Button>}</li>)}</ul>
    <p class="help">{person.hasPassword ? `After removing one, ${person.name} is signed out everywhere, right away, and signs in here with a password.` : `${person.name} has no password for this home. To keep them out, close this and tap the bin next to their name. That works right away, also without internet.`}</p></Sheet>;
}

/** Asks for an email address. */
function InviteSheet({ home, onDone, onClose }) {
  const [form, setForm] = useState({ email: '', role: 'member', address: home.home.address ?? '' });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.currentTarget.value });
  const unknown = !__PREVIEW__ && onlyHere.test(location.hostname);
  const invite = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('invite.send', form, `The invitation is on its way to ${form.email.trim()}`);
    setBusy(false);
    if (ok) onDone();
  };
  const role = <Role value={form.role} onChange={(value) => setForm({ ...form, role: value })} />;
  if (!home.mail) return <Sheet title="Invite someone" onClose={onClose}><div class="stack"><p>Porchlight emails them a link to make their own account. First choose which email account it sends from. That takes a few minutes, once.</p>
    <div class="form-end"><a class="btn btn-primary" href="#/settings/email">Set up email</a></div></div></Sheet>;
  const address = <Field label="Address of this home" inputMode="url" autoComplete="off" autoCapitalize="none" placeholder={unknown ? 'http://192.168.1.20:8300' : location.origin} value={form.address} onInput={set('address')} required={unknown}
    help={unknown ? 'You opened Porchlight at an address that only works on this computer. Type the one that phones use, so the link works for them.' : 'The link opens this address. Leave it empty to use the one you’re on now.'} />;
  return <Sheet title="Invite someone" sub="They get an email with a link to make their own account." onClose={onClose}><form onSubmit={invite}>
    <Field label="Their email address" type="email" autoComplete="off" placeholder="name@example.com" value={form.email} onInput={set('email')} required />
    {role}
    {unknown ? address : <details class="more"><summary>Address in the link</summary>{address}</details>}
    <div class="form-end"><Button type="submit" tone="primary" icon={Send} busy={busy}>Send invitation</Button></div></form></Sheet>;
}

export function PeopleSection({ home }) {
  const owner = home.user.role === 'owner';
  const [everyone, setPeople] = useState([]);
  const [invites, setInvites] = useState([]);
  const people = owner ? everyone : [home.user];
  const [adding, setAdding] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [changing, setChanging] = useState(null);
  const [emailing, setEmailing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const [linked, setLinked] = useState(null);
  const load = () => { if (owner) Promise.all([rpc('user.list'), rpc('invite.list')]).then(([p, i]) => { setPeople(p); setInvites(i); }, (e) => toast(e.message, 'bad')); };
  // "home" is new whenever something changed on the server, such as an invitation that was accepted.
  useEffect(load, [home]);
  return <>
    <ul class="list people">{people.map((p) => <li key={p.id}><span class="list-main">{p.local ? <span class="disc"><Tablet size={22} aria-hidden="true" /></span> : <span class="disc disc-letter">{p.name[0]?.toUpperCase()}</span>}<span><strong>{p.name}{p.id === home.user.id && ' (you)'}</strong><span class="muted">{p.local ? 'Local account, only on the home network' : p.role === 'owner' ? 'Owner, can change settings' : 'Can control the home'}{p.id === home.user.id && !p.local && !p.email && <><br />Add your email address, for when you forget your password</>}{p.from?.length ? p.from.map((f) => <Fragment key={f.id}><br />{`Signs in with ${f.name}${f.email && f.email !== p.email ? `, ${f.email}` : ''}`}</Fragment>) : !p.hasPassword && <><br />Comes in from another home</>}{p.email && <><br />{p.email}</>}</span></span></span>
      {!p.local && <Button onClick={() => setEmailing(p)}>Email</Button>}{(owner || !p.local) && <Button onClick={() => setChanging(p)}>Password</Button>}{p.from?.length > 0 && p.id !== home.user.id && <button type="button" class="round" aria-label={`Other accounts of ${p.name}`} onClick={() => setLinked(p)}><Link2 size={18} aria-hidden="true" /></button>}{owner && p.id !== home.user.id && <button type="button" class="round" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}><Trash2 size={18} /></button>}</li>)}
      {invites.map((i) => <li key={i.id}><span class="list-main"><span class="disc"><Mail size={22} aria-hidden="true" /></span><span><strong class="where">{i.email}</strong><span class="muted">{i.late ? 'The invitation is too old. Send a new one.' : `Invited${i.role === 'owner' ? ' as an owner' : ''}. The link works until ${day(i.expires)}`}</span></span></span>
        <Button onClick={() => attempt('invite.send', { id: i.id }, `A new link is on its way to ${i.email}. The old one stopped working.`)}>Send again</Button><button type="button" class="round" aria-label={`Remove the invitation for ${i.email}`} onClick={() => attempt('invite.remove', { id: i.id }, 'Invitation removed. Its link stopped working.')}><Trash2 size={18} /></button></li>)}</ul>
    <div class="button-row">{owner && <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>Invite someone</Button>}{owner && <Button icon={Tablet} onClick={() => setSharing(true)}>Add a local account</Button>}<Button icon={LogOut} onClick={async () => { await forgetHere(); if (await attempt('sign-out')) start(); }}>Sign out</Button></div>
    {adding && <InviteSheet home={home} onDone={() => { setAdding(false); load(); }} onClose={() => setAdding(false)} />}
    {sharing && <LocalSheet onDone={() => { setSharing(false); load(); }} onClose={() => setSharing(false)} />}
    {emailing && <Sheet title={emailing.id === home.user.id ? 'Your email address' : `Email address of ${emailing.name}`} onClose={() => setEmailing(null)}><EmailAddress person={emailing} onSaved={() => { setEmailing(null); load(); }} /></Sheet>}
    {changing && <PasswordSheet person={changing} self={changing.id === home.user.id} onClose={() => setChanging(null)} />}
    {linked && <LinkedSheet person={linked} onDone={() => { setLinked(null); load(); }} onClose={() => setLinked(null)} />}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="They’ll be signed out everywhere and can’t get back in." yes="Remove" onYes={async () => { await attempt('user.remove', { id: removing.id }, `${removing.name} removed`); load(); }} onClose={() => setRemoving(null)} />}
  </>;
}
