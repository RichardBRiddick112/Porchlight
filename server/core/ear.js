// Knows when someone is done talking, going by how loud it is. And packs what was heard into a WAV file, which every AI understands.
export const RATE = 16_000;
const [BREATH, GIVE_UP, LONGEST, WORD] = [1.1, 6, 20, 0.2]; // seconds

export class Ear {
  /** @param options.boosted for a microphone that makes everything louder by itself, also a quiet room. Then talking has to stand out from what was heard so far. */
  constructor({ boosted = false } = {}) {
    this.boosted = boosted;
    this.peak = 0;
    this.time = 0;
    this.loud = 0; // seconds of talking so far
    this.last = 0; // when it was last loud
    this.room = 0.03; // how loud the room itself is, at most
  }

  /**
   * @param loudness of the next piece, 0 to 1. @param seconds how long that piece is.
   * @returns '' to go on, 'done' when someone finished, or 'nothing' when nobody said anything
   */
  hear(loudness, seconds) {
    this.time += seconds;
    // The quietest moments are the room. It creeps up, so a fan that starts doesn't count as talking forever.
    this.room = Math.min(0.03, loudness < this.room ? this.room * 0.7 + loudness * 0.3 : this.room * (1 + seconds * 0.1));
    if (this.boosted) this.peak = Math.max(this.peak * (1 - seconds * 0.05), loudness);
    if (loudness > Math.max(0.012, this.room * 2.5, this.peak * 0.2)) { this.loud += seconds; this.last = this.time; }
    if (this.time >= LONGEST) return this.spoke ? 'done' : 'nothing';
    if (this.spoke) return this.time - this.last >= BREATH ? 'done' : '';
    return this.time >= GIVE_UP ? 'nothing' : '';
  }

  /** The same for a piece of sound. @param samples Int16, RATE a second */
  listen(samples) {
    if (!samples.length) return '';
    return this.hear(Math.sqrt(samples.reduce((sum, v) => sum + v * v, 0) / samples.length) / 32768, samples.length / RATE);
  }

  get spoke() { return this.loud >= WORD; }
}

/** @param pieces lists of Int16 samples, RATE a second. @returns the file as base64 */
export function wav(pieces) {
  const size = pieces.reduce((n, p) => n + p.length, 0) * 2;
  const file = new DataView(new ArrayBuffer(44 + size));
  const word = (at, s) => [...s].forEach((c, i) => file.setUint8(at + i, c.charCodeAt(0)));
  word(0, 'RIFF'); file.setUint32(4, 36 + size, true); word(8, 'WAVEfmt '); file.setUint32(16, 16, true); file.setUint16(20, 1, true); file.setUint16(22, 1, true);
  file.setUint32(24, RATE, true); file.setUint32(28, RATE * 2, true); file.setUint16(32, 2, true); file.setUint16(34, 16, true); word(36, 'data'); file.setUint32(40, size, true);
  let at = 44;
  for (const p of pieces) for (const v of p) { file.setInt16(at, v, true); at += 2; }
  const bytes = new Uint8Array(file.buffer);
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}
