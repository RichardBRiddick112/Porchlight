// Talks to an Android or Google TV the way Google's own remote app does: small numbered messages over an encrypted line.
// One port is for getting to know each other with a code on the screen, the other is the remote control itself.
import { X509Certificate, createHash } from 'node:crypto';
import tls from 'node:tls';
import { framed, frame, pack, unpack } from './protobuf.js';

export const REMOTE = 6466;
export const PAIRING = 6467;
// What this app wants to do: keep in touch, press buttons, know which app is open, know if it's on, know the volume, open apps.
const WANTS = 1 | 2 | 4 | 32 | 64 | 512;
const PRESS = 3;

/** Opens the line and hands every message to `onMessage`. */
function line({ host, port, cert, key, timeout = 8000 }, onMessage) {
  return new Promise((resolve, reject) => {
    // The TV made its own certificate, so there's nothing to check it against.
    const socket = tls.connect({ host, port, cert, key, rejectUnauthorized: false });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), timeout);
    let why = new Error('Connection closed');
    socket.on('error', (e) => { why = e; });
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); reject(why); r(why); }); });
    const l = { socket, done, send: (fields) => socket.write(frame(pack(fields))), close: () => socket.destroy() };
    const read = framed((m) => onMessage(unpack(m), l)); // the TV can speak first
    socket.on('data', (d) => { try { read(d); } catch (e) { socket.destroy(e); } });
    socket.once('secureConnect', () => { clearTimeout(timer); resolve(l); });
  });
}

export class WrongCode extends Error {}

const numberBytes = (hex) => Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
/** Both sides work this out from the two certificates and the code, so a listener in between can't join. */
export function secretFor(ownCert, tvCert, code) {
  const h = createHash('sha256');
  for (const c of [ownCert, tvCert]) {
    const { n, e } = new X509Certificate(c).publicKey.export({ format: 'jwk' });
    h.update(numberBytes(Buffer.from(n, 'base64url').toString('hex').replace(/^(00)+/, ''))).update(Buffer.from(e, 'base64url'));
  }
  return h.update(Buffer.from(code.slice(2), 'hex')).digest();
}

/** The name and hardware address in the certificate of a TV, or null if it isn't one. Nothing shows on the screen. */
export async function whoIs(config) {
  const l = await line({ ...config, port: config.pairingPort ?? PAIRING, timeout: 2500 }, () => {});
  const { subject } = l.socket.getPeerX509Certificate();
  l.close();
  // Such as "CN=atvremote/darcy/darcy/SHIELD Android TV/00:04:4B:…", or with the name in a part of its own.
  const part = (key) => new RegExp(`^${key}=(.*)$`, 'm').exec(subject ?? '')?.[1].replace(/\\(.)/g, '$1') ?? '';
  const parts = part('CN').split('/');
  if (parts[0] !== 'atvremote') return null;
  const mac = /^([0-9a-f]{2}:){5}[0-9a-f]{2}$/i.test(parts.at(-1)) ? parts.at(-1).toLowerCase() : '';
  const name = part('dnQualifier').split('/').at(-1) || (parts.length > 2 ? parts.at(-2) : '');
  return { uid: mac === '02:00:00:00:00:00' ? '' : mac, name: name || 'Android TV' }; // that one stands for "not telling"
}

/** Asks the TV to show a code. Resolves to a function that takes the code. */
export async function startPairing(config, name) {
  let answer;
  const next = () => new Promise((yes, no) => { const late = setTimeout(() => no(new Error('No answer')), 15_000); answer = (m) => { clearTimeout(late); yes(m); }; });
  const l = await line({ ...config, port: config.pairingPort ?? PAIRING }, (m) => answer?.(m));
  const lost = l.done.then((e) => { throw e; });
  lost.catch(() => {});
  const say = async (field, value, wants) => {
    const wait = next();
    l.send([[1, 2], [2, 200], [field, value]]);
    const m = await Promise.race([wait, lost]);
    if (m[2] !== 200 || !m[wants]) throw Object.assign(new Error(`The TV answered ${m[2]}`), { refused: m[2] });
  };
  const hex = [[1, 3], [2, 6]]; // six signs, 0 to F
  try {
    await say(10, [[1, 'atvremote'], [2, name]], 11);
    await say(20, [[1, hex], [3, 1]], 20);
    await say(30, [[1, hex], [2, 1]], 31);
  } catch (e) { l.close(); throw e; }
  return {
    done: l.done, close: l.close,
    async finish(code) {
      const secret = secretFor(config.cert, l.socket.getPeerX509Certificate().raw, code);
      if (secret[0] !== parseInt(code.slice(0, 2), 16)) throw new WrongCode();
      await say(40, [[1, secret]], 41).catch((e) => { throw e.refused ? new WrongCode() : e; });
      l.close();
    },
  };
}

/** The remote control. `onNews` gets { on }, { app } and { volume, muted } as the TV tells them. */
export async function openRemote(config, onNews) {
  let quiet;
  let ready;
  const started = new Promise((r) => { ready = r; });
  let model;
  const l = await line({ ...config, port: config.port ?? REMOTE }, (m, { send, close }) => {
    clearTimeout(quiet);
    quiet = setTimeout(close, 20_000); // it says something every 5 seconds
    if (m[1]) {
      const about = unpack(m[1]);
      const tv = about[2] ? unpack(about[2]) : {};
      model = [tv[2], tv[1]].filter(Boolean).map(String).join(' ');
      send([[1, [[1, WANTS & (about[1] ?? WANTS)], [2, [[3, 1], [4, '1'], [5, 'atvremote'], [6, '1.0.0']]]]]]);
    } else if (m[2]) send([[2, [[1, WANTS]]]]);
    else if (m[8]) send([[9, [[1, unpack(m[8])[1] ?? 0]]]]);
    else if (m[20]) { const app = unpack(m[20])[1]; const name = app && unpack(app)[12]; if (name) onNews({ app: String(name) }); } else if (m[40]) { onNews({ on: Boolean(unpack(m[40])[1]) }); ready(); } else if (m[50]) {
      const v = unpack(m[50]);
      if (v[6]) onNews({ volume: Math.round(((v[7] ?? 0) / v[6]) * 100), muted: Boolean(v[8]) });
    }
  });
  l.done.then(() => clearTimeout(quiet));
  await Promise.race([started, l.done.then((e) => { throw e; }), new Promise((_, no) => { setTimeout(() => { l.close(); no(new Error('Timed out')); }, 8000).unref(); })]);
  return {
    done: l.done, close: l.close, model,
    press: (code) => l.send([[10, [[1, code], [2, PRESS]]]]),
    open: (link) => l.send([[90, [[1, link]]]]),
  };
}
