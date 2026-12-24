/*
LG TV
Version 1.0.1

For LG smart TVs with webOS.

## How to connect
1. Turn the TV on.
2. In the TV’s settings, turn on “Quick Start+” and “Turn on via Wi-Fi”. Without them, the app can’t switch the TV on.
3. Choose the TV if it was found, or type its address, and choose Connect.
4. A question appears on the TV. Use its remote to choose Yes or Allow.

## Good to know
- Switching the TV on uses Wake-on-LAN, which usually can’t leave Docker Desktop on Windows or Mac. Everything else works there.
- Some recent models may refuse to pair.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.1 (2026-12-23): The app finds the TV again when its address changes.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, portOpen, wakeOnLan } from '../server/lib/net.js';
import { openSocket } from '../server/lib/socket.js';

const BUTTON = { up: 'UP', down: 'DOWN', left: 'LEFT', right: 'RIGHT', select: 'ENTER', back: 'BACK', home: 'HOME', volumeUp: 'VOLUMEUP', volumeDown: 'VOLUMEDOWN', mute: 'MUTE', channelUp: 'CHANNELUP', channelDown: 'CHANNELDOWN' };
const EXTRA = [['MENU', 'Settings menu'], ['QMENU', 'Quick menu'], ['EXIT', 'Exit'], ['INFO', 'Info'], ['GUIDE', 'Guide'], ['LIST', 'Channel list'], ['STOP', 'Stop'], ['REWIND', 'Rewind'], ['FASTFORWARD', 'Fast forward'], ['RED', 'Red'], ['GREEN', 'Green'], ['YELLOW', 'Yellow'], ['BLUE', 'Blue'], ...Array.from({ length: 10 }, (_, n) => [String(n), `Number ${n}`])].map(([id, name]) => ({ id, name }));

// What we ask the TV's owner to allow, under our own name. The TV shows a question and nothing works until they accept.
const registration = {
  forcePairing: false,
  pairingType: 'PROMPT',
  manifest: {
    manifestVersion: 1,
    appVersion: '1.0',
    localizedAppNames: { '': 'Porchlight' },
    permissions: ['LAUNCH', 'CONTROL_AUDIO', 'CONTROL_POWER', 'CONTROL_INPUT_MEDIA_PLAYBACK', 'CONTROL_INPUT_TV', 'CONTROL_MOUSE_AND_KEYBOARD', 'READ_INSTALLED_APPS', 'READ_RUNNING_APPS', 'READ_INPUT_DEVICE_LIST', 'READ_NETWORK_STATE', 'READ_POWER_STATE'],
  },
};

/** One signed-in connection to the TV. */
class Session {
  constructor(ws) {
    this.ws = ws;
    this.next = 1;
    this.waiting = new Map();
    ws.on('message', (raw) => {
      let m;
      try { m = JSON.parse(raw); } catch { return; }
      this.waiting.get(m.id)?.(m);
    });
    ws.on('close', () => { for (const fn of [...this.waiting.values()]) fn({ type: 'error', error: 'closed' }); });
  }

  static async open(config, wait) {
    let ws;
    for (const url of config.port ? [`ws://${config.host}:${config.port}`] : [`wss://${config.host}:3001`, `ws://${config.host}:3000`]) {
      try { ws = await openSocket(url, { timeout: 4000 }); break; } catch { /* older TVs only have the second one */ }
    }
    if (!ws) throw new Error('No answer from the TV');
    const s = new Session(ws);
    try { s.key = await s.register(config.key, wait); return s; } catch (e) { ws.terminate(); throw e; }
  }

  register(key, wait) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new UserError('Nobody accepted on the TV. Choose Connect again, then pick Yes or Allow with the TV remote.', 'press-button')), wait);
      this.waiting.set('register', (m) => {
        if (m.type === 'response') return; // the question is showing on the TV
        clearTimeout(timer);
        this.waiting.delete('register');
        if (m.type === 'registered') resolve(m.payload['client-key']);
        else reject(m.error === 'closed' ? new Error('TV closed the connection') : new UserError('The TV said no. Choose Connect again, then pick Yes or Allow with the TV remote.', 'press-button'));
      });
      this.ws.send(JSON.stringify({ id: 'register', type: 'register', payload: { ...registration, ...(key ? { 'client-key': key } : {}) } }));
    });
  }

  call(uri, payload = {}) {
    const id = `r${this.next++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.waiting.delete(id); reject(new Error(`No reply to ${uri}`)); }, 5000);
      this.waiting.set(id, (m) => {
        clearTimeout(timer);
        this.waiting.delete(id);
        if (m.type === 'error' || m.payload?.returnValue === false) reject(new Error(m.error ?? `Refused ${uri}`));
        else resolve(m.payload ?? {});
      });
      this.ws.send(JSON.stringify({ id, type: 'request', uri: `ssap://${uri}`, payload }));
    });
  }

  subscribe(uri, fn) {
    const id = `s${this.next++}`;
    this.waiting.set(id, (m) => { if (m.type === 'response') fn(m.payload ?? {}); });
    this.ws.send(JSON.stringify({ id, type: 'subscribe', uri: `ssap://${uri}` }));
  }

  async button(name) {
    if (this.pointer?.readyState !== 1) this.pointer = await openSocket((await this.call('com.webos.service.networkinput/getPointerInputSocket')).socketPath);
    this.pointer.send(`type:button\nname:${name}\n\n`);
  }

  close() { this.pointer?.terminate(); this.ws.terminate(); }
}

