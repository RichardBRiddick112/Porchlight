import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const at = (c, path) => `http://${c.host}:${c.port ?? 80}/YamahaExtendedControl/v1/${path}`;
async function call(config, path, timeout) {
  const r = await getJson(at(config, path), { timeout });
  if (r.response_code !== 0) throw new Error(`Yamaha answered ${r.response_code} to ${path}`);
  return r;
}
const about = async (config, timeout) => {
  const info = await call(config, 'system/getDeviceInfo', timeout);
  if (!info.device_id) return null;
  const net = await call(config, 'system/getNetworkStatus', timeout).catch(() => ({}));
  return { uid: info.device_id, model: `Yamaha ${info.model_name ?? ''}`.trim(), name: net.network_name || info.model_name || 'Yamaha' };
};
const tidy = (id) => id.replace(/_/g, ' ').replace(/^(hdmi|av|aux|cd|tv|usb)(\d*)$/i, (_, w, n) => `${w.toUpperCase()} ${n}`.trim()).replace(/^./, (c) => c.toUpperCase());

export default {
  type: 'yamaha', name: 'Yamaha receiver', category: 'receiver', ports: [80],
  blurb: 'Receivers, sound bars and speakers with MusicCast.',
  note: 'To let the app switch it on, turn on “Network Standby” in the receiver’s network settings.',
  fields: [{ key: 'host', label: 'Receiver address', type: 'address', required: true }],

  async probe({ host, port }) {
    const a = await about({ host, port }, 2500);
    return a && { uid: a.uid, name: a.name, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const a = await about(config).catch(() => null);
    if (!a) throw new UserError('No Yamaha device with MusicCast answered there. Make sure it’s switched on.');
    return { uid: a.uid, name: a.name, config: { ...config, name: a.name, model: a.model } };
  },

  connect(ctx) {
    const { config } = ctx;
    let known = null;
    let max = 100;
    const learn = async () => {
      const zone = (await call(config, 'system/getFeatures')).zone?.find((z) => z.id === 'main') ?? {};
      const names = await call(config, 'system/getNameText').catch(() => ({}));
      const named = (list, id) => list?.find((x) => x.id === id)?.text || tidy(id);
      max = zone.range_step?.find((r) => r.id === 'volume')?.max ?? 100;
      known = {
        sources: (zone.input_list ?? []).map((id) => ({ id, name: named(names.input_list, id) })),
        extraKeys: [
          { id: 'main/setVolume?volume=up', name: 'Volume up' }, { id: 'main/setVolume?volume=down', name: 'Volume down' },
          ...Array.from({ length: Math.min(zone.scene_num ?? 0, 8) }, (_, i) => ({ id: `main/recallScene?num=${i + 1}`, name: `Scene ${i + 1}` })),
          ...(zone.sound_program_list ?? []).map((id) => ({ id: `main/setSoundProgram?program=${encodeURIComponent(id)}`, name: `Sound mode: ${named(names.sound_program_list, id)}` })),
        ],
        rawHelp: 'The end of a MusicCast address, such as main/setSleep?sleep=30.',
      };
    };
    const poll = poller(ctx, async () => {
      if (!known) await learn();
      const s = await call(config, 'main/getStatus');
      max = s.max_volume || max;
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps: ['on', 'volume', 'mute', 'source', 'raw'], meta: known }]);
      ctx.setState('main', { on: s.power === 'on', source: s.input, muted: Boolean(s.mute), volume: Math.round((s.volume ?? 0) / max * 100) });
    });
    return {
      async command(_, set) {
        if ('on' in set) await call(config, `main/setPower?power=${set.on ? 'on' : 'standby'}`);
        if (set.source) await call(config, `main/setInput?input=${encodeURIComponent(set.source)}`);
        if ('volume' in set) await call(config, `main/setVolume?volume=${Math.round(set.volume / 100 * max)}`);
        if ('muted' in set) await call(config, `main/setMute?enable=${set.muted}`);
        for (const path of [set.key, set.raw].filter(Boolean)) {
          if (!/^(main|zone[234]|system|netusb|tuner|cd)\/\w+(\?[\w=&%.+-]*)?$/.test(path)) throw new UserError('That should look like main/setSleep?sleep=30.');
          await call(config, path);
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
