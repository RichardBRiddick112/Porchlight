// A page of the household's own. It starts blank, has a button in the bar at the bottom, and the owner fills it for everyone.
import { useEffect, useState } from 'preact/hooks';
import { Pencil, Sparkles } from 'lucide-preact';
import { ANYWHERE } from '../../server/core/pages.js';
import { app, attempt, refresh } from './client.js';
import { IconChoice } from './icons.jsx';
import { EditButton, EditHead, EditTools, ItemGrid, useCustom } from './page-items.jsx';
import { goingBack, goTo } from './route.js';
import { Button, Confirm, Empty, Field, Sheet } from './ui.jsx';
import { VoiceButton } from './voice.jsx';
import { Back } from './zones.jsx';

/** Its name and icon. Without a page it makes a new one and goes there. */
export function PageForm({ page, onClose }) {
  const [name, setName] = useState(page?.name ?? '');
  const [icon, setIcon] = useState(page?.icon ?? 'sparkles');
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const saved = await attempt('custom.save', { id: page?.id, name, icon }, page && 'Saved');
    if (saved && !page) await refresh();
    setBusy(false);
    if (!saved) return;
    onClose();
    if (!page) goTo(`#/page/${saved.id}`);
  };
  return <Sheet title={page ? 'Name and icon' : 'New page'} sub={page ? undefined : 'It gets a button in the bar at the bottom.'} onClose={onClose}><form class="stack" onSubmit={save}>
    <Field label="Name" help="Short names fit best." value={name} maxLength={20} placeholder="Party" onInput={(e) => setName(e.currentTarget.value)} required />
    <IconChoice value={icon} onChange={setIcon} />
    <div class="form-end">{page && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete page</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!name.trim()}>{page ? 'Save' : 'Make page'}</Button></div></form>
    {deleting && <Confirm title={`Delete ${page.name}?`} text="The page and its button in the bar go away for everyone in your home. Your devices stay as they are." yes="Delete" onYes={async () => { if (await attempt('custom.delete', { id: page.id }, 'Page deleted')) goTo('#/'); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

export function CustomPage({ id }) {
  const page = app.home.customPages.find((p) => p.id === id);
  if (!page) return <Empty icon={Sparkles} title="Nothing here any more" text="This page was deleted."><a class="btn btn-primary" href={goingBack()}>Go back</a></Empty>;
  return <CustomLive key={id} home={app.home} page={page} />;
}

function CustomLive({ home, page }) {
  const [naming, setNaming] = useState(false);
  const edit = useCustom(page);
  const owner = home.user.role === 'owner';
  const empty = !edit.items.length;
  // A blank page is there to be filled.
  useEffect(() => { if (owner && empty) edit.start(); }, []);
  return <div class={`zone-live zone-watch is-plain is-custom ${edit.editing ? 'is-editing' : ''}`}>
    <header class="zone-head">{edit.editing ? <EditHead edit={edit} /> : <><Back /><div class="zone-name"><h1>{page.name}</h1></div><VoiceButton head />{owner && <EditButton onClick={edit.start} />}</>}</header>
    {edit.editing && <div class="zone-tabs"><Button icon={Pencil} onClick={() => setNaming(true)}>Name and icon</Button><p class="muted">Everyone in your home sees this page.</p></div>}
    <section key={edit.editing} class="page-buttons" aria-label="Buttons on this page">{empty && !edit.editing ? <p class="items-empty">{owner ? 'This page is empty. Choose Edit, then Add, to put your first button on it.' : 'This page is empty. The owner of this home can put buttons on it.'}</p> : <ItemGrid edit={edit} home={home} />}</section>
    {edit.editing && <EditTools edit={edit} home={home} roomId={ANYWHERE} />}
    {naming && <PageForm page={page} onClose={() => setNaming(false)} />}
  </div>;
}
