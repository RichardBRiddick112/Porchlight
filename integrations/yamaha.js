/*
Yamaha receivers
Version 1.2.0

For Yamaha receivers, sound bars and speakers with MusicCast.

## How to connect
1. Connect the receiver to your network, with the MusicCast app if needed.
2. In its network settings, turn on “Network Standby”. Without it, the app can’t switch the receiver on.
3. Choose it if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
4. Choose Connect. The app reads your inputs and sound modes.

## Good to know
- For a second TV or set of speakers, make it shared equipment in Settings, Rooms, and add its other zones.
- Custom codes are the end of a MusicCast address, such as main/setSleep?sleep=30.
- This was tested against a simulated device, not a real one.

## Version history
- 1.2.0 (2026-12-26): Tells which sound mode is on, which can be shown on a button.
- 1.1.0 (2026-12-23): Other zones can be added, each with its own room.
- 1.0.0 (2026-12-23): First version.
*/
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
const tidy = (id) => id.replace(/_/g, ' ').replace(/^zone(\d)$/, 'zone $1').replace(/^(hdmi|av|aux|cd|tv|usb)(\d*)$/i, (_, w, n) => `${w.toUpperCase()} ${n}`.trim()).replace(/^./, (c) => c.toUpperCase());

export default {
  type: 'yamaha', name: 'Yamaha receiver', category: 'receiver', ports: [80],
  blurb: 'Receivers, sound bars and speakers with MusicCast.',
  note: 'To let the app switch it on, turn on “Network Standby” in the receiver’s network settings.',
  fields: [{ key: 'host', label: 'Receiver address', type: 'address', required: true }],
  parts: { word: 'zone' },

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
    let known = null; // what each zone can do
    const max = {};
    const learn = async () => {
      const zones = (await call(config, 'system/getFeatures')).zone ?? [];
      const names = await call(config, 'system/getNameText').catch(() => ({}));
      const named = (list, id) => list?.find((x) => x.id === id)?.text || tidy(id);
      known = Object.fromEntries(zones.map((zone) => {
        max[zone.id] = zone.range_step?.find((r) => r.id === 'volume')?.max ?? 100;
        const z = zone.id;
        return [z, {
          title: named(names.zone_list, z),
          modes: Object.fromEntries((zone.sound_program_list ?? []).map((id) => [id, named(names.sound_program_list, id)])),
          sources: (zone.input_list ?? []).map((id) => ({ id, name: named(names.input_list, id) })),
          extraKeys: [
            { id: `${z}/setVolume?volume=up`, name: 'Volume up' }, { id: `${z}/setVolume?volume=down`, name: 'Volume down' },
            ...Array.from({ length: Math.min(zone.scene_num ?? 0, 8) }, (_, i) => ({ id: `${z}/recallScene?num=${i + 1}`, name: `Scene ${i + 1}` })),
            ...(zone.sound_program_list ?? []).map((id) => ({ id: `${z}/setSoundProgram?program=${encodeURIComponent(id)}`, name: `Sound mode: ${named(names.sound_program_list, id)}` })),
          ],
          rawHelp: `The end of a MusicCast address, such as ${z}/setSleep?sleep=30.`,
        }];
      }));
    };
    const poll = poller(ctx, async () => {
      if (!known) await learn();
      const status = async (z) => {
        const s = await call(config, `${z}/getStatus`);
        max[z] = s.max_volume || max[z] || 100;
        return [z, { on: s.power === 'on', source: s.input, muted: Boolean(s.mute), volume: Math.round((s.volume ?? 0) / max[z] * 100), ...(s.sound_program ? { soundMode: known[z]?.modes[s.sound_program] ?? tidy(s.sound_program) } : {}) }];
      };
      const states = [await status('main')];
      for (const p of ctx.parts) if (known[p.id]) states.push(await status(p.id));
      const caps = ['on', 'volume', 'mute', 'source', 'raw'];
      const meta = (z) => { const { title, modes, ...rest } = known[z] ?? {}; return rest; };
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'receiver', model: config.model, caps, meta: meta('main') },
        ...ctx.parts.map((p) => ({ nativeId: p.id, name: p.name, kind: 'receiver', model: `${config.model}, ${known[p.id]?.title ?? tidy(p.id)}`, caps, meta: meta(p.id) }))]);
      for (const [z, s] of states) ctx.setState(z, s);
    });
    return {
      async command(z, set) {
        if ('on' in set) await call(config, `${z}/setPower?power=${set.on ? 'on' : 'standby'}`);
        if (set.source) await call(config, `${z}/setInput?input=${encodeURIComponent(set.source)}`);
        if ('volume' in set) await call(config, `${z}/setVolume?volume=${Math.round(set.volume / 100 * (max[z] ?? 100))}`);
        if ('muted' in set) await call(config, `${z}/setMute?enable=${set.muted}`);
        for (const path of [set.key, set.raw].filter(Boolean)) {
          if (!/^(main|zone[234]|system|netusb|tuner|cd)\/\w+(\?[\w=&%.+-]*)?$/.test(path)) throw new UserError('That should look like main/setSleep?sleep=30.');
          await call(config, path);
        }
        poll.soon();
      },
      refresh() { poll.soon(); },
      async find() {
        await learn();
        return Object.entries(known).filter(([z]) => z !== 'main').map(([id, z]) => ({ id, name: `${config.name} ${z.title.toLowerCase()}`, about: z.title }));
      },
      close: poll.close,
    };
  },
};
