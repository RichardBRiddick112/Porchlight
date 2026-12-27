// The voice of the home: which AI listens and understands, and one conversation for each screen that talks.
// Nobody reads along. What someone said and the answer go nowhere but that screen, and are forgotten a few minutes later.
//
// data.voice is one of:
//   { ai: 'openai', key, model }
//   { ai: 'home', url, model, earsUrl, earsModel }   AI software someone runs at home. The same address can do both.
// and `problem` when the last try showed that the owner has to do something.
import { answer } from './assistant.js';
import { UserError } from './errors.js';

export const MODELS = [
  { value: 'gpt-6-luna', name: 'Quick and cheapest' },
  { value: 'gpt-6.1-terra', name: 'Understands more, costs more' },
];
const FORGETS_AFTER = 5 * 60_000;
const LONGEST_SOUND = 1_500_000; // letters of base64, over half a minute
const MOST_NAMES = 60;

const line = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

function cleanAddress(value, what) {
  const text = line(value, 200);
  if (!text) throw new UserError(`Please type the address of ${what}, such as 192.168.1.20:11434.`);
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`); } catch { throw new UserError(`The address of ${what} doesn't look right. It should look like 192.168.1.20:11434.`); }
  return url.origin;
}

/** Turns what was typed into settings. An empty key keeps the saved one. */
export function cleanVoice(input, saved) {
  if (input?.ai === 'openai') {
    const key = line(input.key, 400) || (saved?.ai === 'openai' ? saved.key : '');
    if (!key) throw new UserError('Please paste your OpenAI key.');
    if (!/^[\x21-\x7e]+$/.test(key)) throw new UserError('That key has a space or a strange letter in it. Copy it again from OpenAI.');
    if (!MODELS.some((m) => m.value === input.model)) throw new UserError('Please choose how well it should understand.');
    return { ai: 'openai', key, model: input.model };
  }
  if (input?.ai === 'home') {
    const url = cleanAddress(input.url, 'your AI software');
    const [model, earsModel] = [line(input.model, 200), line(input.earsModel, 200)];
    if (!model) throw new UserError('Please choose the model that understands you.');
    if (!earsModel) throw new UserError('Please choose the model that listens.');
    return { ai: 'home', url, model, earsUrl: line(input.earsUrl, 200) ? cleanAddress(input.earsUrl, 'the software that listens') : url, earsModel };
  }
  throw new UserError('Please choose which AI to use.');
}

/** For the settings screen. The key never leaves the server. */
export const publicVoice = (v) => { if (!v) return null; const { key, ...rest } = v; return { problem: '', ...rest }; };

const PROBE = [{ name: 'ready', description: 'Says that you are ready.', input: { type: 'object', properties: {}, required: [], additionalProperties: false } }];

export class Voice {
  /**
   * @param ai reaches the AI, supplied by whichever host runs the hub:
   *   hear(settings, sound, names) turns a recording into text, think(settings, asked) is explained in assistant.js,
   *   models(url) lists what AI software at home has, and quiet() is a recording to try things with.
   *   Its errors are UserErrors, with `lasting` when the owner has to do something about it.
   */
  constructor(hub, ai) {
    this.hub = hub;
    this.ai = ai;
    this.talks = new Map(); // person and screen -> { talk, at }
    this.busy = new Set();
  }

  get() { return publicVoice(this.hub.data.voice); }
  models(url) { return this.ai.models(cleanAddress(url, 'your AI software')); }

  async save(values) {
    const next = cleanVoice(values, this.hub.data.voice);
    await this.ai.hear(next, this.ai.quiet(), []);
    const { calls = [] } = await this.ai.think(next, { about: 'You are being tried out. Use the tool "ready" now.', talk: [{ from: 'person', text: 'Are you ready? Use the tool.' }], tools: PROBE });
    if (!calls.some((c) => c.name === 'ready')) throw new UserError(`${next.model} answered, but didn't use the tool it was given, so it couldn't control your home. Choose another model.`);
    this.hub.data.voice = next;
    this.hub.changed();
  }

  setProblem(text) {
    const { voice } = this.hub.data;
    if (!voice || (voice.problem ?? '') === text) return;
    if (text) voice.problem = text; else delete voice.problem;
    this.hub.changed();
  }

  /** The names in this home, which an AI would otherwise mishear. */
  names() {
    const { rooms, scenes, activities } = this.hub.data;
    const all = [...rooms, ...activities, ...scenes, ...this.hub.devices().filter((d) => !d.hidden)].map((x) => x.name.replace(/[\r\n<>]/g, ' ').trim());
    return [...new Set(all)].filter(Boolean).slice(0, MOST_NAMES);
  }

  /** @returns what to say, and whether it's a question, so the screen can listen again */
  async say({ sound, roomId, talk: screen }, user) {
    const settings = this.hub.data.voice;
    if (!settings) throw new UserError('Nobody is listening yet. The owner of this home can set that up in Settings, Voice.');
    if (typeof sound !== 'string' || !sound || sound.length > LONGEST_SOUND) throw new UserError('I couldn’t use that recording. Please try again.');
    const who = `${user.id}:${line(screen, 40)}`;
    if (this.busy.has(who)) throw new UserError('I’m still busy with the last thing you said.');
    this.busy.add(who);
    try {
      const now = Date.now();
      for (const [k, t] of this.talks) if (now - t.at > FORGETS_AFTER) this.talks.delete(k);
      const text = await this.ai.hear(settings, sound, this.names());
      const said = await answer(this.hub, (asked) => this.ai.think(settings, asked), { text, roomId, talk: this.talks.get(who)?.talk }, user);
      this.talks.set(who, { talk: said.talk, at: Date.now() });
      if (this.hub.data.voice === settings) this.setProblem('');
      return { say: said.text, question: /[?？]\s*$/.test(said.text) };
    } catch (e) {
      if (e.lasting && this.hub.data.voice === settings) this.setProblem(e.message);
      throw e;
    } finally { this.busy.delete(who); }
  }
}
