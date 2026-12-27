/*
Internet radios (Frontier Silicon)
Version 1.0.0

For internet radios and sound systems with a Frontier Silicon chip: Roberts, Hama, Medion, Silvercrest, Auna, Technisat, Sangean, Ruark, Pure and many more. They usually work with the UNDOK or OKTIV app.

## How to connect
1. Connect the radio to your Wi-Fi, in its own menu.
2. Find its address on the radio, under System settings, Network, “View settings”, or in your router’s list of devices.
3. Type the address here and choose Connect. Leave the PIN at 1234, unless you changed it on the radio.

## Good to know
- Stations you saved on the radio show up as sources, next to its modes such as Internet radio, DAB and Bluetooth.
- The radio only lets one app in at a time. If the UNDOK app stops working while this is on, close that app and open it again.
- To let the app turn the radio on, keep its network on in standby. It’s in the radio’s network settings.
- This was tested against a simulated radio, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

/** Every value of the radio has a name. The answer wraps it in its kind: <c8_array>text</c8_array> or <u8>1</u8>. */
async function call(config, path, more = '') {
  const xml = await request(`${config.api}/${path}?pin=${encodeURIComponent(config.pin)}${more}`);
  const status = xmlValue(xml, 'status');
  if (status !== 'FS_OK') throw Object.assign(new Error(`The radio answered ${status}`), { answer: status });
  return xml;
}
const read = async (config, name) => { const xml = /<value>([\s\S]*?)<\/value>/.exec(await call(config, `GET/netRemote.${name}`))?.[1] ?? ''; return xmlValue(xml, /<(\w+)/.exec(xml)?.[1] ?? 'none') ?? ''; };
const write = (config, name, v) => call(config, `SET/netRemote.${name}`, `&value=${encodeURIComponent(v)}`);
const list = async (config, name) => {
  const xml = await call(config, `LIST_GET_NEXT/netRemote.${name}/-1`, '&maxItems=40').catch(() => '');
  return [...xml.matchAll(/<item key="(\d+)">([\s\S]*?)<\/item>/g)].map(([, key, body]) => ({ key, ...Object.fromEntries([...body.matchAll(/<field name="(\w+)">\s*<(\w+)>([\s\S]*?)<\/\2>/g)].map(([field, name2]) => [name2, xmlValue(field, /<field[^>]*>\s*<(\w+)/.exec(field)[1])])) }));
};

export default {
  type: 'frontier-silicon', name: 'Internet radio (UNDOK)', category: 'media',
  blurb: 'Internet radios and speakers that work with the UNDOK app: Roberts, Hama, Medion, Silvercrest, Sangean, Ruark and others.',
  fields: [{ key: 'host', label: 'Radio address', type: 'address', required: true }, { key: 'pin', label: 'PIN', type: 'text', value: '1234', placeholder: '1234', help: 'It’s 1234 unless you changed it on the radio.' }],

  async setup(input) {
    const host = await homeHost(input.host);
    let api;
    for (const port of input.port ? [input.port] : [80, 2244]) {
      const xml = await request(`http://${host}:${port}/device`, { timeout: 4000 }).catch(() => '');
      const path = xmlValue(xml, 'webfsapi');
      if (path) { const u = new URL(path); api = `http://${host}:${u.port || 80}${u.pathname}`; break; }
    }
    if (!api) throw new UserError('No internet radio answered there. Check the address, and that the radio works with the UNDOK app.');
    const config = { host, port: input.port, api, pin: String(input.pin ?? '').trim() || '1234' };
    try {
      const name = await read(config, 'sys.info.friendlyName');
      const uid = await read(config, 'sys.info.radioId').catch(() => '');
      return { uid, name: name || 'Internet radio', config: { ...config, name } };
    } catch (e) {
      if (e.status === 403) throw new UserError('The radio didn’t accept that PIN. It’s in the radio’s network settings, under “NetRemote PIN setup”.');
      throw new UserError('The radio didn’t answer the way it should. Turn it off and on, then try again.');
    }
  },

  connect(ctx) {
    const { config } = ctx;
    let sources = [];
    let steps = 32;
    let learned = false;
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name || 'Internet radio', kind: 'media', model: 'Frontier Silicon', caps: ['on', 'volume', 'mute', 'playback', 'skip', ...(sources.length ? ['source'] : [])], meta: { sources } }]);
    show();
    const poll = poller(ctx, async () => {
      const on = await read(config, 'sys.power') === '1';
      if (!on) { ctx.setState('main', { on, playback: 'idle', title: '', artist: '' }); return; }
      if (!learned) {
        steps = Number(await read(config, 'sys.caps.volumeSteps')) || 33;
        const modes = (await list(config, 'sys.caps.validModes')).filter((m) => m.selectable !== '0' && m.label).map((m) => ({ id: `mode/${m.key}`, name: m.label }));
        await write(config, 'nav.state', 1).catch(() => {}); // the radio only shows its presets to who asks for them this way
        const presets = (await list(config, 'nav.presets')).filter((p) => p.name).map((p) => ({ id: `preset/${p.key}`, name: p.name }));
        sources = [...modes, ...presets];
        learned = true;
        show();
      }
      const [volume, mute, status, name, text, mode] = [await read(config, 'sys.audio.volume'), await read(config, 'sys.audio.mute'), await read(config, 'play.status'), await read(config, 'play.info.name').catch(() => ''), await read(config, 'play.info.text').catch(() => ''), await read(config, 'sys.mode')];
      ctx.setState('main', { on, volume: Math.round((Number(volume) / (steps - 1)) * 100), muted: mute === '1', playback: ['1', '2', '4'].includes(status) ? 'playing' : status === '3' ? 'paused' : 'idle', title: name, artist: text, source: `mode/${mode}` });
    });
    return {
      async command(_, set) {
        if ('on' in set) await write(config, 'sys.power', set.on ? 1 : 0);
        if ('volume' in set) await write(config, 'sys.audio.volume', Math.round((set.volume / 100) * (steps - 1)));
        if ('muted' in set) await write(config, 'sys.audio.mute', set.muted ? 1 : 0);
        if (set.playback) await write(config, 'play.control', { play: 1, pause: 2, next: 3, previous: 4 }[set.playback]);
        if (set.source) {
          const [kind, key] = set.source.split('/');
          if (kind === 'mode') { await write(config, 'sys.mode', key); learned = false; } else { await write(config, 'nav.state', 1); await write(config, 'nav.action.selectPreset', key); }
        }
        poll.soon(1200);
      },
      close: poll.close,
    };
  },
};
