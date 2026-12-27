// Signs in at makers whose accounts are with Amazon Cognito. The password itself is never sent: both sides prove they know it (SRP).
import { createHash, createHmac, getDiffieHellman, hkdfSync, randomBytes } from 'node:crypto';
import { UserError } from '../core/errors.js';
import { cloud } from './cloud.js';

const PRIME = BigInt(`0x${getDiffieHellman('modp15').getPrime('hex')}`);
const G = 2n;
export const power = (base, exponent) => { let r = 1n; let b = ((base % PRIME) + PRIME) % PRIME; for (let e = exponent; e > 0n; e >>= 1n) { if (e & 1n) r = r * b % PRIME; b = b * b % PRIME; } return r; };
/** Whole bytes, with a zero in front of numbers that would look negative. */
const bytes = (n) => { let h = n.toString(16); if (h.length % 2) h = `0${h}`; return Buffer.from(/^[89a-f]/.test(h) ? `00${h}` : h, 'hex'); };
const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
export const toInt = (b) => BigInt(`0x${b.toString('hex')}`);
export const K = toInt(sha(bytes(PRIME), Buffer.from([2])));
/** The secret number behind a password. */
export const secretOf = (pool, user, password, salt) => toInt(sha(bytes(salt), sha(`${pool}${user}:${password}`)));
export const between = (A, B) => toInt(sha(bytes(A), bytes(B)));
export const keyOf = (S, u) => Buffer.from(hkdfSync('sha256', bytes(S), bytes(u), 'Caldera Derived Key', 16));
export const sign = (key, pool, user, block, time) => createHmac('sha256', key).update(pool).update(user).update(Buffer.from(block, 'base64')).update(time).digest('base64');

const stamp = (d = new Date()) => { const [day, date, month, year, time] = d.toUTCString().replace(',', '').split(' '); return `${day} ${month} ${Number(date)} ${time} UTC ${year}`; };

/** @param {{ brand: string, region: string, pool: string, client: string, secret?: string }} place `pool` without its region */
export function cognito({ brand, region, pool, client, secret }) {
  const hash = (user) => (secret ? { SECRET_HASH: createHmac('sha256', secret).update(user + client).digest('base64') } : {});
  const ask = async (what, json) => {
    const { status, body } = await cloud(brand, `https://cognito-idp.${region}.amazonaws.com/`, { method: 'POST', json: { ClientId: client, ...json }, headers: { 'Content-Type': 'application/x-amz-json-1.1', 'X-Amz-Target': `AWSCognitoIdentityProviderService.${what}` } });
    if (status === 200) return body;
    const type = String(body?.__type ?? '');
    if (/NotAuthorized|UserNotFound/.test(type)) throw new UserError(`${brand} didn’t accept that email address and password. Try them in the ${brand} app first.`, 'refused');
    if (/PasswordResetRequired|UserNotConfirmed/.test(type)) throw new UserError(`${brand} wants you to finish something about this account first. Open the ${brand} app and sign in there.`, 'refused');
    if (/TooManyRequests|LimitExceeded/.test(type)) throw new UserError(`${brand} got too many tries. Wait a few minutes, then try again.`, 'busy');
    throw new Error(`${brand} sign-in answered with ${status} ${type}`);
  };
  const tokens = (r, old = {}) => ({ refresh: r.RefreshToken ?? old.refresh, access: r.AccessToken, until: Date.now() + ((r.ExpiresIn ?? 3600) - 60) * 1000, user: old.user });
  return {
    async signIn(username, password) {
      const a = toInt(randomBytes(128)) % PRIME;
      const A = power(G, a);
      const start = await ask('InitiateAuth', { AuthFlow: 'USER_SRP_AUTH', AuthParameters: { USERNAME: username, SRP_A: A.toString(16), ...hash(username) } });
      const p = start.ChallengeParameters ?? {};
      if (start.ChallengeName !== 'PASSWORD_VERIFIER') throw new UserError(`${brand} asks for something this app can’t do yet.`);
      const user = p.USER_ID_FOR_SRP;
      const B = BigInt(`0x${p.SRP_B}`);
      const u = between(A, B);
      const x = secretOf(pool, user, password, BigInt(`0x${p.SALT}`));
      const key = keyOf(power(B - K * power(G, x), a + u * x), u);
      const time = stamp();
      const name = p.USERNAME ?? username;
      const done = await ask('RespondToAuthChallenge', { ChallengeName: 'PASSWORD_VERIFIER', ChallengeResponses: { TIMESTAMP: time, USERNAME: name, PASSWORD_CLAIM_SECRET_BLOCK: p.SECRET_BLOCK, PASSWORD_CLAIM_SIGNATURE: sign(key, pool, user, p.SECRET_BLOCK, time), ...hash(name) } });
      if (!done.AuthenticationResult) throw new UserError(`${brand} asks for a second step when signing in, which this app can’t do yet. Turn that off in the ${brand} app, or use an account without it.`);
      return tokens(done.AuthenticationResult, { user: name });
    },
    async renew(saved) {
      const r = await ask('InitiateAuth', { AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: saved.refresh, ...hash(saved.user) } });
      return tokens(r.AuthenticationResult, saved);
    },
  };
}
