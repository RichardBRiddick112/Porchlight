/*
Sonos
Version 1.3.1

For Sonos speakers and soundbars.

## How to connect
1. Set the speaker up in the Sonos app first.
2. Choose it if it was found, or type its address. In the Sonos app, it’s under “About my system”.
3. Choose Connect. Add each speaker you want to control.

## Music
- Everything under Favorites in the Sonos app shows up under Music here: stations, playlists and albums. Add a favorite there, and it’s here within a minute.
- Open the speaker’s page to look through your favorites, your Sonos playlists and the music library on your own computer or network drive. You can search the library. A song, album or playlist can play right away, play next, or go at the end of the queue.
- “Queue” shows what’s lined up. Tap a song to play or remove it.
- To look inside a music service, such as Pandora, TuneIn or TIDAL: open the speaker’s page, choose “Add a music service”, and sign in on the service’s own page. Only the owner of the home can do this, and it then works on all your Sonos speakers. Also add the service in the Sonos app, because the speakers play it with that account.
- Signing in this way isn’t official, so a service can stop allowing it. Spotify, Apple Music, Amazon Music and Napster don’t allow it. For those, add a station, playlist or album to your Favorites in the Sonos app, and you can play it from here.
- Choosing a favorite playlist or album under Music replaces the songs that were lined up on that speaker.
- Soundbars and the Sonos Amp also have “TV”. Speakers with a line-in, such as the Play:5, Five and Amp, have “Line in”.
- Activities, scenes and automations can start a favorite too.

## Playing together
- Open a speaker and choose “Speakers” to play the same thing in several rooms. All your Sonos speakers are listed, also the ones you didn’t add here.
- Take a speaker out, and the music goes on where you are.
- Each speaker keeps its own volume.

## Good to know
- Play, pause, skip and volume work with whatever is playing.
- Soundbars have buttons for night sound and clearer speech under “More buttons”.
- A stereo pair or a soundbar with surround speakers counts as one speaker.
- This was tested against simulated speakers, not real ones.

## Version history
- 1.3.1 (2026-12-29): The steps follow the new music page, where the list is on the page itself.
- 1.3.0 (2026-12-26): Sign in to music services, and browse and search them.
- 1.2.0 (2026-12-26): Browse playlists and the music library, and see and change the queue.
- 1.1.0 (2026-12-24): Plays favorites, the TV and line-in. Speakers can play together. Night sound and clearer speech on soundbars. Shows the song on radio stations.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { escapeXml, homeHost, isPrivate, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { playable, readMedia, readServices, serviceClient } from '../server/lib/sonos-services.js';

const PORT = 1400;
const SERVICES = {
  AVTransport: '/MediaRenderer/AVTransport/Control', RenderingControl: '/MediaRenderer/RenderingControl/Control',
  ZoneGroupTopology: '/ZoneGroupTopology/Control', ContentDirectory: '/MediaServer/ContentDirectory/Control',
  MusicServices: '/MusicServices/Control', DeviceProperties: '/DeviceProperties/Control', SystemProperties: '/SystemProperties/Control',
};
const ID = { InstanceID: 0 };
// Everything else in the favorites is a list of songs, which goes in the queue.
const RADIO = /^(x-sonosapi-(stream|radio|hls)|x-rincon-mp3radio|hls-radio|pndrradio|aac):/;
const SOUNDBAR = /\b(arc|beam|ray|playbar|playbase|amp)\b/i;
const FAVORITES_EVERY = 60_000;
const PAGE = 50;
const LIBRARY = [['A:ALBUMARTIST', 'Artists', 'artist'], ['A:ALBUM', 'Albums', 'album'], ['A:TRACKS', 'Songs', 'song'], ['A:GENRE', 'Genres', 'folder'], ['A:PLAYLISTS', 'Imported playlists', 'playlist']];
const SEARCH_BY = LIBRARY.slice(0, 3).map(([id, name]) => ({ id, name }));
const WRONG_QUEUE = 'The queue has changed in the meantime. Look again and try once more.';
const ADD = 'add';
// Every speaker is a connection of its own, but a sign-in counts for all speakers of a home: home -> { tokens, savers, clients }.
const homes = new Map();
const BAR_KEYS = [['night:1', 'Night sound on'], ['night:0', 'Night sound off'], ['speech:1', 'Clearer speech on'], ['speech:0', 'Clearer speech off']].map(([id, name]) => ({ id, name }));

async function soap(where, service, action, args = {}) {
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:${service}:1">${Object.entries(args).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  return request(where + SERVICES[service], { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"urn:schemas-upnp-org:service:${service}:1#${action}"` } });
}

const describe = async ({ host, port }, timeout) => {
  const xml = await request(`http://${host}:${port ?? PORT}/xml/device_description.xml`, { timeout });
  if (!/Sonos/i.test(xmlValue(xml, 'manufacturer') ?? '')) return null;
  const model = xmlValue(xml, 'modelName') ?? '';
  return { uid: xmlValue(xml, 'UDN').replace(/^uuid:/, ''), name: xmlValue(xml, 'roomName') || 'Sonos', model, tv: (SOUNDBAR.test(model) && !/connect/i.test(model)) || /service:HTControl:/.test(xml), lineIn: /service:AudioIn:/.test(xml) };
};

/** Who plays with whom. The hidden half of a stereo pair, surround speakers and old bridges are left out. */
function readGroups(xml) {
  const attr = (tag, name) => { const v = new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1]; return v === undefined ? '' : unescapeXml(v); };
  return [...xml.matchAll(/<ZoneGroup\s[^>]*>[\s\S]*?<\/ZoneGroup>/g)].map(([group]) => ({
    leader: attr(group, 'Coordinator'),
    members: [...group.matchAll(/<ZoneGroupMember\s[^>]*>/g)].map(([m]) => {
      const where = URL.parse(attr(m, 'Location'));
      return { uid: attr(m, 'UUID'), name: attr(m, 'ZoneName'), where: where && isPrivate(where.hostname) ? where.origin : null, hidden: attr(m, 'Invisible') === '1' || attr(m, 'IsZoneBridge') === '1' };
    }).filter((m) => m.where),
  }));
}

