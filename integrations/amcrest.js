/*
Amcrest and Dahua doorbells
Version 1.0.2

For Amcrest video doorbells, such as the AD110 and AD410, and Dahua doorbells and door stations, such as the DB6I and VTO2202F. Ordinary Amcrest and Dahua cameras work too. Everything stays inside your home.

## How to connect
1. Set the doorbell up with the Amcrest Smart Home app, or Dahua’s DMSS app, so it’s on your home network.
2. Type its address. The app shows it under Device Settings, Device Information or Network, and so does your router. It looks like 192.168.1.64.
3. The name is admin. The password is the one you chose for the doorbell itself while setting it up, not the one of your Amcrest or DMSS account.

## Talk at the door
1. Open the Entry activity, or the doorbell itself, and choose Talk. Your browser asks if it may use the microphone. Choose Allow.
2. Browsers only allow the microphone on a secure address. If you’re not on it yet, the app shows how to get there.
3. If you can’t hear the door, the doorbell sends its sound as AAC, which this app can’t play. On its web page, or with Amcrest’s or Dahua’s ConfigTool, set the Audio Encode to G.711Mu.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- Dahua door stations (VTO) can open the door, and get a lock here. It closes by itself, so the app shows it as locked again after five seconds.
- To open the door from the Entry page, choose Edit there, then Add, and pick a lock under “Open this door”.
- Automations can react to the bell, but for safety they can’t open the door.
- If you only see one picture a second, the doorbell sends H.265, which many phones can’t play. Set the Sub Stream to H.264.
- Telling people and vehicles apart depends on the model. You can pick those in automations after the doorbell saw one for the first time.
- These lock themselves for a while after a few wrong passwords. The app stops trying after one, so correct it under Configuration.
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

const REFUSED = 'The doorbell refused the name or password. The name is admin, and the password is the one of the doorbell itself. Wait half an hour if it was wrong a few times, because then it locks itself.';
const OPEN_FOR = 5000;
const CALL_LASTS = 90_000; // a call nobody answers is reported again when it's over

const at = (c) => `${c.https ? 'https' : 'http'}://${c.host}${c.port ? `:${c.port}` : ''}/cgi-bin/`;

async function call(c, path, { timeout = 6000 } = {}) {
  const url = at(c) + path;
  let r = await request(url, { raw: true, timeout });
  if (r.status === 401) {
    const auth = digestAnswer(r.headers['www-authenticate'], { method: 'GET', uri: url.slice(url.indexOf('/cgi-bin')), user: c.user, password: c.password });
    if (auth) r = await request(url, { raw: true, timeout, headers: { Authorization: auth } });
  }
  if (r.status === 401) throw new UserError(REFUSED, 'password');
  if (r.status !== 200) throw Object.assign(new Error(`The doorbell answered ${path} with ${r.status}`), { status: r.status });
  return r.body;
}
/** The answer "name=Front door" as just its value. */
const value = async (c, path) => (await call(c, path)).toString('utf8').trim().replace(/^[^=]*=/, '');

const IS_DOORBELL = /^(AD\d|DB\d|DHI-(VTO|DB)|VTO)|doorbell/i;
const IS_STATION = /VTO/i;

/** Which of its two pictures a browser can play: { small, large } with a number each, or null. */
async function pictures(c) {
  const text = (await call(c, 'configManager.cgi?action=getConfig&name=Encode').catch((e) => { if (!e.status) throw e; return ''; })).toString('utf8');
  const format = (which) => new RegExp(`Encode\\[0\\]\\.${which}\\[0\\]\\.Video\\.Compression=(\\S+)`).exec(text)?.[1];
  const plays = (f) => !f || /^H\.264/i.test(f); // without an answer, trying is the best that can be done
  const [main, extra] = [plays(format('MainFormat')), plays(format('ExtraFormat'))];
  return { small: extra ? 1 : main ? 0 : null, large: main && extra ? 0 : null };
}

