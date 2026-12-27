/*
Broadlink
Version 1.0.0

For Broadlink’s infrared remotes: RM mini 3, RM4 mini, RM4C, RM4 TV mate, RM pro and RM4 pro. They send the signals of an ordinary remote control, so TVs, receivers and cable boxes without a network work too.

## How to connect
1. Set the Broadlink up in its own app first, so it’s on your Wi-Fi.
2. In that app, open the device’s settings and turn off “Lock device”.
3. Look up its address in your router’s list of devices, type it here and choose Connect.
4. Choose “Add a device” for each thing it controls. Pick its brand to use codes that are already known, or teach it the buttons from its remote.

## Teaching buttons
- Choose a button, then Learn. Hold the remote a few inches from the Broadlink and press the button briefly.
- Codes copied from elsewhere work too: Pronto codes, which start with 0000, and Global Caché ones, which start with sendir.

## Good to know
- Infrared only goes one way. The app shows what it last sent, not what the device is really doing.
- The Broadlink has to see the equipment, just like a remote.
- The radio signals (RF) of the pro models aren’t used, and neither are Broadlink’s plugs and lamps.
- A few brands, such as Bang & Olufsen, use a faster signal that a Broadlink can’t send.
- This was tested against a simulated Broadlink, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createCipheriv, createDecipheriv, randomInt } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { plan, readIr, REMOTE_KINDS, remoteDevice } from '../server/core/remote.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { askUdp } from '../server/lib/udp.js';

const PORT = 80;
const TICK = 32.84; // microseconds
const FIRST_KEY = Buffer.from('097628343fe99e23765c1513accf8b02', 'hex'); // every Broadlink starts with this one, and then gives its own
const IV = Buffer.from('562e17996d093d28ddb3ba695a2e6f58', 'hex');
const OLDER = [0x2737, 0x278f, 0x27b7, 0x27c2, 0x27c7, 0x27cc, 0x27cd, 0x27d0, 0x27d1, 0x27d3, 0x27dc, 0x27de, 0x2712, 0x272a, 0x273d, 0x277c, 0x2783, 0x2787, 0x278b, 0x2797, 0x279d, 0x27a1, 0x27a6, 0x27a9, 0x27c3];
const NEWER = [0x5f36, 0x6507, 0x6508, 0x51da, 0x5209, 0x520c, 0x520d, 0x5211, 0x5212, 0x5216, 0x521c, 0x6070, 0x610e, 0x610f, 0x62bc, 0x62be, 0x6364, 0x648d, 0x6539, 0x653a, 0x520b, 0x5213, 0x5218, 0x6026, 0x6184, 0x61a2, 0x649b, 0x653c];
const NOTHING_YET = [0xfffb, 0xfff6]; // no press has been seen
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const checksum = (b) => b.reduce((a, x) => a + x, 0xbeaf) & 0xffff;

async function hello({ host, port = PORT }, options) {
  const q = Buffer.alloc(0x30);
  q[0x26] = 6;
  q.writeUInt16LE(checksum(q), 0x20);
  return askUdp(host, port, q, (a) => (a.length >= 0x40 ? { type: a.readUInt16LE(0x34), mac: a.subarray(0x3a, 0x40), name: a.subarray(0x40, 0x7f).toString().split('\0')[0], locked: a[0x7f] === 1 } : undefined), options);
}

/** One Broadlink. It gives a key of its own, which is asked for again when it has restarted. */
class Remote {
  constructor(place, about) { Object.assign(this, { place, about, session: null, count: randomInt(0x8000), turn: Promise.resolve() }); }
  async packet(kind, payload, { key, id }) {
    this.count = (this.count + 1) & 0x7fff;
    const head = Buffer.alloc(0x38);
    Buffer.from('5aa5aa555aa5aa55', 'hex').copy(head);
    head.writeUInt16LE(this.about.type, 0x24);
    head.writeUInt16LE(kind, 0x26);
    head.writeUInt16LE(this.count | 0x8000, 0x28);
    this.about.mac.copy(head, 0x2a);
    head.writeUInt32LE(id, 0x30);
    head.writeUInt16LE(checksum(payload), 0x34);
    const c = createCipheriv('aes-128-cbc', key, IV).setAutoPadding(false);
    const all = Buffer.concat([head, c.update(Buffer.concat([payload, Buffer.alloc((16 - payload.length % 16) % 16)])), c.final()]);
    all.writeUInt16LE(checksum(all), 0x20);
    const a = await askUdp(this.place.host, this.place.port ?? PORT, all, (m) => (m.length >= 0x38 ? m : undefined), { tries: 4, wait: 1000 });
    const error = a.readUInt16LE(0x22);
    if (error) throw Object.assign(new Error(`Broadlink answered with ${error.toString(16)}`), { said: error });
    const d = createDecipheriv('aes-128-cbc', key, IV).setAutoPadding(false);
    const body = a.subarray(0x38);
    return Buffer.concat([d.update(body.subarray(0, body.length - body.length % 16)), d.final()]);
  }
  async signIn() {
    const p = Buffer.alloc(0x50);
    p.fill(0x31, 0x04, 0x14);
    p[0x1e] = 1;
    p[0x2d] = 1;
    p.write('Porchlight', 0x30);
    const a = await this.packet(0x65, p, { key: FIRST_KEY, id: 0 });
    this.session = { id: a.readUInt32LE(0), key: Buffer.from(a.subarray(4, 0x14)) };
  }
  /** One thing at a time, and once more with a fresh key if the old one no longer works. */
  ask(command, data = Buffer.alloc(0)) {
    const job = this.turn.then(async () => {
      const newer = NEWER.includes(this.about.type);
      const head = Buffer.alloc(newer ? 6 : 4);
      if (newer) head.writeUInt16LE(data.length + 4, 0);
      head.writeUInt32LE(command, newer ? 2 : 0);
      for (let again = true; ; again = false) {
        if (!this.session) await this.signIn();
        try {
          const a = await this.packet(0x6a, Buffer.concat([head, data]), this.session);
          return newer ? a.subarray(6, a.readUInt16LE(0) + 2) : a.subarray(4);
        } catch (e) {
          if (!again || e.said === undefined || NOTHING_YET.includes(e.said)) throw e;
          this.session = null;
        }
      }
    });
    this.turn = job.then(() => {}, () => {});
    return job;
  }
}

