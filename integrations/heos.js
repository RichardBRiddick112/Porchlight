/*
Denon HEOS
Version 1.1.3

For Denon and Marantz speakers, soundbars, amplifiers and receivers with HEOS built in, such as the Denon Home speakers.

## How to connect
1. Set the speakers up in the HEOS app first.
2. Choose “HEOS speakers” if it was found, or type the address of one of them. In the HEOS app, it’s in the settings of that speaker, under Network.
3. For your HEOS favorites and music services, also type the email and password of your HEOS account. Leave them empty if you don’t need that.
4. Choose Connect. This one connection brings in all your HEOS speakers.

## Music
- Everything under Favorites in the HEOS app shows up under Music here. Add a favorite there, and it’s here right away.
- Open the speaker’s page to look through the services in your HEOS account, such as Pandora, TuneIn or TIDAL, and to search in them. A song, album or playlist can play right away, play next, or go at the end of the queue. A station can only play right away.
- “Queue” shows what’s lined up. Tap a song to play or remove it.
- Some TuneIn stations only play in certain countries, or only in TuneIn’s own app. HEOS then says it can’t play them.
- You add a service in the HEOS app. Spotify can’t be browsed from here, because it only works from its own app. Play, pause and skip do work with it.
- The inputs of each speaker are in the same list, such as AUX, HDMI or TV audio.
- Activities, scenes and automations can start a favorite or an input too.

## Playing together
- Open a speaker and choose “Speakers” to play the same thing in several rooms.
- Each speaker keeps its own volume.
- The first speaker of a group decides what plays. Take that one out, and the music goes on there and stops on the others.

## Good to know
- If you have a Denon or Marantz receiver, also add it as “Denon or Marantz receiver”. That one switches it on, chooses its HDMI inputs and has zones 2 and 3. This one is for the music it plays through HEOS. If you don’t need both, hide one in its settings.
- Play, pause, skip and volume work with whatever is playing.
- Speakers with their volume set to “Fixed” in the HEOS app have no volume here.
- Your HEOS password is only sent to your own speakers. They don’t encrypt it on the way, so use one you don’t use elsewhere.
- A speaker that’s unplugged stays in the list. After 30 days without it, it’s taken out.
- This was tested against simulated speakers, not real ones.

## Version history
- 1.1.3 (2026-12-29): TuneIn is in the list too when HEOS says it’s unavailable, because it works without an account. Services you add or remove in the HEOS app show up right away.
- 1.1.2 (2026-12-29): The steps follow the new music page, where the list is on the page itself.
- 1.1.1 (2026-12-29): TuneIn: opens the way HEOS wants it, plays stations found by searching, and shows long lists in full. When a service can’t open or play something, the message says why.
- 1.1.0 (2026-12-26): Browse and search the music services, and see and change the queue.
- 1.0.0 (2026-12-24): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 1255;
const INPUTS = 1027;
const FAVORITES = 1028;
const TUNEIN = 3;
const FORGET_AFTER = 30 * 24 * 3600_000;
const NO_PASSWORD = [6, 8, 10]; // error numbers for a wrong name or password, or not being signed in

const quote = (v) => String(v).replace(/[%&=]/g, (c) => ({ '%': '%25', '&': '%26', '=': '%3D' })[c]);
// The speakers only write these three characters in code, also in names.
const unquote = (v) => String(v ?? '').replace(/%(25|26|3D)/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
// HEOS wants its own codes for places and songs back exactly as it wrote them. Only what could start a new part of the command is still written in code.
class Exact { constructor(text) { this.text = String(text); } toString() { return this.text.replace(/[&=]/g, quote); } }
const readMessage = (text) => Object.fromEntries(String(text ?? '').split('&').map((p) => { const [k, ...v] = p.split('='); return [k, unquote(v.join('='))]; }));

/** One lasting connection. Commands go one at a time, and news from the speakers can arrive in between. */
function open({ host, port }, onEvent, wait = 5000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port: port ?? PORT });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), wait);
    let buffer = '';
    let queue = Promise.resolve();
    let waiting = null;
    socket.setEncoding('utf8');
    socket.once('error', reject);
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); waiting?.fail(new Error('Connection lost')); reject(new Error('Connection lost')); r(); }); });
    socket.on('data', (chunk) => {
      const lines = (buffer + chunk).split('\r\n');
      buffer = lines.pop();
      if (buffer.length > 4_000_000) socket.destroy();
      for (const line of lines) {
        let answer;
        try { answer = JSON.parse(line); } catch { continue; }
        const { command = '', result, message } = answer.heos ?? {};
        const about = readMessage(message);
        if (command.startsWith('event/')) onEvent(command.slice(6), about);
        else if (command === waiting?.command) {
          if ('command under process' in about) waiting.more();
          else if (result === 'fail') waiting.fail(Object.assign(new Error(`HEOS error ${about.eid}: ${about.text}`), { eid: Number(about.eid) }));
          else waiting.good({ about, list: answer.payload });
        }
      }
    });
    const send = (command, set) => new Promise((good, fail) => {
      if (socket.destroyed) { fail(new Error('Connection lost')); return; }
      // An answer that comes too late would be taken for the next one, so then it's better to start over.
      const late = () => socket.destroy();
      let slow = setTimeout(late, wait);
      const end = (fn) => (v) => { clearTimeout(slow); waiting = null; fn(v); };
      waiting = { command, good: end(good), fail: end(fail), more() { clearTimeout(slow); slow = setTimeout(late, 20_000); } };
      const query = Object.entries(set).map(([k, v]) => `${k}=${v instanceof Exact ? v : quote(v)}`).join('&');
      socket.write(`heos://${command}${query && `?${query}`}\r\n`);
    });
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.on('error', () => {});
      resolve({
        done, close: () => socket.destroy(),
        ask(command, set = {}) {
          const answer = queue.then(() => send(command, set));
          queue = answer.catch(() => {});
          return answer;
        },
      });
    });
  });
}

