process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { createApi } = await import('../server/core/api.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const open = [];
after(async () => { for (const c of open) await c(); });

async function home(type, fake, name, extra) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  open.push(async () => { await hub.stop(); fake.close(); });
  const api = createApi(hub, {});
  await hub.addConnection(type, { host: '127.0.0.1', port: fake.port, ...extra });
  const dev = () => hub.devices().find((d) => d.name === name);
  for (let n = 0; !dev()?.online && n < 300; n++) await new Promise((r) => { setTimeout(r, 20); });
  const call = (what, args, role = 'member') => api.call(`music.${what}`, { id: dev().id, ...args }, { id: 'm', name: 'Sam', role });
  const pick = async (path, name2, more) => (await call('browse', { path, ...more })).items.find((i) => i.name === name2);
  return { hub, dev, call, pick };
}
const names = (r) => r.items.map((i) => i.name);

test('HEOS: looks through the services, searches, and plays now, next or later', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { call, pick } = await home('heos', fake, 'Kitchen speaker', { email: 'alex@example.com', password: 'p&ss=1%' });
  const start = await call('browse', {});
  assert.deepEqual(names(start), ['Pandora', 'TuneIn', 'TIDAL', 'Favorites'], 'only what someone signed in to, and no inputs');
  assert.equal(start.note, '');

  const station = await pick(start.items[0].id, 'Miles Radio');
  assert.deepEqual([station.kind, station.play, station.queue, station.open], ['station', true, false, false]);
  await call('play', { item: station.id });
  assert.match(state.got.at(-1), /^browse\/play_stream\?pid=11&sid=1&mid=p%261&name=Miles Radio$/);

  const tidal = await call('browse', { path: start.items[2].id });
  assert.deepEqual(tidal.searchBy.map((s) => s.name), ['Artist', 'Track']);
  const album = tidal.items[0];
  assert.deepEqual([album.about, album.kind, album.open, album.queue], ['Audrey', 'album', true, true]);
  await call('play', { item: album.id, how: 'add' });
  assert.match(state.got.at(-1), /^browse\/add_to_queue\?pid=11&sid=10&cid=LIB%3D9&aid=3$/);
  const songs = await call('browse', { path: album.id });
  assert.deepEqual([songs.items.length, songs.more], [50, true]);
  const rest = await call('browse', { path: album.id, from: 50 });
  assert.deepEqual([names(rest)[0], rest.items.length, rest.more], ['Song 51', 10, false]);
  await call('play', { item: rest.items[0].id, how: 'next' });
  assert.match(state.got.at(-1), /cid=LIB%3D9&mid=m51&aid=2$/);

  const found = await call('browse', { path: start.items[2].id, search: { text: 'moon & river', by: '3' } });
  assert.deepEqual([names(found), state.searched.search, state.searched.scid], [['Moon & River'], 'moon & river', '3']);
  await call('play', { item: found.items[0].id, how: 'now' });
  assert.match(state.got.at(-1), /cid=SEARCHED_TRACKS-moon %26 river&mid=77&aid=1$/);
  state.refuse = 'browse/add_to_queue';
  await assert.rejects(call('play', { item: found.items[0].id }), /HEOS can’t play this one/);
  assert.match(state.got.at(-1), /cid=70&mid=77/, 'it also tries the album');
  state.refuse = '';

  await call('play', { item: (await pick(start.items[3].id, 'Dinner')).id });
  assert.match(state.got.at(-1), /play_preset\?pid=11&preset=2$/);
  await assert.rejects(call('browse', { path: 'nonsense' }), /Go back/);
  await assert.rejects(call('play', { item: '{"sid":"1\\r\\nheos://x"}' }), /Go back/);
});

test('HEOS: TuneIn is in the list whatever HEOS says about it, also without an account', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { call } = await home('heos', fake, 'Kitchen speaker');
  const list = async () => { const r = await call('browse', {}); return [names(r), r.note]; };
  let [there, note] = await list();
  assert.deepEqual(there, ['TuneIn', 'Favorites'], 'marked unavailable, and still there');
  assert.match(note, /more music services, add them in the HEOS app/);
  state.old = true;
  assert.deepEqual((await list())[0], ['TuneIn', 'Favorites'], 'a speaker that doesn’t know “refresh”');
  state.tuneIn = 'missing';
  [there] = await list();
  assert.deepEqual(there, ['TuneIn', 'Favorites'], 'left out, but it opens');
  await fake.close?.();
});

