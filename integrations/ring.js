/*
Ring doorbells and cameras
Version 1.0.1

For Ring video doorbells and cameras, through your Ring account. Shows who’s at the door, lets you talk to them, and can start automations when someone rings. Ring has no way to do this inside your home, so it needs the internet, and the picture goes through Ring’s computers.

## How to connect
1. It’s best to make a separate Ring account for this app: in the Ring app, go to Menu, Settings, Users, and add a shared user with an email address of your own. Your own account works too.
2. Type the email address and password of that account here, and choose Connect.
3. Ring sends a code by text message or email, or your authenticator app has it. Type it, and choose Connect again.
4. The password only goes to Ring, and isn’t saved. The app keeps the key that Ring gives it.

## Talk at the door
1. Open the Entry activity, or the doorbell itself, and wait for the live picture. Then choose Talk. Your browser asks if it may use the microphone. Choose Allow.
2. Browsers only allow the microphone on a secure address. If you’re not on it yet, the app shows how to get there.

## Good to know
- Give the doorbell a room, and its Entry button is in the bar at the bottom by itself. The picture comes up by itself when someone rings.
- Every time someone looks at the live picture, a battery doorbell uses some of its battery. So it only starts when you open the doorbell, and stops after ten minutes. In small pictures you see the last photo instead.
- The photo needs a Ring plan with Snapshot Capture. Live video, talking and the bell work without a plan.
- The first message from Ring can take a minute after connecting. If the bell never comes through, check that your router or ad blocker lets mtalk.google.com and port 5228 through.
- With end-to-end encryption switched on in the Ring app, no other app gets the picture. Switch it off for this doorbell to use it here.
- Ring doesn’t support other apps officially, so this may stop working when Ring changes something.
- Ring Alarm, the Chime and the Intercom aren’t part of this yet.
- This was tested against a simulated Ring account, not a real one.

## Version history
- 1.0.1 (2026-12-29): Entry is there by itself once the doorbell has a room.
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { sightings } from '../server/lib/camera-events.js';
import { stillsFeed } from '../server/lib/camera-feed.js';
import { poller } from '../server/lib/poll.js';
import { openMessages, readMessage, RingAccount, signIn } from '../server/lib/ring.js';

const PHOTO_LASTS = 30_000;
const SESSION_LASTS = 12 * 60 * 60_000;

// People who are asked for a code: email address -> what Ring knows this app by.
const asking = new Map();

export default {
  type: 'ring', name: 'Ring', category: 'cameras',
  blurb: 'Doorbells and cameras: see who’s there, talk, and react when someone rings.',
  note: 'Sign in with your Ring account. The password only goes to Ring, and isn’t saved.',
  fields: [
    { key: 'email', label: 'Ring email address', type: 'email', required: true },
    { key: 'password', label: 'Ring password', type: 'password', required: true },
  ],

  async setup({ email, password, pin }) {
    const who = email.toLowerCase();
    const code = String(pin ?? '').replace(/\s/g, '');
    const got = await signIn({ email, password, code, hid: asking.get(who) });
    if (!got.tokens) {
      asking.set(who, got.hid);
      return { ask: { title: 'Type the code from Ring', text: `${got.wrong ? 'That code wasn’t right. ' : ''}${got.question}`, fields: [{ key: 'pin', label: 'Code', type: 'code', required: true }] } };
    }
    asking.delete(who);
    const saved = { ...got.tokens };
    const cameras = await new RingAccount(saved, () => {}).cameras();
    if (!cameras.length) throw new UserError('That worked, but there are no doorbells or cameras in this Ring account. Add them in the Ring app, or share them with this account.');
    return { uid: `ring-${who}`, name: 'Ring', config: { email, ...saved } };
  },

  connect(ctx) {
    const { config } = ctx;
    const account = new RingAccount({ hid: config.hid, token: config.token, access: config.access, until: config.until }, (tokens) => ctx.saveConfig(tokens));
    const seen = sightings(ctx);
    const photos = new Map(); // id -> { feed, at, bytes }
    let known = [];
    let messages = null;
    let phone = '';
    let told = ''; // the cameras Ring tells about
    let session = 0;
    let closed = false;

    const show = () => {
      ctx.setDevices(known.map((c) => ({ nativeId: c.id, name: c.name, kind: 'camera', caps: [], model: 'Ring', meta: { video: false, sharp: false, live: true, talk: true, ...(c.bell && { doorbell: true }) } })));
      for (const c of known) { ctx.setOnline(c.id, c.online); seen.offers(c.id, [...(c.bell ? ['visitor'] : []), 'motion', 'person']); }
    };
    async function follow() {
      const ids = known.map((c) => c.id);
      if (!phone || told === ids.join() || closed) return;
      await account.follow(phone, ids);
      told = ids.join();
    }
    const poll = poller(ctx, async () => {
      if (Date.now() - session > SESSION_LASTS) { await account.session(); session = Date.now(); told = ''; }
      known = await account.cameras();
      if (closed) return;
      show();
      messages ??= openMessages({
        credentials: config.phone,
        onCredentials: (credentials) => ctx.saveConfig({ phone: credentials }),
        onPhone(token) { phone = token; told = ''; follow().catch((e) => ctx.log('Ring won’t tell about the bell yet:', e.message)); },
        onMessage(data) {
          const news = readMessage(data);
          if (!news || !known.some((c) => c.id === news.id)) return;
          seen.report(news.id, news.ring ? 'visitor' : 'motion', true, { brief: true });
          if (news.person) seen.report(news.id, 'person', true, { brief: true });
        },
        onTrouble: (e) => ctx.log('no messages from Ring:', e.message),
      });
      await follow().catch((e) => ctx.log('Ring won’t tell about the bell yet:', e.message));
    }, { every: 5 * 60_000 });

    async function photo(id) {
      const mine = photos.get(id);
      if (!mine.bytes || Date.now() - mine.at > PHOTO_LASTS) {
        try { mine.bytes = await account.photo(id); } catch (e) { if (!mine.bytes) throw e.code ? e : new UserError('Open it to see it live.'); }
        mine.at = Date.now();
      }
      return mine.bytes;
    }
    return {
      async command() {},
      watch(nativeId, quality, viewer) {
        if (!photos.has(nativeId)) photos.set(nativeId, { at: 0, bytes: null, feed: stillsFeed(() => photo(nativeId)) });
        return photos.get(nativeId).feed.watch(viewer);
      },
      async live(nativeId, sdp) {
        if (known.find((c) => c.id === nativeId)?.off) throw new UserError('Live view is switched off for this camera in the Ring app, maybe by its mode. Switch it on there first.');
        try { return await account.live(nativeId, sdp); } catch (e) {
          if (e instanceof UserError) throw e;
          ctx.log(e.message);
          throw new UserError('Ring didn’t start the live picture. Check that it works in the Ring app, then try again.');
        }
      },
      // Each key works once, so a renewal that's under way has to finish before anyone uses the old one.
      async close() { closed = true; poll.close(); messages?.close(); seen.close(); for (const p of photos.values()) p.feed.close(); await account.renewing?.catch(() => {}); },
    };
  },
};
