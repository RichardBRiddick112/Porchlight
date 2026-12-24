import { useEffect, useState } from 'preact/hooks';
import { Check, ChevronRight, Fan, Lightbulb, Plug, RadioReceiver, RefreshCw, Router, Search, Speaker, Tv, Wand, Cctv, DoorOpen, Thermometer, Warehouse } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { app, attempt, rpc } from './client.js';
import { DeviceFields } from './fields.jsx';
import { EquipmentParts } from './equipment.jsx';
import { cameraActivity, garageActivity, isDoorbell } from './endpoints.js';
import { NetworkDevices } from './network.jsx';
import { NotesButton } from './notes.jsx';
import { RemoteButtons, RemoteSettings } from './remote.jsx';
import { goTo } from './route.js';
import { Button, Field, PageHead } from './ui.jsx';

const CATEGORY = { lights: ['Lights', Lightbulb], switches: ['Plugs and switches', Plug], fans: ['Fans', Fan], tv: ['TVs', Tv], receiver: ['Receivers and HDMI switches', RadioReceiver], media: ['Speakers and streaming', Speaker], climate: ['Thermostats', Thermometer], cameras: ['Cameras and door intercoms', Cctv], hubs: ['Smart home hubs', Router], other: ['Other', Plug], demo: ['Just looking?', Wand] };
const CategoryIcon = ({ category }) => { const I = CATEGORY[category]?.[1] ?? Plug; return <I size={22} aria-hidden="true" />; };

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
      setValues((v) => ({ ...v, ...Object.fromEntries(result.ask.fields.map((f) => [f.key, f.value ?? ''])) }));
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
      <DeviceFields fields={fields} values={values} onChange={setValues} />
      {error && <p class="notice" role="alert">{error}</p>}
      <div class="form-end"><Button onClick={onBack} disabled={busy}>Back</Button><Button type="submit" tone="primary" busy={busy}>{busy ? (type.pairing ? 'Waiting…' : 'Connecting…') : 'Connect'}</Button></div>
    </form>
  );
}

/** One tap for a button in the bar that opens and closes the garage. */
function MakeGarageActivity({ doors, home }) {
  if (home.activities.some((a) => a.deviceIds.some((id) => doors.some((d) => d.id === id)))) return <p class="help">Your garage has an activity, so its button is in the bar at the bottom.</p>;
  const roomId = doors.find((d) => d.roomId)?.roomId;
  return <><Button tone="primary" icon={Warehouse} disabled={!roomId} onClick={() => attempt('activity.save', garageActivity(doors, roomId), 'The activity is ready')}>Make a Garage activity</Button>
    <p class="help">{roomId ? 'This puts a Garage button in the bar at the bottom that shows if the door is open, and opens and closes it.' : 'Choose a room first. Then a button in the bar at the bottom can open and close the garage door.'}</p></>;
}

/** One tap for the thing most people want from a camera: a button in the bar that shows it. */
function MakeCameraActivity({ d, home }) {
  const bell = isDoorbell(d);
  const done = home.activities.some((a) => a.deviceIds.includes(d.id));
  if (done) return <p class="help">It has an activity, so its button is in the bar at the bottom.</p>;
  return <><Button tone="primary" icon={bell ? DoorOpen : Cctv} disabled={!d.roomId} onClick={() => attempt('activity.save', cameraActivity([d], d.roomId), 'The activity is ready')}>{bell ? 'Make an Entry activity' : 'Make a camera activity'}</Button>
    <p class="help">{d.roomId ? `This puts ${bell ? 'an Entry button' : 'a button'} in the bar at the bottom that ${bell ? 'shows who’s at the door' : 'opens the live picture'}.` : 'Choose a room first. Then a button in the bar at the bottom can open the live picture.'}</p></>;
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
  if (c?.network) return <div class="card section"><h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{conn.name} is ready</h2><NetworkDevices c={c} home={home} />{end}</div>;
  return (
    <div class="card">
      <h2><span class="tick"><Check size={20} aria-hidden="true" /></span>{conn.name} is connected</h2>
      {devices.length ? <p>Which room is each one in? You can change this later.</p> : waited ? <p>It connected, but hasn’t reported any devices yet. They’ll appear on your home screen as soon as it does.</p> : <p><span class="spinner" /> Getting its devices…</p>}
      <ul class="place">{devices.map((d) => <li key={d.id}><label for={`p-${d.id}`}>{d.name}</label>
        <select id={`p-${d.id}`} value={d.roomId ?? ''} onChange={(e) => attempt('device.update', { id: d.id, roomId: e.currentTarget.value || null })}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></li>)}</ul>
      {devices.filter((d) => d.kind === 'camera').map((d) => <MakeCameraActivity key={d.id} d={d} home={home} />)}
      {devices.some(isGarage) && <MakeGarageActivity doors={devices.filter(isGarage)} home={home} />}
      {c?.parts && <p class="help">{`Does it serve more than one room? `}<button type="button" class="link" onClick={() => attempt('connection.share', { id: conn.id, shared: true })}>{`Set up its ${c.parts.word}s`}</button></p>}
      {end}
    </div>
  );
}

