// Invitations by email, new passwords, local accounts, and one account for several homes, with two whole apps next to each other.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import WebSocket from 'ws';
import { fakeSmtp } from './fake-smtp.js';

const { createServer } = await import('../server/index.js');
const { cleanHome } = await import('../server/homes.js');
const { Integrations } = await import('../server/integrations.js');
const { inviteMail } = await import('../server/core/mail.js');
const open = [];
after(async () => { for (const c of open) await c(); });

/** A home with an owner called Nick. `browser()` is someone's phone: it keeps its own cookie. */
async function home(name) {
  const dataDir = mkdtempSync(join(tmpdir(), 'home-'));
  const it = createServer({ dataDir, integrations: await Integrations.open() });
  await new Promise((r) => { it.server.listen(0, '127.0.0.1', r); });
  const url = `http://127.0.0.1:${it.server.address().port}`;
  open.push(async () => { await it.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const browser = () => {
    let cookie = '';
    return async (action, args = {}) => {
      const r = await fetch(`${url}/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', cookie, origin: url }, body: JSON.stringify(args) });
      cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      const body = await r.json();
      if (!r.ok) throw Object.assign(new Error(body.error), { code: body.code });
      return body;
    };
  };
  const owner = browser();
  await owner('claim', { name: 'Nick', password: `${name} password` });
  await owner('home.update', { name });
  return { ...it, url, browser, owner, data: it.store.data };
}
async function withMail(h) {
  const server = await fakeSmtp();
  open.push(() => server.close());
  h.data.mail = { provider: 'other', from: 'alex@example.com', host: '127.0.0.1', port: server.port, security: 'none', user: 'alex@example.com', password: 'abcdefghijklmnop' };
  return server;
}
const plain = (mail) => mail.text.replace(/=\r\n/g, '').replace(/=3D/g, '=');
const tokenIn = (mail) => /#\/join\/([\w-]{43})/.exec(plain(mail))[1];
const part = (go) => { const [, where, value] = /^(.*)\/([^/]+)$/.exec(go); return { where, value, says: () => JSON.parse(Buffer.from(value.split('.')[0], 'base64url')) }; };
/** What the pages do: from the account's home to the other one and back. */
async function add(from, person, to, there, answer) {
  const asked = part((await person('home.add', { url: to.url, invite: answer.invite })).go);
  assert.equal(asked.where, `${to.url}/#/link`);
  const back = part((await there('home.link', { ...asked.says(), ...answer })).go);
  assert.equal(back.where, `${from.url}/#/homes/added`);
  return back.says();
}

test('someone gets an invitation by email and makes their own account', async () => {
  const h = await home('Maple Street');
  await assert.rejects(h.owner('invite.send', { email: 'sam@example.com' }), /Set up the account to send from/);
  const server = await withMail(h);
  await assert.rejects(h.owner('invite.send', { email: 'sam' }), /complete email address/);
  await assert.rejects(h.owner('invite.send', { email: 'nobody@example.com' }), /refused an address/);
  assert.deepEqual(await h.owner('invite.list'), [], 'an email that didn’t get out leaves nothing behind');
  const invite = await h.owner('invite.send', { email: 'sam@example.com', role: 'member' });
  assert.ok(!('key' in invite));
  const mail = server.mails.at(-1);
  assert.equal(mail.to, 'sam@example.com');
  assert.ok(plain(mail).includes(`${h.url}/#/join/`));
  const token = tokenIn(mail);
  assert.ok(!JSON.stringify([h.data, await h.owner('snapshot'), await h.owner('backup.save')]).includes(token), 'the link is only in the email');

  const phone = h.browser();
  assert.deepEqual(await phone('invite.look', { token }), { email: 'sam@example.com', role: 'member', by: 'Nick', homeName: 'Maple Street' });
  await assert.rejects(phone('invite.accept', { token, name: 'Sam', password: 'short' }), /at least 8/);
  await assert.rejects(phone('invite.accept', { token, name: 'nick', password: 'long enough' }), /already has an account/);
  // Whoever opens it can't make themselves an owner, and it makes one account, also when it's sent twice at once.
  const both = await Promise.allSettled(['Sam', 'Eve'].map((name) => phone('invite.accept', { token, name, password: 'long enough', role: 'owner' })));
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1);
  const user = h.data.users[1];
  assert.deepEqual([h.data.users.length, user.role, user.email], [2, 'member', 'sam@example.com']);
  assert.equal((await phone('snapshot')).user.name, user.name, 'they’re signed in right away');
  await assert.rejects(h.browser()('invite.look', { token }), /doesn’t work any more/);
  for (const [name, args] of [['invite.list'], ['invite.send', { email: 'a@example.com' }], ['invite.remove', { id: 'x' }]]) await assert.rejects(phone(name, args), /Only the owner/);
  await h.browser()('sign-in', { name: 'SAM@example.com', password: 'long enough' });
  await assert.rejects(h.owner('invite.send', { email: 'Sam@example.com' }), /already has an account/);
});

test('an invitation can be sent again, taken back, and gets too old', async () => {
  const h = await home('Maple Street');
  const server = await withMail(h);
  const { id } = await h.owner('invite.send', { email: 'jo@example.com', role: 'owner', address: 'https://home.example.com/x' });
  assert.ok(plain(server.mails[0]).includes('https://home.example.com/#/join/'));
  const again = await h.owner('invite.send', { id });
  assert.equal(again.role, 'owner');
  assert.ok(plain(server.mails[1]).includes('https://home.example.com/#/join/'));
  assert.equal(h.data.invites.length, 1);
  await assert.rejects(h.owner('invite.look', { token: tokenIn(server.mails[0]) }), /doesn’t work any more/);
  h.data.invites[0].expires = Date.now() - 1;
  assert.equal((await h.owner('invite.list'))[0].late, true);
  await assert.rejects(h.owner('invite.look', { token: tokenIn(server.mails[1]) }), /for a week/);
  await h.owner('invite.remove', { id: again.id });
  assert.equal(h.data.invites.length, 0);
  // Only an address at home needs to be opened at home.
  assert.match(inviteMail({ home: 'A', by: 'B', link: 'x', inside: true }).text, /on the Wi-Fi of A/);
  assert.doesNotMatch(inviteMail({ home: 'A', by: 'B', link: 'x', inside: false }).text, /Wi-Fi/);
  assert.ok(!inviteMail({ home: '<b>', by: 'B', link: 'x' }).html.includes('<b>'));
});

test('one account opens several homes', async () => {
  const [maple, lake, cabin] = [await home('Maple Street'), await home('Lake House'), await home('Cabin')];
  const phone = lake.browser();
  const wrong = add(maple, maple.owner, lake, phone, { name: 'Nick', password: 'wrong password' });
  await assert.rejects(wrong, /don’t match/);
  await assert.rejects(maple.owner('home.add', { url: maple.url }), /address of this home/);
  const answer = await add(maple, maple.owner, lake, phone, { name: 'Nick', password: 'Lake House password' });
  await assert.rejects(maple.owner('home.added', { ...answer, state: 'made up' }), /took too long/, 'another site can’t add a home');
  assert.equal((await maple.owner('home.added', answer)).name, 'Lake House');
  await assert.rejects(maple.owner('home.added', answer), /took too long/);
  await maple.owner('home.added', await add(maple, maple.owner, cabin, cabin.browser(), { name: 'Nick', password: 'Cabin password' }));

  const { homes } = await maple.owner('snapshot');
  assert.deepEqual(homes.map((h) => [h.name, h.url, h.how]), [['Lake House', lake.url, 'open'], ['Cabin', cabin.url, 'open']]);
  const secrets = [maple, lake, cabin].flatMap((h) => h.data.users.flatMap((u) => [...(u.homes ?? []), ...(u.linked ?? [])].map((x) => x.secret)));
  assert.equal(secrets.length, 4);
  const shown = JSON.stringify([await maple.owner('snapshot'), await maple.owner('user.list'), await phone('snapshot'), await phone('user.list')]);
  assert.ok(secrets.every((s) => !shown.includes(s)), 'secrets never go to the screens');

  // A phone that has never been in the lake house gets in from Maple Street, once per ticket.
  const other = lake.browser();
  const ticket = part((await maple.owner('home.open', { id: homes[0].id })).go);
  assert.equal(ticket.where, `${lake.url}/#/arrive`);
  const came = await other('home.arrive', { ticket: ticket.value });
  assert.deepEqual(came.account, { name: 'Maple Street', url: maple.url });
  const there = await other('snapshot');
  assert.equal(there.user.name, 'Nick');
  assert.deepEqual(there.homes.map((h) => [h.name, h.how, h.via]), [['Maple Street', 'account', undefined], ['Cabin', 'via', maple.url]], 'and can go on to the others');
  await assert.rejects(other('home.arrive', { ticket: ticket.value }), /used already/);

  const fresh = async () => part((await maple.owner('home.open', { id: homes[0].id })).go).value;
  const [body, proof] = (await fresh()).split('.');
  const changed = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), once: 'x' })).toString('base64url');
  await assert.rejects(other('home.arrive', { ticket: `${changed}.${proof}` }), /isn’t right/);
  await assert.rejects(other('home.arrive', { ticket: body }), /isn’t right/);
  await assert.rejects(other('home.arrive', { ticket: 'nonsense' }), /doesn’t know that account/);
  const { secret } = maple.data.users[0].homes[0];
  const late = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), at: Date.now() - 16 * 60_000 })).toString('base64url');
  await assert.rejects(other('home.arrive', { ticket: `${late}.${createHmac('sha256', secret).update(late).digest('base64url')}` }), /too old/);
  // Porchlight Cloud's passes: long enough to go from mobile data back to the Wi-Fi of a home without internet.
  const signed = (more) => { const t = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), ...more })).toString('base64url'); return `${t}.${createHmac('sha256', secret).update(t).digest('base64url')}`; };
  await lake.browser()('home.arrive', { ticket: signed({ at: Date.now() - 14 * 60_000, once: 'pass', email: 'nick@example.com' }) });
  await assert.rejects(other('home.arrive', { ticket: signed({ at: Date.now() + 6 * 60_000, once: 'ahead' }) }), /too old/);
  assert.deepEqual((await lake.owner('user.list'))[0].from, [{ id: maple.data.homeId, name: 'Maple Street', email: 'nick@example.com' }]);
  // The other home can't get into the one with the account.
  await assert.rejects(phone('home.open', { id: maple.data.homeId }), /isn’t part of your account/);
  await assert.rejects(maple.browser()('home.arrive', { ticket: await fresh() }), /doesn’t know that account/);

  // Without being signed in there, a home only sends people to a home it knows.
  const stranger = lake.browser();
  assert.deepEqual(await stranger('home.knows', { url: maple.url }), { name: 'Maple Street', url: maple.url });
  assert.equal(await stranger('home.knows', { url: 'http://evil.example' }), null);
  await assert.rejects(stranger('home.open', { id: homes[0].id }), /sign in again/);

  const waiting = await fresh();
  await phone('home.forget', { id: maple.data.homeId });
  await assert.rejects(other('home.arrive', { ticket: waiting }), /doesn’t know that account/, 'removing it works at once');
  await maple.owner('home.forget', { id: homes[0].id });
  assert.deepEqual((await maple.owner('snapshot')).homes.map((h) => h.name), ['Cabin']);
});

