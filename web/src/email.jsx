// Settings, Email, and the step of an automation that sends one.
import { useEffect, useState } from 'preact/hooks';
import { ExternalLink, Plus, Send, Trash2 } from 'lucide-preact';
import { PROVIDERS, SECURITY } from '../../server/core/mail.js';
import { attempt, rpc, toast } from './client.js';
import { Button, Confirm, Field } from './ui.jsx';

const Picker = ({ label, value, options, onChange, help }) => <Field label={label} help={help}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
  {!options.some((o) => o.value === value) && <option value="" disabled>Choose one</option>}{options.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}</select>}</Field>;

/** What someone has to do at their provider first, with links to the right pages. */
function Steps({ provider }) {
  return <div class="mail-steps">
    <p>{provider.intro}</p>
    {provider.steps.length > 0 && <ol>{provider.steps.map((s) => <li key={s.text}>{s.text}{s.link && <>{' '}<a href={s.link} target="_blank" rel="noreferrer">{s.label}<ExternalLink size={15} aria-hidden="true" /></a></>}</li>)}</ol>}
    {provider.steps.length > 0 && provider.notes.length > 0 ? <details><summary>If that doesn’t work</summary>{provider.notes.map((n) => <p key={n} class="help">{n}</p>)}</details> : provider.notes.map((n) => <p key={n} class="help">{n}</p>)}
  </div>;
}

export function EmailSection({ home }) {
  const [saved, setSaved] = useState(); // null when there's none yet
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState({ provider: '' });
  const [to, setTo] = useState(home.user.email ?? '');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(false);
  // "home" is new whenever something changed on the server, such as an email that couldn't be sent.
  useEffect(() => { rpc('mail.get').then(setSaved, (e) => toast(e.message, 'bad')); }, [home]);
  if (saved === undefined) return null;
  const provider = PROVIDERS.find((p) => p.id === values.provider);
  const own = provider?.id === 'other';
  const set = (key) => (e) => { const { value } = e.currentTarget; setValues((v) => ({ ...v, [key]: value })); };
  const choose = (id) => { const p = PROVIDERS.find((x) => x.id === id); setValues(saved?.provider === id ? { ...saved, password: '' } : { provider: id, from: '', host: '', port: p.port, security: p.security, user: '', password: '' }); };
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('mail.save', { values, to: to.trim() || values.from }, `It works. A test email is on its way to ${to.trim() || values.from}.`);
    setBusy(false);
    if (ok) setEditing(false);
  };
  const again = async () => {
    setBusy(true);
    await attempt('mail.save', { values: { ...saved, password: '' }, to: to.trim() || saved.from }, `A test email is on its way to ${to.trim() || saved.from}.`);
    setBusy(false);
  };
  const Tester = <Field label="Send a test email to" type="email" value={to} placeholder={(editing || !saved ? values.from : saved.from) || 'name@example.com'} onInput={(e) => setTo(e.currentTarget.value)} />;

  if (saved && !editing) return <div class="card stack">
    <div><h2>{PROVIDERS.find((p) => p.id === saved.provider)?.name}</h2><p>Porchlight sends from <strong>{saved.from}</strong>.</p></div>
    {saved.problem && <p class="notice">{`The last email didn’t get out. ${saved.problem}`}</p>}
    <p class="help">It’s for inviting people in <a href="#/settings/people">Settings, People</a>, for people who forgot their password, for <a href="#/settings/reminders">reminders</a>, and for automations with the step “Send an email”.</p>
    {Tester}
    <div class="form-end"><Button tone="danger-quiet" onClick={() => setRemoving(true)}>Remove</Button><Button onClick={() => { choose(saved.provider); setEditing(true); }}>Change</Button><Button tone="primary" icon={Send} busy={busy} onClick={again}>Send test</Button></div>
    {removing && <Confirm title="Stop sending emails?" text="Porchlight forgets this account and its password. Automations and reminders keep working, but their emails aren’t sent, and nobody can be invited or get a new password by email." yes="Remove" onYes={() => attempt('mail.remove', {}, 'Email account removed')} onClose={() => setRemoving(false)} />}
  </div>;

  return <form class={`card stack mail-form ${provider?.steps.length ? 'has-steps' : ''}`} onSubmit={save}>
    <Picker label="Who is your email with?" value={values.provider} options={PROVIDERS.map((p) => ({ value: p.id, name: p.name }))} onChange={choose} help={provider ? '' : 'Porchlight sends its emails from this account. The next steps appear when you choose one.'} />
    {provider && <Steps provider={provider} />}
    {provider && !provider.unavailable && <div class="mail-fields">
      <Field label={own ? 'Send from this address' : 'Your email address'} type="email" autoComplete="off" value={values.from} onInput={set('from')} placeholder={provider.address} required />
      {own && <>
        <div class="two"><Field label="Mail server" value={values.host} onInput={set('host')} placeholder="smtp.example.com" autoComplete="off" required /><Field label="Port" type="number" min="1" max="65535" value={values.port} onInput={set('port')} required /></div>
        <Picker label="Security" value={values.security} options={SECURITY} onChange={(security) => setValues({ ...values, security })} />
        <Field label="User name" help="Often your whole email address." value={values.user} onInput={set('user')} autoComplete="off" />
      </>}
      <Field label={provider.password} type="password" autoComplete="new-password" value={values.password} onInput={set('password')} required={!own && saved?.provider !== provider.id} placeholder={saved?.provider === provider.id && saved.user ? '••••••••' : ''} help={saved?.provider === provider.id && saved.user ? 'Saved, but not shown. Leave this empty to keep it.' : undefined} />
      {Tester}
      <div class="form-end">{saved && <Button onClick={() => setEditing(false)}>Cancel</Button>}<Button type="submit" tone="primary" icon={Send} busy={busy}>Save and send a test</Button></div>
    </div>}
    {saved && provider?.unavailable && <div class="form-end"><Button onClick={() => setEditing(false)}>Cancel</Button></div>}
  </form>;
}

