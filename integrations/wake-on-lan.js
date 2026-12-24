// Wakes a computer or anything else that supports Wake-on-LAN. With an address filled in, it also shows whether it's on.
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
