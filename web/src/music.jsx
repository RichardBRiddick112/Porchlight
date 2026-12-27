// Looking through the music a speaker can play, and what's lined up. Everything comes from the speaker while someone looks.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AudioLines, ChevronLeft, ChevronRight, Disc3, Folder, ListEnd, ListMusic, ListStart, Mic, Music, Play, Plus, Radio, Search, Trash2, X } from 'lucide-preact';
import { attempt, command, rpc, toast } from './client.js';
import { Button, Choice, Confirm, Sheet } from './ui.jsx';

const ICONS = { service: AudioLines, add: Plus, folder: Folder, artist: Mic, album: Disc3, playlist: ListMusic, song: Music, station: Radio };
const SAID = { now: 'Playing', next: 'Plays next', add: 'Added to the queue' };

/** A list that grows a page at a time. @param load gets where to start, and `again` changes when everything is different */
function usePages(load, again) {
  const [got, setGot] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0); // an answer that comes after someone moved on doesn't count
  const read = async (from, keep) => {
    const mine = ++turn.current;
    if (!keep || from) setBusy(true);
    if (!keep) { setGot(null); setProblem(''); }
    try {
      const r = await load(from);
      if (mine === turn.current) { setGot((old) => (from && old ? { ...r, items: [...old.items, ...r.items], searchBy: r.searchBy ?? old.searchBy } : r)); setProblem(''); }
    } catch (e) { if (mine === turn.current) { if (from) toast(e.message, 'bad'); else setProblem(e.message); } }
    if (mine === turn.current) setBusy(false);
  };
  useEffect(() => { read(0); return () => { turn.current++; }; }, [again]);
  return { got, problem, busy, more: () => read(got.items.length, true), again: (keep) => read(0, keep) };
}

/** One line. A tap goes into it or shows what can be done with it. */
function Line({ item, now, open, onTap, children }) {
  const I = ICONS[item.kind] ?? Music;
  return <li class={now ? 'is-now' : ''}><button type="button" aria-expanded={item.open ? undefined : open} aria-current={now ? 'true' : undefined} onClick={onTap}><I size={22} strokeWidth={1.5} aria-hidden="true" /><span class="music-words"><b>{item.name}</b>{item.about && <small>{item.about}</small>}</span>{item.open ? <ChevronRight size={18} aria-hidden="true" /> : now ? <span class="music-on">On now</span> : null}</button>{open && <div class="music-do">{children}</div>}</li>;
}

function PlayButtons({ item, onPlay }) {
  return <><Button tone="primary" icon={Play} onClick={() => onPlay(item, 'now')}>Play now</Button>{item.queue && <><Button icon={ListStart} onClick={() => onPlay(item, 'next')}>Play next</Button><Button icon={ListEnd} onClick={() => onPlay(item, 'add')}>Add to queue</Button></>}</>;
}

function Pages({ pages, empty, children }) {
  const { got, problem, busy } = pages;
  if (problem) return <div class="music-empty"><p role="alert">{problem}</p><Button onClick={() => pages.again()}>Try again</Button></div>;
  if (!got) return <p class="music-empty muted" role="status">Looking…</p>;
  return <>{got.items.length ? <ul class="music-list">{got.items.map(children)}</ul> : <p class="music-empty muted">{empty}</p>}
    {got.more && <Button busy={busy} onClick={pages.more}>Show more</Button>}</>;
}

/** The service has its own page to sign in on. Once that's done, the music shows up here by itself. */
function SignIn({ name, page, onCheck }) {
  const check = useRef(onCheck);
  check.current = onCheck;
  useEffect(() => { const t = setInterval(() => check.current(), 4000); return () => clearInterval(t); }, []);
  return <div class="music-empty"><AudioLines size={40} strokeWidth={1.2} aria-hidden="true" /><p>Sign in to {name} on its own page. Then come back here, and your music shows up by itself.</p>
    {page.code && <p>If it asks for a code, type <strong class="music-code">{page.code}</strong></p>}
    {/^https?:/.test(page.url) && <a class="btn btn-primary" href={page.url} target="_blank" rel="noreferrer">Open the sign-in page</a>}
    <p class="help" role="status">Waiting for you to sign in…</p><p class="help">Also add {name} in the Sonos app if it isn’t there yet. The speakers play it with that account.</p></div>;
}

/** One folder, service, album or search. */
function Shelf({ d, at, onOpen, onPlay, onService, onHome }) {
  const pages = usePages((from) => rpc('music.browse', { id: d.id, path: at.id, search: at.search, from }), 0);
  const [open, setOpen] = useState(null);
  const { got } = pages;
  useEffect(() => { if (got?.searchBy) onService(got.searchBy); }, [got?.searchBy]);
  // Its own sockets, such as the TV, are music of a kind too.
  const sockets = at.id || at.search ? [] : (d.meta.sources ?? []).filter((s) => !s.id.startsWith('fav:'));
  if (got?.signIn) return <SignIn name={at.name} page={got.signIn} onCheck={() => pages.again(true)} />;
  return <>{at.play && <div class="music-do is-all"><PlayButtons item={at} onPlay={onPlay} /></div>}
    <Pages pages={pages} empty={at.search ? `Nothing found for “${at.search.text}”.` : 'There’s nothing here yet.'}>{(item, n) => <Line key={`${n}${item.id}`} item={item} open={open === n} onTap={() => (item.open ? onOpen(item) : setOpen(open === n ? null : n))}><PlayButtons item={item} onPlay={onPlay} /></Line>}</Pages>
    {got && sockets.length > 0 && <><h3 class="music-head">On this speaker</h3><ul class="music-list">{sockets.map((s) => <Line key={s.id} item={{ name: s.name, kind: 'service' }} now={d.state.source === s.id} onTap={() => command(d, { source: s.id })} />)}</ul></>}
    {got?.signOut && <Button tone="quiet" onClick={async () => { if (await attempt('music.signOut', { id: d.id, path: at.id }, `Signed out of ${at.name}`) !== undefined) onHome(); }}>Sign out of {at.name}</Button>}
    {got?.note && <p class="help">{got.note}</p>}</>;
}

