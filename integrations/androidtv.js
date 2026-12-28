/*
Android TV and Google TV
Version 1.1.0

For TVs and boxes with Android TV or Google TV: Sony, TCL, Hisense, Philips and Xiaomi TVs, Chromecast with Google TV, Google TV Streamer, Nvidia Shield, onn. boxes and many more. It works the way Google’s own remote app does.

## How to connect
1. Turn the TV on and make sure it’s on your home network.
2. Choose it if it was found, or type its address. It’s on the TV, under Settings, Network, or in your router’s list of devices.
3. Choose Connect. The TV shows a code of six letters and numbers.
4. Type that code here.

## Good to know
- Most of these TVs only take “volume up” and “volume down”, so the volume has plus and minus buttons here instead of a slider.
- Opening an app only works when it’s installed on the TV.
- Turning it on works when the TV stays connected in standby. Look for “Quick start”, “Network standby” or “Screenless service” in its settings if it doesn’t.
- If the TV has no picture on an HDMI input, choose the input with “HDMI 1” to “HDMI 4” under More buttons. Not every TV listens to those.
- Sony TVs can do more through “Sony TV” here, and Chromecasts show what’s playing through “Chromecast and Google Cast”. You can add both.
- No code on the screen? Look in the TV’s settings for “Android TV Remote Service”, clear its data, and try again.
- This was tested against a simulated TV, not a real one.

## Version history
- 1.1.0 (2026-12-28): Turns up in the search, and is also listed under Video streamer.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { PAIRING, WrongCode, openRemote, startPairing, whoIs } from '../server/lib/android-tv.js';
import { makeOwn } from '../server/lib/certificate.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';
import { pairings } from '../server/lib/pairings.js';

const KEY = { up: 19, down: 20, left: 21, right: 22, select: 23, back: 4, home: 3, volumeUp: 24, volumeDown: 25, mute: 164, channelUp: 166, channelDown: 167 };
const EXTRA = [[85, 'playPause', 'Play or pause'], [87, 'next', 'Next'], [88, 'previous', 'Previous'], [90, 'forward', 'Fast forward'], [89, 'rewind', 'Rewind'], [86, 'stop', 'Stop'], [82, 'menu', 'Menu'], [176, 'settings', 'Settings'], [165, 'info', 'Info'], [172, 'guide', 'TV guide'], [178, 'input', 'Choose an input'],
  [243, 'hdmi1', 'HDMI 1'], [244, 'hdmi2', 'HDMI 2'], [245, 'hdmi3', 'HDMI 3'], [246, 'hdmi4', 'HDMI 4'], ...Array.from({ length: 10 }, (_, i) => [7 + i, `digit${i}`, String(i)]), [183, 'red', 'Red'], [184, 'green', 'Green'], [185, 'yellow', 'Yellow'], [186, 'blue', 'Blue']];
const CODES = { ...KEY, ...Object.fromEntries(EXTRA.map(([code, id]) => [id, code])) };
const APPS = [['com.google.android.youtube.tv', 'YouTube'], ['com.netflix.ninja', 'Netflix'], ['com.disney.disneyplus', 'Disney+'], ['com.amazon.amazonvideo.livingroom', 'Prime Video'], ['com.apple.atve.androidtv.appletv', 'Apple TV'], ['com.hulu.livingroomplus', 'Hulu'], ['com.wbd.stream', 'HBO Max'], ['com.cbs.ott', 'Paramount+'], ['com.peacocktv.peacockandroid', 'Peacock'], ['com.google.android.youtube.tvunplugged', 'YouTube TV'], ['com.google.android.youtube.tvmusic', 'YouTube Music'], ['com.spotify.tv.android', 'Spotify'], ['com.plexapp.android', 'Plex'], ['org.jellyfin.androidtv', 'Jellyfin'], ['org.xbmc.kodi', 'Kodi'], ['tv.twitch.android.app', 'Twitch'], ['org.videolan.vlc', 'VLC']].map(([id, name]) => ({ id, name }));

const asking = pairings();
let own; // only for asking who's there

export default {
  type: 'androidtv', name: 'Android TV and Google TV', category: 'tv', ports: [PAIRING],
  blurb: 'TVs and streaming boxes with Android TV or Google TV: Sony, TCL, Hisense, Philips, Nvidia Shield, Chromecast with Google TV.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Turn on your TV', text: 'Make sure you can see the TV, then choose Connect. It will show a code of six letters and numbers.' },

  async probe({ host, port }) {
    const tv = await whoIs({ host, pairingPort: port, ...(own ??= makeOwn('Porchlight')) });
    return tv && { ...tv, config: { host } };
  },

  async setup(input) {
    const host = await homeHost(input.host);
    const code = String(input.code ?? '').replace(/[^0-9a-f]/gi, '');
    const waiting = asking.get(host);
    if (!code || !waiting) {
      asking.forget(host);
      const own = makeOwn('Porchlight');
      try {
        const pairing = await startPairing({ host, pairingPort: input.pairingPort, ...own }, 'Porchlight');
        asking.keep(host, { own, pairing }, () => pairing.close());
        pairing.done.then(() => { if (asking.get(host)?.pairing === pairing) asking.forget(host); });
      } catch { throw new UserError('No Android or Google TV answered there. Check the address, and that the TV is on.'); }
      return { ask: { title: 'Type the code on your TV', text: code ? 'That code ran out of time, so the TV is showing a new one.' : 'The TV is showing a code of six letters and numbers.', fields: [{ key: 'code', label: 'Code on the TV', type: 'text', required: true }] } };
    }
    try {
      if (code.length !== 6) throw new WrongCode();
      await waiting.pairing.finish(code);
      const config = { host, port: input.port, pairingPort: input.pairingPort, ...waiting.own };
      const who = await whoIs(config).catch(() => null);
      const tv = await openRemote(config, () => {}).catch(() => null);
      tv?.close();
      return { uid: who?.uid ?? '', name: who?.name || 'Android TV', config: { ...config, model: tv?.model } };
    } catch (e) {
      if (e instanceof WrongCode) throw new UserError('That code didn’t match. Choose Connect to get a new one.', 'start-over');
      throw new UserError('The TV stopped answering. Make sure it’s still on, then choose Connect to get a new code.', 'start-over');
    } finally { asking.forget(host); }
  },

  connect(ctx) {
    ctx.setDevices([{ nativeId: 'main', name: 'Android TV', kind: 'tv', model: ctx.config.model, caps: ['on', 'source', 'keys', 'raw'], meta: { sources: APPS, extraKeys: EXTRA.map(([, id, name]) => ({ id, name })), toggle: true, rawHelp: 'The number of an Android button, such as 85, or the technical name of an app, such as org.xbmc.kodi.' } }]);
    let on;
    const link = keepLink(ctx, async () => {
      let tv;
      try {
        tv = await openRemote(ctx.config, ({ app, ...news }) => { if ('on' in news) on = news.on; ctx.setState('main', { ...news, ...(app ? { source: app } : {}) }); });
      } catch (e) {
        if (/alert|certificate|handshake/i.test(`${e.code} ${e.message}`)) throw new UserError('The TV no longer recognizes this app. Remove it here, then add it again to get a new code.');
        ctx.setState('main', { on: false }); // most TVs drop off the network some time after they're switched off
        throw e;
      }
      tv.done.then(() => ctx.setState('main', { on: false }));
      return tv;
    });
    return {
      async command(_, set) {
        const tv = await link.need().catch(() => { throw new UserError('The TV doesn’t answer. Turn it on with its own remote, and look for “Quick start” or “Network standby” in its settings.'); });
        if ('on' in set && set.on !== on) tv.press(26); // its power button does both
        if (set.key) tv.press(CODES[set.key]);
        const app = set.source ?? (/^[a-z][\w]*(\.\w+)+$/i.test(set.raw ?? '') ? set.raw : undefined);
        if (app) tv.open(`market://launch?id=${app}`);
        else if (/^\d{1,3}$/.test(set.raw ?? '')) tv.press(Number(set.raw));
        else if (set.raw) throw new UserError('Type the number of an Android button, or the technical name of an app, such as org.xbmc.kodi.');
      },
      close: link.close,
    };
  },
};
