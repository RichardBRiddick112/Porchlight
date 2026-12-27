// Talking to the home. It's all sound: what someone said and the answer are never on the screen, only a light that shows whose turn it is.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Mic, X } from 'lucide-preact';
import { pretendVoice, rpc, toast, useApp } from './client.js';
import { Ear, RATE, wav } from './ear.js';
import { micProblem, openMicrophone, SecureAddress } from './talk.jsx';

const SAYS = { listening: 'Listening', thinking: 'One moment', speaking: 'Answering' };
const screenId = `${Date.now()}-${Math.random().toString(36).slice(2)}`; // one conversation for each open screen
const speech = globalThis.speechSynthesis;

let turn = null; // the conversation that's going on
let place = null; // the room that's on the screen
let show = () => {};

/** What the microphone hears until someone stops talking. Resolves to a recording, or null if nobody said anything. */
async function record(mine) {
  if (pretendVoice) return pretendVoice(mine);
  const stream = await openMicrophone();
  const pieces = [];
  let from;
  let node;
  try {
    if (mine.over) return null;
    await mine.sound.resume();
    await mine.sound.audioWorklet.addModule('/recorder.js');
    from = mine.sound.createMediaStreamSource(stream);
    node = new AudioWorkletNode(mine.sound, 'recorder', { numberOfOutputs: 0 });
    const ear = new Ear();
    const heard = await new Promise((resolve) => {
      mine.stopListening = () => resolve(ear.spoke);
      stream.getTracks()[0].onended = () => resolve(ear.spoke);
      node.port.onmessage = ({ data }) => {
        pieces.push(data);
        const loudness = Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length) / 32768;
        mine.glow?.(Math.min(1, loudness * 7));
        const end = ear.hear(loudness, data.length / RATE);
        if (end) resolve(end === 'done');
      };
      from.connect(node);
    });
    return heard ? wav(pieces) : null;
  } finally {
    // Off before the answer, or an iPhone plays it through the little speaker for calls.
    mine.stopListening = null;
    stream.getTracks().forEach((t) => t.stop());
    node?.disconnect();
    from?.disconnect();
  }
}

/** Says it in the phone's own voice. Only a browser that can't speak shows it instead, because otherwise nobody would know. */
function speak(mine, text) {
  if (!speech) { toast(text); return Promise.resolve(); }
  return new Promise((resolve) => {
    let began = false;
    const words = new SpeechSynthesisUtterance(text);
    const end = () => { clearTimeout(late); clearTimeout(stuck); mine.stopSpeaking = null; resolve(); };
    const silent = () => { speech.cancel(); toast(text); end(); };
    const late = setTimeout(() => { if (!began) silent(); }, 4000);
    const stuck = setTimeout(() => { speech.cancel(); end(); }, 8000 + text.length * 150); // some browsers never say that they're done
    words.onstart = () => { began = true; clearTimeout(late); };
    words.onend = end;
    words.onerror = (e) => { if (began || mine.over || ['canceled', 'interrupted'].includes(e.error)) end(); else silent(); };
    mine.words = words; // or it can be cleaned up while it's still speaking
    mine.stopSpeaking = () => { end(); speech.cancel(); };
    speech.cancel();
    speech.speak(words);
  });
}

function stop() {
  const mine = turn;
  if (!mine) return;
  mine.over = true;
  turn = null;
  mine.stopListening?.();
  mine.stopSpeaking?.();
  mine.sound?.close();
  show('');
}

async function converse(mine) {
  const go = (phase) => { if (!mine.over) { mine.phase = phase; show(phase); } };
  let followUp = false;
  try {
    for (;;) {
      go('listening');
      const sound = await record(mine);
      if (mine.over) return;
      if (!sound) {
        // After a question of its own, silence just means "never mind".
        if (!followUp) { go('speaking'); await speak(mine, 'I didn’t hear anything. Tap the microphone and try again.'); }
        break;
      }
      go('thinking');
      const { say, question } = await rpc('voice.say', { sound, roomId: place, talk: screenId });
      if (mine.over) return;
      go('speaking');
      mine.again = false;
      await speak(mine, say);
      if (mine.over || (!question && !mine.again)) break;
      followUp = !mine.again;
    }
  } catch (e) {
    if (mine.over) return;
    const why = mine.phase === 'listening' ? micProblem(e) : e.message;
    go('speaking');
    await speak(mine, why);
  } finally { if (turn === mine) stop(); }
}

/** Has to run right in the tap, because browsers only allow sound and the microphone then. */
function begin() {
  stop();
  if (!pretendVoice && !(window.isSecureContext && navigator.mediaDevices)) { show('address'); return; }
  const mine = { sound: pretendVoice ? null : new (globalThis.AudioContext ?? globalThis.webkitAudioContext)() };
  mine.sound?.resume();
  speech?.speak(new SpeechSynthesisUtterance('')); // so an iPhone also lets the answer be heard
  turn = mine;
  converse(mine);
}

/** While it listens, a tap means "that was it". While it answers, it means "wait, I want to say something". */
function tap() {
  if (turn?.phase === 'listening') { if (turn.stopListening) turn.stopListening(); else stop(); }
  if (turn?.phase === 'speaking' && turn.stopSpeaking) { turn.again = true; turn.stopSpeaking(); }
}

/** The microphone, once the owner chose an AI. */
export function VoiceButton({ head }) {
  const { home } = useApp();
  if (!home?.voice) return null;
  return <>{!head && <span class="voice-fade" aria-hidden="true" />}<button type="button" class={head ? 'zone-button voice-head' : 'voice-button'} aria-label="Talk to your home" onClick={begin}><Mic size={head ? 20 : 26} strokeWidth={head ? 2 : 1.6} aria-hidden="true" /></button></>;
}

/** The light in the middle of the screen while someone talks with the home. */
export function VoiceStage({ roomId }) {
  const { home } = useApp();
  const [phase, setPhase] = useState('');
  const ref = useRef();
  const talking = Object.hasOwn(SAYS, phase);
  place = roomId || null;
  useEffect(() => {
    show = setPhase;
    // Nobody should be heard after they've put their phone away.
    const hidden = () => { if (document.hidden) stop(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); stop(); show = () => {}; };
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!talking || !el) return undefined;
    el.showModal();
    if (turn) turn.glow = (n) => el.style.setProperty('--loud', n.toFixed(2));
    return () => el.close();
  }, [talking]);
  if (phase === 'address') return <SecureAddress onClose={() => setPhase('')} />;
  if (!talking) return null;
  return <dialog ref={ref} class={`voice-stage is-${phase}`} aria-label="Talking to your home" onCancel={(e) => { e.preventDefault(); stop(); }}>
    <button type="button" class="voice-light" aria-label={phase === 'listening' ? 'Listening. Tap when you’re done' : phase === 'speaking' ? 'Answering. Tap to say something' : SAYS[phase]} onClick={tap}><i aria-hidden="true" /><i aria-hidden="true" /><i aria-hidden="true" /><Mic size={40} strokeWidth={1.4} aria-hidden="true" /></button>
    {home?.voice?.keep && <p class="voice-kept">If this doesn’t work, your words are saved for the owner of this home.</p>}
    <button type="button" class="voice-close" aria-label="Stop" onClick={stop}><X size={24} aria-hidden="true" /></button>
  </dialog>;
}