const signIn = (link, { email, password }) => link.ask('system/sign_in', { un: email, pw: password });
const PAGE = 50;
const LOOK_FOR = 2 * 60_000; // how long the connection for browsing stays open after the last look
const SOURCES = ['music_service', 'heos_service', 'heos_server', 'dlna_server'];
const KINDS = { song: 'song', station: 'station', artist: 'artist', album: 'album', playlist: 'playlist' };
const GONE = 'HEOS couldn’t open that. Go back and try again.';
/** Why a service didn't do it, for the errors where something can be done about it. */
const why = (eid, otherwise) => ({
  4: 'The service has nothing there right now. Try something else, or try again later.',
  5: 'The service isn’t answering HEOS right now. Try again in a few minutes.',
  8: 'Sign in first: type your HEOS email and password in this speaker’s settings.',
  12: 'The service isn’t answering HEOS right now. Try again in a few minutes.',
  13: 'HEOS is still busy with the last thing you chose. Try again in a moment.',
  14: 'HEOS can’t play this one. Some stations only play in certain countries, or only in the service’s own app. Try another one.',
  16: 'HEOS is still busy with the last thing you chose. Try again in a moment.',
}[eid] ?? otherwise);
const CHANGED = 'The queue has changed in the meantime. Look again and try once more.';
/** Where an item is, in a text the screen hands back. */
function readSpot(text) {
  let spot = null;
  try { spot = JSON.parse(text); } catch { /* handled below */ }
  if (!/^-?\d+$/.test(spot?.sid ?? '')) throw new UserError(GONE);
  return Object.fromEntries(['sid', 'cid', 'mid', 'type', 'name', 'album', 'preset'].filter((k) => spot[k] != null).map((k) => [k, String(spot[k]).replace(/[\r\n]/g, ' ')]));
}

const idOf = (p) => String(p.serial || p.pid);

