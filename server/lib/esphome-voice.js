// Talking through a device that runs ESPHome and has a microphone, such as Home Assistant Voice.
// The device hears its wake word by itself and only sends sound after that. Porchlight notices when someone is done, and has the answer played.
import { UserError } from '../core/errors.js';
import { Ear, RATE, wav } from '../core/ear.js';
import { resample, writeFlac, writeWav } from './sound.js';

/** What a device says it can do with voice. */
export const CAN = { speaker: 2, line: 4, announce: 16 };
const LISTEN = 4; // send the sound over the line we already have
const NEEDS_WAKE = 2; // it wants us to listen for the wake word
const EVENT = { error: 0, start: 1, end: 2, hearing: 3, thinking: 5, thought: 6, speaking: 7, spoken: 8, talking: 11, heard: 12, soundStart: 98, soundEnd: 99 };
const NOTHING_SAID = 'stt-no-text-recognized'; // the device takes this one quietly
const LONGEST = 30_000; // without hearing the end of it
const ANNOUNCEMENT = 1;
const PIECE = 512;
const AHEAD = 0.25; // seconds of sound it can keep
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** @param about the feature numbers in its description. @returns whether we can talk through it */
export const hasVoice = (about) => Boolean(about.voice & CAN.line);

export class VoiceLine {
  /**
   * @param {object} options
   * @param {(name: string, values?: any) => void} options.send says something to the device
   * @param {(sound: string) => Promise<{ question: boolean, speech: { rate: number, samples: Int16Array } }>} options.talk what the home makes of a recording
   * @param {(bytes: Buffer, type: string) => { url: string, fetched: Promise<boolean> }} options.handOut puts a file where the device can fetch it
   * @param {(text: string) => void} options.trouble what the owner has to do something about, or nothing when it works
   * @param {number} options.can the feature numbers. @param {any[]} options.formats what its player takes, if it has one
   */
  constructor({ send, talk, handOut, trouble, can, formats = [] }) {
    Object.assign(this, { send, talk, handOut, trouble, can, formats });
    this.turn = null;
  }

  event(name, about = {}) { this.send('voice:event', { event: EVENT[name], about: Object.entries(about).map(([k, value]) => ({ name: k, value })) }); }

  join(on = true) { if (!on) this.close(); this.send('voice:join', { on, flags: on ? LISTEN : 0 }); }

  hear(m) {
    if (m.message === 'voice:ask') { if (m.start) this.begin(m); else this.quit(); }
    if (m.message === 'voice:sound') this.take(m);
  }

  begin(m) {
    this.close();
    this.send('voice:answer', {});
    this.event('start');
    if (m.flags & NEEDS_WAKE) {
      this.trouble('This device wants someone else to listen for its wake word, and Porchlight doesn’t. In the device’s own settings, let it find the wake word itself (“on device”).');
      this.event('error', { code: 'wake-provider-missing', message: 'The wake word has to be heard on the device' });
      this.event('end');
      return;
    }
    // Its microphone makes soft sounds louder, so the room can seem loud too.
    const mine = { ear: new Ear({ boosted: true }), pieces: [], listening: true, late: null };
    mine.late = setTimeout(() => this.done(mine, mine.ear.spoke), LONGEST);
    this.turn = mine;
    this.event('hearing');
  }

  take({ sound, end }) {
    const mine = this.turn;
    if (!mine?.listening) return;
    const samples = new Int16Array(Math.floor(sound.length / 2));
    for (let i = 0; i < samples.length; i += 1) samples[i] = sound.readInt16LE(i * 2);
    if (samples.length) mine.pieces.push(samples);
    const before = mine.ear.spoke;
    const said = mine.ear.listen(samples);
    if (!before && mine.ear.spoke) this.event('talking');
    if (said || end) this.done(mine, said ? said === 'done' : mine.ear.spoke);
  }

  /** Someone stopped talking, or never started. */
  async done(mine, spoke) {
    if (this.turn !== mine || !mine.listening) return;
    mine.listening = false;
    clearTimeout(mine.late);
    if (!spoke) { this.turn = null; this.event('error', { code: NOTHING_SAID, message: 'Nobody said anything' }); this.event('end'); return; }
    this.event('heard');
    this.event('thinking');
    try {
      const { question, speech } = await this.talk(wav(mine.pieces));
      if (this.turn !== mine) return;
      // It listens again by itself after a question.
      this.event('thought', { continue_conversation: question ? '1' : '0' });
      await this.play(mine, speech);
    } catch (e) {
      if (this.turn !== mine) return;
      this.trouble(e instanceof UserError ? e.message : 'The last answer couldn’t be played. Try again. If it happens again, restart the device.');
      this.event('error', { code: 'failed', message: 'See the device’s page in Porchlight' });
      this.event('end');
    }
    if (this.turn === mine) this.turn = null;
  }

  async play(mine, speech) {
    // What was said stays off a device's screen, so it only hears that there's an answer.
    this.event('speaking', { text: '…' });
    if (this.formats.length || !(this.can & CAN.speaker)) {
      const wanted = [...this.formats].sort((a, b) => (b.purpose === ANNOUNCEMENT) - (a.purpose === ANNOUNCEMENT));
      const format = wanted.find((f) => ['flac', 'wav'].includes(f.format.toLowerCase())) ?? (wanted.length ? null : { format: 'flac', rate: 0 });
      if (!format) throw new UserError('This device only plays kinds of sound that Porchlight can’t make. In its configuration, set the format of its media player to FLAC.');
      const flac = format.format.toLowerCase() === 'flac';
      const sound = resample(speech, format.rate);
      const { url, fetched } = this.handOut(flac ? writeFlac(sound) : writeWav(sound), flac ? 'flac' : 'wav');
      this.event('spoken', { url });
      this.event('end');
      if (await fetched) this.trouble('');
      else if (this.turn === mine) this.trouble(`The device couldn’t get the answer from ${new URL(url).origin}. Check that this address opens Porchlight on another device in your home, and that no firewall on that computer blocks it.`);
      return;
    }
    const { samples } = resample(speech, RATE);
    this.event('spoken', { url: 'sound' });
    this.event('end');
    this.event('soundStart');
    const began = Date.now();
    for (let i = 0; i < samples.length && this.turn === mine; i += PIECE) {
      const piece = samples.subarray(i, i + PIECE);
      this.send('voice:sound', { sound: Buffer.from(piece.buffer, piece.byteOffset, piece.byteLength) });
      const early = i / RATE - AHEAD - (Date.now() - began) / 1000;
      if (early > 0) await wait(early * 1000);
    }
    this.event('soundEnd');
    this.trouble('');
  }

  /** Someone pressed the button to stop. */
  quit() { if (this.turn) { this.close(); this.event('end'); } }

  close() { clearTimeout(this.turn?.late); this.turn = null; }
}
