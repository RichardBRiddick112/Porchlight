/*
Meross
Version 1.0.0

For Meross plugs, power strips, light switches, dimmers, bulbs and garage door openers, and for Refoss devices that use the Meross app. The app talks to them directly inside your home. It only needs your Meross account once, to get the key your devices listen to.

## How to connect
1. Set the device up in the Meross app first, on your 2.4 GHz Wi-Fi.
2. Find its address in your router’s list of devices.
3. Type the address, and the email and password you use in the Meross app. If you use two-step sign-in, type the code from your authenticator app too.
4. Choose Connect.

## Good to know
- Your password is used once and not kept. Only the key stays, on this computer.
- If you signed in to Meross with Google or Apple, set a password in the Meross app first, under Account.
- Devices you set up with Apple Home and never with the Meross app have no key: leave the email and password empty.
- Add each device by itself. A power strip gives one switch per outlet.
- A garage door asks before it opens, and automations and scenes can only close it.
- Hubs with radiator valves and sensors, and thermostats, aren’t supported yet.
- This was tested against simulated devices, not real ones.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHash, randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const md5 = (t) => createHash('md5').update(t).digest('hex');
const SALT = '23x17ahWarFH6w29'; // the same in every copy of the Meross app
const [RGB, WHITE, BRIGHT] = [1, 2, 4]; // which part of a light a message is about

/** Signs in to Meross for the key, and out again. */
async function keyFor(email, password, code, server = 'https://iotx-us.meross.com', again = true) {
  const post = async (path, params, token) => {
    const [text, nonce, timestamp] = [Buffer.from(JSON.stringify(params)).toString('base64'), randomBytes(8).toString('hex').toUpperCase(), Date.now()];
    const { body } = await cloud('Meross', `${server}/v1/${path}`, { headers: { Authorization: token ? `Basic ${token}` : 'Basic', vender: 'meross', AppVersion: '3.22.4', AppType: 'iOS', AppLanguage: 'EN' }, json: { params: text, sign: md5(`${SALT}${timestamp}${nonce}${text}`), timestamp, nonce } });
    return body ?? {};
  };
  const a = await post('Auth/signIn', { email, password: md5(password), encryption: 1, accountCountryCode: 'us', agree: 0, mobileInfo: { deviceModel: 'Porchlight', mobileOsVersion: '1', mobileOs: 'Porchlight', uuid: randomBytes(16).toString('hex'), carrier: '' }, ...(code ? { mfaCode: code } : {}) });
  if (a.apiStatus === 1030 && a.data?.domain && again) return keyFor(email, password, code, /^https?:/.test(a.data.domain) ? a.data.domain : `https://${a.data.domain}`, false);
  if (a.apiStatus === 1033) throw new UserError('Your Meross account uses two-step sign-in. Type the code from your authenticator app too.');
  if (a.apiStatus === 1032) throw new UserError('That sign-in code isn’t right any more. Type the newest one from your authenticator app.');
  if (!a.data?.key) throw new UserError('Meross didn’t accept that email and password. Try them in the Meross app first.');
  await post('Profile/logout', {}, a.data.token).catch(() => {});
  return a.data.key;
}

async function ask(config, method, namespace, payload = {}) {
  const [messageId, timestamp] = [randomBytes(16).toString('hex'), Math.floor(Date.now() / 1000)];
  const at = `http://${config.host}${config.port ? `:${config.port}` : ''}/config`;
  const a = await getJson(at, { method: 'POST', body: { header: { from: at, messageId, method, namespace, payloadVersion: 1, sign: md5(`${messageId}${config.key}${timestamp}`), timestamp }, payload } });
  if (a.header?.method === 'ERROR') throw Object.assign(new Error(`The device answered ${a.payload?.error?.code}`), { answer: a.payload?.error?.code });
  return a.payload ?? {};
}
const listed = (v) => (Array.isArray(v) ? v : v ? [v] : []);

