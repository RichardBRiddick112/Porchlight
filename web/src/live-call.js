// The live picture and sound of cameras whose maker only offers them as a call (WebRTC), such as Ring and Nest.
const GATHERING = 2000;
// These tell this screen by which address it's known outside, so the maker's own computers can reach it.
const HELPERS = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.kinesisvideo.us-east-1.amazonaws.com:443'] }];

const calls = new Map(); // device id -> the call on the screen

/** Everything has to be in one message, because the maker doesn't take more later. */
const gathered = (pc) => new Promise((resolve) => {
  if (pc.iceGatheringState === 'complete') { resolve(); return; }
  const done = () => { clearTimeout(t); resolve(); };
  const t = setTimeout(done, GATHERING);
  pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') done(); });
});

/** Shows a camera in `video` until the function it returns is called. `tell` gets the same as in camera.jsx, and `lost` when it can't go on by itself. */
export function liveCall({ d, video, tell }) {
  let over = false;
  const stream = new MediaStream();
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/call?${new URLSearchParams({ id: d.id })}`);
  const pc = new RTCPeerConnection({ iceServers: HELPERS, bundlePolicy: 'max-bundle' });
  const ends = new Set();
  const stop = (message) => {
    if (over) return;
    over = true;
    for (const f of ends) f(message);
    if (calls.get(d.id) === call) calls.delete(d.id);
    pc.close();
    socket.close();
    video.muted = true;
    video.srcObject = null;
    if (message) tell({ mode: '', message, lost: true });
  };
  // Nest wants exactly these three, in this order.
  const voice = pc.addTransceiver('audio', { direction: d.meta.talk ? 'sendrecv' : 'recvonly' });
  pc.addTransceiver('video', { direction: 'recvonly' });
  pc.createDataChannel('data');
  pc.ontrack = ({ track }) => { stream.addTrack(track); video.srcObject = stream; video.play().catch(() => {}); };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed') stop('The picture didn’t come through. Please try again.'); };
  const playing = () => tell({ mode: 'video', message: '' });
  video.addEventListener('playing', playing);
  ends.add(() => video.removeEventListener('playing', playing));

  socket.onmessage = async ({ data }) => {
    const about = JSON.parse(data);
    if (about.type === 'problem') stop(about.message);
    else if (about.type === 'answer') try { await pc.setRemoteDescription({ type: 'answer', sdp: about.sdp }); } catch { stop('This browser can’t show this camera. Try another one.'); }
  };
  socket.onclose = () => stop('The connection was lost. Please try again.');
  socket.onopen = async () => {
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (!over) socket.send(JSON.stringify({ type: 'offer', sdp: pc.localDescription.sdp }));
  };
  const call = {
    hear(on) { video.muted = !on; },
    async say(track) { await voice.sender.replaceTrack(track); if (track) socket.send(JSON.stringify({ type: 'speak' })); },
    onEnd(f) { ends.add(f); return () => ends.delete(f); },
  };
  calls.set(d.id, call);
  return () => stop('');
}

/** Talking and listening in the call that's already on the screen. Works like `converse` in talk.jsx. */
export function joinCall(id, tell) {
  const call = calls.get(id);
  let mic = null;
  let over = false;
  const mute = () => { mic?.getTracks().forEach((t) => t.stop()); mic = null; call?.say(null).catch(() => {}); };
  const end = (problem = '') => { if (over) return; over = true; mute(); call?.hear(false); leave?.(); tell({ on: '', mic: false, problem }); };
  const leave = call?.onEnd((message) => end(message || ''));
  if (call) { call.hear(true); tell((s) => ({ ...s, on: 'yes' })); } else end('Wait until the live picture is there, then try again.');
  return { end, mute, async speak(stream) { if (over) return; mute(); mic = stream; await call.say(stream.getAudioTracks()[0]); } };
}
