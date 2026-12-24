// Devices behind an infrared or serial adapter: where they're connected, and what each of their buttons sends.
import { useEffect, useState } from 'preact/hooks';
import { Check, Play, Plus, Radio, Settings2, Trash2 } from 'lucide-preact';
import { attempt, rpc, toast } from './client.js';
import { Button, Field, Sheet } from './ui.jsx';
import { BUTTON_GROUPS, buttonName, FIXED_BUTTONS } from '../../server/core/remote.js';

const BAUD = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];
const Select = ({ label, help, value, onChange, options }) => <Field label={label} help={help}>{(id) => <select id={id} value={value} onChange={(e) => onChange(e.currentTarget.value)}>{options.map(([v, name]) => <option key={v} value={v}>{name}</option>)}</select>}</Field>;

/** Adds a device, or changes one when there's a `part`. */
export function RemoteSettings({ c, home, part, device, onClose, onSaved }) {
  const [outputs, setOutputs] = useState(null);
  const [form, setForm] = useState({ name: device?.name ?? '', kind: part?.kind ?? c.parts.kinds[0].value, output: part?.output ?? '', roomId: device?.roomId ?? '', repeat: part?.repeat ?? 1 });
  const [relay, setRelay] = useState({ close: '', stop: '', seconds: 0.5, ...part?.relay });
  const [serial, setSerial] = useState({ baud: 9600, parity: 'NO', end: 'cr', query: '', whenOn: '', whenOff: '', port: '', ...part?.serial });
  const [busy, setBusy] = useState(false);
  // A relay only suits some devices and an infrared output others, so the choices follow each other.
  const relayKind = (kind) => Boolean(c.parts.kinds.find((k) => k.value === kind)?.relay);
  const kindsFor = (list) => c.parts.kinds.filter((k) => (part ? relayKind(part.kind) === Boolean(k.relay) : list.some((o) => (o.link === 'relay') === Boolean(k.relay))));
  const outputsFor = (list, kind) => list.filter((o) => (o.link === 'relay') === relayKind(kind));
  const choose = (list, kind) => {
    const fits = outputsFor(list, kind);
    const free = fits.filter((o) => !c.added.some((a) => a.uses?.includes(o.id) && a.id !== part?.id));
    setForm((f) => ({ ...f, kind, output: fits.some((o) => o.id === f.output) ? f.output : (free[0] ?? fits[0])?.id ?? '' }));
    if (kind === 'cover') setRelay((r) => ({ ...r, close: r.close || (free[1] ?? fits[1])?.id || '' }));
  };
  useEffect(() => {
    rpc('part.outputs', { id: c.id }).then((list) => {
      setOutputs(list);
      if (!part) choose(list, kindsFor(list)[0].value);
    }, (e) => { toast(e.message, 'bad'); onClose(); });
  }, []);
  if (!outputs) return null;
  const put = (key) => (v) => setForm((f) => ({ ...f, [key]: v }));
  const putSerial = (key) => (v) => setSerial((s) => ({ ...s, [key]: v }));
  const typed = (key) => ({ value: serial[key] ?? '', maxLength: 200, autoComplete: 'off', onInput: (e) => putSerial(key)(e.currentTarget.value) });
  const link = outputs.find((o) => o.id === form.output)?.link ?? part?.link;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const saved = await attempt('part.save', { id: c.id, parts: [{ ...form, id: part?.id, roomId: form.roomId || null, link, ...(link === 'serial' ? { serial } : {}), ...(link === 'relay' ? { relay } : {}) }] }, part ? 'Saved' : undefined);
    setBusy(false);
    if (saved) onSaved(saved.id, link);
  };
  return <Sheet title={part ? 'Device settings' : 'Add a device'} sub={part ? device?.name : c.name} onClose={onClose}>
    <form onSubmit={save}>
      <Field label="Name" value={form.name} maxLength={60} placeholder="Cable box" onInput={(e) => put('name')(e.currentTarget.value)} required />
      <Select label="What is it?" value={form.kind} onChange={(v) => choose(outputs, v)} options={kindsFor(outputs).map((k) => [k.value, k.name])} />
      <Select label="Room" value={form.roomId} onChange={put('roomId')} options={[['', 'No room yet'], ...home.rooms.map((r) => [r.id, r.name])]} />
      <Select label={form.kind === 'cover' ? 'Opens with' : 'Connected to'} help={link === 'relay' ? (form.kind === 'press' ? 'Each press closes this contact for a moment.' : form.kind === 'switch' ? 'The contact stays closed while it’s on.' : undefined) : 'The socket on the adapter that its emitter or serial cable is plugged into.'} value={form.output} onChange={put('output')} options={[...outputsFor(outputs, form.kind).map((o) => [o.id, o.name]), ...(form.output && !outputs.some((o) => o.id === form.output) ? [[form.output, `${form.output} (not there now)`]] : [])]} />
      {form.kind === 'cover' && <>
        <Select label="Closes with" value={relay.close ?? ''} onChange={(close) => setRelay((r) => ({ ...r, close }))} options={[['', 'Choose one'], ...outputsFor(outputs, 'cover').map((o) => [o.id, o.name])]} />
        <Select label="Stops with" value={relay.stop ?? ''} onChange={(stop) => setRelay((r) => ({ ...r, stop }))} options={[['', 'It has no stop contact'], ...outputsFor(outputs, 'cover').map((o) => [o.id, o.name])]} />
      </>}
      {['cover', 'press'].includes(form.kind) && <Select label="How long is a press?" help="Most equipment wants a short press. If yours only moves while a button is held, choose the time it needs to finish." value={String(relay.seconds)} onChange={(v) => setRelay((r) => ({ ...r, seconds: Number(v) }))} options={[...new Set([0.5, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120, relay.seconds])].sort((a, b) => a - b).map((n) => [String(n), n === 0.5 ? 'Half a second' : n === 1 ? '1 second' : `${n} seconds`])} />}
      {link === 'ir' && <Select label="Send each press" help="Choose more if the device misses presses. Sony equipment usually needs 3." value={String(form.repeat)} onChange={(v) => put('repeat')(Number(v))} options={[1, 2, 3, 4, 5].map((n) => [String(n), n === 1 ? 'Once' : `${n} times`])} />}
      {link === 'serial' && <>
        <Select label="Speed (baud rate)" help="It’s in your device’s manual, under RS-232." value={String(serial.baud)} onChange={(v) => putSerial('baud')(Number(v))} options={[...new Set([...BAUD, serial.baud])].map((b) => [String(b), String(b)])} />
        <details><summary>More serial settings</summary><div class="stack-fields">
          <Select label="Parity" value={serial.parity} onChange={putSerial('parity')} options={[['NO', 'None'], ['EVEN', 'Even'], ['ODD', 'Odd']]} />
          <Select label="End each command with" value={serial.end} onChange={putSerial('end')} options={[['cr', 'Carriage return (\\r)'], ['crlf', 'Both (\\r\\n)'], ['lf', 'Line feed (\\n)'], ['none', 'Nothing']]} />
          <Field label="Question that asks if it’s on" help="Fill in these three, and the app sees whether the device is really on." placeholder="PW?" {...typed('query')} />
          <Field label="Answer when it’s on" placeholder="PWON" {...typed('whenOn')} />
          <Field label="Answer when it’s off" placeholder="PWSTANDBY" {...typed('whenOff')} />
          {outputs.filter((o) => o.link === 'serial').length > 1 && <Field label="Network port (optional)" help="Only if commands come out of the wrong serial port." inputMode="numeric" {...typed('port')} />}
        </div></details></>}
      <div class="form-end"><Button type="submit" tone="primary" busy={busy}>{part ? 'Save' : link === 'relay' ? 'Add device' : 'Next: add buttons'}</Button></div>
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
      {ir ? <Field label="Code" help="Or paste one here. It starts with “sendir,” or, for a Pronto code, with “0000”.">{(id) => <textarea id={id} class="code" rows={3} spellcheck={false} value={code} onInput={(e) => setCode(e.currentTarget.value)} />}</Field>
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
  const load = () => rpc('part.get', { id: c.id, partId }).then(setPart, (e) => { toast(e.message, 'bad'); onClose(); });
  useEffect(() => { load(); }, [partId]);
  const device = home.devices.find((d) => d.connId === c.id && d.nativeId === partId);
  if (!part) return null;
  const saved = (id) => part.buttons.find((b) => b.id === id);
  const followUp = (id) => { const i = FIXED_BUTTONS.findIndex((b) => b.id === id); return i < 0 ? undefined : FIXED_BUTTONS.slice(i + 1).find((b) => !saved(b.id)); };
  const named = { ...part, name: device?.name ?? part.name };
  return <Sheet wide title={`Buttons of ${named.name}`} sub={part.link === 'ir' ? 'Choose a button to teach it. You only need the ones you use.' : 'Choose a button and type what it sends. You only need the ones you use.'} onClose={onClose}
    footer={<><Button icon={Settings2} onClick={() => setSettings(true)}>Device settings</Button><Button tone="primary" onClick={onClose}>Done</Button></>}>
    {BUTTON_GROUPS.map((g) => {
      const list = g.own ? part.buttons.filter((b) => b.id.startsWith(`${g.own}-`)).map((b) => ({ ...b, own: g.own })) : g.buttons;
      return <section key={g.name} class="button-group"><h3>{g.name}</h3><div class="chips">
        {list.map((b) => { const has = Boolean(saved(b.id)); return <button type="button" key={b.id} class={has ? 'is-set' : ''} aria-label={`${b.name}, ${has ? 'has a code' : 'no code yet'}`} onClick={() => setOpen({ ...b, ...saved(b.id) })}>{has && <Check size={16} aria-hidden="true" />}{b.name}</button>; })}
        {g.own && <button type="button" class="is-add" onClick={() => setOpen({ own: g.own })}><Plus size={16} aria-hidden="true" />{g.own === 'input' ? 'Add an input' : 'Add a button'}</button>}
      </div></section>;
    })}
    {open && <CodeSheet key={open.id ?? open.own} c={c} part={named} button={open} next={followUp(open.id)} onClose={() => setOpen(null)} onSaved={(p, go) => { setPart(p); setOpen(go ?? null); if (!go) toast('Saved'); }} />}
    {settings && <RemoteSettings c={c} home={home} part={part} device={device} onClose={() => setSettings(false)} onSaved={() => { setSettings(false); load(); }} />}
  </Sheet>;
}
