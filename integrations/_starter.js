// A starter for your own integration. To use it:
//   1. Copy this file and give the copy a name without the underscore, such as "garage-heater.js".
//   2. Change the parts marked CHANGE.
//   3. Save. Within a few seconds it's in the app, under "Add a device".
// If something is wrong with the file, Settings > Integrations says what and on which line.
//
// This one switches something on and off with web requests, and checks every 5 seconds whether it's on.

import { UserError } from '../server/core/errors.js'; // shows its message to the person using the app
import { getJson, homeHost, request } from '../server/lib/net.js'; // web requests, and a check that an address is in your home
// Also there: wakeOnLan(mac, host) sends a Wake-on-LAN signal. See wake-on-lan.js.
import { poller } from '../server/lib/poll.js'; // asks the device for its state again and again

export default {
  type: 'my-device', // CHANGE: must be different from every other file, and stay the same once in use
  name: 'My device', // CHANGE: shown in the list of brands
  category: 'other', // lights, switches, fans, tv, receiver, media, climate, hubs or other
  blurb: 'Anything that listens for web requests.',

  // What to ask for when someone adds the device. Types: address, text, password.
  fields: [{ key: 'host', label: 'Device address', type: 'address', required: true }],

  // Runs once, when the device is added. Check that it's really there, then return what to remember.
  // "uid" is anything unique to this device, such as its serial number.
  async setup(input) {
    const host = await homeHost(input.host);
    try { await request(`http://${host}/status`); } catch { throw new UserError('Nothing answered at that address.'); } // CHANGE
    return { uid: host, name: 'My device', config: { host } };
  },

  // Runs whenever the app starts. "ctx" is how you tell the app about the device.
  connect(ctx) {
    const url = `http://${ctx.config.host}`;

    // kind: light, switch, fan, tv, receiver, media, climate, cover, lock or sensor.
    // caps: what it can do, such as on, brightness (0-100), volume (0-100), mute, source, keys, speed, position, target.
    ctx.setDevices([{ nativeId: 'main', name: 'My device', kind: 'switch', caps: ['on'] }]); // CHANGE

    const poll = poller(ctx, async () => {
      const status = await getJson(`${url}/status`); // CHANGE
      ctx.setState('main', { on: status.on });
    });

    return {
      // "set" holds what someone asked for, such as { on: true }.
      async command(nativeId, set) {
        if ('on' in set) await request(`${url}/${set.on ? 'on' : 'off'}`); // CHANGE
        poll.soon(); // look again right away
      },
      // Stop everything you started, because this also runs when you save a new version of the file.
      close() { poll.close(); },
    };
  },
};
