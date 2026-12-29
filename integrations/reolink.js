/*
Reolink doorbells and cameras
Version 1.0.1

For the Reolink Video Doorbell, by cable or Wi-Fi, and other Reolink cameras that plug in. Shows who’s at the door, lets you talk to them, and can start automations when someone rings. Everything stays inside your home.

## How to connect
1. Set the doorbell up with the Reolink app first, so it’s on your home network and has a password.
2. In the Reolink app, open the doorbell’s Settings, Network Information, Advanced, Port Settings (Server Settings on some models). Switch on HTTP or HTTPS, RTSP and ONVIF, and save.
3. Type the doorbell’s address. The app shows it under Network Information. It looks like 192.168.1.64.
4. The name is admin, and the password is the one you chose for the doorbell in the Reolink app.

## Talk at the door
1. Open the Entry activity, or the doorbell itself, and choose Talk. Your browser asks if it may use the microphone. Choose Allow.
2. Browsers only allow the microphone on a secure address. If you’re not on it yet, the app shows how to get there.
3. If you can speak but not hear the door, the doorbell sends its sound as AAC, which this app can’t play yet.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- The app hears about the bell over ONVIF. With that switched off, it asks the doorbell every second instead, which can be a moment later.
- The normal picture is the doorbell’s small one, called Fluent. Sharp shows the large one, if it’s H.264. Newer models send that one as H.265, which many phones can’t play.
- The battery doorbell only wakes up for Reolink’s own app and Home Hub, so it doesn’t work with this.
- Automations can react to the bell, a person, a vehicle, an animal or movement.
- If the doorbell refuses the password, the app stops trying for half an hour. Correct it under Configuration.
- Give the doorbell a fixed address in your router, so it stays reachable.
- This was tested against a simulated doorbell, not a real one.

## Version history
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { doorTalk } from '../server/lib/door-talk.js';
import { keepOpen } from '../server/lib/http-stream.js';
import { request } from '../server/lib/net.js';
import { followEvents, onvif } from '../server/lib/onvif.js';
import { poller } from '../server/lib/poll.js';
import { openRtsp } from '../server/lib/rtsp.js';

const REFUSED = 'The doorbell refused the name or password. The name is admin, and the password is the one you chose for the doorbell in the Reolink app.';
const SILENT = 'No Reolink answered at that address. Check the address, and switch on HTTP or HTTPS in the Reolink app, under Network Information, Advanced, Port Settings.';
const ONVIF_PORT = 8000;
const WRONG = [-6, -7, -27]; // needs a sign-in, wrong name or password, and locked

const url = (c, query) => `${c.https ? 'https' : 'http'}://${c.host}${c.port ? `:${c.port}` : ''}/cgi-bin/api.cgi?${new URLSearchParams(query)}`;

/** One sign-in with the doorbell, renewed when it runs out. It only has room for a few, so it's left again in `leave`. */
function reolink(c) {
  let token = null;
  let ends = 0;
  let signing = null;
  const post = async (cmds, query) => {
    const answer = await request(url(c, { cmd: cmds[0].cmd, ...query }), { method: 'POST', body: cmds, headers: { 'Content-Type': 'application/json' }, timeout: 8000 });
    try { return [JSON.parse(answer)].flat(); } catch { throw new Error('The doorbell sent something odd'); }
  };
  const signIn = async () => {
    const [r] = await post([{ cmd: 'Login', action: 0, param: { User: { Version: '0', userName: c.user, password: c.password } } }], { token: 'null' });
    const got = r?.value?.Token;
    if (!got) {
      if (r?.cmd !== 'Login') throw new Error('It doesn’t answer like a Reolink');
      if (r.error?.rspCode === -5) throw new UserError('Too many apps are signed in to the doorbell right now. Wait an hour, or restart the doorbell, then try again.');
      throw new UserError(REFUSED, 'password');
    }
    token = got.name;
    ends = Date.now() + (got.leaseTime - 60) * 1000;
  };
  const ready = async () => {
    if (token && Date.now() < ends) return;
    signing ??= signIn().finally(() => { signing = null; });
    await signing;
  };
  return {
    /** Asks several things at once. Answers what it says to each, or null for what this model doesn't know. */
    async ask(...cmds) {
      for (let again = false; ; again = true) {
        await ready();
        const list = await post(cmds.map((x) => ({ action: 0, param: { channel: 0 }, ...x })), { token });
        if (list.some((r) => WRONG.includes(r.error?.rspCode)) && !again) { token = null; continue; } // it forgot us
        return cmds.map((x, i) => { const r = list.find((y) => y.cmd === x.cmd) ?? list[i]; return r?.code === 0 ? r.value : null; });
      }
    },
    async photo() {
      await ready();
      const r = await request(url(c, { cmd: 'Snap', channel: 0, rs: Math.random().toString(36).slice(2), width: 896, height: 672, token }), { raw: true, timeout: 10_000 });
      if (r.body[0] !== 0xff) { token = null; throw new Error('No photo from the doorbell'); }
      return r.body;
    },
    leave() { if (token) post([{ cmd: 'Logout', param: {} }], { token }).catch(() => {}); token = null; },
  };
}

