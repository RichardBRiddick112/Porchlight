/*
Bose SoundTouch
Version 1.0.0

For Bose SoundTouch speakers, sound bars and Wave systems. The app talks to them directly, inside your home, so it keeps working now that Bose has stopped the SoundTouch service.

## How to connect
1. Make sure the speaker is on your home’s Wi-Fi or plugged into the network.
2. Find its address in your router’s list of devices.
3. Type the address here and choose Connect. The speaker brings its name along.

## Good to know
- The six preset buttons are under More buttons. A preset that needs Bose’s own service, such as a radio station, may no longer play.
- Bluetooth, AUX and AirPlay on the speaker keep working.
- Newer Bose speakers and sound bars, such as Home Speaker 500 and Smart Soundbar, work in another way and aren’t supported.
- This was tested against a simulated speaker, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const url = ({ host, port = 8090 }, path) => `http://${host}:${port}/${path}`;
const attribute = (xml, tag, name) => new RegExp(`<${tag}\\b[^>]*\\b${name}="([^"]*)"`).exec(xml)?.[1];
const EXTRA = [...Array.from({ length: 6 }, (_, i) => ({ id: `PRESET_${i + 1}`, name: `Preset ${i + 1}` })), { id: 'SHUFFLE_ON', name: 'Shuffle on' }, { id: 'SHUFFLE_OFF', name: 'Shuffle off' }];

async function about({ host, port }) {
  const xml = await request(url({ host, port }, 'info'), { timeout: 2500 });
  const uid = attribute(xml, 'info', 'deviceID');
  return uid ? { uid, name: xmlValue(xml, 'name') || 'Bose SoundTouch', config: { host, port, name: xmlValue(xml, 'name'), model: `Bose ${xmlValue(xml, 'type') ?? 'SoundTouch'}` } } : null;
}

export default {
  type: 'soundtouch', name: 'Bose SoundTouch', category: 'media', ports: [8090],
  blurb: 'Bose SoundTouch speakers and sound bars, without Bose’s service.',
  fields: [{ key: 'host', label: 'Speaker address', type: 'address', required: true }],
  probe: about,

  async setup(input) {
    const found = await about({ host: await homeHost(input.host), port: input.port }).catch(() => null);
    if (!found) throw new UserError('There is no Bose SoundTouch speaker at that address.');
    return found;
  },

  connect(ctx) {
    const { config } = ctx;
    let sources = [];
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name || 'Bose SoundTouch', kind: 'media', model: config.model, caps: ['on', 'volume', 'mute', 'playback', 'skip', ...(sources.length ? ['source'] : [])], meta: { sources, extraKeys: EXTRA } }]);
    show();
    const post = (path, body) => request(url(config, path), { method: 'POST', headers: { 'Content-Type': 'application/xml' }, body });
    const press = async (key) => { for (const how of ['press', 'release']) await post('key', `<key state="${how}" sender="Gabbo">${key}</key>`); };
    const poll = poller(ctx, async () => {
      if (!sources.length) {
        const xml = await request(url(config, 'sources')).catch(() => '');
        sources = [...xml.matchAll(/<sourceItem\b([^>]*)>([^<]*)</g)].map(([, a, name]) => ({ source: /source="([^"]*)"/.exec(a)?.[1], account: /sourceAccount="([^"]*)"/.exec(a)?.[1] ?? '', ready: /status="READY"/.test(a), name }))
          .filter((s) => s.ready && ['AUX', 'BLUETOOTH', 'PRODUCT'].includes(s.source)).map((s) => ({ id: `${s.source}/${s.account}`, name: s.source === 'BLUETOOTH' ? 'Bluetooth' : s.source === 'PRODUCT' ? (s.account === 'TV' ? 'TV' : s.account.replace(/_/g, ' ')) : s.name?.trim() || 'AUX' }));
        if (sources.length) show();
      }
      const [now, volume] = [await request(url(config, 'now_playing')), await request(url(config, 'volume'))];
      const source = attribute(now, 'nowPlaying', 'source');
      const account = attribute(now, 'nowPlaying', 'sourceAccount') ?? '';
      const status = xmlValue(now, 'playStatus');
      ctx.setState('main', {
        on: source !== 'STANDBY', volume: Number(xmlValue(volume, 'actualvolume')), muted: xmlValue(volume, 'muteenabled') === 'true',
        playback: status === 'PLAY_STATE' || status === 'BUFFERING_STATE' ? 'playing' : status === 'PAUSE_STATE' ? 'paused' : 'idle',
        title: source === 'STANDBY' ? '' : xmlValue(now, 'track') || xmlValue(now, 'stationName') || '', artist: xmlValue(now, 'artist') ?? '',
        source: sources.find((s) => s.id === `${source}/${account}`)?.id ?? '',
      });
    });
    return {
      async command(_, set) {
        // The power button does both, so look first.
        if ('on' in set && ((attribute(await request(url(config, 'now_playing')), 'nowPlaying', 'source') !== 'STANDBY') !== set.on)) await press('POWER');
        if (set.source) { const [source, account] = set.source.split('/'); await post('select', `<ContentItem source="${source}" sourceAccount="${account}"></ContentItem>`); }
        if ('volume' in set) await post('volume', `<volume>${set.volume}</volume>`);
        if ('muted' in set && (xmlValue(await request(url(config, 'volume')), 'muteenabled') === 'true') !== set.muted) await press('MUTE');
        if (set.playback) await press({ play: 'PLAY', pause: 'PAUSE', next: 'NEXT_TRACK', previous: 'PREV_TRACK' }[set.playback]);
        if (set.key) await press(set.key);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
