// Settings, Voice: which AI listens and understands.
import { useEffect, useState } from 'preact/hooks';
import { BookOpen, Check, ChevronRight, Copy, Download, ExternalLink, MessageCircleQuestion, Mic, Plus, Search } from 'lucide-preact';
import { MODELS, VOICES } from '../../server/core/voice.js';
import { attempt, rpc, toast } from './client.js';
import { devicePage } from './device-page.jsx';
import { saveFile } from './native.js';
import { copy } from './notes.jsx';
import { goTo } from './route.js';
import { Button, Choice, Confirm, Field, Sheet } from './ui.jsx';
import { placeName } from './words.js';

const Link = ({ to, children }) => <a href={to} target="_blank" rel="noreferrer">{children}<ExternalLink size={15} aria-hidden="true" /></a>;
const Picker = ({ label, value, options, onChange, help }) => <Field label={label} help={help}>{(id) => <select id={id} value={value} required onChange={(e) => onChange(e.currentTarget.value)}>
  <option value="" disabled>Choose one</option>{options.map((o) => <option key={o.value} value={o.value}>{o.name}</option>)}</select>}</Field>;
const START = { ai: 'openai', key: '', model: MODELS[0].value, voice: VOICES[0].value, url: '', earsUrl: '', earsModel: '', mouthUrl: '', mouthModel: '', mouthVoice: '' };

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
    <p class="help">When someone talks, OpenAI gets the recording, the names of your rooms and devices, and what they’re doing. Nothing is sent before someone taps the microphone, or says the wake word to a device that listens.</p>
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

const download = (name, text) => saveFile(name, 'text/markdown', text);

/** Devices in the rooms that people can talk to. They're added like any other device. */
function TalkersSheet({ home, talkers, onClose }) {
  return <Sheet title="Devices you can talk to" sub="A microphone and a speaker in a room" onClose={onClose}>
    {talkers.length > 0 ? <ul class="list voice-more">{talkers.map((d) => <li key={d.id}><button type="button" class="list-main" onClick={() => goTo(devicePage(d))}><Mic size={22} aria-hidden="true" /><span><strong>{d.name}</strong><span class="muted">{d.online ? placeName(home, d) : 'Not responding'}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>)}</ul>
      : <p>Say a wake word and what you want, without a phone. Home Assistant Voice works, and so do other devices with ESPHome and a microphone. You don’t need Home Assistant.</p>}
    <p class="help voice-near">Everyone near one can use it, also visitors. It never unlocks doors or opens a garage door. The voice that answers is made by AI.</p>
    <div class="form-end"><Button icon={Plus} tone={talkers.length ? undefined : 'primary'} onClick={() => goTo('#/add')}>Add a device</Button></div>
  </Sheet>;
}

/** What the AI reads before it hears anything. The owner adds to it, and Porchlight writes the rest. */
function GuideSheet({ about, onClose }) {
  const [notes, setNotes] = useState(about.notes);
  const [busy, setBusy] = useState(false);
  const keep = async (e) => {
    e.preventDefault();
    setBusy(true);
    if (await attempt('voice.notes', { notes }, 'Saved. The AI knows this from now on.')) onClose(); else setBusy(false);
  };
  return <Sheet wide title="What the AI knows" sub="It reads this each time someone talks" onClose={onClose}>
    <form class="stack" onSubmit={keep}>
      <Field label="Your own notes" help="Nicknames and habits, in plain sentences. Short notes keep the answers quick.">{(id) => <textarea id={id} rows="4" maxLength={1500} value={notes} onInput={(e) => setNotes(e.currentTarget.value)} placeholder="“The big light” is the ceiling light in the living room." />}</Field>
      <div class="form-end"><Button type="submit" tone="primary" icon={Check} busy={busy} disabled={notes === about.notes}>Save notes</Button></div>
    </form>
    <details class="voice-reads"><summary>See everything it reads</summary>
      <p class="help">Porchlight writes the part about your rooms, devices, activities and scenes. It’s always up to date. It names what’s in your home, so only share it with people you trust.</p>
      <pre>{about.text}</pre>
      <div class="form-end"><Button icon={Copy} onClick={(e) => copy({ previousElementSibling: e.currentTarget.closest('details').querySelector('pre') }, about.text)}>Copy</Button><Button icon={Download} onClick={() => download('porchlight-guide.md', about.text)}>Download</Button></div>
    </details>
  </Sheet>;
}

