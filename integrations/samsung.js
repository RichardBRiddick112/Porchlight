/*
Samsung TV
Version 1.1.0

For Samsung smart TVs from 2016 and newer. TVs from 2024 on, such as the QN900F, use a setting called “IP Remote”.

## How to connect
1. Turn the TV on, and show something from an HDMI input if you can.
2. On the TV, open Settings, All Settings, Connection, Network, Expert Settings.
3. Turn on “IP Remote” if it’s there. TVs from 2024 on need it. On 2021 and older TVs, Network is under General.
4. In the same place, turn on “Power On with Mobile”, so the app can switch the TV on.
5. Choose the TV if it was found, or type its address, and choose Connect. The address is on the TV, under Settings, All Settings, Connection, Network, Network Status.
6. A question appears on the TV. Use its remote to choose Allow within a minute.

## Good to know
- With IP Remote, the app sees and changes the exact input and the volume, and switches the TV on without Wake-on-LAN. Without it, the app can only press the remote’s buttons.
- No question on the TV? Switch it to an HDMI input and try again. On some Samsung screens the question doesn’t show on top of the home screen.
- With IP Remote, a TV remembers one app at a time. If you pair something else with it, choose Configuration, then “Pair again”.
- Did you turn on IP Remote later? Choose Configuration, then “Pair again”, to start using it.
- An input that has nothing plugged in can’t be chosen.
- Opening an app doesn’t work on every model. IP Remote only knows a few apps.
- When the sound comes from a receiver or soundbar, use that for the volume in your activities.
- Without IP Remote, switching the TV on uses Wake-on-LAN, which usually can’t leave Docker Desktop on Windows or Mac, and switching inputs doesn’t work on every model.
- This was tested against simulated TVs, not real ones.

## How it works
Two ways, chosen when the TV is paired. IP Remote is JSON-RPC over HTTPS on port 1516, and is used whenever the TV answers there. Samsung doesn’t publish it. The commands come from the open-source project py-samsungtv, and from reports about TVs from 2023 to 2025. The older way is a WebSocket on port 8002, with information about the TV on port 8001. Many TVs from 2024 on no longer have it.

## Version history
- 1.1.0 (2026-12-24): IP Remote, for TVs from 2024 on: exact inputs, volume, picture modes and switching on.
- 1.0.0 (2026-12-23): First version.
*/
import https from 'node:https';
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost, wakeOnLan } from '../server/lib/net.js';
import { openSocket } from '../server/lib/socket.js';
import { poller } from '../server/lib/poll.js';

const KEY = { up: 'KEY_UP', down: 'KEY_DOWN', left: 'KEY_LEFT', right: 'KEY_RIGHT', select: 'KEY_ENTER', back: 'KEY_RETURN', home: 'KEY_HOME', volumeUp: 'KEY_VOLUP', volumeDown: 'KEY_VOLDOWN', mute: 'KEY_MUTE', channelUp: 'KEY_CHUP', channelDown: 'KEY_CHDOWN' };
// The TV won't list its apps to other programs, so offer the common ones by their fixed ids.
const APPS = [['3201907018807', 'Netflix'], ['111299001912', 'YouTube'], ['3201910019365', 'Prime Video'], ['3201901017640', 'Disney+'], ['3201807016597', 'Apple TV'], ['3201606009684', 'Spotify']].map(([id, name]) => ({ id, name }));
// Samsung has no official way to pick an input, but its remote has a button for each one. Not every model listens to them.
const INPUTS = [1, 2, 3, 4].map((n) => ({ id: `KEY_HDMI${n}`, name: `HDMI ${n}` }));
const EXTRA = [['KEY_SOURCE', 'Source'], ['KEY_HDMI', 'Next HDMI input'], ['KEY_TV', 'Live TV'], ['KEY_MENU', 'Menu'], ['KEY_TOOLS', 'Tools'], ['KEY_INFO', 'Info'], ['KEY_GUIDE', 'Guide'], ['KEY_EXIT', 'Exit'], ['KEY_STOP', 'Stop'], ['KEY_REWIND', 'Rewind'], ['KEY_FF', 'Fast forward'], ['KEY_PMODE', 'Picture mode'], ['KEY_SLEEP', 'Sleep timer'],
  ['KEY_RED', 'Red'], ['KEY_GREEN', 'Green'], ['KEY_YELLOW', 'Yellow'], ['KEY_BLUE', 'Blue'], ...Array.from({ length: 10 }, (_, n) => [`KEY_${n}`, `Number ${n}`])].map(([id, name]) => ({ id, name }));

