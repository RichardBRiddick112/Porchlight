/*
Denon and Marantz receivers
Version 1.1.0

For AV receivers with a network connection.

## How to connect
1. Connect the receiver to your network, with a cable if you can.
2. In the receiver’s setup menu, open Network and set Network Control to “Always On”. Without it, the app can’t switch the receiver on.
3. Choose the receiver if it was found, or type its address. The receiver shows it in the same menu.
4. Choose Connect. The app reads the names of your inputs from the receiver.

## Good to know
- Only one app can control it at a time. If it doesn’t connect, close other remote apps and try again.
- For a second TV or set of speakers, make it shared equipment in Settings, Rooms, and add Zone 2 or 3. Not every model can send every input to other zones.
- Custom codes come from Denon’s control protocol document, such as MSDOLBY DIGITAL.
- This was tested against a simulated device, not a real one.

## Version history
- 1.1.0 (2026-12-23): Zones 2 and 3 can be added, each with its own room.
- 1.0.0 (2026-12-23): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';

const PORT = 23;
// What each input is called unless its owner renamed it. The receiver sends its own list if it can.
const INPUTS = { 'SAT/CBL': 'Cable or satellite', DVD: 'DVD', BD: 'Blu-ray', GAME: 'Game', MPLAY: 'Media player', TV: 'TV audio', AUX1: 'AUX 1', AUX2: 'AUX 2', CD: 'CD', PHONO: 'Phono', TUNER: 'Tuner', NET: 'Network', BT: 'Bluetooth' };
const EXTRA = [['MVUP', 'Volume up'], ['MVDOWN', 'Volume down'], ['MSMOVIE', 'Sound mode: Movie'], ['MSMUSIC', 'Sound mode: Music'], ['MSGAME', 'Sound mode: Game'], ['MSDIRECT', 'Sound mode: Direct'], ['MSSTEREO', 'Sound mode: Stereo'], ['MSAUTO', 'Sound mode: Auto'],
  ['MSQUICK1', 'Quick Select 1'], ['MSQUICK2', 'Quick Select 2'], ['MSQUICK3', 'Quick Select 3'], ['MSQUICK4', 'Quick Select 4'], ['MNMEN ON', 'Menu'], ['MNMEN OFF', 'Close menu'], ['MNCUP', 'Menu up'], ['MNCDN', 'Menu down'], ['MNCLT', 'Menu left'], ['MNCRT', 'Menu right'], ['MNENT', 'Menu OK'], ['MNRTN', 'Menu back']].map(([id, name]) => ({ id, name }));
const ZONES = { Z2: 'Zone 2', Z3: 'Zone 3' };
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** One line-based connection. The receiver sends news by itself, but only takes one or two connections at a time. */
function open({ host, port = PORT }, onLine) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 5000);
    let buffer = '';
    let queue = Promise.resolve();
    let heard = Date.now();
    socket.setEncoding('latin1');
    socket.once('error', reject);
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); r(); }); });
    socket.on('data', (chunk) => {
      heard = Date.now();
      const lines = (buffer + chunk).split('\r');
      buffer = lines.pop().slice(-500);
      for (const l of lines) if (l.trim()) onLine(l.trim());
    });
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.on('error', () => {});
      resolve({
        done, heard: () => heard, close: () => socket.destroy(),
        /** Receivers drop commands that come too quickly, and need a full second after switching on. */
        send(line, pause = 60) {
          const sent = queue.then(() => { if (socket.destroyed) throw new Error('Connection lost'); socket.write(`${line}\r`); });
          queue = sent.catch(() => {}).then(() => wait(pause));
          return sent;
        },
      });
    });
  });
}

/** Newer receivers describe themselves on a web page. Older ones don't, so this is only a bonus. */
async function describe(host) {
  for (const url of [`http://${host}:60006/upnp/desc/aios_device/aios_device.xml`, `http://${host}:8080/description.xml`]) {
    const xml = await request(url, { timeout: 2000 }).catch(() => '');
    if (/denon|marantz/i.test(xmlValue(xml, 'manufacturer') ?? '')) return { uid: xmlValue(xml, 'serialNumber') || xmlValue(xml, 'UDN') || '', name: xmlValue(xml, 'friendlyName') || 'AV receiver', model: `${xmlValue(xml, 'manufacturer')} ${xmlValue(xml, 'modelName') ?? ''}`.trim() };
  }
  return null;
}

async function check(config) {
  let answered;
  const yes = new Promise((r) => { answered = r; });
  const link = await open(config, (l) => { if (/^(PW|ZM)(ON|OFF|STANDBY)$/.test(l)) answered(true); });
  await link.send('PW?');
  const ok = await Promise.race([yes, link.done, wait(2500)]);
  link.close();
  return ok === true;
}