function readFavorites(xml) {
  return [...(xmlValue(xml, 'Result') ?? '').matchAll(/<item\s[\s\S]*?<\/item>/g)].map(([item]) => ({
    id: `fav:${/\sid="([^"]*)"/.exec(item)?.[1]}`, name: xmlValue(item, 'dc:title') ?? '', uri: xmlValue(item, 'res') ?? '', about: xmlValue(item, 'r:resMD') ?? '',
  })).filter((f) => f.uri && f.name); // some are only links to a page in the Sonos app
}

/** Songs, albums and the like from a list. */
const readList = (xml) => [...(xmlValue(xml, 'Result') ?? '').matchAll(/<(item|container)\s[\s\S]*?<\/\1>/g)].map(([item, tag]) => {
  const type = xmlValue(item, 'upnp:class') ?? '';
  const kind = /audioBroadcast/.test(type) ? 'station' : tag === 'item' ? 'song' : /musicAlbum/.test(type) ? 'album' : /musicArtist/.test(type) ? 'artist' : /playlist/i.test(type) ? 'playlist' : 'folder';
  return { id: unescapeXml(/\sid="([^"]*)"/.exec(item)?.[1] ?? ''), name: xmlValue(item, 'dc:title') ?? '', artist: xmlValue(item, 'dc:creator') ?? '', uri: xmlValue(item, 'res') ?? '', kind, open: tag === 'container' };
});
const shown = (x) => ({ id: x.id, name: x.name, about: x.artist, kind: x.kind, open: x.open, play: Boolean(x.uri), queue: Boolean(x.uri) && x.kind !== 'station' });
const isRadio = (f) => RADIO.test(f.uri) || /object\.item\.audioItem\.audioBroadcast/.test(f.about);

/** What's on. Radio stations put the song in one line of text, in one of two ways. */
function nowPlaying(track, station) {
  const line = xmlValue(track, 'r:streamContent') ?? '';
  const tag = (name) => new RegExp(`\\|${name} ([^|]*)`).exec(line)?.[1].trim() ?? '';
  if (tag('TITLE')) return { title: tag('TITLE'), artist: tag('ARTIST') || station };
  const [artist, ...song] = line.split(' - ');
  if (song.length) return { title: song.join(' - ').trim(), artist: artist.trim() };
  const title = xmlValue(track, 'dc:title') ?? '';
  // Some stations only have the address of the stream as their title.
  if (station && (!title || /[?&=]|\.(m3u8?|mp3|aac|pls)\b/.test(title))) return { title: station, artist: '' };
  return { title, artist: xmlValue(track, 'dc:creator') ?? '' };
}

