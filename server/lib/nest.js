// Google's Device Access, the official way to Nest cameras and thermostats: signing in, devices, live video and events.
// Worked out with Google's own documentation and python-google-nest-sdm by Allen Porter (Apache License 2.0), https://github.com/allenporter/python-google-nest-sdm
import { UserError } from '../core/errors.js';
import { cloud } from './cloud.js';

const DEVICES = 'https://smartdevicemanagement.googleapis.com/v1';
const EVENTS = 'https://pubsub.googleapis.com/v1';
const TOKENS = 'https://oauth2.googleapis.com/token';
const SCOPES = 'https://www.googleapis.com/auth/sdm.service https://www.googleapis.com/auth/pubsub';
export const BACK = 'https://www.google.com';
const NAME = 'porchlight';
export const AGAIN = 'Google no longer accepts this sign-in. Choose Add a device, then Google Nest, and sign in again. Your doorbells keep their rooms and names.';

/** Google's page where someone says which cameras this app may use. */
export const consentPage = (c) => `https://nestservices.google.com/partnerconnections/${encodeURIComponent(c.project)}/auth?${new URLSearchParams({ redirect_uri: BACK, access_type: 'offline', prompt: 'consent', client_id: c.client, response_type: 'code', scope: SCOPES })}`;

const tokensOf = (t, old) => ({ token: t.refresh_token ?? old, access: t.access_token, until: Date.now() + ((t.expires_in ?? 3600) - 60) * 1000 });

/** Turns the code from Google's page into tokens. */
export async function redeem(c, code) {
  const { body } = await cloud('Google', TOKENS, { form: { client_id: c.client, client_secret: c.secret, code, grant_type: 'authorization_code', redirect_uri: BACK } });
  if (body?.refresh_token) return tokensOf(body);
  if (body?.error === 'invalid_client') throw new UserError('Google doesn’t know that client ID or secret. Copy both again from Google Cloud, under Google Auth Platform, Clients.');
  if (body?.error === 'redirect_uri_mismatch') throw new UserError(`In Google Cloud, open the client and add ${BACK} under “Authorized redirect URIs”, without anything after it. Then try again.`);
  throw new UserError('Google didn’t accept that address any more. It works once, and only for a few minutes. Open Google’s page again and copy the new one.');
}

export class NestAccount {
  constructor(saved, save) { this.saved = saved; this.save = save; this.renewing = null; }

  async access() {
    if (this.saved.access && Date.now() < this.saved.until) return this.saved.access;
    this.renewing ??= (async () => {
      const { status, body } = await cloud('Google', TOKENS, { form: { client_id: this.saved.client, client_secret: this.saved.secret, refresh_token: this.saved.token, grant_type: 'refresh_token' } });
      if (body?.access_token) { const fresh = tokensOf(body, this.saved.token); Object.assign(this.saved, fresh); this.save(fresh); return; }
      if (['invalid_grant', 'invalid_client'].includes(body?.error)) throw new UserError(AGAIN, 'refused');
      throw new Error(`Google didn’t renew the sign-in: ${status}`);
    })().finally(() => { this.renewing = null; });
    await this.renewing;
    return this.saved.access;
  }