// ---- IP Remote ----------------------------------------------------------------------------------------

const IP_PORT = 1516;
const MENU = 'On the TV, open Settings, All Settings, Connection, Network, Expert Settings, and turn on “IP Remote”.';
const IP_KEY = { up: 'cursorUp', down: 'cursorDn', left: 'cursorLeft', right: 'cursorRight', select: 'enter', back: 'return', home: 'firstScreen' };
const IP_SOURCES = [...[1, 2, 3, 4].map((n) => ({ id: `HDMI${n}`, name: `HDMI ${n}` })), { id: 'TV', name: 'Live TV' }];
const IP_APPS = [['netflix', 'Netflix'], ['youTube', 'YouTube'], ['amazon', 'Prime Video'], ['hulu', 'Hulu'], ['webBrowser', 'Web browser']].map(([id, name]) => ({ id, name }));
// The id is what someone could type as a code: the name of a button, or a command with its value.
const IP_EXTRA = [['menu', 'Menu'], ['exit', 'Exit'], ['caption', 'Captions'], ['stop', 'Stop'], ['rewind', 'Rewind'], ['fastforward', 'Fast forward'], ['ambient', 'Ambient mode'],
  ...[['Standard', 'Standard'], ['Movie', 'Movie'], ['FilmmakerMode', 'Filmmaker'], ['Dynamic', 'Dynamic']].map(([id, name]) => [`pictureModeControl pictureMode=${id}`, `Picture: ${name}`]),
  ...[['Standard', 'Standard'], ['Amplify', 'Amplify']].map(([id, name]) => [`soundModeControl soundMode=${id}`, `Sound: ${name}`]),
  ['speakerSelectControl speakerSelect=Internal', 'Speakers: TV'], ['speakerSelectControl speakerSelect=External', 'Speakers: receiver or soundbar'],
  ['red', 'Red'], ['green', 'Green'], ['yellow', 'Yellow'], ['blue', 'Blue'], ...Array.from({ length: 10 }, (_, n) => [`number${n}`, `Number ${n}`]), ['dash', 'Dash']].map(([id, name]) => ({ id, name }));

/** The TV answered, but refused. `refused` means that it doesn't know this app (any more). */
class TvError extends Error {
  constructor({ code, message }) { super(`${message ?? 'Refused'} (${code})`); this.refused = code === -32700 || code === -32010; }
}

/** One question to the TV. Resolves to { data, maker }, where `maker` is the name on the TV's certificate. */
function post({ host, ipPort = IP_PORT }, method, params, timeout = 5000) {
  const body = JSON.stringify({ jsonrpc: '2.0', id: '1', method, ...(params ? { params } : {}) });
  return new Promise((resolve, reject) => {
    // TVs make their own certificate, and older ones use short keys that Node refuses unless the security level is lowered.
    const req = https.request({
      host, port: ipPort, path: '/', method: 'POST', agent: false, rejectUnauthorized: false, ciphers: 'DEFAULT@SECLEVEL=0',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      const maker = /** @type {import('node:tls').TLSSocket} */ (res.socket).getPeerCertificate()?.subject?.CN ?? '';
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { text += d; if (text.length > 100_000) req.destroy(new Error('Answer too long')); });
      res.on('error', reject);
      res.on('end', () => {
        clearTimeout(timer);
        try { resolve({ data: JSON.parse(text), maker }); } catch { reject(new Error(`Unexpected answer (HTTP ${res.statusCode})`)); }
      });
    });
    const timer = setTimeout(() => req.destroy(new Error('Timed out')), timeout);
    req.on('error', (e) => { clearTimeout(timer); reject(e); });
    req.end(body);
  });
}
async function call(config, method, params, timeout) {
  const { data } = await post(config, method, config.token ? { AccessToken: config.token, ...params } : params, timeout);
  const problem = data?.error ?? (typeof data?.code === 'number' ? data : null); // without a valid key, the error comes bare
  if (problem) throw new TvError(problem);
  return data?.result ?? {};
}
/** Any answer will do, even a refusal, as long as it comes from a Samsung. */
const hasIpRemote = async (config, timeout) => /samsung/i.test((await post(config, 'getTVStates', undefined, timeout).catch(() => null))?.maker ?? '');
const percent = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

