// Devices behind an infrared or serial adapter: where they're connected, and what each of their buttons sends.
import { useEffect, useState } from 'preact/hooks';
import { Check, Play, Plus, Radio, Search, Settings2, Trash2 } from 'lucide-preact';
import { attempt, rpc, toast } from './client.js';
import { Button, Field, Sheet } from './ui.jsx';
import { BUTTON_GROUPS, buttonName, FIXED_BUTTONS } from '../../server/core/remote.js';

const BAUD = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const Select = ({ label, help, value, onChange, options }) => <Field label={label} help={help}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.currentTarget.value)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>}</Field>;

/** The brands people most often have, to save them the long list. */
const POPULAR = {
  tv: ['Samsung', 'LG', 'Sony', 'Vizio', 'TCL', 'Hisense', 'Panasonic', 'Philips', 'Sharp', 'Toshiba', 'Epson', 'BenQ'],
  receiver: ['Denon', 'Marantz', 'Yamaha', 'Onkyo', 'Sony', 'Pioneer', 'Integra', 'Harman Kardon', 'NAD', 'Bose'],
  box: ['Xfinity', 'Motorola', 'Apple', 'Microsoft', 'Sky', 'Sling Media', 'Xiaomi'],
  player: ['Sony', 'Samsung', 'Panasonic', 'LG', 'Philips', 'Pioneer', 'OPPO', 'Denon'],
};
function BrandSelect({ kind, value, onChange, none }) {
  const [brands, setBrands] = useState([]);
  useEffect(() => { rpc('codes.brands', { kind }).then(setBrands, () => setBrands([])); }, [kind]);
  const option = (b) => <option key={b} value={b}>{b}</option>;
  const popular = (POPULAR[kind] ?? []).filter((b) => brands.includes(b));
  return <Field label="Brand" help={none && value === NONE ? 'You teach it the buttons from its own remote.' : undefined}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.currentTarget.value)} required>
    <option value="">Choose one</option>
    {none && <option value={NONE}>Not in this list</option>}
    {popular.length > 0 && <optgroup label="Popular">{popular.map(option)}</optgroup>}
    <optgroup label="All brands">{brands.filter((b) => !popular.includes(b)).map(option)}</optgroup>
  </select>}</Field>;
}
const NONE = '-';

const ANY = '-';
/** The models there's a file for. Most people's own model isn't there, and then the app finds the codes with them. */
function ModelSelect({ kind, brand, value, onChange }) {
  const [models, setModels] = useState([]);
  useEffect(() => { setModels([]); if (brand && brand !== NONE) rpc('codes.sets', { kind, brand }).then((s) => setModels(s.models), () => {}); }, [kind, brand]);
  if (!models.length) return null;
  return <Field label="Model" help="The number of the device or of its remote. Many models use the same codes, so it’s fine if yours isn’t here.">{(id) => <select id={id} value={value} onChange={(e) => onChange(e.currentTarget.value)}>
    <option value={ANY}>Not here, or I don’t know</option>
    {models.map((m) => <option key={m.file} value={m.file}>{m.model}</option>)}
  </select>}</Field>;
}

