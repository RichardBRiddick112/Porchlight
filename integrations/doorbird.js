/*
DoorBird doorbells
Version 1.0.2

For DoorBird video door stations, such as the D1101V, D2101V and D2102V. Shows who’s at the door, lets you talk to them, opens the door, and can start automations when someone rings. Everything stays inside your home.

## How to connect
1. Open the DoorBird app, go to Settings, Administration, and sign in with the administrator name from the paper that came with the doorbell.
2. Under Users, add a user for this app. Give it these permissions: Watch Always, Motion and API-Operator.
3. The user’s name is made up of letters and numbers, such as abcdef0001. Type that name and its password here.
4. Type the doorbell’s address. The DoorBird app shows it under Administration, and so does your router. It looks like 192.168.1.64.

## Talk at the door
1. Open the Entry activity, or the doorbell itself, and choose Talk. Your browser asks if it may use the microphone. Choose Allow.
2. Browsers only allow the microphone on a secure address. If you’re not on it yet, the app shows how to get there.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- Each relay of the doorbell becomes a lock here. Give it a name that says what it opens. The doorbell closes it again by itself, and doesn’t tell this app when, so the app shows it as locked again after five seconds.
- To open the door from the Entry page, choose Edit there, then Add, and pick a lock under “Open this door”.
- Automations can react to the bell, but for safety they can’t open the door.
- One person at a time can talk at the door. That includes the DoorBird app.
- If there’s no picture, check that the user has the permission “Watch Always”.
- If the doorbell refuses the password, the app stops trying for half an hour. Correct it under Configuration.
- Give the doorbell a fixed address in your router, so it stays reachable.
- This was tested against a simulated doorbell, not a real one.

## Version history
- 1.0.2 (2026-12-30): Entry starts without buttons to open the door. You add the ones you want.
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { digestAnswer } from '../server/lib/digest.js';
import { doorTalk } from '../server/lib/door-talk.js';
import { keepOpen, openStream } from '../server/lib/http-stream.js';
import { request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { openRtsp } from '../server/lib/rtsp.js';

const REFUSED = 'The doorbell refused the name or password. Use the user you made in the DoorBird app, not your e-mail address.';
const SMALL = '/mpeg/media.amp';
const LARGE = '/mpeg/1080p/media.amp'; // only the newer ones have it
const OPEN_FOR = 5000;

const at = (c) => `http://${c.host}${c.port ? `:${c.port}` : ''}/bha-api`;

async function call(c, path, { timeout = 6000 } = {}) {
  const url = `${at(c)}/${path}`;
  let r = await request(url, { raw: true, timeout });
  if (r.status === 401) {
    const auth = digestAnswer(r.headers['www-authenticate'], { method: 'GET', uri: url.slice(url.indexOf('/bha-api')), user: c.user, password: c.password });
    if (auth) r = await request(url, { raw: true, timeout, headers: { Authorization: auth } });
  }
  if (r.status === 401) throw new UserError(REFUSED, 'password');
  if (r.status !== 200) throw Object.assign(new Error(`The doorbell answered ${path} with ${r.status}`), { status: r.status });
  return r.body;
}

async function about(c) {
  let info;
  try { info = JSON.parse((await call(c, 'info.cgi')).toString('utf8')).BHA?.VERSION?.[0]; } catch (e) {
    if (e.code === 'password' || (!e.status && !(e instanceof SyntaxError))) throw e;
  }
  if (!info) throw new UserError('Something answered at that address, but not like a DoorBird.');
  return { uid: String(info.PRIMARY_MAC_ADDR ?? info.WIFI_MAC_ADDR ?? '').toLowerCase(), model: info['DEVICE-TYPE'] ?? 'DoorBird', relays: (info.RELAYS ?? []).map(String) };
}

export default {
  type: 'doorbird', name: 'DoorBird', category: 'cameras', ports: [80],
  blurb: 'Doorbells with a camera: see who’s there, talk, open the door, and react when someone rings.',
  note: 'The doorbell needs a user for this app first. You make it in the DoorBird app, under Settings, Administration.',
  fields: [
    { key: 'host', label: 'Doorbell address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', required: true, placeholder: 'abcdef0001', help: 'The user you made in the DoorBird app.' },
    { key: 'password', label: 'Password', type: 'password', required: true },
  ],

  async probe({ host, port }) {
    const status = async (path) => (await request(`http://${host}:${port}${path}`, { raw: true, timeout: 1500 })).status;
    // It only says that it wants a password, so what matters is that it wants one here and nowhere else.
    return await status('/bha-api/info.cgi') === 401 && await status('/bha-nothing') === 404 ? { uid: '', name: 'DoorBird', config: { host }, ask: ['user', 'password'] } : null;
  },

  async setup(input) {
    const c = { host: input.host, port: input.port, user: input.user, password: input.password };
    const { uid, model, relays } = await about(c);
    try { await call(c, 'image.cgi', { timeout: 10_000 }); } catch (e) {
      if (e.status === 204 || e.status === 403) throw new UserError('This user may not see the picture. In the DoorBird app, under Administration, give the user the permissions Watch Always, Motion and API-Operator.');
      throw e;
    }
    const sharp = await openRtsp({ ...c, port: input.rtsp, path: LARGE, onPicture() {} }).then((link) => { link.close(); return true; }, () => false);
    return { uid, name: 'Front door', config: { ...c, rtsp: input.rtsp, name: 'Front door', model, relays, sharp } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const ask = (path, options) => guard.run(() => call(config, path, options));
    const relays = config.relays.map((id, i) => ({ id, nativeId: `relay-${id}`, name: config.relays.length > 1 ? `${config.name} lock ${i + 1}` : `${config.name} lock` }));
    let deaf = '';
    const show = () => ctx.setDevices([
      { nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: config.model, meta: { video: true, sharp: config.sharp, doorbell: true, talk: true, ...(deaf && { deaf }) } },
      ...relays.map((r) => ({ nativeId: r.nativeId, name: r.name, kind: 'lock', caps: ['locked'], model: config.model })),
    ]);
    show();
    for (const r of relays) ctx.setState(r.nativeId, { locked: true });

    const video = (path) => videoFeed({ host: config.host, port: config.rtsp, path, user: config.user, password: config.password });
    const feeds = { small: video(SMALL), sharp: video(LARGE), stills: stillsFeed(() => ask('image.cgi', { timeout: 8000 })) };

    let left = '';
    const hear = (bytes) => {
      left = (left + bytes.toString('latin1')).slice(-4000);
      const lines = left.split(/\r?\n/);
      left = lines.pop();
      for (const line of lines) {
        const [, what, how] = /^(doorbell|motionsensor):([HL])/.exec(line) ?? [];
        if (what === 'doorbell' && how === 'H') seen.report('main', 'visitor', true, { brief: true });
        else if (what === 'motionsensor') seen.report('main', 'motion', how === 'H');
      }
    };
    let follow = null;
    const listen = () => keepOpen(() => guard.run(async () => {
      left = '';
      const line = openStream(`${at(config)}/monitor.cgi?ring=doorbell,motionsensor`, { user: config.user, password: config.password, quiet: 120_000, onData: hear });
      try { await line.opened; } catch (e) { throw e.status === 401 ? new UserError(REFUSED, 'password') : e; }
      if (deaf) { deaf = ''; show(); }
      seen.offers('main', ['visitor', 'motion']);
      return line;
    }), {
      onEnd: () => seen.clear(),
      onFail(e) {
        ctx.log('no news from the doorbell:', e.message);
        if (![204, 403].includes(e.status)) return 0;
        if (!deaf) { deaf = 'The doorbell doesn’t tell the app when someone rings. In the DoorBird app, give the user the permission API-Operator.'; show(); }
        return 10 * 60_000;
      },
    });
    let closed = false;
    const poll = poller(ctx, async () => { await guard.run(() => about(config)); if (!closed) follow ??= listen(); }, { every: 60_000 });

    const sound = doorTalk(ctx, async (onSound) => {
      const [ear, mouth] = [
        openStream(`${at(config)}/audio-receive.cgi`, { user: config.user, password: config.password, onData: onSound }),
        openStream(`${at(config)}/audio-transmit.cgi`, { method: 'POST', headers: { 'Content-Type': 'audio/basic', 'Content-Length': 9_999_999, 'Cache-Control': 'no-cache' }, user: config.user, password: config.password }),
      ];
      const close = () => { ear.close(); mouth.close(); };
      const all = await Promise.allSettled([ear.opened, mouth.opened]);
      const wrong = all.find((r) => r.status === 'rejected')?.reason;
      if (wrong) { close(); throw wrong; }
      const done = Promise.race([ear.done, mouth.done]).then(close);
      return { say: mouth.say, done, close };
    }, { refused: REFUSED, none: 'The doorbell can’t carry sound right now. Someone else may be talking, or the user needs the permission Watch Always.' });

    const timers = new Map();
    return {
      async command(nativeId, { locked }) {
        const relay = relays.find((r) => r.nativeId === nativeId);
        if (!relay || locked === undefined) throw new UserError('The doorbell can’t do that.');
        if (locked) return; // it closes by itself
        try { await ask(`open-door.cgi?r=${encodeURIComponent(relay.id)}`); } catch (e) {
          if (e.status) throw new UserError('This user may not open the door. In the DoorBird app, give the user the permission API-Operator.');
          throw e;
        }
        ctx.setState(nativeId, { locked: false });
        clearTimeout(timers.get(nativeId));
        timers.set(nativeId, setTimeout(() => ctx.setState(nativeId, { locked: true }), OPEN_FOR));
      },
      watch: (nativeId, quality, viewer) => guard.watch(feeds[quality], viewer),
      talk: sound.talk,
      close() { closed = true; poll.close(); follow?.close(); sound.close(); seen.close(); for (const t of timers.values()) clearTimeout(t); for (const f of Object.values(feeds)) f.close(); },
    };
  },
};
