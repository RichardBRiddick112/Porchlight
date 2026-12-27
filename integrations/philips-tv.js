/*
Philips TV
Version 1.0.0

For Philips TVs from 2011 and later, with or without Android TV. In North America, Philips TVs are made by another company and often have Roku or Google TV: add those as Roku or as Android TV.

## How to connect
1. Turn the TV on and make sure it’s on your home network.
2. Find its address on the TV, in the network settings, or in your router’s list of devices.
3. Type the address here and choose Connect.
4. TVs from about 2016 and later show a 4-digit number. Type it here.

## Good to know
- To let the app turn the TV on, look in its network settings for “Switch on with Wi-Fi” or “Switch on with Chromecast”.
- Ambilight can be turned on and off under More buttons.
- What’s playing isn’t told by the TV.
- This was tested against a simulated TV, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createHmac, randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { digestAnswer } from '../server/lib/digest.js';
import { homeHost, request, wakeOnLan } from '../server/lib/net.js';
import { pairings } from '../server/lib/pairings.js';
import { poller } from '../server/lib/poll.js';

// Every Philips TV expects a pairing to be signed with this one. It's the same for all of them, so it isn't a secret of anyone's home.
const SHARED = Buffer.from('ZmVay1EQVFOaZhwQ4Kv81ypLAZNczV9sG4KkseXWn1NEk6cXmPKO/MCa9sryslvLCFMnNe4Z4CPXzToowvhHvA==', 'base64');
const KEY = { up: 'CursorUp', down: 'CursorDown', left: 'CursorLeft', right: 'CursorRight', select: 'Confirm', back: 'Back', home: 'Home', volumeUp: 'VolumeUp', volumeDown: 'VolumeDown', mute: 'Mute', channelUp: 'ChannelStepUp', channelDown: 'ChannelStepDown' };
const EXTRA = [['Source', 'Choose an input'], ['Options', 'Options'], ['Info', 'Info'], ['Adjust', 'Picture and sound'], ['WatchTV', 'Watch TV'], ['FastForward', 'Fast forward'], ['Rewind', 'Rewind'], ['Stop', 'Stop'], ['Subtitle', 'Subtitles'], ['Teletext', 'Teletext'], ['AmbilightOnOff', 'Ambilight on or off'], ...Array.from({ length: 10 }, (_, i) => [`Digit${i}`, String(i)]), ['RedColour', 'Red'], ['GreenColour', 'Green'], ['YellowColour', 'Yellow'], ['BlueColour', 'Blue']].map(([id, name]) => ({ id, name }));

/** One question. The TV answers the first one with a challenge, and that same challenge works for a while after. */
function client(config) {
  let challenge;
  const base = `${config.secure ? 'https' : 'http'}://${config.host}:${config.port ?? (config.secure ? 1926 : 1925)}/${config.api}/`;
  return async (path, body) => {
    const method = body ? 'POST' : 'GET';
    const once = () => request(base + path, { method, body, raw: true, headers: challenge && config.user ? { Authorization: digestAnswer(challenge, { method, uri: `/${config.api}/${path}`, user: config.user, password: config.password }) } : {} });
    let a = await once();
    if (a.status === 401 && config.user && a.headers['www-authenticate']) { challenge = a.headers['www-authenticate']; a = await once(); }
    if (a.status !== 200) throw Object.assign(new Error(`HTTP ${a.status}`), { status: a.status });
    try { return JSON.parse(a.body.toString()); } catch { return {}; }
  };
}
const asking = pairings();
const aboutUs = (id) => ({ device_name: 'Porchlight', device_os: 'Android', type: 'native', id, app_id: 'app.porchlight', app_name: 'Porchlight' });
const truthy = (v) => v === true || v === 'true';

