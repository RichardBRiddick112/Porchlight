import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, unescapeXml, xmlValue } from '../server/lib/net.js';

const PORT = 60128;
const INPUTS = { '01': 'Cable or satellite', 10: 'Blu-ray or DVD', '02': 'Game', 11: 'Streaming box', '05': 'PC', '03': 'AUX', 12: 'TV audio', 23: 'CD', 22: 'Phono', 24: 'FM radio', 25: 'AM radio', '2B': 'Network', '2E': 'Bluetooth' };
const EXTRA = [['MVLUP', 'Volume up'], ['MVLDOWN', 'Volume down'], ['LMDMOVIE', 'Sound mode: Movie'], ['LMDMUSIC', 'Sound mode: Music'], ['LMDGAME', 'Sound mode: Game'], ['LMD00', 'Sound mode: Stereo'], ['LMD01', 'Sound mode: Direct'], ['LMDFF', 'Sound mode: Auto'], ['LMD0C', 'Sound mode: All channel stereo'],
  ['OSDMENU', 'Menu'], ['OSDUP', 'Menu up'], ['OSDDOWN', 'Menu down'], ['OSDLEFT', 'Menu left'], ['OSDRIGHT', 'Menu right'], ['OSDENTER', 'Menu OK'], ['OSDEXIT', 'Close menu']].map(([id, name]) => ({ id, name }));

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
  const inputs = [...xml.matchAll(/<selector\s[^>]*>/g)].map(([t]) => t).filter((t) => attr(t, 'value') !== '0' && attr(t, 'id') !== '80')
    .map((t) => ({ id: attr(t, 'id').toUpperCase(), name: attr(t, 'name').trim() })).filter((s) => s.id && s.name);
  return {
    uid: xmlValue(xml, 'macaddress') || xmlValue(xml, 'deviceserial') || '', brand: xmlValue(xml, 'brand') ?? 'Onkyo', model: xmlValue(xml, 'model') ?? /<device id="([^"]+)"/.exec(xml)?.[1] ?? '',
    name: xmlValue(xml, 'friendlyname'), inputs, max: Number(attr(zone, 'volmax')) || 0, half: attr(zone, 'volstep') === '0',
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
  return info ?? (power ? { uid: '', brand: 'Onkyo', model: '', inputs: [], max: 0, half: false } : null);
}
const label = (i) => i.name || [i.brand, i.model].filter(Boolean).join(' ') || 'AV receiver';

export default {
  type: 'onkyo', name: 'Onkyo, Pioneer or Integra receiver', category: 'receiver', ports: [PORT],
  blurb: 'Onkyo and Integra receivers, and Pioneer models from 2016 on.',
  note: 'To let the app switch it on, turn on “Network Standby” in the receiver’s hardware settings.',
  fields: [{ key: 'host', label: 'Receiver address', type: 'address', required: true }],

  async probe({ host, port }) {
    const i = await ask({ host, port });
    return i && { uid: i.uid, name: label(i), config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const i = await ask(config, 5000).catch(() => null);
    if (!i) throw new UserError('No Onkyo, Pioneer or Integra receiver answered there. Make sure it’s switched on.');
    return { uid: i.uid, name: label(i), config: { ...config, name: label(i), model: [i.brand, i.model].filter(Boolean).join(' '), inputs: i.inputs, max: i.max, half: i.half } };
  },

  connect(ctx) {
    const { config } = ctx;
    const max = config.max || 80;
    const scale = config.half ? 2 : 1;
    const sources = config.inputs?.length ? config.inputs : Object.entries(INPUTS).map(([id, name]) => ({ id, name }));
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps: ['on', 'volume', 'mute', 'source', 'raw'], meta: { sources, extraKeys: EXTRA, maxVolume: max, rawHelp: 'An ISCP command, such as LMD80 or SLPOFF.' } }]);
    const onText = (t) => {
      const [, what, value] = /^(PWR|MVL|AMT|SLI)([0-9A-F]{2})$/.exec(t) ?? [];
      if (what === 'PWR') ctx.setState('main', { on: value === '01' });
      if (what === 'MVL') ctx.setState('main', { volume: Math.round(parseInt(value, 16) / scale) });
      if (what === 'AMT') ctx.setState('main', { muted: value === '01' });
      if (what === 'SLI') ctx.setState('main', { source: value });
    };
    const link = keepLink(ctx, async () => {
      const l = await open(config, onText);
      for (const q of ['PWR', 'MVL', 'AMT', 'SLI']) await l.send(`${q}QSTN`);
      const beat = setInterval(() => {
        if (Date.now() - l.heard() > 75_000) l.close(); else l.send('PWRQSTN').catch(() => {});
      }, 30_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(_, set) {
        const l = await link.need();
        if ('on' in set) await l.send(set.on ? 'PWR01' : 'PWR00', set.on ? 1200 : 60);
        if (set.source) { await l.send(`SLI${set.source}`, 300); await l.send('SLIQSTN'); }
        if ('volume' in set) await l.send(`MVL${(Math.min(set.volume, max) * scale).toString(16).toUpperCase().padStart(2, '0')}`);
        if ('muted' in set) await l.send(set.muted ? 'AMT01' : 'AMT00');
        if (set.key) await l.send(set.key);
        if (set.raw) await l.send(set.raw);
      },
      close: link.close,
    };
  },
};
