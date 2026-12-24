// Passes a camera's live picture on to one screen. First comes a line of JSON that says what follows, then the pictures:
//   { type: 'video', codec }  then pieces of MP4
//   { type: 'stills' }        then JPEG pictures
//   { type: 'problem', message } when there's nothing to see
import { UserError } from './core/errors.js';

const TOO_FAR_BEHIND = 3 * 1024 * 1024;
const LOST = 'The camera isn’t sending a picture right now. Trying again…';

export function showCamera(ws, hub, params) {
  const say = (message) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
  const stop = (message) => { say({ type: 'problem', message }); ws.close(); };
  let leave = () => {};
  let gone = false;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  ws.on('close', () => { gone = true; leave(); });

  const device = hub.data.devices[params.get('id')];
  const api = device && hub.runtime.get(device.connId)?.api;
  if (device?.kind !== 'camera' || !api?.watch) { stop(device ? LOST : 'That camera isn’t here any more.'); return; }

  function watch(quality) {
    let skipping = false;
    let began = quality === 'stills';
    if (began) say({ type: 'stills' });
    leave = api.watch(device.nativeId, quality, {
      start(codec, first) { began = true; say({ type: 'video', codec }); if (ws.readyState === 1) ws.send(first); },
      data(bytes, key) {
        // A slow connection skips ahead to the next whole picture instead of falling further behind.
        if (ws.bufferedAmount > TOO_FAR_BEHIND) skipping = true;
        else if (key) skipping = false;
        if (!skipping && ws.readyState === 1) ws.send(bytes);
      },
      end(e) {
        if (gone) return;
        if (e && e.code !== 'password' && !began) { hub.log('no video from the camera:', e.message); watch('stills'); return; }
        stop(e instanceof UserError ? e.message : LOST);
      },
    });
    if (gone) leave();
  }
  watch(params.has('stills') || !device.meta.video ? 'stills' : params.has('sharp') && device.meta.sharp ? 'sharp' : 'small');
}