/** Tries a brand's codes one by one, until the device reacts. Starts with the model people chose. */
function FindCodes({ c, target, brand, model, onUse, onTeach, onClose }) {
  const [sets, setSets] = useState(null);
  const [at, setAt] = useState(0);
  const [sent, setSent] = useState('');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState('');
  const { name, kind, output, repeat } = target;
  useEffect(() => { rpc('codes.sets', { kind, brand }).then(({ models, order }) => { const own = models.find((m) => m.file === model); setSets(own ? [own, ...order.filter((s) => s.file !== own.file)] : order); }, (e) => { toast(e.message, 'bad'); onClose(); }); }, []);
  if (!sets) return null;
  const set = sets[at];
  const inputs = set && !set.has.length ? set.inputs : []; // an HDMI switch has nothing else to test
  const main = ['power', 'off', 'volumeUp', 'mute', 'on'].find((b) => set?.has.includes(b));
  const others = ['volumeUp', 'mute'].filter((b) => b !== main && set?.has.includes(b));
  const test = async (button) => {
    setBusy(button);
    setProblem('');
    try { await rpc('codes.try', { id: c.id, output, repeat, kind, brand, file: set.file, button }); setSent(button); } catch (e) { setProblem(e.message); }
    setBusy('');
  };
  const go = (n) => { setAt(n); setSent(''); setProblem(''); };
  const use = async () => { setBusy('use'); await onUse({ kind, brand, file: set.file }); setBusy(''); };
  if (!set) return <Sheet title="None of these worked" sub={`${brand}, ${name}`} onClose={onClose}>
    <p>Check that the emitter sits over the little window where the device receives its remote, and that it’s plugged into the output you chose. Then go through the list again, or teach the buttons from its own remote.</p>
    <div class="form-end"><Button onClick={() => go(0)}>Start again</Button><Button tone="primary" onClick={onTeach}>Teach it from its remote</Button></div>
  </Sheet>;
  return <Sheet title="Find the right codes" sub={`${brand}, ${name}`} onClose={onClose}>
    <p>{inputs.length ? 'Turn on the TV and something that’s plugged in. Then choose the input it’s on, and see if the picture appears.' : main === 'power' || main === 'off' ? 'Turn it on with its own remote first. Then choose Test and see if it turns off.' : 'Turn it on and play some sound first. Then choose Test and see if it reacts.'}</p>
    <div class="code-set"><strong>{set.file === model ? `Codes for ${set.model}` : `Codes ${at + 1} of ${sets.length}`}</strong><span class="muted">{[set.file !== model && set.model && `As used by ${set.model}`, `${set.count} buttons`].filter(Boolean).join(', ')}</span>{set.notes && <span class="muted">{set.notes}</span>}
      {inputs.length > 0 && <div class="button-row">{inputs.map((name) => <Button key={name} icon={Play} busy={busy === `input:${name}`} disabled={Boolean(busy)} onClick={() => test(`input:${name}`)}>{name}</Button>)}</div>}
      {main && <div class="button-row"><Button tone={sent ? 'plain' : 'primary'} icon={Play} busy={busy === main} disabled={Boolean(busy)} onClick={() => test(main)}>{sent ? 'Test again' : `Test ${buttonName({ id: main }).toLowerCase().replace(' (one button for both)', '')}`}</Button>
        {others.map((b) => <Button key={b} busy={busy === b} disabled={Boolean(busy)} onClick={() => test(b)}>{buttonName({ id: b })}</Button>)}</div>}</div>
    {problem && <p class="notice" role="alert">{problem}</p>}
    {sent && <p class="good-line" role="status">Did it react?</p>}
    <div class="form-end"><Button disabled={Boolean(busy)} onClick={() => go(at + 1)}>{sent ? 'No, try the next' : 'Skip'}</Button><Button tone={sent ? 'primary' : 'plain'} disabled={!sent || Boolean(busy)} busy={busy === 'use'} onClick={use}>Yes, use these</Button></div>
  </Sheet>;
}

/** What this box can send codes to: all of an adapter's parts, or the devices next to a box's own zones. */
export const behind = (c) => (c.parts?.outputs ? c.parts : c.parts?.behind);

/** Two adapters of one brand start with the same name, so those also show their address. */
const adapterName = (c, all) => (c.host && all.some((x) => x !== c && x.name === c.name) ? `${c.name} (${c.host})` : c.name);

/**
 * Adds a device, or changes one when there's a `part`.
 * @param props.adapters what it could be connected to, when there's a choice
 * @param props.roomId the room to start with
 */
