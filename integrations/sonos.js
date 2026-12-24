/*
Sonos
Version 1.1.0

For Sonos speakers and soundbars.

## How to connect
1. Set the speaker up in the Sonos app first.
2. Choose it if it was found, or type its address. In the Sonos app, it’s under “About my system”.
3. Choose Connect. Add each speaker you want to control.

## Music
- Everything under Favorites in the Sonos app shows up under Music here: stations, playlists and albums. Add a favorite there, and it’s here within a minute.
- A favorite playlist or album replaces the songs that were lined up on that speaker.
- Soundbars and the Sonos Amp also have “TV”. Speakers with a line-in, such as the Play:5, Five and Amp, have “Line in”.
- Activities, scenes and automations can start a favorite too.

## Playing together
- Open a speaker and choose “Speakers” to play the same thing in several rooms. All your Sonos speakers are listed, also the ones you didn’t add here.
- Take a speaker out, and the music goes on where you are.
- Each speaker keeps its own volume.

## Good to know
- To search for other music, use the Sonos app. Play, pause, skip and volume work with whatever is playing.
- Soundbars have buttons for night sound and clearer speech under “More buttons”.
- A stereo pair or a soundbar with surround speakers counts as one speaker.
- This was tested against simulated speakers, not real ones.

## Version history
- 1.1.0 (2026-12-24): Plays favorites, the TV and line-in. Speakers can play together. Night sound and clearer speech on soundbars. Shows the song on radio stations.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { escapeXml, homeHost, isPrivate, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 1400;
const SERVICES = {
  AVTransport: '/MediaRenderer/AVTransport/Control', RenderingControl: '/MediaRenderer/RenderingControl/Control',
  ZoneGroupTopology: '/ZoneGroupTopology/Control', ContentDirectory: '/MediaServer/ContentDirectory/Control',
};
const ID = { InstanceID: 0 };
// Everything else in the favorites is a list of songs, which goes in the queue.
const RADIO = /^(x-sonosapi-(stream|radio|hls)|x-rincon-mp3radio|hls-radio|pndrradio|aac):/;
const SOUNDBAR = /\b(arc|beam|ray|playbar|playbase|amp)\b/i;
const FAVORITES_EVERY = 60_000;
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
      const master = { ...ID, Channel: 'Master' };
      const [transport, position, media, volume, mute] = await Promise.all([
        soap(leader.where, 'AVTransport', 'GetTransportInfo', ID), soap(leader.where, 'AVTransport', 'GetPositionInfo', ID), soap(leader.where, 'AVTransport', 'GetMediaInfo', ID),
        soap(self, 'RenderingControl', 'GetVolume', master), soap(self, 'RenderingControl', 'GetMute', master),
      ]);
      const partners = groups.flatMap((g) => g.members).filter((m) => m.uid !== about.uid && !m.hidden).map(({ uid, name }) => ({ id: uid, name })).sort((a, b) => a.name.localeCompare(b.name));
      const sources = [...favorites.map(({ id, name }) => ({ id, name })), ...(about.tv ? [{ id: 'tv', name: 'TV' }] : []), ...(about.lineIn ? [{ id: 'linein', name: 'Line in' }] : [])];
      const uri = xmlValue(media, 'CurrentURI') ?? '';
      const source = sourceOf(uri, xmlValue(media, 'NrTracks'));
      const playing = xmlValue(transport, 'CurrentTransportState');
      const station = RADIO.test(uri) ? xmlValue(xmlValue(media, 'CurrentURIMetaData') ?? '', 'dc:title') ?? '' : '';
      ctx.setDevices([{ nativeId: 'main', name: `${about.name} speaker`, kind: 'media', model: about.model, roomHint: about.name,
        caps: ['playback', 'skip', 'volume', 'mute', ...(sources.length ? ['source'] : []), ...(partners.length ? ['group'] : [])],
        meta: { music: true, sources, partners, extraKeys: about.tv ? BAR_KEYS : [] } }]);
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
      if (RADIO.test(f.uri) || /object\.item\.audioItem\.audioBroadcast/.test(f.about)) await start(where, f.uri, f.about);
      else {
        await soap(where, 'AVTransport', 'RemoveAllTracksFromQueue', ID);
        await soap(where, 'AVTransport', 'AddURIToQueue', { ...ID, EnqueuedURI: f.uri, EnqueuedURIMetaData: f.about, DesiredFirstTrackNumberEnqueued: 0, EnqueueAsNext: 0 });
        const uri = `x-rincon-queue:${uid}#0`;
        await start(where, uri);
        picked = { id, uri, tracks: xmlValue(await soap(where, 'AVTransport', 'GetMediaInfo', ID), 'NrTracks') };
      }
      return play(where);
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
      close: poll.close,
    };
  },
};
