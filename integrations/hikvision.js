/*
Hikvision cameras
Version 1.1.2

For Hikvision network cameras, such as the DS-2CD1347G2-LUF. Shows the live picture in the app, on its own page and as an activity, and can start automations when the camera sees something.

## How to connect
1. If the camera is new, set it up first with Hikvision’s SADP program or the Hik-Connect app, so it has a password and is on your home network.
2. Type the camera’s address. SADP, Hik-Connect and your router’s list of devices show it. It looks like 192.168.1.64.
3. Type the name and password you use on the camera’s own web page. The name is usually admin. The verification code of Hik-Connect is something else.
4. Choose Connect. If the camera sends video that many phones and browsers can’t play, the app offers to change that. It also offers to switch on motion detection if that’s off.

## A security camera activity
1. Give the camera a room, such as Front yard.
2. Tick “Security camera” right after connecting. You can also do it later: open the camera under Settings, Devices, and tick where it shows.
3. Its button is in the bar at the bottom, and opens the live picture. Give the activity the same name in several rooms, and that one button asks which one you want to see.

## When the camera sees something
1. Open Automations and add one. Under “When”, choose a device, and then the camera.
2. Pick what it should react to, such as “Sees movement” or “Sees a person”.
- Which ones you can pick depends on the camera. Telling people and vehicles apart needs a camera that does that itself. Line crossing and entering an area only show up after you set them up on the camera’s web page, under Configuration, Event.
- For each of those, “Notify Surveillance Center” has to be ticked under Linkage Method. That’s how the camera tells this app.
- After you change something there, it can take five minutes before you can pick it here.

## Good to know
- It’s safest to make a separate user for this app on the camera’s web page, under Configuration, System, User Management. Give it “Remote: Live View” and “Remote: Notify Surveillance Center”. To let the app change the video format, use admin while connecting, or change it yourself: under Video/Audio, set the Video Encoding of the Sub-stream to H.264.
- A camera sends two pictures. The app shows the smaller one, the Sub-stream, because it starts fast and works well on a phone. The Sharp button shows the large one, if that’s H.264 too.
- If the video can’t be played, the app shows about one picture a second instead.
- A Hikvision camera locks itself for a while after a few wrong passwords. The app stops trying after one, so correct it under Configuration.
- There’s no sound, and this app doesn’t record. The camera, its memory card or a recorder keeps doing that.
- The video doesn’t leave your home. If you open the app from outside through a VPN, it uses your home’s upload speed.
- Give the camera a fixed address in your router, so it stays reachable.
- This was tested against a simulated camera, not a real one.

## Version history
- 1.1.2 (2026-12-29): Explains how to choose where the camera shows.
- 1.1.1 (2026-12-26): The instructions use the new name of the Activities page in Settings.
- 1.1.0 (2026-12-24): Reports movement, people, vehicles, line crossing, entering an area, and a covered lens.
- 1.0.0 (2026-12-24): First version.
*/
import http from 'node:http';
import https from 'node:https';
import { UserError } from '../server/core/errors.js';
import { passwordGuard, sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { digestAnswer } from '../server/lib/digest.js';
import { request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const REFUSED = 'The camera refused the name or password. Check both, and wait half an hour if it was wrong a few times, because then the camera locks itself.';
const SMALL = 102; // the first camera's sub-stream
const LARGE = 101;

const at = (c) => `${c.https ? 'https' : 'http'}://${c.host}${c.port ? `:${c.port}` : ''}`;

async function call(c, path, { method = 'GET', body, timeout = 6000 } = {}) {
  const send = (auth) => request(at(c) + path, { method, body, timeout, raw: true, headers: { ...(body && { 'Content-Type': 'application/xml' }), ...(auth && { Authorization: auth }) } });
  let r = await send();
  if (r.status === 401) {
    const auth = digestAnswer(r.headers['www-authenticate'], { method, uri: path, user: c.user, password: c.password });
    if (auth) r = await send(auth);
  }
  if (r.status === 401) throw new UserError(REFUSED, 'password');
  if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`The camera answered ${path} with ${r.status}`), { status: r.status });
  return r.body;
}
const text = async (...args) => (await call(...args)).toString('utf8');

/** What each of the camera's two pictures looks like: { 101: 'H.265', 102: 'H.264' } */
async function formats(c) {
  const list = (await text(c, '/ISAPI/Streaming/channels')).split(/<StreamingChannel(?=[\s>])/).slice(1);
  return Object.fromEntries(list.map((x) => [xmlValue(x, 'id'), xmlValue(x, 'videoCodecType')]));
}
const playable = (format) => /^H\.264/i.test(format ?? '');