/** What an event means here: a list of [what, is it there now, is it over by itself]. */
function meaning({ code, action, data }) {
  const on = action !== 'Stop';
  const about = data?.Object?.ObjectType ?? data?.Objects?.[0]?.ObjectType;
  const who = on && { Human: 'person', Vehicle: 'vehicle' }[about];
  const also = who ? [[who, true, true]] : [];
  if (code === 'VideoMotion' || code === 'AlarmLocal') return [['motion', on, false]]; // the second is the AD110's own sensor
  if (code === 'SmartMotionHuman') return [['person', on, false]];
  if (code === 'SmartMotionVehicle') return [['vehicle', on, false]];
  if (code === 'CrossLineDetection') return on ? [['line', true, true], ...also] : [];
  if (code === 'CrossRegionDetection') return on ? [['area', true, true], ...also] : [];
  if (code === 'VideoBlind') return [['tamper', on, false]];
  return [];
}
/** Someone pressed the button. Every model says it in its own way, and some in more than one. */
const isPress = ({ code, action, data }) => (action !== 'Stop' && ['Invite', 'CallNoAnswered', 'PhoneCallDetect'].includes(code))
  || (code === '_DoTalkAction_' && data?.Action === 'Invite')
  || (code === 'BackKeyLight' && [1, 2].includes(Number(data?.State)));

/** Cuts what the doorbell keeps sending into events. */
function eventReader(onEvent) {
  let left = Buffer.alloc(0);
  return (bytes) => {
    left = Buffer.concat([left, bytes]);
    for (;;) {
      const m = /Content-Length:\s*(\d+)\r?\n\r?\n/i.exec(left.toString('latin1'));
      const start = m ? m.index + m[0].length : 0;
      if (!m || left.length < start + Number(m[1])) break;
      const text = left.subarray(start, start + Number(m[1])).toString('utf8');
      left = left.subarray(start + Number(m[1]));
      const [, code, action, , more] = /^Code=([^;]+);action=([^;]+);index=(\d+)(?:;data=([\s\S]*))?/.exec(text.trim()) ?? [];
      if (!code) continue; // a sign of life
      let data;
      try { data = JSON.parse(more); } catch { /* it has nothing more to say */ }
      onEvent({ code, action, data });
    }
    if (left.length > 200_000) left = Buffer.alloc(0);
  };
}

