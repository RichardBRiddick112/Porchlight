/*
Fully Kiosk Browser
Version 1.0.0

For Android and Fire tablets on the wall that run Fully Kiosk Browser, such as one that shows Porchlight. It switches the screen on and off and dims it, so an automation can wake it when someone walks in.

## How to connect
1. On the tablet, open the settings of Fully Kiosk Browser and choose Remote Administration (PLUS).
2. Switch on Enable Remote Administration, and Remote Administration from Local Network.
3. Set a Remote Administration Password there.
4. Type the address of the tablet and that password here. The same page on the tablet shows the address.
5. Choose Connect.

## Good to know
- Remote Administration is part of the PLUS license of Fully Kiosk Browser. You can try it without one, and then the tablet shows a small note.
- “Turn everything off” leaves the tablet alone, unless you change that in its settings here.
- If you use the secure address (HTTPS) of Remote Administration, switch that off. This app uses the plain one inside your home.
- Playing sounds and speaking on the tablet aren’t supported yet.
- This was tested against a simulated tablet, not a real one.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 2323;
const KEYS = [['loadStartUrl', 'Show the start page'], ['startScreensaver', 'Start the screensaver'], ['stopScreensaver', 'Stop the screensaver'], ['toForeground', 'Bring Fully to the front'], ['restartApp', 'Restart Fully']].map(([id, name]) => ({ id, name }));
const WRONG = 'The tablet didn’t accept that password. Look it up in Fully Kiosk Browser, under Remote Administration.';

async function ask({ host, port, password }, cmd, more = {}, timeout = 6000) {
  const a = await getJson(`http://${host}:${port || PORT}/?${new URLSearchParams({ cmd, ...more, ...(password !== undefined && { password }), type: 'json' })}`, { timeout });
  if (a.status !== 'Error') return a;
  if (/login|password/i.test(a.statustext ?? '')) throw new UserError(WRONG, 'refused');
  throw new Error(a.statustext || 'The tablet said no');
}
const percent = (v) => { const n = Number(v); return v === '' || v == null || !(n >= 0) ? undefined : Math.max(1, Math.round(n / 2.55)); };

export default {
  type: 'fully-kiosk', name: 'Fully Kiosk Browser', category: 'office', ports: [PORT],
  blurb: 'Android and Fire tablets on the wall: the screen on, off or dimmed.',
  fields: [{ key: 'host', label: 'Address of the tablet', type: 'address', required: true }, { key: 'password', label: 'Remote Administration password', type: 'password', required: true }],

  async probe({ host, port }) {
    const a = await getJson(`http://${host}:${port}/?cmd=deviceInfo&type=json`, { timeout: 2500 });
    return a.status === 'Error' && a.statustext ? { uid: '', name: 'Fully Kiosk tablet', config: { host }, ask: ['password'] } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, password: String(input.password) };
    let info;
    try { info = await ask(config, 'deviceInfo'); if (!info.deviceID) throw new Error('Not Fully'); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('Fully Kiosk Browser didn’t answer there. Check the address, and that Remote Administration is on, also from the local network.');
    }
    return { uid: info.deviceID, name: info.deviceName || info.deviceModel || 'Tablet', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let shown = '';
    const poll = poller(ctx, async () => {
      const info = await ask(config, 'deviceInfo');
      const name = info.deviceName || info.deviceModel || 'Tablet';
      if (name !== shown) {
        shown = name;
        ctx.setDevices([{ nativeId: 'main', name, kind: 'switch', model: [info.deviceManufacturer, info.deviceModel].filter(Boolean).join(' ') || 'Tablet', caps: ['on', 'brightness'], meta: { icon: 'tablet', extraKeys: KEYS, charges: true } }]);
      }
      const level = percent(info.screenBrightness ?? (await ask(config, 'listSettings')).screenBrightness);
      ctx.setState('main', { on: Boolean(info.screenOn ?? info.isScreenOn), brightness: level, battery: Number.isFinite(info.batteryLevel) ? Math.round(info.batteryLevel) : undefined });
    }, { every: 10_000 });
    return {
      async command(id, set, device) {
        if (set.key) await ask(config, set.key);
        if (set.on === false) await ask(config, 'screenOff');
        else if (set.on && !(set.brightness && device.state.on)) await ask(config, 'screenOn');
        if (set.brightness) await ask(config, 'setStringSetting', { key: 'screenBrightness', value: String(Math.round(set.brightness * 2.55)) });
        poll.soon(1000);
      },
      close: poll.close,
    };
  },
};
