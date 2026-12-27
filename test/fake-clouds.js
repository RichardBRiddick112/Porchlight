// The computers of Ring and Google, in place of `fetch`.
const answer = (body, status = 200) => new Response(Buffer.isBuffer(body) ? body : JSON.stringify(body), { status });
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

function take(hosts, handle) {
  const real = globalThis.fetch;
  globalThis.fetch = async (where, options = {}) => {
    const url = new URL(where);
    if (!hosts.includes(url.hostname)) return real(where, options);
    const { method = 'GET', headers = {}, body, signal } = options;
    const data = !body ? {} : headers['Content-Type'] === 'application/json' ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    return handle({ url, method, headers, data, signal });
  };
  return () => { globalThis.fetch = real; };
}

export function ringCloud() {
  const s = { password: 'secret1', code: '123456', access: '', refresh: '', renewed: 0, photos: 0, calls: [], sessions: new Set(), spoke: 0, hids: new Set(), expired: false };
  const grant = () => { s.renewed += 1; s.access = `a${s.renewed}`; s.refresh = `r${s.renewed}`; return answer({ access_token: s.access, refresh_token: s.refresh, expires_in: 3600 }); };
  s.close = take(['api.ring.com', 'oauth.ring.com'], ({ url, method, headers, data }) => {
    if (url.hostname === 'oauth.ring.com') {
      s.hids.add(headers.hardware_id);
      if (data.grant_type === 'refresh_token') return data.refresh_token === s.refresh && !s.expired ? grant() : answer({ error: 'invalid_grant' }, 401);
      if (data.password !== s.password) return answer({ error: 'access_denied' }, 401);
      if (!headers['2fa-code']) return answer({ tsv_state: 'sms', phone: '+1xxxxxx89' }, 412);
      return headers['2fa-code'] === s.code ? grant() : answer({ error: 'Verification Code is invalid or expired' }, 400);
    }
    if (headers.Authorization !== `Bearer ${s.access}`) return answer({}, 401);
    s.calls.push(`${method} ${url.pathname}`);
    if (url.pathname === '/clients_api/ring_devices') return answer({ doorbots: [{ id: 9876543, description: 'Front door', kind: 'doorbell_oyster', settings: {}, alerts: { connection: 'online' } }], authorized_doorbots: [], stickup_cams: [{ id: 111, description: 'Backyard', kind: 'stickup_cam', settings: { live_view_disabled: true }, alerts: { connection: 'online' } }], chimes: [], other: [{ id: 5, kind: 'intercom_handset_audio' }] });
    if (/snapshots\/image/.test(url.pathname)) { s.photos += 1; return url.pathname.endsWith('/111') ? answer({}, 404) : answer(JPEG); }
    if (url.pathname.endsWith('/liveview/start')) { s.sessions.add(data.session_id); return answer({ sdp: `answer to ${data.sdp} for ${data.device_id}` }); }
    if (url.pathname.endsWith('/liveview/options')) { s.spoke += 1; return answer({}); }
    if (url.pathname.endsWith('/liveview/end')) { s.sessions.delete(data.session_id); return answer({}); }
    return answer({});
  });
  return s;
}

export function googleCloud() {
  const s = { access: 'a0', codes: new Set(['good']), pubsub: false, topics: new Map(), subscriptions: new Map(), policies: new Map(), extended: 0, streams: new Set(), queue: [], acked: [], waiting: null, renewed: 0 };
  const name = 'enterprises/dev-1/devices/bell1';
  /** Something happens at the doorbell. */
  s.tell = (event, { ago = 0, id = name } = {}) => {
    const data = Buffer.from(JSON.stringify({ eventId: 'e', timestamp: new Date(Date.now() - ago).toISOString(), resourceUpdate: { name: id, events: { [`sdm.devices.events.${event}`]: { eventSessionId: 's', eventId: 'x' } } } })).toString('base64');
    s.queue.push({ ackId: `k${s.queue.length + s.acked.length}`, message: { data } });
    s.waiting?.();
  };
  s.close = take(['oauth2.googleapis.com', 'pubsub.googleapis.com', 'smartdevicemanagement.googleapis.com'], async ({ url, method, headers, data, signal }) => {
    if (url.hostname === 'oauth2.googleapis.com') {
      if (data.client_secret !== 'shh') return answer({ error: 'invalid_client' }, 401);
      if (data.grant_type === 'authorization_code') return s.codes.delete(data.code) ? answer({ access_token: s.access, refresh_token: 'r', expires_in: 3600 }) : answer({ error: 'invalid_grant' }, 400);
      s.renewed += 1;
      s.access = `a${s.renewed}`;
      return answer({ access_token: s.access, expires_in: 3600 });
    }
    if (headers.Authorization !== `Bearer ${s.access}`) return answer({ error: { message: 'expired' } }, 401);
    if (url.hostname === 'pubsub.googleapis.com') {
      if (!s.pubsub) return answer({ error: { message: 'Cloud Pub/Sub API has not been used in project 1 before or it is disabled.' } }, 403);
      const path = url.pathname.slice(4);
      if (method === 'PUT') { const list = path.includes('/topics/') ? s.topics : s.subscriptions; if (list.has(path)) return answer({}, 409); list.set(path, data); return answer({}); }
      if (path.endsWith(':getIamPolicy')) return answer(s.policies.get('all') ?? { etag: 'x' });
      if (path.endsWith(':setIamPolicy')) { s.policies.set('all', data.policy); return answer(data.policy); }
      if (path.endsWith(':acknowledge')) { s.acked.push(...data.ackIds); return answer({}); }
      if (!s.queue.length) await new Promise((r, no) => { s.waiting = r; signal?.addEventListener('abort', () => no(new Error('gone'))); });
      return answer({ receivedMessages: s.queue.splice(0) });
    }
    if (url.pathname.endsWith('/devices')) return url.pathname.includes('dev-1') ? answer({ devices: [
      { name, type: 'sdm.devices.types.DOORBELL', traits: { 'sdm.devices.traits.Info': { customName: '' }, 'sdm.devices.traits.CameraLiveStream': { supportedProtocols: ['WEB_RTC'] }, 'sdm.devices.traits.DoorbellChime': {} }, parentRelations: [{ parent: 'x', displayName: 'Entryway' }] },
      { name: 'enterprises/dev-1/devices/old', type: 'sdm.devices.types.CAMERA', traits: { 'sdm.devices.traits.Info': { customName: 'Attic' }, 'sdm.devices.traits.CameraLiveStream': { supportedProtocols: ['RTSP'] } }, parentRelations: [] },
      { name: 'enterprises/dev-1/devices/t', type: 'sdm.devices.types.THERMOSTAT', traits: {} }] }) : answer({ error: { message: 'not found' } }, 404);
    const what = data.command.split('.').at(-1);
    if (what === 'GenerateWebRtcStream') { s.streams.add('m1'); s.offer = data.params.offerSdp; return answer({ results: { answerSdp: 'v=0\r\nm=audio\r\na=candidate: 1 udp\r\na=sendrecv\r\n', mediaSessionId: 'm1', expiresAt: new Date(Date.now() + 300_000).toISOString() } }); }
    if (what === 'StopWebRtcStream') s.streams.delete(data.params.mediaSessionId);
    return answer({});
  });
  return s;
}