async function pairIp(config) {
  let token;
  try { token = (await call({ ...config, token: undefined }, 'createAccessToken', undefined, 65_000)).AccessToken; } catch (e) {
    if (e instanceof TvError) throw new UserError(`The TV didn’t allow it. ${MENU} Then choose Connect again, and pick Allow with the TV remote.`, 'press-button');
    throw new UserError('Nobody accepted on the TV. Switch it to an HDMI input, choose Connect again, then pick Allow with the TV remote.', 'press-button');
  }
  if (!token) throw new UserError('The TV answered, but didn’t give a key. Choose Connect to try again.');
  const paired = { ...config, way: 'ip', token };
  // With some sound setups the TV has no volume of its own to show.
  const video = await call(paired, 'getVideoStates').catch(() => ({}));
  return { ...paired, volume: percent(video.volume) !== undefined };
}

function connectIp(ctx) {
  const { config } = ctx;
  let queue = Promise.resolve();
  let misses = 0;
  let app = null; // the TV only reports its input, so remember which app was opened, until the input changes
  // One question at a time. The TV's little web server isn't made for more.
  const ask = (method, params) => { const job = queue.then(() => call(config, method, params)); queue = job.then(() => {}, () => {}); return job; };
  const explain = (e) => (e.refused ? new UserError('The TV doesn’t accept this app any more. Open Configuration and choose “Pair again”.') : e);
  const code = async (text) => {
    const m = /^(\w+) (\w+)=(.+)$/.exec(text);
    if (!m && !/^\w+$/.test(text)) throw new UserError('Type the name of a button, such as ambient, or a command with a value, such as pictureModeControl pictureMode=Movie.');
    if (m) await ask(m[1], { [m[2]]: /^-?\d+$/.test(m[3]) ? Number(m[3]) : m[3] }); else await ask('remoteKeyControl', { remoteKey: text });
  };
  const press = async (key, device) => {
    if (key === 'volumeUp' || key === 'volumeDown') return ask('volumeUpDnControl', { control: key === 'volumeUp' ? 'volumeUp' : 'volumeDn' });
    if (key === 'channelUp' || key === 'channelDown') return ask('channelUpDnControl', { control: key === 'channelUp' ? 'channelUp' : 'channelDn' });
    if (key === 'mute') return ask('muteControl', { mute: device.state.muted ? 'muteOff' : 'muteOn' });
    return code(IP_KEY[key] ?? key);
  };
  const switchOn = async () => {
    const on = () => ask('powerControl', { power: 'powerOn' });
    try { return await on(); } catch (e) { if (e instanceof TvError) throw e; }
    // Deeply asleep. A wake-up signal needs the hardware address, which not every TV gives.
    if (config.mac) await wakeOnLan(config.mac, config.host);
    await new Promise((r) => { setTimeout(r, 3000); });
    try { return await on(); } catch (e) {
      if (e instanceof TvError) throw e;
      throw new UserError('The TV didn’t wake up. In its Expert Settings, under Network, turn on “Power On with Mobile”, and check that “IP Remote” is still on.');
    }
  };
  const poll = poller(ctx, async () => {
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'tv', model: config.model, caps: ['on', ...(config.volume ? ['volume'] : []), 'mute', 'source', 'keys', 'playback', 'raw'],
      meta: { sources: [...IP_SOURCES, ...IP_APPS], extraKeys: IP_EXTRA, rawHelp: 'The name of a button, such as ambient, or a command with a value, such as pictureModeControl pictureMode=Movie.' } }]);
    let tv;
    try { tv = await ask('getTVStates'); } catch (e) {
      if (e instanceof TvError) throw explain(e);
      misses += 1;
      if (misses < 2) throw e; // one lost answer doesn't mean that it's off
      return ctx.setState('main', { on: false });
    }
    misses = 0;
    if (tv.power !== 'powerOn') { app = null; return ctx.setState('main', { on: false }); } // the rest isn't reliable in standby
    if (app) { app.input ??= tv.inputSource; if (app.input !== tv.inputSource) app = null; }
    const video = config.volume ? await ask('getVideoStates').catch(() => ({})) : {};
    ctx.setState('main', { on: true, muted: tv.mute ? tv.mute === 'muteOn' : undefined, source: app?.id ?? tv.inputSource, volume: percent(video.volume) });
  });
  return {
    async command(_, set, device) {
      try {
        if (set.on && !device.state.on) { await switchOn(); poll.soon(4000); }
        if (set.on === false) { if (device.state.on) await ask('powerControl', { power: 'powerOff' }); return poll.soon(4000); }
        if (IP_APPS.some((a) => a.id === set.source)) {
          try { await ask('directAccessControl', { applicationName: set.source }); } catch (e) {
            if (e instanceof TvError && !e.refused) throw new UserError('This TV doesn’t let other apps open that one. Open it with the arrows and OK.');
            throw e;
          }
          app = { id: set.source };
        } else if (set.source) {
          try { await ask('inputSourceControl', { inputSource: set.source }); } catch (e) {
            if (e instanceof TvError && !e.refused) throw new UserError('The TV didn’t switch to that input. Check that something is plugged in there and switched on.');
            throw e;
          }
          app = null;
        }
        if ('volume' in set) await ask('directVolumeControl', { volume: set.volume });
        if ('muted' in set) await ask('muteControl', { mute: set.muted ? 'muteOn' : 'muteOff' });
        if (set.playback) await code(set.playback);
        if (set.key) await press(set.key, device);
        if (set.raw) await code(set.raw);
      } catch (e) { throw explain(e); }
      if (!set.on) poll.soon(1500);
    },
    close() { poll.close(); },
  };
}

