// Runs next to the page and turns what the microphone hears into telephone sound: 8000 samples a second, G.711 µ-law.
const PIECE = 320; // a twenty-fifth of a second

function encode(value) {
  const v = Math.max(-1, Math.min(1, value)) * 32635;
  const size = Math.abs(v) + 132;
  const step = Math.max(0, Math.floor(Math.log2(size)) - 7);
  return ~((v < 0 ? 128 : 0) | (step << 4) | ((size >> (step + 3)) & 15)) & 255;
}

registerProcessor('microphone', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.count = 0;
    this.phase = 0;
    this.piece = new Uint8Array(PIECE);
    this.at = 0;
  }

  process([input]) {
    // Each new sample is the average of the old ones it replaces, which also keeps sharp hiss out.
    for (const v of input[0] ?? []) {
      this.sum += v;
      this.count += 1;
      this.phase += 8000;
      if (this.phase < sampleRate) continue;
      this.phase -= sampleRate;
      this.piece[this.at++] = encode(this.sum / this.count);
      this.sum = 0;
      this.count = 0;
      if (this.at === PIECE) { this.port.postMessage(this.piece.slice()); this.at = 0; }
    }
    return true;
  }
});