const when = (at) => new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at);
const asText = (missed) => missed.map((m) => `- ${when(m.at)}: “${m.said}”\n  - Why: ${m.why.join(' ')}${m.reply ? `\n  - Answer: ${m.reply}` : ''}`).join('\n');

/** What people asked that didn't work, if the owner wants to know. */
function MissedSheet({ about, onChange, onClose }) {
  const { keep, missed } = about;
  const change = async (name, args, done) => { if (await attempt(name, args, done)) await onChange(); };
  return <Sheet wide title="What didn’t work" sub="To make the voice better" onClose={onClose}>
    <ul class="ticks"><li><label><input type="checkbox" checked={keep} onChange={(e) => change('voice.keep', { on: e.currentTarget.checked })} /><span>Save the words of requests that didn’t work</span></label></li></ul>
    <p class="help">Saved for 30 days on this Porchlight, without who said it. Only the owner can see them, and everyone who talks is told. Turning this off deletes the list.</p>
    {keep && !missed.length && <p class="muted">Nothing went wrong yet.</p>}
    {missed.length > 0 && <>
      <ul class="voice-missed">{missed.map((m) => <li key={m.id}><strong>“{m.said}”</strong><span>{m.why.join(' ')}</span><span class="help">{when(m.at)}</span></li>)}</ul>
      <div class="form-end"><Button tone="danger-quiet" onClick={() => change('voice.forget', {}, 'The list is empty')}>Delete the list</Button><Button icon={Download} onClick={() => download('porchlight-requests.md', asText(missed))}>Download</Button></div>
    </>}
  </Sheet>;
}