// ---- The older way ------------------------------------------------------------------------------------

const about = async ({ host, infoPort = 8001 }, timeout) => {
  const { device } = await getJson(`http://${host}:${infoPort}/api/v2/`, { timeout });
  return device && /samsung/i.test(`${device.type} ${device.name}`) ? device : null;
};
const label = (d) => (d.name ?? 'Samsung TV').replace(/&quot;/g, '"').replace(/^\[TV\]\s*/, '');

/** Opens the remote-control channel. The first time, the TV asks its owner for permission and hands back a key to reuse. */
async function remote(config, wait) {
  const q = new URLSearchParams({ name: Buffer.from('Porchlight').toString('base64'), ...(config.token ? { token: config.token } : {}) });
  const url = `${config.port ? `ws://${config.host}:${config.port}` : `wss://${config.host}:8002`}/api/v2/channels/samsung.remote.control?${q}`;
  let answer;
  const reply = new Promise((resolve) => { answer = resolve; });
  const ws = await openSocket(url, { onMessage(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (m.event === 'ms.channel.connect') answer({ token: m.data?.token });
    if (m.event === 'ms.channel.unauthorized') answer({ error: new UserError('The TV said no. On the TV, open Settings, General, External Device Manager, Device Connection Manager, and allow Porchlight.', 'press-button') });
  } });
  ws.once('close', () => answer({ error: new Error('TV closed the connection') }));
  const timer = setTimeout(() => answer({ error: new UserError('Nobody accepted on the TV. Choose Connect again, then pick Allow with the TV remote.', 'press-button') }), wait);
  const { error, token } = await reply;
  clearTimeout(timer);
  if (error) { ws.terminate(); throw error; }
  return { ws, token };
}

