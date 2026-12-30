// Telephone sound comes in two dialects, G.711 µ-law and A-law. The app speaks µ-law, and this translates for devices that only do A-law.

function fromMu(byte) {
  const b = ~byte & 0xff;
  const size = ((((b & 15) << 3) + 0x84) << ((b & 0x70) >> 4)) - 0x84;
  return b & 0x80 ? -size : size;
}
function toMu(sample) {
  const sign = sample < 0 ? 0x80 : 0;
  const size = Math.min(Math.abs(sample), 32635) + 0x84;
  const step = Math.floor(Math.log2(size)) - 7;
  return ~(sign | (step << 4) | ((size >> (step + 3)) & 15)) & 0xff;
}
function fromA(byte) {
  const b = byte ^ 0x55;
  const step = (b & 0x70) >> 4;
  const low = ((b & 15) << 4) + 8;
  const size = step ? (low + 0x100) << (step - 1) : low;
  return b & 0x80 ? size : -size;
}
function toA(sample) {
  const sign = sample >= 0 ? 0x80 : 0;
  const size = Math.min(Math.abs(sample), 32767);
  const step = size < 256 ? 0 : Math.floor(Math.log2(size)) - 7;
  return (sign | (step << 4) | ((size >> (step ? step + 3 : 4)) & 15)) ^ 0x55;
}

/** Between µ-law and plain samples: 16 bits each, lowest byte first. */
const LEVELS = Int16Array.from({ length: 256 }, (_, byte) => fromMu(byte));
export function muToPcm(sound) {
  const out = Buffer.alloc(sound.length * 2);
  sound.forEach((b, i) => out.writeInt16LE(LEVELS[b], i * 2));
  return out;
}
export function pcmToMu(samples) {
  const out = Buffer.alloc(samples.length >> 1);
  for (let i = 0; i < out.length; i += 1) out[i] = toMu(samples.readInt16LE(i * 2));
  return out;
}

const table = (translate) => Uint8Array.from({ length: 256 }, (_, byte) => translate(byte));
const [A_TO_MU, MU_TO_A] = [table((b) => toMu(fromA(b))), table((b) => toA(fromMu(b)))];
const through = (map) => (/** @type {Buffer} */ sound) => Buffer.from(sound.map((b) => map[b]));

export const aToMu = through(A_TO_MU);
export const muToA = through(MU_TO_A);
