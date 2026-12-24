process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 20); });
  }
}
async function home(type, fake, extra = {}) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  hub.automations.stopped = false;
  open.push(async () => { await hub.stop(); fake.close(); });
  const conn = await hub.addConnection(type, { host, port: fake.port, ...extra });
  const dev = (name) => hub.devices().find((d) => d.name === name);
  await until(() => hub.runtime.get(conn.id).status === 'ok' && hub.devices().length, `${type} to connect`);
  return { hub, conn, dev, go: (name, set) => hub.command(dev(name).id, set) };
}
const names = (list) => list.map((x) => x.name);

test('Sonos: favorites, the TV, and buttons of a soundbar', async () => {
  const fake = await fakes.sonos();
  const { state } = fake;
  const { dev, go } = await home('sonos', fake);
  const bar = () => dev('Kitchen speaker');
  assert.deepEqual(names(bar().meta.sources), ['Jazz & Soul', 'Dinner', 'TV'], 'no line-in, and nothing that is only a page in the app');
  assert.deepEqual(names(bar().meta.partners), ['Den', 'Office'], 'a stereo pair counts once');

  await go('Kitchen speaker', { source: 'fav:FV:2/3' });
  assert.equal(state.uri.K, 'x-sonosapi-stream:s1?sid=254&amp;flags=32');
  assert.match(state.data.K, /audioBroadcast/);
  await until(() => bar().state.title === 'So What', 'the song on the radio');
  assert.deepEqual([bar().state.artist, bar().state.source, bar().state.playback], ['Miles Davis', 'fav:FV:2/3', 'playing']);

  state.actions.length = 0;
  await go('Kitchen speaker', { source: 'fav:FV:2/7' });
  assert.deepEqual(state.actions, ['K:RemoveAllTracksFromQueue', 'K:AddURIToQueue', 'K:SetAVTransportURI', 'K:Play']);
  assert.equal(state.added[0], 'x-rincon-cpcontainer:1006');
  assert.equal(state.uri.K, 'x-rincon-queue:RINCON_1#0');
  await until(() => bar().state.title === 'Rock & Roll', 'the playlist');
  assert.equal(bar().state.source, 'fav:FV:2/7', 'it still knows which favorite this is');

  await go('Kitchen speaker', { source: 'tv' });
  await until(() => bar().state.title === 'TV', 'the TV');
  await go('Kitchen speaker', { key: 'night:1' });
  await go('Kitchen speaker', { key: 'speech:0' });
  assert.deepEqual([state.uri.K, state.eq], ['x-sonos-htastream:RINCON_1:spdif', { NightMode: '1', DialogLevel: '0' }]);
  state.refuse = 'Pause';
  await go('Kitchen speaker', { playback: 'pause' });
  assert.equal(state.state, 'STOPPED', 'what cannot be paused is stopped');
  state.refuse = 'AddURIToQueue';
  await assert.rejects(go('Kitchen speaker', { source: 'fav:FV:2/7' }), /Sonos couldn’t play that/);
});

test('Sonos: speakers join and leave, and the music stays where you are', async () => {
  const fake = await fakes.sonos();
  const { state } = fake;
  const { dev, go } = await home('sonos', fake, { port: fake.den });
  const den = () => dev('Den speaker');
  assert.deepEqual(names(den().meta.sources), ['Jazz & Soul', 'Dinner', 'Line in']);
  await go('Den speaker', { with: ['RINCON_1', 'RINCON_O'] });
  assert.deepEqual(state.groups.find((g) => g.includes('D')), ['D', 'K', 'O']);
  await until(() => den().state.with.length === 2, 'both to join');
  await go('Den speaker', { with: ['RINCON_O'] });
  assert.deepEqual(state.groups.find((g) => g.includes('D')), ['D', 'O']);
  await assert.rejects(go('Den speaker', { with: ['nobody'] }), /isn’t there any more/);

  // Now it follows the kitchen, so the kitchen gets the music.
  state.groups = [['K', 'D'], ['O']];
  await go('Den speaker', { volume: 21 });
  await until(() => den().state.with[0] === 'RINCON_1', 'the new group');
  state.actions.length = 0;
  await go('Den speaker', { source: 'fav:FV:2/3' });
  assert.deepEqual(state.actions, ['K:SetAVTransportURI', 'K:Play']);
  state.actions.length = 0;
  await go('Den speaker', { source: 'linein' });
  assert.deepEqual(state.actions, ['D:BecomeCoordinatorOfStandaloneGroup', 'D:SetAVTransportURI', 'D:Play']);
  assert.equal(state.uri.D, 'x-rincon-stream:RINCON_D');

  // The one that leads goes, and the rest plays on.
  state.groups = [['K', 'D'], ['O']];
  await go('Den speaker', { with: ['RINCON_O'] });
  assert.deepEqual(state.groups.map((g) => g.join()).sort(), ['D,O', 'K']);
});

