// Runs next to the page and hands over what the microphone hears: 16000 samples a second, in pieces of a twenty-fifth of a second.
const [RATE, PIECE] = [16000, 640];

registerProcessor('recorder', class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.sum = 0;
    this.count = 0;
    this.phase = 0;
    this.piece = new Int16Array(PIECE);
    this.at = 0;
  }

  process([input]) {
    // Each new sample is the average of the old ones it replaces, which also keeps sharp hiss out.
    for (const v of input[0] ?? []) {
      this.sum += v;
      this.count += 1;
      this.phase += RATE;
      while (this.phase >= sampleRate) {
        this.phase -= sampleRate;
        this.piece[this.at++] = Math.max(-1, Math.min(1, this.sum / this.count)) * 32767;
        if (this.at === PIECE) { this.port.postMessage(this.piece.slice()); this.at = 0; }
        if (this.phase < sampleRate) { this.sum = 0; this.count = 0; }
      }
    }
    return true;
  }
});