export function RemoteSettings({ c: first, adapters = [first], home, part, device, roomId, onClose, onSaved }) {
  const [adapterId, setAdapter] = useState(first.id);
  const c = adapters.find((x) => x.id === adapterId) ?? first;
  const { kinds } = behind(c);
  const [problem, setProblem] = useState('');
  const [outputs, setOutputs] = useState(null);
  const [form, setForm] = useState({ name: device?.name ?? '', kind: part?.kind ?? kinds[0].value, output: part?.output ?? '', roomId: device?.roomId ?? roomId ?? '', repeat: part?.repeat ?? 1 });
  const [relay, setRelay] = useState({ close: '', stop: '', seconds: 0.5, ...part?.relay });
  const [serial, setSerial] = useState({ baud: 9600, parity: 'NO', end: 'cr', query: '', whenOn: '', whenOff: '', port: '', ...part?.serial });
  const [busy, setBusy] = useState(false);
  const [brand, setBrand] = useState('');
  const [model, setModel] = useState(ANY);
  const [finding, setFinding] = useState(false);
  // A relay only suits some devices and an infrared output others, so the choices follow each other.
  const relayKind = (kind) => Boolean(kinds.find((k) => k.value === kind)?.relay);
  const kindsFor = (list) => kinds.filter((k) => (part ? relayKind(part.kind) === Boolean(k.relay) : list.some((o) => (o.link === 'relay') === Boolean(k.relay))));
  const outputsFor = (list, kind) => list.filter((o) => (o.link === 'relay') === relayKind(kind));
  const choose = (list, kind) => {
    const fits = outputsFor(list, kind);
    const free = fits.filter((o) => !c.added.some((a) => a.uses?.includes(o.id) && a.id !== part?.id));
    if (kind !== form.kind) setBrand('');
    setForm((f) => ({ ...f, kind, output: fits.some((o) => o.id === f.output) ? f.output : (free[0] ?? fits[0])?.id ?? '' }));
    if (kind === 'cover') setRelay((r) => ({ ...r, close: r.close || (free[1] ?? fits[1])?.id || '' }));
  };
  useEffect(() => {
    let here = true;
    setOutputs(null);
    setProblem('');
    rpc('part.outputs', { id: c.id }).then((list) => {
      if (!here) return;
      setOutputs(list);
      const fits = kindsFor(list);
      if (!part && fits.length) choose(list, (fits.find((k) => k.value === form.kind) ?? fits[0]).value);
    }, (e) => { if (here) setProblem(e.message); });
    return () => { here = false; };
  }, [c.id]);
  const connected = <Select label="Connected to" help={adapters.length > 1 ? 'The adapter that sends its commands.' : undefined} value={c.id} onChange={setAdapter} options={adapters.map((x) => [x.id, adapterName(x, adapters)])} />;
  if (!outputs) return <Sheet title={part ? 'Device settings' : 'Add a device'} sub={part && device?.name} onClose={onClose}><div class="stack-fields">{connected}
    {problem ? <p class="notice" role="alert">{problem}</p> : <p class="looking" role="status"><span class="spinner" />{`Asking ${c.name} what it has…`}</p>}</div></Sheet>;
  const users = (id) => c.added.filter((a) => a.uses?.includes(id) && a.id !== part?.id).map((a) => home.devices.find((d) => d.connId === c.id && d.nativeId === a.id)?.name).filter(Boolean);
  const outputName = (o) => (users(o.id).length ? `${o.name}, used by ${users(o.id).join(' and ')}` : o.name);
  const put = (key) => (v) => setForm((f) => ({ ...f, [key]: v }));
  const putSerial = (key) => (v) => setSerial((s) => ({ ...s, [key]: v }));
  const typed = (key) => ({ value: serial[key] ?? '', maxLength: 200, autoComplete: 'off', onInput: (e) => putSerial(key)(e.currentTarget.value) });
  const link = outputs.find((o) => o.id === form.output)?.link ?? part?.link;
  const oneWay = outputs.find((o) => o.id === form.output)?.oneWay; // it can't pass on answers
  const listed = !part && link === 'ir';
  const save = async (codes) => {
    setBusy(true);
    const saved = await attempt('part.save', { id: c.id, parts: [{ ...form, id: part?.id, roomId: form.roomId || null, link, ...(link === 'serial' ? { serial } : {}), ...(link === 'relay' ? { relay } : {}), ...(codes ? { codes } : {}) }] }, part ? 'Saved' : codes ? `${form.name || 'Your device'} is ready` : undefined);
    setBusy(false);
    if (saved) onSaved(saved.id, link, Boolean(codes), c);
  };
  if (finding) return <FindCodes c={c} target={form} brand={brand} model={model} onUse={save} onTeach={() => save()} onClose={() => setFinding(false)} />;
  return <Sheet title={part ? 'Device settings' : 'Add a device'} sub={part && device?.name} onClose={onClose}>
    <form onSubmit={(e) => { e.preventDefault(); if (listed && brand !== NONE) setFinding(true); else save(); }}>
      <Field label="Name" value={form.name} maxLength={60} placeholder="Cable box" onInput={(e) => put('name')(e.currentTarget.value)} required />
      {connected}
      <Select label="What is it?" value={form.kind} onChange={(v) => choose(outputs, v)} options={kindsFor(outputs).map((k) => [k.value, k.name])} />
      {listed && <BrandSelect kind={form.kind} value={brand} onChange={(b) => { setBrand(b); setModel(ANY); }} none />}
      {listed && <ModelSelect kind={form.kind} brand={brand} value={model} onChange={setModel} />}
      <Select label={form.kind === 'cover' ? 'Opens with' : link === 'relay' ? 'Relay' : 'Output on the adapter'} help={link === 'relay' ? (form.kind === 'press' ? 'Each press closes this contact for a moment.' : form.kind === 'switch' ? 'The contact stays closed while it’s on.' : undefined) : oneWay ? 'The output with the receiver box that its serial cable is plugged into.' : 'The socket on the adapter that its emitter or serial cable is plugged into.'} value={form.output} onChange={put('output')} options={[...outputsFor(outputs, form.kind).map((o) => [o.id, outputName(o)]), ...(form.output && !outputs.some((o) => o.id === form.output) ? [[form.output, `${form.output} (not there now)`]] : [])]} />
      {form.kind === 'cover' && <>
        <Select label="Closes with" value={relay.close ?? ''} onChange={(close) => setRelay((r) => ({ ...r, close }))} options={[['', 'Choose one'], ...outputsFor(outputs, 'cover').map((o) => [o.id, outputName(o)])]} />
        <Select label="Stops with" value={relay.stop ?? ''} onChange={(stop) => setRelay((r) => ({ ...r, stop }))} options={[['', 'It has no stop contact'], ...outputsFor(outputs, 'cover').map((o) => [o.id, outputName(o)])]} />
      </>}
      <Select label="Room" value={form.roomId} onChange={put('roomId')} options={[['', 'No room yet'], ...home.rooms.map((r) => [r.id, r.name])]} />
      {['cover', 'press'].includes(form.kind) && <Select label="How long is a press?" help="Most equipment wants a short press. If yours only moves while a button is held, choose the time it needs to finish." value={String(relay.seconds)} onChange={(v) => setRelay((r) => ({ ...r, seconds: Number(v) }))} options={[...new Set([0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, relay.seconds])].sort((a, b) => a - b).map((n) => [String(n), n === 0.5 ? 'Half a second' : n === 1 ? '1 second' : `${n} seconds`])} />}
      {link === 'ir' && <Select label="Send each press" help="Choose more if the device misses presses. Sony equipment usually needs 3." value={String(form.repeat)} onChange={(v) => put('repeat')(Number(v))} options={[1, 2, 3, 4, 5].map((n) => [String(n), n === 1 ? 'Once' : `${n} times`])} />}
      {link === 'serial' && <>
        <Select label="Speed (baud rate)" help="It’s in your device’s manual, under RS-232." value={String(serial.baud)} onChange={(v) => putSerial('baud')(Number(v))} options={[...new Set([...BAUD, serial.baud])].map((b) => [String(b), String(b)])} />
        <details><summary>More serial settings</summary><div class="stack-fields">
          <Select label="Parity" value={serial.parity} onChange={putSerial('parity')} options={[['NO', 'None'], ['EVEN', 'Even'], ['ODD', 'Odd']]} />
          <Select label="End each command with" value={serial.end} onChange={putSerial('end')} options={[['cr', 'Carriage return (\\r)'], ['crlf', 'Both (\\r\\n)'], ['lf', 'Line feed (\\n)'], ['none', 'Nothing']]} />
          {!oneWay && <><Field label="Question that asks if it’s on" help="Fill in these three, and the app sees whether the device is really on." placeholder="PW?" {...typed('query')} />
          <Field label="Answer when it’s on" placeholder="PWON" {...typed('whenOn')} />
          <Field label="Answer when it’s off" placeholder="PWSTANDBY" {...typed('whenOff')} />
          {outputs.filter((o) => o.link === 'serial').length > 1 && <Field label="Network port (optional)" help="Only if commands come out of the wrong serial port." inputMode="numeric" {...typed('port')} />}</>}
        </div></details></>}
      <div class="form-end"><Button type="submit" tone="primary" busy={busy}>{part ? 'Save' : link === 'relay' ? 'Add device' : listed && brand !== NONE ? 'Next: test it' : 'Next: add buttons'}</Button></div>
    </form>
  </Sheet>;
}

