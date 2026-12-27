// Gets live H.264 video from a camera over RTSP, the language nearly every network camera speaks. Can also carry sound both ways.
// Everything goes over the one connection, so it also works from inside Docker.
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';
import { digestAnswer } from './digest.js';
import { aToMu, muToA } from './g711.js';

const BACKCHANNEL = 'www.onvif.org/ver20/backchannel'; // how ONVIF calls the way to a camera's speaker
const MAX_LEFT = 4 * 1024 * 1024;

/** An error with a `code`: 'password', 'codec' (the video isn't H.264) or 'offline'. */
const problem = (code, message) => Object.assign(new Error(message), { code });

/**
 * Opens a stream. `onPicture` gets every picture: { time, key, parts }, where `time` counts in 1/90000 s and `parts` are its H.264 pieces.
 * @param {{ host: string, port?: number, path: string, user?: string, password?: string, secure?: boolean, onPicture?: (picture: any) => void, onSound?: (sound: Buffer) => void }} options
 * `secure` uses a protected connection. A home device signs its own certificate, so that isn't checked.
 * With `onSound` it's about sound instead of video, which arrives as G.711 µ-law, and the result has `say(sound)` for the way back.
 * @returns {Promise<{ close: () => void, done: Promise<void>, sets: Buffer[], say?: (sound: Buffer) => void }>} `sets` describe the video, if the camera said so up front
 */
