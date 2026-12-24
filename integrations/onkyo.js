/*
Onkyo, Pioneer and Integra receivers
Version 1.1.0

For Onkyo and Integra receivers, and Pioneer models from 2016 on.

## How to connect
1. Connect the receiver to your network.
2. In its hardware settings, turn on “Network Standby”. Without it, the app can’t switch the receiver on.
3. Choose the receiver if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
4. Choose Connect. The app reads the inputs from the receiver.

## Good to know
- For a second TV or set of speakers, make it shared equipment in Settings, Rooms, and add Zone 2 or 3.
- Pioneer receivers from before about 2016 use a different language and aren’t supported.
- Custom codes are ISCP commands, such as LMD80.
- This was tested against a simulated device, not a real one.

## Version history
- 1.1.0 (2026-12-23): Zones 2 and 3 can be added, each with its own room.
- 1.0.0 (2026-12-23): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, unescapeXml, xmlValue } from '../server/lib/net.js';

const PORT = 60128;
const INPUTS = { '01': 'Cable or satellite', 10: 'Blu-ray or DVD', '02': 'Game', 11: 'Streaming box', '05': 'PC', '03': 'AUX', 12: 'TV audio', 23: 'CD', 22: 'Phono', 24: 'FM radio', 25: 'AM radio', '2B': 'Network', '2E': 'Bluetooth' };
const EXTRA = [['MVLUP', 'Volume up'], ['MVLDOWN', 'Volume down'], ['LMDMOVIE', 'Sound mode: Movie'], ['LMDMUSIC', 'Sound mode: Music'], ['LMDGAME', 'Sound mode: Game'], ['LMD00', 'Sound mode: Stereo'], ['LMD01', 'Sound mode: Direct'], ['LMDFF', 'Sound mode: Auto'], ['LMD0C', 'Sound mode: All channel stereo'],
  ['OSDMENU', 'Menu'], ['OSDUP', 'Menu up'], ['OSDDOWN', 'Menu down'], ['OSDLEFT', 'Menu left'], ['OSDRIGHT', 'Menu right'], ['OSDENTER', 'Menu OK'], ['OSDEXIT', 'Close menu']].map(([id, name]) => ({ id, name }));

// Every zone has its own words for power, volume, mute and input.
const ZONES = {
  main: { on: 'PWR', volume: 'MVL', muted: 'AMT', source: 'SLI' },
  zone2: { on: 'ZPW', volume: 'ZVL', muted: 'ZMT', source: 'SLZ' },
  zone3: { on: 'PW3', volume: 'VL3', muted: 'MT3', source: 'SL3' },
};
const WORDS = Object.fromEntries(Object.entries(ZONES).flatMap(([id, z]) => Object.entries(z).map(([what, word]) => [word, [id, what]])));

/** Each message is a short text command inside a 16-byte envelope. */
export function wrap(text, end = '\r\n') {
  const body = Buffer.from(`!1${text}${end}`);
  const head = Buffer.alloc(16);
  head.write('ISCP');
  head.writeUInt32BE(16, 4);
  head.writeUInt32BE(body.length, 8);
  head[12] = 1;
  return Buffer.concat([head, body]);
}
export function unwrapper(onText) {
  let buffer = Buffer.alloc(0);
  return (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 16) {
      if (buffer.toString('latin1', 0, 4) !== 'ISCP') throw new Error('Not an Onkyo message');
      const size = buffer.readUInt32BE(4) + buffer.readUInt32BE(8);
      if (size > 1_000_000) throw new Error('Message too long');
      if (buffer.length < size) return;
      onText(buffer.toString('utf8', buffer.readUInt32BE(4), size).replace(/^!./, '').replace(/[\x1a\r\n\0]+$/, ''));
      buffer = buffer.subarray(size);
    }
  };
}

function open({ host, port = PORT }, onText) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 5000);
    const read = unwrapper(onText);
    let queue = Promise.resolve();
    let heard = Date.now();
    socket.once('error', reject);
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); r(); }); });
    socket.on('data', (c) => { heard = Date.now(); try { read(c); } catch { socket.destroy(); } });
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.on('error', () => {});
      resolve({ done, heard: () => heard, close: () => socket.destroy(), send(text, pause = 60) {
        const sent = queue.then(() => { if (socket.destroyed) throw new Error('Connection lost'); socket.write(wrap(text)); });
        queue = sent.catch(() => {}).then(() => new Promise((r) => { setTimeout(r, pause); }));
        return sent;
      } });
    });
  });
}

/** The receiver's own description lists its name, its inputs and how its volume is counted. */
function readInfo(xml) {
  const zone = /<zone\s[^>]*\bid="1"[^>]*>/.exec(xml)?.[0] ?? '';
  const attr = (tag, name) => unescapeXml(new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1] ?? '');
  const zones = [2, 3].filter((n) => new RegExp(`<zone\\s(?=[^>]*\\bid="${n}")(?=[^>]*\\bvalue="1")`).test(xml)).map((n) => `zone${n}`);
  const inputs = [...xml.matchAll(/<selector\s[^>]*>/g)].map(([t]) => t).filter((t) => attr(t, 'value') !== '0' && attr(t, 'id') !== '80')
    .map((t) => ({ id: attr(t, 'id').toUpperCase(), name: attr(t, 'name').trim() })).filter((s) => s.id && s.name);
  return {
    uid: xmlValue(xml, 'macaddress') || xmlValue(xml, 'deviceserial') || '', brand: xmlValue(xml, 'brand') ?? 'Onkyo', model: xmlValue(xml, 'model') ?? /<device id="([^"]+)"/.exec(xml)?.[1] ?? '',
    name: xmlValue(xml, 'friendlyname'), inputs, max: Number(attr(zone, 'volmax')) || 0, half: attr(zone, 'volstep') === '0', zones,
  };
}