/** What one button sends: learned from the remote, pasted or typed. */
function CodeSheet({ c, part, button, next, onSaved, onClose }) {
  const [name, setName] = useState(button.name ?? '');
  const [code, setCode] = useState(button.code ?? '');
  const [state, setState] = useState('');
  const [problem, setProblem] = useState('');
  const [good, setGood] = useState('');
  const ir = part.link === 'ir';
  const target = { id: c.id, partId: part.id };
  const run = async (what, job) => {
    setState(what);
    setProblem('');
    setGood('');
    try { await job(); } catch (e) { setProblem(e.message); }
    setState('');
  };
  const learn = () => run('learning', async () => { setCode((await rpc('part.learn', { id: c.id })).code); setGood('Got it. Try it, then save.'); });
  const save = (go) => run('saving', async () => { onSaved(await rpc('part.button', { ...target, button: { id: button.id, own: button.own, name: button.own ? name : undefined, code } }), go); });
  // Leaving while the adapter is still listening would keep it waiting.
  const leave = () => { if (state === 'learning') rpc('part.learn', { id: c.id, stop: true }).catch(() => {}); onClose(); };
  return <Sheet title={button.own ? (button.id ? button.name : button.own === 'input' ? 'New input' : 'New button') : buttonName(button)} sub={part.name} onClose={leave}>
    <form onSubmit={(e) => { e.preventDefault(); save(next); }}>
      {button.own && <Field label="Name" value={name} maxLength={40} placeholder={button.own === 'input' ? 'HDMI 1' : 'Guide'} onInput={(e) => setName(e.currentTarget.value)} required />}
      {ir && <div class="learn">{state === 'learning'
        ? <div class="pairing" role="status"><strong><span class="spinner" /> Press the button now</strong><p>Hold the remote about an inch from the adapter’s learning sensor, and press the button briefly. On an iTach, the sensor is behind the pinhole.</p></div>
        : <Button tone={code ? 'plain' : 'primary'} icon={Radio} onClick={learn} disabled={Boolean(state)}>{code ? 'Learn it again' : 'Learn from the remote'}</Button>}</div>}
      {ir ? <Field label="Code" help="Or paste one here. It starts with “sendir,” or, for a Pronto code, with “0000”. A short one such as NEC 04 08 works too.">{(id) => <textarea id={id} class="code" rows={3} spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} />}</Field>
        : <Field label="What to send" help="From your device’s manual. The end of the line is added for you. For bytes, type: hex 02 41 0D" placeholder="PWON" value={code} maxLength={500} spellcheck={false} autoComplete="off" onInput={(e) => setCode(e.currentTarget.value)} />}
      {problem && <p class="notice" role="alert">{problem}</p>}
      {good && <p class="good-line" role="status"><Check size={18} aria-hidden="true" />{good}</p>}
      <div class="button-row"><Button icon={Play} disabled={!code.trim() || Boolean(state)} busy={state === 'trying'} onClick={() => run('trying', async () => { await rpc('part.try', { ...target, code }); setGood('Sent. Did the device react?'); })}>Try it</Button>
        {button.id && button.code && <Button tone="quiet" icon={Trash2} disabled={Boolean(state)} onClick={() => run('saving', async () => { onSaved(await rpc('part.button', { ...target, remove: button.id })); })}>Remove</Button>}</div>
      <div class="form-end">{next && <Button disabled={!code.trim() || Boolean(state)} onClick={() => save()}>Save</Button>}<Button type="submit" tone="primary" disabled={!code.trim() || Boolean(state)} busy={state === 'saving'}>{next ? `Save, then ${buttonName(next)}` : 'Save'}</Button></div>
    </form>
  </Sheet>;
}

