import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import https from 'node:https';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { app } from './camera-app.js';

const { Secure } = await import('../server/secure.js');
const { atHome, makeAuthority, makeCertificate } = await import('../server/lib/certificate.js');
const ask = (options) => new Promise((resolve, reject) => { https.get({ host: '127.0.0.1', agent: false, ...options }, (r) => { let text = ''; r.on('data', (d) => { text += d; }); r.on('end', () => resolve({ r, text, cert: r.socket?.getPeerCertificate?.() })); }).on('error', reject); });

test('the secure address: same app, with a certificate phones can trust', async () => {
  const a = await app();
  await assert.rejects(a.call('secure.prepare'), /isn’t working/);
  const port = await a.listenSecurely(0);
  const { port: plain } = a.server.address();
  const file = await fetch(`http://127.0.0.1:${plain}/porchlight.crt`);
  const ca = await file.text();
  assert.equal(file.headers.get('content-type'), 'application/x-x509-ca-cert');
  assert.doesNotMatch(ca, /PRIVATE/);
  assert.equal((await ask({ port, path: '/health', ca })).text, 'ok');
  await assert.rejects(ask({ port, path: '/health' }), /certificate/i);
  await assert.rejects(ask({ port, path: '/health', ca, servername: 'porchlight.local' }), /altnames/i);

  // Someone opens it at an address that only their phone knows about, because the app runs in Docker.
  const { url } = await a.call('secure.prepare');
  assert.equal(url, `https://127.0.0.1:${port}/`);
  assert.equal(a.secure.prepare('porchlight.local:8300').url, `https://porchlight.local:${port}/`);
  assert.equal(a.secure.prepare('[fd00::5]:8300').url, `https://[fd00::5]:${port}/`);
  assert.equal((await ask({ port, path: '/health', ca, servername: 'porchlight.local' })).text, 'ok');
  a.secure.prepare('www.example.com');
  await assert.rejects(ask({ port, path: '/health', ca, servername: 'www.example.com' }), /altnames/i, 'no use outside the home');
  assert.equal((await ask({ port, path: '/health', ca })).text, 'ok', 'and it does no harm to the rest');

  // The phone app uses the secure address, but what it hands out, such as in an invitation, has to open in any browser.
  const hello = (at) => new Promise((resolve, reject) => { https.request({ host: '127.0.0.1', port, ca, agent: false, method: 'POST', path: '/api/hello', headers: { 'Content-Type': 'application/json', Host: at } }, (r) => { let t = ''; r.on('data', (d) => { t += d; }); r.on('end', () => resolve(JSON.parse(t))); }).on('error', reject).end('{}'); });
  const said = await hello(`127.0.0.1:${port}`);
  assert.deepEqual([said.secure, said.address], [port, `http://127.0.0.1:${plain}`]);
  a.store.data.addresses = ['https://192.168.1.20:8343', 'http://192.168.1.20:9000'];
  assert.equal((await hello('192.168.1.20:8343')).address, 'http://192.168.1.20:9000', 'the port that the owner really uses');
  assert.equal((await a.call('hello')).address, `http://127.0.0.1:${plain}`);

  const ws = new WebSocket(`wss://127.0.0.1:${port}/live`, { ca, headers: a.signedIn() });
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); });
  ws.close();
});

test('keeps its keys to itself, and renews in time', async () => {
  const a = await app();
  await a.listenSecurely(0);
  const dir = a.store.file.replace(/porchlight\.json$/, '');
  assert.equal(statSync(join(dir, 'secure.json')).mode & 0o777, 0o600);
  assert.doesNotMatch(JSON.stringify(await a.call('backup.save')), /PRIVATE KEY/);
  const again = new Secure(dir);
  assert.equal(again.saved.authority.cert, a.secure.saved.authority.cert, 'phones don’t have to be set up again');
  assert.ok(again.fresh());
  again.saved.names.push('192.168.7.7');
  assert.ok(!again.fresh());
  again.renew();
  const own = new X509Certificate(JSON.parse(readFileSync(join(dir, 'secure.json'), 'utf8')).own.cert);
  assert.ok(own.checkIP('192.168.7.7') && own.verify(new X509Certificate(again.saved.authority.cert).publicKey));
  assert.ok(Date.parse(own.validTo) - Date.now() < 398 * 86_400_000, 'phones refuse longer ones');
  assert.deepEqual(['192.168.1.4', '8.8.8.8', 'nas', 'nas.local', 'fd12::1', '2001:db8::1', '172.20.0.2', '172.32.0.1'].filter(atHome), ['192.168.1.4', 'nas.local', 'fd12::1', '172.20.0.2']);
  assert.ok(makeCertificate(makeAuthority(), ['::1', 'localhost']).cert);
});
