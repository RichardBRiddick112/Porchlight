// Turns spoken answers into something a speaker in the home can play. Sound here is one channel of 16-bit samples: { rate, samples: Int16Array }.

/** Reads a WAV file. @returns {{ rate: number, samples: Int16Array }} */
export function readWav(file) {
  if (file.length < 44 || file.toString('latin1', 0, 4) !== 'RIFF' || file.toString('latin1', 8, 12) !== 'WAVE') throw new Error('Not a WAV file');
  let about = null;
  for (let at = 12; at + 8 <= file.length;) {
    const [name, size] = [file.toString('latin1', at, at + 4), file.readUInt32LE(at + 4)];
    const start = at + 8;
    if (name === 'fmt ') about = { channels: file.readUInt16LE(start + 2), rate: file.readUInt32LE(start + 4), bits: file.readUInt16LE(start + 14) };
    if (name === 'data') {
      if (about?.bits !== 16 || !about.channels || !about.rate) throw new Error('Not 16-bit sound');
      // Whoever sends it while still making it doesn't know the size yet, and fills in something huge.
      const count = Math.floor(Math.min(size, file.length - start) / 2 / about.channels);
      const samples = new Int16Array(count);
      for (let i = 0; i < count; i += 1) {
        let sum = 0;
        for (let c = 0; c < about.channels; c += 1) sum += file.readInt16LE(start + (i * about.channels + c) * 2);
        samples[i] = sum / about.channels;
      }
      return { rate: about.rate, samples };
    }
    at = start + size + (size & 1);
  }
  throw new Error('No sound in it');
}

export function writeWav({ rate, samples }) {
  const file = Buffer.alloc(44 + samples.length * 2);
  file.write('RIFF', 0); file.writeUInt32LE(file.length - 8, 4); file.write('WAVEfmt ', 8); file.writeUInt32LE(16, 16); file.writeUInt16LE(1, 20); file.writeUInt16LE(1, 22);
  file.writeUInt32LE(rate, 24); file.writeUInt32LE(rate * 2, 28); file.writeUInt16LE(2, 32); file.writeUInt16LE(16, 34); file.write('data', 36); file.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => file.writeInt16LE(v, 44 + i * 2));
  return file;
}

const REACH = 12; // samples on each side that count for a new one

/** Another number of samples a second, without the whistling that comes from just repeating or skipping some. */
export function resample({ rate, samples }, to) {
  if (rate === to || !to) return { rate, samples };
  const step = rate / to;
  const cut = Math.min(1, to / rate);
  const reach = Math.ceil(REACH / cut);
  const out = new Int16Array(Math.floor(samples.length / step));
  // The same few distances come back all the time, such as two for 24000 to 48000.
  const known = new Map();
  const weights = (part) => {
    const key = Math.round(part * 1024);
    if (!known.has(key)) {
      const w = Array.from({ length: reach * 2 }, (_, i) => {
        const x = i - reach + 1 - part;
        const y = Math.PI * x * cut;
        return (Math.abs(y) < 1e-9 ? 1 : Math.sin(y) / y) * Math.cos(Math.PI * x / (2 * reach + 1)) ** 2;
      });
      const all = w.reduce((a, b) => a + b, 0);
      known.set(key, w.map((v) => v / all));
    }
    return known.get(key);
  };
  for (let i = 0; i < out.length; i += 1) {
    const at = i * step;
    const first = Math.floor(at);
    const w = weights(at - first);
    let sum = 0;
    for (let k = 0; k < w.length; k += 1) sum += (samples[first - reach + 1 + k] ?? 0) * w[k];
    out[i] = Math.max(-32768, Math.min(32767, Math.round(sum)));
  }
  return { rate: to, samples: out };
}

// ---- FLAC -----------------------------------------------------------------
// About half the size of WAV, and what speakers with ESPHome like best. Each block guesses every sample from the two before it,
// and writes down how far off the guess was.

const table = (bits, by) => Array.from({ length: 256 }, (_, n) => { let c = n << (bits - 8); for (let i = 0; i < 8; i += 1) c = c & (1 << (bits - 1)) ? (c << 1) ^ by : c << 1; return c & ((1 << bits) - 1); });
const [CRC8, CRC16] = [table(8, 0x07), table(16, 0x8005)];
const BLOCK = 4096;
const RATES = { 8000: 4, 16000: 5, 22050: 6, 24000: 7, 32000: 8, 44100: 9, 48000: 10 };

class Bits {
  constructor() { this.bytes = []; this.now = 0; this.count = 0; }

  put(value, size) {
    for (let i = size - 1; i >= 0; i -= 1) {
      this.now = (this.now << 1) | ((value >>> i) & 1);
      this.count += 1;
      if (this.count === 8) { this.bytes.push(this.now); this.now = 0; this.count = 0; }
    }
  }

  zeros(n) { for (let i = 0; i < n; i += 1) this.put(0, 1); }
  fill() { if (this.count) this.put(0, 8 - this.count); }
}

/** The number of a block, written the way UTF-8 writes letters. */
function counted(n) {
  if (n < 0x80) return [n];
  if (n < 0x800) return [0xc0 | (n >> 6), 0x80 | (n & 63)];
  return [0xe0 | (n >> 12), 0x80 | ((n >> 6) & 63), 0x80 | (n & 63)];
}

function block(samples, number, rate) {
  const b = new Bits();
  for (const x of [0xff, 0xf8, 0x70 | (RATES[rate] ?? 0), 0x08, ...counted(number), (samples.length - 1) >> 8, (samples.length - 1) & 255]) b.put(x, 8);
  b.put(b.bytes.reduce((c, x) => CRC8[c ^ x], 0), 8);
  if (samples.length < 3) { b.put(0x02, 8); for (const v of samples) b.put(v & 0xffff, 16); } else {
    b.put(0x14, 8); // guesses from two samples
    b.put(samples[0] & 0xffff, 16);
    b.put(samples[1] & 0xffff, 16);
    const off = [];
    for (let i = 2; i < samples.length; i += 1) { const e = samples[i] - 2 * samples[i - 1] + samples[i - 2]; off.push(e < 0 ? -2 * e - 1 : 2 * e); }
    const mean = off.reduce((a, x) => a + x, 0) / off.length;
    const k = Math.min(14, Math.max(0, Math.round(Math.log2(mean + 1))));
    b.put(0, 2); b.put(0, 4); b.put(k, 4);
    for (const x of off) { b.zeros(x >>> k); b.put(1, 1); b.put(x, k); }
  }
  b.fill();
  b.put(b.bytes.reduce((c, x) => ((c << 8) & 0xffff) ^ CRC16[(c >> 8) ^ x], 0), 16);
  return Buffer.from(b.bytes);
}

export function writeFlac({ rate, samples }) {
  const about = new Bits();
  about.put(BLOCK, 16); about.put(BLOCK, 16); about.put(0, 24); about.put(0, 24);
  about.put(rate, 20); about.put(0, 3); about.put(15, 5); about.put(0, 4); about.put(samples.length, 32);
  about.zeros(128);
  const out = [Buffer.from('fLaC'), Buffer.from([0x80, 0, 0, 34]), Buffer.from(about.bytes)];
  for (let i = 0; i * BLOCK < samples.length; i += 1) out.push(block(samples.subarray(i * BLOCK, (i + 1) * BLOCK), i, rate));
  return Buffer.concat(out);
}
