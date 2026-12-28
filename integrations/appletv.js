/*
Apple TV
Version 1.0.1

For Apple TV HD and Apple TV 4K.

## How to connect
1. Turn on your TV, so you can see the Apple TV on the screen.
2. Choose the Apple TV if it was found, or type its address. On the Apple TV, it’s in Settings, under Network.
3. Choose Connect. The Apple TV shows a 4-digit number.
4. Type that number in this app.

## Good to know
- No number on the screen? On the Apple TV, open Settings, then AirPlay and HomeKit, and set Allow Access to “Anyone on the Same Network”.
- The Apple TV doesn’t report what’s playing, so the app shows a remote instead of titles.
- It can switch the TV and receiver on with it, if HDMI-CEC is on for all of them.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.1 (2026-12-28): Listed under Video streamer.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { Companion, lookUp, WrongPin } from '../server/lib/companion.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const APP = 'Porchlight';
const EXTRA = [['playPause', 'Play or pause'], ['play', 'Play'], ['pause', 'Pause'], ['next', 'Next'], ['previous', 'Previous'], ['skipForward', 'Skip ahead 10 seconds'], ['skipBack', 'Skip back 10 seconds'], ['guide', 'TV guide'], ['controlCenter', 'Control Center'], ['screensaver', 'Screen saver']].map(([id, name]) => ({ id, name }));

// Apple TVs showing a number right now, waiting for someone to type it in.
const asking = new Map();
const forget = (host) => { const a = asking.get(host); asking.delete(host); clearTimeout(a?.timer); a?.link.close(); };

async function find(config, timeout) {
  const found = await lookUp(config.host, { port: config.findPort, timeout });
  if (!found) throw new Error('No Apple TV answered');
  return found;
}

export default {
  type: 'appletv', name: 'Apple TV', category: 'streamers', ports: [7000],
  blurb: 'Apple TV HD and 4K. Remote buttons, apps and power.',
  note: 'If no number appears, open Settings on the Apple TV, then AirPlay and HomeKit, and set Allow Access to “Anyone on the Same Network”.',
  fields: [{ key: 'host', label: 'Apple TV address', type: 'address', required: true }],
  pairing: { title: 'Turn on your TV', text: 'Make sure you can see the Apple TV on the screen, then choose Connect. It will show a 4-digit number.' },

  async probe({ host }) {
    const found = await lookUp(host, { timeout: 2500 });
    return found && { uid: found.uid, name: found.name, config: { host } };
  },

  async setup(input) {
    const host = await homeHost(input.host);
    const pin = String(input.pin ?? '').replace(/\D/g, '');
    if (!pin || !asking.has(host)) {
      forget(host);
      let link;
      try {
        const found = await find({ host, findPort: input.findPort }, 5000);
        link = await Companion.open(host, found.port);
        const finish = await link.pair(APP);
        asking.set(host, { link, found, finish, timer: setTimeout(() => forget(host), 3 * 60_000) });
        link.done.then(() => { if (asking.get(host)?.link === link) forget(host); });
      } catch (e) {
        link?.close();
        if (e.refused !== undefined) throw new UserError('The Apple TV isn’t accepting new remotes right now. Wait a minute, then try again.');
        throw new UserError('There is no Apple TV at that address. Make sure it’s awake and on the same network.');
      }
      return { ask: { title: 'Type the number on your TV', text: pin ? 'That number ran out of time, so the Apple TV is showing a new one.' : 'The Apple TV is showing a 4-digit number.', fields: [{ key: 'pin', label: 'Number on the TV', type: 'code', required: true }] } };
    }
    const { found, finish } = asking.get(host);
    try {
      const keys = await finish(pin);
      const name = /apple/i.test(found.name) ? found.name : `${found.name.replace(/\s*TV$/i, '')} Apple TV`; // most are just called “Living Room”
      return { uid: found.uid, name, config: { host, findPort: input.findPort, keys, name, model: found.model } };
    } catch (e) {
      if (e instanceof WrongPin) throw new UserError('That number didn’t match. Choose Connect to get a new one.', 'start-over');
      throw e;
    } finally { forget(host); }
  },

  connect(ctx) {
    const { config } = ctx;
    let sources = [];
    const show = () => ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'media', model: 'Apple TV', caps: ['on', 'source', 'keys'], meta: { sources, extraKeys: EXTRA, toggle: true, box: true } }]);
    show();
    const link = keepLink(ctx, async () => {
      const found = await find(config, 5000);
      const tv = await Companion.open(config.host, found.port);
      try {
        await tv.start(config.keys, APP);
      } catch (e) {
        tv.close();
        throw e.refused === undefined ? e : new UserError('The Apple TV no longer recognizes this app. Add it again to get a new number.');
      }
      tv.onEvent = (name, data) => { if (/SystemStatus$/.test(name) && data.state) ctx.setState('main', { on: data.state !== 1 }); };
      const check = async () => { const on = await tv.awake(); ctx.setState('main', { on }); };
      await check().catch(() => ctx.setState('main', { on: true }));
      tv.apps().then((apps) => {
        sources = Object.entries(apps).map(([id, name]) => ({ id, name: String(name) })).sort((a, b) => a.name.localeCompare(b.name));
        show();
      }).catch(() => {});
      // Ask now and then, so a connection that died quietly is noticed. An answer of "I don't know that" still counts as alive.
      const beat = setInterval(() => check().catch((e) => { if (/No reply/.test(e.message)) tv.close(); }), 30_000);
      tv.done.then(() => clearInterval(beat));
      return tv;
    });
    return {
      async command(_, set) {
        const tv = await link.need();
        if ('on' in set) await tv.press(set.on ? 'wake' : 'sleep');
        if (set.source) await tv.open(set.source);
        if (set.key) await tv.press(set.key);
      },
      close: link.close,
    };
  },
};