async function useH264(c, id) {
  const path = `/ISAPI/Streaming/channels/${id}`;
  try {
    const now = await text(c, path);
    await call(c, path, { method: 'PUT', body: now.replace(/<videoCodecType>[^<]*</, '<videoCodecType>H.264<') });
  } catch (e) {
    if (e.code === 'password') throw e;
    throw new UserError('The camera didn’t let the app change its video format. Connect as admin, or leave it as it is and change it on the camera’s own web page.');
  }
}

// What the camera calls the things it notices, and what they're called here.
const EVENTS = { vmd: 'motion', pir: 'motion', linedetection: 'line', fielddetection: 'area', regionentrance: 'area', regionexiting: 'area', shelteralarm: 'tamper', tamperdetection: 'tamper', facedetection: 'person' };
const TARGETS = { human: 'person', vehicle: 'vehicle', animal: 'animal', pet: 'animal' };
const MOTION = '/ISAPI/System/Video/inputs/channels/1/motionDetection';
const TELL = /<notificationMethod>center</i;

/** What the camera is set up to tell: { list, detects, tells }. Whatever it won't say counts as fine. */
async function eventSetup(c) {
  const soft = (path) => text(c, path).catch((e) => { if (e.code === 'password') throw e; return ''; });
  const [triggers, motion] = [await soft('/ISAPI/Event/triggers'), await soft(MOTION)];
  const all = triggers.split(/<EventTrigger(?=[\s>])/).slice(1).map((x) => ({ id: xmlValue(x, 'id'), what: EVENTS[xmlValue(x, 'eventType')?.toLowerCase()], tells: TELL.test(x) }));
  const own = all.filter((t) => t.what && !/-(?!1$)\d+$/.test(t.id ?? '')); // only the first camera of a recorder
  const list = new Set(own.filter((t) => t.tells).map((t) => t.what));
  if (!all.length) list.add('motion');
  if (list.has('motion') && /<targetType/.test(motion)) { list.add('person'); list.add('vehicle'); }
  return { list: [...list], detects: xmlValue(motion, 'enabled') !== 'false', tells: !own.some((t) => t.what === 'motion') || list.has('motion') };
}

async function reportMotion(c, { detects, tells }) {
  try {
    if (!detects) await call(c, MOTION, { method: 'PUT', body: (await text(c, MOTION)).replace(/<enabled>false</, '<enabled>true<') });
    if (!tells) {
      const path = '/ISAPI/Event/triggers/VMD-1/notifications';
      const now = await text(c, path);
      const add = '<EventTriggerNotification><id>center</id><notificationMethod>center</notificationMethod><notificationRecurrence>beginning</notificationRecurrence></EventTriggerNotification>';
      const body = /<\/EventTriggerNotificationList>/.test(now) ? now.replace('</EventTriggerNotificationList>', `${add}</EventTriggerNotificationList>`) : now.replace(/<EventTriggerNotificationList([^>]*)\/>/, `<EventTriggerNotificationList$1>${add}</EventTriggerNotificationList>`);
      await call(c, path, { method: 'PUT', body });
    }
  } catch (e) {
    if (e.code === 'password') throw e;
    throw new UserError('The camera didn’t let the app switch on motion detection. Connect as admin, or leave it off and switch it on yourself on the camera’s own web page.');
  }
}

