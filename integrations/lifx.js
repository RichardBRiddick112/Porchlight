/*
LIFX
Version 1.0.0

For LIFX bulbs, strips, tiles and wall switches. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the light up in the LIFX app first, on your 2.4 GHz Wi-Fi.
2. Find its address in the LIFX app, in the light’s settings, or in your router’s list of devices.
3. Type the address here and choose Connect. The light brings its name along.

## Good to know
- Add each light by itself.
- Reserve the light’s address in your router, so it stays the same.
- A strip, tile or candle shows one color here. Effects and colors per zone stay in the LIFX app.
- A LIFX Switch shows its first relay only.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { askUdp } from '../server/lib/udp.js';

const PORT = 56700;
const FULL = 0xffff;
// By product number, from LIFX's own list. Everything else has color.
const SWITCHES = [70, 71, 84, 89, 115, 116, 226];
const WHITE = [10, 11, 18, 19, 39, 50, 60, 67, 81, 96, 113, 114, 125, 126, 131, 132]; // from warm to cool
const DIMMERS = [12, 13, 51, 54, 61, 66, 69, 82, 85, 86, 87, 88, 100, 101, 102, 103, 104, 105, 106, 107, 108, 127, 128, 133, 134]; // one white

let number = 0;
/** Sends one message and waits for the kind of answer that belongs to it. */
function ask({ host, port = PORT, mac }, type, answerType, payload = Buffer.alloc(0)) {
  const seq = number = (number + 1) % 256;
  const m = Buffer.alloc(36);
  m.writeUInt16LE(36 + payload.length, 0);
  m.writeUInt16LE(0x1400 | (mac ? 0 : 0x2000), 2); // without the light's own number it's for whoever is there
  m.writeUInt32LE(0x504c4954, 4);
  if (mac) Buffer.from(mac, 'hex').copy(m, 8);
  m[22] = answerType === 45 ? 2 : 1;
  m[23] = seq;
  m.writeUInt16LE(type, 32);
  return askUdp(host, port, Buffer.concat([m, payload]), (a) => (a.length >= 36 && a[23] === seq && a.readUInt16LE(32) === answerType ? { mac: a.toString('hex', 8, 14), data: a.subarray(36) } : undefined));
}
const colors = (d) => ({ hue: d.readUInt16LE(0), sat: d.readUInt16LE(2), bri: d.readUInt16LE(4), kelvin: d.readUInt16LE(6) });
const typeOf = (product) => (SWITCHES.includes(product) ? 'switch' : WHITE.includes(product) ? 'white' : DIMMERS.includes(product) ? 'dimmer' : 'color');
const CAPS = { switch: ['on'], dimmer: ['on', 'brightness'], white: ['on', 'brightness', 'ct'], color: ['on', 'brightness', 'color', 'ct'] };

export default {
  type: 'lifx', name: 'LIFX', category: 'lights',
  blurb: 'LIFX bulbs, strips and wall switches, directly and without an account.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    try {
      const { mac } = await ask(config, 2, 3);
      const { data } = await ask({ ...config, mac }, 32, 33);
      const type = typeOf(data.readUInt32LE(4));
      const label = (await ask({ ...config, mac }, 23, 25)).data.toString('utf8', 0, 32).replace(/\0.*$/s, '');
      return { uid: mac, name: label || 'LIFX light', config: { ...config, mac, type, name: label } };
    } catch { throw new UserError('No LIFX light answered there. Check the address, and that the light works in the LIFX app.'); }
  },

  connect(ctx) {
    const { type = 'color', name } = ctx.config;
    let now = { hue: 0, sat: 0, bri: FULL, kelvin: 3500 };
    ctx.setDevices([{ nativeId: 'main', name: name || 'LIFX light', kind: type === 'switch' ? 'switch' : 'light', caps: CAPS[type], ...(CAPS[type].includes('ct') ? { meta: { ctRange: [type === 'color' ? 2500 : 2700, type === 'color' ? 9000 : 6500] } } : {}) }]);
    const poll = poller(ctx, async () => {
      if (type === 'switch') { const { data } = await ask(ctx.config, 816, 818, Buffer.from([0])); ctx.setState('main', { on: data.readUInt16LE(1) > 0 }); return; }
      const { data } = await ask(ctx.config, 101, 107);
      now = colors(data);
      const white = now.sat < 600; // about one percent
      ctx.setState('main', {
        on: data.readUInt16LE(10) > 0, brightness: Math.max(1, Math.round((now.bri / FULL) * 100)),
        ...(type === 'color' ? { colorMode: white ? 'white' : 'color', color: { h: Math.round((now.hue / 0x10000) * 360) % 360, s: Math.round((now.sat / FULL) * 100) } } : {}),
        ...(type === 'dimmer' || !white ? {} : { ct: now.kelvin }),
      });
    });
    return {
      async command(_, set) {
        if (type === 'switch') {
          const relay = Buffer.alloc(3);
          relay.writeUInt16LE(set.on ? FULL : 0, 1);
          await ask(ctx.config, 817, 818, relay);
          poll.soon(200);
          return;
        }
        if (set.brightness) now.bri = Math.round((set.brightness / 100) * FULL);
        if (set.color) Object.assign(now, { hue: Math.round(((set.color.h % 360) / 360) * 0x10000), sat: Math.round((set.color.s / 100) * FULL) });
        if (set.ct) Object.assign(now, { sat: 0, kelvin: set.ct });
        if (set.brightness || set.color || set.ct) {
          const d = Buffer.alloc(13);
          [now.hue, now.sat, now.bri, now.kelvin].forEach((v, i) => d.writeUInt16LE(v, 1 + i * 2));
          d.writeUInt32LE(300, 9);
          await ask(ctx.config, 102, 45, d);
        }
        if ('on' in set || set.brightness || set.color || set.ct) {
          const d = Buffer.alloc(6);
          d.writeUInt16LE(set.on === false ? 0 : FULL, 0);
          d.writeUInt32LE(300, 2);
          await ask(ctx.config, 117, 45, d);
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