async function ask(config, wait = 3000) {
  let answer;
  const reply = new Promise((r) => { answer = r; });
  let power = false;
  const link = await open(config, (t) => { if (/^PWR(00|01)/.test(t)) power = true; if (/^NRI</.test(t)) answer(readInfo(t.slice(3))); });
  await link.send('PWRQSTN');
  await link.send('NRIQSTN');
  const info = await Promise.race([reply, link.done, new Promise((r) => { setTimeout(r, wait); })]);
  link.close();
  return info ?? (power ? { uid: '', brand: 'Onkyo', model: '', inputs: [], max: 0, half: false, zones: [] } : null);
}
const label = (i) => i.name || [i.brand, i.model].filter(Boolean).join(' ') || 'AV receiver';

export default {
  type: 'onkyo', name: 'Onkyo, Pioneer or Integra receiver', category: 'receiver', ports: [PORT],
  blurb: 'Onkyo and Integra receivers, and Pioneer models from 2016 on.',
  note: 'To let the app switch it on, turn on “Network Standby” in the receiver’s hardware settings.',
  fields: [{ key: 'host', label: 'Receiver address', type: 'address', required: true }],
  parts: { word: 'zone' },

  async probe({ host, port }) {
    const i = await ask({ host, port });
    return i && { uid: i.uid, name: label(i), config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const i = await ask(config, 5000).catch(() => null);
    if (!i) throw new UserError('No Onkyo, Pioneer or Integra receiver answered there. Make sure it’s switched on.');
    return { uid: i.uid, name: label(i), config: { ...config, name: label(i), model: [i.brand, i.model].filter(Boolean).join(' '), inputs: i.inputs, max: i.max, half: i.half, zones: i.zones } };
  },

  connect(ctx) {
    const { config } = ctx;
    const max = config.max || 80;
    const scale = config.half ? 2 : 1;
    const sources = config.inputs?.length ? config.inputs : Object.entries(INPUTS).map(([id, name]) => ({ id, name }));
    const caps = ['on', 'volume', 'mute', 'source', 'raw'];
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps, meta: { sources, extraKeys: EXTRA, maxVolume: max, rawHelp: 'An ISCP command, such as LMD80 or SLPOFF.' } },
      ...ctx.parts.map((p) => ({ nativeId: p.id, name: p.name, kind: 'receiver', model: `${config.model}, ${p.id.replace('zone', 'Zone ')}`, caps, meta: {
        sources: [...sources, { id: '80', name: 'Same as the main room' }], maxVolume: max, rawHelp: `An ISCP command, such as ${ZONES[p.id].volume}UP.`,
        extraKeys: [{ id: `${ZONES[p.id].volume}UP`, name: 'Volume up' }, { id: `${ZONES[p.id].volume}DOWN`, name: 'Volume down' }] } }))]);
    show();
    const onText = (t) => {
      const [, what, value] = /^(\w{3})([0-9A-F]{2})$/.exec(t) ?? [];
      if (!Object.hasOwn(WORDS, what ?? '')) return;
      const [id, about] = WORDS[what];
      ctx.setState(id, { [about]: about === 'volume' ? Math.round(parseInt(value, 16) / scale) : about === 'source' ? value : value === '01' });
    };
    const ask = async (l) => { for (const id of ['main', ...ctx.parts.map((p) => p.id)]) for (const word of Object.values(ZONES[id])) await l.send(`${word}QSTN`); };
    const link = keepLink(ctx, async () => {
      const l = await open(config, onText);
      await ask(l);
      const beat = setInterval(() => {
        if (Date.now() - l.heard() > 75_000) l.close(); else l.send('PWRQSTN').catch(() => {});
      }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        const z = ZONES[id];
        if ('on' in set) await l.send(z.on + (set.on ? '01' : '00'), set.on ? 1200 : 60);
        if (set.source) { await l.send(z.source + set.source, 300); await l.send(`${z.source}QSTN`); }
        if ('volume' in set) await l.send(`${z.volume}${(Math.min(set.volume, max) * scale).toString(16).toUpperCase().padStart(2, '0')}`);
        if ('muted' in set) await l.send(z.muted + (set.muted ? '01' : '00'));
        if (set.key) await l.send(set.key);
        if (set.raw) await l.send(set.raw);
      },
      refresh() { show(); link.need().then(ask).catch(() => {}); },
      /** Receivers added before zones were supported haven't said which ones they have, so then both are offered. */
      async find() {
        return (config.zones ?? ['zone2', 'zone3']).map((id) => ({ id, name: `${config.name} ${id.replace('zone', 'zone ')}`, about: id.replace('zone', 'Zone ') }));
      },
      close: link.close,
    };
  },
};
