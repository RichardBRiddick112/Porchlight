/*
Google Cast
Version 1.0.1

For Chromecast, Google TV, Nest speakers, and TVs with Cast built in.

## How to connect
1. Set the device up in the Google Home app first, on the same network as this app.
2. Choose it if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
3. Choose Connect. There’s nothing to accept on the device.

## Good to know
- Play, pause and volume work with whatever is playing. This app can’t start something new on it.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.1 (2026-12-28): Listed under Video streamer. Speakers are still under Music and speakers too.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { CastChannel } from '../server/lib/cast-channel.js';

const about = async ({ host, infoPort = 8008 }, timeout) => {
  const i = await getJson(`http://${host}:${infoPort}/setup/eureka_info?params=name,device_info`, { timeout }).catch(() => null);
  return { uid: i?.device_info?.mac_address ?? i?.mac_address ?? '', name: i?.name ?? 'Chromecast', model: i?.device_info?.model_name, screen: i?.device_info?.capabilities?.display_supported ?? true };
};

export default {
  type: 'cast', name: 'Google Cast', category: 'streamers', ports: [8009],
  blurb: 'Chromecast, Google TV, Nest speakers and TVs with Cast built in.',
  fields: [{ key: 'host', label: 'Device address', type: 'address', required: true }],

  async probe({ host, port }) {
    const link = await CastChannel.open({ host, port }, 2500);
    link.close();
    const i = await about({ host }, 2500);
    return { uid: i.uid, name: i.name, config: { host }, category: i.screen ? 'streamers' : 'media' };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, infoPort: input.infoPort };
    try { (await CastChannel.open(config)).close(); } catch { throw new UserError('There is no Google Cast device at that address.'); }
    const i = await about(config);
    return { uid: i.uid, name: i.name, config: { ...config, name: i.name, model: i.model, screen: i.screen } };
  },

  connect(ctx) {
    const { config } = ctx;
    let link = null;
    let closed = false;
    let failures = 0;
    let timer;
    let next = 1;
    let app = null; // the running app's channel
    let session = null; // what that app is playing
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: config.screen ? 'tv' : 'media', model: config.model ?? 'Google Cast', caps: ['volume', 'mute', 'playback', 'skip'] }]);

    const onMessage = ({ data }) => {
      if (data.type === 'RECEIVER_STATUS') {
        const { applications: [running] = [], volume } = data.status ?? {};
        if (volume) ctx.setState('main', { volume: Math.round((volume.level ?? 0) * 100), muted: Boolean(volume.muted) });
        ctx.setState('main', { app: running && !running.isIdleScreen ? running.displayName : '' });
        const usable = running?.namespaces?.some((n) => n.name === 'urn:x-cast:com.google.cast.media') ? running.transportId : null;
        if (usable && usable !== app) {
          link.send('connection', { type: 'CONNECT' }, usable);
          link.send('media', { type: 'GET_STATUS', requestId: next++ }, usable);
        }
        if (!usable) { session = null; ctx.setState('main', { playback: 'idle', title: '', artist: '' }); }
        app = usable;
      }
      if (data.type === 'MEDIA_STATUS') {
        const [s] = data.status ?? [];
        session = s?.mediaSessionId ?? null;
        const media = s?.media?.metadata;
        ctx.setState('main', {
          playback: ['PLAYING', 'BUFFERING'].includes(s?.playerState) ? 'playing' : s?.playerState === 'PAUSED' ? 'paused' : 'idle',
          ...(media ? { title: media.title ?? '', artist: media.artist ?? media.subtitle ?? '' } : {}),
        });
      }
    };
    const again = (ms) => { clearTimeout(timer); if (!closed) timer = setTimeout(start, ms); };
    async function start() {
      try {
        const l = await CastChannel.open(config);
        if (closed) return void l.close();
        link = l;
        failures = 0;
        app = null;
        l.on('message', onMessage);
        l.on('close', () => { link = null; again(3000); });
        l.send('receiver', { type: 'GET_STATUS', requestId: next++ });
        ctx.ok();
      } catch (e) {
        failures += 1;
        if (failures >= 2) ctx.fail(e);
        again(Math.min(60_000, 3000 * failures));
      }
    }
    start();

    return {
      async command(_, set) {
        if (!link) throw new Error('Not connected');
        if ('volume' in set) link.send('receiver', { type: 'SET_VOLUME', volume: { level: set.volume / 100 }, requestId: next++ });
        if ('muted' in set) link.send('receiver', { type: 'SET_VOLUME', volume: { muted: set.muted }, requestId: next++ });
        if (set.playback) {
          if (!app || session === null) throw new UserError('Nothing is playing right now. Start something from your phone first.');
          const jump = { next: 1, previous: -1 }[set.playback];
          link.send('media', { ...(jump ? { type: 'QUEUE_UPDATE', jump } : { type: set.playback.toUpperCase() }), mediaSessionId: session, requestId: next++ }, app);
        }
      },
      close() { closed = true; clearTimeout(timer); link?.close(); },
    };
  },
};