/** Global Caché's codes shorten pairs of pulses they had before to a letter. This writes them all out. */
function pulsesOf(text) {
  const known = [];
  const out = [];
  for (const m of text.matchAll(/([A-O])|(\d+),(\d+)/g)) {
    const pair = m[1] ? known[m[1].charCodeAt(0) - 65] : [Number(m[2]), Number(m[3])];
    if (!pair) throw new UserError('That code isn’t complete. Copy all of it, then try again.');
    if (!m[1] && known.length < 15 && !known.some((k) => k[0] === pair[0] && k[1] === pair[1])) known.push(pair);
    out.push(...pair);
  }
  return out;
}
/** Turns a saved code into what a Broadlink sends. */
export function toBroadlink(code, times = 1) {
  const [, , , freq, repeat, offset, ...rest] = readIr(code).split(',');
  if (Number(freq) > 60_000) throw new UserError('A Broadlink can’t send this code, because the signal is too fast for it.');
  const once = pulsesOf(rest.join(','));
  const all = [...once];
  for (let n = Math.min(20, Math.max(Number(repeat), times)); n > 1; n--) all.push(...once.slice(Number(offset) - 1));
  const bytes = all.flatMap((p) => { const t = Math.max(1, Math.round(p * 1e6 / Number(freq) / TICK)); return t > 255 ? [0, t >> 8 & 255, t & 255] : [t]; });
  return Buffer.from([0x26, 0, bytes.length & 255, bytes.length >> 8, ...bytes]);
}
/** Turns a learned press into the way codes are saved. */
export function fromBroadlink(data) {
  if (data[0] !== 0x26) throw new UserError('That was a radio signal, not infrared. This app can’t use those.');
  const out = [];
  const end = Math.min(data.length, 4 + data.readUInt16LE(2));
  for (let i = 4; i < end; i++) {
    let t = data[i];
    if (!t) { if (i + 2 >= end) break; t = data.readUInt16BE(i + 1); i += 2; }
    if (t) out.push(Math.max(1, Math.min(50_000, Math.round(t * TICK * 0.038))));
  }
  if (out.length % 2) out.push(1500);
  if (out.length < 8) throw new UserError('That press didn’t come through completely. Please try again.');
  return readIr(`sendir,1:1,1,38000,1,1,${out.join(',')}`);
}