async function check(config, wait) {
  const link = await open(config, () => {}, wait);
  try {
    const { list } = await link.ask('player/get_players');
    if (!list?.length) throw new UserError('No HEOS speakers are set up there yet. Set them up in the HEOS app first.');
    if (config.email) {
      await signIn(link, config).catch((e) => {
        throw new UserError(NO_PASSWORD.includes(e.eid) ? 'That HEOS email or password didn’t work. Check it in the HEOS app, or leave both empty.' : 'The speakers couldn’t sign in to your HEOS account right now. Try again, or leave the email and password empty.');
      });
    }
    // One connection covers every speaker in the home, so it's always the same one, whichever speaker answers.
    return { uid: 'heos', name: 'HEOS speakers' };
  } finally { link.close(); }
}

export default {
  type: 'heos', name: 'Denon HEOS', category: 'media', ports: [PORT],
  blurb: 'Denon and Marantz speakers with HEOS, with your favorites, playing in one room or together.',
  fields: [
    { key: 'host', label: 'Address of one speaker', type: 'address', required: true },
    { key: 'email', label: 'HEOS account email', type: 'email', help: 'Needed for your HEOS favorites and music services.' },
    { key: 'password', label: 'HEOS account password', type: 'password' },
  ],

  async probe({ host, port }) { return { ...await check({ host, port }, 2500), config: { host } }; },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, email: String(input.email ?? '').trim(), password: String(input.password ?? '') };
    if (Boolean(config.email) !== Boolean(config.password)) throw new UserError('Type both the email and the password of your HEOS account, or leave both empty.');
    try { return { ...await check(config), config }; } catch (e) {
      throw e instanceof UserError ? e : new UserError('No HEOS speaker answered at that address. Check that it’s switched on and set up in the HEOS app.');
    }
  },

  connect(ctx) {
    let players = []; // the ones that are there now, as the speakers describe them
    let groups = [];
    let favorites = [];
    let inputs = {};
    const known = { ...ctx.config.speakers }; // also the ones that are unplugged, so they keep their room
    const picked = {}; // the favorite someone chose here, for services that don't say which station is on
    const timers = {};
    let link;
    const soon = (what, job) => { clearTimeout(timers[what]); timers[what] = setTimeout(() => job().catch((e) => ctx.log(e.message)), 300); };
    const byId = (id) => players.find((p) => idOf(p) === id);
    const groupOf = (pid) => groups.find((g) => g.players.some((m) => m.pid === pid));
    const leaderOf = (g) => g.players.find((m) => m.role === 'leader')?.pid ?? g.gid;
    const members = (g) => [leaderOf(g), ...g.players.map((m) => m.pid).filter((pid) => pid !== leaderOf(g))];

    const show = () => {
      ctx.setDevices(Object.entries(known).map(([id, { name, model, fixed }]) => {
        const partners = Object.entries(known).filter(([other]) => other !== id && byId(other)).map(([other, p]) => ({ id: other, name: p.name })).sort((a, b) => a.name.localeCompare(b.name));
        const sources = [...favorites.map((f) => ({ id: f.id, name: f.name })), ...(inputs[id] ?? [])];
        return { nativeId: id, name: /speaker|soundbar|receiver|heos/i.test(name) ? name : `${name} speaker`, kind: 'media', model, roomHint: name,
          caps: ['playback', 'skip', ...(fixed ? [] : ['volume', 'mute']), ...(sources.length ? ['source'] : []), ...(partners.length ? ['group'] : [])], meta: { music: true, browse: true, sources, partners } };
      }));
      for (const id of Object.keys(known)) ctx.setOnline(id, Boolean(byId(id)));
      for (const p of players) ctx.setState(idOf(p), { with: (groupOf(p.pid)?.players ?? []).filter((m) => m.pid !== p.pid).map((m) => players.find((x) => x.pid === m.pid)).filter(Boolean).map(idOf) });
    };
    const readPlaying = async (p) => {
      const { list: now = {} } = await link.ask('player/get_now_playing_media', { pid: p.pid });
      const id = idOf(p);
      const mid = unquote(now.mid);
      let source = mid.startsWith('inputs/') ? mid : favorites.find((f) => f.mid && f.mid === mid)?.id ?? null;
      const last = picked[id];
      if (!source && last) {
        if (Date.now() - last.at < 10_000) last.sid = now.sid;
        if (now.sid === last.sid && now.type === 'station') source = last.id; else delete picked[id];
      }
      const [song, station] = [unquote(now.song), unquote(now.station)];
      const input = mid.startsWith('inputs/') && inputs[id]?.find((i) => i.id === mid)?.name;
      ctx.setState(id, { title: input || song || station, artist: input ? '' : unquote(now.artist) || (song ? station : ''), source });
    };
    const playback = (state) => ({ play: 'playing', pause: 'paused' })[state] ?? 'idle';
    const readPlayer = async (p) => {
      const ask = async (what) => (await link.ask(`player/get_${what}`, { pid: p.pid })).about;
      ctx.setState(idOf(p), { playback: playback((await ask('play_state')).state) });
      if (Number(p.lineout) !== 2) ctx.setState(idOf(p), { volume: Math.round(Number((await ask('volume')).level)), muted: (await ask('mute')).state === 'on' });
      await readPlaying(p);
    };
    const readGroups = async () => { groups = (await link.ask('group/get_groups')).list ?? []; show(); };
    const readFavorites = async () => {
      const { list } = await link.ask('browse/browse', { sid: FAVORITES }).catch((e) => { if (e.eid) return { list: [] }; throw e; }); // nobody is signed in
      favorites = (list ?? []).map((f, i) => ({ id: `fav:${f.mid || f.cid || f.name}`, name: unquote(f.name), mid: unquote(f.mid), preset: i + 1 }));
    };
    const readInputs = async () => {
      const browse = async (sid) => (await link.ask('browse/browse', { sid }).catch((e) => { if (e.eid) return { list: [] }; throw e; })).list ?? [];
      const found = {};
      for (const { sid } of await browse(INPUTS)) {
        const p = players.find((x) => String(x.pid) === String(sid));
        if (p) found[idOf(p)] = (await browse(sid)).filter((i) => i.mid).map((i) => ({ id: unquote(i.mid), name: unquote(i.name).replace(`${unquote(p.name)} - `, '') }));
      }
      inputs = found;
    };
    const readAll = async () => {
      players = (await link.ask('player/get_players')).list ?? [];
      const now = Date.now();
      const before = JSON.stringify(known);
      for (const p of players) {
        const old = known[idOf(p)];
        known[idOf(p)] = { name: unquote(p.name), model: unquote(p.model), fixed: Number(p.lineout) === 2, seen: old && now - old.seen < 24 * 3600_000 ? old.seen : now };
      }
      for (const [id, k] of Object.entries(known)) if (!byId(id) && now - k.seen > FORGET_AFTER) delete known[id];
      if (JSON.stringify(known) !== before) ctx.saveConfig({ speakers: { ...known } });
      await readFavorites();
      await readInputs();
      await readGroups();
      for (const p of players) await readPlayer(p);
    };

    const onEvent = (what, about) => {
      const p = players.find((x) => String(x.pid) === about.pid);
      if (what === 'players_changed') soon('all', readAll);
      else if (what === 'groups_changed') soon('groups', readGroups);
      else if (what === 'sources_changed' || what === 'user_changed') soon('favorites', async () => { await readFavorites(); show(); });
      else if (!p) return;
      else if (what === 'player_state_changed') ctx.setState(idOf(p), { playback: playback(about.state) });
      else if (what === 'player_volume_changed') ctx.setState(idOf(p), { volume: Math.round(Number(about.level)), muted: about.mute === 'on' });
      else if (what === 'player_now_playing_changed') soon(`playing-${about.pid}`, () => readPlaying(p));
    };
    const keep = keepLink(ctx, async () => {
      const l = await open(ctx.config, onEvent);
      link = l;
      try {
        // A wrong password only costs the favorites, not the speakers.
        if (ctx.config.email) await signIn(l, ctx.config).catch((e) => { if (!e.eid) throw e; ctx.log('HEOS account: error', e.eid); });
        await l.ask('system/register_for_change_events', { enable: 'on' });
        await readAll();
      } catch (e) { l.close(); throw e; }
      const beat = setInterval(() => l.ask('system/heart_beat').catch(() => {}), 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });

    /** Puts exactly these speakers together with one of them, without disturbing groups they weren't in. */
    const together = async (l, p, wanted) => {
      groups = (await l.ask('group/get_groups')).list ?? [];
      const setGroup = (pids) => l.ask('group/set_group', { pid: pids.join(',') });
      const all = [p.pid, ...wanted.map((id) => { const x = byId(id); if (!x) throw new UserError('That speaker isn’t responding right now.'); return x.pid; })];
      const own = groupOf(p.pid);
      const stays = own && all.includes(leaderOf(own));
      // Speakers leave the group they're in before they join another.
      for (const g of groups) {
        if (g === own && stays) continue;
        const rest = members(g).filter((pid) => !all.includes(pid));
        if (rest.length === g.players.length) continue;
        if (rest.length && rest[0] !== leaderOf(g)) await setGroup([leaderOf(g)]); // a group can't go on without its first speaker
        await setGroup(rest.length ? rest : [leaderOf(g)]);
      }
      const first = stays ? leaderOf(own) : p.pid;
      if (own && stays ? own.players.length !== all.length || all.some((pid) => !members(own).includes(pid)) : all.length > 1) await setGroup([first, ...all.filter((pid) => pid !== first)]);
    };
    // Services can take many seconds to answer. A connection of its own keeps the volume and the buttons quick meanwhile.
    let looking = null;
    let idle;
    const look = () => {
      clearTimeout(idle);
      idle = setTimeout(() => looking?.then((l) => l.close(), () => {}), LOOK_FOR);
      if (looking) return looking;
      const mine = open(ctx.config, () => {}, 10_000).then(async (l) => {
        l.done.then(() => { if (looking === mine) looking = null; });
        if (ctx.config.email) await signIn(l, ctx.config).catch((e) => { if (!e.eid) throw e; });
        return l;
      });
      looking = mine;
      mine.catch(() => { if (looking === mine) looking = null; });
      return mine;
    };
    const leadOf = (id) => {
      const p = byId(id);
      if (!p) throw new UserError('That speaker isn’t responding right now.');
      const group = groupOf(p.pid);
      return group ? leaderOf(group) : p.pid;
    };
    const searchable = new Map(); // service -> what it can search for
    const searchBy = async (l, sid) => {
      if (!searchable.has(sid)) {
        const { list } = await l.ask('browse/get_search_criteria', { sid }).catch((e) => { if (e.eid) return { list: [] }; throw e; });
        searchable.set(sid, (list ?? []).map((c) => ({ id: String(c.scid), name: unquote(c.name), cid: c.cid ? String(c.cid) : 'SEARCHED_TRACKS-' })));
      }
      return searchable.get(sid);
    };
    /** Everything someone signed in to, and what's on the speakers themselves. */
    let tuneIn = false; // whether it opens, for when it isn't on the list
    const services = async (l) => {
      // HEOS remembers this list, so what was changed in its own app only shows up when it's asked to look again.
      const list = (await l.ask('browse/get_music_sources', { refresh: 'on' }).catch((e) => { if (!e.eid) throw e; return l.ask('browse/get_music_sources'); })).list ?? [];
      // TuneIn works without an account, and then HEOS can call it unavailable, or leave it out. Whether it opens is what counts.
      if (!list.some((x) => Number(x.sid) === TUNEIN)) {
        tuneIn ||= await l.ask('browse/browse', { sid: TUNEIN }).then(() => true, (e) => { if (!e.eid) throw e; return false; });
        if (tuneIn) list.push({ name: 'TuneIn', type: 'music_service', sid: TUNEIN });
      }
      const there = list.filter((x) => (x.available === 'true' || Number(x.sid) === TUNEIN) && Number(x.sid) !== INPUTS);
      there.sort((a, b) => (a.type !== 'music_service') - (b.type !== 'music_service'));
      const others = there.some((x) => x.type === 'music_service' && Number(x.sid) !== TUNEIN);
      return {
        items: there.map((x) => ({ id: JSON.stringify({ sid: String(x.sid) }), name: unquote(x.name), kind: x.type === 'music_service' ? 'service' : 'folder', open: true, ...(Number(x.sid) === FAVORITES && { favorites: true }) })), more: false,
        note: !others ? 'For more music services, add them in the HEOS app, and type your HEOS email and password in this speaker’s settings.'
          : there.some((x) => Number(x.sid) === TUNEIN) ? '' : 'HEOS doesn’t offer TuneIn on this speaker right now. Check in the HEOS app whether TuneIn is under Music there.',
      };
    };
    const line = (x, at, n, song) => {
      const [type, sid] = [x.type, String(x.sid ?? at.sid)];
      const open = x.container === 'yes' || SOURCES.includes(type);
      const play = x.playable === 'yes';
      // What something is in is needed to play it. After a search, that's the list of songs that were found, and nothing for a station.
      const inside = !song ? at.cid : type === 'song' ? song : undefined;
      const spot = { sid, cid: x.cid != null ? String(x.cid) : open ? undefined : inside, mid: x.mid != null ? String(x.mid) : undefined, type, name: unquote(x.name), album: x.album_id != null ? String(x.album_id) : undefined, preset: Number(at.sid) === FAVORITES ? n + 1 : undefined };
      return { id: JSON.stringify(spot), name: spot.name, about: [unquote(x.artist), type === 'song' ? unquote(x.album) : ''].filter(Boolean).join(', '), kind: KINDS[type] ?? 'folder', open, play, queue: play && type !== 'station' };
    };
    const songAt = async (l, pid, { id, name }) => {
      const n = Number(id);
      if (!Number.isInteger(n) || n < 1) throw new UserError(CHANGED);
      const { list } = await l.ask('player/get_queue', { pid, range: `${n - 1},${n - 1}` });
      const song = (list ?? []).find((x) => Number(x.qid) === n);
      if (!song || unquote(song.song) !== name) throw new UserError(CHANGED);
      return n;
    };
    const said = (text) => (e) => { throw e.eid ? new UserError(text) : e; };
    const service = (text) => (e) => { if (e.eid) ctx.log(e.message); throw e.eid ? new UserError(why(e.eid, text)) : e; };
    return {
      async command(id, set) {
        const l = await keep.need();
        const p = byId(id);
        if (!p) throw new Error('Not there');
        const { pid } = p;
        if (set.with) await together(l, p, set.with).catch(said('The speakers couldn’t be put together. Try it in the HEOS app.')).finally(() => soon('groups', readGroups));
        if (set.source) {
          // Everyone in a group hears what the first speaker plays.
          const group = groupOf(pid);
          const lead = group ? leaderOf(group) : pid;
          const favorite = favorites.find((f) => f.id === set.source);
          if (favorite) picked[id] = { id: favorite.id, at: Date.now() };
          await (favorite ? l.ask('browse/play_preset', { pid: lead, preset: favorite.preset }) : l.ask('browse/play_input', { pid: lead, ...(lead === pid ? {} : { spid: pid }), input: set.source }))
            .catch(said('HEOS couldn’t play that. Try it in the HEOS app, to see what’s wrong.'));
        }
        if ('volume' in set) await l.ask('player/set_volume', { pid, level: set.volume });
        if ('muted' in set) await l.ask('player/set_mute', { pid, state: set.muted ? 'on' : 'off' });
        if (set.playback === 'next' || set.playback === 'previous') await l.ask(`player/play_${set.playback}`, { pid }).catch(said("The speaker can't do that with what's playing."));
        if (set.playback === 'play') await l.ask('player/set_play_state', { pid, state: 'play' }).catch(said('Nothing is queued up. Choose something under Music, or start it in the HEOS app.'));
        // Some radio stations and inputs can't be paused, only stopped.
        if (set.playback === 'pause') await l.ask('player/set_play_state', { pid, state: 'pause' }).catch((e) => { if (e.eid) return l.ask('player/set_play_state', { pid, state: 'stop' }); throw e; }).catch(said("The speaker can't do that with what's playing."));
      },
      async browse(_, { path, search, from }) {
        const l = await look();
        if (!path) return services(l).catch(said(GONE));
        const at = readSpot(path);
        const by = at.cid === undefined ? await searchBy(l, at.sid) : [];
        const kind = search && (by.find((c) => c.id === search.by) ?? by[0]);
        if (search && !kind) throw new UserError('There’s nothing to search here.');
        // Denon only promises parts for favorites, folders and searches. A service's own first page is asked for as a whole, and in parts only if that wasn't everything.
        const parts = Boolean(kind) || at.cid !== undefined || Number(at.sid) === FAVORITES;
        const range = parts || from ? { range: `${from},${from + PAGE - 1}` } : {};
        const { about, list } = await (kind ? l.ask('browse/search', { sid: at.sid, search: search.text, scid: kind.id, ...range }) : l.ask('browse/browse', { sid: at.sid, ...(at.cid === undefined ? {} : { cid: new Exact(at.cid) }), ...range }))
          .catch((e) => {
            if (from && [2, 4, 9].includes(e.eid)) return { about: {}, list: [] }; // past the end of a list without a known length
            return service(kind ? 'HEOS couldn’t search there right now. Try again in a moment.' : GONE)(e);
          });
        const items = (list ?? []).map((x, i) => line(x, at, from + i, kind && `${kind.cid}${quote(search.text)}`));
        // TuneIn often doesn't know how long a list is. It then says 0, and there can be more after every full page.
        const count = Number(about.count);
        return { items, more: items.length > 0 && (count ? from + items.length < count : parts && items.length === PAGE), searchBy: by.map(({ id, name }) => ({ id, name })) };
      },
      async playItem(id, { id: text, how }) {
        const at = readSpot(text);
        const pid = leadOf(id);
        const l = await look();
        const wrong = service('HEOS couldn’t play that. Try it in the HEOS app, to see what’s wrong.');
        const exact = (v) => new Exact(v ?? '');
        if (Number(at.sid) === FAVORITES && at.preset) await l.ask('browse/play_preset', { pid, preset: at.preset }).catch(wrong);
        else if (at.type === 'station') await l.ask('browse/play_stream', { pid, sid: at.sid, ...(at.cid === undefined ? {} : { cid: exact(at.cid) }), mid: exact(at.mid), name: at.name ?? '' }).catch(wrong);
        else {
          const add = (cid) => l.ask('browse/add_to_queue', { pid, sid: at.sid, cid: exact(cid), ...(at.mid === undefined ? {} : { mid: exact(at.mid) }), aid: { now: 1, next: 2, add: 3 }[how] });
          // Some services only know a song that was searched for by its album.
          await add(at.cid ?? at.album ?? '').catch((e) => { if (e.eid && at.album && at.cid && at.cid !== at.album) return add(at.album); throw e; }).catch(wrong);
        }
      },
      async queue(id, { from }) {
        const l = await look();
        const pid = leadOf(id);
        const { about, list } = await l.ask('player/get_queue', { pid, range: `${from},${from + PAGE - 1}` }).catch(said(GONE));
        const { list: now = {} } = await l.ask('player/get_now_playing_media', { pid }).catch(said(GONE));
        const items = (list ?? []).map((x) => ({ id: String(x.qid), name: unquote(x.song), about: unquote(x.artist), kind: 'song' }));
        return { items, more: items.length > 0 && from + items.length < Number(about.count), now: now.type === 'song' && now.qid != null ? String(now.qid) : null };
      },
      async changeQueue(id, song) {
        const l = await look();
        const pid = leadOf(id);
        const wrong = said('HEOS couldn’t change the queue. Try it in the HEOS app.');
        if (song.what === 'clear') { await l.ask('player/clear_queue', { pid }).catch(wrong); return; }
        const qid = await songAt(l, pid, song).catch(wrong);
        await l.ask(song.what === 'play' ? 'player/play_queue' : 'player/remove_from_queue', { pid, qid }).catch(wrong);
      },
      close() { clearTimeout(idle); looking?.then((l) => l.close(), () => {}); for (const t of Object.values(timers)) clearTimeout(t); keep.close(); link?.close(); },
    };
  },
};
