/*
Sony TV
Version 1.0.0

For Sony Bravia TVs from 2013 and later, with Google TV, Android TV or Sony’s own system.

## How to connect
1. On the TV, open Settings, then “Network & Internet”, “Home network”, “IP control”. On some models IP control is right under Network.
2. Set “Authentication” to “Normal and Pre-Shared Key”.
3. Choose “Pre-Shared Key” and type a password you make up, such as a few letters and numbers.
4. In Settings, “Network & Internet”, turn on “Remote start”, so the app can turn the TV on.
5. Find the TV’s address in its network settings, under “Network status”.
6. Type the address and that password here, and choose Connect.

## Good to know
- Inputs you gave a name on the TV show that name here.
- With a sound bar or receiver on the TV, the volume slider moves the TV’s own speakers. Choose the sound bar or receiver as the speakers of your activity instead.
- What’s playing in an app isn’t told by the TV.
- This was tested against a simulated TV, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, request, wakeOnLan } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const KEY = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'Confirm', back: 'Return', home: 'Home', volumeUp: 'VolumeUp', volumeDown: 'VolumeDown', mute: 'Mute', channelUp: 'ChannelUp', channelDown: 'ChannelDown' };
const EXTRA = [['Options', 'Options'], ['ActionMenu', 'Quick settings'], ['Input', 'Next input'], ['Display', 'Info'], ['GGuide', 'TV guide'], ['EPG', 'TV guide'], ['Forward', 'Fast forward'], ['Rewind', 'Rewind'], ['Stop', 'Stop'], ['SubTitle', 'Subtitles'], ['Audio', 'Sound track'], ['Netflix', 'Netflix button'], ...Array.from({ length: 10 }, (_, i) => [`Num${i}`, String(i)]), ['Red', 'Red'], ['Green', 'Green'], ['Yellow', 'Yellow'], ['Blue', 'Blue']];
const POWER_ON = 'AAAAAQAAAAEAAAAuAw==';
const at = ({ host, port }) => `http://${host}${port ? `:${port}` : ''}/sony`;
const off = (e) => /not power|display is off|illegal state/i.test(e.message);

async function ask(config, service, method, params, version = '1.0') {
  const a = await getJson(`${at(config)}/${service}`, { method: 'POST', headers: { 'X-Auth-PSK': config.key }, body: { method, id: 1, version, params: params ? [params] : [] } });
  if (a.error) throw Object.assign(new Error(`${a.error[1]}`), { code: a.error[0] });
  return a.result ?? [];
}
const refused = (e) => [401, 403].includes(e.status) || e.code === 403;

export default {
  type: 'bravia', name: 'Sony TV', category: 'tv',
  blurb: 'Sony Bravia TVs, with their inputs, apps and volume.',
  note: 'Give the TV a Pre-Shared Key first, in its IP control settings. The instructions below show where.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }, { key: 'key', label: 'Pre-Shared Key', type: 'password', required: true, help: 'The password you made up in the TV’s IP control settings.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, key: String(input.key ?? '').trim() };
    try {
      const [about = {}] = await ask(config, 'system', 'getSystemInformation');
      return { uid: about.serial || about.macAddr || '', name: 'Sony TV', config: { ...config, model: about.model ? `Sony ${about.model}` : 'Sony Bravia', mac: about.macAddr } };
    } catch (e) {
      if (refused(e)) throw new UserError('The TV didn’t accept that key. In the TV’s IP control settings, set Authentication to “Normal and Pre-Shared Key” and check the Pre-Shared Key.');
      throw new UserError('No Sony TV answered there. Check the address, and that the TV is on.');
    }
  },

  connect(ctx) {
    const { config } = ctx;
    let buttons = {};
    let sources = [];
    let learnedAt = 0;
    let max = 100;
    const show = () => ctx.setDevices([{ nativeId: 'main', name: 'Sony TV', kind: 'tv', model: config.model, caps: ['on', 'volume', 'mute', 'playback', 'skip', 'source', 'keys', 'raw'], meta: { sources, extraKeys: EXTRA.filter(([id], i) => buttons[id] && !(id === 'EPG' && buttons.GGuide && i)).map(([id, name]) => ({ id, name })), rawHelp: 'The name of a Sony button, such as PicOff or Teletext.' } }]);
    const press = async (code) => request(`${at(config)}/ircc`, {
      method: 'POST', headers: { 'X-Auth-PSK': config.key, 'Content-Type': 'text/xml; charset=UTF-8', SOAPACTION: '"urn:schemas-sony-com:service:IRCC:1#X_SendIRCC"' },
      body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:X_SendIRCC xmlns:u="urn:schemas-sony-com:service:IRCC:1"><IRCCCode>${code}</IRCCCode></u:X_SendIRCC></s:Body></s:Envelope>`,
    });
    const button = async (name) => {
      const code = buttons[Object.keys(buttons).find((b) => b.toLowerCase() === name.toLowerCase())];
      if (!code) throw new UserError(`This TV has no “${name}” button.`);
      await press(code);
    };
    const learn = async () => {
      const [, list = []] = await ask(config, 'system', 'getRemoteControllerInfo');
      buttons = Object.fromEntries(list.map((b) => [b.name, b.value]));
      const [inputs = []] = await ask(config, 'avContent', 'getCurrentExternalInputsStatus').catch(() => []);
      const [apps = []] = await ask(config, 'appControl', 'getApplicationList').catch(() => []);
      sources = [...inputs.map((i) => ({ id: i.uri, name: i.label || i.title })), ...apps.map((a) => ({ id: a.uri, name: a.title }))].filter((s) => s.id && s.name);
      if (list.length) learnedAt = Date.now();
    };
    show();
    const poll = poller(ctx, async () => {
      let power;
      try { [power = {}] = await ask(config, 'system', 'getPowerStatus'); } catch (e) {
        if (refused(e)) throw new UserError('The TV no longer accepts the key. Type the Pre-Shared Key from the TV’s IP control settings again under Configuration.');
        ctx.setState('main', { on: false }); // some TVs drop off the network in standby, which is normal
        return;
      }
      const on = power.status === 'active';
      if (!on) { ctx.setState('main', { on }); return; }
      if (Date.now() - learnedAt > 10 * 60_000) { await learn(); show(); }
      const [levels = []] = await ask(config, 'audio', 'getVolumeInformation').catch((e) => { if (off(e)) return []; throw e; });
      const level = levels.find((l) => l.target === 'speaker') ?? levels[0];
      const [now = {}] = await ask(config, 'avContent', 'getPlayingContentInfo').catch(() => []); // an app is open: it says nothing about those
      if (level) max = level.maxVolume > 0 ? level.maxVolume : 100;
      ctx.setState('main', { on, source: now.uri ?? '', title: now.programTitle ?? '', ...(level ? { volume: Math.round((level.volume / max) * 100), muted: Boolean(level.mute) } : {}) });
    });
    return {
      async command(_, set) {
        if (set.on) {
          if (config.mac) await wakeOnLan(config.mac, config.host);
          await ask(config, 'system', 'setPowerStatus', { status: true }).catch(() => press(POWER_ON)).catch(() => { throw new UserError('The TV didn’t wake up. Turn on “Remote start” in its network settings.'); });
        }
        if (set.on === false) await ask(config, 'system', 'setPowerStatus', { status: false });
        if ('volume' in set) await ask(config, 'audio', 'setAudioVolume', { target: 'speaker', volume: String(Math.round((set.volume / 100) * max)) });
        if ('muted' in set) await ask(config, 'audio', 'setAudioMute', { status: set.muted });
        if (set.source) await (/^(com\.sony\.dtv|localapp|kamaji)/.test(set.source) ? ask(config, 'appControl', 'setActiveApp', { uri: set.source }) : ask(config, 'avContent', 'setPlayContent', { uri: set.source }));
        if (set.playback) await button({ play: 'Play', pause: 'Pause', next: 'Next', previous: 'Prev' }[set.playback]);
        if (set.key) await button(KEY[set.key] ?? set.key);
        if (set.raw) await button(set.raw);
        poll.soon(set.on ? 3000 : 700);
      },
      close: poll.close,
    };
  },
};