export default {
  type: 'sonos', name: 'Sonos', category: 'media', ports: [PORT],
  blurb: 'Sonos speakers and soundbars, with your favorites, playing in one room or together.',
  fields: [{ key: 'host', label: 'Speaker address', type: 'address', required: true }],

  async probe({ host, port }) {
    const d = await describe({ host, port }, 2500);
    return d && { uid: d.uid, name: `${d.name} speaker`, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const d = await describe(config).catch(() => null);
    if (!d) throw new UserError('There is no Sonos speaker at that address.');
    return { uid: d.uid, name: `${d.name} speaker`, config };
  },

  connect(ctx) {
    const self = `http://${ctx.config.host}:${ctx.config.port ?? PORT}`;
    let about;
    let groups = [];
    let leader = { uid: '', where: self }; // grouped speakers only take play and pause through the group's leader
    let favorites = [];
    let looked = 0;
    let asked = false;
    let lastUri = '';
    let picked = null; // the favorite that filled the queue, because the speaker doesn't remember it
    const mine = () => groups.find((g) => g.members.some((m) => m.uid === about.uid));
    const readTopology = async () => {
      // Homes with more than about 20 speakers can get an error here. They still work, one speaker at a time.
      const xml = await soap(self, 'ZoneGroupTopology', 'GetZoneGroupState').catch((e) => { if (e.status) return ''; throw e; });
      groups = readGroups(xmlValue(xml, 'ZoneGroupState') ?? '');
      const group = mine();
      leader = (group?.leader !== about.uid && group?.members.find((m) => m.uid === group.leader)) || { uid: about.uid, where: self };
    };
    const readAllFavorites = async () => {
      if (Date.now() - looked < FAVORITES_EVERY) return;
      looked = Date.now();
      const xml = await soap(self, 'ContentDirectory', 'Browse', { ObjectID: 'FV:2', BrowseFlag: 'BrowseDirectChildren', Filter: '*', StartingIndex: 0, RequestedCount: 100, SortCriteria: '' }).catch(() => null);
      if (xml !== null) favorites = readFavorites(xml);
    };
    const sourceOf = (uri, tracks) => {
      if (uri === `x-rincon-stream:${about.uid}`) return 'linein';
      if (uri.startsWith('x-sonos-htastream:')) return 'tv';
      if (picked && picked.uri === uri && picked.tracks === tracks) return picked.id;
      return favorites.find((f) => f.uri === uri)?.id ?? null;
    };
    const poll = poller(ctx, async () => {
      about ??= await describe(ctx.config);
      if (!about) throw new Error('Not a Sonos reply');
      await Promise.all([readTopology(), readAllFavorites()]);
      // From the start, so a sign-in on one speaker is remembered with all of them.
      if (!asked) { asked = true; services().catch((e) => ctx.log('No list of services:', e.message)); }
      const master = { ...ID, Channel: 'Master' };
      const [transport, position, media, volume, mute] = await Promise.all([
        soap(leader.where, 'AVTransport', 'GetTransportInfo', ID), soap(leader.where, 'AVTransport', 'GetPositionInfo', ID), soap(leader.where, 'AVTransport', 'GetMediaInfo', ID),
        soap(self, 'RenderingControl', 'GetVolume', master), soap(self, 'RenderingControl', 'GetMute', master),
      ]);
      const partners = groups.flatMap((g) => g.members).filter((m) => m.uid !== about.uid && !m.hidden).map(({ uid, name }) => ({ id: uid, name })).sort((a, b) => a.name.localeCompare(b.name));
      const sources = [...favorites.map(({ id, name }) => ({ id, name })), ...(about.tv ? [{ id: 'tv', name: 'TV' }] : []), ...(about.lineIn ? [{ id: 'linein', name: 'Line in' }] : [])];
      const uri = xmlValue(media, 'CurrentURI') ?? '';
      lastUri = uri;
      const source = sourceOf(uri, xmlValue(media, 'NrTracks'));
      const playing = xmlValue(transport, 'CurrentTransportState');
      const station = RADIO.test(uri) ? xmlValue(xmlValue(media, 'CurrentURIMetaData') ?? '', 'dc:title') ?? '' : '';
      ctx.setDevices([{ nativeId: 'main', name: `${about.name} speaker`, kind: 'media', model: about.model, roomHint: about.name,
        caps: ['playback', 'skip', 'volume', 'mute', ...(sources.length ? ['source'] : []), ...(partners.length ? ['group'] : [])],
        meta: { music: true, browse: true, sources, partners, extraKeys: about.tv ? BAR_KEYS : [] } }]);
      ctx.setState('main', {
        playback: playing === 'PLAYING' || playing === 'TRANSITIONING' ? 'playing' : playing === 'PAUSED_PLAYBACK' ? 'paused' : 'idle',
        volume: Number(xmlValue(volume, 'CurrentVolume')), muted: xmlValue(mute, 'CurrentMute') === '1', source,
        with: partners.filter((p) => mine()?.members.some((m) => m.uid === p.id)).map((p) => p.id),
        ...(source === 'tv' ? { title: 'TV', artist: '' } : source === 'linein' ? { title: 'Line in', artist: '' } : nowPlaying(xmlValue(position, 'TrackMetaData') ?? '', station)),
      });
    });

    const start = (where, uri, data = '') => soap(where, 'AVTransport', 'SetAVTransportURI', { ...ID, CurrentURI: uri, CurrentURIMetaData: data });
    const play = (where) => soap(where, 'AVTransport', 'Play', { ...ID, Speed: 1 });
    const leave = (where) => soap(where, 'AVTransport', 'BecomeCoordinatorOfStandaloneGroup', ID);
    const choose = async (id) => {
      picked = null;
      if (id === 'tv' || id === 'linein') {
        // Its own sockets only play through the speaker itself, so it can't stay in someone else's group.
        if (leader.uid !== about.uid) { await leave(self); await readTopology(); }
        await start(self, id === 'tv' ? `x-sonos-htastream:${about.uid}:spdif` : `x-rincon-stream:${about.uid}`);
        return play(self);
      }
      const f = favorites.find((x) => x.id === id);
      const { uid, where } = leader;
      if (isRadio(f)) await start(where, f.uri, f.about);
      else {
        await soap(where, 'AVTransport', 'RemoveAllTracksFromQueue', ID);
        await soap(where, 'AVTransport', 'AddURIToQueue', { ...ID, EnqueuedURI: f.uri, EnqueuedURIMetaData: f.about, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
        const uri = `x-rincon-queue:${uid}#0`;
        await start(where, uri);
        picked = { id, uri, tracks: xmlValue(await soap(where, 'AVTransport', 'GetMediaInfo', ID), 'NrTracks') };
      }
      return play(where);
    };
    // ---- music services ----
    let known = null;
    const services = async () => {
      known ??= (async () => {
        const [house, serial, table] = await Promise.all([soap(self, 'DeviceProperties', 'GetHouseholdID'), soap(self, 'SystemProperties', 'GetString', { VariableName: 'R_TrialZPSerial' }), soap(self, 'MusicServices', 'ListAvailableServices')]);
        const id = xmlValue(house, 'CurrentHouseholdID') ?? '';
        if (!id) throw new Error('No household');
        if (!homes.has(id)) homes.set(id, { tokens: {}, savers: new Set(), clients: new Map() });
        const shared = homes.get(id);
        shared.tokens = { ...ctx.config.services, ...shared.tokens };
        shared.savers.add(ctx.saveConfig);
        ctx.saveConfig({ services: { ...shared.tokens } });
        const all = readServices(xmlValue(table, 'AvailableServiceDescriptorList') ?? '').sort((a, b) => a.name.localeCompare(b.name));
        const where = {
          id, device: xmlValue(serial, 'StringValue') ?? '', token: (sid) => shared.tokens[sid],
          save(s, token) { if (token) shared.tokens[s.id] = token; else delete shared.tokens[s.id]; for (const save of shared.savers) save({ services: { ...shared.tokens } }); },
        };
        const client = (s) => { if (!shared.clients.has(s.id)) shared.clients.set(s.id, serviceClient(s, where)); return shared.clients.get(s.id); };
        return { all, client, forget: (s) => where.save(s, null), leave: () => shared.savers.delete(ctx.saveConfig) };
      })();
      const mine = known;
      mine.catch(() => { if (known === mine) known = null; });
      return mine;
    };
    const GONE = 'That isn’t there any more. Go back and try again.';
    /** Where someone is in a service: its number, and one of its own ids. */
    const spotOf = async (path) => {
      let spot;
      try { spot = path.startsWith('svc:') ? { s: path.slice(4), i: 'root' } : JSON.parse(path); } catch { /* handled below */ }
      const { all, client, forget } = await services();
      const s = all.find((x) => x.id === spot?.s);
      if (!s || typeof spot.i !== 'string') throw new UserError(GONE);
      return { spot, s, client: client(s), forget: () => forget(s) };
    };
    const inService = (path) => path.startsWith('svc:') || path.startsWith('{');
    const browseService = async ({ path, search, from, owner }) => {
      const { spot, s, client, forget } = await spotOf(path);
      const root = spot.i === 'root';
      const signIn = async () => {
        if (!owner) throw new UserError(`The owner of this home has to sign in to ${s.name} first.`);
        const ask = await client.signIn();
        return ask && { items: [], more: false, signIn: ask };
      };
      const asking = client.ready() ? null : await signIn();
      if (asking) return asking;
      const by = root ? await client.searchBy() : [];
      const kind = search && (by.find((k) => k.id === search.by) ?? by[0]);
      if (search && !kind) throw new UserError('There’s nothing to search here.');
      try {
        const range = { index: from, count: PAGE };
        const { items, total } = readMedia(await (kind ? client.call('search', { id: kind.id, term: search.text, ...range }) : client.call('getMetadata', { id: spot.i, ...range, recursive: false })));
        return {
          items: items.map((x) => ({ id: JSON.stringify({ s: s.id, i: x.id, t: x.type, n: x.name, m: x.mime }), name: x.name, about: x.about, kind: x.kind, open: x.open, play: x.play, queue: x.play && x.kind !== 'station' })),
          more: items.length > 0 && from + items.length < total, ...(root ? { searchBy: by, signOut: owner && s.auth !== 'Anonymous' } : {}),
        };
      } catch (e) {
        if (e.signIn && s.auth !== 'Anonymous') { forget(); if (owner) return signIn(); }
        if (e.service) throw new UserError(e.signIn ? `The owner of this home has to sign in to ${s.name} again.` : `${s.name} couldn’t show that right now. Try again in a moment.`);
        throw new UserError(`${s.name} can’t be reached right now. Check that Porchlight is connected to the internet.`);
      }
    };
    /** The speakers number their accounts. What's in the favorites or playing now gives it away; most homes do fine without. */
    const accountOf = (sid) => [...favorites.map((f) => f.uri), lastUri].map((u) => new RegExp(`[?&]sid=${sid}&(?:.*&)?sn=(\\d+)`).exec(u)?.[1]).find(Boolean);
    const fromService = async (path) => {
      const { spot, s } = await spotOf(path);
      if (![spot.t, spot.n, spot.m].every((x) => typeof x === 'string')) throw new UserError(GONE);
      return playable({ id: spot.i, type: spot.t, name: spot.n, mime: spot.m }, s, accountOf(s.id));
    };

    // ---- looking through music, and the queue. A group has one queue, which is the leader's. ----
    const list = (ObjectID, from = 0, count = PAGE, BrowseFlag = 'BrowseDirectChildren') => soap(leader.where, 'ContentDirectory', 'Browse', { ObjectID, BrowseFlag, Filter: '*', StartingIndex: from, RequestedCount: count, SortCriteria: '' });
    const page = (xml, from) => { const items = readList(xml); return { items, more: items.length > 0 && from + items.length < Number(xmlValue(xml, 'TotalMatches')) }; };
    const sorry = (text) => (e) => { throw e.status === 500 ? new UserError(text) : e; };
    const openStart = async (owner) => {
      // An old speaker without this list still has its favorites.
      const { all, client } = await services().catch(() => ({ all: [] }));
      const mine = all.filter((s) => client(s).ready()).map((s) => ({ id: `svc:${s.id}`, name: s.name, kind: 'service', open: true }));
      const add = owner && all.length ? [{ id: ADD, name: 'Add a music service', kind: 'add', open: true }] : [];
      const note = owner || !all.length ? '' : 'The owner of this home can add music services here.';
      const songs = await list('A:TRACKS', 0, 1).catch((e) => { if (e.status === 500) return ''; throw e; });
      const library = Number(xmlValue(songs, 'TotalMatches')) > 0;
      return {
        items: [...mine, ...[['FV:2', 'Favorites', 'folder'], ['SQ:', 'Sonos playlists', 'playlist'], ...(library ? LIBRARY : [])].map(([id, name, kind]) => ({ id, name, kind, open: true, ...(id === 'FV:2' && { favorites: true }) })), ...add], more: false, searchBy: library ? SEARCH_BY : [],
        note,
      };
    };
    const onQueue = async () => (xmlValue(await soap(leader.where, 'AVTransport', 'GetMediaInfo', ID), 'CurrentURI') ?? '').startsWith('x-rincon-queue:');
    const trackNow = async () => Number(xmlValue(await soap(leader.where, 'AVTransport', 'GetPositionInfo', ID), 'Track')) || 0;
    const jump = async (track) => {
      picked = null;
      if (!await onQueue()) await start(leader.where, `x-rincon-queue:${leader.uid}#0`);
      await soap(leader.where, 'AVTransport', 'Seek', { ...ID, Unit: 'TRACK_NR', Target: track });
      await play(leader.where);
    };
    const enqueue = async ({ uri, about: data }, how) => {
      const place = how === 'next' ? (await onQueue() ? await trackNow() : 0) + 1 : 0;
      const added = await soap(leader.where, 'AVTransport', 'AddURIToQueue', { ...ID, EnqueuedURI: uri, EnqueuedURIMetaData: data, DesiredFirstTrackNumberEnqueued: place, EnqueueAsNext: how === 'next' ? 1 : 0 });
      if (how === 'now') await jump(Number(xmlValue(added, 'FirstTrackNumberEnqueued')) || 1);
    };
    const placeOf = async ({ id, name }) => {
      const track = Number(/^Q:0\/(\d+)$/.exec(id)?.[1]);
      const [song] = track ? readList(await list('Q:0', track - 1, 1)) : [];
      if (song?.id !== id || song.name !== name) throw new UserError(WRONG_QUEUE);
      return track;
    };
    const together = async (wanted) => {
      await readTopology();
      const all = groups.flatMap((g) => g.members);
      const now = mine()?.members.filter((m) => !m.hidden && m.uid !== about.uid) ?? [];
      // When the leader leaves, the speakers that stay choose a new one and play on.
      for (const m of now) if (!wanted.includes(m.uid)) await leave(m.where);
      if (now.some((m) => !wanted.includes(m.uid))) await readTopology();
      for (const uid of wanted) if (!now.some((m) => m.uid === uid)) await start(all.find((m) => m.uid === uid).where, `x-rincon:${leader.uid}`);
    };
    const control = async (what) => {
      const action = { play: 'Play', pause: 'Pause', next: 'Next', previous: 'Previous' }[what];
      try { await soap(leader.where, 'AVTransport', action, action === 'Play' ? { ...ID, Speed: 1 } : ID); } catch (e) {
        if (e.status !== 500) throw e;
        // Some radio stations and the TV can't be paused, only stopped.
        if (what === 'pause' && await soap(leader.where, 'AVTransport', 'Stop', ID).then(() => true, () => false)) return;
        throw new UserError(what === 'play' ? 'Nothing is queued up. Choose something under Music, or start it in the Sonos app.' : "The speaker can't do that with what's playing.");
      }
    };
    return {
      async command(_, set) {
        try {
          if (set.with) await together(set.with);
          if (set.source) await choose(set.source);
        } catch (e) {
          if (e.status !== 500) throw e;
          poll.soon();
          throw new UserError(set.with ? 'The speakers couldn’t be put together. Try it in the Sonos app.' : 'Sonos couldn’t play that. Try it in the Sonos app, to see what’s wrong.');
        }
        if ('volume' in set) await soap(self, 'RenderingControl', 'SetVolume', { ...ID, Channel: 'Master', DesiredVolume: set.volume });
        if ('muted' in set) await soap(self, 'RenderingControl', 'SetMute', { ...ID, Channel: 'Master', DesiredMute: set.muted ? 1 : 0 });
        if (set.key) {
          const [what, value] = set.key.split(':');
          await soap(self, 'RenderingControl', 'SetEQ', { ...ID, EQType: what === 'night' ? 'NightMode' : 'DialogLevel', DesiredValue: value });
        }
        if (set.playback) await control(set.playback);
        poll.soon();
      },
      async browse(_, { path, search, from, owner }) {
        if (inService(path)) return browseService({ path, search, from, owner });
        if (search) {
          const by = SEARCH_BY.find((s) => s.id === search.by) ?? SEARCH_BY[0];
          const found = page(await list(`${by.id}:${encodeURIComponent(search.text)}`, from).catch(sorry('Sonos couldn’t search the music library right now. Try again in a moment.')), from);
          return { ...found, items: found.items.map(shown), searchBy: SEARCH_BY };
        }
        if (!path) return openStart(owner);
        if (path === ADD) {
          const { all, client } = await services();
          return { items: all.filter((s) => !client(s).ready()).map((s) => ({ id: `svc:${s.id}`, name: s.name, kind: 'service', open: true })), more: false, note: 'Spotify, Apple Music and Amazon Music only work from their own apps and the Sonos app. Add their playlists to your Favorites in the Sonos app to play them here.' };
        }
        if (path === 'FV:2') {
          looked = 0;
          await readAllFavorites();
          return { items: favorites.map((f) => ({ id: f.id, name: f.name, kind: isRadio(f) ? 'station' : 'playlist', play: true, queue: !isRadio(f) })), more: false };
        }
        if (!/^(SQ:|A:|S:)/.test(path)) throw new UserError('That isn’t there any more. Go back and try again.');
        const found = page(await list(path, from).catch(sorry('Sonos couldn’t open that. Go back and try again.')), from);
        return { ...found, items: found.items.map(shown) };
      },
      async playItem(_, { id, how }) {
        const sorryPlay = sorry('Sonos couldn’t play that. Try it in the Sonos app, to see what’s wrong.');
        const favorite = favorites.find((f) => f.id === id);
        if (inService(id)) {
          const x = await fromService(id);
          const wrong = sorry('Sonos couldn’t play that. Check that you also added this service in the Sonos app.');
          if (isRadio(x)) { picked = null; await start(leader.where, x.uri, x.about).then(() => play(leader.where)).catch(wrong); } else await enqueue(x, how).catch(wrong);
        } else if (favorite && isRadio(favorite)) await choose(id).catch(sorryPlay);
        else if (favorite) await enqueue(favorite, how).catch(sorryPlay);
        else {
          if (!/^(SQ:|A:|S:)/.test(id)) throw new UserError('That isn’t there any more. Go back and try again.');
          const xml = await list(id, 0, 1, 'BrowseMetadata').catch(sorryPlay);
          const [item] = readList(xml);
          if (!item?.uri) throw new UserError('Sonos can’t play that all at once. Open it and choose something inside.');
          await enqueue({ uri: item.uri, about: xmlValue(xml, 'Result') }, how).catch(sorryPlay);
        }
        poll.soon();
      },
      async queue(_, { from }) {
        const [xml, on, track] = await Promise.all([list('Q:0', from), onQueue(), trackNow()]);
        const { items, more } = page(xml, from);
        return { items: items.map((x) => ({ id: x.id, name: x.name, about: x.artist, kind: 'song' })), more, now: on && track ? `Q:0/${track}` : null };
      },
      async changeQueue(_, song) {
        const wrong = sorry('Sonos couldn’t change the queue. Try it in the Sonos app.');
        if (song.what === 'clear') await soap(leader.where, 'AVTransport', 'RemoveAllTracksFromQueue', ID).catch(wrong);
        else {
          const track = await placeOf(song).catch(wrong);
          if (song.what === 'play') await jump(track).catch(wrong);
          else await soap(leader.where, 'AVTransport', 'RemoveTrackFromQueue', { ...ID, ObjectID: song.id, UpdateID: 0 }).catch(wrong);
        }
        poll.soon();
      },
      async signOut(_, { path }) { (await spotOf(path)).forget(); },
      close() { known?.then((x) => x.leave(), () => {}); poll.close(); },
    };
  },
};
