// The voice of the home: which AI listens and understands, and one conversation for each screen that talks.
// Nobody reads along. What someone said and the answer go nowhere but that screen, and are forgotten a few minutes later.
// Only if the owner asks for it, what didn't work is kept for them for a while, and everyone who talks can see that.
//
// data.voice is one of:
//   { ai: 'openai', key, model, voice }
//   { ai: 'home', url, model, earsUrl, earsModel, mouthUrl, mouthModel, mouthVoice }   AI software someone runs at home. The same address can do all three.
// A phone or computer reads the answer aloud by itself. A device that only has a microphone and a speaker, such as Home Assistant Voice, can't:
// for those the AI also makes the sound, with `voice` or what's at `mouthUrl`. Without that, such a device can't answer.
// and `problem` when the last try showed that the owner has to do something.
//
// data.voiceGuide is { notes, keep, missed }: what the owner wants the AI to know, and what didn't work. It stays when they switch to another AI.
import { answer, whatItReads } from './assistant.js';
import { newId } from './id.js';
import { UserError } from './errors.js';

export const MODELS = [
  { value: 'gpt-6-luna', name: 'Quick and cheapest' },
  { value: 'gpt-6.1-terra', name: 'Understands more, costs more' },
];
/** How OpenAI sounds. The first two are the ones it recommends itself. */
export const VOICES = ['marin', 'cedar', 'coral', 'sage', 'ash', 'verse'].map((value) => ({ value, name: value[0].toUpperCase() + value.slice(1) }));
const FORGETS_AFTER = 5 * 60_000;
const LONGEST_SOUND = 1_500_000; // letters of base64, over half a minute
const MOST_NAMES = 60;
const LONGEST_NOTES = 1500;
const MOST_MISSED = 100;
const KEEPS_FOR = 30 * 86_400_000;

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
    const voice = input.voice || VOICES[0].value;
    if (!VOICES.some((v) => v.value === voice)) throw new UserError('Please choose one of the voices in the list.');
    return { ai: 'openai', key, model: input.model, voice };
  }
  if (input?.ai === 'home') {
    const url = cleanAddress(input.url, 'your AI software');
    const [model, earsModel] = [line(input.model, 200), line(input.earsModel, 200)];
    if (!model) throw new UserError('Please choose the model that understands you.');
    if (!earsModel) throw new UserError('Please choose the model that listens.');
    const mouth = {};
    if (line(input.mouthUrl, 200)) {
      Object.assign(mouth, { mouthUrl: cleanAddress(input.mouthUrl, 'the software that speaks'), mouthModel: line(input.mouthModel, 200), mouthVoice: line(input.mouthVoice, 100) });
      if (!mouth.mouthModel) throw new UserError('Please choose the model that speaks.');
      if (!mouth.mouthVoice) throw new UserError('Please type the name of a voice. The software that speaks has a list of them.');
    }
    return { ai: 'home', url, model, earsUrl: line(input.earsUrl, 200) ? cleanAddress(input.earsUrl, 'the software that listens') : url, earsModel, ...mouth };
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
   *   speak(settings, text) makes a sound of 16-bit samples, { rate, samples },
   *   guide() is the text of server/voice-guide.md, models(url) lists what AI software at home has, and quiet() is a recording to try things with.
   *   Its errors are UserErrors, with `lasting` when the owner has to do something about it.
   */
  constructor(hub, ai) {
    this.hub = hub;
    this.ai = ai;
    this.talks = new Map(); // person and screen -> { talk, at }
    this.busy = new Set();
    const hourly = setInterval(() => this.forgetOld(), 3_600_000);
    hourly.unref?.();
  }

  /** What the owner added, and what didn't work. */
  get own() { return (this.hub.data.voiceGuide ??= { notes: '', keep: false, missed: [] }); }

  forgetOld() {
    const { own } = this;
    const left = own.missed.filter((m) => Date.now() - m.at < KEEPS_FOR);
    if (left.length !== own.missed.length) { own.missed = left; this.hub.changed(); }
  }

  /** For the owner: exactly what the AI reads, and their part of it. */
  guide() {
    this.forgetOld();
    const { notes, keep, missed } = this.own;
    return { notes, keep, missed, text: whatItReads(this.hub, { guide: this.ai.guide(), notes }).about };
  }

  saveNotes(notes) {
    const text = String(notes ?? '').trim();
    if (text.length > LONGEST_NOTES) throw new UserError(`Please keep this under ${LONGEST_NOTES} letters. The AI reads it every time someone talks.`);
    this.own.notes = text;
    this.hub.changed();
  }

  /** Switching it off also forgets what was kept. */
  keep(on) { this.own.keep = Boolean(on); if (!on) this.own.missed = []; this.hub.changed(); }
  forget() { this.own.missed = []; this.hub.changed(); }

  miss(said, problems, reply) {
    if (!this.own.keep || !problems.length) return;
    this.own.missed = [{ id: newId(), at: Date.now(), said: said.slice(0, 300), why: [...new Set(problems)].slice(0, 5), reply }, ...this.own.missed].slice(0, MOST_MISSED);
    this.hub.changed();
  }

  get() { return publicVoice(this.hub.data.voice); }
  models(url) { return this.ai.models(cleanAddress(url, 'your AI software')); }

  async save(values) {
    const next = cleanVoice(values, this.hub.data.voice);
    await this.ai.hear(next, this.ai.quiet(), []);
    const { calls = [] } = await this.ai.think(next, { about: 'You are being tried out. Use the tool "ready" now.', talk: [{ from: 'person', text: 'Are you ready? Use the tool.' }], tools: PROBE });
    if (!calls.some((c) => c.name === 'ready')) throw new UserError(`${next.model} answered, but didn't use the tool it was given, so it couldn't control your home. Choose another model.`);
    if (next.mouthUrl) await this.ai.speak(next, 'I’m ready.');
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
  async say({ sound, roomId, talk: screen }, user, { inRoom = false } = {}) {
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
      const { notes, keep } = this.own;
      let said;
      try {
        said = await answer(this.hub, (asked) => this.ai.think(settings, asked), { text, roomId, inRoom, talk: this.talks.get(who)?.talk, guide: this.ai.guide(), notes, noting: keep }, user);
      } catch (e) {
        // An AI that can't be reached says nothing about the request.
        if (text.trim() && e.code !== 'offline') this.miss(text, [e instanceof UserError ? e.message : 'Something went wrong.'], '');
        throw e;
      }
      this.miss(text, said.problems, said.text);
      this.talks.set(who, { talk: said.talk, at: Date.now() });
      if (this.hub.data.voice === settings) this.setProblem('');
      return { say: said.text, question: /[?？]\s*$/.test(said.text) };
    } catch (e) {
      if (e.lasting && this.hub.data.voice === settings) this.setProblem(e.message);
      throw e;
    } finally { this.busy.delete(who); }
  }

  /**
   * Someone talked to a device in the home. Nobody is signed in there, so it can do what every member can by voice, and the history names the device.
   * @returns {Promise<{ question: boolean, speech: { rate: number, samples: Int16Array } }>}
   */
  async through(device, sound) {
    const settings = this.hub.data.voice;
    if (!settings) throw new UserError('No AI is listening yet. Choose one in Settings, Voice.');
    let said;
    try { said = await this.say({ sound, roomId: device.roomId, talk: 'device' }, { id: device.id, name: device.name, role: 'member' }, { inRoom: true }); } catch (e) {
      if (!(e instanceof UserError)) this.hub.log('voice failed:', e);
      said = { say: e instanceof UserError ? e.message : 'Something went wrong. Please try again.', question: false };
    }
    return { question: said.question, speech: await this.ai.speak(settings, said.say) };
  }
}
