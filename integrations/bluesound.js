/*
Bluesound
Version 1.0.0

For Bluesound players and speakers, and other equipment with BluOS inside, such as NAD, DALI, Monitor Audio and Cyrus.

## How to connect
1. Set the player up in the BluOS app first.
2. Find its address in the BluOS app, under Help, Diagnostics, or in your router’s list of devices.
3. Type the address here and choose Connect. The player brings its name along.

## Good to know
- Your presets and the player’s inputs can be chosen under “Apps and inputs”.
- Playing on several players together is still set up in the BluOS app.
- Volume changes do nothing when the player is set to a fixed volume.
- This was tested against a simulated player, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const url = ({ host, port = 11000 }, path) => `http://${host}:${port}/${path}`;
const attribute = (xml, name) => { const v = new RegExp(`\\b${name}="([^"]*)"`).exec(xml)?.[1]; return v === undefined ? undefined : unescapeXml(v); };

async function about({ host, port }) {
  const xml = /<SyncStatus\b[^>]*>/.exec(await request(url({ host, port }, 'SyncStatus'), { timeout: 2500 }))?.[0];
  return xml ? { uid: attribute(xml, 'mac') ?? attribute(xml, 'id'), name: attribute(xml, 'name') || 'Bluesound', config: { host, port, name: attribute(xml, 'name'), model: [attribute(xml, 'brand'), attribute(xml, 'modelName')].filter(Boolean).join(' ') } } : null;
}

export default {
  type: 'bluesound', name: 'Bluesound', category: 'media', ports: [11000],
  blurb: 'Bluesound players and speakers, and NAD and others with BluOS.',
  fields: [{ key: 'host', label: 'Player address', type: 'address', required: true }],
  probe: about,

  async setup(input) {
    const found = await about({ host: await homeHost(input.host), port: input.port }).catch(() => null);
    if (!found) throw new UserError('There is no Bluesound player at that address.');
    return found;
  },

  connect(ctx) {
    const { config } = ctx;
    let sources = [];
    let learnedAt = 0;
    const get = (path) => request(url(config, path));
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name || 'Bluesound', kind: 'media', model: config.model, caps: ['volume', 'mute', 'playback', 'skip', ...(sources.length ? ['source'] : [])], meta: { sources } }]);
    show();
    const poll = poller(ctx, async () => {
      if (Date.now() - learnedAt > 5 * 60_000) {
        const presets = [...(await get('Presets').catch(() => '')).matchAll(/<preset\b[^>]*>/g)].map(([x]) => ({ id: `preset/${attribute(x, 'id')}`, name: attribute(x, 'name') }));
        const inputs = [...(await get('RadioBrowse?service=Capture').catch(() => '')).matchAll(/<item\b[^>]*>/g)].map(([x]) => ({ id: attribute(x, 'URL'), name: attribute(x, 'text') })).filter((i) => i.id);
        sources = [...inputs, ...presets].filter((s) => s.name);
        learnedAt = Date.now();
        show();
      }
      const s = await get('Status');
      const state = xmlValue(s, 'state');
      const input = xmlValue(s, 'streamUrl') || '';
      ctx.setState('main', {
        volume: Math.max(0, Number(xmlValue(s, 'volume'))), muted: xmlValue(s, 'mute') === '1',
        playback: ['play', 'stream', 'connecting'].includes(state) ? 'playing' : state === 'pause' ? 'paused' : 'idle',
        title: xmlValue(s, 'name') || xmlValue(s, 'title1') || '', artist: xmlValue(s, 'artist') || xmlValue(s, 'title2') || '',
        source: sources.find((x) => x.id === input || x.id === encodeURIComponent(input))?.id ?? '',
      });
    });
    return {
      async command(_, set) {
        if ('volume' in set) await get(`Volume?level=${set.volume}`);
        if ('muted' in set) await get(`Volume?mute=${set.muted ? 1 : 0}`);
        if (set.playback) await get({ play: 'Play', pause: 'Pause', next: 'Skip', previous: 'Back' }[set.playback]);
        if (set.source) await get(set.source.startsWith('preset/') ? `Preset?id=${encodeURIComponent(set.source.slice(7))}` : `Play?url=${/%/.test(set.source) ? set.source : encodeURIComponent(set.source)}`);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