export default {
  type: 'lg', name: 'LG TV', category: 'tv', ports: [3000, 3001],
  blurb: 'LG smart TVs with webOS.',
  note: 'To let the app switch the TV on, open the TV’s settings and turn on “Quick Start+” and “Turn on via Wi-Fi”.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Look at your TV', text: 'Turn the TV on, then choose Connect. A question appears on the TV. Use its remote to choose Yes or Allow.' },

  async probe({ host, port }) {
    const ws = await openSocket(port === 3001 ? `wss://${host}:3001` : `ws://${host}:${port}`, { timeout: 2500 });
    try {
      const reply = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(null), 1500);
        ws.once('message', (m) => { clearTimeout(timer); resolve(String(m)); });
        ws.send(JSON.stringify({ id: 'hello', type: 'hello' }));
      });
      const hello = reply && JSON.parse(reply);
      return hello?.type === 'hello' ? { uid: hello.payload?.deviceUUID ?? '', name: 'LG TV', config: { host } } : null;
    } finally { ws.terminate(); }
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let session;
    try { session = await Session.open(config, 45_000); } catch (e) {
      throw e instanceof UserError ? e : new UserError("Couldn't reach an LG TV there. Make sure the TV is on.");
    }
    try {
      config.key = session.key;
      const info = await session.call('system/getSystemInfo').catch(() => ({}));
      const link = await session.call('com.webos.service.connectionmanager/getinfo').catch(() => ({}));
      config.macs = [link.wiredInfo?.macAddress, link.wifiInfo?.macAddress].filter(Boolean);
      config.model = info.modelName;
      // The same id the search sees, so the TV is recognized when its address changes.
      const hello = await this.probe({ host: config.host, port: config.port ?? 3000 }).catch(() => null);
      return { uid: hello?.uid || config.macs[0] || '', name: 'LG TV', config };
    } finally { session.close(); }
  },

  connect(ctx) {
    const { config } = ctx;
    let session = null;
    let closed = false;
    let timer;
    let sources = [];
    const show = () => ctx.setDevices([{ nativeId: 'main', name: 'LG TV', kind: 'tv', model: config.model ?? 'LG webOS', caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys', 'raw'], meta: { sources, extraKeys: EXTRA, rawHelp: 'An LG button such as 3D_MODE, or an address such as ssap://system.notifications/createToast {"message":"Hi"}.' } }]);
    const retry = (ms) => { clearTimeout(timer); if (!closed) timer = setTimeout(start, ms); };

    async function start() {
      clearTimeout(timer);
      if (session) return;
      try {
        const s = await Session.open(config, 8000);
        if (closed || session) return void s.close();
        session = s;
        s.ws.on('close', () => { if (session === s) { session = null; ctx.setState('main', { on: false }); retry(8000); } });
        const [apps, inputs] = await Promise.all([s.call('com.webos.applicationManager/listLaunchPoints').catch(() => ({})), s.call('tv/getExternalInputList').catch(() => ({}))]);
        const all = [...(inputs.devices ?? []).map((d) => ({ id: d.appId, name: d.label })), ...(apps.launchPoints ?? []).map((a) => ({ id: a.id, name: a.title }))];
        sources = all.filter((x, i) => x.id && all.findIndex((y) => y.id === x.id) === i);
        show();
        ctx.ok();
        ctx.setState('main', { on: true });
        s.subscribe('audio/getVolume', (p) => {
          const v = p.volumeStatus ?? p;
          ctx.setState('main', { volume: v.volume, muted: v.muteStatus ?? v.muted });
        });
        s.subscribe('com.webos.applicationManager/getForegroundAppInfo', (p) => ctx.setState('main', { source: p.appId ?? '' }));
        s.subscribe('com.webos.service.tvpower/power/getPowerState', (p) => { if (p.state) ctx.setState('main', { on: !['Active Standby', 'Suspend', 'Power Off'].includes(p.state) }); });
      } catch (e) {
        if (e instanceof UserError) { ctx.fail(new UserError('The TV wants to be asked again. Remove it here, then add it again.')); return retry(60_000); }
        // A TV that's switched off drops off the network. That's normal, so show "off" and not an error.
        show();
        ctx.ok();
        ctx.setState('main', { on: false });
        retry(8000);
      }
    }
    show();
    start();

    return {
      async command(_, set, device) {
        if (set.on && !session) {
          if (!config.macs?.length) throw new UserError('This TV can only be switched on with its own remote.');
          await Promise.all(config.macs.map((m) => wakeOnLan(m, config.host)));
          for (let i = 0; i < 8 && !closed; i++) {
            if (await portOpen(config.host, config.port ?? 3000, 1000)) break;
            await new Promise((r) => { setTimeout(r, 1000); });
          }
          await start();
          if (!session) throw new UserError('The TV didn’t wake up. Turn on “Quick Start+” and “Turn on via Wi-Fi” in the TV’s settings.');
          return;
        }
        if (!session) {
          if (set.on === false) return;
          throw new UserError('The TV is off. Switch it on first.');
        }
        const s = session;
        if (set.on && device.state.on === false) await s.button('POWER');
        if (set.on === false) return void await s.call('system/turnOff');
        if ('volume' in set) await s.call('audio/setVolume', { volume: set.volume });
        if ('muted' in set) await s.call('audio/setMute', { mute: set.muted });
        if (set.source) await s.call('system.launcher/launch', { id: set.source });
        if (set.playback) await s.call(`media.controls/${set.playback}`);
        if (set.key) await s.button(BUTTON[set.key] ?? set.key);
        if (set.raw) {
          const [, uri, rest] = /^ssap:\/\/([\w./-]+)\s*(.*)$/.exec(set.raw) ?? [];
          let payload = {};
          try { if (rest) payload = JSON.parse(rest); } catch { throw new UserError('The part in { } isn’t written correctly.'); }
          if (uri) await s.call(uri, payload); else await s.button(set.raw.toUpperCase());
        }
      },
      close() { closed = true; clearTimeout(timer); session?.close(); },
    };
  },
};
