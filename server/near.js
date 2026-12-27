// Whether a request comes from the home's own network. Local accounts only work there.
import { isIP } from 'node:net';
import { atHome } from './lib/certificate.js';

const bare = (name) => String(name).trim().replace(/^"|"$/g, '').replace(/^\[([^\]]+)\].*$/, '$1').replace(/^::ffff:(?=\d+\.)/i, '').replace(/^(\d+\.\d+\.\d+\.\d+):\d+$/, '$1');
/** 100.64.0.0/10 is what VPNs such as Tailscale use, and some internet providers. */
const inHome = (ip) => Boolean(isIP(ip)) && atHome(ip) && !/^100\./.test(ip);

/**
 * Looks at both ends. Inside Docker the sender can be Docker itself instead of the phone, so where it comes from isn't enough:
 * the address in the browser also has to be one that only works at home. A proxy in between says who it asks for.
 */
export function isNear(req) {
  const h = req.headers;
  const asked = [h['x-forwarded-for'], h['x-real-ip'], h['cf-connecting-ip']].filter(Boolean).flatMap((v) => String(v).split(','));
  const forwarded = [...String(h.forwarded ?? '').matchAll(/for=("[^"]*"|[^;,\s]+)/gi)].map((m) => m[1]);
  if (![req.socket.remoteAddress ?? '', ...asked, ...forwarded].map(bare).every(inHome)) return false;
  return [h.host, h['x-forwarded-host']].filter((x) => x !== undefined).every((host) => {
    let name;
    try { name = bare(new URL(`http://${host}`).hostname); } catch { return false; }
    return isIP(name) ? inHome(name) : !name.includes('.') || atHome(name);
  });
}
