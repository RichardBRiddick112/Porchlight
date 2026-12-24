// Govee's own way to control lights inside the home (their "LAN API"): short JSON messages over UDP.
//
// A light listens on 4001 for "who are you?" and on 4003 for everything else. Its answers always go to port 4002 of the sender,
// so all lights share one listener. Behind Docker's network the answers seem to come from Docker itself, and what a light says
// about its state doesn't mention which light it is. That's why only one question is asked at a time.
import dgram from 'node:dgram';
import net from 'node:net';
import { lookup } from 'node:dns/promises';
import { UserError } from '../core/errors.js';

const SCAN = 4001;
const ANSWERS = 4002;
const COMMANDS = 4003;
const PAUSE = 300;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

const users = new Map(); // light address -> how many use it
let socket = null;
let opening = null;
let waiting = null; // the question that's out now
let line = Promise.resolve(); // questions wait here for their turn

function openSocket() {
  opening ??= new Promise((resolve, reject) => {
    const s = dgram.createSocket('udp4');
    s.once('error', (e) => {
      opening = null;
      s.close();
      reject(e.code === 'EADDRINUSE' ? new UserError('Another program on this computer is already talking to Govee lights, such as Home Assistant. Only one can at a time.') : e);
    });
    s.bind(ANSWERS, () => {
      s.removeAllListeners('error');
      s.on('error', () => {});
      socket = s;
      resolve(s);
    });
    s.on('message', (bytes, from) => {
      let msg;
      try { ({ msg } = JSON.parse(bytes.toString('utf8'))); } catch { return; }
      if (!waiting || msg?.cmd !== waiting.cmd || !msg.data) return;
      // An answer straight from another light we know is a late one.
      if (from.address !== waiting.ip && (users.has(from.address) || (msg.data.ip && msg.data.ip !== waiting.ip))) return;
      waiting.done(msg.data);
    });
  });
  return opening;
}

/** @param {string} host */
export const addressOf = async (host) => (net.isIP(host) ? host : (await lookup(host, { family: 4 })).address);

/** Keeps the listener open for a light until the function it returns is called. */
export function hold(ip) {
  users.set(ip, (users.get(ip) ?? 0) + 1);
  let held = true;
  return () => {
    if (!held) return;
    held = false;
    if (users.get(ip) > 1) users.set(ip, users.get(ip) - 1); else users.delete(ip);
    if (users.size || !opening) return;
    const closing = opening;
    opening = null;
    socket = null;
    closing.then((s) => s.close(), () => {});
  };
}

const send = (s, ip, port, cmd, data) => new Promise((resolve, reject) => { s.send(JSON.stringify({ msg: { cmd, data } }), port, ip, (e) => (e ? reject(e) : resolve())); });

/** Tells a light to do something. Lights don't confirm this. */
export async function tell(ip, cmd, data) { await send(socket ?? await openSocket(), ip, COMMANDS, cmd, data); }

function ask(ip, port, cmd, data) {
  const turn = line.then(async () => {
    if (!users.has(ip)) throw new Error('Closed');
    const s = socket ?? await openSocket();
    let tries = 0;
    try {
      return await new Promise((resolve, reject) => {
        waiting = { ip, cmd, done: resolve };
        const again = () => {
          if (tries === 3) return reject(new Error('No answer'));
          tries += 1;
          waiting.timer = setTimeout(again, 600);
          return send(s, ip, port, cmd, data).catch(reject);
        };
        again();
      });
    } finally {
      clearTimeout(waiting.timer);
      waiting = null;
      // Asking twice can bring two answers. The second one mustn't count for the next light.
      if (tries > 1) await pause(PAUSE);
    }
  });
  line = turn.catch(() => {});
  return turn;
}
/** Which light this is: `{ device, sku }`. */
export const identify = (ip) => ask(ip, SCAN, 'scan', { account_topic: 'reserve' });
/** What it's doing: `{ onOff, brightness, color: { r, g, b }, colorTemInKelvin }`. */
export const readStatus = (ip) => ask(ip, COMMANDS, 'devStatus', {});
