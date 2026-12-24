import { useEffect, useState } from 'preact/hooks';
import { Check, ChevronRight, Fan, Lightbulb, Plug, RadioReceiver, RefreshCw, Router, Search, Speaker, Tv, Wand } from 'lucide-preact';
import { app, attempt, rpc } from './client.js';
import { EquipmentParts } from './equipment.jsx';
import { NotesButton } from './notes.jsx';
import { goTo } from './route.js';
import { Button, Field, PageHead } from './ui.jsx';

const CATEGORY = { lights: ['Lights', Lightbulb], switches: ['Plugs and switches', Plug], fans: ['Fans', Fan], tv: ['TVs', Tv], receiver: ['AV receivers', RadioReceiver], media: ['Speakers and streaming', Speaker], hubs: ['Smart home hubs', Router], other: ['Other', Plug], demo: ['Just looking?', Wand] };
const CategoryIcon = ({ category }) => { const I = CATEGORY[category]?.[1] ?? Plug; return <I size={22} aria-hidden="true" />; };

/** Several files at once, such as the keys that come out of pairing. Only their text is sent on. */
function FilesField({ field, value, onChange }) {
  const [names, setNames] = useState([]);
  const pick = async (e) => {
    const files = [...e.currentTarget.files].slice(0, 10);
    setNames(files.map((f) => f.name));
    onChange(files.some((f) => f.size > 100_000) ? [] : await Promise.all(files.map((f) => f.text())));
  };
  return <Field label={field.label} help={field.help}>{(id) => <><input id={id} class="files-input" type="file" multiple required={field.required && !value?.length} onChange={pick} />
    {names.length > 1 && <p class="muted">{names.join(', ')}</p>}</>}</Field>;
}

/** Fills in one brand's details, walks through any button to press, then connects. */
function Connect({ type, start, onDone, onBack }) {
  const [values, setValues] = useState(start?.config ?? {});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null); // a second step, such as a number showing on the TV
  // When the search already found it, only ask for what's still missing.
  const fields = ask?.fields ?? type.fields.filter((f) => !start || (start.ask.includes(f.key) || (error && f.key !== 'host')));
  const connect = async (e) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await rpc('connection.add', { type: type.type, config: values });
      if (!result.ask) { onDone(result); return; }
      setAsk(result.ask);
      setValues((v) => ({ ...v, ...Object.fromEntries(result.ask.fields.map((f) => [f.key, ''])) }));
    } catch (x) {
      setError(x.message);
      if (x.code === 'start-over') { setAsk(null); setValues((v) => ({ ...v, pin: '' })); }
    }
    setBusy(false);
  };
  return (
    <form class="card connect" onSubmit={connect}>
      <h2>{start ? start.name : type.name}</h2>
      {(ask ?? type.pairing) && <div class="pairing"><strong>{(ask ?? type.pairing).title}</strong><p>{(ask ?? type.pairing).text}</p></div>}
      {!ask && type.note && <p class="muted">{type.note}</p>}
      {type.notes && <div><NotesButton type={type.type}>Step-by-step instructions</NotesButton></div>}
      {type.remembered?.length > 0 && <p class="muted">Your {type.name} sign-in is remembered from last time, so you can leave it empty.</p>}
      {fields.map((f) => (f.type === 'files' ? <FilesField key={f.key} field={f} value={values[f.key]} onChange={(v) => setValues((old) => ({ ...old, [f.key]: v }))} /> : <Field key={f.key} label={f.label + (f.required || (f.type === 'address' && !f.help) ? '' : ' (optional)')} help={f.type === 'address' && !f.help ? 'Looks like 192.168.1.20. You can find it in the brand’s own app, or in your router’s list of devices.' : f.help}
        type={f.type === 'password' ? 'password' : f.type === 'email' ? 'email' : 'text'} inputMode={f.type === 'address' ? 'decimal' : f.type === 'code' ? 'numeric' : undefined} autoComplete={f.type === 'code' ? 'one-time-code' : 'off'} placeholder={f.placeholder} required={f.required}
        value={values[f.key] ?? ''} onInput={(e) => setValues({ ...values, [f.key]: e.currentTarget.value })} />))}
      {error && <p class="notice" role="alert">{error}</p>}
      <div class="form-end"><Button onClick={onBack} disabled={busy}>Back</Button><Button type="submit" tone="primary" busy={busy}>{busy ? (type.pairing ? 'Waiting…' : 'Connecting…') : 'Connect'}</Button></div>
    </form>
  );
}

