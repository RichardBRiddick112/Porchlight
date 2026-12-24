/*
Wake-on-LAN
Version 1.0.0

Wakes a sleeping computer, media server or TV. With an address filled in, it also shows whether it’s on.

## How to connect
1. Turn on Wake-on-LAN in the device’s own settings. On a PC it’s in the BIOS and in the network card’s settings.
2. Find its hardware (MAC) address, which looks like 1A:2B:3C:4D:5E:6F. It’s in its network settings, or in your router’s list of devices.
3. Type a name, the hardware address, and its network address if you know it.
4. Choose Connect.

## Good to know
- It can only wake things, not switch them off.
- The signal usually can’t leave Docker Desktop on Windows or Mac. It works on Linux with network_mode: host.
- A network cable works better than Wi-Fi. Many devices can’t be woken over Wi-Fi at all.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, portOpen, wakeOnLan } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

// Doors that computers, media servers and TVs commonly leave open.
const USUAL = [445, 22, 3389, 80, 443, 8080, 32400];

export default {
  type: 'wake-on-lan', name: 'Wake-on-LAN', category: 'switches',
  blurb: 'Wakes a sleeping computer, media server or TV.',
  note: 'Wake-on-LAN must be switched on in that device’s own settings. It can only wake things, not switch them off.',
  fields: [
    { key: 'name', label: 'What is it?', type: 'text', required: true, placeholder: 'Office computer' },
    { key: 'mac', label: 'Hardware (MAC) address', type: 'text', required: true, placeholder: '1A:2B:3C:4D:5E:6F', help: 'In its network settings, or in your router’s list of devices.' },
    { key: 'host', label: 'Its network address', type: 'address', help: 'Looks like 192.168.1.20. Helps the signal get there, and shows whether it’s on.' },
  ],

  async setup(input) {
    const hex = String(input.mac).replace(/[\s:.-]/g, '').toUpperCase();
    if (!/^[0-9A-F]{12}$/.test(hex)) throw new UserError('That hardware address doesn’t look right. It has 12 letters and numbers, like 1A:2B:3C:4D:5E:6F.');
    const mac = hex.match(/../g).join(':');
    return { uid: mac, name: input.name, config: { name: input.name, mac, host: input.host ? await homeHost(input.host) : '' } };
  },

  connect(ctx) {
    const { name, mac, host } = ctx.config;
    ctx.setDevices([{ nativeId: 'main', name, kind: 'switch', model: 'Wake-on-LAN', caps: ['on'], meta: { wakeOnly: true } }]);
    ctx.setState('main', { on: false });
    const poll = poller(ctx, async () => {
      if (host) ctx.setState('main', { on: (await Promise.all(USUAL.map((p) => portOpen(host, p)))).includes(true) });
    }, { every: 15_000 });
    let timer;
    return {
      async command(_, set) {
        if (!set.on) throw new UserError(`Wake-on-LAN can’t switch ${name} off.`);
        // Three times, because nothing confirms that the signal arrived.
        for (let i = 0; i < 3; i++) await wakeOnLan(mac, host);
        // Without an address there's no telling whether it's on, so the switch goes back.
        if (!host) { clearTimeout(timer); timer = setTimeout(() => ctx.setState('main', { on: false }), 2000); }
      },
      close() { clearTimeout(timer); poll.close(); },
    };
  },
};
