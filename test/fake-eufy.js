// A pretend eufy-security-ws, started by the add-on's own script like the real one. The test tells it what happens with
// messages that start with "test.", which the real one doesn't know.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { WebSocketServer } from 'ws';
import { pictures } from './fake-camera.js';

const option = (name) => process.argv[process.argv.indexOf(name) + 1];
const account = JSON.parse(readFileSync(option('--config'), 'utf8'));
const trusted = join(dirname(option('--config')), 'persistent.json');
const s = { connected: false, question: '', codec: 'H264', streaming: null, starts: 0, stops: 0 };
const server = new WebSocketServer({ port: Number(option('--port')), host: option('--host') });
const listeners = new Set();
const tell = (event) => { for (const ws of listeners) ws.send(JSON.stringify({ type: 'event', event })); };
const picture = (text) => ({ data: Buffer.from(text), type: { ext: 'jpg', mime: 'image/jpeg' } });
const DEVICES = {
  T8210: { commands: ['start_livestream', 'stop_livestream'], properties: { name: 'Front door', model: 'T8210', ringing: false, motionDetected: false, personDetected: false, picture: picture('the first photo') } },
  T8113: { commands: ['start_livestream'], properties: { name: 'Garden', model: 'T8113', motionDetected: false, petDetected: false, picture: '' } },
  T8010: { commands: [], properties: { name: 'Base', model: 'T8010' } },
};
function connect({ verifyCode, captcha } = {}) {
  const no = (code) => tell({ source: 'driver', event: 'connectionError', error: { name: 'ApiResponseCodeError', context: { code, message: '' } } });
  if (account.password !== 'secret1') { no(26006); return; }
  if (!existsSync(trusted) && verifyCode !== '123456') {
    if (verifyCode) { no(26050); return; }
    if (captcha?.captchaCode !== 'abcd') { s.question = 'letters'; tell({ source: 'driver', event: 'captcha request', captchaId: 'c1', captcha: 'data:image/png;base64,AAAA' }); return; }
    s.question = 'code';
    no(undefined); // which the real one says too, just before it asks
    tell({ source: 'driver', event: 'verify code' });
    return;
  }
  writeFileSync(trusted, '{}');
  s.connected = true;
  tell({ source: 'driver', event: 'connected' });
}
function stream(serialNumber) {
  s.starts += 1;
  tell({ source: 'device', event: 'livestream started', serialNumber });
  let n = 0;
  s.streaming = setInterval(() => {
    const buffer = Buffer.concat(pictures[n % pictures.length].flatMap((p) => [Buffer.from([0, 0, 0, 1]), p]));
    tell({ source: 'device', event: 'livestream video data', serialNumber, buffer, metadata: { videoCodec: s.codec, videoFPS: 15 } });
    n += 1;
  }, 10);
}
const halt = (serialNumber) => { clearInterval(s.streaming); s.streaming = null; s.stops += 1; tell({ source: 'device', event: 'livestream stopped', serialNumber }); };
const does = {
  'set_api_schema': () => ({}),
  'start_listening': (m, ws) => {
    listeners.add(ws);
    if (s.question && !s.connected) setImmediate(() => tell(s.question === 'code' ? { source: 'driver', event: 'verify code' } : { source: 'driver', event: 'captcha request', captchaId: 'c1', captcha: 'data:image/png;base64,AAAA' }));
    return { state: { driver: { connected: s.connected, pushConnected: s.connected }, stations: [], devices: s.connected ? Object.keys(DEVICES) : [] } };
  },
  'driver.is_connected': () => ({ connected: s.connected }),
  'driver.connect': () => { connect(); return {}; },
  'driver.set_verify_code': (m) => { s.question = ''; connect(m); return {}; },
  'driver.set_captcha': (m) => { s.question = ''; connect({ captcha: { captchaCode: m.captcha, captchaId: m.captchaId } }); return {}; },
  'device.get_commands': (m) => DEVICES[m.serialNumber],
  'device.get_properties': (m) => ({ serialNumber: m.serialNumber, properties: DEVICES[m.serialNumber].properties }),
  'device.start_livestream': (m) => { stream(m.serialNumber); return { async: true }; },
  'device.stop_livestream': (m) => { if (s.streaming) halt(m.serialNumber); return { async: true }; },
  'test.event': (m) => { tell(m.event); return {}; },
  'test.codec': (m) => { s.codec = m.codec; return {}; },
  'test.halt': () => { halt('T8210'); return {}; },
  'test.about': () => ({ starts: s.starts, stops: s.stops, streaming: Boolean(s.streaming), account }),
};
server.on('connection', (ws) => {
  ws.on('close', () => listeners.delete(ws));
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    const known = does[m.command];
    ws.send(JSON.stringify(known ? { type: 'result', success: true, messageId: m.messageId, result: known(m, ws) } : { type: 'result', success: false, messageId: m.messageId, errorCode: 'unknown_command' }));
  });
  ws.send(JSON.stringify({ type: 'version', driverVersion: '4.1.1', serverVersion: '3.1.0', minSchemaVersion: 0, maxSchemaVersion: 21 }));
});
server.on('listening', () => connect());