/** Keeps one connection open over which the camera tells what it notices. `opened` rejects with a `status` if it won't. */
function listen(c, onAlert) {
  const path = '/ISAPI/Event/notification/alertStream';
  let req;
  let closed = false;
  let finish;
  const done = new Promise((resolve) => { finish = resolve; });
  const open = (auth) => new Promise((resolve, reject) => {
    req = (c.https ? https : http).request(at(c) + path, { agent: false, rejectUnauthorized: false, headers: auth ? { Authorization: auth } : {} }, resolve);
    // It gives a sign of life every so often, so a long silence means the connection is gone.
    req.setTimeout(90_000, () => req.destroy(new Error('The camera went quiet')));
    req.on('error', (e) => { reject(e); finish(); });
    req.end();
  });
  const opened = (async () => {
    let res = await open();
    if (res.statusCode === 401) {
      res.resume();
      const auth = digestAnswer(res.headers['www-authenticate'], { method: 'GET', uri: path, user: c.user, password: c.password });
      if (auth && !closed) res = await open(auth);
    }
    if (res.statusCode !== 200) { req.destroy(); throw Object.assign(new Error(`No events, the camera answered with ${res.statusCode}`), { status: res.statusCode }); }
    let left = '';
    res.setEncoding('utf8');
    res.on('data', (d) => {
      left += d;
      for (;;) {
        const m = /<EventNotificationAlert[\s\S]*?<\/EventNotificationAlert>/.exec(left);
        if (!m) break;
        left = left.slice(m.index + m[0].length);
        onAlert(m[0]);
      }
      if (left.length > 200_000) left = left.slice(-20_000); // pictures some cameras send along
    });
    res.on('error', () => {});
    res.on('close', finish);
  })();
  return { opened, done, close() { closed = true; req?.destroy(); } };
}

