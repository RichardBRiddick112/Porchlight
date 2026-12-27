// Ring's own computers: signing in, devices, live video and the messages Ring sends to phones.
// Worked out with the help of ring-client-api by Dusty Greif (MIT License), https://github.com/dgreif/ring
import { randomUUID } from 'node:crypto';
import { PushReceiver } from '@eneris/push-receiver';
import { UserError } from '../core/errors.js';
import { cloud } from './cloud.js';

const API = 'https://api.ring.com';
const LOGIN = 'https://oauth.ring.com/oauth/token';
const PHONE = 'android:com.ringapp';
const ABOUT = { api_version: 11, device_model: 'Porchlight' };
export const AGAIN = 'Ring no longer accepts this sign-in. Choose Add a device, then Ring, and sign in again. Your doorbells keep their rooms and names.';
// Which app the messages are for. It's the same for everyone with Ring's Android app.
const FIREBASE = { apiKey: 'AIzaSyCv-hdFBmmdBBJadNy-TFwB-xN_H5m3Bk8', projectId: 'ring-17770', messagingSenderId: '876313859327', appId: '1:876313859327:android:e10ec6ddb3c81f39' };

const ask = (hid, grant, code = '') => cloud('Ring', LOGIN, { json: { client_id: 'ring_official_android', scope: 'client', ...grant }, headers: { '2fa-support': 'true', '2fa-code': code, hardware_id: hid, 'User-Agent': PHONE } });
const tokensOf = (hid, t) => ({ hid, token: t.refresh_token, access: t.access_token, until: Date.now() + ((t.expires_in ?? 3600) - 60) * 1000 });

/**
 * Signs in with an email address and password. Resolves to { tokens }, or { question, hid } when Ring wants a code too.
 * @param {{ email: string, password: string, code?: string, hid?: string }} who
 */
export async function signIn({ email, password, code = '', hid = randomUUID() }) {
  const { status, body } = await ask(hid, { grant_type: 'password', username: email, password }, code);
  if (status === 200 && body?.refresh_token) return { tokens: tokensOf(hid, body) };
  const why = String(body?.error ?? '');
  if (status === 412 || (status === 400 && /^verification code/i.test(why))) {
    const how = body?.tsv_state === 'totp' ? 'Open your authenticator app and type the code for Ring.' : `Ring sent a code${body?.phone ? ` to ${String(body.phone).slice(0, 30)}` : ' by text message or email'}.`;
    return { hid, wrong: status === 400, question: how };
  }
  if (status === 429 || /too many/i.test(String(body?.error_description ?? ''))) throw new UserError('Ring got too many tries. Wait ten minutes, then try again.');
  throw new UserError('Ring doesn’t accept that email address and password. Please check them.');
}

/** Someone's account. `saved` holds the tokens, and `save` gets the new ones, because each one works only once. */
export class RingAccount {
  constructor(saved, save) { this.saved = saved; this.save = save; this.renewing = null; }

  async access() {
    if (this.saved.access && Date.now() < this.saved.until) return this.saved.access;
    this.renewing ??= (async () => {
      const { status, body } = await ask(this.saved.hid, { grant_type: 'refresh_token', refresh_token: this.saved.token });
      if (status === 200 && body?.refresh_token) { Object.assign(this.saved, tokensOf(this.saved.hid, body)); this.save({ ...this.saved }); return; }
      if (body?.error === 'invalid_grant' || status === 401) throw new UserError(AGAIN, 'refused');
      throw new Error(`Ring didn’t renew the sign-in: ${status}`);
    })().finally(() => { this.renewing = null; });
    await this.renewing;
    return this.saved.access;
  }