export default {
  type: 'broadlink', name: 'Broadlink', category: 'hubs', shared: true,
  blurb: 'Broadlink RM infrared remotes, for TVs, receivers and cable boxes that only have a remote control.',
  note: 'After connecting, you add each device it controls, choose its room, and teach it the buttons from its remote.',
  fields: [{ key: 'host', label: 'Broadlink address', type: 'address', required: true }],
  parts: { word: 'device', kinds: REMOTE_KINDS, outputs: true },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, seen: input.seen };
    const about = await hello(config).catch(() => null);
    if (!about) throw new UserError('No Broadlink answered there. Check the address, and that it’s on the same network as this app.');
    if (!OLDER.includes(about.type) && !NEWER.includes(about.type)) throw new UserError('This Broadlink has no infrared remote that this app knows. Plugs and lamps from Broadlink aren’t supported.');
    if (about.locked) throw new UserError('This Broadlink is locked. In the Broadlink app, open its settings and turn off “Lock device”, then try again.');
    try { await new Remote(config, about).signIn(); } catch { throw new UserError('The Broadlink didn’t let this app in. In the Broadlink app, open its settings and turn off “Lock device”, then try again.'); }
    return { uid: about.mac.toString('hex'), name: about.name || 'Broadlink', config: { ...config, type: about.type, mac: about.mac.toString('hex') } };
  },

  connect(ctx) {
    const { config } = ctx;
    const remote = new Remote(config, { type: config.type, mac: Buffer.from(config.mac, 'hex') });
    const shown = new Set();
    let learning = 0;
    const partOf = (id) => ctx.parts.find((p) => p.id === id);
    const show = () => {
      ctx.setDevices(ctx.parts.map(remoteDevice));
      for (const p of ctx.parts) if (!shown.has(p.id)) { shown.add(p.id); ctx.setState(p.id, { on: false, ...config.seen?.[p.id] }); }
    };
    // Infrared can't tell what a device is doing, so remember what was sent last, also after a restart.
    const remember = (id, patch) => {
      ctx.setState(id, patch);
      const seen = { ...config.seen, [id]: { ...config.seen?.[id], ...patch } };
      for (const key of Object.keys(seen)) if (!partOf(key)) delete seen[key];
      if (JSON.stringify(seen) !== JSON.stringify(config.seen)) ctx.saveConfig({ seen });
    };
    show();
    const poll = poller(ctx, () => hello(config), { every: 60_000 });
    const flips = new Map(); // device -> whether its last press used the alternate codes
    let queue = Promise.resolve();
    const send = (part, code) => { const job = queue.then(() => remote.ask(2, toBroadlink(code, part.repeat ?? 1))); queue = job.then(() => wait(100), () => {}); return job; };
    return {
      async command(id, set, device) {
        const part = partOf(id);
        if (!part) throw new UserError('That device isn’t here any more.');
        const { press, raw, next } = plan(part, set, device.state);
        for (const [i, b] of press.entries()) {
          if (i) await wait(250);
          const button = part.buttons.find((x) => x.id === b);
          flips.set(id, !flips.get(id));
          await send(part, flips.get(id) && button.alt ? button.alt : button.code);
        }
        if (raw) await send(part, raw);
        if (Object.keys(next).length) remember(id, next);
      },
      refresh: show,
      async outputs() { return [{ id: '1:1', link: 'ir', name: 'Infrared' }]; },
      async send(part, code) { await send(part, code); },
      /** Waits for a button press in front of the Broadlink. */
      async learn() {
        const mine = ++learning;
        await remote.ask(3);
        for (const end = Date.now() + 20_000; Date.now() < end;) {
          await wait(500);
          if (mine !== learning) throw new UserError('Learning was stopped.');
          try { const data = await remote.ask(4); if (data.length > 4) return fromBroadlink(data); } catch (e) { if (!NOTHING_YET.includes(e.said)) throw e; }
        }
        throw new UserError('No button press arrived. Hold the remote a few inches from the Broadlink, and press the button briefly.');
      },
      stopLearning() { learning++; },
      close() { learning++; poll.close(); },
    };
  },
};
