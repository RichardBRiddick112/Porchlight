/*
Vizio
Version 1.0.0

For Vizio TVs with SmartCast, from 2016 and later.

## How to connect
1. Turn the TV on.
2. Find its address on the TV, under Menu, Network, or in your router’s list of devices.
3. Type the address here and choose Connect. The TV shows a 4-digit number.
4. Type that number here.

## Good to know
- To let the app turn the TV on, set the TV’s power mode to “Quick Start” in its settings, under System.
- Opening apps isn’t supported yet. Choose “Home” and use the arrows.
- Vizio sound bars don’t work this way yet.
- This was tested against a simulated TV, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { pairings } from '../server/lib/pairings.js';
import { poller } from '../server/lib/poll.js';

const asking = pairings();
const PORTS = [7345, 9000];
const TV = '/menu_native/dynamic/tv_settings';
const KEY = { up: [3, 8], down: [3, 0], left: [3, 1], right: [3, 7], select: [3, 2], back: [4, 0], home: [4, 15], volumeUp: [5, 1], volumeDown: [5, 0], mute: [5, 4], channelUp: [8, 1], channelDown: [8, 0] };
const EXTRA = { menu: ['Menu', 4, 8], info: ['Info', 4, 6], exit: ['Exit', 9, 0], nextInput: ['Next input', 7, 1], captions: ['Subtitles', 4, 4], forward: ['Fast forward', 2, 0], rewind: ['Rewind', 2, 1], picture: ['Picture mode', 6, 0], wide: ['Picture size', 6, 2], lastChannel: ['Previous channel', 8, 2] };

/** The TV writes its names in capitals or not, depending on the model. */
const small = (v) => (Array.isArray(v) ? v.map(small) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.toLowerCase(), small(x)])) : v);
async function ask({ host, port, token }, path, body) {
  const a = small(await getJson(`https://${host}:${port}${path}`, { headers: token ? { AUTH: token } : {}, ...(body ? { method: 'PUT', body } : {}) }));
  const result = String(a.status?.result ?? '').toLowerCase();
  if (result !== 'success') throw Object.assign(new Error(`The TV answered ${result}`), { result });
  return a;
}

export default {
  type: 'vizio', name: 'Vizio TV', category: 'tv',
  blurb: 'Vizio TVs with SmartCast.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Turn on your TV', text: 'Make sure you can see the TV, then choose Connect. It will show a 4-digit number.' },

  async setup(input) {
    const pin = String(input.pin ?? '').replace(/\D/g, '');
    const host = await homeHost(input.host);
    const waiting = asking.get(host);
    if (!pin || !waiting) {
      const id = `porchlight-${randomBytes(4).toString('hex')}`;
      for (const port of input.port ? [input.port] : PORTS) {
        const about = { DEVICE_ID: id, DEVICE_NAME: 'Porchlight' };
        try {
          await ask({ host, port }, '/pairing/cancel', about).catch(() => {}); // a number from an earlier try would be in the way
          const { item } = await ask({ host, port }, '/pairing/start', about);
          asking.keep(host, { id, port, request: item.pairing_req_token, challenge: item.challenge_type });
          return { ask: { title: 'Type the number on your TV', text: pin ? 'That number ran out of time, so the TV is showing a new one.' : 'The TV is showing a 4-digit number.', fields: [{ key: 'pin', label: 'Number on the TV', type: 'code', required: true }] } };
        } catch (e) { if (e.result === 'blocked') throw new UserError('The TV is still showing an earlier number. Turn the TV off and on, then choose Connect again.'); }
      }
      throw new UserError('No Vizio TV answered there. Check the address, and that the TV is on.');
    }
    const { id, port, request, challenge } = waiting;
    asking.forget(host);
    const config = { host, port };
    try {
      const { item } = await ask(config, '/pairing/pair', { DEVICE_ID: id, CHALLENGE_TYPE: Number(challenge), RESPONSE_VALUE: pin, PAIRING_REQ_TOKEN: Number(request) });
      config.token = item.auth_token;
    } catch { throw new UserError('That number didn’t match. Choose Connect to get a new one.', 'start-over'); }
    const { items = [] } = await ask(config, '/state/device/deviceinfo').catch(() => ({}));
    const about = items[0]?.value ?? {};
    return { uid: about.system_info?.serial_number ?? '', name: 'Vizio TV', config: { ...config, model: about.model_name ?? about.system_info?.model_name } };
  },

  connect(ctx) {
    const { config } = ctx;
    let inputs = [];
    let audio = {};
    const show = () => ctx.setDevices([{ nativeId: 'main', name: 'Vizio TV', kind: 'tv', model: config.model, caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys'], meta: { sources: inputs, extraKeys: Object.entries(EXTRA).map(([id, [name]]) => ({ id, name })) } }]);
    show();
    const press = ([set, code]) => ask(config, '/key_command/', { KEYLIST: [{ CODESET: set, CODE: code, ACTION: 'KEYPRESS' }] });
    // A setting only changes for someone who knows its latest fingerprint.
    const change = async (path, name, value) => { const { items = [] } = await ask(config, path); const item = items.find((i) => i.cname === name); await ask(config, `${path}/${name}`, { REQUEST: 'MODIFY', VALUE: value, HASHVAL: item?.hashval }); };
    const poll = poller(ctx, async () => {
      const power = await ask(config, '/state/device/power_mode').catch((e) => { if (/requires_pairing|denied/.test(e.result ?? '')) throw new UserError('The TV no longer recognizes this app. Remove it here, then add it again.'); throw e; });
      const on = Number(power.items?.[0]?.value) === 1;
      if (!on) { ctx.setState('main', { on }); return; }
      if (!inputs.length) { const { items = [] } = await ask(config, `${TV}/devices/name_input`); inputs = items.map((i) => ({ id: i.name, name: i.value?.name || i.name })); show(); }
      const sound = await ask(config, `${TV}/audio`).catch(() => ({ items: [] }));
      audio = Object.fromEntries(sound.items.map((i) => [i.cname, i.value]));
      const now = (await ask(config, `${TV}/devices/current_input`)).items?.[0]?.value;
      ctx.setState('main', { on, source: inputs.find((i) => String(now).toLowerCase() === i.id.toLowerCase())?.id ?? '', ...(audio.volume !== undefined ? { volume: Number(audio.volume), muted: String(audio.mute).toLowerCase() === 'on' } : {}) });
    });
    return {
      async command(_, set) {
        if ('on' in set) await press([11, set.on ? 1 : 0]);
        if ('volume' in set) await change(`${TV}/audio`, 'volume', set.volume);
        if ('muted' in set) await press([5, set.muted ? 3 : 2]);
        if (set.source) await change(`${TV}/devices`, 'current_input', set.source);
        if (set.playback) await press([2, set.playback === 'play' ? 3 : 2]);
        if (set.key) await press(KEY[set.key] ?? EXTRA[set.key].slice(1));
        poll.soon(set.on ? 3000 : 700);
      },
      close: poll.close,
    };
  },
};