export default {
  type: 'philips-tv', name: 'Philips TV', category: 'tv',
  blurb: 'Philips TVs, with their apps, volume and Ambilight.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Turn on your TV', text: 'Make sure you can see the TV, then choose Connect. Newer TVs show a 4-digit number.' },

  async setup(input) {
    const host = await homeHost(input.host);
    const pin = String(input.pin ?? '').replace(/\D/g, '');
    const waiting = asking.get(host);
    if (pin && waiting) {
      asking.forget(host);
      const { stamp, config } = waiting;
      const signature = createHmac('sha1', SHARED).update(String(stamp)).update(pin).digest('base64');
      try {
        const a = await client(config)('pair/grant', { auth: { auth_appId: '1', auth_timestamp: stamp, auth_signature: signature, pin }, device: aboutUs(config.user) });
        if (a.error_id && a.error_id !== 'SUCCESS') throw new Error(a.error_id);
      } catch { throw new UserError('That number didn’t match. Choose Connect to get a new one.', 'start-over'); }
      return { uid: config.mac ?? '', name: 'Philips TV', config };
    }
    // Older ones answer without encryption, newer ones only with it. Any number for the version works for this one question.
    let system;
    for (const secure of [false, true]) for (const api of [6, 5, 1]) system ??= await client({ host, api, secure, port: input.port })('system').catch(() => undefined);
    if (!system) throw new UserError('No Philips TV answered there. Check the address, and that the TV is on.');
    const api = Number(system.api_version?.Major) || 1;
    const model = system.model ? `Philips ${system.model}` : system.name;
    const network = await client({ host, api, port: input.port })('network/devices').catch(() => []);
    const mac = [network].flat().map((n) => n.mac).find(Boolean);
    if (!truthy(system.featuring?.systemfeatures?.secured_transport)) return { uid: mac ?? '', name: 'Philips TV', config: { host, api, port: input.port, model, mac } };
    const user = randomBytes(8).toString('hex');
    const a = await client({ host, api, port: input.port, secure: true })('pair/request', { device: aboutUs(user), access: { scope: ['read', 'write', 'control'] } }).catch(() => ({}));
    if (!a.auth_key) throw new UserError('The TV didn’t show a number. Turn it off and on, wait a minute, then choose Connect again.');
    asking.keep(host, { stamp: a.timestamp, config: { host, api, port: input.port, secure: true, user, password: a.auth_key, model, mac } });
    return { ask: { title: 'Type the number on your TV', text: 'The TV is showing a 4-digit number.', fields: [{ key: 'pin', label: 'Number on the TV', type: 'code', required: true }] } };
  },

  connect(ctx) {
    const { config } = ctx;
    const ask = client(config);
    let sources = [];
    let max = 60;
    let apps = [];
    let learned = false;
    const show = () => ctx.setDevices([{ nativeId: 'main', name: 'Philips TV', kind: 'tv', model: config.model, caps: ['on', 'volume', 'mute', 'playback', 'skip', ...(sources.length ? ['source'] : []), 'keys'], meta: { sources, extraKeys: EXTRA } }]);
    show();
    const poll = poller(ctx, async () => {
      let sound;
      try { sound = await ask('audio/volume'); } catch (e) {
        if (e.status === 401) throw new UserError('The TV no longer recognizes this app. Remove it here, then add it again.');
        ctx.setState('main', { on: false }); // it stops answering some time after it's switched off
        return;
      }
      const power = await ask('powerstate').catch(() => ({ powerstate: 'On' })); // older ones don't know this, and only answer while they're on
      const on = String(power.powerstate).toLowerCase() === 'on';
      if (on && !learned) {
        learned = true;
        if (config.api >= 6) { apps = (await ask('applications').catch(() => ({}))).applications ?? []; sources = apps.map((a) => ({ id: a.id, name: a.label })).filter((a) => a.id && a.name); } else sources = Object.entries(await ask('sources').catch(() => ({}))).map(([id, s]) => ({ id, name: s.name ?? id }));
        show();
      }
      max = sound.max || max;
      const now = on && config.api >= 6 ? (await ask('activities/current').catch(() => ({}))).component : null;
      const old = on && config.api < 5 ? (await ask('sources/current').catch(() => ({}))).id : '';
      ctx.setState('main', { on, volume: Math.round((sound.current / max) * 100), muted: Boolean(sound.muted), source: now ? apps.find((a) => a.intent?.component?.packageName === now.packageName)?.id ?? '' : old ?? '' });
    });
    const press = (key) => ask('input/key', { key });
    return {
      async command(_, set, device) {
        if (set.on) { if (config.mac) await wakeOnLan(config.mac, config.host); await ask('powerstate', { powerstate: 'On' }).catch(() => (device.state.on ? null : press('Standby'))).catch(() => { throw new UserError('The TV didn’t wake up. Look for “Switch on with Wi-Fi” in its network settings.'); }); }
        if (set.on === false) await press('Standby');
        if ('volume' in set || 'muted' in set) await ask('audio/volume', { current: Math.round(((set.volume ?? device.state.volume ?? 0) / 100) * max), muted: set.muted ?? false });
        if (set.source) await (config.api >= 6 ? ask('activities/launch', { intent: apps.find((a) => a.id === set.source)?.intent, id: set.source }) : ask('sources/current', { id: set.source }));
        if (set.playback) await press({ play: 'Play', pause: 'Pause', next: 'Next', previous: 'Previous' }[set.playback]);
        if (set.key) await press(KEY[set.key] ?? set.key);
        poll.soon(set.on ? 3000 : 700);
      },
      close: poll.close,
    };
  },
};
