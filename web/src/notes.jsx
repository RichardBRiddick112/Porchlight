// The notes from the top of an integration file: how to connect it, what to know, and what changed in each version.
import { useEffect, useState } from 'preact/hooks';
import { BookOpen, Copy } from 'lucide-preact';
import { rpc, toast } from './client.js';
import { Button, Sheet } from './ui.jsx';
import { parseNotes } from '../../server/core/notes.js';

/** Browsers only allow the modern way on https, and most homes open this app over http. The old way copies what's selected. */
export const copy = async (button, text) => {
  let ok = false;
  try { await navigator.clipboard.writeText(text); ok = true; } catch {
    getSelection().selectAllChildren(button.previousElementSibling);
    ok = document.execCommand('copy');
  }
  if (ok) toast('Copied'); else toast('Select the text and copy it yourself. This browser doesn’t allow it here.', 'bad');
};
const Command = ({ text }) => <div class="command"><code>{text}</code><button type="button" class="round" aria-label="Copy this command" onClick={(e) => copy(e.currentTarget, text)}><Copy size={18} aria-hidden="true" /></button></div>;
export const Links = ({ text }) => text.split(/(https?:\/\/[^\s)]+[^\s).,])/).map((t, i) => (i % 2 ? <a key={i} href={t} target="_blank" rel="noreferrer">{t}</a> : t));

export function Notes({ notes }) {
  return <div class="notes">{parseNotes(notes).map((s) => <section key={s.title}>{s.title && <h3>{s.title}</h3>}
    {s.blocks.map((b, i) => {
      if (b.code) return b.code.map((c) => <Command key={c} text={c} />);
      if (b.text) return <p key={i}><Links text={b.text} /></p>;
      const items = b.items.map((x, n) => <li key={n}><Links text={x.text} />{x.code.map((c) => <Command key={c} text={c} />)}</li>);
      return b.steps ? <ol key={i}>{items}</ol> : <ul key={i}>{items}</ul>;
    })}</section>)}</div>;
}

export function NotesSheet({ type, onClose }) {
  const [about, setAbout] = useState(null);
  useEffect(() => { rpc('integration.notes', { type }).then(setAbout, (e) => { toast(e.message, 'bad'); onClose(); }); }, [type]);
  if (!about) return null;
  return <Sheet wide title={about.name} sub={about.version ? `Version ${about.version}` : undefined} onClose={onClose}>
    {about.notes ? <Notes notes={about.notes} /> : <p class="muted">This integration has no notes yet. They go in a comment at the top of its file. See _template.js for an example.</p>}</Sheet>;
}

export function NotesButton({ type, tone = 'plain', children = 'Instructions' }) {
  const [open, setOpen] = useState(false);
  return <><Button tone={tone} icon={BookOpen} onClick={() => setOpen(true)}>{children}</Button>{open && <NotesSheet type={type} onClose={() => setOpen(false)} />}</>;
}