export default {
  type: 'meross', name: 'Meross', category: 'switches',
  blurb: 'Meross plugs, power strips, light switches, bulbs and garage door openers.',
  fields: [
    { key: 'host', label: 'Device address', type: 'address', required: true },
    { key: 'email', label: 'Meross email', type: 'text' }, { key: 'password', label: 'Meross password', type: 'password', help: 'Used once to get your devices’ key. It isn’t kept.' },
    { key: 'code', label: 'Sign-in code', type: 'text', help: 'Only with two-step sign-in.' },
  ],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, key: input.key ?? '' };
    const email = String(input.email ?? '').trim();
    if (email) config.key = await keyFor(email, String(input.password ?? ''), String(input.code ?? '').replace(/\D/g, ''));
    let all;
    try { ({ all } = await ask(config, 'GET', 'Appliance.System.All')); } catch (e) {
      if (e.answer === 5001) throw new UserError(email ? 'This device belongs to another Meross account. Sign in with the one it was set up with.' : 'This device needs a key. Type the email and password of your Meross account.');
      throw new UserError('No Meross device answered there. Check the address, and that the device works in the Meross app.');
    }
    const { ability = {} } = await ask(config, 'GET', 'Appliance.System.Ability').catch(() => ({}));
    const { hardware = {} } = all.system ?? {};
    const digest = all.digest ?? {};
    if (!digest.togglex && !digest.garageDoor && !digest.light) throw new UserError(`This Meross device (${hardware.type ?? 'unknown'}) isn’t supported yet.`);
    return { uid: hardware.uuid ?? '', name: `Meross ${String(hardware.type ?? '').toUpperCase()}`.trim(), config: { ...config, uuid: hardware.uuid, model: String(hardware.type ?? '').toUpperCase(), light: ability['Appliance.Control.Light']?.capacity ?? 0, doors: listed(digest.garageDoor).map((d) => d.channel), channels: listed(digest.togglex).map((t) => t.channel) } };
  },

  connect(ctx) {
    const { config } = ctx;
    const { light, doors = [], channels = [], model } = config;

    // On a power strip, channel 0 is everything at once.
    const shown = channels.length > 1 ? channels.filter((c) => c !== 0) : channels;
    const devices = doors.length ? doors.map((c) => ({ nativeId: `door${c}`, name: doors.length > 1 ? `Garage door ${c}` : 'Garage door', kind: 'cover', model: `Meross ${model}`, caps: ['coverMove'], meta: { garage: true } }))
      : light ? [{ nativeId: '0', name: 'Meross light', kind: 'light', model: `Meross ${model}`, caps: ['on', ...(light & BRIGHT ? ['brightness'] : []), ...(light & RGB ? ['color'] : []), ...(light & WHITE ? ['ct'] : [])], meta: light & WHITE ? { ctRange: [2700, 6500] } : {} }]
        : shown.map((c) => ({ nativeId: String(c), name: shown.length > 1 ? `Meross ${c || 1}` : 'Meross', kind: /^MSS5/.test(model) ? 'light' : 'switch' /* a switch in the wall */, model: `Meross ${model}`, caps: ['on'] }));
    ctx.setDevices(devices);
    const poll = poller(ctx, async () => {
      const digest = (await ask(config, 'GET', 'Appliance.System.All')).all.digest;
      const on = Object.fromEntries(listed(digest.togglex).map((t) => [t.channel, t.onoff === 1]));
      for (const d of listed(digest.garageDoor)) ctx.setState(`door${d.channel}`, { position: d.open ? 100 : 0 });
      if (doors.length) return;
      if (light) {
        const l = digest.light ?? {};
        const white = !(l.capacity & RGB);
        ctx.setState('0', { on: on[0] ?? l.onoff === 1, brightness: l.luminance > 0 ? l.luminance : undefined, ...(light & RGB ? { colorMode: white ? 'white' : 'color', ...(white ? {} : { color: rgbToHs(l.rgb >> 16 & 255, l.rgb >> 8 & 255, l.rgb & 255) }) } : {}), ...(light & WHITE && white && l.temperature ? { ct: Math.round(2700 + (l.temperature / 100) * 3800) } : {}) });
      } else for (const c of shown) ctx.setState(String(c), { on: Boolean(on[c]) });
    });
    return {
      async command(id, set, device) {
        if (id.startsWith('door')) {
          if (set.move === 'stop') throw new UserError('This opener can’t stop the door on its way.');
          await ask(config, 'SET', 'Appliance.GarageDoor.State', { state: { channel: Number(id.slice(4)), open: set.move === 'open' ? 1 : 0, uuid: config.uuid } });
          poll.soon(3000);
          return;
        }
        const channel = Number(id);
        if ('on' in set) await ask(config, 'SET', 'Appliance.Control.ToggleX', { togglex: { channel, onoff: set.on ? 1 : 0 } });
        const parts = (set.color ? RGB : set.ct ? WHITE : 0) | (set.brightness ? BRIGHT : 0);
        if (parts) {
          const [r, g, b] = set.color ? hsToRgb(set.color) : [];
          // A new color on its own would go to full brightness on some models.
          await ask(config, 'SET', 'Appliance.Control.Light', { light: { channel, gradual: 0, capacity: parts | BRIGHT, luminance: set.brightness ?? device.state.brightness ?? 100, ...(set.color ? { rgb: (r << 16) | (g << 8) | b } : {}), ...(set.ct ? { temperature: Math.min(100, Math.max(1, Math.round(((set.ct - 2700) / 3800) * 100))) } : {}) } });
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
