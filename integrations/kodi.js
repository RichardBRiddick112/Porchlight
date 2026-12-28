/*
Kodi
Version 1.0.1

For Kodi on a computer, a Raspberry Pi, LibreELEC, OSMC, CoreELEC or a box with Android.

## How to connect
1. In Kodi, open Settings, then Services, then Control.
2. Turn on “Allow remote control via HTTP”. Choose a user name and a password there.
3. Find the address in Kodi under System information, or in your router’s list of devices.
4. Type the address, the user name and the password here, and choose Connect.

## Good to know
- Your Kodi favorites that open a video, a folder or an add-on can be chosen as apps.
- “Turn off” does what Kodi’s own power button does on that device. Turning it on again isn’t possible from here, unless you add it as “Wake a computer” too.
- The port is 8080 unless you changed it in Kodi.
- This was tested against a simulated Kodi, not a real one.

## Version history
- 1.0.1 (2026-12-28): Listed under Video streamer.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const INPUT = { up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'Select', back: 'Back', home: 'Home', menu: 'ContextMenu', info: 'Info', osd: 'ShowOSD' };
const ACTION = { volumeUp: 'volumeup', volumeDown: 'volumedown', mute: 'mute', channelUp: 'channelup', channelDown: 'channeldown', stop: 'stop', forward: 'stepforward', rewind: 'stepback', subtitles: 'nextsubtitle', audio: 'audionextlanguage', fullscreen: 'fullscreen' };
const EXTRA = [['menu', 'Menu'], ['info', 'Info'], ['osd', 'Playback menu'], ['stop', 'Stop'], ['forward', 'Skip ahead'], ['rewind', 'Skip back'], ['subtitles', 'Next subtitles'], ['audio', 'Next sound track'], ['fullscreen', 'Full screen'], ['quit', 'Turn off']].map(([id, name]) => ({ id, name }));

async function ask({ host, port = 8080, user, password }, method, params = {}) {
  const a = await getJson(`http://${host}:${port}/jsonrpc`, { method: 'POST', headers: user ? { Authorization: `Basic ${Buffer.from(`${user}:${password ?? ''}`).toString('base64')}` } : {}, body: { jsonrpc: '2.0', id: 1, method, params } });
  if (a.error) throw new Error(`Kodi answered: ${a.error.message}`);
  return a.result;
}

export default {
  type: 'kodi', name: 'Kodi', category: 'streamers',
  blurb: 'Kodi, LibreELEC, OSMC and CoreELEC media players.',
  note: 'Turn on “Allow remote control via HTTP” in Kodi first, under Settings, Services, Control.',
  fields: [
    { key: 'host', label: 'Kodi’s address', type: 'address', required: true },
    { key: 'user', label: 'User name', type: 'text' }, { key: 'password', label: 'Password', type: 'password' },
    { key: 'port', label: 'Port', type: 'text', placeholder: '8080', help: 'Only if you changed it in Kodi.' },
  ],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: Number(input.port) || undefined, user: String(input.user ?? '').trim(), password: input.password ?? '' };
    try {
      const { name, version } = await ask(config, 'Application.GetProperties', { properties: ['name', 'version'] });
      const label = await ask(config, 'XBMC.GetInfoLabels', { labels: ['System.FriendlyName', 'Network.MacAddress'] }).catch(() => ({}));
      const title = /^kodi$/i.test(label['System.FriendlyName'] ?? 'Kodi') ? 'Kodi' : label['System.FriendlyName'];
      return { uid: label['Network.MacAddress'] ?? '', name: title, config: { ...config, name: title, model: `${name} ${version?.major ?? ''}`.trim() } };
    } catch (e) {
      if (e.status === 401) throw new UserError('Kodi didn’t accept that user name and password. They’re in Kodi under Settings, Services, Control.');
      throw new UserError('Kodi didn’t answer there. Check the address, and that “Allow remote control via HTTP” is on under Settings, Services, Control.');
    }
  },

  connect(ctx) {
    const { config } = ctx;
    let favorites = [];
    let learnedAt = 0;
    let player;
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name || 'Kodi', kind: 'media', model: config.model, caps: ['volume', 'mute', 'playback', 'skip', 'keys', ...(favorites.length ? ['source'] : [])], meta: { box: true, sources: favorites.map(({ id, name }) => ({ id, name })), extraKeys: EXTRA } }]);
    show();
    const poll = poller(ctx, async () => {
      if (Date.now() - learnedAt > 5 * 60_000) {
        const { favourites } = await ask(config, 'Favourites.GetFavourites', { properties: ['path', 'window', 'windowparameter'] }).catch(() => ({}));
        favorites = (favourites ?? []).filter((f) => f.path || f.window).map((f) => ({ ...f, id: f.path || `${f.window}/${f.windowparameter ?? ''}`, name: f.title }));
        learnedAt = Date.now();
        show();
      }
      const { volume, muted } = await ask(config, 'Application.GetProperties', { properties: ['volume', 'muted'] });
      player = (await ask(config, 'Player.GetActivePlayers'))[0]?.playerid;
      let now = { playback: 'idle', title: '', artist: '' };
      if (player !== undefined) {
        const [{ speed }, { item = {} }] = [await ask(config, 'Player.GetProperties', { playerid: player, properties: ['speed'] }), await ask(config, 'Player.GetItem', { playerid: player, properties: ['title', 'artist', 'showtitle', 'season', 'episode'] })];
        now = { playback: speed ? 'playing' : 'paused', title: item.title || item.label || '', artist: item.showtitle ? `${item.showtitle}${item.season > 0 ? `, season ${item.season}, episode ${item.episode}` : ''}` : (item.artist ?? []).join(', ') };
      }
      ctx.setState('main', { volume, muted, ...now });
    });
    return {
      async command(_, set) {
        if ('volume' in set) await ask(config, 'Application.SetVolume', { volume: set.volume });
        if ('muted' in set) await ask(config, 'Application.SetMute', { mute: set.muted });
        if (set.playback) {
          if (player === undefined) throw new UserError('Nothing is playing in Kodi right now. Choose something there first.');
          if (set.playback === 'next' || set.playback === 'previous') await ask(config, 'Player.GoTo', { playerid: player, to: set.playback });
          else await ask(config, 'Player.PlayPause', { playerid: player, play: set.playback === 'play' });
        }
        if (set.key === 'quit') await ask(config, 'Input.ExecuteAction', { action: 'shutdown' }).catch(() => ask(config, 'System.Shutdown'));
        else if (INPUT[set.key]) await ask(config, `Input.${INPUT[set.key]}`);
        else if (set.key) await ask(config, 'Input.ExecuteAction', { action: ACTION[set.key] });
        if (set.source) {
          const f = favorites.find((x) => x.id === set.source);
          if (f?.path && f.type === 'media') await ask(config, 'Player.Open', { item: { file: f.path } });
          else if (f?.window) await ask(config, 'GUI.ActivateWindow', { window: f.window, parameters: f.windowparameter ? [f.windowparameter] : [] });
          else throw new UserError('That favorite can only be opened in Kodi itself.');
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
