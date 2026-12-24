/*
Samsung TV
Version 1.0.0

For Samsung smart TVs from 2016 and newer.

## How to connect
1. Turn the TV on.
2. In the TV’s network settings, turn on “Power On with Mobile”. Without it, the app can’t switch the TV on.
3. Choose the TV if it was found, or type its address, and choose Connect.
4. A question appears on the TV. Use its remote to choose Allow.

## Good to know
- Switching the TV on uses Wake-on-LAN, which usually can’t leave Docker Desktop on Windows or Mac.
- Switching inputs doesn’t work on every model.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, wakeOnLan } from '../server/lib/net.js';
import { openSocket } from '../server/lib/socket.js';
import { poller } from '../server/lib/poll.js';

const KEY = { up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT', select: 'KEY_ENTER', back: 'KEY_RETURN', home: 'KEY_HOME', volumeUp: 'KEY_VOLUP', volumeDown: 'KEY_VOLDOWN', mute: 'KEY_MUTE', channelUp: 'KEY_CHUP', channelDown: 'KEY_CHDOWN' };
// The TV won't list its apps to other programs, so offer the common ones by their fixed ids.
const APPS = [['3201907018807', 'Netflix'], ['111299001912', 'YouTube'], ['3201910019365', 'Prime Video'], ['3201901017640', 'Disney+'], ['3201807016597', 'Apple TV'], ['3201606009684', 'Spotify']].map(([id, name]) => ({ id, name }));
// Samsung has no official way to pick an input, but its remote has a button for each one. Not every model listens to them.
const INPUTS = [1, 2, 3, 4].map((n) => ({ id: `KEY_HDMI${n}`, name: `HDMI ${n}` }));
const EXTRA = [['KEY_SOURCE', 'Source'], ['KEY_HDMI', 'Next HDMI input'], ['KEY_TV', 'Live TV'], ['KEY_MENU', 'Menu'], ['KEY_TOOLS', 'Tools'], ['KEY_INFO', 'Info'], ['KEY_GUIDE', 'Guide'], ['KEY_EXIT', 'Exit'], ['KEY_STOP', 'Stop'], ['KEY_REWIND', 'Rewind'], ['KEY_FF', 'Fast forward'], ['KEY_PMODE', 'Picture mode'], ['KEY_SLEEP', 'Sleep timer'],
  ['KEY_RED', 'Red'], ['KEY_GREEN', 'Green'], ['KEY_YELLOW', 'Yellow'], ['KEY_BLUE', 'Blue'], ...Array.from({ length: 10 }, (_, n) => [`KEY_${n}`, `Number ${n}`])].map(([id, name]) => ({ id, name }));

const about = async ({ host, infoPort = 8001 }, timeout) => {
  const { device } = await getJson(`http://${host}:${infoPort}/api/v2/`, { timeout });
  return device && /samsung/i.test(`${device.type} ${device.name}`) ? device : null;
};
const label = (d) => (d.name ?? 'Samsung TV').replace(/&quot;/g, '"').replace(/^\[TV\]\s*/, '');

/** Opens the remote-control channel. The first time, the TV asks its owner for permission and hands back a key to reuse. */
async function remote(config, wait) {
  const q = new URLSearchParams({ name: Buffer.from('Porchlight').toString('base64'), ...(config.token ? { token: config.token } : {}) });
  const url = `${config.port ? `ws://${config.host}:${config.port}` : `wss://${config.host}:8002`}/api/v2/channels/samsung.remote.control?${q}`;
  let answer;
  const reply = new Promise((resolve) => { answer = resolve; });
  const ws = await openSocket(url, { onMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.event === 'ms.channel.connect') answer({ token: m.data?.token });
    if (m.event === 'ms.channel.unauthorized') answer({ error: new UserError('The TV said no. On the TV, open Settings, General, External Device Manager, Device Connection Manager, and allow Porchlight.', 'press-button') });
  } });
  ws.once('close', () => answer({ error: new Error('TV closed the connection') }));
  const timer = setTimeout(() => answer({ error: new UserError('Nobody accepted on the TV. Choose Connect again, then pick Allow with the TV remote.', 'press-button') }), wait);
  const { error, token } = await reply;
  clearTimeout(timer);
  if (error) { ws.terminate(); throw error; }
  return { ws, token };
}

export default {
  type: 'samsung', name: 'Samsung TV', category: 'tv', ports: [8001],
  blurb: 'Samsung smart TVs from 2016 and newer.',
  note: 'To let the app switch the TV on, open the TV’s network settings and turn on “Power On with Mobile”.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Look at your TV', text: 'Turn the TV on, then choose Connect. A question appears on the TV. Use its remote to choose Allow.' },

  async probe({ host, port }) {
    const d = await about({ host, infoPort: port }, 2500);
    return d && { uid: d.wifiMac || d.id, name: label(d), config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, infoPort: input.infoPort };
    const d = await about(config).catch(() => null);
    if (!d) throw new UserError("Couldn't reach a Samsung TV there. Make sure the TV is on.");
    const { ws, token } = await remote(config, 45_000);
    ws.terminate();
    return { uid: d.wifiMac || d.id, name: label(d), config: { ...config, token, mac: d.wifiMac, name: label(d), model: d.modelName } };
  },

  connect(ctx) {
    const { config } = ctx;
    let link = null;
    let idle;
    const send = async (message) => {
      if (link?.readyState !== 1) {
        const r = await remote(config, 10_000);
        link = r.ws;
        if (r.token && r.token !== config.token) ctx.saveConfig({ token: r.token });
      }
      link.send(JSON.stringify(message));
      clearTimeout(idle);
      idle = setTimeout(() => link?.close(), 60_000);
    };
    const press = (key) => send({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' } });
    const poll = poller(ctx, async () => {
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'tv', model: config.model, caps: ['on', 'source', 'keys', 'playback', 'raw'], meta: { sources: [...INPUTS, ...APPS], extraKeys: EXTRA, rawHelp: 'The name of a Samsung remote button, such as KEY_AMBIENT.' } }]);
      // When it's off, a Samsung TV either says "standby" or stops answering. Both simply mean "off".
      const d = await about(config, 2500).catch(() => null);
      ctx.setState('main', { on: Boolean(d) && (d.PowerState ?? 'on') === 'on' });
    });
    return {
      async command(_, set, device) {
        if (set.on && !device.state.on) {
          if (config.mac) await wakeOnLan(config.mac, config.host);
          if (await about(config, 2000).catch(() => null)) await press('KEY_POWER');
          else if (!config.mac) throw new UserError('This TV can only be switched on with its own remote.');
          return poll.soon(6000);
        }
        if (set.on === false) { if (device.state.on) await press('KEY_POWER'); return poll.soon(4000); }
        if (set.key) await press(KEY[set.key] ?? set.key);
        if (set.raw) {
          if (!/^KEY_\w+$/.test(set.raw)) throw new UserError('Samsung button names start with KEY_, such as KEY_AMBIENT.');
          await press(set.raw);
        }
        if (set.playback) await press({ play: 'KEY_PLAY', pause: 'KEY_PAUSE' }[set.playback]);
        if (/^KEY_/.test(set.source ?? '')) await press(set.source);
        else if (set.source) await send({ method: 'ms.channel.emit', params: { event: 'ed.apps.launch', to: 'host', data: { appId: set.source, action_type: 'DEEP_LINK' } } });
      },
      close() { poll.close(); clearTimeout(idle); link?.terminate(); },
    };
  },
};