export default {
  type: 'amcrest', name: 'Amcrest and Dahua', category: 'cameras', ports: [80, 443],
  blurb: 'Doorbells and cameras: see who’s there, talk, and react when someone rings.',
  note: 'Set it up with its own app first. You need the password of the doorbell itself, which you chose there.',
  fields: [
    { key: 'host', label: 'Address', type: 'address', required: true, placeholder: '192.168.1.64' },
    { key: 'user', label: 'User name', type: 'text', placeholder: 'admin', help: 'Leave it empty if it’s admin.' },
    { key: 'password', label: 'Password', type: 'password', required: true, help: 'The one of the doorbell itself, not of your account.' },
  ],

  async probe({ host, port }) {
    const r = await request(`${port === 443 ? 'https' : 'http'}://${host}:${port}/cgi-bin/magicBox.cgi?action=getDeviceType`, { raw: true, timeout: 1500 });
    const serial = /realm="(?:Login to )([^"]+)"/i.exec(String(r.headers['www-authenticate'] ?? ''))?.[1];
    return r.status === 401 && serial ? { uid: '', name: 'Amcrest or Dahua camera', config: { host }, ask: ['password'] } : null;
  },

  async setup(input) {
    let c = { host: input.host, port: input.port, https: input.https, user: input.user || 'admin', password: input.password };
    let model;
    try { model = await value(c, 'magicBox.cgi?action=getDeviceType'); } catch (e) {
      if (e.code === 'password') throw e;
      c = { ...c, https: !c.https }; // some only do the one, some only the other
      try { model = await value(c, 'magicBox.cgi?action=getDeviceType'); } catch (again) {
        if (again.code === 'password') throw again;
        throw e.status || again.status ? new UserError('Something answered at that address, but not like an Amcrest or Dahua doorbell.') : e;
      }
    }
    const uid = await value(c, 'magicBox.cgi?action=getSerialNo').catch(() => '');
    const doorbell = IS_DOORBELL.test(model);
    const named = await value(c, 'magicBox.cgi?action=getMachineName').catch(() => '');
    const name = /^[^\d][\w ’'-]{2,30}$/.test(named) && !uid.includes(named) && !/^(amcrest|dahua|ipc|vto|ad\d)/i.test(named) ? named : doorbell ? 'Front door' : 'Camera';
    return { uid, name, config: { ...c, rtsp: input.rtsp, name, model, doorbell, opens: IS_STATION.test(model), pictures: await pictures(c) } };
  },

  connect(ctx) {
    const { config } = ctx;
    const guard = passwordGuard(ctx, REFUSED);
    const seen = sightings(ctx);
    const show = () => ctx.setDevices([
      { nativeId: 'main', name: config.name, kind: 'camera', caps: [], model: config.model, meta: { video: config.pictures.small !== null, sharp: config.pictures.large !== null, ...(config.doorbell && { doorbell: true, talk: true }) } },
      ...(config.opens ? [{ nativeId: 'lock', name: `${config.name} lock`, kind: 'lock', caps: ['locked'], model: config.model }] : []),
    ]);
    show();
    if (config.opens) ctx.setState('lock', { locked: true });

    const stream = { host: config.host, port: config.rtsp, user: config.user, password: config.password };
    const path = (subtype) => `/cam/realmonitor?channel=1&subtype=${subtype}`;
    const feeds = {
      small: videoFeed({ ...stream, path: path(config.pictures.small ?? 1) }),
      sharp: videoFeed({ ...stream, path: path(0) }),
      stills: stillsFeed(() => guard.run(() => call(config, 'snapshot.cgi', { timeout: 8000 }))),
    };

    let rang = 0;
    function onEvent(event) {
      if (isPress(event)) {
        if (event.code === 'CallNoAnswered' && Date.now() - rang < CALL_LASTS) return;
        rang = Date.now();
        if (!config.doorbell) { ctx.saveConfig({ doorbell: true }); show(); } // a model this file doesn't know yet
        seen.report('main', 'visitor', true, { brief: true });
        return;
      }
      for (const [what, on, brief] of meaning(event)) seen.report('main', what, on, { brief });
    }
    let follow = null;
    const listen = () => keepOpen(() => guard.run(async () => {
      const line = openStream(`${at(config)}eventManager.cgi?action=attach&codes=[All]&heartbeat=5`, { user: config.user, password: config.password, quiet: 60_000, onData: eventReader(onEvent) });
      try { await line.opened; } catch (e) { throw e.status === 401 ? new UserError(REFUSED, 'password') : e; }
      seen.offers('main', [...(config.doorbell ? ['visitor'] : []), 'motion']);
      return line;
    }), { onEnd: () => seen.clear(), onFail: (e) => ctx.log('no news from the doorbell:', e.message) });

    let closed = false;
    const poll = poller(ctx, () => guard.run(async () => {
      const now = await pictures(config); // someone may have changed them
      if (JSON.stringify(now) !== JSON.stringify(config.pictures)) { ctx.saveConfig({ pictures: now }); show(); }
      if (!closed) follow ??= listen();
    }), { every: 60_000 });

    const sound = doorTalk(ctx, (onSound) => openRtsp({ ...stream, path: `${path(0)}&unicast=true&proto=Onvif`, onSound }), { refused: REFUSED, none: 'This doorbell doesn’t offer its speaker to other apps.' });
    let timer;
    return {
      async command(nativeId, { locked }) {
        if (nativeId !== 'lock' || locked === undefined) throw new UserError('This doorbell can’t do that.');
        if (locked) return; // it closes by itself
        await guard.run(() => call(config, 'accessControl.cgi?action=openDoor&channel=1&UserID=101&Type=Remote'));
        ctx.setState('lock', { locked: false });
        clearTimeout(timer);
        timer = setTimeout(() => ctx.setState('lock', { locked: true }), OPEN_FOR);
      },
      watch: (nativeId, quality, viewer) => guard.watch(feeds[quality], viewer),
      talk: sound.talk,
      close() { closed = true; clearTimeout(timer); poll.close(); follow?.close(); sound.close(); seen.close(); for (const f of Object.values(feeds)) f.close(); },
    };
  },
};