export default {
  type: 'denon', name: 'Denon or Marantz receiver', category: 'receiver', ports: [PORT],
  blurb: 'AV receivers with a network connection.',
  note: 'To let the app switch it on, open the receiver’s setup menu, then Network, and set Network Control to “Always On”.',
  fields: [{ key: 'host', label: 'Receiver address', type: 'address', required: true }],
  parts: { word: 'zone' },

  async probe({ host, port }) {
    if (!await check({ host, port })) return null;
    const about = await describe(host);
    return { uid: about?.uid ?? '', name: about?.name ?? 'Denon or Marantz receiver', config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    if (!await check(config).catch(() => false)) throw new UserError('No Denon or Marantz receiver answered there. Only one app can control it at a time, so close other remote apps and try again.');
    const about = await describe(config.host);
    return { uid: about?.uid ?? '', name: about?.name ?? 'AV receiver', config: { ...config, name: about?.name ?? 'AV receiver', model: about?.model ?? 'Denon or Marantz' } };
  },

  connect(ctx) {
    const { config } = ctx;
    let max = 98;
    let names = {};
    const hidden = new Set();
    let redraw;
    const answered = new Set(); // zones that ever said something
    const show = () => {
      const all = Object.keys(names).length ? names : INPUTS;
      const sources = Object.entries(all).filter(([id]) => !hidden.has(id)).map(([id, name]) => ({ id, name }));
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps: ['on', 'volume', 'mute', 'source', 'raw'],
        meta: { sources, extraKeys: EXTRA, maxVolume: max, rawHelp: 'A command from the Denon or Marantz control protocol, such as MSDOLBY DIGITAL.' } },
      ...ctx.parts.map((p) => ({ nativeId: p.id, name: p.name, kind: 'receiver', model: `${config.model}, ${ZONES[p.id]}`, caps: ['on', 'volume', 'mute', 'source', 'raw'],
        meta: { sources: [...sources, { id: 'SOURCE', name: 'Same as the main room' }], extraKeys: [{ id: `${p.id}UP`, name: 'Volume up' }, { id: `${p.id}DOWN`, name: 'Volume down' }], maxVolume: max, rawHelp: `A command from the Denon or Marantz control protocol, such as ${p.id}SLPOFF.` } }))]);
    };
    const later = () => { clearTimeout(redraw); redraw = setTimeout(show, 300); };
    /** Zones 2 and 3 use one prefix for everything: Z2ON, Z250, Z2MUOFF and Z2CD. */
    const zoneSays = (id, what) => {
      answered.add(id);
      if (what === 'ON' || what === 'OFF') ctx.setState(id, { on: what === 'ON' });
      else if (/^\d\d5?$/.test(what)) ctx.setState(id, { volume: Number(what.slice(0, 2)) });
      else if (what === 'MUON' || what === 'MUOFF') ctx.setState(id, { muted: what === 'MUON' });
      else if (what === 'SOURCE' || what in INPUTS || what in names) ctx.setState(id, { source: what });
    };
    const askZones = async (l, ids) => { for (const id of ids) for (const q of ['?', 'MU?']) await l.send(id + q); };
    const onLine = (l) => {
      let m;
      if ((m = /^(Z[23])(\S.*)$/.exec(l))) zoneSays(m[1], m[2]);
      if (l === 'PWSTANDBY') for (const p of ctx.parts) ctx.setState(p.id, { on: false });
      if (l === 'ZMON') ctx.setState('main', { on: true });
      else if (l === 'ZMOFF' || l === 'PWSTANDBY') ctx.setState('main', { on: false });
      else if ((m = /^MVMAX ?(\d\d)/.exec(l))) { if (Number(m[1]) !== max) { max = Number(m[1]); later(); } }
      else if ((m = /^MV(\d\d)5?$/.exec(l))) ctx.setState('main', { volume: Number(m[1]) });
      else if (l === 'MUON' || l === 'MUOFF') ctx.setState('main', { muted: l === 'MUON' });
      else if ((m = /^SSFUN(\S+) (.+)$/.exec(l))) { names[m[1]] = m[2].trim(); later(); }
      else if ((m = /^SSSOD(\S+) (USE|DEL)$/.exec(l))) { if (m[2] === 'DEL') hidden.add(m[1]); else hidden.delete(m[1]); later(); }
      else if ((m = /^SI(\S.*)$/.exec(l))) ctx.setState('main', { source: m[1] });
    };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config, onLine);
      names = {};
      for (const q of ['ZM?', 'MV?', 'MU?', 'SI?', 'SSFUN ?', 'SSSOD ?']) await l.send(q);
      await askZones(l, ctx.parts.map((p) => p.id));
      const beat = setInterval(() => {
        if (Date.now() - l.heard() > 75_000) l.close(); else l.send('ZM?').catch(() => {});
      }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        if (id !== 'main') {
          if ('on' in set) await l.send(id + (set.on ? 'ON' : 'OFF'), set.on ? 1200 : 60);
          if (set.source) await l.send(id + set.source, 300);
          if ('volume' in set) await l.send(id + String(Math.min(set.volume, max)).padStart(2, '0'));
          if ('muted' in set) await l.send(`${id}MU${set.muted ? 'ON' : 'OFF'}`);
          for (const code of [set.key, set.raw].filter(Boolean)) await l.send(code);
          if (set.source) await l.send(`${id}?`);
          return;
        }
        if (set.on) await l.send('ZMON', 1200);
        if (set.on === false) await l.send('ZMOFF');
        if (set.source) await l.send(`SI${set.source}`, 300);
        if ('volume' in set) await l.send(`MV${String(Math.min(set.volume, max)).padStart(2, '0')}`);
        if ('muted' in set) await l.send(set.muted ? 'MUON' : 'MUOFF');
        if (set.key) await l.send(set.key);
        if (set.raw) await l.send(set.raw);
        if (set.source) await l.send('SI?');
      },
      refresh() { show(); link.need().then((l) => askZones(l, ctx.parts.map((p) => p.id))).catch(() => {}); },
      /** Models without a zone stay silent about it. A receiver that says nothing at all may be asleep, so then both are offered. */
      async find() {
        const l = await link.need();
        await askZones(l, Object.keys(ZONES));
        await wait(700);
        return Object.entries(ZONES).filter(([id]) => !answered.size || answered.has(id)).map(([id, name]) => ({ id, name: `${config.name} ${name.toLowerCase()}`, about: name }));
      },
      close() { clearTimeout(redraw); link.close(); },
    };
  },
};
