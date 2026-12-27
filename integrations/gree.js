/*
Gree
Version 1.0.0

For Gree air conditioners and mini splits with Wi-Fi, and the many brands that are a Gree inside: Cooper & Hunter, MrCool (DIY 3rd generation and older), Pioneer, Tosot, Sinclair, Trane, ProKlima and Innova. The app talks to them directly, without an account.

## How to connect
1. Set the unit up in the Gree+ app first (or the app of your brand), on your 2.4 GHz Wi-Fi.
2. Find its address in your router’s list of devices.
3. Type the address here and choose Connect. Add each indoor unit by itself.

## Good to know
- Not sure whether yours is a Gree inside? If it works in the Gree+ app, it is. Nothing happens to it when you try.
- The unit shows Celsius to other apps, even when its own screen shows Fahrenheit, so a Fahrenheit number can differ by one degree.
- This was tested against a simulated unit, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { askUdp } from '../server/lib/udp.js';

// Every unit starts with one of these two keys, then hands out its own.
const FIRST = { 1: 'a3K8Bx%2r8Y7#xDh', 2: '{yxAHAY_Lm6pbC/<' };
const [NONCE, EXTRA] = [Buffer.from('5440784449675a516c5e6313', 'hex'), Buffer.from('qualcomm-test')];

export function lock(version, key, data) {
  const text = JSON.stringify(data);
  if (version === 1) { const c = createCipheriv('aes-128-ecb', key, null); return { pack: Buffer.concat([c.update(text), c.final()]).toString('base64') }; }
  const c = createCipheriv('aes-128-gcm', key, NONCE).setAAD(EXTRA);
  const pack = Buffer.concat([c.update(text), c.final()]).toString('base64');
  return { pack, tag: c.getAuthTag().toString('base64') };
}
export function unlock({ pack, tag }, key) {
  const c = tag ? createDecipheriv('aes-128-gcm', key, NONCE).setAAD(EXTRA).setAuthTag(Buffer.from(tag, 'base64')) : createDecipheriv('aes-128-ecb', key, null);
  const text = Buffer.concat([c.update(Buffer.from(pack, 'base64')), c.final()]).toString('utf8');
  return JSON.parse(text.slice(0, text.lastIndexOf('}') + 1));
}

const say = ({ host, port = 7000 }, message, key, options) => askUdp(host, port, JSON.stringify(message), (answer) => { try { return unlock(JSON.parse(answer.toString('utf8')), key); } catch { return undefined; } }, options);

const scan = async (config) => {
  // Its answer is locked with the first key of either kind.
  for (const key of Object.values(FIRST)) { const a = await say(config, { t: 'scan' }, key, { tries: 2, wait: 700 }).catch(() => null); if (a) return a; }
  return null;
};
async function bind(config, mac) {
  for (const version of [1, 2]) {
    const a = await say(config, { cid: 'app', i: 1, t: 'pack', uid: 0, tcid: mac, ...lock(version, FIRST[version], { mac, t: 'bind', uid: 0 }) }, FIRST[version], { tries: 3, wait: 700 }).catch(() => null);
    if (a?.key) return { version, key: a.key };
  }
  return null;
}
const ask = (config, data) => say(config, { cid: 'app', i: 0, t: 'pack', uid: 0, tcid: config.mac, ...lock(config.version, config.key, { mac: config.mac, ...data }) }, config.key);

const MODES = ['auto', 'cool', 'dry', 'fan', 'heat'];
const FANS = ['Automatic', 'Low', 'Medium low', 'Medium', 'Medium high', 'High'];
const COLS = ['Pow', 'Mod', 'SetTem', 'TemSen', 'WdSpd', 'Quiet', 'Tur', 'SwUpDn', 'Lig'];
const EXTRAS = [['quiet', 'Quiet', 'Quiet'], ['turbo', 'Turbo', 'Tur'], ['swing', 'Swing up and down', 'SwUpDn'], ['light', 'Its own display', 'Lig']];

export default {
  type: 'gree', name: 'Gree', category: 'climate',
  blurb: 'Gree air conditioners and mini splits, and brands that are a Gree inside, such as Cooper & Hunter, MrCool, Pioneer and Tosot.',
  fields: [{ key: 'host', label: 'Air conditioner address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const found = await scan(config);
    const mac = found?.mac || found?.cid;
    if (!mac) throw new UserError('No Gree air conditioner answered there. Check the address, and that the unit works in the Gree+ app.');
    const own = await bind(config, mac);
    if (!own) throw new UserError('The air conditioner answered, but didn’t let this app in. Turn it off at the breaker for a minute, then try again.');
    const name = found.name && found.name !== mac ? found.name : 'Air conditioner';
    return { uid: mac, name, config: { ...config, mac, name, ...own } };
  },

  connect(ctx) {
    const { config } = ctx;
    let now = {};
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'climate', model: 'Gree', caps: ['target', 'mode'], meta: { min: 16, max: 30, modes: ['off', 'auto', 'cool', 'heat', 'dry', 'fan'], extraKeys: [...FANS.map((name, i) => ({ id: `fan:${i}`, name, group: 'Fan' })), ...EXTRAS.map(([id, name]) => ({ id, name }))] } }]);
    const show = () => ctx.setState('main', { mode: now.Pow ? MODES[now.Mod] : 'off', target: now.Pow && !['dry', 'fan'].includes(MODES[now.Mod]) ? now.SetTem : null, temperature: now.TemSen > 0 ? (now.TemSen > 60 ? now.TemSen - 40 : now.TemSen) : undefined, active: [`fan:${now.WdSpd}`, ...EXTRAS.filter(([, , col]) => now[col]).map(([id]) => id)] });
    const poll = poller(ctx, async () => {
      const a = await ask(config, { t: 'status', cols: COLS });
      now = Object.fromEntries((a.cols ?? []).map((c, i) => [c, a.dat[i]]));
      show();
    });
    return {
      async command(_, set) {
        const want = {};
        if (set.mode === 'off') want.Pow = 0; else if (set.mode) Object.assign(want, { Pow: 1, Mod: MODES.indexOf(set.mode) });
        if (set.target !== undefined) {
          if (['dry', 'fan'].includes(set.mode ?? MODES[now.Mod])) throw new UserError('This mode has no temperature. Choose Cool, Heat or Auto first.');
          Object.assign(want, { TemUn: 0, SetTem: Math.round(set.target) });
        }
        if (set.key?.startsWith('fan:')) Object.assign(want, { WdSpd: Number(set.key.slice(4)), Quiet: 0, Tur: 0 });
        const extra = EXTRAS.find(([id]) => id === set.key);
        if (extra) want[extra[2]] = now[extra[2]] ? 0 : extra[0] === 'quiet' ? 2 : 1;
        const a = await ask(config, { t: 'cmd', opt: Object.keys(want), p: Object.values(want) });
        if (a.r !== undefined && a.r !== 200) throw new Error(`The unit answered ${a.r}`);
        Object.assign(now, want);
        show();
        poll.soon(1500);
      },
      close: poll.close,
    };
  },
};