const EVENTS = { cmd: 'GetEvents' };
const SEES = { people: 'person', vehicle: 'vehicle', dog_cat: 'animal' };
const TOPICS = { Visitor: 'visitor', Motion: 'motion', MotionAlarm: 'motion', PeopleDetect: 'person', FaceDetect: 'person', VehicleDetect: 'vehicle', DogCatDetect: 'animal' };

/** What the doorbell notices right now, as { visitor: true, … }, with only what this model knows. */
function sightsOf(value) {
  const now = {};
  const add = (what, part) => { if (part && (part.support ?? 1) === 1) now[what] = now[what] || part.alarm_state === 1; };
  add('visitor', value?.visitor);
  add('motion', value?.md);
  for (const [k, what] of Object.entries(SEES)) if (value?.ai?.[k]) add(what, value.ai[k]);
  return now;
}

export default {
  type: 'reolink', name: 'Reolink', category: 'cameras', ports: [443, 80],
  blurb: 'Doorbells and cameras: see who’s there, talk, and react when someone rings.',
  note: 'Set it up with the Reolink app first. There, under Network Information, Advanced, Port Settings, switch on HTTP or HTTPS, RTSP and ONVIF.',
  fields: [
    { key: 'host', label: 'Address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', placeholder: 'admin', help: 'Leave it empty if it’s admin.' },
    { key: 'password', label: 'Password', type: 'password', required: true, help: 'The one you chose for the doorbell in the Reolink app.' },
  ],

  async probe({ host, port }) {
    // Without a sign-in it refuses everything, in a way only a Reolink does.
    const r = await request(url({ host, port, https: port === 443 }, { cmd: 'GetDevInfo' }), { raw: true, timeout: 2000 });
    const [answer] = [JSON.parse(r.body.toString('utf8'))].flat();
    return answer?.cmd && answer.error?.rspCode !== undefined ? { uid: '', name: 'Reolink', config: { host }, ask: ['password'] } : null;
  },

  async setup(input) {
    let c = { host: input.host, port: input.port, https: input.https ?? true, user: input.user || 'admin', password: input.password };
    const questions = [{ cmd: 'GetDevInfo' }, { cmd: 'GetNetPort' }, { cmd: 'GetEnc', action: 1 }, EVENTS, { cmd: 'GetLocalLink' }, { cmd: 'GetDevName' }];
    let answers;
    for (const https of [c.https, !c.https]) {
      c = { ...c, https };
      const it = reolink(c);
      try { answers = await it.ask(...questions); break; } catch (e) { if (e.code === 'password') throw e; } finally { it.leave(); }
    }
    if (!answers) throw new UserError(SILENT);
    const [info, ports, enc, events, link, named] = answers;
    if (!info?.DevInfo) throw new UserError(SILENT);
    if (info.DevInfo.channelNum > 1) throw new UserError('That’s a Reolink recorder or Home Hub. Type the address of the doorbell or camera itself.');
    const net = ports?.NetPort ?? {};
    if (net.rtspEnable === 0) throw new UserError('The doorbell doesn’t share its video yet. In the Reolink app, under Network Information, Advanced, Port Settings, switch on RTSP, then try again.');
    const model = info.DevInfo.model ?? 'Reolink';
    const doorbell = sightsOf(events).visitor !== undefined || /doorbell/i.test(model);
    const format = (which) => enc?.Enc?.[which]?.vType ?? (which === 'subStream' ? 'h264' : undefined);
    const own = named?.DevName?.name ?? info.DevInfo.name ?? '';
    const name = own && !/^reolink|^camera ?\d*$/i.test(own) ? own.slice(0, 40) : doorbell ? 'Front door' : 'Camera';
    return { uid: String(link?.LocalLink?.mac ?? info.DevInfo.serial ?? '').toLowerCase().replace(/[^0-9a-z]/g, ''), name, config: {
      ...c, name, model, doorbell, rtsp: input.rtsp ?? net.rtspPort ?? 554, onvif: input.onvif ?? (net.onvifEnable === 0 ? 0 : net.onvifPort ?? ONVIF_PORT),
      video: format('subStream') === 'h264', sharp: format('mainStream') === 'h264' } };
  },

  connect(ctx) {
    const { config } = ctx;
    const it = reolink(config);
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: config.model, meta: { video: config.video, sharp: config.sharp, ...(config.doorbell && { doorbell: true, talk: true }) } }]);

    const stream = { host: config.host, port: config.rtsp, user: config.user, password: config.password };
    const feeds = {
      small: videoFeed({ ...stream, path: '/h264Preview_01_sub' }),
      sharp: videoFeed({ ...stream, path: '/h264Preview_01_main' }),
      stills: stillsFeed(() => guard.run(() => it.photo())),
    };

    // It tells about things right away over ONVIF. Without that, asking every second is the next best thing.
    let live = false;
    let last = {};
    let round = 0;
    let events = null;
    let closed = false;
    const read = async () => {
      round += 1;
      if (live && round % 30 !== 1) return;
      const [value] = await guard.run(() => it.ask(EVENTS));
      if (closed) return;
      if (config.onvif) events ??= follow(); // only now it's sure that the password is right
      const now = sightsOf(value);
      seen.offers('main', Object.keys(now));
      if (!live) for (const [what, on] of Object.entries(now)) if (on !== Boolean(last[what])) seen.report('main', what, on);
      last = live ? {} : now;
    };
    const poll = poller(ctx, read, { every: 1000 });
    const follow = () => keepOpen(async () => {
      const camera = onvif({ host: config.host, port: config.onvif, user: config.user, password: config.password });
      await camera.time();
      const line = await followEvents(camera, `http://${config.host}:${config.onvif}/onvif/event_service`, ({ topic, data }) => {
        const what = TOPICS[topic.split('/').at(-1)];
        const on = Object.values(data).some((v) => /^(true|1)$/i.test(v));
        if (what) seen.report('main', what, on, { brief: what === 'visitor' });
      });
      live = true;
      return line;
    }, { onEnd() { if (live) { live = false; seen.clear(); } }, onFail(e) { ctx.log('no events over ONVIF, so asking every second:', e.message); return 5 * 60_000; } });

    const sound = doorTalk(ctx, (onSound) => openRtsp({ ...stream, path: '/h264Preview_01_sub', onSound }), { refused: REFUSED, none: 'This doorbell doesn’t offer its speaker to other apps. Update it in the Reolink app, then try again.' });
    return {
      async command() {},
      watch: (nativeId, quality, viewer) => guard.watch(feeds[quality], viewer),
      talk: sound.talk,
      close() { closed = true; poll.close(); events?.close(); sound.close(); seen.close(); for (const f of Object.values(feeds)) f.close(); it.leave(); },
    };
  },
};
