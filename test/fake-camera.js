// A pretend Hikvision camera: its web address (ISAPI) and its live video (RTSP), both behind a password.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';

const md5 = (s) => createHash('md5').update(s).digest('hex');
/** Four seconds of a test pattern of 640 by 360, 20 pictures a second, as the separate pieces of H.264. */
const pieces = (() => {
  const raw = readFileSync(new URL('./camera.h264', import.meta.url));
  const starts = [];
  for (let i = 0; i + 3 < raw.length; i += 1) if (raw[i] === 0 && raw[i + 1] === 0 && raw[i + 2] === 1) { starts.push(i + 3); i += 2; }
  return starts.map((s, i) => { let end = i + 1 < starts.length ? starts[i + 1] - 3 : raw.length; while (raw[end - 1] === 0) end -= 1; return raw.subarray(s, end); }).filter((p) => [1, 5, 7, 8].includes(p[0] & 31));
})();
export const pictures = [];
for (const p of pieces) { const last = pictures.at(-1); if (last && ![1, 5].includes(last.at(-1)[0] & 31)) last.push(p); else pictures.push([p]); }
export const PICTURES = pictures.length;
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64');

export async function hikvision({ small = 'H.264', large = 'H.264', password = 'secret1', serial = 'DS-2CD1347G2-LUF20230101AAWRL12345678', video = true, motion = true, tells = true, events = 200, secure = null } = {}) {
  const cam = { law: 0, soundPath: /\/onvif\/media/, videoPath: /h264_stream/, formats: { 101: large, 102: small }, password, wrong: 0, playing: 0, sessions: 0, changes: [], stills: 0, paths: [], motion, tells, listeners: new Set() };
  /** The camera tells everyone who listens that something happens. */
  cam.alert = (type, state = 'active', more = '') => { for (const res of cam.listeners) res.write(`--boundary\r\nContent-Type: application/xml; charset="UTF-8"\r\nContent-Length: 1\r\n\r\n<EventNotificationAlert version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema">\n<ipAddress>192.168.1.64</ipAddress>\n<channelID>1</channelID>\n<activePostCount>1</activePostCount>\n<eventType>${type}</eventType>\n<eventState>${state}</eventState>\n${more}</EventNotificationAlert>\r\n`); };
  const center = () => `<EventTriggerNotificationList>${cam.tells ? '<EventTriggerNotification><id>center</id><notificationMethod>center</notificationMethod></EventTriggerNotification>' : ''}</EventTriggerNotificationList>`;
  let round = 0;
  const challenge = () => { round += 1; return `Digest qop="auth", realm="IP Camera(L1234)", nonce="n${round}", stale="FALSE"`; };
  const allowed = (header, method) => {
    if (cam.anyone) return true; // no password at all
    if (!header) return false;
    const f = (k) => new RegExp(`\\b${k}="?([^",]+)`).exec(header)?.[1];
    const good = md5(`${md5(`admin:${f('realm')}:${cam.password}`)}:${f('nonce')}:${f('nc')}:${f('cnonce')}:auth:${md5(`${method}:${f('uri')}`)}`) === f('response');
    if (!good) cam.wrong += 1;
    return good;
  };
  const channel = (id) => `<StreamingChannel version="2.0" xmlns="http://www.hikvision.com/ver20/XMLSchema"><id>${id}</id><channelName>Camera 01</channelName><Video><enabled>true</enabled><videoCodecType>${cam.formats[id]}</videoCodecType><maxFrameRate>2000</maxFrameRate></Video></StreamingChannel>`;
  const web = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (!allowed(req.headers.authorization, req.method)) { res.writeHead(401, { 'WWW-Authenticate': challenge() }).end('<statusString>Unauthorized</statusString>'); return; }
      const xml = (s) => { res.writeHead(200, { 'Content-Type': 'application/xml' }).end(`<?xml version="1.0"?>${s}`); };
      const one = /channels\/(10[12])$/.exec(req.url)?.[1];
      if (req.url === '/ISAPI/System/deviceInfo') xml(`<DeviceInfo><deviceName>Front yard</deviceName><model>DS-2CD1347G2-LUF</model><serialNumber>${serial}</serialNumber></DeviceInfo>`);
      else if (req.url === '/ISAPI/Security/adminAccesses') xml(`<AdminAccessProtocolList><AdminAccessProtocol><id>1</id><protocol>HTTP</protocol><portNo>80</portNo></AdminAccessProtocol><AdminAccessProtocol><id>4</id><protocol>RTSP</protocol><portNo>${stream.address().port}</portNo></AdminAccessProtocol></AdminAccessProtocolList>`);
      else if (req.url === '/ISAPI/Streaming/channels') xml(`<StreamingChannelList>${channel(101)}${channel(102)}</StreamingChannelList>`);
      else if (req.url === '/ISAPI/Event/triggers') xml(`<EventTriggerList><EventTrigger><id>VMD-1</id><eventType>VMD</eventType>${center()}</EventTrigger><EventTrigger><id>linedetection-1</id><eventType>linedetection</eventType><EventTriggerNotificationList><EventTriggerNotification><id>center</id><notificationMethod>center</notificationMethod></EventTriggerNotification></EventTriggerNotificationList></EventTrigger><EventTrigger><id>diskfull</id><eventType>diskfull</eventType></EventTrigger></EventTriggerList>`);
      else if (req.url === '/ISAPI/Event/triggers/VMD-1/notifications') { if (req.method === 'PUT') cam.tells = /<notificationMethod>center</.test(body); xml(center()); }
      else if (/motionDetection$/.test(req.url)) { if (req.method === 'PUT') cam.motion = /<enabled>true</.test(body); xml(`<MotionDetection><enabled>${cam.motion}</enabled><MotionDetectionLayout><targetType>human,vehicle</targetType></MotionDetectionLayout></MotionDetection>`); }
      else if (/alertStream$/.test(req.url)) {
        if (events !== 200) { res.writeHead(events).end(); return; }
        res.writeHead(200, { 'Content-Type': 'multipart/mixed; boundary=boundary' });
        cam.listeners.add(res);
        res.on('close', () => cam.listeners.delete(res));
        cam.alert('videoloss', 'inactive');
      } else if (one && req.method === 'PUT') { cam.formats[one] = /<videoCodecType>([^<]+)/.exec(body)[1]; cam.changes.push(one); xml('<ResponseStatus><statusCode>1</statusCode></ResponseStatus>'); }
      else if (one) xml(channel(one));
      else if (/\/picture$/.test(req.url)) { cam.stills += 1; res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(JPEG); }
      else res.writeHead(404).end();
    });
  });

  const sockets = new Set();
  cam.drop = () => { for (const s of sockets) s.destroy(); sockets.clear(); };
  const stream = (secure ? tls.createServer.bind(null, secure) : net.createServer)((s) => {
    let timer;
    let left = '';
    let number = 65_500; // so the counters start over during the test
    let clock = 0xffffffff - 90_000;
    let voice = null;
    let speaker = false;
    let listens = false;
    s.on('error', () => {});
    s.on('close', () => { if (timer) cam.playing -= 1; clearInterval(timer); timer = null; if (voice) cam.talking -= 1; clearInterval(voice); voice = null; });
    const packet = (body, marker) => {
      const head = Buffer.alloc(12);
      head[0] = 0x80; head[1] = 96 | (marker ? 0x80 : 0); head.writeUInt16BE(number, 2); head.writeUInt32BE(clock >>> 0, 4);
      number = (number + 1) & 0xffff;
      const size = Buffer.alloc(4); size[0] = 0x24; size.writeUInt16BE(12 + body.length, 2);
      s.write(Buffer.concat([size, head, body]));
    };
    const send = (piece, marker) => {
      if (piece.length < 1400) { packet(piece, marker); return; }
      for (let i = 1; i < piece.length; i += 1398) packet(Buffer.concat([Buffer.from([(piece[0] & 0xe0) | 28, (piece[0] & 31) | (i === 1 ? 0x80 : 0) | (i + 1398 >= piece.length ? 0x40 : 0)]), piece.subarray(i, i + 1398)]), marker && i + 1398 >= piece.length);
    };
    s.on('data', (d) => {
      left += d.toString('latin1');
      // What comes in on the way to the speaker: the numbers of each packet, and its sound.
      while (left[0] === '$' && left.length >= 4 && left.length >= 4 + left.charCodeAt(2) * 256 + left.charCodeAt(3)) {
        const p = Buffer.from(left, 'latin1').subarray(4, 4 + left.charCodeAt(2) * 256 + left.charCodeAt(3));
        if (speaker) cam.spoken.push({ channel: left.charCodeAt(1), type: p[1] & 127, first: p[1] > 127, number: p.readUInt16BE(2), clock: p.readUInt32BE(4), sound: Buffer.from(p.subarray(12)) });
        left = left.slice(4 + p.length);
      }
      for (let stop = left.indexOf('\r\n\r\n'); stop >= 0; stop = left.indexOf('\r\n\r\n')) {
        const head = left.slice(0, stop);
        left = left.slice(stop + 4);
        const [method, url] = head.split(' ');
        const cseq = /^CSeq: (\d+)/im.exec(head)[1];
        const reply = (status, headers = {}, body = '') => s.write(`RTSP/1.0 ${status} X\r\nCSeq: ${cseq}\r\n${Object.entries({ ...headers, ...(body && { 'Content-Length': body.length }) }).map(([k, v]) => `${k}: ${v}\r\n`).join('')}\r\n${body}`);
        if (!allowed(/^Authorization: (.*)$/im.exec(head)?.[1], method)) { reply(401, { 'WWW-Authenticate': challenge() }); continue; }
        const back = /^Require: www\.onvif\.org\/ver20\/backchannel$/im.test(head);
        if (cam.speaker && (cam.soundPath.test(url) || url.includes('/onvif/media/')) && (back || !cam.videoPath.test(url))) { // a 2N intercom wants to be told that it's about the speaker every time
          const at = 'rtsp://10.9.9.9:554/onvif/media';
          const kind = cam.law ? 'PCMA' : 'PCMU';
          if (!back) reply(400);
          else if (method === 'DESCRIBE') reply(200, { 'Content-Base': `${at}/` }, `v=0\r\ns=HIP\r\nm=video 0 RTP/AVP 96\r\na=control:${at}/video\r\na=rtpmap:96 H264/90000\r\nm=audio 0 RTP/AVP ${cam.law}\r\na=control:${at}/audio\r\na=rtpmap:${cam.law} ${kind}/8000\r\nm=audio 0 RTP/AVP ${cam.law}\r\na=control:${at}/audioback\r\na=rtpmap:${cam.law} ${kind}/8000\r\na=sendonly\r\n`);
          else if (method === 'SETUP') { if (url.endsWith('/audioback')) speaker = true; reply(200, { Transport: `RTP/AVP/TCP;unicast;interleaved=${url.endsWith('/audioback') ? '4-5' : '0-1'}`, Session: '77;timeout=60' }); }
          else if (method === 'PLAY') {
            reply(200, { Session: '77' });
            cam.talking += 1;
            voice = setInterval(() => { const h = Buffer.alloc(16); h[0] = 0x24; h.writeUInt16BE(172, 2); h[4] = 0x80; h[5] = cam.law; s.write(Buffer.concat([h, Buffer.alloc(160, 0x55)])); }, 20);
          } else reply(200);
          continue;
        }
        if (/\/onvif\/media/.test(url)) { reply(551); continue; }
        const id = /Channels\/(10[12])/.exec(url)?.[1] ?? (cam.videoPath.test(url) && '102'); // the second is how a 2N intercom calls it
        if (!id && method === 'DESCRIBE') { reply(404); continue; }
        // The camera calls itself by an address that can't be reached from the app, the way it does behind Docker or a router.
        const self = `rtsp://10.9.9.9:554/Streaming/Channels/${id}`;
        if (method === 'DESCRIBE') {
          cam.paths.push(id);
          if (!video) { reply(503); continue; }
          const sdp = `v=0\r\ns=Media Presentation\r\na=control:${self}/\r\nm=video 0 RTP/AVP 96\r\na=control:${self}/trackID=1\r\na=rtpmap:96 ${cam.formats[id].replace('.', '')}/90000\r\na=fmtp:96 profile-level-id=420029; packetization-mode=1; sprop-parameter-sets=${pieces.slice(0, 2).map((p) => p.toString('base64')).join(',')}\r\nm=audio 0 RTP/AVP 8\r\na=control:${self}/trackID=2\r\n${cam.opus ? `m=audio 0 RTP/AVP 111\r\na=control:${self}/trackID=3\r\na=rtpmap:111 opus/48000/2\r\n` : ''}`;
          reply(200, { 'Content-Type': 'application/sdp', 'Content-Base': `${self}/` }, sdp);
        } else if (method === 'SETUP' && url.endsWith('trackID=3')) { listens = true; reply(200, { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1', Session: '1234;timeout=60' }); }
        else if (method === 'SETUP') reply(200, { Transport: 'RTP/AVP/TCP;unicast;interleaved=0-1', Session: '1234;timeout=60' });
        else if (method === 'PLAY') {
          reply(200, { Session: '1234' });
          if (listens) { // only the sound, as Opus
            cam.talking += 1;
            voice = setInterval(() => { const h = Buffer.alloc(16); h[0] = 0x24; h.writeUInt16BE(12 + cam.opus.length, 2); h[4] = 0x80; h[5] = 111; s.write(Buffer.concat([h, cam.opus])); }, 20);
            continue;
          }
          cam.playing += 1; cam.sessions += 1;
          let n = 0;
          timer = setInterval(() => { const p = pictures[n % pictures.length]; p.forEach((x, i) => send(x, i === p.length - 1)); n += 1; clock += 4500; }, 50);
        } else reply(200);
      }
    });
    sockets.add(s);
  });
  await Promise.all([web, stream].map((x) => new Promise((r) => { x.listen(0, '127.0.0.1', r); })));
  Object.assign(cam, { port: web.address().port, rtsp: stream.address().port, async close() { web.closeAllConnections(); cam.drop(); await Promise.all([web, stream].map((x) => new Promise((r) => { x.close(r); }))); } });
  return cam;
}