/** Something with a remote control, behind an infrared adapter. Goes straight to it when there's one adapter. */
function WithRemote({ types, onPick, onBack }) {
  const { home } = app;
  const adapters = home.connections.filter((c) => c.parts?.outputs);
  const [c, setC] = useState(adapters.length === 1 ? adapters[0] : null);
  const [added, setAdded] = useState(null);
  const back = <div class="form-end"><Button onClick={onBack}>Back</Button></div>;
  if (added) return <><div class="card section"><h2><span class="tick"><Check size={20} aria-hidden="true" /></span>It’s added</h2><EquipmentParts c={home.connections.find((x) => x.id === c.id) ?? c} home={home} />{back}</div>{added.teach && <RemoteButtons c={c} home={home} partId={added.id} onClose={() => setAdded({ id: added.id })} />}</>;
  if (!adapters.length) return <div class="card section"><h2>You need an infrared adapter first</h2>
    <p>A TV or receiver without its own network connection is controlled by infrared, like its remote does. An adapter such as Global Caché’s IP2IR sends those signals. Add the adapter, then add your TV to it.</p>
    <div class="form-end"><Button onClick={onBack}>Back</Button>{types.filter((t) => t.type === 'globalcache').map((t) => <Button key={t.type} tone="primary" onClick={() => onPick(t)}>Add the adapter</Button>)}</div></div>;
  return <div class="card section"><h2>Which adapter is it connected to?</h2><ul class="found">{adapters.map((a) => <li key={a.id}><span class="disc"><CategoryIcon category="hubs" /></span><span><strong>{a.name}</strong></span><Button tone="primary" onClick={() => setC(a)}>Choose</Button></li>)}</ul>{back}
    {c && <RemoteSettings c={c} home={home} onClose={() => (adapters.length === 1 ? onBack() : setC(null))} onSaved={(id, link, ready) => setAdded({ id, teach: link !== 'relay' && !ready })} />}</div>;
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

  if (step.name === 'network') return <div class="card section"><h2>{`Add ${step.c.network.word} devices`}</h2><NetworkDevices c={app.home.connections.find((x) => x.id === step.c.id) ?? step.c} home={app.home} /><div class="form-end"><Button onClick={() => setStep({ name: 'find' })}>Back</Button></div></div>;
  if (step.name === 'remote') return <WithRemote types={types} onPick={(t) => setStep({ name: 'connect', type: t })} onBack={() => setStep({ name: 'find' })} />;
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
      {app.home.connections.some((c) => c.network) && <div><h3>On your own network</h3><ul>{app.home.connections.filter((c) => c.network).map((c) => <li key={c.id}><button type="button" onClick={() => setStep({ name: 'network', c })}><span class="disc"><CategoryIcon category="hubs" /></span><span><strong>{`${c.network.word} device`}</strong><span class="muted">{`A bulb, plug, sensor or other device that connects to ${c.name}.`}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul></div>}
      <div><h3>With a remote control</h3><ul><li><button type="button" onClick={() => setStep({ name: 'remote' })}><span class="disc"><CategoryIcon category="tv" /></span><span><strong>TV, receiver, cable box or HDMI switch</strong><span class="muted">Any brand with an infrared remote, through an adapter such as Global Caché.</span></span><ChevronRight size={20} aria-hidden="true" /></button></li></ul></div>
      {groups.map(([c, ts]) => <div key={c}><h3>{CATEGORY[c][0]}</h3><ul>{ts.map((t) => <li key={t.type}><button type="button" onClick={() => pick(t)}><span class="disc"><CategoryIcon category={c} /></span><span><strong>{t.name}</strong><span class="muted">{t.blurb}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul></div>)}
    </section>
  </>;
}

export const AddPage = () => <><PageHead title="Add a device" text="Pick something that was found, or choose the brand yourself." back={['#/', 'Home']} /><AddDevices onFinish={() => { goTo('#/'); }} /></>;
