/*
Yeelight
Version 1.0.1

For Yeelight bulbs, strips, lamps and ceiling lights. The app talks to them directly, inside your home, without an account.

## How to connect
1. Set the light up in the Yeelight app first, on your 2.4 GHz Wi-Fi.
2. In the Yeelight app, open the light and look in its settings for “LAN Control”. Turn it on.
3. Find the light’s address in the same settings, under device information, or in your router’s list of devices.
4. Type the address here and choose Connect.

## Good to know
- Add each light by itself, and give it a name afterwards.
- Reserve the light’s address in your router, so it stays the same.
- “LAN Control” can turn itself off after an update of the light. Turn it on again if the light stops answering.
- The light on top of some ceiling lights isn’t shown separately yet.
- A light takes about one change a second. It ignores more than 60 a minute.
- Some newer models no longer have “LAN Control”. If they have the Matter logo, choose Matter instead.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.1 (2026-12-30): Points to Matter for models without “LAN Control”.
- 1.0.0 (2026-12-27): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { rgbToHs } from '../server/lib/color.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 55443;
const PROPS = ['power', 'bright', 'ct', 'rgb', 'hue', 'sat', 'color_mode'];

/** One lasting connection: questions with a number, and news about changes in between. */
function open({ host, port = PORT }, onNews = (_news) => {}) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const waiting = new Map();
    let number = 0;
    let buffer = '';
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), 5000);
    socket.setEncoding('utf8');
    socket.on('error', reject);
    const done = new Promise((r) => {
      socket.once('close', () => { clearTimeout(timer); for (const w of waiting.values()) w(new Error('Connection lost')); reject(new Error('Connection closed')); r(); });
    });
    socket.on('data', (chunk) => {
      const lines = (buffer + chunk).split('\r\n');
      buffer = lines.pop();
      if (buffer.length > 100_000) { socket.destroy(); return; }
      for (const line of lines) {
        let m;
        try { m = JSON.parse(line); } catch { continue; }
        if (m.method === 'props') onNews(m.params ?? {});
        else waiting.get(m.id)?.(m.error ? new Error(m.error.message) : null, m.result);
      }
    });
    const ask = (method, params) => new Promise((yes, no) => {
      const id = number += 1;
      const late = setTimeout(() => finish(new Error('Timed out')), 5000);
      const finish = (e, result) => { clearTimeout(late); waiting.delete(id); if (e) no(e); else yes(result); };
      waiting.set(id, finish);
      if (socket.destroyed) finish(new Error('Connection lost'));
      else socket.write(`${JSON.stringify({ id, method, params })}\r\n`);
    });
    const read = async () => { const values = await ask('get_prop', PROPS); return Object.fromEntries(PROPS.map((p, i) => [p, values[i] ?? '']).filter(([, v]) => v !== '')); };
    socket.once('connect', () => { clearTimeout(timer); resolve({ ask, read, done, close: () => socket.destroy() }); });
  });
}

export default {
  type: 'yeelight', name: 'Yeelight', category: 'lights',
  blurb: 'Yeelight bulbs, strips and lamps with “LAN Control”, without an account.',
  note: 'Turn on “LAN Control” in the light’s settings in the Yeelight app first.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let link;
    try {
      link = await open(config);
      const p = await link.read();
      if (!p.power) throw new Error('No light');
      // A light leaves out what it can't do.
      return { uid: config.host, name: 'Yeelight', config: { ...config, color: 'rgb' in p, white: 'ct' in p } };
    } catch { throw new UserError('No Yeelight answered there. Check the address, and that “LAN Control” is on for this light in the Yeelight app.'); } finally { link?.close(); }
  },

  connect(ctx) {
    const { color, white } = ctx.config;
    let now = {};
    ctx.setDevices([{ nativeId: 'main', name: 'Yeelight', kind: 'light', caps: ['on', 'brightness', ...(color ? ['color'] : []), ...(white ? ['ct'] : [])], ...(white ? { meta: { ctRange: [color ? 1700 : 2700, 6500] } } : {}) }]);
    const show = (news) => {
      now = { ...now, ...news };
      const mode = Number(now.color_mode);
      const rgb = Number(now.rgb);
      ctx.setState('main', {
        on: now.power === 'on', brightness: Number(now.bright) || undefined, colorMode: color && mode !== 2 ? 'color' : 'white',
        ...(color && mode === 3 ? { color: { h: Number(now.hue), s: Number(now.sat) } } : color && mode === 1 ? { color: rgbToHs(rgb >> 16, (rgb >> 8) & 255, rgb & 255) } : {}),
        ...(white && mode === 2 ? { ct: Number(now.ct) } : {}),
      });
    };
    const link = keepLink(ctx, async () => {
      const l = await open(ctx.config, show);
      try { show(await l.read()); } catch (e) { l.close(); throw e; }
      const beat = setInterval(() => { l.read().then(show, () => l.close()); }, 45_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(_, set) {
        const l = await link.need();
        const wants = set.brightness || set.color || set.ct;
        if (set.on === false) { await l.ask('set_power', ['off', 'smooth', 400]); return; }
        if (now.power !== 'on' || !wants) await l.ask('set_power', ['on', 'smooth', 400]); // it only takes colors while it's on
        if (set.color) await l.ask('set_hsv', [set.color.h, set.color.s, 'smooth', 400]);
        if (set.ct) await l.ask('set_ct_abx', [set.ct, 'smooth', 400]);
        if (set.brightness) await l.ask('set_bright', [set.brightness, 'smooth', 400]);
      },
      close: link.close,
    };
  },
};