export default {
  type: 'samsung', name: 'Samsung TV', category: 'tv', ports: [8001, IP_PORT],
  blurb: 'Samsung smart TVs from 2016 and newer.',
  note: 'First, open Settings, All Settings, Connection, Network, Expert Settings on the TV. Turn on “IP Remote”, which TVs from 2024 on need, and “Power On with Mobile”.',
  fields: [{ key: 'host', label: 'TV address', type: 'address', required: true }],
  pairing: { title: 'Look at your TV', text: 'Turn the TV on and switch it to an HDMI input, then choose Connect. A question appears on the TV. Use its remote to choose Allow.' },

  async probe({ host, port }) {
    if (port === IP_PORT) return await hasIpRemote({ host }, 2500) ? { uid: '', name: 'Samsung TV', config: { host } } : null;
    const d = await about({ host, infoPort: port }, 2500);
    return d && { uid: d.wifiMac || d.id, name: label(d), config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, infoPort: input.infoPort, ipPort: input.ipPort };
    const d = await about(config).catch(() => null);
    if (await hasIpRemote(config)) {
      const paired = await pairIp(config);
      const name = d ? label(d) : 'Samsung TV';
      return { uid: d?.wifiMac || d?.id || '', name, config: { ...paired, mac: d?.wifiMac, name, model: d?.modelName } };
    }
    if (!d) throw new UserError(`No Samsung TV answered there. Make sure it’s on. ${MENU} Then try again.`);
    const { ws, token } = await remote(config, 45_000);
    ws.terminate();
    return { uid: d.wifiMac || d.id, name: label(d), config: { ...config, token, mac: d.wifiMac, name: label(d), model: d.modelName } };
  },

  connect(ctx) {
    if (ctx.config.way === 'ip') return connectIp(ctx);
    const { config } = ctx;
    let link = null;
    let idle;
    const send = async (message) => {
      if (link?.readyState !== 1) {
        const r = await remote(config, 10_000);
        link = r.ws;
        if (r.token && r.token !== config.token) ctx.saveConfig({ token: r.token });
      }
      link.send(JSON.stringify(message));
      clearTimeout(idle);
      idle = setTimeout(() => link?.close(), 60_000);
    };
    const press = (key) => send({ method: 'ms.remote.control', params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' } });
    const poll = poller(ctx, async () => {
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'tv', model: config.model, caps: ['on', 'source', 'keys', 'playback', 'raw'], meta: { sources: [...INPUTS, ...APPS], extraKeys: EXTRA, rawHelp: 'The name of a Samsung remote button, such as KEY_AMBIENT.' } }]);
      // When it's off, a Samsung TV either says "standby" or stops answering. Both simply mean "off".
      const d = await about(config, 2500).catch(() => null);
      ctx.setState('main', { on: Boolean(d) && (d.PowerState ?? 'on') === 'on' });
    });
    return {
      async command(_, set, device) {
        if (set.on && !device.state.on) {
          if (config.mac) await wakeOnLan(config.mac, config.host);
          if (await about(config, 2000).catch(() => null)) await press('KEY_POWER');
          else if (!config.mac) throw new UserError('This TV can only be switched on with its own remote.');
          return poll.soon(6000);
        }
        if (set.on === false) { if (device.state.on) await press('KEY_POWER'); return poll.soon(4000); }
        if (set.key) await press(KEY[set.key] ?? set.key);
        if (set.raw) {
          if (!/^KEY_\w+$/.test(set.raw)) throw new UserError('Samsung button names start with KEY_, such as KEY_AMBIENT.');
          await press(set.raw);
        }
        if (set.playback) await press({ play: 'KEY_PLAY', pause: 'KEY_PAUSE' }[set.playback]);
        if (/^KEY_/.test(set.source ?? '')) await press(set.source);
        else if (set.source) await send({ method: 'ms.channel.emit', params: { event: 'ed.apps.launch', to: 'host', data: { appId: set.source, action_type: 'DEEP_LINK' } } });
      },
      close() { poll.close(); clearTimeout(idle); link?.terminate(); },
    };
  },
};
