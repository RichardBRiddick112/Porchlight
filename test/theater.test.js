process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { after, test } from 'node:test';

const fakes = await import('./fakes.js');
const { Hub, emptyData } = await import('../server/core/hub.js');
const { createApi } = await import('../server/core/api.js');
const { drivers } = await (await import('../server/integrations.js')).Integrations.open();
const { pack, unpack, Decimal } = await import('../server/lib/companion.js');
const host = '127.0.0.1';
const open = [];
after(async () => { for (const c of open) await c(); });
const owner = { name: 'Alex', role: 'owner' };
const member = { name: 'Sam', role: 'member' };

async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = check();
    if (v) return v;
    if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`);
    await new Promise((r) => { setTimeout(r, 10); });
  }
}
function makeHome({ speed = 10, web } = {}) {
  const hub = new Hub({ store: { data: emptyData(), save() {} }, drivers, speed, web });
  const api = createApi(hub, {});
  open.push(() => hub.stop());
  return { hub, call: (name, args, user = owner) => api.call(name, args, user), dev: (n) => hub.devices().find((d) => d.name === n) };
}
const add = async (hub, type, fake, extra = {}) => {
  open.push(() => fake.close());
  return hub.addConnection(type, { host, port: fake.port, infoPort: fake.infoPort, findPort: fake.findPort, ...extra });
};

test('Apple data format survives a round trip, including repeats and long lists', () => {
  const long = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`com.app.${i}`, `App ${i % 5}`]));
  const value = { a: 'hello', b: 'hello', n: 3, big: 70000, huge: 2 ** 40, yes: true, no: false, nothing: null, bytes: Buffer.alloc(300, 7), list: [1, 'x', 'x'], long };
  const back = unpack(pack(value));
  assert.deepEqual(JSON.parse(JSON.stringify(back)), JSON.parse(JSON.stringify(value)));
  assert.equal(unpack(pack({ v: new Decimal(1000) })).v, 1000);
  assert.throws(() => unpack(Buffer.from([0xe5, 0x41])), /ended early/);
});

test('Apple TV: shows a number, checks it, then takes buttons and apps', async () => {
  const fake = await fakes.appletv();
  const { hub, call, dev } = makeHome();
  open.push(() => fake.close());
  const config = { host, findPort: fake.findPort };
  const first = await call('connection.add', { type: 'appletv', config });
  assert.equal(first.ask.fields[0].key, 'pin');
  assert.equal(hub.data.connections.length, 0);
  await assert.rejects(call('connection.add', { type: 'appletv', config: { ...config, pin: '0000' } }), /didn’t match/);
  await call('connection.add', { type: 'appletv', config });
  await call('connection.add', { type: 'appletv', config: { ...config, pin: '4821' } });
  const tv = () => dev('Living Room Apple TV');
  await until(() => tv()?.meta.sources.length === 2, 'apps');
  assert.equal(tv().state.on, false);
  await hub.command(tv().id, { on: true });
  await until(() => fake.state.on, 'awake');
  await hub.command(tv().id, { key: 'select' });
  await hub.command(tv().id, { key: 'playPause' });
  await hub.command(tv().id, { key: 'next' });
  await hub.command(tv().id, { source: 'com.netflix.Netflix' });
  assert.deepEqual(fake.state.pressed, [6, 14, 'media3']);
  assert.equal(fake.state.app, 'com.netflix.Netflix');
  await assert.rejects(hub.command(tv().id, { key: 'selfDestruct' }), /isn't a remote button/);
  assert.equal((await drivers.appletv.setup({ host, findPort: fake.findPort })).ask.fields.length, 1);
});

test('Denon: names from the receiver, half steps, and any command', async () => {
  const fake = await fakes.denon();
  const { hub, call } = makeHome();
  const c = await add(hub, 'denon', fake);
  const r = () => hub.devices().find((d) => d.connId === c.id);
  await until(() => r()?.meta.sources.some((s) => s.name === 'Apple TV') && r().meta.maxVolume === 80, 'inputs');
  assert.deepEqual(r().meta.sources.map((s) => s.name), ['Apple TV', 'PlayStation', 'TV Audio']);
  assert.deepEqual([r().kind, r().state.on, r().state.volume, r().state.source], ['receiver', false, 45, 'TV']);
  await until(() => r().state.soundMode === 'Dolby Audio-DD+ +DSUR', 'the sound mode in words');
  await hub.command(r().id, { volume: 95 });
  await hub.command(r().id, { key: 'MSMOVIE' });
  await until(() => r().state.soundMode === 'DTS Surround', 'the new sound mode');
  await call('device.command', { id: r().id, set: { raw: 'MSDOLBY DIGITAL' } });
  await assert.rejects(call('device.command', { id: r().id, set: { raw: 'X' } }, member), /Only the owner/);
  await until(() => fake.state.got.length === 3, 'commands');
  assert.deepEqual(fake.state.got, ['MV80', 'MSMOVIE', 'MSDOLBY DIGITAL']);
});

test('Denon AVR-X4700H: the 8K input by either name, and only the buttons it has', async () => {
  for (const hears of ['AUX2', '8K']) {
    const fake = await fakes.denon(0, { x4700: true, hears });
    const { hub } = makeHome();
    const c = await add(hub, 'denon', fake);
    const r = () => hub.devices().find((d) => d.connId === c.id);
    await until(() => r()?.meta.extraKeys.some((k) => k.id === 'ECOAUTO') && r().meta.sources.some((s) => s.name === '8K'), 'what it has');
    assert.deepEqual(r().meta.sources.find((s) => s.name === '8K'), { id: 'AUX2', name: '8K' });
    assert.ok(r().meta.extraKeys.some((k) => k.name === 'HDMI output 2'));
    assert.ok(!r().meta.extraKeys.some((k) => k.id.startsWith('PSDYNVOL')), 'this one never answered about night listening');
    await hub.command(r().id, { source: 'AUX2' });
    await until(() => r().state.source === 'AUX2', 'the 8K input');
    assert.equal(fake.state.source, hears);
    await hub.command(r().id, { source: 'GAME' });
    await until(() => fake.state.source === 'GAME', 'another input');
    assert.deepEqual(fake.state.got.filter((l) => l.startsWith('SI')), hears === 'AUX2' ? ['SIAUX2', 'SIGAME'] : ['SIAUX2', 'SI8K', 'SIGAME']);
  }
});

test('Yamaha: scaled volume, named inputs, sound modes', async () => {
  const fake = await fakes.yamaha();
  const { hub, dev } = makeHome();
  await add(hub, 'yamaha', fake);
  const r = await until(() => dev('Den receiver')?.state.volume !== undefined && dev('Den receiver'), 'state');
  assert.equal(r.state.volume, 50);
  assert.deepEqual(r.meta.sources.map((s) => s.name), ['Apple TV', 'HDMI 2', 'TV', 'Net radio']);
  await hub.command(r.id, { on: true });
  await hub.command(r.id, { source: 'hdmi1' });
  await hub.command(r.id, { volume: 25 });
  await hub.command(r.id, { key: 'main/setSoundProgram?program=movie' });
  await until(() => dev('Den receiver').state.soundMode === 'Movie', 'the sound mode');
  await assert.rejects(hub.command(r.id, { raw: '../../etc' }), /look like/);
  assert.deepEqual(fake.state.got, ['main/setPower?power=on', 'main/setInput?input=hdmi1', 'main/setVolume?volume=40', 'main/setSoundProgram?program=movie']);
});

test('Onkyo: reads its own description and counts volume in half steps', async () => {
  const fake = await fakes.onkyo();
  const { hub, dev } = makeHome();
  await add(hub, 'onkyo', fake);
  const r = () => dev('Media room');
  await until(() => r()?.state.source, 'state');
  assert.deepEqual([r().state.on, r().state.volume, r().meta.maxVolume], [false, 30, 82]);
  assert.deepEqual(r().meta.sources.map((s) => s.name), ['Apple TV', 'BD/DVD']);
  await hub.command(r().id, { on: true });
  await hub.command(r().id, { source: '11' });
  await hub.command(r().id, { volume: 35 });
  await until(() => fake.state.got.length === 3, 'commands');
  assert.deepEqual(fake.state.got, ['PWR01', 'SLI11', 'MVL46']);
});

/** A TV, a Denon and an Apple TV, with a "Watch Apple TV" and a "Play a game" activity. */
async function theater(options = {}) {
  const tv = await fakes.roku();
  tv.state.on = false;
  const avr = await fakes.denon(0, options);
  const atv = await fakes.appletv();
  const h = makeHome(options);
  const { hub, call } = h;
  const room = await call('room.save', { name: 'Living room', icon: 'sofa' });
  await add(hub, 'roku', tv);
  await add(hub, 'denon', avr);
  await add(hub, 'appletv', atv);
  await add(hub, 'appletv', atv, { pin: '4821' });
  const of = (type) => hub.devices().find((d) => d.connId === hub.data.connections.find((c) => c.type === type).id);
  await until(() => of('roku')?.state.on === false && of('denon')?.state.source && of('appletv')?.state.on === false && of('denon').meta.sources.some((s) => s.name === 'Apple TV'), 'all three');
  const ids = { tv: of('roku').id, avr: of('denon').id, atv: of('appletv').id };
  await call('room.save', { ...room, deviceIds: Object.values(ids) });
  const step = (deviceId, set, more) => ({ type: 'device', deviceId, set, ...more });
  const watch = await call('activity.save', { name: 'Watch Apple TV', roomId: room.id, deviceIds: Object.values(ids), controlId: ids.atv, volumeId: ids.avr, steps: [
    step(ids.tv, { on: true }), step(ids.avr, { on: true }), step(ids.atv, { on: true }), step(ids.tv, { source: 'tvinput.hdmi1' }), step(ids.avr, { source: 'MPLAY' }),
    { type: 'wait', seconds: 0.5 }, step(ids.tv, { key: 'down' }, { times: 3 }), step(ids.avr, { raw: 'MSMOVIE' }), ...(options.extra ?? [])] });
  const game = await call('activity.save', { name: 'Play a game', roomId: room.id, deviceIds: [ids.tv, ids.avr], volumeId: ids.avr, steps: [step(ids.tv, { on: true }), step(ids.avr, { on: true }), step(ids.avr, { source: 'GAME' })], endSteps: [step(ids.avr, { key: 'MSSTEREO' })] });
  const done = () => hub.activities.runs.get(room.id).finished;
  return { ...h, tv, avr, atv, ids, room, watch, game, done, run: () => hub.snapshot().runs[room.id] };
}

test('one tap: everything on, right inputs, own commands, then only the unneeded goes off', async () => {
  const t = await theater();
  assert.equal(t.hub.device(t.ids.tv).roomId, t.room.id);
  await t.call('activity.start', { id: t.watch.id }, member);
  assert.equal(t.run().phase, 'starting');
  await t.done();
  assert.deepEqual(t.run().steps.map((s) => s.status), Array(8).fill('done'), JSON.stringify(t.run().steps));
  assert.equal(t.run().phase, 'on');
  assert.deepEqual([t.tv.state.on, t.tv.state.app, t.avr.state.on, t.avr.state.source, t.atv.state.on], [true, 'tvinput.hdmi1', true, 'MPLAY', true]);
  assert.deepEqual(t.tv.state.keys, ['PowerOn', 'Down', 'Down', 'Down']);
  await until(() => t.avr.state.got.length === 3, 'the last command');
  assert.deepEqual(t.avr.state.got, ['ZMON', 'SIMPLAY', 'MSMOVIE']);

  await t.call('activity.start', { id: t.game.id });
  await t.done();
  assert.equal(t.hub.data.current[t.room.id], t.game.id);
  assert.deepEqual([t.tv.state.on, t.avr.state.on, t.avr.state.source, t.atv.state.on], [true, true, 'GAME', false]);
  assert.equal(t.tv.state.keys.filter((k) => k === 'PowerOn').length, 1, 'the TV was left alone because it was already on');

  await t.call('activity.stop', { roomId: t.room.id });
  await t.done();
  assert.deepEqual([t.tv.state.on, t.avr.state.on], [false, false]);
  assert.ok(t.avr.state.got.includes('MSSTEREO'));
  assert.deepEqual(t.hub.data.current, {});
});

test('an input change that got lost is sent again', async () => {
  const t = await theater({ deaf: 1 });
  await t.call('activity.start', { id: t.game.id });
  await t.done();
  assert.equal(t.avr.state.source, 'GAME');
  assert.equal(t.avr.state.got.filter((g) => g === 'SIGAME').length, 2);
  assert.equal(t.run().steps.at(-1).status, 'done');
});

test('one broken step is reported and the rest still happens', async () => {
  const sent = [];
  const t = await theater({ web: async (r) => { sent.push(r); throw Object.assign(new Error('x')); }, extra: [{ type: 'web', url: 'http://192.168.1.9/on', method: 'POST', body: '{"a":1}' }] });
  t.tv.state.limited = true;
  await t.call('activity.start', { id: t.watch.id });
  await t.done();
  const by = Object.groupBy(t.run().steps, (s) => s.status);
  assert.match(by.failed[0].message, /blocking remote control/);
  assert.equal(by.failed.at(-1).message, "That didn't work.");
  assert.equal(sent[0].method, 'POST');
  assert.equal(t.avr.state.source, 'MPLAY');
  assert.ok(t.hub.data.activity.some((a) => /steps didn't work/.test(a.text)));
});

test('changing your mind stops the first activity', async () => {
  const t = await theater({ speed: 1 });
  await t.call('activity.start', { id: t.watch.id });
  await t.call('activity.start', { id: t.game.id });
  await t.done();
  await new Promise((r) => { setTimeout(r, 300); });
  assert.equal(t.avr.state.source, 'GAME');
  assert.ok(!t.tv.state.keys.includes('Down'));
});

test('switching everything off by hand ends the activity, and removed devices drop out', async () => {
  const t = await theater();
  await t.call('activity.start', { id: t.game.id });
  await t.done();
  await t.hub.command(t.ids.tv, { on: false });
  assert.equal(t.hub.data.current[t.room.id], t.game.id);
  await t.hub.command(t.ids.avr, { on: false });
  assert.equal(t.hub.data.current[t.room.id], undefined);
  await assert.rejects(t.call('room.delete', { id: t.room.id }), /has activities/);
  await t.hub.removeConnection(t.hub.data.connections.find((c) => c.type === 'denon').id);
  const a = t.hub.data.activities[0];
  assert.deepEqual([a.deviceIds.length, a.volumeId, a.steps.some((s) => s.deviceId === t.ids.avr)], [2, null, false]);
});

test('activities follow the cables from an endpoint', async () => {
  const { isEndpoint, mediaEndpoints, looksFor, wired, wiring } = await import('../web/src/endpoints.js');
  const own = await theater();
  const { hub, call, ids, room } = own;
  const home = () => hub.snapshot();
  const route = (stops) => stops.map((s) => [s.key, s.out?.source ?? null]);
  const source = (id, n) => hub.device(id).meta.sources[n].id;
  assert.ok(isEndpoint(home(), hub.device(ids.tv)), 'nothing is plugged into the TV yet');
  assert.ok(!isEndpoint(home(), hub.device(ids.avr)), 'a receiver is always on the way to something');

  const box = { name: 'PlayStation' };
  const asked = wiring(home(), box, room.id);
  assert.equal(asked[0].out.to, ids.avr, 'the receiver is the first guess');
  const cables = { thing: { to: ids.avr, source: source(ids.avr, 0) }, [ids.avr]: { to: ids.tv, source: '' } };
  assert.ok(!wired(wiring(home(), box, room.id, cables)), 'every cable needs an input');
  cables[ids.avr].source = source(ids.tv, 0);
  assert.deepEqual(route(wiring(home(), box, room.id, cables)), [['thing', source(ids.avr, 0)], [ids.avr, source(ids.tv, 0)], [ids.tv, null]]);

  await call('device.update', { id: ids.avr, out: cables[ids.avr] });
  assert.ok(!isEndpoint(home(), hub.device(ids.tv)), 'the TV now shows something else');
  assert.ok(mediaEndpoints(home(), room.id).some((d) => d.id === ids.tv), 'but it can still be chosen');
  assert.ok(!mediaEndpoints(home(), room.id).some((d) => d.id === ids.avr));
  assert.equal(wiring(home(), box, room.id)[1].out.source, source(ids.tv, 0), 'it is only asked once');

  // Sound that goes back to a receiver on the way doesn't go round in circles.
  await call('device.update', { id: ids.tv, out: { to: ids.avr, source: source(ids.avr, 0) } });
  assert.equal(wiring(home(), box, room.id, cables).length, 3);
  const fromTv = wiring(home(), { deviceId: ids.tv }, room.id);
  assert.deepEqual(route(fromTv), [[ids.tv, source(ids.avr, 0)], [ids.avr, null]]);
  assert.equal(fromTv[1].options.length, 0, 'the receiver keeps its cable to the TV, without a question');

  const saved = await call('activity.save', { name: 'PlayStation', roomId: room.id, deviceIds: [ids.tv], endpoint: { name: 'PlayStation', out: cables.thing }, steps: [{ type: 'device', deviceId: ids.tv, set: { on: true } }] });
  assert.deepEqual(saved.endpoint, { name: 'PlayStation', out: cables.thing });
  await assert.rejects(call('device.update', { id: ids.tv, out: { to: ids.tv, source: 'x' } }), /itself/);
  await assert.rejects(call('device.update', { id: ids.avr, out: { to: ids.tv, source: '' } }), /input/);
  hub.dropDevice(ids.avr);
  assert.equal(hub.data.devices[ids.tv].out, undefined);
  assert.equal(saved.endpoint.out, null);
  assert.deepEqual(looksFor({ kind: 'media', meta: { box: true }, model: '' }, 'Living Room Apple TV', { name: 'Living room' }), { name: 'Watch Apple TV', icon: 'apple' });
});

test('activity steps are checked before they are saved', async () => {
  const own = await theater();
  await assert.rejects(own.call('activity.save', { name: 'X', roomId: 'nope', steps: [] }), /room/);
  const save = (steps, user) => own.call('activity.save', { name: 'X', roomId: own.room.id, steps }, user);
  await assert.rejects(save([]), /at least one/);
  await assert.rejects(save([{ type: 'web', url: 'file:///etc/passwd' }]), /http/);
  await assert.rejects(save([{ type: 'activity', activityId: own.game.id }]), /another activity/);
  await assert.rejects(save([{ type: 'device', deviceId: own.ids.tv, set: { key: 'nope' } }]), /remote button/);
  await assert.rejects(save([{ type: 'wait', seconds: 1 }], member), /Only the owner/);
  const rule = await own.call('automation.save', { name: 'Evening', trigger: { type: 'time', at: '18:00', days: [] }, actions: [{ type: 'activity', activityId: own.game.id }] });
  await assert.rejects(own.call('activity.delete', { id: own.game.id }), /Evening/);
  own.hub.automations.stopped = false;
  await own.hub.automations.run(rule, new Date(), { force: true });
  assert.equal(own.hub.data.current[own.room.id], own.game.id);
});

test('something that plays already opens its activity without sending anything', async () => {
  const { amountsTo } = await import('../web/src/endpoints.js');
  const device = (id, state, caps = ['on', 'source']) => ({ id, name: id, kind: 'tv', online: true, caps, meta: {}, state });
  const watch = (id, source, more = {}) => ({ id, roomId: 'r', controlId: 'tv', volumeId: 'avr', deviceIds: ['tv', 'avr'], steps: [{ type: 'device', deviceId: 'tv', set: { source } }], ...more });
  const home = { current: {}, devices: [device('tv', { on: true, source: 'b' }), device('avr', { on: true })], activities: [watch('one', 'a'), watch('two', 'b')] };
  const [tv, avr] = home.devices;
  assert.equal(amountsTo(home, tv).id, 'two');
  assert.equal(amountsTo(home, avr), null, 'the receiver isn’t what’s being used');
  assert.equal(amountsTo({ ...home, current: { r: 'one' } }, tv), null, 'the room is busy');
  assert.equal(amountsTo({ ...home, devices: [tv, device('avr', { on: false })] }, tv), null, 'the receiver is off');
  assert.equal(amountsTo({ ...home, activities: [watch('two', 'b'), watch('three', 'b')] }, tv), null, 'it could be either');

  const own = await theater();
  const sent = [];
  own.hub.command = async (...args) => { sent.push(args); };
  await own.call('activity.join', { id: own.game.id }, member);
  assert.equal(own.hub.data.current[own.room.id], own.game.id);
  await assert.rejects(own.call('activity.join', { id: own.game.id }, member), /Something else is on/);
  assert.deepEqual(sent, []);
});

test('each room says where TV sound and music play, and its activities use that', async () => {
  const { likelySound, soundOf, wired, wiring } = await import('../web/src/endpoints.js');
  const { retuned, useWiring } = await import('../web/src/setup-steps.js');
  const player = (id, kind, roomId, sources = [], more = {}) => ({ id, name: id, kind, roomId, connId: id, online: true, caps: ['volume', ...(kind === 'media' ? [] : ['on']), ...(sources.length ? ['source'] : [])], meta: { sources: sources.map((n) => ({ id: n, name: n })), ...more }, state: {} });
  const blank = { deviceIds: [], steps: [], endSteps: [], controlId: null, volumeId: null };
  const inputs = (a) => Object.fromEntries(a.steps.filter((s) => s.set.source).map((s) => [s.deviceId, s.set.source]));
  const rooms = (den = {}, bed = {}) => [{ id: 'den', sound: den }, { id: 'bed', sound: bed }];
  const home = { connections: [], activities: [], rooms: rooms(), devices: [
    player('tv', 'tv', 'den', ['HDMI 1']), player('avr', 'receiver', 'den', ['TV audio', 'CD']), player('sonos', 'media', 'den', ['Jazz']),
    player('bedtv', 'tv', 'bed', ['HDMI 1']), player('bedsonos', 'media', 'bed', ['Jazz']), player('bar', 'media', 'bed', ['TV']), player('box', 'media', 'bed', [], { box: true })] };
  home.devices.at(-1).caps = ['on', 'keys'];
  home.devices[1].out = { to: 'tv', source: 'HDMI 1' };
  assert.deepEqual([likelySound(home, 'den', 'video').id, likelySound(home, 'den', 'music').id, likelySound(home, 'bed', 'video').id, likelySound(home, 'attic', 'music')], ['avr', 'sonos', 'bedtv', null]);

  // The den: everything through the receiver, the Sonos too.
  const den = { ...home, rooms: rooms({ video: 'avr', music: 'avr' }) };
  const music = { deviceId: 'sonos' };
  const asked = wiring(den, music, 'den');
  assert.deepEqual([asked[0].out, asked[0].fixed, wired(asked)], [{ to: 'avr', source: '' }, true, false], 'only the input is asked');
  const listen = useWiring({ ...blank, roomId: 'den' }, den, wiring(den, music, 'den', { sonos: { to: 'avr', source: 'CD' } }));
  assert.deepEqual([listen.deviceIds.toSorted(), inputs(listen), listen.volumeId, listen.controlId], [['avr', 'sonos'], { avr: 'CD' }, 'avr', 'sonos'], 'the TV stays off for music');
  const watch = useWiring({ ...blank, roomId: 'den' }, den, wiring(den, { deviceId: 'tv' }, 'den'));
  assert.deepEqual([watch.deviceIds.toSorted(), inputs(watch), watch.volumeId], [['avr', 'tv'], { avr: 'TV audio' }, 'avr']);

  // The bedroom: the TV's own speakers for video, the Sonos for music only.
  const bed = { ...home, rooms: rooms({}, { video: 'bedtv', music: 'bedsonos' }) };
  const video = useWiring({ ...blank, roomId: 'bed' }, bed, wiring(bed, { deviceId: 'box' }, 'bed', { box: { to: 'bedtv', source: 'HDMI 1' } }));
  assert.deepEqual([video.deviceIds.toSorted(), video.volumeId], [['bedtv', 'box'], 'bedtv']);
  const jazz = useWiring({ ...blank, roomId: 'bed' }, bed, wiring(bed, { deviceId: 'bedsonos' }, 'bed'));
  assert.deepEqual([jazz.deviceIds, jazz.volumeId], [['bedsonos'], 'bedsonos']);

  // Changing it later: activities that exist can follow, and go back again.
  const own = { ...home, rooms: rooms({ video: 'tv', music: 'sonos' }) };
  const tvOnly = { id: 'w', name: 'Watch TV', endpoint: { deviceId: 'tv' }, ...useWiring({ ...blank, roomId: 'den' }, own, wiring(own, { deviceId: 'tv' }, 'den')) };
  assert.deepEqual([tvOnly.deviceIds, tvOnly.volumeId], [['tv'], 'tv'], 'its own speakers, though there is a receiver');
  const before = { ...own, activities: [tvOnly] };
  const [changed] = retuned(before, den, 'den').list;
  assert.deepEqual([changed.deviceIds.toSorted(), changed.volumeId, inputs(changed)], [['avr', 'tv'], 'avr', { avr: 'TV audio' }]);
  const [back] = retuned({ ...den, activities: [changed] }, own, 'den').list;
  assert.deepEqual([back.deviceIds, back.volumeId, back.steps], [['tv'], 'tv', tvOnly.steps]);
  assert.deepEqual(retuned(before, own, 'den').list, []);
  const soundbar = { ...home, rooms: rooms({}, { video: 'bar' }) };
  const [bar] = retuned({ ...bed, activities: [{ id: 'v', endpoint: { deviceId: 'bedtv' }, ...useWiring({ ...blank, roomId: 'bed' }, bed, wiring(bed, { deviceId: 'bedtv' }, 'bed')) }] }, soundbar, 'bed').list;
  assert.deepEqual([bar.deviceIds.toSorted(), bar.volumeId, inputs(bar)], [['bar', 'bedtv'], 'bar', { bar: 'TV' }]);

  const { hub, call, room, ids } = await theater();
  await call('room.save', { id: room.id, name: 'Den', sound: { video: ids.avr, music: null } });
  await call('room.save', { id: room.id, name: 'Movie den' });
  const saved = () => hub.data.rooms.find((r) => r.id === room.id).sound;
  assert.deepEqual(saved(), { video: ids.avr }, 'renaming a room keeps its sound');
  assert.equal(soundOf(hub.snapshot(), hub.data.rooms[0], 'video').id, ids.avr);
  await assert.rejects(call('room.save', { id: room.id, name: 'Den', sound: { music: 'nope' } }));
  hub.dropDevice(ids.avr);
  assert.deepEqual(saved(), {});
});
