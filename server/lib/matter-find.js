// Finds Matter devices by asking every address in the home directly. Normally devices are found with a question to everyone
// at once, but that never leaves Docker Desktop. A question to one address does, and the same service answers it.
import dgram from 'node:dgram';
import { nameBytes, readName } from './companion.js';

const PAIRING = '_matterc._udp.local'; // waiting to be added
const WORKING = '_matter._tcp.local'; // added already, once for every app
const PTR = 12;
const TXT = 16;
const SRV = 33;
const EVERY = 700; // asks again after this, because small devices miss a question now and then
const AT_ONCE = 32;

/** One question, asking to be answered directly instead of to everyone. */
const question = (name, type) => Buffer.concat([Buffer.from([0x4d, 0x54, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), nameBytes(name), Buffer.from([0, type, 0x80, 1])]);

/** Every service in an answer, by its full name: { port, info }. A name without a port was only mentioned. */
export function servicesIn(b) {
  if (b.length < 12 || !(b[2] & 0x80)) return new Map();
  const found = new Map();
  const of = (labels) => { const name = labels.join('.').toLowerCase(); if (!found.has(name)) found.set(name, { port: 0, info: {} }); return found.get(name); };
  let at = 12;
  for (let i = b.readUInt16BE(4); i > 0; i--) at = readName(b, at).end + 4;
  for (let i = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10); i > 0; i--) {
    const { labels, end } = readName(b, at);
    const type = b.readUInt16BE(end);
    const start = end + 10;
    at = start + b.readUInt16BE(end + 8);
    if (type === PTR) of(readName(b, start).labels);
    if (type === SRV) of(labels).port = b.readUInt16BE(start + 4);
    if (type === TXT) for (let p = start; p < at; p += 1 + b[p]) { const [, k, v] = /^([^=]+)=(.*)$/s.exec(b.toString('utf8', p + 1, p + 1 + b[p])) ?? []; if (k) of(labels).info[k.toUpperCase()] = v; }
  }
  return found;
}

/**
 * Asks all these addresses for a service. `fits` says whether an answer is what we're after; the search ends soon after the first.
 * @returns {Promise<{ host: string, port: number, name: string, info: Record<string, string> }[]>}
 */
function ask(hosts, name, { fits, timeout, port = 5353, type = PTR }) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    const known = new Map(); // address and name -> what it said so far
    const hits = new Map();
    const timers = [];
    let over = false;
    const finish = () => { if (over) return; over = true; for (const t of timers) clearTimeout(t); try { socket.close(); } catch { /* it never opened */ } resolve([...hits.values()]); };
    const send = (packet, host) => { if (!over) socket.send(packet, port, host, () => {}); };
    const round = async () => {
      const packet = question(name, type);
      for (let i = 0; i < hosts.length && !over; i += AT_ONCE) {
        for (const h of hosts.slice(i, i + AT_ONCE)) send(packet, h);
        await new Promise((r) => { setTimeout(r, 15); });
      }
      if (!over) timers.push(setTimeout(round, EVERY));
    };
    socket.on('error', finish);
    socket.on('message', (b, from) => {
      if (!hosts.includes(from.address)) return;
      let services;
      try { services = servicesIn(b); } catch { return; }
      for (const [full, { port: at, info }] of services) {
        if (!full.endsWith(name.toLowerCase()) || (type === PTR && full === name.toLowerCase())) continue;
        const key = `${from.address} ${full}`;
        const before = known.get(key);
        const s = { host: from.address, name: full, port: at || before?.port || 0, info: { ...before?.info, ...info } };
        known.set(key, s);
        if (s.port && fits(s)) { hits.set(key, s); timers.push(setTimeout(finish, 300)); }
        // Some only say what they're called, and want to be asked for the rest.
        else if (!before) { send(question(full, SRV), from.address); send(question(full, TXT), from.address); }
      }
    });
    timers.push(setTimeout(finish, timeout));
    socket.bind(() => { round(); });
  });
}

/** Devices that are waiting to be added and go with a code. `fits` gets their long number, of which a typed code only has the start. */
export const findWaiting = (hosts, fits, { timeout = 6000, port } = {}) => ask(hosts, PAIRING, { timeout, port, fits: (s) => s.info.CM !== '0' && s.info.D !== undefined && fits(Number(s.info.D)) });

/** Where a device we added is now. `name` is what it calls itself for us, see `nameOf` in matter.js. */
export async function findAdded(hosts, name, { timeout = 4000, port } = {}) {
  const full = `${name}.${WORKING}`;
  const [hit] = await ask(hosts, full, { timeout, port, type: SRV, fits: () => true });
  return hit ?? null;
}

export const everyAddress = (prefixes) => prefixes.flatMap((p) => Array.from({ length: 254 }, (_, i) => `${p}.${i + 1}`));
