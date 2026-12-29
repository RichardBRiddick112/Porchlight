// Pretend music for the preview: a Sonos speaker with playlists and a library, and a HEOS speaker with services. All made up.
import { UserError } from '../../server/core/errors.js';

const BANDS = ['Paper Lanterns', 'The Demo Band', 'Copper Lake', 'Nora Fields', 'Night Ferry', 'Oak & Ember'];
const ALBUMS = ['Slow Mornings', 'Harbor Lights', 'Long Way Home', 'Blue Hours', 'Kitchen Tapes', 'Northbound'];
const WORDS = ['Golden Hour', 'Rain on Tin', 'Second Coffee', 'Lighthouse', 'Postcards', 'Quiet Street', 'Firefly', 'Tangerine Sky', 'Low Tide', 'Paper Boats', 'Orchard Road', 'Afterglow'];
const songs = (n) => WORDS.map((w, i) => ({ kind: 'song', name: w, about: BANDS[(n + i) % BANDS.length] }));
const albums = ALBUMS.map((name, i) => ({ kind: 'album', name, about: BANDS[i], play: true, in: songs(i).map((s) => ({ ...s, about: BANDS[i] })) }));
const artists = BANDS.map((name, i) => ({ kind: 'artist', name, in: [albums[i]] }));
const lists = ['Dinner with friends', 'Focus', 'Road trip', 'Sunday morning'].map((name, i) => ({ kind: 'playlist', name, play: true, in: songs(i) }));
const stations = (...names) => names.map((name) => ({ kind: 'station', name }));
const SEARCH = [{ id: 'song', name: 'Songs' }, { id: 'album', name: 'Albums' }, { id: 'artist', name: 'Artists' }];
const library = [{ kind: 'artist', name: 'Artists', in: artists }, { kind: 'album', name: 'Albums', in: albums }, { kind: 'song', name: 'Songs', in: songs(0) }];
// Signing in works after a few seconds, without going anywhere.
const ADDABLE = ['Pandora', 'TIDAL'];
const sonos = [{ kind: 'folder', name: 'Favorites', in: [...stations('Morning Jazz', 'Indie Radio'), lists[0], albums[0]] }, { kind: 'playlist', name: 'Sonos playlists', in: lists }, ...library];
const heos = [
  { kind: 'service', name: 'Pandora', in: stations('Paper Lanterns Radio', 'Mellow Evening Radio', 'Classic Soul Radio', 'Summer Hits Radio', 'Thumbprint Radio') },
  { kind: 'service', name: 'TuneIn', in: [{ kind: 'folder', name: 'Local radio', in: stations('101.5 The River', '88.3 Public Radio', '94.7 Rock') }, { kind: 'folder', name: 'News', in: stations('World News Hour', 'City Talk') }] },
  { kind: 'service', name: 'TIDAL', search: SEARCH, in: [{ kind: 'playlist', name: 'My playlists', in: lists }, ...library] },
  { kind: 'folder', name: 'Favorites', in: stations('Morning Jazz', 'Indie Radio') },
];

/** @param set changes the speaker's state */
export function pretendMusic(set, brand) {
  const root = brand === 'heos' ? { in: heos } : { in: [heos.find((x) => x.name === 'TuneIn'), ...sonos, { kind: 'add', name: 'Add a music service', add: true, in: heos.filter((x) => ADDABLE.includes(x.name)).map((x) => ({ ...x, locked: 3, account: true })), note: 'Spotify, Apple Music and Amazon Music only work from their own apps and the Sonos app. Add their playlists to your Favorites in the Sonos app to play them here.' }], search: SEARCH };
  let queue = songs(1).slice(0, 4);
  let now = 0;
  const wait = () => new Promise((r) => { setTimeout(r, 250); });
  const find = (path) => (path ? path.split('/') : []).reduce((x, i) => x?.in?.[i], root);
  const every = (x) => [x, ...(x.in ?? []).flatMap(every)];
  const show = (x, id) => ({ id, name: x.name, about: x.about ?? '', kind: x.kind, open: Boolean(x.in), play: Boolean(x.play || !x.in), queue: Boolean(x.play || x.kind === 'song'), favorites: x.name === 'Favorites' });
  const start = (n) => { now = n; set({ playback: 'playing', title: queue[n].name, artist: queue[n].about ?? '', source: null }); };
  return {
    async browse(_, { path, search }) {
      await wait();
      const at = find(path);
      if (at.locked) {
        at.locked -= 1;
        if (at.locked) return { items: [], more: false, signIn: { url: 'https://example.com/', code: 'DEMO' } };
        if (!root.in.includes(at)) root.in.push(at);
      }
      if (search) {
        const walk = (x, id) => [[x, id], ...(x.in ?? []).flatMap((y, i) => walk(y, id ? `${id}/${i}` : String(i)))];
        const seen = new Set();
        const found = walk(at, path).filter(([x]) => x.kind === search.by && !SEARCH.some((s) => s.name === x.name) && `${x.name} ${x.about ?? ''}`.toLowerCase().includes(search.text.toLowerCase()) && !seen.has(x.name) && seen.add(x.name));
        return { items: found.map(([x, id]) => show(x, id)), more: false };
      }
      const all = at.in.map((x, i) => show(x, path ? `${path}/${i}` : String(i))).filter((_x, i) => !at.add || at.in[i].locked);
      // Services someone signed in to come first, like in the real app.
      const first = path ? [] : all.filter((x) => x.kind === 'service');
      return { items: [...first, ...all.filter((x) => !first.includes(x))], more: false, searchBy: at.search, note: at.note, signOut: Boolean(at.account) };
    },
    async signOut(_, { path }) { const at = find(path); at.locked = 3; root.in = root.in.filter((x) => x !== at); },
    async playItem(_, { id, how }) {
      const x = find(id);
      if (x.kind === 'station') { now = -1; set({ playback: 'playing', title: x.name, artist: '', source: null }); return; }
      const add = x.in ? every(x).filter((y) => y.kind === 'song') : [x];
      const at = how === 'next' ? now + 1 : queue.length;
      queue = [...queue.slice(0, at), ...add, ...queue.slice(at)];
      if (how === 'now') start(at);
    },
    async queue() { await wait(); return { items: queue.map((s, i) => ({ id: String(i), name: s.name, about: s.about, kind: 'song' })), more: false, now: now < 0 ? null : String(now) }; },
    async changeQueue(_, { id, what }) {
      const n = Number(id);
      if (what === 'clear') { queue = []; now = -1; set({ playback: 'idle', title: '', artist: '' }); return; }
      if (!queue[n]) throw new UserError('The queue has changed in the meantime. Look again and try once more.');
      if (what === 'play') start(n);
      else { queue = queue.filter((_x, i) => i !== n); if (n < now) now -= 1; }
    },
  };
}