/** After connecting: give everything a room straight away, while people still remember what's what. */
function Place({ conn, onMore, onFinish, finishText }) {
  const { home } = app;
  const [waited, setWaited] = useState(false);
  useEffect(() => { const t = setTimeout(() => setWaited(true), 6000); return () => clearTimeout(t); }, []);
  const devices = home.devices.filter((d) => d.connId === conn.id);
  const c = home.connections.find((x) => x.id === conn.id);
  const end = <div class="form-end"><Button onClick={onMore}>Add another</Button>{finishText && <Button tone="primary" onClick={onFinish}>{finishText}</Button>}</div>;
  if (c?.shared) return <div class="card section"><h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{conn.name} is connected</h2><EquipmentParts c={c} home={home} />{end}</div>;
  return (
    <div class="card">
      <h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{conn.name} is connected</h2>
      {devices.length ? <p>Which room is each one in? You can change this later.</p> : waited ? <p>It connected, but hasn’t reported any devices yet. They’ll appear on your home screen as soon as it does.</p> : <p><span class="spinner" /> Getting its devices…</p>}
      <ul class="place">{devices.map((d) => <li key={d.id}><label for={`p-${d.id}`}>{d.name}</label>
        <select id={`p-${d.id}`} value={d.roomId ?? ''} onChange={(e) => attempt('device.update', { id: d.id, roomId: e.currentTarget.value || null })}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></li>)}</ul>
      {c?.parts && <p class="help">{`Does it serve more than one room? `}<button type="button" class="link" onClick={() => attempt('connection.share', { id: conn.id, shared: true })}>{`Set up its ${c.parts.word}s`}</button></p>}
      {end}
    </div>
  );
}

export function AddDevices({ onFinish, finishText = 'Done' }) {
  const [types, setTypes] = useState([]);
  const [step, setStep] = useState({ name: 'find' });
  const [search, setSearch] = useState({ state: 'idle' });
  const [network, setNetwork] = useState('');

  const loadTypes = () => rpc('connection.types').then(setTypes, () => {});
  useEffect(() => { loadTypes(); }, []);
  const look = async (e) => {
    e?.preventDefault();
    setSearch({ state: 'busy' });
    try { setSearch({ state: 'done', ...await rpc('discover', network ? { network } : {}) }); } catch (x) { setSearch({ state: 'failed', message: x.message }); }
  };
  useEffect(() => { look(); }, []);

  const done = (conn) => { setSearch((s) => ({ ...s, found: s.found?.map((f) => (f === step.start ? { ...f, added: true } : f)) })); loadTypes(); setStep({ name: 'place', conn }); };
  if (step.name === 'connect') return <Connect key={step.type.type} type={step.type} start={step.start} onDone={done} onBack={() => setStep({ name: 'find' })} />;
  if (step.name === 'place') return <Place conn={step.conn} finishText={finishText} onFinish={onFinish} onMore={() => setStep({ name: 'find' })} />;

  const pick = (type, start) => setStep({ name: 'connect', type, start });
  const groups = Object.keys(CATEGORY).map((c) => [c, types.filter((t) => (CATEGORY[t.category] ? t.category : 'other') === c)]).filter(([, t]) => t.length);
  return <>
    <section class="card finder">
      <div class="row-line"><h2>Found in your home</h2>{search.state !== 'busy' && <Button tone="quiet" icon={RefreshCw} onClick={look}>Look again</Button>}</div>
      {search.state === 'busy' && <p class="looking" role="status"><Search size={20} aria-hidden="true" />Looking around your network. This can take a minute or two.</p>}
      {search.state === 'failed' && <p class="notice" role="alert">{search.message}</p>}
      {search.state === 'done' && <>
        {search.found.length > 0 ? <ul class="found">{search.found.map((f) => <li key={f.type + f.config.host}><span class="disc"><CategoryIcon category={f.category} /></span>
          <span><strong>{f.name}</strong><span class="muted">{f.brand}</span></span>
          {f.added ? <span class="tag"><Check size={16} aria-hidden="true" />Added</span> : <Button tone="primary" onClick={() => pick(types.find((t) => t.type === f.type), f)} disabled={!types.length}>Add</Button>}</li>)}</ul>
          : <p>{search.networks.length ? 'Nothing new turned up. Make sure your devices are switched on and on the same Wi-Fi.' : 'I couldn’t tell which network your home uses.'}</p>}
        <details open={!search.networks.length}><summary>Something missing?</summary>
          <form class="inline-form" onSubmit={look}><Field label="Your phone’s Wi-Fi address" help="On your phone, open Wi-Fi settings and tap your network. The IP address looks like 192.168.1.20." placeholder="192.168.1.20" value={network} onInput={(e) => setNetwork(e.currentTarget.value)} required /><Button type="submit">Search there</Button></form></details>
      </>}
    </section>
    <section class="brands"><h2>Or choose what you have</h2>
      {groups.map(([c, ts]) => <div key={c}><h3>{CATEGORY[c][0]}</h3><ul>{ts.map((t) => <li key={t.type}><button type="button" onClick={() => pick(t)}><span class="disc"><CategoryIcon category={c} /></span><span><strong>{t.name}</strong><span class="muted">{t.blurb}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul></div>)}
    </section>
  </>;
}

export const AddPage = () => <><PageHead title="Add a device" text="Pick something that was found, or choose the brand yourself." back={['#/', 'Home']} /><AddDevices onFinish={() => { goTo('#/'); }} /></>;
