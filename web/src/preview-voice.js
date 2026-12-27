// The preview has no microphone and no AI. It pretends that someone said one of these, and does it for real in the pretend home.
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
const home = ({ about }) => JSON.parse(about.slice(about.lastIndexOf('\n') + 1));
const SCRIPT = [
  { said: 'Is the garage door open?', does: () => [], says: (h) => `The garage door is ${h.devices.find((d) => d.kind === 'cover' && /garage/i.test(d.name))?.state.position > 0 ? 'open' : 'closed'}.` },
  { said: 'Turn off the lights in the living room', does: (h) => [['change_all', { target: 'lights', on: false, room: h.rooms[0].id }]], says: () => 'The living room lights are off.' },
  { said: 'Turn them on again', does: (h) => [['change_all', { target: 'lights', on: true, room: h.rooms[0].id }]], says: () => 'They’re back on.' },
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
  async hear() { await pause(300); at = (at + 1) % SCRIPT.length; return SCRIPT[at].said; },
  async think(settings, asked) {
    if (asked.tools.some((t) => t.name === 'ready')) return { calls: [{ id: 'r', name: 'ready', args: {} }] };
    await pause(500);
    const { does, says } = SCRIPT[at];
    const calls = asked.talk.at(-1).from === 'person' ? does(home(asked)) : [];
    return calls.length ? { text: '', calls: calls.map(([name, args], i) => ({ id: `c${i}`, name, args })) } : { text: says(home(asked)), calls: [] };
  },
  models: async () => ['gemma4:e2b', 'qwen3'],
};
