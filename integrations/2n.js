/*
2N door intercoms
Version 1.2.3

For 2N IP intercoms, such as the IP Verso, IP Style, IP Solo and IP Force. Shows who’s at the door, lets you talk to them, opens the door, and can start automations when someone rings.

## How to connect
1. Open the intercom’s own web page by typing its address in a browser. 2N’s free program “2N IP Network Scanner” finds the address. It looks like 192.168.1.64.
2. Go to Services, HTTP API. Switch on Switch, Camera, Logging, Phone/Call and I/O. Leave the connection on Secure (TLS) and the authentication on Digest.
3. On the same page, open one of the accounts, switch it on, and make up a name and password. Give it these rights: Switch monitoring and control, Camera monitoring, Phone/Call monitoring, I/O monitoring, and Keypad monitoring if it’s listed. Save.
4. Type the address and that name and password here, and choose Connect.

## Smooth video and talking
Without anything extra, you see about one picture a second, without sound. Smooth video and talking need 2N’s Gold license on the intercom. Its web page shows the license under System, License, and has a free trial of 800 hours there.
1. On the intercom’s web page, go to Services, Streaming. Switch on the RTSP server and “Audio Stream Enabled”, and make a user under ONVIF.
2. Type that name and password here as the video user. If the intercom is already connected, choose Configuration on it.

## Talk at the door
1. Open the Entry activity, or the intercom itself, and choose Talk. Your browser asks if it may use the microphone. Choose Allow. “Listen” only lets you hear the door.
2. Browsers only allow the microphone on a secure address. If you’re not on it yet, the app shows how to get there. That’s once for each phone or computer.
3. Choose “Mute” to keep listening without being heard, and “End” when you’re done.

## The Entry activity
1. Give the intercom a room, and its Entry button is in the bar at the bottom by itself. If you deleted it, or the intercom was connected before Porchlight did this, make it in Settings, Activities: add an activity to its room and pick the intercom.
2. The Entry button in the bar at the bottom shows who’s at the door. A dot appears on it when someone rings.
3. With an intercom at more than one door, that one button asks which room you mean.

## Good to know
- Each switch that’s on in the intercom, under Hardware, Switches, becomes a lock here. Give it a name that says what it opens. After you open it, the intercom closes it again by itself, if that’s how the switch is set up.
- To open the door from the Entry page, choose Edit there, then Add, and pick a lock under “Open this door”. When someone rings, and on the intercom itself, the buttons to open it are there already.
- Automations can react to the bell, but for safety they can’t open the door.
- “Rings” means someone pressed a call button or started a call. Typing a code on the keypad doesn’t count.
- Movement only works with the Gold license, and with motion detection switched on under Hardware, Camera.
- If the intercom has a sensor that tells whether the door is open, it shows up here the first time the door opens or closes.
- This doesn’t answer the intercom’s own call. Calls keep going to the phones and screens they go to now, and talking here works next to that.
- One person at a time can talk at a door.
- If the intercom refuses the password, the app stops trying for half an hour. Correct it under Configuration.
- Give the intercom a fixed address in your router, so it stays reachable.
- This was tested against a simulated intercom, not a real one.

## Version history
- 1.2.3 (2026-12-30): Entry starts without buttons to open the door. You add the ones you want.
- 1.2.2 (2026-12-29): Entry is there by itself once the intercom has a room.
- 1.2.1 (2026-12-26): The instructions use the new name of the Activities page in Settings.
- 1.2.0 (2026-12-24): Hear who’s at the door, and talk back.
- 1.1.0 (2026-12-24): Has an activity of its own, called Entry.
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { digestAnswer } from '../server/lib/digest.js';
import { request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';
import { openRtsp } from '../server/lib/rtsp.js';

const REFUSED = 'The intercom refused the name or password. It’s the one from Services, HTTP API on the intercom’s own web page.';
const VIDEO = '/h264_stream';
const SOUND = '/onvif/media?transport=unicast&profile=profile_h264_hq'; // only this one has a way to the speaker
const EVENTS = ['KeyPressed', 'CallStateChanged', 'MotionDetected', 'TamperSwitchActivated', 'SwitchStateChanged', 'DoorStateChanged'];
const WAIT = 20; // seconds the intercom may think about it before it says nothing happened

/** Asks the intercom something. Problems get its own number as `reason`, such as 4 (switched off) or 10 (not allowed). */
async function call(c, path, { timeout = 6000, picture = false } = {}) {
  const url = `${c.https ? 'https' : 'http'}://${c.host}${c.port ? `:${c.port}` : ''}${path}`;
  let r = await request(url, { raw: true, timeout });
  if (r.status === 401) {
    const auth = c.user && digestAnswer(r.headers['www-authenticate'], { method: 'GET', uri: path, user: c.user, password: c.password });
    if (auth) r = await request(url, { raw: true, timeout, headers: { Authorization: auth } });
  }
  if (picture && r.status === 200 && r.body[0] === 0xff) return r.body;
  let answer;
  try { answer = JSON.parse(r.body.toString('utf8')); } catch { /* handled below */ }
  const reason = answer?.error?.code;
  if (reason === 9 || (r.status === 401 && !reason)) throw new UserError(REFUSED, 'password');
  if (!answer?.success) throw Object.assign(new Error(`The intercom answered ${path.split('?')[0]} with ${r.status}${reason ? `, ${reason}: ${answer.error.description}` : ''}`), { reason: reason ?? 0, status: r.status });
  return answer.result;
}

