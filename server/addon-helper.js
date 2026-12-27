// The helper that installs add-ons, in a container of its own. It has no network, and listens to nothing but a socket
// file it shares with the app. See lib/addon-keeper.js for what it can do.
import { chmodSync, rmSync } from 'node:fs';
import http from 'node:http';
import { hostname } from 'node:os';
import { createDocker } from './lib/docker.js';
import { createKeeper } from './lib/addon-keeper.js';

const SOCKET = process.env.ADDONS_SOCKET ?? '/run/porchlight/addons.sock';
const log = (...parts) => console.log(new Date().toISOString(), ...parts);

export function createHelper(keeper) {
  return http.createServer(async (req, res) => {
    const say = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
    try {
      if (req.method === 'GET' && req.url === '/') { say(200, await keeper.list()); return; }
      const [, id, action] = /^\/([a-z]+)\/([a-z]+)$/.exec(req.url) ?? [];
      say(req.method === 'POST' && keeper.act(id, action) ? 202 : 404, null);
    } catch (e) { log('Request failed:', e.message); say(500, null); }
  });
}

if (import.meta.main) {
  const keeper = createKeeper(createDocker(process.env.DOCKER_SOCKET), { self: hostname(), env: process.env, log });
  rmSync(SOCKET, { force: true });
  const server = createHelper(keeper);
  // The app runs as an ordinary user. Only the two containers can see the folder with this file.
  server.listen(SOCKET, () => { chmodSync(SOCKET, 0o666); log('Ready to install add-ons'); });
  // The app's container may still be starting.
  for (const ms of [5000, 60_000]) setTimeout(() => keeper.settle(), ms);
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(0));
}
