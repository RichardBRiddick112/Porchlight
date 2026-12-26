// Typing a line of text with live values in it, such as the song that's playing.
import { useMemo, useRef, useState } from 'preact/hooks';
import { offeredIn } from '../../server/core/pages.js';
import { roomName } from './steps.jsx';
import { Button, Field, Sheet } from './ui.jsx';
import { labels, say, valuesFor } from './values.js';

const LONGEST = 200;

/** @param props.parts the line as it's saved */
export function LiveText({ label, help, placeholder, parts, onChange, home, roomId }) {
  const input = useRef();
  const book = useMemo(() => labels(home, parts), []); // names stay the same while typing
  const [text, setText] = useState(() => book.write(parts));
  const [id, setId] = useState('');
  const put = (next) => { setText(next); onChange(book.read(next)); };
  const d = home.devices.find((x) => x.id === id);
  const add = (key) => {
    const el = input.current?.querySelector('input');
    const at = el?.selectionStart ?? text.length;
    const [before, after] = [text.slice(0, at), text.slice(at)];
    put(`${before}${before && !/\s$/.test(before) ? ' ' : ''}${book.write([{ deviceId: id, key }])}${after}`);
    setId('');
    el?.focus();
  };
  const usable = home.devices.filter((x) => !x.hidden && offeredIn(home, roomId, x)).sort((a, b) => a.name.localeCompare(b.name));
  const now = say(book.read(text), home);
  return <div class="live-text"><div ref={input}><Field label={label} help={help} placeholder={placeholder} value={text} maxLength={LONGEST} onInput={(e) => put(e.currentTarget.value)} /></div>
    <div class="live-pick"><select aria-label="Add a live value from" value={id} onChange={(e) => setId(e.currentTarget.value)}><option value="">Add a live value…</option>{usable.map((x) => <option key={x.id} value={x.id}>{roomName(home, x)}</option>)}</select>
      {d && <select aria-label={`What to show from ${d.name}`} value="" onChange={(e) => add(e.currentTarget.value)}><option value="" disabled>What to show?</option>{valuesFor(d, home.home).map((v) => <option key={v.key} value={v.key}>{v.now ? `${v.name} (now ${v.now.slice(0, 40)})` : v.name}</option>)}</select>}</div>
    {text.trim() && <p class="live-now"><span class="muted">Reads now:</span> {now || 'nothing, because there’s nothing to show at the moment'}</p>}
  </div>;
}

/** A piece of text on a page, without a button. */
export function TextForm({ item, home, roomId, onSave, onClose }) {
  const [text, setText] = useState(item.text ?? []);
  const ready = text.some((p) => typeof p !== 'string' || p.trim());
  return <Sheet title={item.id ? 'Change text' : 'Text'} onClose={onClose}><form class="stack" onSubmit={(e) => { e.preventDefault(); onSave({ ...item, text }); }}>
    <LiveText label="What should it say?" help="Type your own words, add live values, or mix them." placeholder="Dinner is at 7" parts={text} onChange={setText} home={home} roomId={roomId} />
    <div class="form-end"><Button type="submit" tone="primary" disabled={!ready}>{item.id ? 'Save' : 'Add'}</Button></div></form></Sheet>;
}