test('HEOS: every speaker from one connection, news, and no account', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { hub, conn, dev, go } = await home('heos', fake);
  assert.deepEqual(names(hub.devices()).sort(), ['Den & Bar speaker', 'Kitchen speaker', 'Rack speaker']);
  assert.deepEqual(names(dev('Den & Bar speaker').meta.sources), ['HDMI ARC', 'AUX In'], 'inputs work without an account');
  assert.ok(!dev('Kitchen speaker').caps.includes('source'));
  assert.ok(!dev('Rack speaker').caps.includes('volume'), 'its volume is fixed');
  await until(() => dev('Rack speaker').state.playback === 'idle', 'the last speaker');

  await go('Kitchen speaker', { volume: 35 });
  await go('Kitchen speaker', { muted: true });
  await go('Kitchen speaker', { playback: 'play' });
  await go('Kitchen speaker', { playback: 'next' });
  await go('Den & Bar speaker', { source: 'inputs/hdmi_arc_1' });
  await until(() => dev('Den & Bar speaker').state.title === 'HDMI ARC', 'the input');
  await go('Den & Bar speaker', { playback: 'pause' });
  assert.deepEqual(state.got, ['player/set_volume?pid=11&level=35', 'player/set_mute?pid=11&state=on', 'player/set_play_state?pid=11&state=play', 'player/play_next?pid=11',
    'browse/play_input?pid=-22&input=inputs/hdmi_arc_1', 'player/set_play_state?pid=-22&state=pause', 'player/set_play_state?pid=-22&state=stop']);
  await until(() => dev('Kitchen speaker').state.muted && dev('Den & Bar speaker').state.playback === 'idle', 'the news');

  fake.tell('player_volume_changed', 'pid=11&level=12.0&mute=off');
  await until(() => dev('Kitchen speaker').state.volume === 12, 'someone at the speaker itself');
  state.refuse = 'player/set_play_state';
  await assert.rejects(go('Kitchen speaker', { playback: 'play' }), /Nothing is queued up/);

  // Unplugged isn't the same as gone.
  const [gone] = state.players.splice(0, 1);
  fake.tell('players_changed');
  await until(() => !dev('Kitchen speaker').online, 'the kitchen to go');
  assert.deepEqual(names(dev('Rack speaker').meta.partners), ['Den & Bar']);
  state.players.push(gone);
  fake.drop();
  await until(() => dev('Kitchen speaker').online, 'the kitchen to come back');
  assert.deepEqual(await drivers.heos.probe({ host, port: fake.port }), { uid: 'heos', name: 'HEOS speakers', config: { host } });

  // After a restart, one that has been away for a month is taken out. One that's away since today isn't.
  await hub.stop();
  Object.assign(conn.config.speakers, { S98: { name: 'Attic', model: '', seen: 0 }, S99: { name: 'Patio', model: '', seen: Date.now() } });
  const later = new Hub({ store: { data: structuredClone(hub.data), save() {} }, drivers });
  open.push(() => later.stop());
  later.start();
  await until(() => later.devices().some((d) => d.name === 'Patio speaker') && !later.devices().some((d) => d.name === 'Attic speaker'), 'the old one to go');
});

test('HEOS: favorites with an account, and what is on now', async () => {
  const fake = await fakes.heos();
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers });
  const add = (extra) => hub.addConnection('heos', { host, port: fake.port, ...extra });
  await assert.rejects(add({ email: 'alex@example.com' }), /both the email and the password/);
  await assert.rejects(add({ email: 'alex@example.com', password: 'wrong' }), (e) => /didn’t work/.test(e.message) && !/wrong/.test(e.message));
  const { dev, go } = await home('heos', fake, { email: 'alex@example.com', password: 'p&ss=1%' });
  const kitchen = () => dev('Kitchen speaker');
  assert.deepEqual(names(kitchen().meta.sources), ['Jazz & Soul', 'Dinner']);
  await go('Kitchen speaker', { source: 'fav:s1' });
  await until(() => kitchen().state.title === 'So What', 'the station');
  assert.deepEqual([kitchen().state.artist, kitchen().state.source], ['Miles Davis', 'fav:s1']);
  await go('Kitchen speaker', { source: 'fav:cat/2' });
  await until(() => kitchen().state.title === 'Moon River', 'the other one');
  assert.equal(kitchen().state.source, 'fav:cat/2', 'this service only says which song it is');
  fake.state.players[0].now = { type: 'song', song: 'Else', artist: 'Someone', mid: 'x', sid: 4 };
  fake.tell('player_now_playing_changed', 'pid=11');
  await until(() => kitchen().state.title === 'Else', 'someone to choose something in the HEOS app');
  assert.equal(kitchen().state.source, null);
  // A new favorite shows up, and the numbers move along.
  fake.state.favorites.unshift({ container: 'no', mid: 's9', type: 'station', name: 'News' });
  fake.tell('sources_changed');
  await until(() => kitchen().meta.sources.length === 3, 'the new favorite');
  await go('Kitchen speaker', { source: 'fav:s1' });
  assert.equal(fake.state.got.at(-1), 'browse/play_preset?pid=11&preset=2');
});

test('HEOS: speakers join and leave', async () => {
  const fake = await fakes.heos();
  const { state } = fake;
  const { dev, go } = await home('heos', fake);
  await until(() => dev('Rack speaker').state.playback === 'idle', 'the last speaker');
  const groups = () => state.groups.map((g) => [...g.players].reverse().map((m) => m.pid).join()).sort();
  await go('Kitchen speaker', { with: ['S-22'] });
  assert.deepEqual(groups(), ['11,-22']);
  await until(() => dev('Den & Bar speaker').state.with?.[0] === 'S11', 'the den to say so too');
  await go('Den & Bar speaker', { with: ['S11', 'S33'] });
  assert.deepEqual(groups(), ['11,-22,33'], 'the first speaker stays first');
  await go('Den & Bar speaker', { source: 'inputs/aux_in_1' });
  assert.equal(state.got.at(-1), 'browse/play_input?pid=11&spid=-22&input=inputs/aux_in_1');
  await go('Rack speaker', { with: ['S-22'] });
  assert.deepEqual(groups(), ['33,-22'], 'two of three go on without the first');
  await go('Kitchen speaker', { with: ['S-22'] });
  assert.deepEqual(groups(), ['11,-22'], 'a speaker is taken over from another group');
  await go('Den & Bar speaker', { with: [] });
  assert.deepEqual(groups(), []);
});