function Browse({ d }) {
  const [trail, setTrail] = useState([{ id: '', name: 'Music' }]);
  const [by, setBy] = useState({}); // where in the trail -> what can be searched for there
  const [text, setText] = useState('');
  const [kind, setKind] = useState('');
  const at = trail.at(-1);
  // A search is about the service someone is in, however deep.
  const place = Object.keys(by).map(Number).filter((n) => n < trail.length && by[n].length).at(-1);
  const kinds = by[place] ?? [];
  const chosen = kinds.find((k) => k.id === kind)?.id ?? kinds[0]?.id;
  const search = (which) => { const t = text.trim(); if (t) setTrail([...trail.slice(0, place + 1), { ...trail[place], play: false, name: `“${t}”`, search: { text: t, by: which } }]); };
  const play = (item, how) => attempt('music.play', { id: d.id, item: item.id, how }, SAID[how]);
  const back = () => { if (at.search) setText(''); setTrail(trail.slice(0, -1)); };
  const key = trail.map((t) => `${t.id}${t.search ? `?${t.search.by}:${t.search.text}` : ''}`).join('>');
  return <>
    {trail.length > 1 && <div class="music-at"><button type="button" class="round" aria-label={`Back to ${trail.at(-2).name}`} onClick={back}><ChevronLeft size={22} aria-hidden="true" /></button><h3>{at.name}</h3></div>}
    {kinds.length > 0 && !at.play && <form class="music-search" role="search" onSubmit={(e) => { e.preventDefault(); search(chosen); }}>
      <label><Search size={20} aria-hidden="true" /><input type="search" aria-label={`Search ${trail[place].id ? trail[place].name : 'the music library'}`} placeholder={`Search ${trail[place].id ? trail[place].name : 'your library'}`} value={text} maxLength={100} enterkeyhint="search" onInput={(e) => setText(e.currentTarget.value)} /></label>
      {(text.trim() || at.search) && kinds.length > 1 && <Choice small label="What to look for" value={chosen} options={kinds.map((k) => ({ value: k.id, name: k.name }))} onChange={(k) => { setKind(k); search(k); }} />}
    </form>}
    <Shelf key={key} d={d} at={at} onPlay={play} onHome={() => setTrail(trail.slice(0, 1))} onService={(list) => setBy((old) => ({ ...old, [trail.length - 1]: at.search ? [] : list }))} onOpen={(item) => setTrail([...trail, item])} />
  </>;
}

function Queue({ d }) {
  // Another song is on, so the mark moves and songs may be gone.
  const pages = usePages((from) => rpc('music.queue', { id: d.id, from }), 0);
  const [open, setOpen] = useState(null);
  const [asking, setAsking] = useState(false);
  const first = useRef(true);
  useEffect(() => { if (first.current) first.current = false; else pages.again(true); }, [d.state.title]);
  const change = async (item, what) => {
    setOpen(null);
    await attempt('music.change', { id: d.id, item: item?.id, name: item?.name, what });
    pages.again(true);
  };
  return <><Pages pages={pages} empty="Nothing is lined up. Choose Browse, and add a song or an album.">{(item) => <Line key={item.id} item={item} now={item.id === pages.got.now} open={open === item.id} onTap={() => setOpen(open === item.id ? null : item.id)}><Button tone="primary" icon={Play} onClick={() => change(item, 'play')}>Play now</Button><Button icon={X} onClick={() => change(item, 'remove')}>Remove</Button></Line>}</Pages>
    {pages.got?.items.length > 0 && <Button tone="quiet" icon={Trash2} onClick={() => setAsking(true)}>Empty the queue</Button>}
    {asking && <Confirm title="Empty the queue?" text={`Everything that’s lined up on ${d.name} goes away, and the music stops.`} yes="Empty it" onYes={() => change(null, 'clear')} onClose={() => setAsking(false)} />}</>;
}

export function MusicSheet({ d, onClose }) {
  const [tab, setTab] = useState('browse');
  const on = [d.state.title, d.state.artist].filter(Boolean).join(', ');
  return <Sheet wide title={d.name} sub={on ? `${d.state.playback === 'playing' ? 'Playing' : 'Paused'}: ${on}` : 'Nothing is playing'} onClose={onClose}><div class="music">
    <Choice label="Music" value={tab} options={[{ value: 'browse', name: 'Browse' }, { value: 'queue', name: 'Queue' }]} onChange={setTab} />
    {tab === 'browse' ? <Browse d={d} /> : <Queue d={d} />}
  </div></Sheet>;
}

/** The box that shows what's on. A tap opens the rest. */
export function MusicBox({ d, name }) {
  const [open, setOpen] = useState(false);
  const { title, artist } = d.state;
  return <><button type="button" class="music-box" disabled={!d.online} aria-haspopup="dialog" onClick={() => setOpen(true)}><Music size={22} strokeWidth={1.5} aria-hidden="true" /><span class="music-words"><b>{title || 'Choose music'}</b><small>{[artist, name && d.name].filter(Boolean).join(', ') || 'Browse music and the queue'}</small></span><Search size={20} aria-hidden="true" /></button>
    {open && <MusicSheet d={d} onClose={() => setOpen(false)} />}</>;
}
