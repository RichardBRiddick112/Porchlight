/*
Sonos
Version 1.0.0

For Sonos speakers and soundbars.

## How to connect
1. Set the speaker up in the Sonos app first.
2. Choose it if it was found, or type its address. In the Sonos app, it’s under “About my system”.
3. Choose Connect. Add each speaker you want to control.

## Good to know
- Play, pause, skip and volume work with whatever is playing. Choose the music itself in the Sonos app.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { escapeXml, homeHost, request, unescapeXml, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 1400;
const SERVICES = {
  AVTransport: '/MediaRenderer/AVTransport/Control', RenderingControl: '/MediaRenderer/RenderingControl/Control', ZoneGroupTopology: '/ZoneGroupTopology/Control',
};

async function soap(where, service, action, args = {}) {
  const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:schemas-upnp-org:service:${service}:1">${Object.entries(args).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('')}</u:${action}></s:Body></s:Envelope>`;
  return request(where + SERVICES[service], { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPAction: `"urn:schemas-upnp-org:service:${service}:1#${action}"` } });
}

const describe = async ({ host, port }, timeout) => {
  const xml = await request(`http://${host}:${port ?? PORT}/xml/device_description.xml`, { timeout });
  if (!/Sonos/i.test(xmlValue(xml, 'manufacturer') ?? '')) return null;
  return { uid: xmlValue(xml, 'UDN').replace(/^uuid:/, ''), name: xmlValue(xml, 'roomName') || 'Sonos', model: xmlValue(xml, 'modelName') };
};

export default {
  type: 'sonos', name: 'Sonos', category: 'media', ports: [PORT],
  blurb: 'Sonos speakers and soundbars.',
  fields: [{ key: 'host', label: 'Speaker address', type: 'address', required: true }],

  async probe({ host, port }) {
    const d = await describe({ host, port }, 2500);
    return d && { uid: d.uid, name: `${d.name} speaker`, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const d = await describe(config).catch(() => null);
    if (!d) throw new UserError('There is no Sonos speaker at that address.');
    return { uid: d.uid, name: `${d.name} speaker`, config };
  },

  connect(ctx) {
    const self = `http://${ctx.config.host}:${ctx.config.port ?? PORT}`;
    let about;
    let leader = self; // grouped speakers only take play and pause through the group's leader
    const findLeader = async () => {
      const xml = xmlValue(await soap(self, 'ZoneGroupTopology', 'GetZoneGroupState'), 'ZoneGroupState') ?? '';
      const group = [...xml.matchAll(/<ZoneGroup\s[^>]*Coordinator="([^"]+)"[\s\S]*?<\/ZoneGroup>/g)].find((g) => g[0].includes(`UUID="${about.uid}"`));
      const member = group && [...group[0].matchAll(/<ZoneGroupMember\s[^>]*>/g)].map((m) => m[0]).find((m) => m.includes(`UUID="${group[1]}"`));
      const location = member && /Location="([^"]+)"/.exec(member)?.[1];
      leader = location && group[1] !== about.uid ? new URL(unescapeXml(location)).origin : self;
    };
    const poll = poller(ctx, async () => {
      about ??= await describe(ctx.config);
      if (!about) throw new Error('Not a Sonos reply');
      await findLeader();
      const master = { InstanceID: 0, Channel: 'Master' };
      const [transport, position, volume, mute] = await Promise.all([
        soap(leader, 'AVTransport', 'GetTransportInfo', { InstanceID: 0 }), soap(leader, 'AVTransport', 'GetPositionInfo', { InstanceID: 0 }),
        soap(self, 'RenderingControl', 'GetVolume', master), soap(self, 'RenderingControl', 'GetMute', master),
      ]);
      const track = xmlValue(position, 'TrackMetaData') ?? '';
      const playing = xmlValue(transport, 'CurrentTransportState');
      ctx.setDevices([{ nativeId: 'main', name: `${about.name} speaker`, kind: 'media', model: about.model, caps: ['playback', 'skip', 'volume', 'mute'], roomHint: about.name }]);
      ctx.setState('main', {
        playback: playing === 'PLAYING' || playing === 'TRANSITIONING' ? 'playing' : playing === 'PAUSED_PLAYBACK' ? 'paused' : 'idle',
        volume: Number(xmlValue(volume, 'CurrentVolume')), muted: xmlValue(mute, 'CurrentMute') === '1',
        title: xmlValue(track, 'dc:title') ?? '', artist: xmlValue(track, 'dc:creator') ?? '',
      });
    });
    return {
      async command(_, set) {
        const id = { InstanceID: 0 };
        if ('volume' in set) await soap(self, 'RenderingControl', 'SetVolume', { ...id, Channel: 'Master', DesiredVolume: set.volume });
        if ('muted' in set) await soap(self, 'RenderingControl', 'SetMute', { ...id, Channel: 'Master', DesiredMute: set.muted ? 1 : 0 });
        if (set.playback) {
          const action = { play: 'Play', pause: 'Pause', next: 'Next', previous: 'Previous' }[set.playback];
          try { await soap(leader, 'AVTransport', action, action === 'Play' ? { ...id, Speed: 1 } : id); } catch (e) {
            if (e.status === 500) throw new UserError(set.playback === 'play' ? 'Nothing is queued up. Start some music in the Sonos app first.' : "The speaker can't do that with what's playing.");
            throw e;
          }
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
