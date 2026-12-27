// Settings, People: who can use this home, and inviting someone new.
import { useEffect, useState } from 'preact/hooks';
import { LogOut, Mail, Plus, Send, Trash2 } from 'lucide-preact';
import { attempt, rpc, start, toast } from './client.js';
import { EmailAddress } from './email.jsx';
import { Button, Choice, Confirm, Field, Sheet } from './ui.jsx';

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

/** Asks for an email address. Whoever has none can get an account that the owner makes. */
function InviteSheet({ home, onDone, onClose }) {
  const [form, setForm] = useState({ email: '', role: 'member', address: home.home.address ?? '' });
  const [own, setOwn] = useState(null); // making the account for them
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
  const make = async (e) => { e.preventDefault(); if (await attempt('user.add', { ...own, role: form.role }, `${own.name} can now sign in`)) onDone(); };
  const role = <Role value={form.role} onChange={(value) => setForm({ ...form, role: value })} />;
  if (own) return <Sheet title="Make an account for someone" onClose={onClose}><form onSubmit={make}>
    <Field label="Name" value={own.name} onInput={(e) => setOwn({ ...own, name: e.currentTarget.value })} maxLength={40} autoComplete="off" required />
    <Field label="Password" help="At least 8 characters. They can change it after signing in." type="password" autoComplete="new-password" minLength={8} value={own.password} onInput={(e) => setOwn({ ...own, password: e.currentTarget.value })} required />
    {role}<div class="form-end"><Button onClick={() => setOwn(null)}>Back</Button><Button type="submit" tone="primary">Add person</Button></div></form></Sheet>;
  const without = <Button tone="quiet" onClick={() => setOwn({ name: '', password: '' })}>Make the account for them instead</Button>;
  if (!home.mail) return <Sheet title="Invite someone" onClose={onClose}><div class="stack"><p>Porchlight emails them a link to make their own account. First choose which email account it sends from. That takes a few minutes, once.</p>
    <div class="form-end">{without}<a class="btn btn-primary" href="#/settings/email">Set up email</a></div></div></Sheet>;
  const address = <Field label="Address of this home" inputMode="url" autoComplete="off" autoCapitalize="none" placeholder={unknown ? 'http://192.168.1.20:8300' : location.origin} value={form.address} onInput={set('address')} required={unknown}
    help={unknown ? 'You opened Porchlight at an address that only works on this computer. Type the one that phones use, so the link works for them.' : 'The link opens this address. Leave it empty to use the one you’re on now.'} />;
  return <Sheet title="Invite someone" sub="They get an email with a link to make their own account." onClose={onClose}><form onSubmit={invite}>
    <Field label="Their email address" type="email" autoComplete="off" placeholder="name@example.com" value={form.email} onInput={set('email')} required />
    {role}
    {unknown ? address : <details class="more"><summary>Address in the link</summary>{address}</details>}
    <div class="form-end">{without}<Button type="submit" tone="primary" icon={Send} busy={busy}>Send invitation</Button></div></form></Sheet>;
}

export function PeopleSection({ home }) {
  const owner = home.user.role === 'owner';
  const [everyone, setPeople] = useState([]);
  const [invites, setInvites] = useState([]);
  const people = owner ? everyone : [home.user];
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(null);
  const [emailing, setEmailing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const load = () => { if (owner) Promise.all([rpc('user.list'), rpc('invite.list')]).then(([p, i]) => { setPeople(p); setInvites(i); }, (e) => toast(e.message, 'bad')); };
  // "home" is new whenever something changed on the server, such as an invitation that was accepted.
  useEffect(load, [home]);
  return <>
    <ul class="list people">{people.map((p) => <li key={p.id}><span class="list-main"><span class="disc disc-letter">{p.name[0]?.toUpperCase()}</span><span><strong>{p.name}{p.id === home.user.id && ' (you)'}</strong><span class="muted">{p.role === 'owner' ? 'Owner, can change settings' : 'Can control the home'}{!p.hasPassword && <><br />Comes in from another home</>}{p.email && <><br />{p.email}</>}</span></span></span>
      <Button onClick={() => setEmailing(p)}>Email</Button><Button onClick={() => setChanging(p)}>Password</Button>{owner && p.id !== home.user.id && <button type="button" class="round" aria-label={`Remove ${p.name}`} onClick={() => setRemoving(p)}><Trash2 size={18} /></button>}</li>)}
      {invites.map((i) => <li key={i.id}><span class="list-main"><span class="disc"><Mail size={22} aria-hidden="true" /></span><span><strong class="where">{i.email}</strong><span class="muted">{i.late ? 'The invitation is too old. Send a new one.' : `Invited${i.role === 'owner' ? ' as an owner' : ''}. The link works until ${day(i.expires)}`}</span></span></span>
        <Button onClick={() => attempt('invite.send', { id: i.id }, `A new link is on its way to ${i.email}. The old one stopped working.`)}>Send again</Button><button type="button" class="round" aria-label={`Remove the invitation for ${i.email}`} onClick={() => attempt('invite.remove', { id: i.id }, 'Invitation removed. Its link stopped working.')}><Trash2 size={18} /></button></li>)}</ul>
    <div class="button-row">{owner && <Button tone="primary" icon={Plus} onClick={() => setAdding(true)}>Invite someone</Button>}<Button icon={LogOut} onClick={async () => { if (await attempt('sign-out')) start(); }}>Sign out</Button></div>
    {adding && <InviteSheet home={home} onDone={() => { setAdding(false); load(); }} onClose={() => setAdding(false)} />}
    {emailing && <Sheet title={emailing.id === home.user.id ? 'Your email address' : `Email address of ${emailing.name}`} onClose={() => setEmailing(null)}><EmailAddress person={emailing} onSaved={() => { setEmailing(null); load(); }} /></Sheet>}
    {changing && <PasswordSheet person={changing} self={changing.id === home.user.id} onClose={() => setChanging(null)} />}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="They’ll be signed out everywhere and can’t get back in." yes="Remove" onYes={async () => { await attempt('user.remove', { id: removing.id }, `${removing.name} removed`); load(); }} onClose={() => setRemoving(null)} />}
  </>;
}
