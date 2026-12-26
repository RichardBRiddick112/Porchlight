// How a device is reached: its address, sign-in and pairing. For when something changed after it was added.
import { useEffect, useState } from 'preact/hooks';
import { Cable, Link } from 'lucide-preact';
import { rpc, toast } from './client.js';
import { DeviceFields } from './fields.jsx';
import { Button, Field, Sheet } from './ui.jsx';

const STATUS = { ok: 'Working', connecting: 'Connecting…', error: 'Not working' };

function ConfigurationSheet({ c, onClose }) {
  const [about, setAbout] = useState(null);
  const [name, setName] = useState('');
  const [values, setValues] = useState({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(null);
  const [pairing, setPairing] = useState(false);
  const [ask, setAsk] = useState(null); // a second step while pairing, such as a number showing on the TV
  useEffect(() => {
    rpc('connection.config', { id: c.id }).then((a) => {
      setAbout(a);
      setName(a.name);
      setValues(Object.fromEntries(a.fields.map((f) => [f.key, f.value ?? ''])));
    }, (e) => { toast(e.message, 'bad'); onClose(); });
  }, [c.id]);
  if (!about) return null;

  const save = async (anyway = false) => {
    setBusy(true);
    setProblem(null);
    const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => v !== (about.fields.find((f) => f.key === k)?.value ?? '')));
    try {
      const result = await rpc('connection.configure', { id: c.id, ...(name !== about.name && { name }), values: changed, pair: pairing, anyway });
      if (!result.ask) { toast(pairing ? 'Paired again' : 'Saved'); onClose(); return; }
      setAsk(result.ask);
      setValues((v) => ({ ...v, ...Object.fromEntries(result.ask.fields.map((f) => [f.key, f.value ?? ''])) }));
    } catch (e) {
      setProblem(e);
      if (e.code === 'start-over') { setAsk(null); setValues(({ pin, ...rest }) => rest); }
    }
    setBusy(false);
  };
  const leavePairing = () => { setPairing(false); setAsk(null); setProblem(null); setValues(({ pin, ...rest }) => rest); };
  const step = ask ?? about.pairing;
  return <Sheet title={pairing ? 'Pair again' : 'Configuration'} sub={pairing ? about.name : `${about.brand}, ${STATUS[c.status].toLowerCase()}`} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); save(); }}>
      {pairing ? <><div class="pairing"><strong>{step.title}</strong><p>{step.text}</p></div>
        <DeviceFields fields={ask?.fields ?? about.fields.map((f) => ({ ...f, saved: false }))} values={values} onChange={setValues} /></> : <>
        {c.message && <p class="notice">{c.message}</p>}
        {about.devices > 1 && <p class="muted">{`${c.name} connects ${about.devices} devices. What you change here is for all of them.`}</p>}
        <Field label="Name" value={name} maxLength={60} onInput={(e) => setName(e.currentTarget.value)} required />
        <DeviceFields fields={about.fields} values={values} onChange={setValues} />
        {!about.fields.length && <p class="muted">There’s nothing else to set for this one.</p>}
      </>}
      {problem && <div class="notice" role="alert"><p>{problem.message}</p>{problem.code === 'anyway' && <Button onClick={() => save(true)} disabled={busy}>Use this address anyway</Button>}</div>}
      <div class="form-end">{pairing && <Button onClick={leavePairing} disabled={busy}>Back</Button>}<Button type="submit" tone="primary" busy={busy}>{pairing ? (busy ? 'Waiting…' : 'Connect') : (busy ? 'Checking…' : 'Save')}</Button></div>
      {!pairing && about.pairing && <div class="pair-again"><Button icon={Link} onClick={() => { setProblem(null); setPairing(true); }} disabled={busy}>Pair again</Button><p class="help">Only if it was reset or replaced, or stopped accepting this app. Rooms and activities stay as they are.</p></div>}
    </form>
  </Sheet>;
}

export function ConfigurationButton({ c, tone = 'plain', label = 'Configuration' }) {
  const [open, setOpen] = useState(false);
  return <><Button tone={tone} icon={Cable} onClick={() => setOpen(true)}>{label}</Button>{open && <ConfigurationSheet c={c} onClose={() => setOpen(false)} />}</>;
}
