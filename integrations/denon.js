/*
Denon and Marantz receivers
Version 1.3.0

For AV receivers with a network connection, such as the Denon AVR-X4700H.

## How to connect
1. Connect the receiver to your network, with a cable if you can.
2. In the receiver’s setup menu, open Network and set Network Control to “Always On”. Without it, the app can’t switch the receiver on.
3. Choose the receiver if it was found, or type its address. The receiver shows it in the same menu, under Information.
4. Choose Connect. The app reads the names of your inputs from the receiver.

## Good to know
- Only one app can control it at a time. If it doesn’t connect, close other remote apps and try again.
- For a second TV or set of speakers, make it shared equipment in Settings, Rooms, and add Zone 2 or 3. Not every model can send every input to other zones.
- In other zones, some inputs may stay silent, because many models can’t send every digital sound there. “Same as the main room” plays what the main room plays.
- Custom codes come from Denon’s control protocol document, such as MSDOLBY DIGITAL.
- This was tested against a simulated device, not a real one.

## Denon AVR-X4700H
- Network Control is already “Always On” on a new one. Check it if someone changed the settings.
- The 8K input is the connector marked HDMI 7 (8K). It’s in the list of inputs as “8K”, unless you gave it another name.
- It has Zone 2 and Zone 3. A TV on the HDMI ZONE2 connector shows what’s plugged into HDMI 1 to 6, not HDMI 7.
- When you choose an input for Zone 2, it plays analog sound and plain stereo (2-channel PCM). To hear other sound from HDMI there, set “HDMI Audio” to “PCM” in the receiver’s Zone 2 settings.
- Zone 3 plays analog sound, and plain stereo from the optical and coaxial inputs. It can’t play the sound of an HDMI input by itself.
- With two TVs on the receiver, “More buttons” has a choice between HDMI output 1, 2 or both.
- Zones 2 and 3 start with a volume limit of 70. You can change it in the receiver’s zone settings.

## Version history
- 1.3.0 (2026-12-26): Tells which sound mode is on, which can be shown on a button.
- 1.2.0 (2026-12-24): The 8K input of the 2020 models, such as the AVR-X4700H. Buttons for the HDMI outputs, Eco mode, night listening, more sound modes, Info and Options.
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
  ['MSDOLBY DIGITAL', 'Sound mode: Dolby'], ['MSDTS SURROUND', 'Sound mode: DTS'], ['MSPURE DIRECT', 'Sound mode: Pure Direct'],
  ['MSQUICK1', 'Quick Select 1'], ['MSQUICK2', 'Quick Select 2'], ['MSQUICK3', 'Quick Select 3'], ['MSQUICK4', 'Quick Select 4'], ['MNMEN ON', 'Menu'], ['MNMEN OFF', 'Close menu'], ['MNCUP', 'Menu up'], ['MNCDN', 'Menu down'], ['MNCLT', 'Menu left'], ['MNCRT', 'Menu right'], ['MNENT', 'Menu OK'], ['MNRTN', 'Menu back'], ['MNINF', 'Info'], ['MNOPT', 'Options']].map(([id, name]) => ({ id, name }));
// Not every model has these, so they're only offered once the receiver has answered the question.
const OPTIONAL = [
  { ask: 'VSMONI ?', answer: /^VSMONI/, keys: [['VSMONI1', 'HDMI output 1'], ['VSMONI2', 'HDMI output 2'], ['VSMONIAUTO', 'Both HDMI outputs']] },
  { ask: 'PSDYNVOL ?', answer: /^PSDYNVOL/, keys: [['PSDYNVOL HEV', 'Night listening on'], ['PSDYNVOL OFF', 'Night listening off']] },
  { ask: 'ECO?', answer: /^ECO/, keys: [['ECOON', 'Eco mode on'], ['ECOAUTO', 'Eco mode automatic'], ['ECOOFF', 'Eco mode off']] },
];
// The 2020 models call their 8K input AUX2 in some places and 8K in others.
const OTHER_NAME = { AUX2: '8K', '8K': 'AUX2' };
/** "DOLBY AUDIO-DD+ +DSUR" becomes "Dolby Audio-DD+ +DSUR": long words get small letters, and short ones are mostly abbreviations. */
const inWords = (mode) => mode.trim().replace(/[A-Z]{5,}/g, (w) => w[0] + w.slice(1).toLowerCase());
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

/** Some say “AVR-X2000” and some “Denon AVR-X4700H”. */
const fullName = (brand, model) => (model.toLowerCase().startsWith(brand.toLowerCase()) ? model : `${brand} ${model.replace(/^\*/, '')}`).trim();

