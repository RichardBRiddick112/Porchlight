// Ring and Google Nest, whose live picture is a call between the maker and the screen.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { app, open, until } from './camera-app.js';
import { googleCloud, ringCloud } from './fake-clouds.js';
import { openMessages, readMessage } from '../server/lib/ring.js';
import { PushReceiver } from '@eneris/push-receiver';

/** The line with messages for phones goes to Google over a connection of its own, so here it's a pretend one. */
const phones = [];
PushReceiver.prototype.registerIfNeeded = async function registerIfNeeded() { phones.push(this); throw new Error('no line in the test'); };
const push = (event, id, more = {}) => ({ android_config: JSON.stringify({ category: `com.ring.pn.live-event.${event}` }), data: `{"device":{"id":${id}},"event":{"ding":${JSON.stringify({ id: 'x', ...more })}}}` });
const until1 = (list, what) => until(() => list.length && list, what);

/** A screen that calls a camera. */
function call(a, id, sdp = 'offer') {
  const line = a.look({ id }, undefined, 'call');
  line.ws.on('open', () => line.ws.send(JSON.stringify({ type: 'offer', sdp })));
  return line;
}

test('Ring signs in with a code, shows live video and hangs up again', async () => {
  const ring = ringCloud();
  open.push(ring.close);
  const a = await app();
  const add = (more) => a.call('connection.add', { type: 'ring', config: { email: 'Me@example.com', password: 'secret1', ...more } });
  await assert.rejects(add({ password: 'wrong' }), /email address and password/);
  assert.match((await add()).ask.text, /89/);
  assert.match((await add({ pin: '000000' })).ask.text, /wasn’t right/);
  await add({ pin: '123 456' });
  assert.equal(ring.hids.size, 2, 'the code belongs to the same sign-in'); // one for the wrong password
  const list = await until(() => a.hub.devices().length === 2 && a.hub.devices(), 'the cameras');
  const [door, yard] = ['Front door', 'Backyard'].map((n) => list.find((d) => d.name === n));
  assert.deepEqual([door.meta, yard.meta.doorbell], [{ video: false, sharp: false, live: true, talk: true, doorbell: true }, undefined]);
  assert.deepEqual(door.state, { visitor: false, motion: false, person: false });
  const [conn] = a.hub.data.connections;
  assert.equal(conn.config.password, undefined);
  assert.doesNotMatch(JSON.stringify(await a.call('snapshot')), /"r1"|"a1"/);

  const offer = 'x'.repeat(8000); // about as long as a browser makes it
  const line = call(a, door.id, offer);
  await until1(line.said, 'the answer');
  assert.deepEqual(line.said, [{ type: 'answer', sdp: `answer to ${offer} for 9876543` }]);
  line.ws.send(JSON.stringify({ type: 'speak' }));
  await until(() => ring.spoke === 1, 'the speaker');
  line.ws.close();
  await until(() => !ring.sessions.size, 'hanging up');
  const off = call(a, yard.id);
  assert.match((await until1(off.said, 'the reason'))[0].message, /switched off for this camera/);

  const photo = a.look({ id: door.id, stills: '1' });
  await until(() => photo.bytes.length > 1, 'the last photo');
  assert.equal(ring.photos, 1, 'the camera isn’t asked every second');
  const none = a.look({ id: yard.id, stills: '1' });
  await until(() => none.said.some((x) => /see it live/.test(x.message ?? '')), 'no photo');

  // The key was replaced meanwhile, and each one works only once.
  ring.access = 'other';
  const again = call(a, door.id);
  await until1(again.said, 'signing in again');
  assert.equal(again.said[0].type, 'answer');
  assert.equal(a.hub.data.connections[0].config.token, ring.refresh);
  again.ws.close();
  assert.ok(phones.length, 'it asks for messages');
});

test('Ring’s messages say who rang, and nobody else can start a call', async () => {
  assert.deepEqual(readMessage(push('ding', '98765432109876543')), { id: '98765432109876543', ring: true, person: false });
  assert.deepEqual(readMessage(push('motion', 5, { detection_type: 'human' })), { id: '5', ring: false, person: true });
  assert.equal(readMessage({ android_config: '{"category":"com.ring.push.OTHER"}' }), null);
  assert.equal(readMessage({}), null);
  // A line that can't be made is tried again later, and never stops the app.
  let trouble = 0;
  const line = openMessages({ onCredentials() {}, onPhone() {}, onMessage() {}, onTrouble() { trouble += 1; } });
  await until(() => trouble === 1, 'the trouble');
  line.close();
  const a = await app();
  const stranger = a.look({ id: 'x' }, {}, 'call');
  await until(() => stranger.code === 401, 'being refused');
  const nothing = call(a, 'nothing');
  assert.match((await until1(nothing.said, 'the reason'))[0].message, /isn’t here/);
});

test('Google Nest goes through its steps, and rings', async () => {
  const google = googleCloud();
  open.push(google.close);
  const a = await app();
  const c = { project: 'dev-1', cloudProject: 'porchlight-1', client: 'me.apps.googleusercontent.com', secret: 'shh' };
  const add = (more) => a.call('connection.add', { type: 'nest', config: { ...c, ...more } });
  await assert.rejects(add({ cloudProject: 'My Project' }), /doesn’t look right/);
  const { ask } = await add();
  assert.match(ask.link.url, /^https:\/\/nestservices\.google\.com\/partnerconnections\/dev-1\/auth\?.*client_id=me\.apps/);
  assert.match((await add({ answer: 'https://www.google.com/' })).ask.text, /no code/);
  const answer = 'https://www.google.com/?code=good&scope=x';
  await assert.rejects(add({ answer, secret: 'nope' }), /client ID or secret/);
  await assert.rejects(add({ answer }), /Pub\/Sub API is still off/);
  google.pubsub = true;
  const last = await add({ answer }); // the code was used up, but it isn't needed twice
  assert.equal(last.ask.fields[0].value, 'projects/porchlight-1/topics/porchlight');
  assert.deepEqual(google.policies.get('all').bindings, [{ role: 'roles/pubsub.publisher', members: ['group:sdm-publisher@googlegroups.com'] }]);
  await add({ answer, topic: last.ask.fields[0].value });
  const list = await until(() => a.hub.devices().length === 2 && a.hub.devices(), 'the cameras');
  const [door, attic] = ['Entryway', 'Attic'].map((n) => list.find((d) => d.name === n));
  assert.deepEqual(door.meta, { video: false, sharp: false, live: true, talk: false, hear: true, doorbell: true });
  const state = () => a.hub.device(door.id).state;
  await until(() => google.waiting, 'waiting for events');
  google.tell('DoorbellChime.Chime', { ago: 300_000 }); // from before
  google.tell('CameraMotion.Motion');
  await until(() => state().motion, 'movement');
  assert.equal(state().visitor, false);
  google.tell('DoorbellChime.Chime');
  await until(() => state().visitor, 'the bell');
  assert.equal(google.acked.length, 3);

  const line = call(a, door.id);
  await until1(line.said, 'the answer');
  assert.equal(line.said[0].sdp, 'v=0\r\nm=audio\r\na=candidate:1 1 udp\r\na=sendonly\r\n');
  line.ws.close();
  await until(() => !google.streams.size, 'hanging up');
  const old = call(a, attic.id);
  assert.match((await until1(old.said, 'the reason'))[0].message, /Google Home app/);
  await a.hub.removeConnection(door.connId);
});
