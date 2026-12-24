// A pretend ONVIF camera that turns, on top of the live video of the pretend Hikvision camera.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { hikvision } from './fake-camera.js';

export async function onvifCamera({ password = 'secret1', lenses = 1, h264 = true, events = true, clock = 0, mac = 'AA:BB:CC:00:11:22' } = {}) {
  const video = await hikvision({ password });
  const cam = { video, wrong: 0, password, followers: new Map(), moves: [], stills: 0, asked: [], clock };
  let waiting = [];
  let count = 0;
  /** Something happens: `data` is what the camera says about it. */
  cam.event = (topic, data, source = 'VideoSource_1') => {
    const text = `<wsnt:NotificationMessage><wsnt:Topic Dialect="http://www.onvif.org/ver10/tev/topicExpression/ConcreteSet">tns1:${topic}</wsnt:Topic><wsnt:Message><tt:Message UtcTime="2026-12-24T10:00:00Z" PropertyOperation="Changed"><tt:Source><tt:SimpleItem Name="VideoSourceConfigurationToken" Value="${source}"/></tt:Source><tt:Data>${Object.entries(data).map(([k, v]) => `<tt:SimpleItem Name="${k}" Value="${v}"/>`).join('')}</tt:Data></tt:Message></wsnt:Message></wsnt:NotificationMessage>`;
    const [w] = waiting.splice(0, 1);
    w?.(text);
  };
  const profile = (lens, name, encoding, width) => `<trt:Profiles fixed="true" token="${name}_${lens}&amp;x"><tt:Name>${name}</tt:Name><tt:VideoSourceConfiguration token="VideoSource_${lens}"><tt:Name>v</tt:Name><tt:SourceToken>Lens_${lens}</tt:SourceToken></tt:VideoSourceConfiguration><tt:VideoEncoderConfiguration token="e"><tt:Encoding>${encoding}</tt:Encoding><tt:Resolution><tt:Width>${width}</tt:Width><tt:Height>100</tt:Height></tt:Resolution></tt:VideoEncoderConfiguration>${lens === 1 ? '<tt:PTZConfiguration token="p"><tt:DefaultContinuousPanTiltVelocitySpace>u</tt:DefaultContinuousPanTiltVelocitySpace><tt:DefaultContinuousZoomVelocitySpace>u</tt:DefaultContinuousZoomVelocitySpace></tt:PTZConfiguration>' : ''}</trt:Profiles>`;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (req.url === '/snap.jpg?ch=1') {
        if (!/^Basic /.test(req.headers.authorization ?? '')) { res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }).end(); return; }
        cam.stills += 1;
        res.writeHead(200, { 'Content-Type': 'image/jpeg' }).end(Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
        return;
      }
      const reply = (xml, status = 200) => { if (!res.writableEnded) res.writeHead(status, { 'Content-Type': 'application/soap+xml' }).end(`<?xml version="1.0"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://www.w3.org/2003/05/soap-envelope"><SOAP-ENV:Body>${xml}</SOAP-ENV:Body></SOAP-ENV:Envelope>`); };
      const fault = (code, text) => reply(`<SOAP-ENV:Fault><SOAP-ENV:Code><SOAP-ENV:Subcode><SOAP-ENV:Value>${code}</SOAP-ENV:Value></SOAP-ENV:Subcode></SOAP-ENV:Code><SOAP-ENV:Reason><SOAP-ENV:Text xml:lang="en">${text}</SOAP-ENV:Text></SOAP-ENV:Reason></SOAP-ENV:Fault>`, 400);
      const ask = /<s:Body><(\w+)/.exec(body)?.[1];
      cam.asked.push(ask);
      const now = new Date(Date.now() + cam.clock);
      if (ask === 'GetSystemDateAndTime') { reply(`<tds:GetSystemDateAndTimeResponse><tds:SystemDateAndTime><tt:UTCDateTime><tt:Time><tt:Hour>${now.getUTCHours()}</tt:Hour><tt:Minute>${now.getUTCMinutes()}</tt:Minute><tt:Second>${now.getUTCSeconds()}</tt:Second></tt:Time><tt:Date><tt:Year>${now.getUTCFullYear()}</tt:Year><tt:Month>${now.getUTCMonth() + 1}</tt:Month><tt:Day>${now.getUTCDate()}</tt:Day></tt:Date></tt:UTCDateTime></tds:SystemDateAndTime></tds:GetSystemDateAndTimeResponse>`); return; }
      const get = (n) => new RegExp(`<wss?[eu]:${n}(?: [^>]*)?>([^<]*)<`).exec(body)?.[1] ?? '';
      const good = createHash('sha1').update(Buffer.from(get('Nonce'), 'base64')).update(get('Created')).update(cam.password).digest('base64');
      if (get('Username') !== 'viewer' || get('Password') !== good || Math.abs(Date.parse(get('Created')) - now) > 5000) { cam.wrong += 1; fault('ter:NotAuthorized', 'Sender not Authorized'); return; }
      const self = 'http://10.9.9.9/onvif'; // an address that can't be reached from the app
      const lens = /<ProfileToken>\w+?_(\d)&amp;x</.exec(body)?.[1];
      if (ask === 'GetDeviceInformation') reply('<tds:Manufacturer>Amcrest</tds:Manufacturer><tds:Model>IP4M-1041</tds:Model><tds:SerialNumber>1</tds:SerialNumber>');
      else if (ask === 'GetNetworkInterfaces') reply(`<tt:HwAddress>${mac}</tt:HwAddress>`);
      else if (ask === 'GetCapabilities') reply(`<tds:Capabilities><tt:Device><tt:XAddr>${self}/device_service</tt:XAddr></tt:Device>${events ? `<tt:Events><tt:XAddr>${self}/events</tt:XAddr></tt:Events>` : ''}<tt:Media><tt:XAddr>${self}/media</tt:XAddr></tt:Media><tt:PTZ><tt:XAddr>${self}/ptz</tt:XAddr></tt:PTZ></tds:Capabilities>`);
      else if (ask === 'GetProfiles') reply(Array.from({ length: lenses }, (_, i) => `${profile(i + 1, 'Main', h264 ? 'H264' : 'H265', 2560)}${profile(i + 1, 'Tiny', 'JPEG', 320)}${profile(i + 1, 'Sub', h264 ? 'H264' : 'H265', 640)}`).join(''));
      else if (ask === 'GetStreamUri') { if (lens) reply(`<tt:Uri>rtsp://10.9.9.9:${video.rtsp}/Streaming/Channels/${/<ProfileToken>Main/.test(body) ? 101 : 102}?a=1&amp;b=2</tt:Uri>`); else fault('ter:NoProfile', 'No such profile'); }
      else if (ask === 'GetSnapshotUri') reply('<tt:Uri>http://10.9.9.9/snap.jpg?ch=1</tt:Uri>');
      else if (ask === 'GetPresets') reply('<tptz:Preset token="1"><tt:Name>Gate &amp; path</tt:Name><tt:PTZPosition><tt:PanTilt x="0" y="0"/></tt:PTZPosition></tptz:Preset><tptz:Preset token="2"><tt:Name>Preset2</tt:Name></tptz:Preset>');
      else if (['ContinuousMove', 'Stop', 'GotoPreset'].includes(ask)) { cam.moves.push([ask, /<PanTilt[^>]*x="([^"]*)" y="([^"]*)"/.exec(body)?.slice(1).join() ?? /<Zoom[^>]*x="([^"]*)"/.exec(body)?.[1] ?? /<PresetToken>([^<]*)/.exec(body)?.[1] ?? '']); reply('<ok/>'); }
      else if (ask === 'GetEventProperties') reply('<wstop:TopicSet><tns1:RuleEngine><CellMotionDetector><Motion wstop:topic="true"/></CellMotionDetector><MyRuleDetector><PeopleDetect wstop:topic="true"/></MyRuleDetector></tns1:RuleEngine></wstop:TopicSet>');
      else if (ask === 'CreatePullPointSubscription') { count += 1; cam.followers.set(String(count), true); reply(`<tev:SubscriptionReference><wsa5:Address>${self}/pull</wsa5:Address><wsa5:ReferenceParameters><dom0:SubscriptionId xmlns:dom0="x">${count}</dom0:SubscriptionId></wsa5:ReferenceParameters></tev:SubscriptionReference>`); }
      else if (!cam.followers.has(/<dom0:SubscriptionId[^>]*>(\d+)</.exec(body)?.[1])) fault('ter:InvalidArgVal', 'Unknown subscription');
      else if (ask === 'Unsubscribe') { cam.followers.delete(/<dom0:SubscriptionId[^>]*>(\d+)</.exec(body)[1]); reply('<ok/>'); }
      else if (ask === 'PullMessages') waiting.push((text) => reply(`<tev:PullMessagesResponse>${text}</tev:PullMessagesResponse>`));
      else fault('ter:ActionNotSupported', 'Not here');
    });
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  Object.defineProperty(cam, 'waiting', { get: () => waiting.length });
  return Object.assign(cam, { port: server.address().port, forget() { cam.followers.clear(); const all = waiting; waiting = []; server.closeAllConnections(); return all.length; }, async close() { server.closeAllConnections(); await Promise.all([video.close(), new Promise((r) => { server.close(r); })]); } });
}
