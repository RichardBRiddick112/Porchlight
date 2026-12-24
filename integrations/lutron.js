/*
Lutron RadioRA 2
Version 1.0.0

For lights, fans and shades on a RadioRA 2 main repeater.

## How to connect
1. Find the main repeater’s address. It’s in the RadioRA 2 software, or in your router’s list of devices, and looks like 192.168.1.20.
2. Type the address here. Leave the login and password empty unless you changed them. The usual ones are lutron and integration.
3. Choose Connect.
4. Choose “Add loads”. The app asks the repeater for its list, which can take a minute.
5. Tick the loads you want, and pick a room for each.

## Good to know
- No list? Choose “Add a load by its number” and type its Integration ID. It’s in the Integration Report in the RadioRA 2 software.
- Each load’s type can be changed later in its settings, for example when a dimmer turns out to be a fan.
- Keypads, Pico remotes and motion sensors aren’t supported yet.
- RadioRA 3 has its own integration, “Lutron RadioRA 3”.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, request, unescapeXml } from '../server/lib/net.js';

const PORT = 23;
const REFUSED = 'The main repeater didn’t accept that login. Check it in the RadioRA 2 software, under Integration.';
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

// What each type of load turns into. Fans have four speeds; motors only understand open, close and stop.
const LOADS = {
  dimmer: { name: 'Dimmer', kind: 'light', caps: ['on', 'brightness'] },
  switched: { name: 'Light switch', kind: 'light', caps: ['on'] },
  outlet: { name: 'Outlet or other', kind: 'switch', caps: ['on'] },
  fan: { name: 'Ceiling fan', kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 4 } },
  shade: { name: 'Shade', kind: 'cover', caps: ['position', 'coverMove'] },
  motor: { name: 'Motor or screen', kind: 'cover', caps: ['coverMove'] },
};

/** Takes the control codes out of a telnet stream and says no to whatever they ask for. */
export function telnet(socket) {
  let kept = Buffer.alloc(0);
  return (chunk) => {
    const data = Buffer.concat([kept, chunk]);
    const text = [];
    let i = 0;
    for (; i < data.length; i += 1) {
      if (data[i] !== 255) { text.push(data[i]); continue; }
      if (i + 1 >= data.length) break;
      const verb = data[i + 1];
      if (verb < 251 || verb > 254) { i += 1; continue; }
      if (i + 2 >= data.length) break;
      // 251 and 252 say what the other side does, 253 and 254 what it wants from us.
      if (verb === 251 || verb === 253) socket.write(Buffer.from([255, verb === 251 ? 254 : 252, data[i + 2]]));
      i += 2;
    }
    kept = data.subarray(i);
    return Buffer.from(text).toString('latin1');
  };
}

/** Signs in and stays connected. The repeater reports every change by itself, also ones made at a wall switch. */
function open({ host, port = PORT, user, password }, onLine) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const read = telnet(socket);
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 10_000);
    let buffer = '';
    let stage = 'login';
    let queue = Promise.resolve();
    let heard = Date.now();
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); reject(new Error('Connection closed')); r(); }); });
    socket.on('error', reject);
    const link = {
      done, heard: () => heard, close: () => socket.destroy(),
      send(line) {
        const sent = queue.then(() => { if (socket.destroyed) throw new Error('Connection lost'); socket.write(`${line}\r\n`); });
        queue = sent.catch(() => {}).then(() => wait(30));
        return sent;
      },
    };
    const refuse = () => { reject(new UserError(REFUSED)); socket.destroy(); };
    socket.on('data', (chunk) => {
      heard = Date.now();
      buffer += read(chunk);
      if (stage === 'login' && /login:\s*$/i.test(buffer)) { stage = 'password'; buffer = ''; socket.write(`${user}\r\n`); return; }
      if (stage === 'password' && /password:\s*$/i.test(buffer)) { stage = 'answer'; buffer = ''; socket.write(`${password}\r\n`); return; }
      if (stage === 'answer') {
        if (/[GQ]NET>\s*$/.test(buffer)) { stage = 'ready'; buffer = ''; clearTimeout(timer); resolve(link); } else if (/login:\s*$|bad login|login incorrect/i.test(buffer)) refuse();
        return;
      }
      if (stage !== 'ready') return;
      const lines = buffer.split(/[\r\n]+/);
      buffer = lines.pop().slice(-500);
      for (const l of lines) { const line = l.replace(/^(\s*[GQ]NET>\s*)+/, '').trim(); if (line) onLine(line); }
    });
  });
}