/** Newer receivers describe themselves on a web page. Older ones don't, so this is only a bonus. */
async function describe(host) {
  for (const url of [`http://${host}:60006/upnp/desc/aios_device/aios_device.xml`, `http://${host}:8080/description.xml`]) {
    const xml = await request(url, { timeout: 2000 }).catch(() => '');
    if (/denon|marantz/i.test(xmlValue(xml, 'manufacturer') ?? '')) return { uid: xmlValue(xml, 'serialNumber') || xmlValue(xml, 'UDN') || '', name: xmlValue(xml, 'friendlyName') || 'AV receiver', model: fullName(xmlValue(xml, 'manufacturer'), xmlValue(xml, 'modelName') ?? '') };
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
    const offered = new Set(); // what this model has from OPTIONAL
    const now = {}; // the input of each zone, as the receiver last wrote it
    const known = (id) => (!(id in names) && OTHER_NAME[id] in names ? OTHER_NAME[id] : id);
    /** Chooses an input. If the receiver doesn't take the 8K input by one name, it gets the other. */
    const choose = async (l, prefix, id) => {
      const ask = prefix === 'SI' ? 'SI?' : `${prefix}?`;
      now[prefix] = '';
      await l.send(prefix + id, 300);
      await l.send(ask);
      if (id !== '8K' && !(id === 'AUX2' && /^8K$/i.test(names[id] ?? ''))) return;
      for (let n = 0; n < 8 && known(now[prefix]) !== id; n++) await wait(100);
      if (known(now[prefix]) !== id) { await l.send(prefix + OTHER_NAME[id], 300); await l.send(ask); }
    };
    const show = () => {
      const all = Object.keys(names).length ? names : INPUTS;
      const sources = Object.entries(all).filter(([id]) => !hidden.has(id)).map(([id, name]) => ({ id, name }));
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps: ['on', 'volume', 'mute', 'source', 'raw'],
        meta: { sources, extraKeys: [...EXTRA, ...OPTIONAL.filter((o) => offered.has(o)).flatMap((o) => o.keys.map(([id, name]) => ({ id, name })))], maxVolume: max, rawHelp: 'A command from the Denon or Marantz control protocol, such as MSDOLBY DIGITAL.' } },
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
      else if (what === 'SOURCE' || what in INPUTS || known(what) in names) { now[id] = what; ctx.setState(id, { source: known(what) }); }
    };
    const askZones = async (l, ids) => { for (const id of ids) for (const q of ['?', 'MU?']) await l.send(id + q); };
    const onLine = (l) => {
      let m;
      const extra = OPTIONAL.find((o) => o.answer.test(l));
      if (extra && !offered.has(extra)) { offered.add(extra); later(); }
      if ((m = /^(Z[23])(\S.*)$/.exec(l))) zoneSays(m[1], m[2]);
      if (l === 'PWSTANDBY') for (const p of ctx.parts) ctx.setState(p.id, { on: false });
      if (l === 'ZMON') ctx.setState('main', { on: true });
      else if (l === 'ZMOFF' || l === 'PWSTANDBY') ctx.setState('main', { on: false });
      else if ((m = /^MVMAX ?(\d\d)/.exec(l))) { if (Number(m[1]) !== max) { max = Number(m[1]); later(); } }
      else if ((m = /^MV(\d\d)5?$/.exec(l))) ctx.setState('main', { volume: Number(m[1]) });
      else if (l === 'MUON' || l === 'MUOFF') ctx.setState('main', { muted: l === 'MUON' });
      else if ((m = /^SSFUN(\S+) (.+)$/.exec(l))) { names[m[1]] = m[2].trim(); later(); }
      else if ((m = /^SSSOD(\S+) (USE|DEL)$/.exec(l))) { if (m[2] === 'DEL') hidden.add(m[1]); else hidden.delete(m[1]); later(); }
      else if ((m = /^MS(?!QUICK|SMART)(\S.*)$/.exec(l))) ctx.setState('main', { soundMode: inWords(m[1]) });
      else if ((m = /^SI(\S.*)$/.exec(l))) { [, now.SI] = m; ctx.setState('main', { source: known(m[1]) }); }
    };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config, onLine);
      names = {};
      for (const q of ['ZM?', 'MV?', 'MU?', 'SSFUN ?', 'SSSOD ?', 'SI?', 'MS?', ...OPTIONAL.map((o) => o.ask)]) await l.send(q);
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
          if (set.source) await choose(l, id, set.source);
          if ('volume' in set) await l.send(id + String(Math.min(set.volume, max)).padStart(2, '0'));
          if ('muted' in set) await l.send(`${id}MU${set.muted ? 'ON' : 'OFF'}`);
          for (const code of [set.key, set.raw].filter(Boolean)) await l.send(code);
          return;
        }
        if (set.on) await l.send('ZMON', 1200);
        if (set.on === false) await l.send('ZMOFF');
        if (set.source) await choose(l, 'SI', set.source);
        if ('volume' in set) await l.send(`MV${String(Math.min(set.volume, max)).padStart(2, '0')}`);
        if ('muted' in set) await l.send(set.muted ? 'MUON' : 'MUOFF');
        if (set.key) await l.send(set.key);
        if (set.raw) await l.send(set.raw);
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
