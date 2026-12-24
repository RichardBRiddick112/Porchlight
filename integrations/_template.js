// @ts-check
// A template for your own integration.
//
//   1. Open the whole Porchlight folder in VS Code, so it can suggest names and underline mistakes.
//   2. Copy this file and give the copy a name without the underscore, such as "garage-light.js".
//   3. Work through the parts marked CHANGE.
//   4. Save. Within a few seconds it's in the app, under "Add a device".
//      Settings > Integrations shows what's wrong if it doesn't load.
//
// As it stands it controls a dimmable light with web requests:
//   GET /status answers {"serial": "A1", "on": true, "level": 80}, and GET /set?on=1&level=50 changes it.
// Hover over any name in VS Code to see what it means. The full list is in _types.d.ts.

import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

/** @param {import('./_types.d.ts').Config} config */
const at = (config) => `http://${config.host}${config.port ? `:${config.port}` : ''}`;

/** @type {import('./_types.d.ts').Integration} */
const integration = {
  // ---- How it's shown in the app ------------------------------------------------------------------

  type: 'my-device', // CHANGE: different from every other file. Never change it once devices are added.
  name: 'My device', // CHANGE: the brand, as people know it
  category: 'lights', // CHANGE: lights, switches, fans, tv, receiver, media, climate, hubs or other
  blurb: 'Dimmable lights made by My Brand.', // CHANGE
  // note: 'Turn on “Local control” in the brand’s app first.',
  // pairing: { title: 'Press the button on the hub', text: 'Then choose Connect within 30 seconds.' },

  // What to ask when someone adds the device. Types: address, text, password, email.
  fields: [
    { key: 'host', label: 'Device address', type: 'address', required: true },
    // { key: 'password', label: 'Password', type: 'password', help: 'Only if you set one in the brand’s app.' },
  ],

  // ---- Finding it by itself (optional: remove "ports" and "probe" if you don't need it) ------------

  ports: [80], // CHANGE: the port your device listens on

  // Runs for everything in the home with that port open, so make sure it's really this brand.
  async probe({ host, port }) {
    const status = await getJson(`${at({ host, port })}/status`, { timeout: 2500 }); // CHANGE
    return status.serial && 'level' in status ? { uid: status.serial, name: 'My device', config: { host } } : null; // CHANGE
  },

  // ---- Adding it -----------------------------------------------------------------------------------

  // Checks the device is there and returns what to remember. UserError messages are shown to the person.
  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const status = await getJson(`${at(config)}/status`).catch(() => null); // CHANGE
    if (!status) throw new UserError('Nothing answered at that address. Check that it’s switched on, then try again.');
    return { uid: status.serial ?? '', name: 'My device', config };
  },

  // ---- Using it ------------------------------------------------------------------------------------

  // Runs when the app starts, and again whenever you save this file.
  connect(ctx) {
    // Look at the device every 5 seconds. This also tells the app when it stops answering, and when it's back.
    const poll = poller(ctx, async () => {
      const status = await getJson(`${at(ctx.config)}/status`); // CHANGE
      // CHANGE: list everything this connection controls. "kind" picks the icon and controls, "caps" what it can do.
      ctx.setDevices([{ nativeId: 'main', name: 'My device', kind: 'light', caps: ['on', 'brightness'] }]);
      ctx.setState('main', { on: status.on, brightness: status.level || undefined }); // CHANGE
    }, { every: 5000 });

    return {
      // "set" holds only what should change, such as { on: false } or { on: true, brightness: 50 }.
      async command(nativeId, set) {
        const query = new URLSearchParams(); // CHANGE from here
        if ('on' in set) query.set('on', set.on ? '1' : '0');
        if (set.brightness) query.set('level', String(set.brightness));
        await request(`${at(ctx.config)}/set?${query}`); // to here
        poll.soon(); // look again right away
      },

      // Stop everything you started: timers, connections, and the poller.
      close() { poll.close(); },
    };
  },
};

export default integration;