export default {
  type: 'hikvision', name: 'Hikvision', category: 'cameras', ports: [80],
  blurb: 'Live pictures from Hikvision security cameras, and automations when they see something.',
  note: 'The camera needs a password and a place on your home network first. Set that up with Hikvision’s SADP or Hik-Connect.',
  fields: [
    { key: 'host', label: 'Camera address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', placeholder: 'admin', help: 'The one for the camera’s own web page. Leave it empty if it’s admin.' },
    { key: 'password', label: 'Password', type: 'password', required: true },
  ],

  async probe({ host, port }) {
    const r = await request(`http://${host}:${port}/ISAPI/System/deviceInfo`, { timeout: 1500, raw: true });
    const about = String(r.headers['www-authenticate'] ?? '') + r.body.toString('utf8');
    return r.status === 401 && /hikvision|realm="(?:IP Camera|DS-)/i.test(about) ? { uid: '', name: 'Hikvision camera', config: { host }, ask: ['password'] } : null;
  },

  async setup(input) {
    let c = { host: input.host, port: input.port, https: input.https, user: input.user || 'admin', password: input.password };
    let about;
    try { about = await text(c, '/ISAPI/System/deviceInfo'); } catch (e) {
      if (e.code === 'password' || (e.status && ![301, 302, 307, 308].includes(e.status))) throw e.status ? new UserError('Something answered at that address, but not like a Hikvision camera.') : e;
      c = { ...c, https: !c.https }; // some cameras only do the one, some only the other
      about = await text(c, '/ISAPI/System/deviceInfo');
    }
    const model = xmlValue(about, 'model');
    if (!model) throw new UserError('Something answered at that address, but not like a Hikvision camera.');
    const access = await text(c, '/ISAPI/Security/adminAccesses').catch(() => '');
    const rtsp = /<protocol>RTSP<\/protocol>[\s\S]*?<portNo>(\d+)</i.exec(access)?.[1];
    let have = await formats(c).catch((e) => { if (e.code === 'password') throw e; return {}; });
    const [small, large] = [have[SMALL], have[LARGE]].map((f) => !f || playable(f));
    const events = await eventSetup(c);
    const quiet = !events.detects || !events.tells;
    const ask = [];
    if ((!small || !large) && !input.video) {
      ask.push({ title: 'How should the camera send its video?', text: `Now it sends ${[...new Set([!small && have[SMALL], !large && have[LARGE]].filter(Boolean))].join(' and ')}${small ? ' for its large picture' : ''}, which many phones and browsers can’t play.`, field: { key: 'video', label: 'Video format', type: 'choice', required: true, value: small ? 'leave' : 'small', options: [
        ...(small ? [] : [{ value: 'small', name: 'Change the small picture to H.264 (recommended)' }]),
        ...(large ? [] : [{ value: 'both', name: small ? 'Change the large picture to H.264' : 'Change both to H.264, for a sharper picture' }]),
        { value: 'leave', name: small ? 'Leave it, and show the small picture' : 'Leave it, and show one picture a second' }],
      help: large ? 'This changes the camera’s own setting.' : 'This changes the camera’s own setting. A large picture in H.264 can take up twice the space in recordings.' } });
    }
    if (quiet && !input.report) {
      ask.push({ title: 'Should the camera report movement?', text: 'Automations can react to movement, but the camera isn’t set to report it.', field: { key: 'report', label: 'Motion detection', type: 'choice', required: true, value: 'yes', options: [
        { value: 'yes', name: 'Switch it on (recommended)' }, { value: 'leave', name: 'Leave it as it is' }],
      help: 'This changes the camera’s own setting.' } });
    }
    if (ask.length) return { ask: { title: ask.length > 1 ? 'Two settings on the camera' : ask[0].title, text: ask.map((a) => a.text).join(' '), fields: ask.map((a) => a.field) } };
    if (quiet && input.report === 'yes') await reportMotion(c, events);
    if (['small', 'both'].includes(input.video) && !small) await useH264(c, SMALL);
    if (input.video === 'both' && !large) await useH264(c, LARGE);
    if (input.video && input.video !== 'leave') have = await formats(c);
    const named = xmlValue(about, 'deviceName');
    const name = named && !/^(ip (dome|camera|cam)|network camera|hikvision)$/i.test(named) ? named : 'Camera';
    return { uid: xmlValue(about, 'serialNumber') ?? '', name, config: { ...c, name, model, rtsp: Number(rtsp) || 554, video: input.video, report: input.report, formats: have } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const careful = guard.run;
    const seen = sightings(ctx);
    let deaf = ''; // why the camera doesn't tell what it sees, if we know
    const video = (id) => videoFeed({ host: config.host, port: config.rtsp, path: `/Streaming/Channels/${id}`, user: config.user, password: config.password });
    const feeds = { small: video(SMALL), sharp: video(LARGE), stills: stillsFeed(() => careful(() => call(config, `/ISAPI/Streaming/channels/${SMALL}/picture`, { timeout: 8000 }).catch((e) => {
      if (!e.status) throw e;
      return call(config, `/ISAPI/Streaming/channels/${LARGE}/picture`, { timeout: 8000 }); // some only take pictures from the large one
    }))) };
    const show = () => {
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: `Hikvision ${config.model}`, meta: {
        video: !config.formats?.[SMALL] || playable(config.formats[SMALL]), sharp: playable(config.formats?.[LARGE]), ...(deaf && { deaf }) } }]);
    };
    show();

    const onAlert = (xml) => {
      const what = EVENTS[xmlValue(xml, 'eventType')?.toLowerCase()];
      if (!what || !['1', undefined].includes(xmlValue(xml, 'channelID') ?? xmlValue(xml, 'dynChannelID'))) return;
      const on = (xmlValue(xml, 'eventState') ?? 'active') === 'active';
      const target = TARGETS[(xmlValue(xml, 'targetType') ?? xmlValue(xml, 'detectionTarget'))?.toLowerCase()];
      // It repeats itself for as long as something is there, and doesn't always say when it's over.
      seen.report('main', what, on, { brief: true });
      if (on && target) seen.report('main', target, true, { brief: true });
    };
    let line = null;
    let timer;
    let closed = false;
    async function follow() {
      let wait = 5000;
      try {
        const { list } = await careful(() => eventSetup(config));
        if (closed) return;
        line = listen(config, onAlert);
        await line.opened;
        if (deaf) { deaf = ''; show(); }
        seen.offers('main', list);
        await line.done;
      } catch (e) {
        ctx.log('no events from the camera:', e.message);
        wait = 30_000;
        if ([401, 403, 404].includes(e.status)) { // the password itself is fine, or we wouldn't have come this far
          wait = 30 * 60_000;
          if (!deaf) { deaf = e.status === 404 ? 'This camera can’t tell the app about movement.' : 'The camera doesn’t let this user hear about movement. On its web page, give the user “Remote: Notify Surveillance Center”.'; show(); }
        }
      }
      seen.clear();
      if (!closed) timer = setTimeout(follow, wait);
    }
    let following = false;
    let round = 0;
    const poll = poller(ctx, () => careful(async () => {
      // Someone may have changed the video format on the camera's own page.
      const now = await formats(config).catch((e) => { if (e.status === 403) return config.formats; throw e; });
      if (JSON.stringify(now) !== JSON.stringify(config.formats)) { ctx.saveConfig({ formats: now }); show(); }
      if (!following && !closed) { following = true; follow(); }
      round += 1;
      if (round % 5 === 0 && !deaf) seen.offers('main', (await eventSetup(config)).list);
    }), { every: 60_000 });
    return {
      async command() {},
      watch: (nativeId, quality, viewer) => guard.watch(feeds[quality], viewer),
      close() { closed = true; clearTimeout(timer); line?.close(); seen.close(); poll.close(); for (const f of Object.values(feeds)) f.close(); },
    };
  },
};
