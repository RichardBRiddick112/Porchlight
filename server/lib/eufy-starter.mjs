// Runs inside the Eufy add-on, not in the app: the keeper (addon-keeper.js) hands it to the container as its only command.
// eufy-security-ws wants to know the account before it starts, and the helper never passes anything on from the app. So
// this waits for the app to bring the account, starts the program with it, and lets the app through to it.
import { spawn } from 'node:child_process';
import { existsSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';

const { FOLDER = '/data', PORT = '3000', PROGRAM = '/usr/src/app/dist/bin/server.js' } = process.env;
const INSIDE = Number(PORT) + 1;
const ACCOUNT = `${FOLDER}/account.json`;
let program = null;
let timer;

function start() {
  clearTimeout(timer);
  if (!existsSync(ACCOUNT)) return;
  const it = spawn(process.execPath, [PROGRAM, '--host', '127.0.0.1', '--port', String(INSIDE), '--config', ACCOUNT], { stdio: 'inherit' });
  program = it;
  it.on('error', () => {});
  // Without internet it neither works nor stops, so it's started again until it answers.
  const check = setTimeout(() => { const line = net.connect(INSIDE, '127.0.0.1', () => line.destroy()); line.on('error', () => it.kill('SIGKILL')); }, 45_000);
  it.on('close', () => { clearTimeout(check); if (program === it) { program = null; timer = setTimeout(start, 10_000); } });
}
const stop = () => new Promise((resolve) => {
  clearTimeout(timer);
  const it = program;
  program = null;
  if (!it || it.exitCode !== null) { resolve(); return; }
  const force = setTimeout(() => it.kill('SIGKILL'), 5000);
  it.on('close', () => { clearTimeout(force); resolve(); });
  it.kill();
});

const server = http.createServer(async (req, res) => {
  const say = (status, body = {}) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
  if (req.method === 'GET') { say(200, { eufy: true, account: existsSync(ACCOUNT) }); return; }
  let text = '';
  for await (const part of req) { text += part; if (text.length > 5000) { say(413); return; } }
  if (req.method === 'DELETE') { await stop(); rmSync(ACCOUNT, { force: true }); rmSync(`${FOLDER}/persistent.json`, { force: true }); say(200); return; }
  try {
    const { username, password, country } = JSON.parse(text);
    if (req.method !== 'POST' || ![username, password, country].every((x) => typeof x === 'string' && x)) throw new Error('incomplete');
    await stop();
    writeFileSync(ACCOUNT, JSON.stringify({ username, password, country, persistentDir: FOLDER, trustedDeviceName: 'Porchlight' }), { mode: 0o600 });
    start();
    say(200);
  } catch { say(400); }
});
server.on('upgrade', (req, socket, head) => {
  const line = net.connect(INSIDE, '127.0.0.1', () => {
    line.write(`GET / HTTP/1.1\r\n${Object.entries(req.headers).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
    line.write(head);
    socket.pipe(line).pipe(socket);
  });
  for (const [one, other] of [[line, socket], [socket, line]]) { one.on('error', () => other.destroy()); one.on('close', () => other.destroy()); }
});
server.listen(Number(PORT), start);
process.on('SIGTERM', async () => { await stop(); process.exit(); });