  async call(url, options = {}, again = true) {
    const r = await cloud('Google', url, { ...options, headers: { Authorization: `Bearer ${await this.access()}` } });
    if (r.status === 401 && again) { this.saved.until = 0; return this.call(url, options, false); }
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`Google answered with ${r.status}: ${r.body?.error?.message ?? ''}`), { status: r.status, said: String(r.body?.error?.message ?? '') });
    return r.body;
  }

  /** Everything someone shared with this app: { cameras, thermostats }. */
  async all() {
    const { devices = [] } = await this.call(`${DEVICES}/enterprises/${encodeURIComponent(this.saved.project)}/devices`) ?? {};
    const cameras = devices.filter((d) => d.traits?.['sdm.devices.traits.CameraLiveStream']).map((d) => ({
      id: d.name.split('/').at(-1), path: d.name,
      name: d.traits['sdm.devices.traits.Info']?.customName || d.parentRelations?.[0]?.displayName || '',
      room: d.parentRelations?.[0]?.displayName ?? '',
      bell: d.type === 'sdm.devices.types.DOORBELL' || Boolean(d.traits['sdm.devices.traits.DoorbellChime']),
      online: d.traits['sdm.devices.traits.Connectivity']?.status !== 'OFFLINE',
      live: (d.traits['sdm.devices.traits.CameraLiveStream'].supportedProtocols ?? ['RTSP']).includes('WEB_RTC'),
    }));
    const thermostats = devices.filter((d) => d.traits?.['sdm.devices.traits.ThermostatMode']).map((d) => {
      const get = (name) => d.traits[`sdm.devices.traits.${name}`] ?? {};
      const eco = get('ThermostatEco');
      const mode = { HEAT: 'heat', COOL: 'cool', HEATCOOL: 'auto', OFF: 'off' };
      const set = eco.mode === 'MANUAL_ECO' ? eco : get('ThermostatTemperatureSetpoint');
      return {
        id: d.name.split('/').at(-1), path: d.name, name: get('Info').customName || d.parentRelations?.[0]?.displayName || '', room: d.parentRelations?.[0]?.displayName ?? '', online: get('Connectivity').status !== 'OFFLINE',
        mode: mode[get('ThermostatMode').mode] ?? 'off', modes: (get('ThermostatMode').availableModes ?? []).map((m) => mode[m]).filter(Boolean), eco: eco.mode === 'MANUAL_ECO', canEco: eco.availableModes?.includes('MANUAL_ECO') ?? false,
        heat: set.heatCelsius, cool: set.coolCelsius, temperature: get('Temperature').ambientTemperatureCelsius, humidity: get('Humidity').ambientHumidityPercent, fan: get('Fan').timerMode,
      };
    });
    return { cameras, thermostats };
  }

  /** Makes the place in someone's own Google Cloud where the events arrive, if it isn't there yet. Resolves to its name. */
  async prepareEvents() {
    const { cloudProject } = this.saved;
    const topic = `projects/${cloudProject}/topics/${NAME}`;
    const make = (path, json) => this.call(`${EVENTS}/${path}`, { method: 'PUT', json }).catch((e) => { if (e.status !== 409) throw e; }); // 409: it's there
    await make(topic, { messageRetentionDuration: '600s' });
    const policy = await this.call(`${EVENTS}/${topic}:getIamPolicy`) ?? {};
    const [role, member] = ['roles/pubsub.publisher', 'group:sdm-publisher@googlegroups.com'];
    if (!policy.bindings?.some((b) => b.role === role && b.members?.includes(member))) {
      await this.call(`${EVENTS}/${topic}:setIamPolicy`, { json: { policy: { ...policy, bindings: [...policy.bindings ?? [], { role, members: [member] }] } } });
    }
    await make(`projects/${cloudProject}/subscriptions/${NAME}`, { topic, messageRetentionDuration: '600s', ackDeadlineSeconds: 30 });
    return topic;
  }

  /** Waits for events. Resolves to a list, which is empty when nothing happened for a while. */
  async events(signal) {
    const at = `${EVENTS}/projects/${this.saved.cloudProject}/subscriptions/${NAME}`;
    const { receivedMessages: list = [] } = await this.call(`${at}:pull`, { json: { maxMessages: 20 }, signal, timeout: 100_000 }) ?? {};
    if (list.length) await this.call(`${at}:acknowledge`, { json: { ackIds: list.map((m) => m.ackId) } });
    return list.map((m) => { try { return JSON.parse(Buffer.from(m.message.data, 'base64').toString('utf8')); } catch { return null; } }).filter(Boolean);
  }

  async run(path, command, params) { return (await this.call(`${DEVICES}/${path}:executeCommand`, { json: { command: `sdm.devices.commands.${command}`, params } }))?.results ?? {}; }

  /** Starts live video, and keeps it going. Resolves to { answer, end }. */
  async live(path, offer) {
    let { answerSdp, mediaSessionId, expiresAt } = await this.run(path, 'CameraLiveStream.GenerateWebRtcStream', { offerSdp: offer });
    if (!answerSdp) throw new Error('Google didn’t start the video');
    let timer;
    const later = () => { timer = setTimeout(extend, Math.max(30_000, Date.parse(expiresAt) - Date.now() - 60_000)); };
    const extend = async () => {
      try { ({ mediaSessionId, expiresAt } = await this.run(path, 'CameraLiveStream.ExtendWebRtcStream', { mediaSessionId })); later(); } catch { /* it ends by itself */ }
    };
    later();
    return { answer: playable(answerSdp), end: () => { clearTimeout(timer); return this.run(path, 'CameraLiveStream.StopWebRtcStream', { mediaSessionId }); } };
  }
}

/** Google's answer has two small mistakes that browsers don't accept: it wants to send and hear, and it leaves out a number. */
export function playable(sdp) {
  let n = 0;
  return sdp.replace(/^a=sendrecv/gm, 'a=sendonly').replace(/^a=candidate: /gm, () => { n += 1; return `a=candidate:${n} `; });
}

/** What an event says: { id, whats: ['visitor', …] }, or null when it's about something else. */
export function readEvent({ timestamp, resourceUpdate, eventThreadState }) {
  if (!resourceUpdate?.events || eventThreadState === 'ENDED' || Date.now() - Date.parse(timestamp) > 60_000) return null;
  const names = { 'DoorbellChime.Chime': 'visitor', 'CameraMotion.Motion': 'motion', 'CameraPerson.Person': 'person' };
  const whats = Object.keys(resourceUpdate.events).map((k) => names[k.replace('sdm.devices.events.', '')]).filter(Boolean);
  return whats.length ? { id: String(resourceUpdate.name).split('/').at(-1), whats } : null;
}
