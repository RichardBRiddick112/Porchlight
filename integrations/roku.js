/*
Roku
Version 1.1.0

For Roku streaming boxes and sticks, such as the Ultra, Express and Streaming Stick, and for TVs with Roku built in.

## How to connect
1. On the Roku, open Settings, System, Advanced system settings, Control by mobile apps, Network access, and choose Enabled. Newer Rokus start with Limited, which blocks the remote buttons and the list of apps.
2. Choose the Roku if it was found, or type its address. On the Roku, it’s in Settings, Network, About.
3. Choose Connect.

## Good to know
- Roku TVs can be switched on and off, and change inputs. Sticks and boxes show a remote and your apps.
- This was tested against a simulated device, not a real one.

## Version history
- 1.1.0 (2026-12-28): Listed under Video streamer. Says what’s wrong when a Roku can’t be added: blocked in its settings, or not reachable. Also turns up in the search when it blocks other apps.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, knock, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 8060;
const at = (c) => `http://${c.host}:${c.port ?? PORT}`;
const KEY = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'Select', back: 'Back', home: 'Home', volumeUp: 'VolumeUp', volumeDown: 'VolumeDown', mute: 'VolumeMute', channelUp: 'ChannelUp', channelDown: 'ChannelDown' };
const EXTRA = [['InstantReplay', 'Instant replay'], ['Info', 'Options (star button)'], ['Rev', 'Rewind'], ['Fwd', 'Fast forward'], ['Search', 'Search'], ['Enter', 'Enter'], ['FindRemote', 'Find the remote'], ['InputTuner', 'Antenna TV'], ['InputHDMI1', 'HDMI 1'], ['InputHDMI2', 'HDMI 2'], ['InputHDMI3', 'HDMI 3'], ['InputHDMI4', 'HDMI 4'], ['InputAV1', 'AV input']].map(([id, name]) => ({ id, name }));

const BLOCKED = 'The Roku is blocking this app. On the Roku, open Settings, System, Advanced system settings, Control by mobile apps, Network access, and choose Enabled. Then try again.';
const isBlocked = (e) => e.status === 401 || e.status === 403;

const info = async (config, timeout) => {
  const xml = await request(`${at(config)}/query/device-info`, { timeout });
  const v = (tag) => xmlValue(xml, tag);
  const uid = v('serial-number') || v('device-id') || v('udn');
  if (!uid || !/<device-info[\s>]/.test(xml)) return null;
  return { uid, name: v('user-device-name') || v('friendly-device-name') || 'Roku', model: v('model-name') ?? 'Roku', tv: v('is-tv') === 'true', on: v('power-mode') === 'PowerOn' };
};

export default {
  type: 'roku', name: 'Roku', category: 'streamers', ports: [PORT],
  blurb: 'Roku Ultra, Express, Streaming Stick and other streaming boxes, and TVs with Roku built in.',
  note: 'On the Roku, first open Settings, System, Advanced system settings, Control by mobile apps, Network access, and choose Enabled.',
  fields: [{ key: 'host', label: 'Roku address', type: 'address', required: true }],

  async probe({ host, port }) {
    try {
      const i = await info({ host, port }, 2500);
      return i && { uid: i.uid, name: i.name, config: { host }, category: i.tv ? 'tv' : 'streamers' };
    } catch (e) {
      // One that blocks other apps is still a Roku. Connecting then says which setting to change.
      if (isBlocked(e) && /roku/i.test(e.headers?.server ?? '')) return { uid: '', name: 'Roku', config: { host } };
      throw e;
    }
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let i;
    try {
      i = await info(config).catch((e) => { if (isBlocked(e)) throw e; return info(config, 8000); }); // one that was asleep can miss the first question
      // Limited lets apps see the Roku, but not use it.
      if (i) await request(`${at(config)}/query/apps`).catch((e) => { if (isBlocked(e)) throw e; });
    } catch (e) {
      if (isBlocked(e)) throw new UserError(BLOCKED);
      const there = await knock(config.host, config.port ?? PORT, 3000);
      if (there === 'silent') throw new UserError(`Nothing answered at ${config.host}. Check the address on the Roku, under Settings, Network, About, and that the Roku is on the same network as the computer Porchlight runs on, not on a guest network.`);
      throw new UserError(`Something is at ${config.host}, but it doesn’t answer like a Roku. Check the address on the Roku, under Settings, Network, About. If it’s right, check under Settings, System, Advanced system settings, Control by mobile apps, that Network access is Enabled.`);
    }
    if (!i) throw new UserError(`The device at ${config.host} isn’t a Roku. Its address is on the Roku under Settings, Network, About.`);
    return { uid: i.uid, name: i.name, config };
  },

  connect(ctx) {
    let apps = [];
    let appsAt = 0;
    let tv = false;
    const post = async (path) => {
      try { await request(at(ctx.config) + path, { method: 'POST', body: '' }); } catch (e) {
        if (isBlocked(e)) throw new UserError(BLOCKED);
        throw e;
      }
    };
    const poll = poller(ctx, async () => {
      const i = await info(ctx.config).catch((e) => { throw isBlocked(e) ? new UserError(BLOCKED) : e; });
      if (!i) throw new Error('Not a Roku reply');
      tv = i.tv;
      if (Date.now() - appsAt > 10 * 60_000) {
        const xml = await request(`${at(ctx.config)}/query/apps`).catch(() => '');
        apps = [...xml.matchAll(/<app\s[^>]*?id="([^"]+)"[^>]*>([^<]*)<\/app>/g)].map((m) => ({ id: m[1], name: unescapeXml(m[2]) }));
        if (apps.length) appsAt = Date.now();
      }
      const active = await request(`${at(ctx.config)}/query/active-app`).catch(() => '');
      const player = await request(`${at(ctx.config)}/query/media-player`).catch(() => '');
      const playing = /<player[^>]*state="(\w+)"/.exec(player)?.[1];
      ctx.setDevices([{ nativeId: 'main', name: i.name, kind: 'tv', model: i.model, caps: [...(tv ? ['on'] : []), 'playback', 'source', 'keys', 'raw'], meta: { sources: apps, extraKeys: tv ? EXTRA : EXTRA.filter((k) => !k.id.startsWith('Input')), box: !tv, rawHelp: 'The name of a Roku button, such as Lit_a or PowerOff.' } }]);
      const id = /<app\s[^>]*?id="([^"]+)"/.exec(active)?.[1];
      ctx.setState('main', { on: tv ? i.on : undefined, source: id ?? '', playback: playing === 'play' ? 'playing' : playing === 'pause' ? 'paused' : 'idle' });
    });
    return {
      async command(_, set, device) {
        if ('on' in set) await post(`/keypress/${set.on ? 'PowerOn' : 'PowerOff'}`);
        if (set.key) await post(`/keypress/${KEY[set.key] ?? set.key}`);
        if (set.raw) await post(`/keypress/${encodeURIComponent(set.raw)}`);
        if (set.source) await post(`/launch/${encodeURIComponent(set.source)}`);
        // Roku has one play/pause button, so only press it when it would do what was asked.
        if (set.playback) if ((device.state.playback === 'playing') !== (set.playback === 'play')) await post('/keypress/Play');
        poll.soon(1200);
      },
      close: poll.close,
    };
  },
};
