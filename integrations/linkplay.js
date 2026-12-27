/*
WiiM and LinkPlay
Version 1.0.0

For WiiM streamers and amplifiers, and speakers with LinkPlay inside: Arylic, Audio Pro, iEAST, DOSS, Edifier, GGMM, Muzo and others.

## How to connect
1. Set the speaker up in its own app first, such as WiiM Home.
2. Find its address in that app, in the device’s settings, or in your router’s list of devices.
3. Type the address here and choose Connect. The speaker brings its name along.

## Good to know
- Presets you saved in the speaker’s own app are under More buttons, from 1 to 12.
- Only the inputs this model says it has are shown.
- Playing on several speakers together is still set up in the speaker’s own app.
- A WiiM Amp or WiiM Ultra on the TV’s HDMI cable can be the speakers of an activity.
- This was tested against a simulated speaker, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, unescapeXml } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const at = ({ host, port, secure }) => `${secure ? 'https' : 'http'}://${host}${port ? `:${port}` : ''}/httpapi.asp?command=`;
const ask = async (config, command) => JSON.parse(await request(at(config) + encodeURIComponent(command)));
const tell = async (config, command) => { const a = await request(at(config) + encodeURIComponent(command)); if (/fail|unknown command/i.test(a)) throw new Error(`The speaker answered: ${a}`); };
// The speaker says what it has as one number, with a bit per input. `mode` is how it reports the one that's on.
const INPUTS = [[2, 'line-in', 'Line in', 40], [4, 'bluetooth', 'Bluetooth', 41], [16, 'optical', 'Optical', 43], [32, 'RCA', 'RCA', 44], [64, 'co-axial', 'Coaxial', 45], [128, 'FM', 'FM radio', 46], [256, 'line-in2', 'Line in 2', 47], [512, 'XLR', 'XLR', 48], [1024, 'HDMI', 'HDMI', 49], [2048, 'cd', 'CD', 50], [32768, 'PCUSB', 'USB from a computer', 51], [65536, 'phono', 'Phono', 54], [262144, 'optical2', 'Optical 2', 56], [524288, 'co-axial2', 'Coaxial 2', 57], [4194304, 'ARC', 'HDMI ARC', 58]];
const NETWORK = { id: 'wifi', name: 'Streaming' };
const text = (hex) => { const t = /^([0-9a-f]{2})+$/i.test(hex ?? '') ? Buffer.from(hex, 'hex').toString('utf8') : hex ?? ''; return /^(unknown|un_?known)$/i.test(t) ? '' : unescapeXml(t); };
const PRESETS = Array.from({ length: 12 }, (_, i) => ({ id: `preset${i + 1}`, name: `Preset ${i + 1}` }));

async function about({ host, port }) {
  let last;
  for (const secure of [true, false]) {
    const config = { host, port, secure };
    try { const s = await ask(config, 'getStatusEx'); if (s.uuid) return { uid: s.uuid, name: s.DeviceName || 'Speaker', config: { ...config, name: s.DeviceName, model: s.project?.replace(/_/g, ' '), inputs: Number(s.plm_support) || 0 } }; } catch (e) { last = e; }
  }
  throw last ?? new Error('Not a LinkPlay speaker');
}

export default {
  type: 'linkplay', name: 'WiiM and LinkPlay', category: 'media',
  blurb: 'WiiM streamers, and speakers by Arylic, Audio Pro, iEAST and others with LinkPlay inside.',
  fields: [{ key: 'host', label: 'Speaker address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    return about(config).catch(() => { throw new UserError('No WiiM or LinkPlay speaker answered there. Check the address, and that the speaker is on.'); });
  },

  connect(ctx) {
    const { config } = ctx;
    const inputs = INPUTS.filter(([bit]) => config.inputs & bit);
    ctx.setDevices([{ nativeId: 'main', name: config.name || 'Speaker', kind: 'media', model: config.model, caps: ['volume', 'mute', 'playback', 'skip', 'source'], meta: { sources: [NETWORK, ...inputs.map(([, id, name]) => ({ id, name }))], extraKeys: PRESETS } }]);
    const poll = poller(ctx, async () => {
      const s = await ask(config, 'getPlayerStatusEx');
      const mode = Number(s.mode);
      const input = inputs.find(([, , , m]) => m === mode);
      // Newer ones tell what's playing in a cleaner way.
      const more = input ? null : (await ask(config, 'getMetaInfo').catch(() => null))?.metaData;
      const clean = (v) => (/^unknown$/i.test(v ?? '') ? '' : v);
      ctx.setState('main', {
        volume: Number(s.vol), muted: s.mute === '1', source: input ? input[1] : NETWORK.id,
        playback: s.status === 'play' || s.status === 'load' ? 'playing' : s.status === 'pause' ? 'paused' : 'idle',
        title: input ? input[2] : clean(more?.title) || text(s.Title), artist: input ? '' : clean(more?.artist) || text(s.Artist),
      });
    });
    return {
      async command(_, set) {
        const player = (c) => tell(config, `setPlayerCmd:${c}`);
        if (set.source) await player(`switchmode:${set.source}`);
        if ('volume' in set) await player(`vol:${set.volume}`);
        if ('muted' in set) await player(`mute:${set.muted ? 1 : 0}`);
        if (set.playback) await player({ play: 'resume', pause: 'pause', next: 'next', previous: 'prev' }[set.playback]);
        if (set.key) await tell(config, `MCUKeyShortClick:${set.key.replace('preset', '')}`);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