export async function openRtsp({ host, port = 554, path, user = '', password = '', secure = false, onPicture, onSound }) {
  const scheme = secure ? 'rtsps' : 'rtsp';
  const url = `${scheme}://${host}:${port}${path}`;
  const socket = secure ? tls.connect({ host, port, rejectUnauthorized: false }) : net.connect({ host, port });
  socket.setNoDelay(true);
  let finish;
  const done = new Promise((r) => { finish = r; });
  let waiting = null;
  let seq = 0;
  let challenge = null;
  let session = '';
  let left = Buffer.alloc(0);
  let beat;
  const takers = new Map(); // channel -> who gets its packets

  const end = (e) => { clearInterval(beat); waiting?.reject(e ?? problem('offline', 'The camera closed the connection')); waiting = null; socket.destroy(); finish(); };
  socket.setTimeout(10_000, () => end(problem('offline', 'The camera went quiet')));
  socket.on('error', (e) => end(problem('offline', e.message)));
  socket.on('close', () => end());

  function read() {
    for (;;) {
      if (left[0] === 0x24) { // a piece of video
        if (left.length < 4 || left.length < 4 + left.readUInt16BE(2)) return;
        const size = left.readUInt16BE(2);
        takers.get(left[1])?.(left.subarray(4, 4 + size));
        left = left.subarray(4 + size);
        continue;
      }
      const stop = left.indexOf('\r\n\r\n');
      if (stop < 0) return;
      const head = left.subarray(0, stop).toString('latin1');
      const size = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
      if (left.length < stop + 4 + size) return;
      const body = left.subarray(stop + 4, stop + 4 + size).toString('utf8');
      left = left.subarray(stop + 4 + size);
      const status = Number(/^RTSP\/\d\.\d (\d+)/.exec(head)?.[1]);
      if (!status) continue; // the camera asks us something, which can be ignored
      const all = (name) => [...head.matchAll(new RegExp(`^${name}:\\s*(.*)$`, 'gim'))].map((m) => m[1].trim());
      if (Number(all('cseq')[0]) !== seq) continue; // the answer to a sign of life
      waiting?.resolve({ status, all, body });
      waiting = null;
    }
  }
  socket.on('data', (d) => {
    left = left.length ? Buffer.concat([left, d]) : d;
    if (left.length > MAX_LEFT) { end(problem('offline', 'The camera sent something odd')); return; }
    read();
  });

  const write = (method, uri, headers) => {
    seq += 1;
    const auth = challenge && digestAnswer(challenge, { method, uri, user, password });
    const lines = { CSeq: seq, 'User-Agent': 'Porchlight', ...(onSound && { Require: BACKCHANNEL }), ...(auth && { Authorization: auth }), ...(session && { Session: session }), ...headers };
    socket.write(`${method} ${uri} RTSP/1.0\r\n${Object.entries(lines).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n`);
  };
  const ask = (method, uri, headers = {}) => new Promise((resolve, reject) => { waiting = { resolve, reject }; write(method, uri, headers); });
  async function say(method, uri, headers) {
    let r = await ask(method, uri, headers);
    if (r.status === 401 && !challenge) { challenge = r.all('www-authenticate'); r = await ask(method, uri, headers); }
    if (r.status === 401 || r.status === 403) throw problem('password', 'The camera refused the name or password');
    if (r.status !== 200) throw Object.assign(problem('offline', `The camera answered ${method} with ${r.status}`), { status: r.status });
    return r;
  }

  try {
    await new Promise((resolve, reject) => { waiting = { resolve, reject }; socket.once(secure ? 'secureConnect' : 'connect', () => { waiting = null; resolve(); }); });
    const about = await say('DESCRIBE', url, { Accept: 'application/sdp' });
    const tracks = about.body.split(/^(?=m=)/m);
    const video = tracks.find((m) => m.startsWith('m=video'));
    const sounds = tracks.filter(telephone);
    const speaker = sounds.find((m) => /^a=sendonly/m.test(m)); // the camera describes what we do: only send
    const microphone = sounds.find((m) => m !== speaker);
    if (onSound && !speaker) throw problem('codec', 'The camera has no way to its speaker');
    if (!onSound && (!video || !/a=rtpmap:\d+ H264\//i.test(video))) throw problem('codec', 'The camera doesn’t send H.264');
    const sets = (/sprop-parameter-sets=([^;\s]+)/.exec(onSound ? '' : video)?.[1] ?? '').split(',').filter(Boolean).map((s) => Buffer.from(s, 'base64'));
    const base = about.all('content-base')[0] ?? `${url}/`;
    let more = [];
    /** Asks for one track, and resolves to the channel it's on. */
    const setUp = async (about, wanted) => {
      const control = /^a=control:(.*)$/m.exec(about)?.[1].trim() ?? '';
      // The camera may name itself by an address that can't be reached from here, so only its path is used.
      const at = control.startsWith('/') ? `${scheme}://${host}:${port}${control}` : /^rtsps?:\/\//.test(control) ? control : `${base.replace(/\/?$/, '/')}${control}`;
      const r = await say('SETUP', at.replace(/^rtsps?:\/\/[^/]+/, `${scheme}://${host}:${port}`), { Transport: `RTP/AVP/TCP;unicast;interleaved=${wanted}-${wanted + 1}` });
      [session, ...more] = (r.all('session')[0] ?? session).split(';');
      return Number(/interleaved=(\d+)/.exec(r.all('transport')[0] ?? '')?.[1] ?? wanted);
    };
    let out = null;
    if (onSound) {
      const [ours, theirs] = [telephone(speaker), microphone && telephone(microphone)];
      if (microphone) takers.set(await setUp(microphone, 0), (packet) => { const s = payload(packet); if (s?.length && (packet[1] & 127) === theirs.type) onSound(theirs.a ? aToMu(s) : Buffer.from(s)); });
      else socket.setTimeout(0); // nothing will come in
      const send = speech(socket, await setUp(speaker, 2), ours.type);
      out = ours.a ? (sound) => send(muToA(sound)) : send;
    } else takers.set(await setUp(video, 0), pictures(onPicture));
    await say('PLAY', url, { Range: 'npt=0.000-' });
    const limit = Number(/timeout=(\d+)/.exec(more.join(';'))?.[1] ?? 60);
    beat = setInterval(() => write('GET_PARAMETER', url, {}), Math.max(5, limit / 2) * 1000);
    return { sets, done, ...(out && { say: out }), close() { if (!socket.destroyed) { write('TEARDOWN', url, {}); socket.end(); } end(); } };
  } catch (e) { end(e); throw e; }
}

/** Which kind of telephone sound a track carries, if any: its number, and whether it's A-law, the European one, instead of µ-law. */
function telephone(track) {
  const types = /^m=audio \d+ \S+ ([\d ]+)/.exec(track)?.[1].trim().split(/\s+/).map(Number) ?? [];
  const known = types.map((type) => {
    const name = new RegExp(`^a=rtpmap:${type} (PCM[AU])/8000`, 'im').exec(track)?.[1].toUpperCase() ?? { 0: 'PCMU', 8: 'PCMA' }[type];
    return name && { type, a: name === 'PCMA' };
  }).filter(Boolean);
  return known.find((k) => !k.a) ?? known[0] ?? null;
}

/** What's inside a packet, without the numbers around it. */
function payload(packet) {
  if (packet.length < 13 || packet[0] >> 6 !== 2) return null;
  let at = 12 + (packet[0] & 15) * 4;
  if (packet[0] & 16) at += 4 + packet.readUInt16BE(at + 2) * 4;
  return packet.subarray(at, packet[0] & 32 ? packet.length - packet[packet.length - 1] : packet.length);
}

/** Sends sound in pieces of a fiftieth of a second. Its clock goes on during a silence, or the camera would play it at the wrong time. */
function speech(socket, channel, type) {
  const PIECE = 160;
  const source = randomBytes(4);
  let number = randomBytes(2).readUInt16BE();
  let clock = 0;
  let due = 0; // when the next piece should follow the last one
  let rest = Buffer.alloc(0);
  return (sound) => {
    if (socket.destroyed || socket.writableLength > 32_000) return; // better a gap than an echo of a while ago
    const now = Date.now();
    const pause = now - due > 200;
    if (pause) { if (due) clock += Math.round((now - due) * 8); due = now; rest = Buffer.alloc(0); }
    rest = Buffer.concat([rest, sound]);
    for (let first = pause; rest.length >= PIECE; first = false) {
      const head = Buffer.alloc(16);
      head[0] = 0x24; head[1] = channel; head.writeUInt16BE(12 + PIECE, 2);
      head[4] = 0x80; head[5] = (first ? 0x80 : 0) | type; head.writeUInt16BE(number, 6); head.writeUInt32BE(clock >>> 0, 8); source.copy(head, 12);
      socket.write(Buffer.concat([head, rest.subarray(0, PIECE)]));
      rest = rest.subarray(PIECE);
      number = (number + 1) & 0xffff;
      clock += PIECE;
      due += 20;
    }
  };
}

/** Puts the packets back together. A picture is complete when the next one starts, or when the camera marks the end. */
function pictures(onPicture) {
  let parts = [];
  let piece = [];
  let stamp = null;
  let last = 0;
  let time = 0;
  const flush = () => {
    if (!parts.length) return;
    const step = stamp === null ? 0 : (last - stamp) | 0; // the clock starts over every 13 hours
    time += Math.max(0, step);
    stamp = last;
    onPicture({ time, key: parts.some((p) => (p[0] & 31) === 5), parts });
    parts = [];
  };
  return (packet) => {
    const inner = payload(packet);
    if (!inner) return;
    const now = packet.readUInt32BE(4);
    if (now !== last) { flush(); piece = []; last = now; }
    const body = Buffer.from(inner); // a copy, because the packet's memory is shared
    const type = body[0] & 31;
    if (type >= 1 && type <= 23) parts.push(body);
    else if (type === 24) for (let i = 1; i + 2 < body.length;) { const n = body.readUInt16BE(i); parts.push(body.subarray(i + 2, i + 2 + n)); i += 2 + n; }
    else if (type === 28 && body.length > 2) {
      if (body[1] & 0x80) piece = [Buffer.from([(body[0] & 0xe0) | (body[1] & 31)])];
      if (piece.length) piece.push(body.subarray(2));
      if (body[1] & 0x40 && piece.length) { parts.push(Buffer.concat(piece)); piece = []; }
    }
    if (packet[1] & 0x80) flush();
  };
}
