// Hearing and talking at a door. The sound goes through the app, so it works with any brand that can carry it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Download, Ear, Lock, Mic, MicOff, PhoneOff } from 'lucide-preact';
import { app, pretendCamera, rpc } from './client.js';
import { phone } from './native.js';
import { joinCall } from './live-call.js';
import { NotesButton } from './notes.jsx';
import { Button, Sheet } from './ui.jsx';

const RATE = 8000;
/** G.711 µ-law to sound. */
const LOUDNESS = Float32Array.from({ length: 256 }, (_, i) => { const b = ~i & 255; const v = ((((b & 15) << 3) + 132) << ((b >> 4) & 7)) - 132; return (b & 128 ? -v : v) / 32768; });
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export const micProblem = (e) => ({ NotAllowedError: 'The microphone is blocked. Allow it for this page in your browser’s settings, then try again.', NotFoundError: 'No microphone was found.' }[e.name] ?? 'The microphone couldn’t be used. Close other apps that use it, then try again.');
export const openMicrophone = () => navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

/** One conversation. `tell` gets { on, mic, problem }. The microphone comes in as a stream, or not at all when someone only listens. */
function converse(id, tell) {
  const sound = new (globalThis.AudioContext ?? globalThis.webkitAudioContext)();
  sound.resume();
  const socket = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/talk?${new URLSearchParams({ id })}`);
  socket.binaryType = 'arraybuffer';
  let next = 0; // when the next piece should be heard
  let mic = null;
  let over = false;
  let why = '';
  const mute = () => { mic?.stream.getTracks().forEach((t) => t.stop()); mic?.node?.disconnect(); mic?.from?.disconnect(); mic = null; };
  const end = (message = '') => { if (over) return; over = true; mute(); socket.close(); sound.close(); tell({ on: '', mic: false, problem: message }); };
  socket.onmessage = ({ data }) => {
    if (typeof data === 'string') {
      const about = JSON.parse(data);
      if (about.type === 'ready') tell((s) => ({ ...s, on: 'yes' })); else why = about.message;
      return;
    }
    const heard = new Uint8Array(data);
    const piece = sound.createBuffer(1, heard.length, RATE);
    piece.getChannelData(0).set(Array.from(heard, (b) => LOUDNESS[b]));
    const now = sound.currentTime;
    // A little in hand hides a hiccup in the Wi-Fi. When it grows, skip ahead to stay close to now.
    if (next > now + 0.6) return;
    if (next < now) next = now + 0.12;
    const player = sound.createBufferSource();
    player.buffer = piece;
    player.connect(sound.destination);
    player.start(next);
    next += piece.duration;
  };
  socket.onclose = () => end(why || 'The connection with the door was lost. Please try again.');
  return {
    end, mute,
    async speak(stream) {
      mute();
      const mine = { stream };
      mic = mine;
      try {
        await sound.audioWorklet.addModule('/microphone.js');
        if (mic !== mine) return;
        mine.from = sound.createMediaStreamSource(stream);
        mine.node = new AudioWorkletNode(sound, 'microphone', { numberOfOutputs: 0 });
        mine.node.port.onmessage = ({ data }) => { if (mic === mine && socket.readyState === 1) socket.send(data); };
        mine.from.connect(mine.node);
      } catch (e) { mute(); throw e; }
    },
  };
}
const pretend = (tell) => { const t = setTimeout(() => tell((s) => ({ ...s, on: 'yes' })), 600); return { end() { clearTimeout(t); tell({ on: '', mic: false, problem: '' }); }, mute() {}, async speak() {} }; };

/** Buttons to hear and talk to whoever is at the door. */
export function Talk({ d, onEnd }) {
  const [state, tell] = useState({ on: '', mic: false, problem: '' });
  const [help, setHelp] = useState('');
  const line = useRef(null);
  const here = useRef(true);
  const stop = () => { line.current?.end(); line.current = null; };
  // Nobody should be heard after they've put their phone away.
  useEffect(() => {
    here.current = true;
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { here.current = false; document.removeEventListener('visibilitychange', hidden); stop(); };
  }, [d.id]);
  const open = () => {
    tell({ on: 'soon', mic: false, problem: '' });
    const mine = (pretendCamera ? pretend : (t) => (d.meta.live ? joinCall : converse)(d.id, t))((s) => { if (here.current) tell(s); });
    line.current = mine;
    return mine;
  };
  const listen = () => { if (d.meta.talk || d.meta.hear) open(); else setHelp('off'); };
  const talk = async () => {
    if (!d.meta.talk) { setHelp('off'); return; }
    if (!pretendCamera && !(window.isSecureContext && navigator.mediaDevices)) { setHelp('address'); return; }
    // Browsers only start sound right after a tap, so the line opens before the question about the microphone.
    const mine = state.on ? line.current : open();
    let stream = null;
    try {
      stream = pretendCamera ? null : await openMicrophone();
      if (line.current !== mine || !here.current || document.hidden) { stream?.getTracks().forEach((t) => t.stop()); return; }
      await mine.speak(stream);
      tell((s) => (s.on ? { ...s, mic: true, problem: '' } : s));
    } catch (e) { tell((s) => ({ ...s, problem: micProblem(e) })); }
  };
  const mute = () => { line.current?.mute(); tell((s) => ({ ...s, mic: false })); };
  return <>
    {d.meta.talk !== false && (state.mic ? <Button icon={MicOff} onClick={mute}>Mute</Button> : <Button tone={state.on ? 'primary' : 'plain'} icon={Mic} aria-label={`Talk at ${d.name}`} onClick={talk}>Talk</Button>)}
    {state.on ? <Button tone="danger" icon={PhoneOff} onClick={() => { stop(); onEnd?.(); }}>End</Button> : <Button icon={Ear} aria-label={`Listen at ${d.name}`} onClick={listen}>Listen</Button>}
    {(state.on || state.problem) && <p class="talk-note" role="status">{state.problem || (state.on === 'soon' ? 'Connecting…' : state.mic ? <><Mic size={16} aria-hidden="true" />They can hear you</> : <><Ear size={16} aria-hidden="true" />{`Listening${d.meta.talk === false ? '' : '. They can’t hear you'}`}</>)}</p>}
    {help === 'off' && <Sheet title="No sound yet" sub={d.name} onClose={() => setHelp('')}><p>This door isn’t set up for sound, or can’t carry it. Its instructions say what it needs.</p><NotesButton type={app.home.connections.find((c) => c.id === d.connId)?.type} /></Sheet>}
    {help === 'address' && <SecureAddress onClose={() => setHelp('')} />}
  </>;
}

/** How to get to the address where the microphone works. */
export function SecureAddress({ onClose }) {
  const [to, setTo] = useState(null);
  const [wrong, setWrong] = useState('');
  useEffect(() => { rpc('secure.prepare').then(setTo, (e) => setWrong(e.message)); }, []);
  const open = to && <a class="btn btn-primary" href={to.url + location.hash}><Lock size={20} aria-hidden="true" />Open the secure address</a>;
  if (phone) return <Sheet title="The microphone can’t be used yet" onClose={onClose}><p>Phones only allow it on Porchlight’s secure address, and the app couldn’t reach that. Update Porchlight in your home, and check that nothing blocks port 8343 on its computer. Then close this app and open it again.</p></Sheet>;
  return <Sheet title="One more step for the microphone" sub="Once for each phone or computer" onClose={onClose}>
    {wrong && <p class="notice" role="alert">{wrong}</p>}
    {to && <><p>Browsers only let a page use the microphone on a secure address. Porchlight has one, with a certificate it made itself.</p>
      {isApple ? <ol class="how">
        <li><p>Download the certificate and choose Allow.</p><a class="btn btn-plain" href="/porchlight.crt"><Download size={20} aria-hidden="true" />Download the certificate</a></li>
        <li>Open the Settings app, tap Profile Downloaded near the top, and choose Install.</li>
        <li>Still in Settings, go to General, About, Certificate Trust Settings, and switch on “{to.name}”.</li>
        <li><p>Come back here and open the secure address. Use that one from now on.</p>{open}</li>
      </ol> : <ol class="how">
        <li><p>Open the secure address.</p>{open}</li>
        <li>Your browser warns that the connection isn’t private, because it doesn’t know this certificate. For this address it’s safe to go on: choose Advanced, then Continue or Proceed.</li>
        <li>Use the microphone again. Bookmark that page, so you don’t have to do this again.</li>
      </ol>}
      <p class="help">The certificate is only accepted for addresses inside a home network, not for other websites.</p></>}
  </Sheet>;
}