test('an invitation can be used with an account from another home', async () => {
  const [maple, lake] = [await home('Maple Street'), await home('Lake House')];
  const server = await withMail(lake);
  await lake.owner('invite.send', { email: 'jo@example.com', role: 'owner' });
  const invite = tokenIn(server.mails[0]);
  await maple.owner('user.add', { name: 'Jo', password: 'long enough' });
  const jo = maple.browser();
  await jo('sign-in', { name: 'Jo', password: 'long enough' });
  const there = lake.browser();
  const answer = await add(maple, jo, lake, there, { invite, name: 'Jo' });
  assert.equal(answer.invited, true);
  await jo('home.added', answer);
  const user = (await there('snapshot')).user;
  assert.deepEqual([user.name, user.role, user.email, user.hasPassword], ['Jo', 'owner', 'jo@example.com', false]);
  await assert.rejects(lake.browser()('sign-in', { name: 'Jo', password: '' }), /don’t match/, 'no password doesn’t mean an empty one');
  await assert.rejects(there('home.link', { from: maple.url, id: maple.data.homeId, invite, name: 'Jo two' }), /doesn’t work any more/);
  // Jo can only get in while Maple Street works, so the home keeps an owner with a password.
  await assert.rejects(there('user.remove', { id: lake.data.users[0].id }), /owner with a password/);
  await there('user.password', { password: 'my own here' });
  await there('sign-in', { name: 'Jo', password: 'my own here' });
  await there('user.remove', { id: lake.data.users[0].id });
  assert.equal(lake.data.users.length, 1);
});

