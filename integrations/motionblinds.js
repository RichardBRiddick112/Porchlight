/*
Motionblinds
Version 1.0.0

For Motionblinds, and the many brands that use the same motors and Wi-Fi bridge: Coulisse, Bloc Blinds, Brel, 3 Day Blinds, Diaz, Gaviota, Havana Shade, Hurrican Shutters, Inspired Shades, iSmartWindow, Martec, Raven Rock, ScreenAway, Smart Blinds, Smart Home, Uprise and Dooya. The app talks to the bridge directly.

## How to connect
1. Set your blinds up in the Motionblinds app (or the app of your brand) first, with a Wi-Fi bridge.
2. In that app, open Settings, About, and tap the picture or the version five times. A key of 16 characters appears.
3. Find the bridge’s address in your router’s list of devices.
4. Type the address and the key here, and choose Connect. All your blinds come along.

## Good to know
- The bridge doesn’t tell their names, so they’re called Blind 1, Blind 2 and so on. Move each one to see which it is, and rename it.
- A blind that goes down and up from both sides shows as two.
- Motors that only have Bluetooth need the bridge.
- This was tested against a simulated bridge, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { createCipheriv } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { askUdp } from '../server/lib/udp.js';

const BRIDGES = ['02000001', '02000002'];
const BOTH_ENDS = '10000001';
const stamp = () => new Date().toISOString().replace(/\D/g, '').slice(0, 17);
const say = ({ host, port = 32100 }, message, kind) => askUdp(host, port, JSON.stringify({ msgID: stamp(), ...message }), (answer) => { const a = JSON.parse(answer.toString('utf8')); return a.msgType === kind && (!message.mac || a.mac === message.mac) ? a : undefined; }, { wait: 1200 });
const list = (config) => say(config, { msgType: 'GetDeviceList' }, 'GetDeviceListAck');
const pass = (key, token) => { const c = createCipheriv('aes-128-ecb', Buffer.from(key), null).setAutoPadding(false); return Buffer.concat([c.update(token), c.final()]).toString('hex').toUpperCase(); };
const write = async (config, token, blind, data) => {
  const a = await say(config, { msgType: 'WriteDevice', mac: blind.mac, deviceType: blind.deviceType, AccessToken: pass(config.key, token), data }, 'WriteDeviceAck');
  if (a.actionResult) throw new UserError(/token/i.test(a.actionResult) ? 'The bridge didn’t accept the key. Open the app of your blinds and copy it again.' : 'The blind didn’t accept that. Check it in the app of your blinds.');
  return a;
};

export default {
  type: 'motionblinds', name: 'Motionblinds', category: 'other',
  blurb: 'Motorized blinds, shades and curtains with a Motionblinds bridge, sold under many names.',
  note: 'You need the key from the app of your blinds. The instructions below say where it hides.',
  fields: [{ key: 'host', label: 'Bridge address', type: 'address', required: true }, { key: 'key', label: 'Key', type: 'password', required: true, placeholder: '12ab345c-d67e-8f', help: '16 characters, with the dashes.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, key: String(input.key).trim() };
    if (config.key.length !== 16) throw new UserError('The key has 16 characters, counting the dashes. Copy it again from the app of your blinds.');
    let found;
    try { found = await list(config); } catch { throw new UserError('No Motionblinds bridge answered there. Check the address, and that the blinds work in their own app.'); }
    const blinds = (found.data ?? []).filter((d) => !BRIDGES.includes(d.deviceType));
    if (!blinds.length) throw new UserError('The bridge answered, but has no blinds yet. Add them in their own app first.');
    await write(config, found.token, blinds[0], { operation: 5 }); // only asks how it is, which shows whether the key is right
    return { uid: found.mac ?? '', name: 'Motionblinds', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let blinds = [];
    let token = '';
    const ends = (b) => (b.deviceType === BOTH_ENDS ? [['T', 'top'], ['B', 'bottom']] : [['', '']]);
    // The bridge counts how far a blind is closed.
    const show = (b, data) => { for (const [end] of ends(b)) { const p = data[end ? `currentPosition_${end}` : 'currentPosition']; ctx.setState(b.mac + end, { position: typeof p === 'number' ? 100 - p : undefined }); } };
    const poll = poller(ctx, async () => {
      const a = await list(config);
      token = a.token;
      blinds = a.data.filter((d) => !BRIDGES.includes(d.deviceType));
      ctx.setDevices(blinds.flatMap((b, i) => ends(b).map(([end, word]) => ({ nativeId: b.mac + end, name: `Blind ${i + 1}${word && ` ${word}`}`, kind: 'cover', model: 'Motionblinds', caps: ['position', 'coverMove'] }))));
      for (const b of blinds) show(b, (await say(config, { msgType: 'ReadDevice', mac: b.mac, deviceType: b.deviceType }, 'ReadDeviceAck')).data ?? {});
    }, { every: 30_000 });
    return {
      async command(id, set) {
        const b = blinds.find((x) => id.startsWith(x.mac));
        if (!b) throw new Error('Not found yet');
        const end = id.slice(b.mac.length);
        const name = (k) => (end ? `${k}_${end}` : k);
        await write(config, token, b, 'position' in set ? { [name('targetPosition')]: 100 - set.position } : { [name('operation')]: { close: 0, open: 1, stop: 2 }[set.move] });
        poll.soon(5000);
      },
      close: poll.close,
    };
  },
};