const attrs = (tag) => Object.fromEntries([...tag.matchAll(/([\w:]+)="([^"]*)"/g)].map(([, k, v]) => [k, unescapeXml(v).trim()]));
const typeOf = (t = '') => {
  if (/SHADE|SIVOIA/.test(t)) return 'shade';
  if (t === 'MOTOR') return 'motor';
  if (t === 'CEILING_FAN_TYPE') return 'fan';
  if (/^NON_DIM|^RELAY_LIGHTING$/.test(t)) return 'switched';
  if (/^CCO_|EXHAUST_FAN|SWITCHED_MOTOR|RECEPTACLE/.test(t)) return 'outlet';
  return 'dimmer';
};
/** Reads the loads and the rooms they're in from the setup file the repeater keeps. Rooms can be inside other areas. */
export function readLoads(xml) {
  const rooms = [];
  const loads = [];
  for (const [tag, end, area, output] of xml.matchAll(/<(\/)?(?:(Area)|(Output))(?=[\s/>])[^>]*>/g)) {
    if (area && end) rooms.pop();
    else if (area && !tag.endsWith('/>')) rooms.push(attrs(tag).Name ?? '');
    else if (output && !end) {
      const a = attrs(tag);
      // The outermost area is the whole house, so it says nothing about the room.
      if (Number(a.IntegrationID) > 0) loads.push({ id: a.IntegrationID, name: a.Name || `Load ${a.IntegrationID}`, kind: typeOf(a.OutputType), area: rooms.length > 1 ? rooms.at(-1) : '' });
    }
  }
  return loads;
}

export default {
  type: 'lutron', name: 'Lutron RadioRA 2', category: 'lights', shared: true,
  blurb: 'Lights, fans and shades on a RadioRA 2 main repeater.',
  note: 'You need the address of the main repeater. After connecting, you add its loads and choose a room for each one. For RadioRA 3, choose “Lutron RadioRA 3” instead.',
  fields: [
    { key: 'host', label: 'Main repeater address', type: 'address', required: true },
    { key: 'user', label: 'Login', type: 'text', help: 'Leave this empty for the usual one, “lutron”.' },
    { key: 'password', label: 'Password', type: 'password', help: 'Leave this empty for the usual one, “integration”.' },
  ],
  parts: {
    word: 'load',
    kinds: Object.entries(LOADS).map(([value, l]) => ({ value, name: l.name })),
    manual: { label: 'Integration ID', help: 'The number of this load in the RadioRA 2 software. It’s in the Integration Report.' },
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, webPort: input.webPort, user: input.user || 'lutron', password: input.password || 'integration' };
    let link;
    try { link = await open(config, () => {}); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No RadioRA 2 main repeater answered there. Check the address, and that its network cable is plugged in.');
    }
    link.close();
    return { uid: config.host, name: 'RadioRA 2', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const last = {}; // the level a light had before it went off
    const waiting = new Set();
    const typeFor = (id) => ctx.parts.find((p) => p.id === id)?.kind;
    const show = () => ctx.setDevices(ctx.parts.map((p) => { const l = LOADS[p.kind] ?? LOADS.dimmer; return { nativeId: p.id, name: p.name, kind: l.kind, caps: l.caps, meta: l.meta, model: `Lutron, ID ${p.id}` }; }));
    const onLine = (l) => {
      for (const w of waiting) w(l);
      const [, id, value] = /^~OUTPUT,(\d+),1,([\d.]+)/.exec(l) ?? [];
      if (!id) return;
      const level = Math.round(Number(value));
      const kind = LOADS[typeFor(id)]?.kind;
      if (kind === 'cover') { ctx.setState(id, { position: level }); return; }
      if (level > 0) last[id] = level;
      ctx.setState(id, { on: level > 0, ...(level > 0 ? { [kind === 'fan' ? 'speed' : 'brightness']: level } : {}) });
    };
    const ask = async (l) => { for (const p of ctx.parts) await l.send(`?OUTPUT,${p.id},1`); };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config, onLine);
      await l.send('#MONITORING,12,2'); // no more prompts between the lines
      await l.send('#MONITORING,5,1'); // news about every load
      await ask(l);
      const beat = setInterval(() => {
        if (Date.now() - l.heard() > 75_000) l.close(); else l.send('?SYSTEM,1').catch(() => {});
      }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        const to = (level) => l.send(`#OUTPUT,${id},1,${level}`);
        if (set.move) await l.send(`#OUTPUT,${id},${{ open: 2, close: 3, stop: 4 }[set.move]}`);
        else if ('position' in set) await to(set.position);
        else if (set.on === false) await to(0);
        else {
          const kind = typeFor(id);
          const steady = kind === 'dimmer' || kind === 'fan';
          await to(steady ? set.brightness ?? set.speed ?? last[id] ?? 100 : 100);
        }
        if (set.move === 'stop') await l.send(`?OUTPUT,${id},1`);
      },
      refresh() { show(); link.need().then(ask).catch(() => {}); },
      /** The repeater keeps its whole setup as one file, which can be large and slow to arrive. */
      async find() {
        const xml = await request(`http://${config.host}:${config.webPort ?? 80}/DbXmlInfo.xml`, { timeout: 60_000 }).catch(() => '');
        const loads = readLoads(xml);
        if (!loads.length) throw new UserError('The main repeater didn’t send its list of loads. You can add them by their number instead.');
        return loads;
      },
      /** Refuses a number the repeater says it doesn't have. */
      async check(part) {
        const l = await link.need();
        let stop;
        const answer = new Promise((resolve) => {
          const listen = (line) => { if (line.startsWith(`~OUTPUT,${part.id},`)) resolve(true); if (/^~ERROR,\s*2\b/.test(line)) resolve(false); };
          waiting.add(listen);
          stop = () => waiting.delete(listen);
        });
        try {
          await l.send(`?OUTPUT,${part.id},1`);
          if (await Promise.race([answer, wait(2000)]) === false) throw new UserError(`The main repeater has no load with number ${part.id}. Look it up in the Integration Report.`);
        } finally { stop(); }
      },
      close: link.close,
    };
  },
};
