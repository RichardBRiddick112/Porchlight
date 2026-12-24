/*
Roku
Version 1.0.0

For Roku TVs, streaming sticks and boxes.

## How to connect
1. On the Roku, open Settings, System, Advanced system settings, Control by mobile apps, and choose Enabled.
2. Choose the Roku if it was found, or type its address. On the Roku, it’s in Settings, Network, About.
3. Choose Connect.

## Good to know
- Roku TVs can be switched on and off, and change inputs. Sticks and boxes show a remote and your apps.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 8060;
const at = (c) => `http://${c.host}:${c.port ?? PORT}`;
const KEY = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'Select', back: 'Back', home: 'Home', volumeUp: 'VolumeUp', volumeDown: 'VolumeDown', mute: 'VolumeMute', channelUp: 'ChannelUp', channelDown: 'ChannelDown' };
const EXTRA = [['InstantReplay', 'Instant replay'], ['Info', 'Options (star button)'], ['Rev', 'Rewind'], ['Fwd', 'Fast forward'], ['Search', 'Search'], ['Enter', 'Enter'], ['FindRemote', 'Find the remote'], ['InputTuner', 'Antenna TV'], ['InputHDMI1', 'HDMI 1'], ['InputHDMI2', 'HDMI 2'], ['InputHDMI3', 'HDMI 3'], ['InputHDMI4', 'HDMI 4'], ['InputAV1', 'AV input']].map(([id, name]) => ({ id, name }));

const info = async (config, timeout) => {
  const xml = await request(`${at(config)}/query/device-info`, { timeout });
  const v = (tag) => xmlValue(xml, tag);
  if (!v('serial-number')) return null;
  return { uid: v('serial-number'), name: v('user-device-name') || v('friendly-device-name') || 'Roku', model: v('model-name') ?? 'Roku', tv: v('is-tv') === 'true', on: v('power-mode') === 'PowerOn' };
};

export default {
  type: 'roku', name: 'Roku', category: 'tv', ports: [PORT],
  blurb: 'Roku TVs, streaming sticks and boxes.',
  note: 'If the buttons don’t work, open Settings on the Roku, then System, Advanced system settings, Control by mobile apps, and choose Enabled.',
  fields: [{ key: 'host', label: 'Roku address', type: 'address', required: true }],

  async probe({ host, port }) {
    const i = await info({ host, port }, 2500);
    return i && { uid: i.uid, name: i.name, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const i = await info(config).catch(() => null);
    if (!i) throw new UserError('There is no Roku at that address. Make sure the TV is on.');
    return { uid: i.uid, name: i.name, config };
  },

  connect(ctx) {
    let apps = [];
    let appsAt = 0;
    let tv = false;
    const post = async (path) => {
      try { await request(at(ctx.config) + path, { method: 'POST', body: '' }); } catch (e) {
        if (e.status === 401 || e.status === 403) throw new UserError('The Roku is blocking remote control. On the Roku, open Settings, System, Advanced system settings, Control by mobile apps, and choose Enabled.');
        throw e;
      }
    };
    const poll = poller(ctx, async () => {
      const i = await info(ctx.config);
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
