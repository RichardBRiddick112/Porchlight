// Carries sound between a door and one screen. Both ways it's the plain telephone sound every intercom knows: G.711 µ-law, 8000 samples a second.
// First comes a line of JSON: { type: 'ready' }, or { type: 'problem', message }.
import { UserError } from './core/errors.js';

const LOST = 'The connection with the door was lost. Please try again.';
const busy = new Set(); // one conversation at each door

export function talkAt(ws, hub, params) {
  const id = params.get('id');
  const say = (message) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
  const stop = (message) => { say({ type: 'problem', message }); ws.close(); };
  const device = hub.data.devices[id];
  const api = device && hub.runtime.get(device.connId)?.api;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  if (!api?.talk || !device.meta.talk) { stop(device ? 'This door can’t carry sound right now.' : 'That door isn’t here any more.'); return; }
  if (busy.has(id)) { stop('Someone else in your home is already talking at this door.'); return; }
  busy.add(id);
  let link = null;
  let gone = false;
  ws.on('close', () => { gone = true; busy.delete(id); link?.close(); });
  ws.on('message', (sound, isBinary) => { if (isBinary) link?.say(sound); });
  api.talk(device.nativeId, (sound) => { if (ws.readyState === 1 && ws.bufferedAmount < 32_000) ws.send(sound); }).then((l) => {
    link = l;
    if (gone) { l.close(); return; }
    say({ type: 'ready' });
    l.done.then(() => { if (!gone) stop(LOST); });
  }, (e) => { hub.log('no sound from the door:', e.message); if (!gone) stop(e instanceof UserError ? e.message : LOST); });
}
