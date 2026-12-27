// Connects one screen straight to a camera whose maker only offers live video as a call (WebRTC), such as Ring and Nest.
// The app only passes on who can be reached where; the picture and the sound go between the maker and the screen.
//   the screen says { type: 'offer', sdp }, and { type: 'speak' } when someone starts talking
//   the answer is { type: 'answer', sdp }, or { type: 'problem', message }
import { UserError } from './core/errors.js';

const LOST = 'The camera didn’t answer. Please try again.';
const LONGEST = 10 * 60_000; // someone may forget it, and that would empty a battery
const PATIENCE = 20_000;

export function liveCall(ws, hub, params, { longest = LONGEST } = {}) {
  const say = (message) => { if (ws.readyState === 1) ws.send(JSON.stringify(message)); };
  const stop = (message) => { say({ type: 'problem', message }); ws.close(); };
  let call = null;
  let asked = false;
  let gone = false;
  const timer = setTimeout(() => stop(LOST), PATIENCE);
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  ws.on('error', () => {});
  const end = () => { const mine = call; call = null; Promise.resolve(mine?.end()).catch((e) => hub.log('the call with the camera didn’t end well:', e.message)); };
  ws.on('close', () => { gone = true; clearTimeout(timer); end(); });

  const device = hub.data.devices[params.get('id')];
  const api = device && hub.runtime.get(device.connId)?.api;
  if (!device?.meta.live || !api?.live) { stop(device ? LOST : 'That camera isn’t here any more.'); return; }
  ws.on('message', async (raw) => {
    let message;
    try { message = JSON.parse(raw); } catch { return; }
    try {
      if (message.type === 'speak') { await call?.speak?.(); return; }
      if (message.type !== 'offer' || typeof message.sdp !== 'string' || message.sdp.length > 60_000 || asked) return;
      asked = true;
      const made = await api.live(device.nativeId, message.sdp);
      call = made;
      if (gone) { end(); return; }
      clearTimeout(timer);
      const limit = setTimeout(() => stop('The live picture stops after a while, so it doesn’t empty a battery.'), longest);
      ws.on('close', () => clearTimeout(limit));
      say({ type: 'answer', sdp: made.answer });
    } catch (e) {
      hub.log('no live picture:', e.message);
      if (!gone) stop(e instanceof UserError ? e.message : LOST);
    }
  });
}