/** The settings of a device that has no buttons, because it's on a relay. */
export function RelaySettings({ c, home, partId, onClose }) {
  const [part, setPart] = useState(null);
  useEffect(() => { rpc('part.get', { id: c.id, partId }).then(setPart, (e) => { toast(e.message, 'bad'); onClose(); }); }, [partId]);
  return part && <RemoteSettings c={c} home={home} part={part} device={home.devices.find((d) => d.connId === c.id && d.nativeId === partId)} onClose={onClose} onSaved={onClose} />;
}

export function RemoteButtons({ c, home, partId, onClose }) {
  const [part, setPart] = useState(null);
  const [open, setOpen] = useState(null);
  const [settings, setSettings] = useState(false);
  const [brand, setBrand] = useState(null); // choosing a brand, then trying its codes
  const load = () => rpc('part.get', { id: c.id, partId }).then(setPart, (e) => { toast(e.message, 'bad'); onClose(); });
  useEffect(() => { load(); }, [partId]);
  const device = home.devices.find((d) => d.connId === c.id && d.nativeId === partId);
  if (!part) return null;
  const saved = (id) => part.buttons.find((b) => b.id === id);
  const followUp = (id) => { const i = FIXED_BUTTONS.findIndex((b) => b.id === id); return i < 0 ? undefined : FIXED_BUTTONS.slice(i + 1).find((b) => !saved(b.id)); };
  const named = { ...part, name: device?.name ?? part.name };
  return <Sheet wide title={`Buttons of ${named.name}`} sub={part.link === 'ir' ? 'Choose a button to teach it. You only need the ones you use.' : 'Choose a button and type what it sends. You only need the ones you use.'} onClose={onClose}
    footer={<><Button icon={Settings2} onClick={() => setSettings(true)}>Device settings</Button><Button tone="primary" onClick={onClose}>Done</Button></>}>
    {part.link === 'ir' && <p><Button icon={Search} onClick={() => setBrand({ name: '' })}>Use a brand’s codes</Button></p>}
    {BUTTON_GROUPS.map((g) => {
      const list = g.own ? part.buttons.filter((b) => b.id.startsWith(`${g.own}-`)).map((b) => ({ ...b, own: g.own })) : g.buttons;
      return <section key={g.name} class="button-group"><h3>{g.name}</h3><div class="chips">
        {list.map((b) => { const has = Boolean(saved(b.id)); return <button type="button" key={b.id} class={has ? 'is-set' : ''} aria-label={`${b.name}, ${has ? 'has a code' : 'no code yet'}`} onClick={() => setOpen({ ...b, ...saved(b.id) })}>{has && <Check size={16} aria-hidden="true" />}{b.name}</button>; })}
        {g.own && <button type="button" class="is-add" onClick={() => setOpen({ own: g.own })}><Plus size={16} aria-hidden="true" />{g.own === 'input' ? 'Add an input' : 'Add a button'}</button>}
      </div></section>;
    })}
    {open && <CodeSheet key={open.id ?? open.own} c={c} part={named} button={open} next={followUp(open.id)} onClose={() => setOpen(null)} onSaved={(p, go) => { setPart(p); setOpen(go ?? null); if (!go) toast('Saved'); }} />}
    {brand && !brand.find && <Sheet title="Use a brand’s codes" sub={named.name} onClose={() => setBrand(null)}><form onSubmit={(e) => { e.preventDefault(); setBrand({ ...brand, find: true }); }}>
      <BrandSelect kind={part.kind} value={brand.name} onChange={(name) => setBrand({ name })} />
      <ModelSelect kind={part.kind} brand={brand.name} value={brand.model ?? ANY} onChange={(model) => setBrand({ ...brand, model })} />
      <p class="help">Buttons that are already there get the new code. Buttons the brand’s remote doesn’t have stay as they are.</p>
      <div class="form-end"><Button type="submit" tone="primary">Next: test it</Button></div></form></Sheet>}
    {brand?.find && <FindCodes c={c} target={named} brand={brand.name} model={brand.model} onTeach={() => setBrand(null)} onClose={() => setBrand(null)} onUse={async (codes) => { if (await attempt('part.save', { id: c.id, parts: [{ id: partId, name: named.name, kind: part.kind, roomId: device?.roomId ?? null, codes }] }, 'Buttons added')) { setBrand(null); load(); } }} />}
    {settings && <RemoteSettings c={c} home={home} part={part} device={device} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); load(); }} />}
  </Sheet>;
}
