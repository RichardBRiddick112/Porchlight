// Wraps H.264 pictures in small pieces of MP4, which is how browsers want live video.
const u32 = (...n) => { const b = Buffer.alloc(n.length * 4); n.forEach((x, i) => b.writeUInt32BE(x >>> 0, i * 4)); return b; };
const u16 = (...n) => { const b = Buffer.alloc(n.length * 2); n.forEach((x, i) => b.writeUInt16BE(x, i * 2)); return b; };
const box = (name, ...parts) => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(name, 'latin1'), body]); };
const full = (name, flags, ...parts) => box(name, u32(flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000);

/** Reads the size of the picture from the camera's description of its video (the "SPS"). */
export function pictureSize(sps) {
  const raw = [];
  for (let i = 1; i < sps.length; i += 1) if (!(sps[i] === 3 && sps[i - 1] === 0 && sps[i - 2] === 0)) raw.push(sps[i]);
  let at = 0;
  const bit = () => { const v = (raw[at >> 3] >> (7 - (at & 7))) & 1; at += 1; return v || 0; };
  const bits = (n) => { let v = 0; for (let i = 0; i < n; i += 1) v = v * 2 + bit(); return v; };
  const ue = () => { let n = 0; while (n < 32 && !bit()) n += 1; return 2 ** n - 1 + bits(n); };
  const se = () => { const v = ue(); return v % 2 ? (v + 1) / 2 : -v / 2; };
  const profile = bits(8);
  bits(16);
  ue();
  let chroma = 1;
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128].includes(profile)) {
    chroma = ue();
    if (chroma === 3) bit();
    ue(); ue(); bit();
    if (bit()) for (let i = 0; i < (chroma === 3 ? 12 : 8); i += 1) if (bit()) { let next = 8; for (let j = 0; j < (i < 6 ? 16 : 64) && next; j += 1) next = (next + se() + 256) % 256; }
  }
  ue();
  const order = ue();
  if (order === 0) ue();
  else if (order === 1) { bit(); se(); se(); const n = ue(); for (let i = 0; i < n; i += 1) se(); }
  ue(); bit();
  const [w, h] = [ue() + 1, ue() + 1];
  const whole = bit();
  if (!whole) bit();
  bit();
  const crop = bit() ? [ue(), ue(), ue(), ue()] : [0, 0, 0, 0];
  const [cx, cy] = [chroma === 1 || chroma === 2 ? 2 : 1, (chroma === 1 ? 2 : 1) * (2 - whole)];
  return { width: w * 16 - (crop[0] + crop[1]) * cx, height: h * 16 * (2 - whole) - (crop[2] + crop[3]) * cy };
}

export const codecOf = (sps) => `avc1.${sps.subarray(1, 4).toString('hex')}`;

/** The start of the video, which every viewer needs once. */
export function mp4Start(sps, pps) {
  const { width, height } = pictureSize(sps);
  const avcC = box('avcC', Buffer.from([1, sps[1], sps[2], sps[3], 0xff, 0xe1]), u16(sps.length), sps, Buffer.from([1]), u16(pps.length), pps);
  const avc1 = box('avc1', Buffer.alloc(6), u16(1), Buffer.alloc(16), u16(width, height), u32(0x480000, 0x480000, 0), u16(1), Buffer.alloc(32), u16(24, 0xffff), avcC);
  const stbl = box('stbl', full('stsd', 0, u32(1), avc1), full('stts', 0, u32(0)), full('stsc', 0, u32(0)), full('stsz', 0, u32(0, 0)), full('stco', 0, u32(0)));
  const minf = box('minf', full('vmhd', 1, Buffer.alloc(8)), box('dinf', full('dref', 0, u32(1), full('url ', 1))), stbl);
  const mdia = box('mdia', full('mdhd', 0, u32(0, 0, 90000, 0), u16(0x55c4, 0)), full('hdlr', 0, u32(0), Buffer.from('vide'), Buffer.alloc(12), Buffer.from('video\0')), minf);
  const trak = box('trak', full('tkhd', 3, u32(0, 0, 1, 0, 0, 0, 0), u16(0, 0, 0, 0), MATRIX, u32(width * 65536, height * 65536)), mdia);
  const mvhd = full('mvhd', 0, u32(0, 0, 90000, 0, 0x10000), u16(0x100, 0), u32(0, 0), MATRIX, Buffer.alloc(24), u32(2));
  return Buffer.concat([box('ftyp', Buffer.from('iso5'), u32(512), Buffer.from('iso5iso6mp41')), box('moov', mvhd, trak, box('mvex', full('trex', 0, u32(1, 1, 0, 0, 0))))]);
}

/** One picture. `time` and `duration` count in 1/90000 s. */
export function mp4Picture({ number, time, duration, key, parts }) {
  const data = Buffer.concat(parts.flatMap((p) => [u32(p.length), p]));
  const make = (offset) => box('moof', full('mfhd', 0, u32(number)), box('traf',
    full('tfhd', 0x20000, u32(1)), full('tfdt', 0x1000000, u32(Math.floor(time / 2 ** 32), time % 2 ** 32)),
    full('trun', 0x701, u32(1, offset, duration, data.length, key ? 0x2000000 : 0x1010000))));
  return Buffer.concat([make(make(0).length + 8), box('mdat', data)]);
}
