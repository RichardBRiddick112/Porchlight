/*
Magic Home
Version 1.0.0

For light strips, bulbs, controllers and plugs that use the Magic Home, Zengge or Surplife app. They’re sold under many names. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the light up in its own app first, on your 2.4 GHz Wi-Fi.
2. Find its address in your router’s list of devices. It looks like 192.168.1.20.
3. Type the address here and choose Connect.

## Good to know
- Add each light by itself, and give it a name afterwards.
- Reserve the light’s address in your router, so it stays the same.
- Strips where every light has its own color show one color here. Effects and music modes stay in the light’s own app.
- Starting a color here stops an effect that is running.
- Very old controllers, and a few unusual lamps, answer in another way and aren’t supported.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { fromByte, hsToRgb, rgbToHs, toByte } from '../server/lib/color.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 5577;
const WARM = 2700;
const COOL = 6500;
// Which lamp answers with which number. The number is in the second byte of every answer.
const TYPES = {
  color: [0x08, 0x1b, 0x33], // red, green and blue
  colorWhite: [0x04, 0x06, 0x44, 0x54, 0x81], // and a white of its own
  full: [0x07, 0x0e, 0x1e, 0x25, 0x35], // and a warm and a cool white
  white: [0x16, 0x52, 0x62], // warm and cool white, sent as red and green
  dimmer: [0x17, 0x1d, 0x21, 0x41], // one white, sent as red
  plug: [0x0b, 0x19, 0x93, 0x94, 0x95, 0x96, 0x97],
  strip: [0xa2, 0xa3, 0xa4, 0xa6, 0xa7], // every light has its own color
};
const WRAPPED = [0xa3, 0xa4, 0xa6, 0xa7]; // these want each message in an envelope
const CAPS = { color: ['on', 'brightness', 'color'], colorWhite: ['on', 'brightness', 'color'], strip: ['on', 'brightness', 'color'], full: ['on', 'brightness', 'color', 'ct'], white: ['on', 'brightness', 'ct'], dimmer: ['on', 'brightness'], plug: ['on'] };
const typeOf = (model) => Object.keys(TYPES).find((t) => TYPES[t].includes(model));

const summed = (bytes) => Buffer.from([...bytes, bytes.reduce((a, b) => a + b, 0) & 0xff]);
let count = 0;
const message = (bytes, model) => {
  const inner = summed(bytes);
  return WRAPPED.includes(model) ? summed([0xb0, 0xb1, 0xb2, 0xb3, 0x00, 0x01, 0x01, count = (count + 1) % 256, 0x00, inner.length, ...inner]) : inner;
};
const QUERY = [0x81, 0x8a, 0x8b];
/** Finds the answer about what's on now, also when it came in an envelope. */
const stateIn = (data) => { for (let i = data.indexOf(0x81); i >= 0 && i + 14 <= data.length; i = data.indexOf(0x81, i + 1)) { const s = data.subarray(i, i + 14); if (summed([...s.subarray(0, 13)])[13] === s[13]) return s; } return null; };

/** Sends the messages, and with `ask` waits until the light says what's on. */
function talk({ host, port = PORT }, messages, ask) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    let data = Buffer.alloc(0);
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 4000);
    socket.on('error', reject);
    socket.once('close', () => { clearTimeout(timer); reject(new Error('Connection closed')); });
    socket.once('connect', () => { for (const m of messages) socket.write(m); if (!ask) socket.end(() => resolve(null)); });
    socket.on('data', (chunk) => {
      data = Buffer.concat([data, chunk]).subarray(-1000);
      const state = ask && stateIn(data);
      if (state) { resolve(state); socket.destroy(); }
    });
  });
}
const state = async (config) => talk(config, [message(QUERY, config.model)], true);

