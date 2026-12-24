// Signs in the way many cameras ask for: with a challenge, so the password itself never crosses the network.
import { createHash, randomBytes } from 'node:crypto';

/**
 * The Authorization header that answers a `WWW-Authenticate` header, or null if it asks for something we don't do.
 * @param {string | string[]} challenge
 * @param {{ method: string, uri: string, user: string, password: string }} request
 */
export function digestAnswer(challenge, { method, uri, user, password }) {
  // A device may offer several ways, one header each or all in one.
  const offers = [challenge ?? ''].flat().flatMap((c) => c.split(/,\s*(?=(?:Digest|Basic)\s)/i));
  const digest = offers.filter((o) => /^digest\s/i.test(o)).sort((a, b) => /sha-256/i.test(a) - /sha-256/i.test(b))[0]; // MD5 first: some cameras offer both and only do that one right
  if (!digest) return offers.some((o) => /^basic\b/i.test(o)) ? `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}` : null;
  const part = (k) => { const m = new RegExp(`\\b${k}=(?:"([^"]*)"|([^",\\s]+))`, 'i').exec(digest); return m?.[1] ?? m?.[2]; };
  const algorithm = part('algorithm') ?? 'MD5';
  if (!/^(md5|sha-256)$/i.test(algorithm)) return null;
  const hash = (s) => createHash(/sha/i.test(algorithm) ? 'sha256' : 'md5').update(s).digest('hex');
  const [realm, nonce, opaque] = [part('realm') ?? '', part('nonce') ?? '', part('opaque')];
  const [one, two] = [hash(`${user}:${realm}:${password}`), hash(`${method}:${uri}`)];
  const auth = /\bauth\b/.test(part('qop') ?? '');
  const cnonce = randomBytes(8).toString('hex');
  const response = auth ? hash(`${one}:${nonce}:00000001:${cnonce}:auth:${two}`) : hash(`${one}:${nonce}:${two}`);
  return `Digest username="${user.replace(/["\\]/g, '\\$&')}", realm="${realm}", nonce="${nonce}", uri="${uri}", response="${response}"${part('algorithm') ? `, algorithm=${algorithm}` : ''}${opaque ? `, opaque="${opaque}"` : ''}${auth ? `, qop=auth, nc=00000001, cnonce="${cnonce}"` : ''}`;
}
