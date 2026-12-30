/*
WeMo
Version 1.0.1

For Belkin WeMo plugs, light switches, dimmers and the outdoor plug. The app talks to them directly, inside your home, so they keep working now that Belkin has stopped the WeMo service.

## How to connect
1. The plug or switch has to be on your Wi-Fi already.
2. Find its address in your router’s list of devices.
3. Type the address here and choose Connect. It brings its name along.

## Good to know
- Belkin’s app no longer sets up new devices. One that isn’t on your Wi-Fi yet can’t be added any more, unless it works with Apple Home.
- Holding or double pressing a switch isn’t noticed here.
- WeMo plugs with only a Thread or Matter logo don’t work this way. Choose Matter for those.
- This was tested against simulated devices, not real ones.

## Version history
- 1.0.1 (2026-12-30): Points to Matter for plugs with that logo.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

// It moves to the next port now and then, so all of them count.
const PORTS = [49153, 49152, 49154, 49155, 49156];

async function about(host, port) {
  const xml = await request(`http://${host}:${port}/setup.xml`, { timeout: 2500 });
  if (!/belkin/i.test(xml)) return null;
  return { uid: xmlValue(xml, 'serialNumber') || xmlValue(xml, 'macAddress'), name: xmlValue(xml, 'friendlyName') || 'WeMo', model: xmlValue(xml, 'modelName') ?? '', type: xmlValue(xml, 'deviceType') ?? '', port };
}
async function find(host, first, ports = PORTS) {
  for (const port of [first, ...ports].filter((p, i, all) => p && all.indexOf(p) === i)) { const a = await about(host, port).catch(() => null); if (a) return a; }
  return null;
}
const kindOf = ({ type, model }) => (/dimmer/i.test(type + model) ? 'dimmer' : /lightswitch/i.test(type + model) ? 'light' : 'plug');
const foundAs = (a, host, port) => ({ uid: a.uid, name: a.name, config: { host, port, name: a.name, model: `WeMo ${a.model}`.trim(), kind: kindOf(a) } });

export default {
  type: 'wemo', name: 'WeMo', category: 'switches', ports: PORTS,
  blurb: 'Belkin WeMo plugs, light switches and dimmers, without Belkin’s service.',
  fields: [{ key: 'host', label: 'WeMo address', type: 'address', required: true }],

  async probe({ host, port }) { const a = await about(host, port); return a && foundAs(a, host, undefined); },
  async setup(input) {
    const host = await homeHost(input.host);
    const a = await find(host, input.port, input.port ? [] : PORTS);
    if (!a) throw new UserError('There is no WeMo at that address. Check the address, and that the WeMo is on your Wi-Fi.');
    return foundAs(a, host, input.port);
  },

  connect(ctx) {
    const { config } = ctx;
    const dimmer = config.kind === 'dimmer';
    let port = config.port;
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: config.kind === 'plug' ? 'switch' : 'light', model: config.model, caps: dimmer ? ['on', 'brightness'] : ['on'] }]);
    const call = async (action, inner = '') => {
      port ??= (await find(config.host))?.port;
      if (!port) throw new Error('No WeMo there');
      try {
        return await request(`http://${config.host}:${port}/upnp/control/basicevent1`, {
          method: 'POST', headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"urn:Belkin:service:basicevent:1#${action}"` },
          body: `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${action} xmlns:u="urn:Belkin:service:basicevent:1">${inner}</u:${action}></s:Body></s:Envelope>`,
        });
      } catch (e) { port = config.port; throw e; }
    };
    const poll = poller(ctx, async () => {
      const xml = await call('GetBinaryState');
      // 8 means on, with nothing using power right now.
      ctx.setState('main', { on: /^[18]/.test(xmlValue(xml, 'BinaryState') ?? ''), ...(dimmer ? { brightness: Number(xmlValue(xml, 'brightness')) || undefined } : {}) });
    });
    return {
      async command(_, set) {
        await call('SetBinaryState', `<BinaryState>${set.on ? 1 : 0}</BinaryState>${set.brightness ? `<brightness>${set.brightness}</brightness>` : ''}`);
        poll.soon();
      },
      close: poll.close,
    };
  },
};
