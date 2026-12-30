/*
Eufy Security doorbells and cameras
Version 1.0.1

For Eufy video doorbells and cameras, with or without a HomeBase. Shows who’s at the door, and can start automations when someone rings. Eufy has no official way in, so this uses an add-on made by volunteers, which runs next to the app.

## How to connect
1. Go to Settings, Add-ons, and install Eufy Security. Come back here when it’s running.
2. Make a second Eufy account for this app, and share your doorbell with it as an admin. In the Eufy app, that’s in the menu under Home Management (Guests in older versions). With only one account, your phone and this app can sign each other out.
3. Type the email address and password of that second account here, and the country it was made in as two letters, such as US or GB.
4. Eufy may show a picture with letters, or send a code by email. Type it, and choose Connect again. It can ask twice.
5. The password goes to the add-on on this computer, which keeps it because Eufy asks for it again now and then. The app itself doesn’t save it.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- Every time someone looks at the live picture, a battery doorbell uses some of its battery. So it only starts when you open the doorbell, and stops after ten minutes. In small pictures you see the photo of the last time something happened.
- The live picture can take up to ten seconds to start, because the doorbell sleeps in between.
- If you only get photos, the doorbell sends its video as H.265, which most browsers can’t play. In the Eufy app, set the video format (Streaming or Video Encoding) to H.264, or “Best compatibility”, if your model has it. Then open Configuration here and connect again.
- Talking and hearing the door aren’t part of this yet. Use the Eufy app for that.
- The bell comes in over the internet, through Google’s line for phone messages. If it never does, check that your router or ad blocker lets mtalk.google.com and port 5228 through.
- One Eufy account works at a time.
- Locks and alarm sensors aren’t part of this yet.
- Eufy doesn’t support other apps, so this may stop working when they change something. An update of the add-on usually solves that.
- This was tested against a simulated add-on, not a real doorbell.

## Version history
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { sightings } from '../server/lib/camera-events.js';
import { stillsFeed, videoFeed } from '../server/lib/camera-feed.js';
import { openEufy, piecesOf, signIn, signOut } from '../server/lib/eufy.js';
import { keepOpen } from '../server/lib/http-stream.js';

const WAKING = 20_000;
const SHORTEST = 5000; // a picture that stops sooner than this didn't work
const SEES = { rings: 'visitor', 'motion detected': 'motion', 'person detected': 'person', 'stranger person detected': 'person', 'pet detected': 'animal', 'dog detected': 'animal', 'vehicle detected': 'vehicle' };
const HAS = { ringing: 'visitor', motionDetected: 'motion', personDetected: 'person', petDetected: 'animal', dogDetected: 'animal', vehicleDetected: 'vehicle' };
const NO_PHOTO = 'No photo yet. There’s one after the next time something happens.';
const AGAIN = 'Eufy wants you to sign in again. Open Configuration, type the password, and choose Save.';

let asking = null; // what Eufy asked last: the add-on has one account, so there's never more than one question

const photoOf = (picture) => (picture?.data?.data?.length ? Buffer.from(picture.data.data) : null);

export default {
  type: 'eufy', name: 'Eufy Security', category: 'cameras',
  blurb: 'Doorbells and cameras: see who’s there, and react when someone rings.',
  note: 'This needs the Eufy add-on. Install it first, under Settings, Add-ons. Use a second Eufy account that your doorbell is shared with.',
  fields: [
    { key: 'email', label: 'Eufy email address', type: 'email', required: true },
    { key: 'password', label: 'Eufy password', type: 'password', required: true },
    { key: 'country', label: 'Country of the account', type: 'text', required: true, placeholder: 'US', help: 'Two letters, such as US, GB or DE.' },
  ],

  async setup({ email, password, country, code, letters }) {
    const land = country.trim().toUpperCase().replace(/^UK$/, 'GB');
    if (!/^[A-Z]{2}$/.test(land)) throw new UserError('Type the country as two letters, such as US, GB or DE.');
    const who = email.toLowerCase();
    const open = asking?.who === who ? asking : null;
    const answer = open?.need === 'code' && code ? { code: code.replace(/\s/g, '') } : open?.need === 'letters' && letters ? { letters: letters.trim(), id: open.id } : undefined;
    const got = await signIn({ email, password, country: land, answer });
    if (!got.done) {
      asking = { who, need: got.need ?? 'code', id: got.id };
      return { ask: asking.need === 'code'
        ? { title: 'Type the code from Eufy', text: `${got.wrong ? 'That code wasn’t right, or it’s too old. ' : ''}Eufy sent ${answer?.code ? 'another code' : 'a code'} to ${email}. It can take a minute.${answer?.code && !got.wrong ? ' It asks twice, once for its old and once for its new computers.' : ''}`, fields: [{ key: 'code', label: 'Code', type: 'code', required: true }] }
        : { title: 'Type the letters in the picture', text: `${open?.need === 'letters' && letters ? 'That wasn’t right, so here’s a new one. ' : ''}Eufy wants to know that you’re a person.`, picture: got.picture, fields: [{ key: 'letters', label: 'Letters', type: 'text', required: true }] } };
    }
    asking = null;
    return { uid: `eufy-${who}`, name: 'Eufy Security', config: { email, country: land, photos: [] } };
  },

  forget: () => signOut(),

  connect(ctx) {
    const seen = sightings(ctx);
    const cameras = new Map(); // serial number -> { name, model, doorbell, sees }
    const photos = new Map(); // serial number -> the last photo
    const feeds = new Map(); // "serial number quality" -> its picture
    const live = new Map(); // serial number -> who gets the video
    let line = null;
    let closed = false;
    let looking = Promise.resolve();

    const show = () => {
      ctx.setDevices([...cameras].map(([id, c]) => ({ nativeId: id, name: c.name, kind: 'camera', caps: [], model: `Eufy ${c.model}`, meta: { video: !ctx.config.photos?.includes(id), sharp: false, wakes: true, talk: false, ...(c.doorbell && { doorbell: true }) } })));
      for (const [id, c] of cameras) { ctx.setOnline(id, true); seen.offers(id, c.sees); }
    };
    async function look(it) {
      const { state } = await it.ask('start_listening');
      cameras.clear();
      for (const serialNumber of state.devices) {
        const [{ commands }, { properties: p }] = await Promise.all(['device.get_commands', 'device.get_properties'].map((c) => it.ask(c, { serialNumber })));
        if (!commands.includes('start_livestream')) continue;
        cameras.set(serialNumber, { name: p.name || 'Camera', model: p.model ?? '', doorbell: p.ringing !== undefined, sees: [...new Set(Object.keys(HAS).filter((k) => p[k] !== undefined).map((k) => HAS[k]))] });
        const photo = photoOf(p.picture);
        if (photo) photos.set(serialNumber, photo);
      }
      if (closed) return;
      show();
      if (cameras.size) ctx.ok(); else ctx.fail(new UserError('There’s no doorbell or camera in this Eufy account yet. Share yours with it as an admin, in the Eufy app.'));
    }
    const lookAgain = () => { const it = line; looking = looking.then(() => (it ? look(it) : null)).catch((e) => ctx.log('couldn’t ask for the cameras:', e.message)); };

    function onEvent(e) {
      const id = e.serialNumber;
      if (e.source === 'driver') {
        if (e.event === 'connected') lookAgain();
        else if (['verify code', 'captcha request'].includes(e.event)) ctx.fail(new UserError(AGAIN, 'password'));
      } else if (e.source !== 'device') return;
      else if (['device added', 'device removed'].includes(e.event)) lookAgain();
      else if (!cameras.has(id)) return;
      else if (SEES[e.event]) seen.report(id, SEES[e.event], Boolean(e.state), { brief: true });
      else if (e.event === 'property changed' && e.name === 'picture') { const photo = photoOf(e.value); if (photo) photos.set(id, photo); }
      else if (e.event.startsWith('livestream')) live.get(id)?.(e);
    }

    const follow = keepOpen(async () => {
      const it = await openEufy(onEvent);
      line = it;
      if (closed) return it;
      if (it.state.driver.connected) await look(it).catch((e) => { it.close(); throw e; });
      return it;
    }, { onEnd() { line = null; seen.clear(); for (const tell of live.values()) tell(null); }, onFail: (e) => ctx.fail(e instanceof UserError ? e : new UserError('The Eufy add-on isn’t answering. Look under Settings, Add-ons, if it’s running.')) });

    /** The add-on stops every video after half a minute, so it's asked for more until nobody is watching. */
    function openVideo(id, onPicture) {
      const it = line;
      return new Promise((resolve, reject) => {
        let finish;
        const done = new Promise((r) => { finish = r; });
        const began = Date.now();
        let started = 0;
        let last = 0;
        let over = false;
        const stop = (e) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          live.delete(id);
          it?.ask('device.stop_livestream', { serialNumber: id }).catch(() => {});
          reject(e ?? new Error('Stopped'));
          finish();
        };
        const timer = setTimeout(() => stop(new Error('It didn’t wake up')), WAKING);
        const begin = () => { started = Date.now(); it.ask('device.start_livestream', { serialNumber: id }).catch((e) => { if (e.reason !== 'device_livestream_already_running') stop(e); }); };
        if (!it) { stop(new Error('The add-on isn’t there')); return; }
        live.set(id, (e) => {
          if (!e) stop(new Error('The add-on hung up'));
          else if (e.event === 'livestream stopped') { if (Date.now() - started < SHORTEST) stop(new Error('It stopped right away')); else setTimeout(() => { if (!over) begin(); }, 100); }
          else if (e.event === 'livestream video data') {
            if (/265|hevc/i.test(e.metadata?.videoCodec ?? '')) {
              ctx.saveConfig({ photos: [...new Set([...ctx.config.photos ?? [], id])] });
              show();
              stop(new Error('Its video is H.265'));
              return;
            }
            const parts = piecesOf(Buffer.from(e.buffer.data));
            last = Math.max(last + 1, (Date.now() - began) * 90);
            clearTimeout(timer);
            resolve({ sets: [], done, close: () => stop() });
            if (parts.length) onPicture({ time: last, key: parts.some((x) => (x[0] & 31) === 5), parts });
          }
        });
        begin();
      });
    }
    function feed(id, quality) {
      const key = `${id} ${quality}`;
      if (!feeds.has(key)) {
        feeds.set(key, quality === 'stills' ? stillsFeed(async () => { if (!photos.has(id)) throw new UserError(NO_PHOTO, 'password'); return photos.get(id); }) // that code means: don't ask again
          : videoFeed((onPicture) => openVideo(id, onPicture)));
      }
      return feeds.get(key);
    }
    return {
      async command() {},
      watch: (nativeId, quality, viewer) => feed(nativeId, quality).watch(viewer),
      close() { closed = true; for (const f of feeds.values()) f.close(); follow.close(); seen.close(); },
    };
  },
};