test('HEOS: TuneIn opens, shows long lists, plays stations from a list and from a search, and says why one doesn’t play', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { call, pick } = await home('heos', fake, 'Kitchen speaker', { email: 'alex@example.com', password: 'p&ss=1%' });
  const tunein = (await call('browse', {})).items.find((i) => i.name === 'TuneIn');
  const local = await pick(tunein.id, 'Local Radio');
  const stations = await call('browse', { path: local.id });
  assert.deepEqual([stations.items.length, stations.more], [50, true], 'the length isn’t known, so there may be more');
  const rest = await call('browse', { path: local.id, from: 50 });
  assert.deepEqual([rest.items.length, rest.more], [20, false]);
  await call('play', { item: stations.items[0].id });
  assert.equal(state.got.at(-1), 'browse/play_stream?pid=11&sid=3&cid=c%3a1%253D&mid=s1&name=Station 1', 'codes go back exactly as they came');
  await assert.rejects(call('play', { item: stations.items[1].id }), /certain countries/);
  const found = await call('browse', { path: tunein.id, search: { text: 'jazz', by: '4' } });
  await call('play', { item: found.items[0].id });
  assert.equal(state.got.at(-1), 'browse/play_stream?pid=11&sid=3&mid=s900&name=Jazz FM', 'a station that was searched for has no place');
  await call('play', { item: JSON.stringify({ sid: '3', type: 'station', mid: 's5&pid=33', name: 'x' }) });
  assert.match(state.got.at(-1), /mid=s5%26pid%3D33/, 'a screen can’t slip in something else');
});

test('HEOS: the queue, and a speaker nobody signed in on', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { call } = await home('heos', fake, 'Kitchen speaker');
  assert.match((await call('browse', {})).note, /HEOS email and password/);
  state.players[0].now = { type: 'song', song: 'One', mid: 'x', sid: 10, qid: 1 };
  const q = await call('queue', {});
  assert.deepEqual([names(q), q.now, q.more], [['One', 'Two & a half'], '1', false]);
  await call('change', { item: '2', name: 'Two & a half', what: 'play' });
  assert.equal(state.got.at(-1), 'player/play_queue?pid=11&qid=2');
  await assert.rejects(call('change', { item: '2', name: 'One', what: 'remove' }), /queue has changed/);
  await call('change', { item: '1', name: 'One', what: 'remove' });
  assert.equal(state.got.at(-1), 'player/remove_from_queue?pid=11&qid=1');
  await call('change', { what: 'clear' });
  assert.equal(state.got.at(-1), 'player/clear_queue?pid=11');
  await assert.rejects(call('change', { what: 'explode' }), /choose/);
});

test('HEOS: a group has the queue of its first speaker', async () => {
  const fake = await fakes.heos();
  fake.state.groups.push({ name: 'Group', gid: -22, players: [{ pid: 11, role: 'member' }, { pid: -22, role: 'leader' }] });
  const { call } = await home('heos', fake, 'Kitchen speaker');
  await call('change', { what: 'clear' });
  assert.equal(fake.state.got.at(-1), 'player/clear_queue?pid=-22');
});

test('Sonos: playlists, the music library and the queue', async () => {
  const fake = await fakes.sonos();
  const { state } = fake;
  const { call, pick } = await home('sonos', fake, 'Kitchen speaker');
  const start = await call('browse', {});
  assert.deepEqual(names(start), ['Favorites', 'Sonos playlists', 'Artists', 'Albums', 'Songs', 'Genres', 'Imported playlists']);
  assert.equal(start.note, '');
  assert.deepEqual((await call('browse', { path: 'FV:2' })).items.map((i) => [i.name, i.queue]), [['Jazz & Soul', false], ['Dinner', true]]);

  const list = await pick('SQ:', 'Road trip');
  state.actions.length = 0;
  await call('play', { item: list.id });
  assert.deepEqual(state.actions, ['K:AddURIToQueue', 'K:SetAVTransportURI', 'K:Seek', 'K:Play'], 'the songs that were lined up stay');
  assert.deepEqual([state.added[0], state.track], ['file:///jffs/settings/savedqueues.rsq#4', 5]);
  assert.match(state.added[1], /DIDL-Lite.*Road trip/);

  const songs = await call('browse', { path: 'A:TRACKS' });
  assert.deepEqual([songs.items.length, songs.more, songs.items[0].name, songs.items[0].about], [50, true, 'Song & 1', 'The Fakes']);
  state.actions.length = 0;
  await call('play', { item: songs.items[1].id, how: 'next' });
  assert.deepEqual([state.actions, state.place, state.next], [['K:AddURIToQueue'], '6', '1'], 'right after the song that is on');
  await call('play', { item: songs.items[1].id, how: 'add' });
  assert.deepEqual([state.place, state.next], ['0', '0'], 'at the end');
  assert.deepEqual(names(await call('browse', { search: { text: 'love & peace', by: 'A:TRACKS' } })), ['Song & 7']);
  const genre = await pick('A:GENRE', 'Jazz');
  assert.equal(genre.play, false);

  Object.assign(state, { songs: [3, 8], track: 2 });
  const q = await call('queue', {});
  assert.deepEqual([names(q), q.now], [['Song & 3', 'Song & 8'], 'Q:0/2']);
  await call('change', { item: 'Q:0/1', name: 'Song & 3', what: 'play' });
  assert.equal(state.track, 1);
  await assert.rejects(call('change', { item: 'Q:0/1', name: 'Other', what: 'remove' }), /queue has changed/);
  await call('change', { item: 'Q:0/2', name: 'Song & 8', what: 'remove' });
  assert.equal(state.removed, 'Q:0/2');
  await call('change', { what: 'clear' });
  assert.equal(state.actions.at(-1), 'K:RemoveAllTracksFromQueue');
  await assert.rejects(call('browse', { path: 'Q:1' }), /isn’t there/);
  await assert.rejects(call('play', { item: 'http://192.168.1.2/x.mp3' }), /isn’t there/, 'only what the speaker listed itself');
});