/** Someone's email address, for the People page. */
export function EmailAddress({ person, onSaved }) {
  const [email, setEmail] = useState(person.email ?? '');
  const save = async (e) => { e.preventDefault(); if (await attempt('user.email', { id: person.id, email }, email.trim() ? 'Email address saved' : 'Email address removed')) onSaved(); };
  return <form onSubmit={save}>
    <Field label="Email address" type="email" autoComplete="off" value={email} onInput={(e) => setEmail(e.currentTarget.value)} placeholder="name@example.com" help="To sign in with, to get a new password if you forget it, and for emails from automations and reminders. Leave it empty for none." />
    <div class="form-end"><Button type="submit" tone="primary">Save</Button></div></form>;
}

/** Who gets an email: everyone with an address, and what to do about those without. */
export function PeopleTicks({ home, people, onChange }) {
  const without = home.people.filter((p) => !p.hasEmail && !p.local);
  return <><ul class="ticks">{home.people.filter((p) => p.hasEmail).map((p) => <li key={p.id}><label><input type="checkbox" checked={people.includes(p.id)} onChange={() => onChange(people.includes(p.id) ? people.filter((x) => x !== p.id) : [...people, p.id])} /><span>{p.name}</span></label></li>)}</ul>
    {without.length > 0 && <p class="help">{`${without.map((p) => p.name).join(', ')} ${without.length === 1 ? 'has' : 'have'} no email address yet. `}<a href="#/settings/people">Add it in Settings, People</a></p>}</>;
}

/** A new email step. The camera that sets off the automation is only suggested, because its picture leaves the home. */
export const newEmail = (home) => ({ type: 'email', people: home.people.filter((p) => p.id === home.user.id && p.hasEmail).map((p) => p.id), others: [], subject: '', message: '', cameraId: null });
/** Enough is filled in to save it. */
export const emailReady = (a, home) => a.others.some((x) => x.trim()) || a.people.some((id) => home.people.some((p) => p.id === id));

export function EmailStep({ a, set, home, trigger }) {
  const patch = (p) => set({ ...a, ...p });
  if (!home.mail) return <p class="notice">Set up the account to send from first, in <a href="#/settings/email">Settings, Email</a>.</p>;
  const cameras = home.devices.filter((d) => d.kind === 'camera');
  const suggested = cameras.find((d) => d.id === trigger.deviceId);
  return <div class="email-step">
    <div><p class="label">Who gets it?</p>
      <PeopleTicks home={home} people={a.people} onChange={(people) => patch({ people })} />
    </div>
    {a.others.map((x, i) => <div class="email-other" key={i}><input type="email" aria-label="Another email address" value={x} placeholder="name@example.com" required onInput={(e) => patch({ others: a.others.map((y, j) => (j === i ? e.currentTarget.value : y)) })} /><button type="button" class="round" aria-label="Remove this address" onClick={() => patch({ others: a.others.filter((_, j) => j !== i) })}><Trash2 size={18} aria-hidden="true" /></button></div>)}
    <Button tone="quiet" icon={Plus} onClick={() => patch({ others: [...a.others, ''] })}>Another address</Button>
    <Field label="Subject" value={a.subject} maxLength={150} onInput={(e) => patch({ subject: e.currentTarget.value })} placeholder="Written for you: what happened, and when" />
    <Field label="Message" help="Leave the subject and message empty and Porchlight writes them. It always adds what happened and the time.">{(id) => <textarea id={id} rows="3" maxLength={4000} value={a.message} onInput={(e) => patch({ message: e.currentTarget.value })} placeholder="Written for you" />}</Field>
    {cameras.length > 0 && <Field label="Picture from a camera" help={a.cameraId ? 'One picture, taken when the automation runs.' : suggested ? `${suggested.name} sets this off, so its picture would show what happened.` : undefined}>{(id) => <select id={id} value={a.cameraId ?? ''} onChange={(e) => patch({ cameraId: e.currentTarget.value || null })}>
      <option value="">No picture</option>{a.cameraId && !cameras.some((d) => d.id === a.cameraId) && <option value={a.cameraId}>Removed camera</option>}{cameras.toSorted((x, y) => (y === suggested) - (x === suggested)).map((d) => <option key={d.id} value={d.id}>{d.name}{d === suggested ? ' (suggested)' : ''}</option>)}</select>}</Field>}
  </div>;
}
