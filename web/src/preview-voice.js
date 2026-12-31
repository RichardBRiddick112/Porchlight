// The preview has no microphone and no AI. It pretends that someone said one of these, and does it for real in the pretend home.
import guide from '../../server/voice-guide.md?raw';

const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const SCRIPT = [
  { said: 'Is the garage door open?', does: () => [], says: (about) => `The garage door is ${/Garage door \[d\d+\]: closed/.test(about) ? 'closed' : 'open'}.` },
  { said: 'Turn off the lights in the living room', does: () => [['change_all', { target: 'lights', on: false, room: 'r1' }]], says: () => 'The living room lights are off.' },
  { said: 'Turn them on again', does: () => [['change_all', { target: 'lights', on: true, room: 'r1' }]], says: () => 'They’re back on.' },
];
let at = -1;

/** Someone talking for two seconds, so the light moves. */
export async function pretendVoice(mine) {
  let done = false;
  mine.stopListening = () => { done = true; };
  for (let i = 0; i < 25 && !done && !mine.over; i += 1) { mine.glow?.(0.25 + 0.6 * Math.abs(Math.sin(i * 1.7))); await pause(80); }
  mine.stopListening = null;
  return 'pretend';
}
export const voice = {
  quiet: () => 'pretend',
  guide: () => guide.replace(/<!--[\s\S]*?-->\s*/, '').trim(),
  async hear() { await pause(300); at = (at + 1) % SCRIPT.length; return SCRIPT[at].said; },
  async think(settings, asked) {
    if (asked.tools.some((t) => t.name === 'ready')) return { calls: [{ id: 'r', name: 'ready', args: {} }] };
    await pause(500);
    const { does, says } = SCRIPT[at];
    const calls = asked.talk.at(-1).from === 'person' ? does() : [];
    return calls.length ? { text: '', calls: calls.map(([name, args], i) => ({ id: `c${i}`, name, args })) } : { text: says(asked.about), calls: [] };
  },
  models: async () => ['gemma4:e2b', 'qwen3'],
};

/** A Home Assistant Voice in the kitchen. There's nobody to talk to it here, but its settings work. */
export function pretendTalker(ctx) {
  const words = ['Okay Nabu', 'Hey Jarvis', 'Hey Mycroft'].map((name) => ({ id: name, name }));
  const about = { on: true, words, word: words[0].id, problem: '' };
  ctx.setDevices([{ nativeId: 'main', name: 'Kitchen voice', kind: 'media', model: 'Home Assistant Voice PE', roomHint: 'Kitchen', caps: ['playback', 'volume', 'mute'], meta: { voice: true } }]);
  ctx.setState('main', { playback: 'idle', volume: 50, muted: false });
  ctx.ok();
  return { command: (n, set) => ctx.setState(n, set), voice: () => ({ ...about }), async setVoice(_, set) { Object.assign(about, set); }, close() {} };
}
