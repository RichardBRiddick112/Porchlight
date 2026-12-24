/*
Govee Local
Version 1.0.1

For Govee lights that have “LAN Control”. The app talks to the light directly, inside your home. It doesn’t need an account or the internet, and it reacts right away.

## How to connect
1. Set the light up in the Govee Home app first, on your 2.4 GHz Wi-Fi.
2. In the Govee Home app, open the light and tap the gear at the top right. Turn on “LAN Control”. If that isn’t there, this light can’t do it: use “Govee Cloud” here instead, which goes through your account.
3. On the same page, look for the Wi-Fi settings, or look in your router’s list of devices, to find the light’s address. It looks like 192.168.1.20.
4. Type the address here and choose Connect.

## Good to know
- Add each light by itself. A light doesn’t tell its name, so give it one afterwards.
- Reserve the light’s address in your router, so it stays the same. If it changes anyway, type the new one under Configuration.
- Turning it on and off, brightness, colors and whites work. Scenes and music modes need “Govee Cloud”, or the Govee Home app.
- A light that was added through “Govee Cloud” too shows up twice. Hide one of them in its settings.
- Lights send their answers to port 4002 of this computer. The app’s Docker settings let those through since version 1.26.0. If you changed docker-compose.yml yourself, add "4002:4002/udp" under “ports”.
- On Windows, the firewall can stop the answers. If it asks about Docker, allow it on private networks.
- Only one program on a computer can do this. Home Assistant or Homebridge on the same computer can be in the way.
- This was tested against a simulated light, not a real one.

## Version history
- 1.0.1 (2026-12-24): Renamed from “Govee light over Wi-Fi”.
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { hsToRgb, rgbToHs } from '../server/lib/color.js';
import { addressOf, hold, identify, readStatus, tell } from '../server/lib/govee-lan.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const SETTLE = 3000; // a light can report its old state for a moment after a change

export default {
  type: 'govee-lan', name: 'Govee Local', category: 'lights',
  blurb: 'Govee lights with “LAN Control”, directly and without an account.',
  note: 'Turn on “LAN Control” in the light’s settings in the Govee Home app first.',
  fields: [{ key: 'host', label: 'Light address', type: 'address', required: true, help: 'It’s in your router’s list of devices.' }],

  async setup(input) {
    const host = await homeHost(input.host);
    const ip = await addressOf(host);
    const release = hold(ip);
    try {
      // Some lights only say who they are when the whole network is asked. What they're doing works then too.
      const about = await identify(ip).catch((e) => { if (e instanceof UserError) throw e; return readStatus(ip).then(() => ({})); });
      return { uid: about.device ?? '', name: `Govee light${about.sku ? ` ${about.sku}` : ''}`, config: { host, model: about.sku } };
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No Govee light answered there. Check the address, and that “LAN Control” is turned on for this light in the Govee Home app. Not every Govee light has it. If yours doesn’t, use “Govee Cloud” instead.');
    } finally { release(); }
  },

  connect(ctx) {
    let ip;
    let release = () => {};
    let closed = false;
    let changed = 0;
    ctx.setDevices([{ nativeId: 'main', name: 'Govee light', kind: 'light', model: ctx.config.model, caps: ['on', 'brightness', 'color', 'ct'], meta: { ctRange: [2000, 9000] } }]);
    const ready = async () => {
      if (ip) return ip;
      const found = await addressOf(ctx.config.host);
      if (closed) throw new Error('Closed');
      if (!ip) { ip = found; release = hold(ip); }
      return ip;
    };
    const poll = poller(ctx, async () => {
      const asked = Date.now();
      const s = await readStatus(await ready());
      if (asked < changed + SETTLE) return;
      const white = s.colorTemInKelvin > 0;
      ctx.setState('main', {
        on: Boolean(s.onOff), brightness: s.brightness || undefined, colorMode: white ? 'white' : 'color',
        ...(white ? { ct: s.colorTemInKelvin } : s.color ? { color: rgbToHs(s.color.r, s.color.g, s.color.b) } : {}),
      });
    });
    return {
      async command(_, set, device) {
        changed = Date.now();
        const to = await ready();
        if (set.on === false) await tell(to, 'turn', { value: 0 });
        else if (set.on && (!device.state.on || Object.keys(set).length === 1)) await tell(to, 'turn', { value: 1 });
        if (set.brightness) await tell(to, 'brightness', { value: set.brightness });
        if (set.color) { const [r, g, b] = hsToRgb(set.color); await tell(to, 'colorwc', { color: { r, g, b }, colorTemInKelvin: 0 }); }
        if (set.ct) await tell(to, 'colorwc', { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: set.ct });
        poll.soon(SETTLE + 200);
      },
      close() { closed = true; poll.close(); release(); },
    };
  },
};