/** The same as a browser that reaches the home another way: at another address, or through a proxy. fetch can't pretend that. */
const from = (h, action, args, headers) => new Promise((resolve, reject) => {
  const req = request(`${h.url}/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
    let text = '';
    res.on('data', (d) => { text += d; }).on('end', () => resolve({ status: res.statusCode, body: JSON.parse(text), cookie: res.headers['set-cookie']?.[0].split(';')[0] }));
  });
  req.on('error', reject).end(JSON.stringify(args));
});

test('a local account only works on the home network, and only the owner changes it', async () => {
  const h = await home('Maple Street');
  const ipad = { name: 'Kitchen iPad', password: 'on the wall' };
  const made = await h.owner('user.add', { ...ipad, local: true, role: 'owner', email: 'a@example.com' });
  assert.deepEqual([made.local, made.role, made.email], [true, 'member', '']);
  const { cookie, status } = await from(h, 'sign-in', ipad, { host: '192.168.1.20:8300' });
  assert.equal(status, 200);
  const works = async (headers) => (await from(h, 'snapshot', {}, { cookie, ...headers })).status === 200;
  for (const host of ['192.168.1.20:8300', 'porchlight.local:8300', 'nas:8300', '[fd00::5]:8300']) assert.ok(await works({ host }), host);
  const away = [{ host: 'home.example.com' }, { host: '203.0.113.9:8300' }, { host: '100.101.1.2:8300' }, { host: '192.168.1.20:8300', 'x-forwarded-for': '203.0.113.9' }, { host: '192.168.1.20:8300', 'x-forwarded-for': '192.168.1.7, 203.0.113.9' }, { host: '192.168.1.20:8300', forwarded: 'for="[2001:db8::1]:4711";proto=https' }, { host: '192.168.1.20:8300', 'x-forwarded-host': 'home.example.com' }];
  for (const headers of away) {
    assert.ok(!await works(headers), JSON.stringify(headers));
    assert.match((await from(h, 'sign-in', ipad, headers)).body.error, /only works at home/);
    assert.equal((await from(h, 'hello', {}, { cookie, ...headers })).body.user, null);
  }
  assert.ok(await works({ host: '192.168.1.20:8300', 'x-forwarded-for': '192.168.1.7' }), 'a proxy at home is fine');
  assert.match((await from(h, 'sign-in', { ...ipad, password: 'a wrong one' }, { host: 'home.example.com' })).body.error, /don’t match/, 'a stranger doesn’t learn that it exists');
  const live = (host) => new Promise((resolve) => { const ws = new WebSocket(`${h.url.replace('http', 'ws')}/live`, { headers: { cookie, host } }); ws.on('open', () => { ws.close(); resolve(true); }); ws.on('error', () => resolve(false)); });
  assert.deepEqual([await live('192.168.1.20:8300'), await live('home.example.com')], [true, false]);
  assert.equal((await from(h, 'sign-in', { name: 'Nick', password: 'Maple Street password' }, { host: 'home.example.com' })).status, 200, 'other accounts work anywhere');

  const wall = h.browser();
  const { id } = await wall('sign-in', ipad);
  for (const [name, args] of [['user.password', { current: ipad.password, password: 'something else' }], ['user.email', { email: 'a@example.com' }], ['home.add', { url: '192.168.7.7' }]]) await assert.rejects(wall(name, args), /Only the owner|no email address|only works in this home/, name);
  await assert.rejects(h.owner('user.email', { id, email: 'a@example.com' }), /no email address/);
  await assert.rejects(h.browser()('home.link', { ...ipad, from: 'http://192.168.7.7:8300', id: 'x'.repeat(32), state: 'x' }), /local account/);
  await h.owner('user.password', { id, password: 'another one' });
  await assert.rejects(wall('snapshot'), /sign in again/);
  await wall('sign-in', { ...ipad, password: 'another one' });
});

test('someone who forgot their password gets a link by email', async () => {
  const h = await home('Maple Street');
  await h.owner('user.add', { name: 'Sam', password: 'the old one' });
  const sam = h.data.users[1];
  sam.email = 'sam@example.com';
  await h.owner('user.add', { name: 'iPad', password: 'on the wall', local: true });
  const phone = h.browser();
  await phone('sign-in', { name: 'Sam', password: 'the old one' });
  const stranger = h.browser();
  assert.equal((await stranger('hello')).resets, false);
  await assert.rejects(stranger('password.forgot', { email: 'sam@example.com' }), /Ask the owner/);
  const server = await withMail(h);
  assert.equal((await stranger('hello')).resets, true);
  const mails = async (n) => { for (let i = 0; i < 200 && server.mails.length < n; i += 1) await new Promise((r) => { setTimeout(r, 10); }); assert.equal(server.mails.length, n); };
  assert.equal(await stranger('password.forgot', { email: 'someone.else@example.com' }), null);
  // Someone who pretends to be at another address can't send Sam there.
  assert.equal((await from(h, 'password.forgot', { email: 'SAM@example.com' }, { host: 'evil.example', origin: 'http://evil.example' })).body, null);
  await mails(1);
  assert.equal(server.mails[0].to, 'sam@example.com');
  assert.ok(plain(server.mails[0]).includes(`${h.url}/#/reset/`) && !plain(server.mails[0]).includes('evil'));
  const token = /#\/reset\/([\w-]{43})/.exec(plain(server.mails[0]))[1];
  assert.ok(!JSON.stringify([h.data, await h.owner('backup.save')]).includes(token));
  assert.deepEqual(await stranger('password.look', { token }), { name: 'Sam' });
  await assert.rejects(stranger('password.reset', { token, password: 'short' }), /at least 8/);
  const both = await Promise.allSettled(['the new one', 'the new one'].map((password) => stranger('password.reset', { token, password })));
  assert.equal(both.filter((r) => r.status === 'fulfilled').length, 1, 'a link works once');
  await assert.rejects(phone('snapshot'), /sign in again/, 'whoever had the old password is out');
  await assert.rejects(phone('sign-in', { name: 'Sam', password: 'the old one' }), /don’t match/);
  await phone('sign-in', { name: 'sam@example.com', password: 'the new one' });
  // Three emails an hour at most, and an older link stops when the password changes.
  for (let i = 0; i < 4; i += 1) await stranger('password.forgot', { email: 'sam@example.com' });
  await mails(3);
  await phone('user.password', { current: 'the new one', password: 'yet another' });
  await assert.rejects(stranger('password.look', { token: /#\/reset\/([\w-]{43})/.exec(plain(server.mails[2]))[1] }), /for an hour/);
  // A failure is in the history, not on the screen of whoever asked.
  h.data.mail.password = 'changed';
  h.data.users[0].email = 'nick@example.com';
  await stranger('password.forgot', { email: 'nick@example.com' });
  for (let i = 0; i < 200 && !h.data.activity.some((a) => a.text.includes('Couldn’t email Nick')); i += 1) await new Promise((r) => { setTimeout(r, 10); });
  assert.ok(h.data.activity.some((a) => a.text.includes('Couldn’t email Nick')));
});

test('the first owner can add an email address right away', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'home-'));
  const it = createServer({ dataDir, integrations: await Integrations.open() });
  open.push(async () => { await it.close(); rmSync(dataDir, { recursive: true, force: true }); });
  await assert.rejects(it.accounts.create({ name: 'Nick', password: 'long enough', role: 'owner', email: 'nick' }), /complete email address/);
  assert.equal((await it.accounts.create({ name: 'Nick', password: 'long enough', role: 'owner', email: 'nick@example.com' }, { first: true })).email, 'nick@example.com');
});

test('addresses people type', () => {
  const same = { '192.168.1.20': 'http://192.168.1.20:8300', '192.168.1.20:9000/': 'http://192.168.1.20:9000', 'porchlight.local': 'http://porchlight.local:8300', nas: 'http://nas:8300', '192.168.1.20:80': 'http://192.168.1.20', 'home.example.com': 'https://home.example.com', ' http://192.168.1.20:8300/#/rooms ': 'http://192.168.1.20:8300' };
  for (const [typed, url] of Object.entries(same)) assert.equal(cleanHome(typed), url, typed);
  for (const bad of ['', 'javascript:alert(1)', 'ftp://192.168.1.20', 'two words', 'http://']) assert.throws(() => cleanHome(bad), /doesn’t look right/, bad);
});

test('the owner decides which accounts from elsewhere get in', async () => {
  const [maple, lake] = [await home('Maple Street'), await home('Lake House')];
  await maple.owner('user.add', { name: 'Sam', password: 'long enough' });
  await lake.owner('user.add', { name: 'Sam', password: 'long enough' });
  const sam = maple.browser();
  await sam('sign-in', { name: 'Sam', password: 'long enough' });
  const there = lake.browser();
  const { id } = await sam('home.added', await add(maple, sam, lake, there, { name: 'Sam', password: 'long enough' }));
  const person = (await lake.owner('user.list')).find((u) => u.name === 'Sam');
  assert.deepEqual(person.from.map((f) => f.name), ['Maple Street']);
  const args = { id: person.id, from: person.from[0].id };
  await assert.rejects(there('user.unlink', args), /Only the owner/);
  const { password } = lake.data.users[1];
  lake.data.users[1].password = null;
  await assert.rejects(lake.owner('user.unlink', args), /only way in/);
  lake.data.users[1].password = password;
  await lake.owner('user.unlink', args);
  await assert.rejects(there('snapshot'), /sign in/i, 'signed out right away');
  await assert.rejects(there('home.arrive', { ticket: part((await sam('home.open', { id })).go).value }), /doesn’t know that account/);
  await there('sign-in', { name: 'Sam', password: 'long enough' });
});
