import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';

const PORT = 23;
// What each input is called unless its owner renamed it. The receiver sends its own list if it can.
const INPUTS = { 'SAT/CBL': 'Cable or satellite', DVD: 'DVD', BD: 'Blu-ray', GAME: 'Game', MPLAY: 'Media player', TV: 'TV audio', AUX1: 'AUX 1', AUX2: 'AUX 2', CD: 'CD', PHONO: 'Phono', TUNER: 'Tuner', NET: 'Network', BT: 'Bluetooth' };
const EXTRA = [['MVUP', 'Volume up'], ['MVDOWN', 'Volume down'], ['MSMOVIE', 'Sound mode: Movie'], ['MSMUSIC', 'Sound mode: Music'], ['MSGAME', 'Sound mode: Game'], ['MSDIRECT', 'Sound mode: Direct'], ['MSSTEREO', 'Sound mode: Stereo'], ['MSAUTO', 'Sound mode: Auto'],
  ['MSQUICK1', 'Quick Select 1'], ['MSQUICK2', 'Quick Select 2'], ['MSQUICK3', 'Quick Select 3'], ['MSQUICK4', 'Quick Select 4'], ['MNMEN ON', 'Menu'], ['MNMEN OFF', 'Close menu'], ['MNCUP', 'Menu up'], ['MNCDN', 'Menu down'], ['MNCLT', 'Menu left'], ['MNCRT', 'Menu right'], ['MNENT', 'Menu OK'], ['MNRTN', 'Menu back']].map(([id, name]) => ({ id, name }));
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
    const show = () => {
      const all = Object.keys(names).length ? names : INPUTS;
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps: ['on', 'volume', 'mute', 'source', 'raw'],
        meta: { sources: Object.entries(all).filter(([id]) => !hidden.has(id)).map(([id, name]) => ({ id, name })), extraKeys: EXTRA, maxVolume: max, rawHelp: 'A command from the Denon or Marantz control protocol, such as MSDOLBY DIGITAL.' } }]);
    };
    const later = () => { clearTimeout(redraw); redraw = setTimeout(show, 300); };
    const onLine = (l) => {
      let m;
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
      const beat = setInterval(() => {
        if (Date.now() - l.heard() > 75_000) l.close(); else l.send('ZM?').catch(() => {});
      }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(_, set) {
        const l = await link.need();
        if (set.on) await l.send('ZMON', 1200);
        if (set.on === false) await l.send('ZMOFF');
        if (set.source) await l.send(`SI${set.source}`, 300);
        if ('volume' in set) await l.send(`MV${String(Math.min(set.volume, max)).padStart(2, '0')}`);
        if ('muted' in set) await l.send(set.muted ? 'MUON' : 'MUOFF');
        if (set.key) await l.send(set.key);
        if (set.raw) await l.send(set.raw);
        if (set.source) await l.send('SI?');
      },
      close() { clearTimeout(redraw); link.close(); },
    };
  },
};
