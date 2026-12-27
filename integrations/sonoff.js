/*
Sonoff (DIY mode)
Version 1.0.0

For Sonoff relays, plugs and dimmers that have “DIY mode”: BASICR3, RFR3, MINIR2, MINIR3, DUALR3, D1 and a few others. The app talks to them directly, without an eWeLink account.

## How to connect
1. Set the switch up in the eWeLink app first, on your 2.4 GHz Wi-Fi, and update it there.
2. Put it in DIY mode. On most models, hold the button for 5 seconds until the light blinks slowly, then hold it again for 5 seconds until it blinks without a pause. The leaflet of your model says it exactly.
3. The switch now makes its own Wi-Fi called “ITEAD-” and a number, with the password 12345678. Join it with your phone, open http://10.10.7.1 and choose your home’s Wi-Fi.
4. Find the switch’s address in your router’s list of devices, type it here, and choose Connect.

## Good to know
- In DIY mode the switch leaves the eWeLink app. To go back, set it up in eWeLink again.
- Sonoff switches without DIY mode, such as S26, S31, BASIC (the older ones) and POW, only listen to Sonoff’s own service. Many people put Tasmota or ESPHome on those, which this app also works with.
- Sonoff’s Zigbee switches and sensors go through “Zigbee” here.
- This was tested against a simulated switch, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

async function ask({ host, port = 8081 }, path, data = {}) {
  const a = await getJson(`http://${host}:${port}/zeroconf/${path}`, { method: 'POST', body: { deviceid: '', data } });
  if (a.error) throw Object.assign(new Error(`The switch answered ${a.error}`), { answer: a.error });
  return typeof a.data === 'string' ? JSON.parse(a.data) : a.data ?? {};
}

export default {
  type: 'sonoff', name: 'Sonoff', category: 'switches',
  blurb: 'Sonoff relays, plugs and dimmers in DIY mode, without an account.',
  note: 'The switch has to be in “DIY mode” first. The instructions below show how, and which models have it.',
  fields: [{ key: 'host', label: 'Switch address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    try {
      const about = await ask(config, 'info');
      return { uid: about.deviceid ?? '', name: 'Sonoff', config: { ...config, outlets: about.switches?.length ?? 0, dimmer: 'brightness' in about } };
    } catch { throw new UserError('No Sonoff in DIY mode answered there. Check the address, and that the switch is in DIY mode. The instructions show how.'); }
  },

  connect(ctx) {
    const { outlets, dimmer } = ctx.config;
    const names = outlets > 1 ? Array.from({ length: outlets }, (_, i) => String(i)) : ['main'];
    ctx.setDevices(names.map((nativeId) => ({ nativeId, name: outlets > 1 ? `Sonoff ${Number(nativeId) + 1}` : 'Sonoff', kind: dimmer ? 'light' : 'switch', caps: dimmer ? ['on', 'brightness'] : ['on'] })));
    const poll = poller(ctx, async () => {
      const s = await ask(ctx.config, 'info');
      if (outlets) for (const o of s.switches) ctx.setState(outlets > 1 ? String(o.outlet) : 'main', { on: o.switch === 'on' });
      else ctx.setState('main', { on: s.switch === 'on', ...(dimmer ? { brightness: s.brightness || undefined } : {}) });
    });
    return {
      async command(id, set, device) {
        const on = set.on ? 'on' : 'off';
        if (dimmer && set.on) await ask(ctx.config, 'dimmable', { switch: 'on', brightness: set.brightness ?? device.state.brightness ?? 100, mode: 0, brightmin: 0, brightmax: 255 });
        else if (outlets) await ask(ctx.config, 'switches', { switches: [{ switch: on, outlet: outlets > 1 ? Number(id) : 0 }] });
        else await ask(ctx.config, 'switch', { switch: on });
        poll.soon();
      },
      close: poll.close,
    };
  },
};
