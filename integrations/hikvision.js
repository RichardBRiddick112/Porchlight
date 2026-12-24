/*
Hikvision cameras
Version 1.0.0

For Hikvision network cameras, such as the DS-2CD1347G2-LUF. Shows the live picture in the app, on its own page and as an activity.

## How to connect
1. If the camera is new, set it up first with Hikvision’s SADP program or the Hik-Connect app, so it has a password and is on your home network.
2. Type the camera’s address. SADP, Hik-Connect and your router’s list of devices show it. It looks like 192.168.1.64.
3. Type the name and password you use on the camera’s own web page. The name is usually admin. The verification code of Hik-Connect is something else.
4. Choose Connect. If the camera sends video that many phones and browsers can’t play, the app offers to change that.

## A security camera activity
1. Give the camera a room, such as Front yard.
2. Choose “Make a camera activity” right after connecting. You can also do it later in Settings, Media zones: add an activity to a room and pick the camera.
3. Its button is in the bar at the bottom, and opens the live picture. Give the activity the same name in several rooms, and that one button asks which one you want to see.

## Good to know
- It’s safest to make a separate user for this app on the camera’s web page, under Configuration, System, User Management. Give it “Remote: Live View”. To let the app change the video format, use admin while connecting, or change it yourself: under Video/Audio, set the Video Encoding of the Sub-stream to H.264.
- A camera sends two pictures. The app shows the smaller one, the Sub-stream, because it starts fast and works well on a phone. The Sharp button shows the large one, if that’s H.264 too.
- If the video can’t be played, the app shows about one picture a second instead.
- A Hikvision camera locks itself for a while after a few wrong passwords. The app stops trying after one, so correct it under Configuration.
- There’s no sound, and this app doesn’t record. The camera, its memory card or a recorder keeps doing that.
- The video doesn’t leave your home. If you open the app from outside through a VPN, it uses your home’s upload speed.
- Give the camera a fixed address in your router, so it stays reachable.
- This was tested against a simulated camera, not a real one.

## Version history
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { digestAnswer } from '../server/lib/digest.js';
import { request, xmlValue } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const REFUSED = 'The camera refused the name or password. Check both, and wait half an hour if it was wrong a few times, because then the camera locks itself.';
const TRY_AGAIN = 30 * 60_000; // each try with a wrong password counts, and too many lock everyone out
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

export default {
  type: 'hikvision', name: 'Hikvision', category: 'cameras', ports: [80],
  blurb: 'Live pictures from Hikvision security cameras.',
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
    if ((!small || !large) && !input.video) {
      return { ask: { title: 'How should the camera send its video?', text: `Now it sends ${[...new Set([!small && have[SMALL], !large && have[LARGE]].filter(Boolean))].join(' and ')}${small ? ' for its large picture' : ''}, which many phones and browsers can’t play.`, fields: [{ key: 'video', label: 'Video format', type: 'choice', required: true, value: small ? 'leave' : 'small', options: [
        ...(small ? [] : [{ value: 'small', name: 'Change the small picture to H.264 (recommended)' }]),
        ...(large ? [] : [{ value: 'both', name: small ? 'Change the large picture to H.264' : 'Change both to H.264, for a sharper picture' }]),
        { value: 'leave', name: small ? 'Leave it, and show the small picture' : 'Leave it, and show one picture a second' }],
      help: large ? 'This changes the camera’s own setting.' : 'This changes the camera’s own setting. A large picture in H.264 can take up twice the space in recordings.' }] } };
    }
    if (['small', 'both'].includes(input.video) && !small) await useH264(c, SMALL);
    if (input.video === 'both' && !large) await useH264(c, LARGE);
    if (input.video && input.video !== 'leave') have = await formats(c);
    const named = xmlValue(about, 'deviceName');
    const name = named && !/^(ip (dome|camera|cam)|network camera|hikvision)$/i.test(named) ? named : 'Camera';
    return { uid: xmlValue(about, 'serialNumber') ?? '', name, config: { ...c, name, model, rtsp: Number(rtsp) || 554, video: input.video, formats: have } };
  },

  connect(ctx) {
    const { config } = ctx;
    let refused = 0;
    /** Once the password is refused, nothing is asked any more until someone corrects it, or half an hour later. */
    const careful = async (work) => {
      if (Date.now() - refused < TRY_AGAIN) throw new UserError(REFUSED, 'password');
      try { return await work(); } catch (e) {
        if (e.code === 'password') { refused = Date.now(); const said = new UserError(REFUSED, 'password'); ctx.fail(said); throw said; }
        throw e;
      }
    };
    const video = (id) => videoFeed({ host: config.host, port: config.rtsp, path: `/Streaming/Channels/${id}`, user: config.user, password: config.password });
    const feeds = { small: video(SMALL), sharp: video(LARGE), stills: stillsFeed(() => careful(() => call(config, `/ISAPI/Streaming/channels/${SMALL}/picture`, { timeout: 8000 }).catch((e) => {
      if (!e.status) throw e;
      return call(config, `/ISAPI/Streaming/channels/${LARGE}/picture`, { timeout: 8000 }); // some only take pictures from the large one
    }))) };
    const show = () => {
      ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: `Hikvision ${config.model}`, meta: {
        video: !config.formats?.[SMALL] || playable(config.formats[SMALL]), sharp: playable(config.formats?.[LARGE]) } }]);
    };
    show();
    const poll = poller(ctx, () => careful(async () => {
      // Someone may have changed the video format on the camera's own page.
      const now = await formats(config).catch((e) => { if (e.status === 403) return config.formats; throw e; });
      if (JSON.stringify(now) !== JSON.stringify(config.formats)) { ctx.saveConfig({ formats: now }); show(); }
    }), { every: 60_000 });
    return {
      async command() {},
      watch(nativeId, quality, viewer) {
        if (Date.now() - refused < TRY_AGAIN) { viewer.end(new UserError(REFUSED, 'password')); return () => {}; }
        return feeds[quality].watch({ ...viewer, end(e) { if (e?.code === 'password') { refused = Date.now(); ctx.fail(new UserError(REFUSED, 'password')); } viewer.end(e); } });
      },
      close() { poll.close(); for (const f of Object.values(feeds)) f.close(); },
    };
  },
};