const about = (c) => call({ ...c, user: '' }, '/api/system/info', { timeout: 2500 }); // anyone may ask
const is2N = (info) => /\b2N\b/i.test(info?.variant ?? '') || Boolean(info?.firmwarePackage && info?.macAddr);
const serial = (info) => String(info.macAddr ?? info.serialNumber ?? '').toLowerCase().replace(/[^0-9a-f]/g, '');

export default {
  type: '2n', name: '2N intercom', category: 'cameras', ports: [443, 80],
  blurb: 'See who’s at the door, open it, and react when someone rings.',
  note: 'The intercom needs an account for apps first. You make it on the intercom’s own web page, under Services, HTTP API.',
  fields: [
    { key: 'host', label: 'Intercom address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', required: true, help: 'The account you made under Services, HTTP API.' },
    { key: 'password', label: 'Password', type: 'password', required: true },
    { key: 'videoUser', label: 'Video user', type: 'text', help: 'Only for smooth video, which needs 2N’s Gold license. It’s the ONVIF user under Services, Streaming.' },
    { key: 'videoPassword', label: 'Video password', type: 'password' },
  ],

  async probe({ host, port }) {
    const info = await about({ host, port, https: port === 443 });
    return is2N(info) ? { uid: serial(info), name: info.deviceName || '2N intercom', config: { host }, ask: ['user', 'password'] } : null;
  },

  async setup(input) {
    const { host, port, user, password, videoUser, videoPassword } = input;
    let c = null;
    let info;
    for (const https of input.https === false ? [false, true] : [true, false]) {
      try { info = await about({ host, port, https }); c = { host, port, https, user, password }; break; } catch { /* try the other way */ }
    }
    if (!c) throw new UserError('No intercom answered at that address. Check the address, and that the intercom has power.');
    if (!is2N(info)) throw new UserError('Something answered at that address, but not like a 2N intercom.');

    const missing = [];
    const part = async (name, path) => {
      try { return await call(c, path); } catch (e) {
        if (e.reason === 7 && !c.https) { c.https = true; return part(name, path); } // this one only goes over the secure connection
        if (e.reason === 8) throw new UserError('The intercom wants another way of signing in. On its web page, under Services, HTTP API, set the authentication to Digest.');
        if ([4, 10].includes(e.reason)) { missing.push(name); return null; }
        if ([1, 2].includes(e.reason)) return null; // this model doesn't have it
        throw e;
      }
    };
    const switches = ((await part('Switch', '/api/switch/caps'))?.switches ?? []).filter((s) => s.enabled).map((s) => ({ id: s.switch, stays: s.mode === 'bistable' }));
    const sizes = (await part('Camera', '/api/camera/caps'))?.jpegResolution ?? [];
    await part('Logging', '/api/log/caps');
    if (missing.length && input.missing !== 'go') {
      return { ask: { title: 'The intercom doesn’t share everything yet', text: `On its web page, under Services, HTTP API, switch on ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}, and give the account the rights for it.`, fields: [{ key: 'missing', label: 'What now?', type: 'choice', required: true, value: 'again', options: [
        { value: 'again', name: 'I changed it, try again' }, { value: 'go', name: 'Go on without it' }], help: 'Switch opens the door, Camera shows the picture, and Logging tells when someone rings.' }] } };
    }
    const best = sizes.filter((s) => s.width <= 1280).sort((a, b) => b.width * b.height - a.width * a.height)[0];
    if (!switches.length && !best) throw new UserError('The intercom has no camera and no switch that this app may use. On its web page, look under Services, HTTP API, and under Hardware, Switches.');

    let video = false;
    if (best && videoUser) {
      try {
        const link = await openRtsp({ host, port: input.rtsp, path: VIDEO, user: videoUser, password: videoPassword ?? '', onPicture() {} });
        link.close();
        video = true;
      } catch (e) {
        throw new UserError(e.code === 'password' ? 'The intercom refused the video user or its password. It’s the ONVIF user under Services, Streaming on its web page.'
          : 'The intercom doesn’t send video. Check that it has the Gold license and that the RTSP server is on under Services, Streaming. Leave the video user empty to go on with one picture a second.');
      }
    }
    const name = info.deviceName && info.deviceName !== info.variant ? info.deviceName : 'Front door';
    return { uid: serial(info), name, config: { ...c, name, model: info.variant, videoUser, videoPassword, rtsp: input.rtsp, video, size: best && [best.width, best.height], switches, doorSensor: Boolean(input.doorSensor) } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const ask = (path, options) => guard.run(() => call(config, path, options));
    const talks = new Set();
    let deaf = '';

    const show = () => ctx.setDevices([
      ...(config.size ? [{ nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: config.model, meta: { video: config.video, sharp: false, doorbell: true, ...(config.video && { talk: true }), ...(deaf && { deaf }) } }] : []),
      ...config.switches.map((s) => ({ nativeId: `switch-${s.id}`, name: config.switches.length > 1 ? `${config.name} lock ${s.id}` : `${config.name} lock`, kind: 'lock', caps: ['locked'], model: config.model })),
      ...(config.doorSensor ? [{ nativeId: 'door', name: `${config.name} sensor`, kind: 'sensor', caps: [], model: config.model }] : []),
    ]);
    show();

    const feeds = {
      stills: stillsFeed(() => ask(`/api/camera/snapshot?width=${config.size[0]}&height=${config.size[1]}`, { picture: true, timeout: 8000 })),
      small: videoFeed({ host: config.host, port: config.rtsp, path: VIDEO, user: config.videoUser, password: config.videoPassword ?? '' }),
    };

    function onEvent({ event, params = {} }) {
      const there = params.state === 'in';
      if (event === 'KeyPressed' && /^%/.test(params.key ?? '')) seen.report('main', 'visitor', true, { brief: true }); // the others are the keypad
      else if (event === 'CallStateChanged' && params.direction === 'outgoing' && ['connecting', 'ringing'].includes(params.state)) seen.report('main', 'visitor', true, { brief: true });
      else if (event === 'MotionDetected') seen.report('main', 'motion', there);
      else if (event === 'TamperSwitchActivated') seen.report('main', 'tamper', there);
      else if (event === 'SwitchStateChanged') ctx.setState(`switch-${params.switch}`, { locked: !params.state });
      else if (event === 'DoorStateChanged') {
        if (!config.doorSensor) { ctx.saveConfig({ doorSensor: true }); show(); }
        ctx.setState('door', { contact: params.state === 'closed' });
      }
    }

    let timer;
    let closed = false;
    let channel = null;
    let misses = 0;
    const leave = () => { if (channel !== null) call(config, `/api/log/unsubscribe?id=${channel}`, { timeout: 2000 }).catch(() => {}); channel = null; };
    async function follow() {
      const began = Date.now();
      let wait = 0;
      try {
        const { events } = await ask('/api/log/caps');
        const mine = EVENTS.filter((e) => events.includes(e));
        const { id } = await ask(`/api/log/subscribe?filter=${mine.join()}&duration=90`);
        channel = id;
        if (closed) { leave(); return; }
        if (deaf) { deaf = ''; show(); }
        if (config.size) seen.offers('main', ['visitor', ...(mine.includes('MotionDetected') ? ['motion'] : []), ...(mine.includes('TamperSwitchActivated') ? ['tamper'] : [])]);
        while (!closed) {
          const asked = Date.now();
          const news = (await ask(`/api/log/pull?id=${id}&timeout=${WAIT}`, { timeout: (WAIT + 10) * 1000 })).events ?? [];
          if (closed) return;
          news.forEach(onEvent);
          if (!news.length && Date.now() - asked < 1000) await new Promise((r) => { setTimeout(r, 1000); });
        }
      } catch (e) {
        ctx.log('no events from the intercom:', e.message);
        if (e.reason && channel === null) {
          wait = 10 * 60_000;
          if (!deaf) { deaf = 'The intercom doesn’t tell the app when someone rings. On its web page, under Services, HTTP API, switch on Logging.'; show(); }
        }
      }
      if (closed) return;
      misses = channel !== null && Date.now() - began > 60_000 ? 1 : misses + 1;
      leave();
      seen.clear();
      timer = setTimeout(follow, wait || Math.min(300_000, 2500 * 2 ** misses));
    }

    let following = false;
    const readLocks = async () => {
      if (!config.switches.length) { await ask('/api/log/caps').catch((e) => { if (!e.reason) throw e; }); return; }
      const { switches } = await ask('/api/switch/status');
      for (const s of switches) if (config.switches.some((x) => x.id === s.switch)) ctx.setState(`switch-${s.switch}`, { locked: !s.active });
    };
    const poll = poller(ctx, async () => {
      await readLocks();
      if (!following && !closed) { following = true; follow(); }
    }, { every: 15_000 });

    return {
      async command(nativeId, { locked }) {
        const s = config.switches.find((x) => `switch-${x.id}` === nativeId);
        if (!s || locked === undefined) throw new UserError('The intercom can’t do that.');
        try { await ask(`/api/switch/ctrl?switch=${s.id}&action=${locked ? 'off' : s.stays ? 'on' : 'trigger'}`); } catch (e) {
          if (e.reason === 14) throw new UserError('The intercom is set to keep this door as it is, so it didn’t change.');
          if (e.reason === 10) throw new UserError('This account may not open the door. On the intercom’s web page, under Services, HTTP API, give it the right to control switches.');
          throw e;
        } finally { poll.soon(1000); }
      },
      watch(nativeId, quality, viewer) {
        if (quality === 'stills') return guard.watch(feeds.stills, viewer);
        // The video has a user of its own, so when that's refused, the rest goes on.
        return feeds.small.watch({ ...viewer, end(e) { viewer.end(e?.code === 'password' ? new Error('The intercom refused the video user') : e); } });
      },
      async talk(nativeId, onSound) {
        let link;
        try { link = await openRtsp({ host: config.host, port: config.rtsp, path: SOUND, user: config.videoUser, password: config.videoPassword ?? '', onSound }); } catch (e) {
          ctx.log('no sound:', e.message);
          if (e.code === 'password') throw new UserError('The intercom refused the video user or its password. Correct it under Configuration.');
          if (e.code === 'codec' || e.status) throw new UserError('The intercom doesn’t offer sound. On its web page, under Services, Streaming, switch on the RTSP server and “Audio Stream Enabled”, and check that it has the Gold license.');
          throw new UserError('The intercom didn’t answer. Please try again.');
        }
        talks.add(link);
        link.done.then(() => talks.delete(link));
        return link;
      },
      close() { closed = true; for (const t of talks) t.close(); clearTimeout(timer); leave(); seen.close(); poll.close(); for (const f of Object.values(feeds)) f.close(); },
    };
  },
};
