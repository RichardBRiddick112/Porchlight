// Google's compact way of writing messages: a list of numbered fields, each one a number or a piece of data. Enough of it for small devices.
import { readVarint, varint } from './esphome-messages.js';

/** Writes [[field, value], …]. A value is a number, a yes or no, a text, bytes, or such a list again. */
export function pack(fields) {
  return Buffer.concat(fields.filter(([, v]) => v !== undefined).flatMap(([field, v]) => {
    if (typeof v === 'number' || typeof v === 'boolean') return [varint(field << 3), varint(Number(v))];
    const data = Array.isArray(v) ? pack(v) : Buffer.from(v);
    return [varint((field << 3) | 2), varint(data.length), data];
  }));
}
/** Reads the fields: a number, or bytes that can be read again or turned into text. */
export function unpack(b) {
  const out = {};
  let at = 0;
  const number = () => { const r = readVarint(b, at); if (!r) throw new Error('Cut off'); at = r[1]; return r[0]; };
  while (at < b.length) {
    const tag = number();
    const kind = tag & 7;
    if (kind === 0) out[tag >>> 3] = number();
    else {
      const size = kind === 2 ? number() : kind === 1 ? 8 : kind === 5 ? 4 : -1;
      if (size < 0 || at + size > b.length) throw new Error('Not a message');
      out[tag >>> 3] = b.subarray(at, at += size);
    }
  }
  return out;
}
/** Cuts a stream into messages that each start with their length. */
export function framed(onMessage) {
  let left = Buffer.alloc(0);
  return (chunk) => {
    left = Buffer.concat([left, chunk]);
    for (;;) {
      const r = readVarint(left, 0);
      if (!r) return;
      const end = r[1] + r[0];
      if (end > 1_000_000) throw new Error('Message too large');
      if (left.length < end) return;
      const m = left.subarray(r[1], end);
      left = left.subarray(end);
      onMessage(m);
    }
  };
}
export const frame = (message) => Buffer.concat([varint(message.length), message]);
