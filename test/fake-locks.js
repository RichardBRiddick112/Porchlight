// Simulated locks: a Nuki Bridge, Schlage with Amazon's sign-in, and SwitchBot.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { K, between, keyOf, power, secretOf, sign, toInt } from '../server/lib/cognito.js';
import { site } from './fake-lights.js';

export async function nuki({ off = false, pressed = true } = {}) {
  const s = { got: [], lock: { nukiId: 11, deviceType: 4, name: 'Front door', lastKnownState: { state: 1, batteryCritical: false, batteryChargeState: 84, doorsensorState: 2 } } };
  const device = await site(({ path }) => {
    const { pathname, searchParams } = new URL(path, 'http://x');
    if (pathname === '/auth') return off ? [403, ''] : [200, pressed ? { token: 'abc', success: true } : { success: false }];
    const q = Object.fromEntries(searchParams);
    if (q.hash !== createHash('sha256').update(`${q.ts},${q.rnr},abc`).digest('hex')) return [401, ''];
    if (pathname === '/info') return [200, { ids: { hardwareId: 5 } }];
    if (pathname === '/list') return [200, [s.lock, { nukiId: 12, deviceType: 2, name: 'Opener', lastKnownState: { state: 1 } }]];
    s.got.push([q.nukiId, q.action]);
    s.lock.lastKnownState.state = { 1: 3, 2: 1 }[q.action];
    return [200, { success: true }];
  });
  return { ...device, state: s };
}

/** Amazon's half of the sign-in: it only knows a number made from the password, and works out the same key another way. */
export function schlage() {
  const pool = '2zhrVs9d4';
  const s = { got: [], tokens: 0, wifi: { deviceId: 'w', name: 'Front door', devicetypeId: 'be489WB', modelName: 'Encode', connected: true, attributes: { lockState: 1, batteryLevel: 71 } }, sense: { deviceId: 's', name: 'Back door', devicetypeId: 'be479', modelName: 'Sense', connected: true, CAT: 'cat', attributes: { lockState: 0, batteryLevel: 20, batteryLowState: 1 } } };
  let round;
  s.answer = (url, { method, json, headers }) => {
    if (url.startsWith('https://cognito-idp.us-west-2.')) {
      const p = json.AuthParameters ?? json.ChallengeResponses;
      if (p.SECRET_HASH !== createHmac('sha256', '1kfmt18bgaig51in4j4v1j3jbe7ioqtjhle5o6knqc5dat0tpuvo').update((p.USERNAME ?? 'id-1') + json.ClientId).digest('base64')) return [400, { __type: 'NotAuthorizedException' }];
      const give = (extra) => { s.tokens += 1; return { AuthenticationResult: { AccessToken: `t${s.tokens}`, ExpiresIn: 3600, ...extra } }; };
      if (json.AuthFlow === 'REFRESH_TOKEN_AUTH') return p.REFRESH_TOKEN === 'r' ? give() : [400, { __type: 'NotAuthorizedException' }];
      if (json.AuthFlow === 'USER_SRP_AUTH') {
        const salt = toInt(randomBytes(16));
        const v = power(2n, secretOf(pool, 'id-1', 'right', salt));
        const b = toInt(randomBytes(64));
        round = { A: BigInt(`0x${p.SRP_A}`), v, b, B: K * v + power(2n, b) };
        round.B = power(round.B, 1n);
        return { ChallengeName: 'PASSWORD_VERIFIER', ChallengeParameters: { USERNAME: 'id-1', USER_ID_FOR_SRP: 'id-1', SALT: salt.toString(16), SRP_B: round.B.toString(16), SECRET_BLOCK: 'YmxvY2s=' } };
      }
      const u = between(round.A, round.B);
      const key = keyOf(power(round.A * power(round.v, u), round.b), u);
      return p.PASSWORD_CLAIM_SIGNATURE === sign(key, pool, 'id-1', 'YmxvY2s=', p.TIMESTAMP) ? give({ RefreshToken: 'r' }) : [400, { __type: 'NotAuthorizedException' }];
    }
    if (headers.authorization !== `Bearer t${s.tokens}`) return [401, {}];
    if (url.endsWith('/users/@me')) return { identityId: 'me' };
    if (url.endsWith('?archetype=lock')) return [s.wifi, s.sense];
    s.got.push([method, url.split('/v1/')[1], json]);
    if (method === 'PUT') Object.assign(s.wifi.attributes, json.attributes); else s.sense.attributes.lockState = json.data.state;
    return {};
  };
  return s;
}

export function switchbot() {
  const s = {
    got: [], asked: 0, away: '',
    status: { l: { lockState: 'locked', doorState: 'closed', battery: 90 }, c: { slidePosition: 30, battery: 50 }, b: { power: 'on', brightness: 40, color: '255:0:0', colorTemperature: 0 }, f: { power: 'off', fanSpeed: 20 }, v: { workingStatus: 'ChargeDone', battery: 100 }, m: { temperature: 21.5, humidity: 40, CO2: 700 }, k: { openState: 'open' }, g: { doorStatus: 1 } },
  };
  const types = { l: 'Smart Lock Pro', c: 'Curtain3', b: 'Color Bulb', f: 'Battery Circulator Fan', v: 'K10+', m: 'MeterPro(CO2)', k: 'Contact Sensor', g: 'Garage Door Opener', x: 'Keypad' };
  s.answer = (url, { json, headers: h }) => {
    if (h.sign !== createHmac('sha256', 'secret').update(h.authorization + h.t + h.nonce).digest('base64')) return [401, {}];
    const ok = (body) => ({ statusCode: 100, message: 'success', body });
    const [, , id, what] = new URL(url).pathname.split('/').slice(1);
    if (!id) return ok({ deviceList: [...Object.entries(types).map(([deviceId, deviceType]) => ({ deviceId, deviceType, deviceName: deviceType })), { deviceId: 'c2', deviceType: 'Curtain3', deviceName: 'Other half', group: true, master: false }], infraredRemoteList: [{ deviceId: 'ac', deviceName: 'Bedroom AC', remoteType: 'Air Conditioner' }] });
    if (what === 'status') { s.asked += 1; return s.away === id ? { statusCode: 161, body: {} } : ok(s.status[id]); }
    s.got.push([id, json.command, json.parameter]);
    return ok({});
  };
  return s;
}
