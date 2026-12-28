// A pretend Porchlight Cloud: signs one person in with the code 123456, and brings phones and homes together the way the real one does.
import { createHmac, randomUUID } from 'node:crypto';
import http from 'node:http';
import { WebSocketServer } from 'ws';

export const CODE = '123456';
export async function fakeCloud() {
  const wss = new WebSocketServer({ noServer: true });
  const it = { homes: [], houses: new Map(), online: null, phones: new Map(), asked: [], down: false };
  const allowed = (req) => { const [id, key] = (req.headers.authorization ?? '').replace('House ', '').split('.'); return it.houses.has(id) && it.houses.get(id) === key; };
  const actions = {
    'code.send': () => null,
    'house.attach': (a) => {
      if (a.code !== CODE) throw new Error('That code isn’t right.');
      it.houses.set(a.house, a.key);
      it.homes.push(a);
      return { id: 'cloud'.repeat(5), name: 'Porchlight Cloud', email: a.email, url: it.url };
    },
    'house.about': (a) => { it.about = a; return null; },
    'house.detach': ({ link }) => { it.homes = it.homes.filter((h) => h.link !== link); if (!it.homes.length) it.houses.clear(); return null; },
  };
  const server = http.createServer(async (req, res) => {
    let text = '';
    for await (const c of req) text += c;
    const name = req.url.slice(5);
    it.asked.push(name);
    const answer = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    if (it.down) { answer(503, { error: 'Down' }); return; }
    if (['house.about', 'house.detach'].includes(name) && !allowed(req)) { answer(401, { error: 'Unknown home' }); return; }
    try { answer(200, actions[name](JSON.parse(text))); } catch (e) { answer(400, { error: e.message }); }
  });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://cloud');
    if (!allowed(req)) { socket.end('HTTP/1.1 401 Unauthorized\r\n\r\n'); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      if (url.pathname === '/api/house.connect') { it.online = ws; ws.on('message', () => ws.send('pong')); ws.on('close', () => { if (it.online === ws) it.online = null; }); return; }
      it.phones.get(url.searchParams.get('id'))(ws);
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  it.url = `http://127.0.0.1:${server.address().port}`;
  /** A phone's connection: the home's end of it, once the home has opened it. */
  it.phone = () => new Promise((resolve) => { const id = randomUUID(); it.phones.set(id, resolve); it.online.send(JSON.stringify({ open: id })); });
  it.ticket = (h, more = {}) => {
    const t = Buffer.from(JSON.stringify({ link: h.link, at: Date.now(), once: randomUUID(), id: 'cloud'.repeat(5), name: 'Porchlight Cloud', email: h.email, url: it.url, homes: [], ...more })).toString('base64url');
    return `${t}.${createHmac('sha256', h.secret).update(t).digest('base64url')}`;
  };
  it.close = () => { for (const ws of wss.clients) ws.terminate(); server.closeAllConnections(); return new Promise((r) => { server.close(r); }); };
  return it;
}