export default {
  type: 'magic-home', name: 'Magic Home', category: 'lights',
  blurb: 'LED strips, bulbs, controllers and plugs that use the Magic Home, Zengge or Surplife app.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true, help: 'It’s in your router’s list of devices.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    // Without knowing the model yet, ask both ways.
    const s = await state(config).catch(() => state({ ...config, model: WRAPPED[0] })).catch(() => { throw new UserError('No Magic Home light answered there. Check the address, and that the light works in its own app.'); });
    const type = typeOf(s[1]);
    if (!type) throw new UserError(`This light (type ${s[1].toString(16)}) isn’t supported yet.`);
    return { uid: config.host, name: type === 'plug' ? 'Magic Home plug' : 'Magic Home light', config: { ...config, model: s[1] } };
  },

  connect(ctx) {
    const { model } = ctx.config;
    const type = typeOf(model) ?? 'color';
    let now = { on: false, brightness: 100, color: { h: 0, s: 0 }, ct: WARM, white: type === 'white' };
    ctx.setDevices([{ nativeId: 'main', name: type === 'plug' ? 'Magic Home plug' : 'Magic Home light', kind: type === 'plug' ? 'switch' : 'light', caps: CAPS[type], ...(CAPS[type].includes('ct') ? { meta: { ctRange: [WARM, COOL] } } : {}) }]);
    const poll = poller(ctx, async () => {
      const s = await state(ctx.config);
      const on = s[2] === 0x23;
      if (type === 'plug') { ctx.setState('main', { on }); return; }
      const [r, g, b, warm] = s.subarray(6, 10);
      const cool = s[11];
      const [w, c] = type === 'white' ? [r, g] : [warm, type === 'full' ? cool : 0];
      const white = type === 'white' || (['full', 'colorWhite'].includes(type) && w + c > 0 && !(r || g || b));
      const top = type === 'dimmer' ? r : white ? Math.min(255, w + c) : Math.max(r, g, b);
      // A light that's off can say zero for everything. Then what it did last still counts.
      if (top) now = { ...now, white, brightness: fromByte(top), ...(white ? { ct: Math.round(WARM + (c / (w + c)) * (COOL - WARM)), ...(type === 'colorWhite' ? { color: { h: 0, s: 0 } } : {}) } : { color: rgbToHs(r, g, b) }) };
      now.on = on;
      ctx.setState('main', { on, brightness: now.brightness, ...(CAPS[type].includes('color') ? { color: now.color, colorMode: white && type === 'full' ? 'white' : 'color' } : {}), ...(CAPS[type].includes('ct') ? { ct: now.ct } : {}) });
    });
    const levels = () => {
      const top = toByte(now.brightness);
      const cool = Math.round(top * ((now.ct - WARM) / (COOL - WARM)));
      const rgb = hsToRgb(now.color).map((v) => Math.round((v * now.brightness) / 100));
      if (type === 'dimmer') return [0x31, top, 0, 0, 0, 0, 0x0f];
      if (type === 'white') return [0x31, top - cool, cool, 0, 0, 0, 0x0f];
      if (type === 'color') return [0x31, ...rgb, 0, 0, 0x0f];
      if (type === 'strip') return [0x41, 0x01, ...rgb, 0, 0, 0, 0x60, 0xff, 0, 0];
      // F0 changes the color, 0F the white. The one that isn't meant is turned off.
      if (type === 'colorWhite') return now.color.s ? [0x31, ...rgb, 0, 0xf0, 0x0f] : [0x31, 0, 0, 0, top, 0x0f, 0x0f];
      return now.white ? [0x31, 0, 0, 0, top - cool, cool, 0x0f, 0x0f] : [0x31, ...rgb, 0, 0, 0xf0, 0x0f];
    };
    return {
      async command(_, set) {
        const { host, port } = ctx.config;
        const messages = [];
        if ('on' in set) messages.push([0x71, set.on ? 0x23 : 0x24, 0x0f]);
        if (set.on !== false && (set.brightness || set.color || set.ct)) {
          if (!now.on && !set.on) messages.push([0x71, 0x23, 0x0f]);
          now = { ...now, ...(set.brightness ? { brightness: set.brightness } : {}), ...(set.color ? { color: set.color, white: false } : {}), ...(set.ct ? { ct: Math.min(COOL, Math.max(WARM, set.ct)), white: true } : {}) };
          messages.push(levels());
        }
        await talk({ host, port }, messages.map((m) => message(m, model)), false);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
