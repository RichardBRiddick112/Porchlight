// A pretend Porchlight Cloud for the tests of the Android app, with the home from test-home.mjs in it. Run: node android/test-cloud.mjs [port] [port of the home] [secure port]
// Everyone gets the code 123456. A phone reaches it the way it reaches the real one: the calls, the ticket and the tunnel are the same.
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { CODE, fakeCloud } from '../test/fake-cloud.js';

const [port = 8500, homePort = 8300, securePort = 8343] = process.argv.slice(2).map(Number);
const inner = await fakeCloud();
process.argv.splice(2, 3, String(homePort), String(securePort));
process.env.PORCHLIGHT_CLOUD = inner.url;
const { call } = await import('./test-home.mjs');
await call('cloud.attach', { email: 'alex@example.com', code: CODE });
const [attached] = inner.homes;
const people = new Map(); // token -> name
const seen = { tunnels: 0, access: 'open', local: null, code: 0 };
const home = () => ({ id: 'maple', name: attached.name, url: attached.url, online: Boolean(inner.online), remote: true, access: seen.access, local: seen.local ?? attached.local, port: attached.port, certificate: attached.certificate });
const about = (name) => ({ name, email: 'alex@example.com', homes: [home()] });
const actions = {
  'code.send': () => null,
  'code.check': ({ code }) => {
    if (code !== CODE) throw new Error('That code isn’t right. Check the email, or ask for a new code.');
    const token = `token-${people.size + 1}`;
    people.set(token, people.size ? 'Alex' : '');
    return { token, ...about(people.get(token)) };
  },
  hello: (_, token) => (people.has(token) ? about(people.get(token)) : null),
  'account.name': ({ name }, token) => { people.set(token, name); return null; },
  'sign-out': (_, token) => { people.delete(token); return null; },
  'home.connect': () => ({ ticket: inner.ticket(attached), home: home() }),
  // For the tests: what the phone did, and to pretend that something happened.
  'test.set': async (a) => {
    Object.assign(seen, a);
    // Every test starts with the lamp on, also when the one before it stopped halfway.
    const { devices } = await call('snapshot');
    await call('device.command', { id: devices.find((d) => d.name === 'Corner lamp').id, set: { on: true } });
    return seen;
  },
};
const server = http.createServer(async (req, res) => {
  let text = '';
  for await (const c of req) text += c;
  const token = req.headers.authorization?.replace('Bearer ', '');
  const name = req.url.slice(5);
  const answer = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (['account.name', 'home.connect'].includes(name) && !people.has(token)) { answer(401, { error: 'Please sign in again.' }); return; }
  try { answer(200, await actions[name](JSON.parse(text), token)); } catch (e) { answer(400, { error: e.message }); }
});
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (req, socket, head) => wss.handleUpgrade(req, socket, head, async (ws) => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  const refuse = !people.has(token) ? 4401 : seen.code || (inner.online ? 0 : 4404);
  if (refuse) { ws.close(refuse); return; }
  seen.tunnels += 1;
  const early = [];
  ws.on('message', (d, binary) => early.push([d, binary]));
  const house = await inner.phone();
  ws.removeAllListeners('message');
  for (const [from, to] of [[ws, house], [house, ws]]) { from.on('message', (d, binary) => { if (to.readyState === 1) to.send(d, { binary }); }); from.on('close', () => to.close()); }
  for (const [d, binary] of early) house.send(d, { binary });
  ws.send(JSON.stringify({ ready: true }));
}));
await new Promise((r) => { server.listen(port, r); });
console.log(`cloud ${server.address().port}`);
