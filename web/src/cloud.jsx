// Settings, Homes: signing in to Porchlight Cloud, so the phone app opens this home from anywhere. How it works is in server/cloud.js.
import { useState } from 'preact/hooks';
import { Cloud } from 'lucide-preact';
import { attempt, rpc } from './client.js';
import { Button, Confirm, Field, Sheet } from './ui.jsx';

function SignInSheet({ home, onClose }) {
  const [email, setEmail] = useState(home.user.email ?? '');
  const [code, setCode] = useState(null); // null until it was sent
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (go) => { setBusy(true); setError(''); try { await go(); } catch (e) { setError(e.message); } setBusy(false); };
  const send = (e) => { e.preventDefault(); run(async () => { await rpc('cloud.code', { email }); setCode(''); }); };
  const finish = (e) => { e.preventDefault(); run(async () => { await rpc('cloud.attach', { email, code }); onClose(); }); };
  const problem = error && <p class="notice" role="alert">{error}</p>;
  if (code === null) return <Sheet title="Use this home from anywhere" sub="Use the same email address in the Porchlight app on your phone." onClose={onClose}><form onSubmit={send}>
    <Field label="Your email address" type="email" autoComplete="email" placeholder="name@example.com" value={email} onInput={(e) => setEmail(e.currentTarget.value)} required />
    <p class="help">{`${home.cloud.site} gets your name and email address, and the name and addresses of this home. What passes between your phone and your home is encrypted, so it can’t be read there.`}</p>
    {problem}<div class="form-end"><Button type="submit" tone="primary" busy={busy}>Send me a code</Button></div></form></Sheet>;
  return <Sheet key="code" title="Check your email" sub={`A code of 6 digits is on its way to ${email.trim()}. It works for 10 minutes.`} onClose={onClose}><form onSubmit={finish}>
    <Field label="Code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} value={code} onInput={(e) => setCode(e.currentTarget.value)} required />
    {problem}<div class="form-end"><Button onClick={() => { setCode(null); setError(''); }}>Back</Button><Button type="submit" tone="primary" busy={busy}>Connect this home</Button></div></form></Sheet>;
}

export function CloudCard({ home, account }) {
  const [asking, setAsking] = useState('');
  const { attached, connected, email } = home.cloud;
  const says = !attached ? 'Open this home in the Porchlight app, also when you’re away.' : connected ? `Connected, as ${email}` : 'Not connected right now. It tries again by itself. At home everything keeps working.';
  return <>
    <ul class="list home-list"><li><span class="list-main"><span class="disc"><Cloud size={22} aria-hidden="true" /></span><span><strong>Porchlight Cloud</strong><span class="muted" role="status">{says}</span></span></span>
      {!attached ? <Button tone="primary" onClick={() => setAsking('sign-in')}>Sign in</Button> : home.user.hasPassword && <Button onClick={() => setAsking('remove')}>Remove</Button>}</li></ul>
    {asking === 'sign-in' && <SignInSheet home={home} onClose={() => setAsking('')} />}
    {asking === 'remove' && <Confirm title="Remove Porchlight Cloud?" text="Your account there can’t open this home any more, at home or away. You still sign in here with your password." yes="Remove" onYes={() => attempt('home.forget', { id: account.id }, 'Porchlight Cloud removed')} onClose={() => setAsking('')} />}
  </>;
}
