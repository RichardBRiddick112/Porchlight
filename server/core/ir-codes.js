// Turns a short infrared code such as "NEC 04 08" (a maker's address and a command, in hexadecimal) into the
// flashes of light a remote would send. Used for the code library in /ir-codes, and for codes people paste.
// The timings are the published ones of each protocol. Nothing here depends on Node.

const bits = (value, count) => Array.from({ length: count }, (_, i) => Math.floor(value / 2 ** i) % 2); // lowest bit first
const invert = (list) => list.map((b) => 1 - b);
/** Most protocols: a long flash to start, then short flashes where the pause after each one is the bit. */
const spaced = ([mark, space], on, zero, one, data) => [mark, space, ...data.flatMap((b) => [on, b ? one : zero]), on];
/** RC5 and RC6: a bit is the direction of a change in the middle. `levels` holds [is it on, how long]. */
const joined = (levels) => {
  const out = [];
  let on = false;
  for (const [level, time] of levels) {
    if (level === on || !out.length) { if (!out.length) { if (!level) continue; out.push(time); on = true; } else out[out.length - 1] += time; } else { out.push(time); on = level; }
  }
  return out;
};
const sum = (list) => list.reduce((a, b) => a + b, 0);
/** Adds the pause that ends a frame, so that frames start `period` microseconds apart. */
const paced = (frame, period) => (frame.length % 2 ? [...frame, Math.max(10_000, period - sum(frame))] : [...frame.slice(0, -1), Math.max(10_000, period - sum(frame.slice(0, -1)))]);

const nec = (data) => ({ freq: 38000, frame: paced(spaced([9000, 4500], 560, 560, 1690, data), 108_000), hold: [9000, 2250, 560, 96_190] });
const sirc = (size) => (a, c) => {
  const data = [...bits(c, 7), ...bits(a, size)];
  return { freq: 40000, times: 3, frame: paced([2400, 600, ...data.flatMap((b) => [b ? 1200 : 600, 600])], 45_000) };
};
const rc5 = (a, c, flip) => {
  const data = [1, c & 64 ? 0 : 1, flip, ...bits(a, 5).reverse(), ...bits(c, 6).reverse()];
  return { freq: 36000, frame: paced(joined(data.flatMap((b) => [[!b, 889], [Boolean(b), 889]])), 113_778) };
};
const PROTOCOLS = {
  NEC: (a, c) => nec([...bits(a, 8), ...invert(bits(a, 8)), ...bits(c, 8), ...invert(bits(c, 8))]),
  NECEXT: (a, c) => nec([...bits(a, 16), ...bits(c, 16)]),
  NEC42: (a, c) => nec([...bits(a, 13), ...invert(bits(a, 13)), ...bits(c, 8), ...invert(bits(c, 8))]),
  NEC42EXT: (a, c) => nec([...bits(a, 26), ...bits(c, 16)]),
  SAMSUNG32: (a, c) => ({ freq: 38000, times: 2, frame: paced(spaced([4500, 4500], 560, 560, 1690, [...bits(a, 8), ...bits(a, 8), ...bits(c, 8), ...invert(bits(c, 8))]), 108_000) }),
  PIONEER: (a, c) => ({ freq: 40000, times: 2, frame: paced(spaced([8500, 4225], 500, 500, 1500, [...bits(a, 8), ...invert(bits(a, 8)), ...bits(c, 8), ...invert(bits(c, 8))]), 80_000) }),
  RCA: (a, c) => ({ freq: 56000, times: 2, frame: paced(spaced([4000, 4000], 500, 1000, 2000, [...bits(a, 4), ...bits(c, 8), ...invert(bits(a, 4)), ...invert(bits(c, 8))]), 64_000) }),
  KASEIKYO: (a, c) => {
    const vendor = (a >>> 8) & 0xffff;
    const parity = (vendor & 0xff) ^ (vendor >> 8);
    const bytes = [vendor & 0xff, vendor >> 8, ((parity & 15) ^ (parity >> 4)) | (a & 0xf0), (a & 15) | ((c & 15) << 4), (((a >>> 24) & 3) << 6) | ((c >> 4) & 63)];
    return { freq: 37000, times: 2, frame: paced(spaced([3456, 1728], 432, 432, 1296, [...bytes, bytes[2] ^ bytes[3] ^ bytes[4]].flatMap((b) => bits(b, 8))), 130_000) };
  },
  SIRC: sirc(5), SIRC15: sirc(8), SIRC20: sirc(13),
  RC5: rc5, RC5X: (a, c, flip) => rc5(a, c | 64, flip),
  RC6: (a, c, flip) => {
    const half = (b, t) => [[Boolean(b), t], [!b, t]];
    const levels = [[true, 2666], [false, 889], ...[1, 0, 0, 0].flatMap((b) => half(b, 444)), ...half(flip, 889), ...[...bits(a, 8).reverse(), ...bits(c, 8).reverse()].flatMap((b) => half(b, 444))];
    return { freq: 36000, frame: paced(joined(levels), 106_700) };
  },
};
export const isShort = (text) => /^\s*[a-z]+\d*(ext|x)?(\s+[\da-f]{1,8}){2}\s*$/i.test(text) && text.trim().split(/\s+/)[0].toUpperCase() in PROTOCOLS;

/**
 * "RC5 00 0C" becomes [code, alternate] in Global Caché's format. Only RC5 and RC6 have an alternate: they flip one
 * bit with every press, and without that a TV takes a second press for the first one being held.
 */
export function expand(text) {
  const [name, address, command] = text.trim().split(/\s+/);
  const make = (flip) => {
    const { freq, frame, hold = [], times = 1 } = PROTOCOLS[name.toUpperCase()](parseInt(address, 16), parseInt(command, 16), flip);
    const cycles = [...frame, ...hold].map((t) => Math.min(50_000, Math.max(4, Math.round(t * freq / 1e6))));
    return `sendir,1:1,1,${freq},${times},${hold.length ? frame.length + 1 : 1},${cycles.join(',')}`;
  };
  return /^RC/i.test(name) && !/^RCA/i.test(name) ? [make(0), make(1)] : [make(0)];
}