export function VoiceSection({ home }) {
  const [saved, setSaved] = useState(); // null when there's none yet
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(START);
  const [found, setFound] = useState({ url: [], earsUrl: [], mouthUrl: [] });
  const [apart, setApart] = useState(false); // another address does the listening
  const [aloud, setAloud] = useState(false); // something makes the sound for devices that can't speak by themselves
  const [busy, setBusy] = useState('');
  const [removing, setRemoving] = useState(false);
  const [about, setAbout] = useState(null); // what the AI reads, and what didn't work
  const [open, setOpen] = useState('');
  const learn = () => rpc('voice.guide').then(setAbout, (e) => toast(e.message, 'bad'));
  const show = async (which) => { await learn(); setOpen(which); };
  useEffect(() => { rpc('voice.get').then(setSaved, (e) => toast(e.message, 'bad')); }, [home]);
  if (saved === undefined) return null;
  const set = (patch) => setValues((v) => ({ ...v, ...patch }));
  const type = (key) => (e) => set({ [key]: e.currentTarget.value });
  const local = values.ai === 'home';
  const choose = (ai) => { const own = saved?.ai === ai ? saved : {}; setValues({ ...START, ai, ...(ai === 'home' && { model: '' }), ...own, key: '' }); setApart(Boolean(own.earsUrl) && own.earsUrl !== own.url); setAloud(Boolean(own.mouthUrl)); };
  const look = async (key) => {
    setBusy(key);
    const list = await attempt('voice.models', { url: values[key] });
    setBusy('');
    if (Array.isArray(list)) { setFound((f) => ({ ...f, [key]: list })); if (!list.length) toast('It has no models yet. Get one first, then look again.', 'bad'); }
  };
  const save = async (e) => {
    e.preventDefault();
    setBusy('save');
    const ok = await attempt('voice.save', { values: { ...values, earsUrl: apart ? values.earsUrl : '', mouthUrl: aloud ? values.mouthUrl : '' } }, 'It works. Tap the microphone and say something.');
    setBusy('');
    if (ok) setEditing(false);
  };

  const talkers = home.devices.filter((d) => d.meta.voice && !d.hidden);

  if (saved && !editing) return <div class="card stack">
    <div><h2>{saved.ai === 'openai' ? 'OpenAI' : 'AI in your home'}</h2><p>{saved.ai === 'openai' ? MODELS.find((m) => m.value === saved.model)?.name : `${saved.model} understands, ${saved.earsModel} listens`}</p></div>
    {saved.problem && <p class="notice">{saved.problem}</p>}
    <p>Tap the microphone on any page and talk. It answers when you stop.</p>
    <ul class="voice-ideas"><li>“Turn off the lights in the kitchen”</li><li>“Is the garage door open?”</li></ul>
    <ul class="list voice-more">
      <li><button type="button" class="list-main" onClick={() => setOpen('talkers')}><Mic size={22} aria-hidden="true" /><span><strong>Devices you can talk to</strong><span class="muted">{talkers.length ? talkers.map((d) => d.name).join(', ') : 'Such as Home Assistant Voice'}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>
      <li><button type="button" class="list-main" onClick={() => show('guide')}><BookOpen size={22} aria-hidden="true" /><span><strong>What the AI knows</strong><span class="muted">Your home and your notes</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>
      <li><button type="button" class="list-main" onClick={() => show('missed')}><MessageCircleQuestion size={22} aria-hidden="true" /><span><strong>What didn’t work</strong><span class="muted">{home.voice?.keep ? 'Saved for you to look at' : 'Not saved'}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li>
    </ul>
    <p class="help">Everyone with an account can use it. It never unlocks doors or opens a garage door.</p>
    <div class="form-end"><Button tone="danger-quiet" onClick={() => setRemoving(true)}>Switch off</Button><Button onClick={() => { choose(saved.ai); setEditing(true); }}>Change</Button></div>
    {open === 'talkers' && <TalkersSheet home={home} talkers={talkers} onClose={() => setOpen('')} />}
    {about && open === 'guide' && <GuideSheet about={about} onClose={() => setOpen('')} />}
    {about && open === 'missed' && <MissedSheet about={about} onChange={learn} onClose={() => setOpen('')} />}
    {removing && <Confirm title="Switch the voice off?" text="The microphone disappears for everyone. Porchlight forgets this AI, its key and the list of what didn’t work, but keeps your notes." yes="Switch off" onYes={() => attempt('voice.remove', {}, 'The voice is off')} onClose={() => setRemoving(false)} />}
  </div>;

  const address = (key, label, example = '192.168.1.20:11434') => <div class="inline-form"><Field label={label} value={values[key]} onInput={type(key)} placeholder={example} autoComplete="off" inputMode="url" required /><Button icon={Search} busy={busy === key} disabled={!values[key].trim()} onClick={() => look(key)}>Find models</Button></div>;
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
        <ul class="ticks"><li><label><input type="checkbox" checked={aloud} onChange={(e) => setAloud(e.currentTarget.checked)} /><span>Answer aloud on devices such as Home Assistant Voice<span class="muted">Needs software that speaks, such as Kokoro-FastAPI. Phones and computers don’t need it.</span></span></label></li></ul>
        {aloud && <>{address('mouthUrl', 'Address of what speaks', '192.168.1.20:8880')}
          <div class="two"><ModelPicker label="Model that speaks" list={found.mouthUrl} value={values.mouthModel} onChange={(mouthModel) => set({ mouthModel })} />
          <Field label="Name of the voice" value={values.mouthVoice} onInput={type('mouthVoice')} placeholder="af_heart" autoComplete="off" required /></div></>}
      </> : <>
        <Field label="Your OpenAI key" type="password" autoComplete="new-password" value={values.key} onInput={type('key')} required={saved?.ai !== 'openai'} placeholder={saved?.ai === 'openai' ? '••••••••' : 'sk-…'} help={saved?.ai === 'openai' ? 'Saved, but not shown. Leave this empty to keep it.' : undefined} />
        <Picker label="How well should it understand?" value={values.model} options={MODELS} onChange={(model) => set({ model })} />
        {talkers.length > 0 && <Picker label="How should it sound?" help="On devices you can talk to. Phones and computers use their own voice." value={values.voice} options={VOICES} onChange={(voice) => set({ voice })} />}
      </>}
      <div class="form-end">{saved && <Button onClick={() => setEditing(false)}>Cancel</Button>}<Button type="submit" tone="primary" icon={Check} busy={busy === 'save'}>Try it and save</Button></div>
    </div>
  </form>;
}
