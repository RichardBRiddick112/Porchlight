// Settings, Voice: which AI listens and understands.
import { useEffect, useState } from 'preact/hooks';
import { Check, ExternalLink, Search } from 'lucide-preact';
import { MODELS } from '../../server/core/voice.js';
import { attempt, rpc, toast } from './client.js';
import { Button, Choice, Confirm, Field } from './ui.jsx';

const Link = ({ to, children }) => <a href={to} target="_blank" rel="noreferrer">{children}<ExternalLink size={15} aria-hidden="true" /></a>;
const Picker = ({ label, value, options, onChange, help }) => <Field label={label} help={help}>{(id) => <select id={id} value={value} required onChange={(e) => onChange(e.currentTarget.value)}>
  <option value="" disabled>Choose one</option>{options.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}</select>}</Field>;
const START = { ai: 'openai', key: '', model: MODELS[0].value, url: '', earsUrl: '', earsModel: '' };

/** The models at an address. What's saved stays in the list when that computer is off. */
function ModelPicker({ label, help, list, value, onChange }) {
  const all = [...new Set([...(value ? [value] : []), ...list])];
  return <Picker label={label} help={help} value={value} options={all.map((m) => ({ value: m, name: m }))} onChange={onChange} />;
}

function OpenAiSteps() {
  return <div class="mail-steps">
    <p>OpenAI listens and understands. You pay OpenAI for what you use, apart from a ChatGPT subscription.</p>
    <ol><li>Sign in at OpenAI and add some credit. <Link to="https://platform.openai.com/settings/organization/billing">Billing</Link></li>
      <li>Create a key and copy it. It’s only shown once. <Link to="https://platform.openai.com/settings/organization/api-keys">API keys</Link></li>
      <li>Paste the key here.</li></ol>
    <p class="help">When someone talks, OpenAI gets the recording, the names of your rooms and devices, and what they’re doing. Nothing is sent before someone taps the microphone.</p>
  </div>;
}
function HomeSteps() {
  return <div class="mail-steps">
    <p>Nothing leaves your home and there’s nothing to pay. It needs a fast computer that stays on, and someone who’s comfortable setting it up.</p>
    <ol><li>Install Ollama on that computer. <Link to="https://ollama.com/download">Download</Link></li>
      <li>Get a model that understands: <code>ollama pull qwen3</code></li>
      <li>Get one that listens: <code>ollama pull gemma4:e2b</code></li>
      <li>In Ollama’s settings, let other devices on your network use it. Then type its address here.</li></ol>
    <details><summary>Other software</summary><p class="help">LM Studio, llama.cpp and other software that works like OpenAI are fine too. The model that understands has to support tools. A separate Whisper server can do the listening.</p></details>
  </div>;
}

export function VoiceSection({ home }) {
  const [saved, setSaved] = useState(); // null when there's none yet
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(START);
  const [found, setFound] = useState({ url: [], earsUrl: [] });
  const [apart, setApart] = useState(false); // another address does the listening
  const [busy, setBusy] = useState('');
  const [removing, setRemoving] = useState(false);
  useEffect(() => { rpc('voice.get').then(setSaved, (e) => toast(e.message, 'bad')); }, [home]);
  if (saved === undefined) return null;
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const type = (key) => (e) => set({ [key]: e.currentTarget.value });
  const local = values.ai === 'home';
  const choose = (ai) => { const own = saved?.ai === ai ? saved : {}; setValues({ ...START, ai, ...(ai === 'home' && { model: '' }), ...own, key: '' }); setApart(Boolean(own.earsUrl) && own.earsUrl !== own.url); };
  const look = async (key) => {
    setBusy(key);
    const list = await attempt('voice.models', { url: values[key] });
    setBusy('');
    if (Array.isArray(list)) { setFound((f) => ({ ...f, [key]: list })); if (!list.length) toast('It has no models yet. Get one first, then look again.', 'bad'); }
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy('save');
    const ok = await attempt('voice.save', { values: { ...values, earsUrl: apart ? values.earsUrl : '' } }, 'It works. Tap the microphone and say something.');
    setBusy('');
    if (ok) setEditing(false);
  };

  if (saved && !editing) return <div class="card stack">
    <div><h2>{saved.ai === 'openai' ? 'OpenAI' : 'AI in your home'}</h2><p>{saved.ai === 'openai' ? MODELS.find((m) => m.value === saved.model)?.name : `${saved.model} understands, ${saved.earsModel} listens`}</p></div>
    {saved.problem && <p class="notice">{saved.problem}</p>}
    <p>Tap the microphone on any page and talk. When you’re done, just stop talking. It answers out loud.</p>
    <ul class="voice-ideas"><li>“Turn off the lights in the kitchen”</li><li>“Is the garage door open?”</li><li>“Make it two degrees warmer”</li></ul>
    <p class="help">Everyone with an account here can use it. It can lock doors, but never unlock them or open a garage door.</p>
    <div class="form-end"><Button tone="danger-quiet" onClick={() => setRemoving(true)}>Switch off</Button><Button onClick={() => { choose(saved.ai); setEditing(true); }}>Change</Button></div>
    {removing && <Confirm title="Switch the voice off?" text="The microphone disappears for everyone, and Porchlight forgets this AI and its key." yes="Switch off" onYes={() => attempt('voice.remove', {}, 'The voice is off')} onClose={() => setRemoving(false)} />}
  </div>;

  const address = (key, label) => <div class="inline-form"><Field label={label} value={values[key]} onInput={type(key)} placeholder="192.168.1.20:11434" autoComplete="off" inputMode="url" required /><Button icon={Search} busy={busy === key} disabled={!values[key].trim()} onClick={() => look(key)}>Find models</Button></div>;
  return <form class="card stack mail-form has-steps" onSubmit={save}>
    <div class="field"><p class="label">Which AI should listen?</p><Choice label="Which AI should listen?" value={values.ai} options={[{ value: 'openai', name: 'OpenAI' }, { value: 'home', name: 'In your home' }]} onChange={choose} /></div>
    {local ? <HomeSteps /> : <OpenAiSteps />}
    <div class="mail-fields">
      {local ? <>
        {address('url', 'Address of the AI')}
        <div class="two"><ModelPicker label="Model that understands" list={found.url} value={values.model} onChange={(model) => set({ model })} />
        <ModelPicker label="Model that listens" list={apart ? found.earsUrl : found.url} value={values.earsModel} onChange={(earsModel) => set({ earsModel })} /></div>
        <ul class="ticks"><li><label><input type="checkbox" checked={apart} onChange={(e) => { setApart(e.currentTarget.checked); set({ earsModel: '' }); }} /><span>Something else does the listening</span></label></li></ul>
        {apart && address('earsUrl', 'Address of what listens')}
      </> : <>
        <Field label="Your OpenAI key" type="password" autoComplete="new-password" value={values.key} onInput={type('key')} required={saved?.ai !== 'openai'} placeholder={saved?.ai === 'openai' ? '••••••••' : 'sk-…'} help={saved?.ai === 'openai' ? 'Saved, but not shown. Leave this empty to keep it.' : undefined} />
        <Picker label="How well should it understand?" value={values.model} options={MODELS} onChange={(model) => set({ model })} />
      </>}
      <div class="form-end">{saved && <Button onClick={() => setEditing(false)}>Cancel</Button>}<Button type="submit" tone="primary" icon={Check} busy={busy === 'save'}>Try it and save</Button></div>
    </div>
  </form>;
}
