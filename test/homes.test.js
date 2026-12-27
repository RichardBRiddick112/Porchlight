// Invitations by email, and one account for several homes, with two whole apps next to each other.
process.env.PORCHLIGHT_ALLOW_LOOPBACK = '1';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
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
  const late = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), at: Date.now() - 6 * 60_000 })).toString('base64url');
  await assert.rejects(other('home.arrive', { ticket: `${late}.${createHmac('sha256', secret).update(late).digest('base64url')}` }), /too old/);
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

test('addresses people type', () => {
  const same = { '192.168.1.20': 'http://192.168.1.20:8300', '192.168.1.20:9000/': 'http://192.168.1.20:9000', 'porchlight.local': 'http://porchlight.local:8300', nas: 'http://nas:8300', '192.168.1.20:80': 'http://192.168.1.20', 'home.example.com': 'https://home.example.com', ' http://192.168.1.20:8300/#/rooms ': 'http://192.168.1.20:8300' };
  for (const [typed, url] of Object.entries(same)) assert.equal(cleanHome(typed), url, typed);
  for (const bad of ['', 'javascript:alert(1)', 'ftp://192.168.1.20', 'two words', 'http://']) assert.throws(() => cleanHome(bad), /doesn’t look right/, bad);
});