  async call(path, options = {}, again = true) {
    const url = path.startsWith('https:') ? path : `${API}${path}`;
    const r = await cloud('Ring', url, { ...options, headers: { Authorization: `Bearer ${await this.access()}`, hardware_id: this.saved.hid, 'User-Agent': PHONE } });
    if (r.status === 401 && again) { this.saved.until = 0; return this.call(path, options, false); }
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`Ring answered ${path.replace(/\d{4,}/g, '…')} with ${r.status}`), { status: r.status });
    return r;
  }

  /** Tells Ring that this "phone" is still here. Without it, messages stop after a day. */
  session() { return this.call('/clients_api/session', { json: { device: { hardware_id: this.saved.hid, metadata: ABOUT, os: 'android' } } }); }

  async cameras() {
    const all = (await this.call('/clients_api/ring_devices')).body ?? {};
    const bells = [...all.doorbots ?? [], ...all.authorized_doorbots ?? []].map((d) => ({ ...d, bell: true }));
    return [...bells, ...all.stickup_cams ?? [], ...(all.other ?? []).filter((d) => d.kind === 'onvif_camera')]
      .map((d) => ({ id: String(d.id), name: String(d.description || 'Ring'), bell: Boolean(d.bell) || /^(doorbell|cocoa_doorbell)/.test(d.kind), online: d.alerts?.connection !== 'offline', off: d.settings?.live_view_disabled === true }));
  }

  /** The last photo Ring has. This doesn't wake the camera up. */
  async photo(id) {
    const { bytes } = await this.call(`/clients_api/snapshots/image/${id}`);
    if (bytes[0] !== 0xff) throw new Error('Ring has no photo');
    return bytes;
  }

  /** Starts live video. Resolves to { answer, speak, end }. */
  async live(id, sdp) {
    const session = randomUUID();
    const { body } = await this.call('/integrations/v1/liveview/start', { json: { session_id: session, device_id: Number(id), sdp, protocol: 'webrtc' } });
    if (!body?.sdp) throw new Error('Ring didn’t start the video');
    return {
      answer: body.sdp,
      speak: () => this.call('/integrations/v1/liveview/options', { method: 'PATCH', json: { session_id: session, actions: ['turn_off_stealth_mode'] } }),
      end: () => this.call('/integrations/v1/liveview/end', { json: { session_id: session } }),
    };
  }

  /** Asks Ring to tell this "phone" about these cameras. */
  async follow(phone, ids) {
    await this.call('/clients_api/device', { method: 'PATCH', json: { device: { metadata: { ...ABOUT, pn_dict_version: '2.0.0', pn_service: 'fcm' }, os: 'android', push_notification_token: phone } } });
    const all = await Promise.allSettled(ids.flatMap((id) => ['subscribe', 'motions_subscribe'].map((what) => this.call(`/clients_api/doorbots/${id}/${what}`, { method: 'POST' }))));
    if (all.length && all.every((r) => r.status === 'rejected')) throw all[0].reason;
  }
}

/** What a message from Ring says: { id, ring, person }, or null when it's about something else. */
export function readMessage(data) {
  // Some numbers in it are too long for a computer to count with, so they're read as text.
  const part = (k) => { try { return JSON.parse(String(data?.[k] ?? '').replace(/([:[,]\s*)(\d{15,})(?=\s*[,}\]])/g, '$1"$2"')); } catch { return null; } };
  const category = part('android_config')?.category ?? '';
  const about = part('data');
  const id = about?.device?.id;
  const what = /live-event\.(ding|motion)$/.exec(category)?.[1];
  return id && what ? { id: String(id), ring: what === 'ding', person: about.event?.ding?.detection_type === 'human' } : null;
}

/** The line over which phones get their messages. `credentials` keep it the same "phone" after a restart. */
export function openMessages({ credentials, onCredentials, onPhone, onMessage, onTrouble }) {
  const line = new PushReceiver({ firebase: FIREBASE, credentials, debug: false });
  let closed = false;
  let timer;
  let since = Infinity;
  line.onCredentialsChanged(({ newCredentials }) => onCredentials(newCredentials));
  // What was sent while the app was off comes in first. That's old news.
  line.onNotification(({ message }) => { if (Date.now() - since > 2000) onMessage(message.data); });
  // It also calls this by itself after losing the connection, and then nobody would hear about a problem.
  const connect = line.connect;
  line.connect = async () => {
    try {
      await connect();
      if (closed) { line.destroy(); return; }
      since = Date.now();
      onPhone(line.fcmToken);
    } catch (e) {
      if (closed) return;
      onTrouble(e);
      line.destroy();
      timer = setTimeout(line.connect, 60_000);
    }
  };
  line.whenReady.catch(() => {});
  line.connect();
  return { close() { closed = true; clearTimeout(timer); line.whenReady.catch(() => {}); line.destroy(); } };
}