test('Sonos: signs in to a music service, looks through it and plays from it', async () => {
  const service = await fakes.sonosService();
  open.push(() => service.close());
  const fake = await fakes.sonos();
  const { state } = fake;
  state.services = service.list;
  const { hub, call } = await home('sonos', fake, 'Kitchen speaker');
  const start = await call('browse', {}, 'owner');
  assert.equal(names(start).at(-1), 'Add a music service');
  assert.ok(!names(await call('browse', {})).includes('Add a music service'), 'that is up to the owner');
  const add = await call('browse', { path: 'add' }, 'owner');
  assert.deepEqual(names(add), ['Pandora'], 'only what allows it');
  const path = add.items[0].id;
  await assert.rejects(call('browse', { path }), /owner of this home has to sign in to Pandora/);

  const first = await call('browse', { path }, 'owner');
  assert.deepEqual(first.signIn, { url: 'https://music.example/link?code=AB&x=1', code: 'AB12' });
  assert.deepEqual((await call('browse', { path }, 'owner')).signIn, first.signIn, 'the same page while someone is busy signing in');
  service.state.signedIn = true;
  const root = await call('browse', { path }, 'owner');
  assert.deepEqual(root.items.map((i) => [i.name, i.about, i.kind, i.open, i.play, i.queue]), [['Miles Radio', '', 'station', false, true, false], ['Blue Hours', 'Nora', 'album', true, true, true]]);
  assert.deepEqual([root.signIn, root.signOut, root.searchBy.map((k) => k.name)], [undefined, true, ['Songs', 'Albums']]);
  assert.equal(service.state.got.at(-1)[3], 'one');
  assert.equal(hub.data.connections[0].config.services[236].token, 'one', 'remembered for next time');
  assert.ok(!JSON.stringify(hub.snapshot()).includes('"services":{'), 'and never sent to a screen');
  assert.deepEqual(names(await call('browse', {})).slice(0, 2), ['Pandora', 'Favorites'], 'from then on for everyone');

  await call('play', { item: root.items[0].id });
  assert.match(state.uri.K, /^x-sonosapi-radio:ST%3a0%3a7\?sid=236&amp;flags=8300$/);
  assert.match(state.data.K, /SA_RINCON60423_X_#Svc60423-0-Token/);
  const songs = await call('browse', { path: root.items[1].id });
  assert.deepEqual([songs.items.length, songs.more, songs.items[0].name, songs.items[0].about], [50, true, 'Song & 1', 'Oak & Ember']);
  assert.equal((await call('browse', { path: root.items[1].id, from: 50 })).more, false);
  await call('play', { item: songs.items[0].id, how: 'add' });
  assert.match(state.added[0], /^x-sonos-http:track%3a1\.flac\?sid=236/);
  await call('play', { item: root.items[1].id, how: 'next' });
  assert.match(state.added[0], /^x-rincon-cpcontainer:1004206calbum%3a9\?sid=236/);
  assert.deepEqual(names(await call('browse', { path, search: { text: 'moon', by: 'find:track' } })), ['Song & moon']);

  Object.assign(service.state, { token: 'two', renew: true });
  assert.equal((await call('browse', { path })).items.length, 2, 'a renewed token is used right away');
  assert.equal(hub.data.connections[0].config.services[236].token, 'two');
  Object.assign(service.state, { token: 'three', renew: false });
  await assert.rejects(call('browse', { path }), /sign in to Pandora again/);
  assert.ok((await call('browse', { path }, 'owner')).signIn);
  await call('browse', { path }, 'owner');
  await assert.rejects(call('signOut', { path }), /Only the owner/);
  await call('signOut', { path }, 'owner');
  assert.equal(hub.data.connections[0].config.services[236], undefined);
  await assert.rejects(call('play', { item: '{"s":"999","i":"x","t":"track","n":"x","m":""}' }), /isn’t there/);
});
