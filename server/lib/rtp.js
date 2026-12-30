// Sound and video travel in numbered packets with a clock (RTP), whichever way they get there.
import { randomBytes } from 'node:crypto';

const PIECE = 160; // a fiftieth of a second of telephone sound

/** What's inside a packet, without the numbers around it. */
export function payload(packet) {
  if (packet.length < 13 || packet[0] >> 6 !== 2) return null;
  let at = 12 + (packet[0] & 15) * 4;
  if (packet[0] & 16) at += 4 + packet.readUInt16BE(at + 2) * 4;
  return packet.subarray(at, packet[0] & 32 ? packet.length - packet[packet.length - 1] : packet.length);
}

/**
 * Sends µ-law sound in pieces of a fiftieth of a second. Its clock goes on during a silence, or the camera would play it at the wrong time.
 * @param {{ type: number, ticks?: number, encode?: (piece: Buffer) => Buffer, send: (packet: Buffer) => void }} options
 * `ticks` is how far the clock goes in one piece, and `encode` turns a piece into what the camera takes
 */
export function talker({ type, ticks = PIECE, encode = (piece) => piece, send }) {
  const source = randomBytes(4);
  let number = randomBytes(2).readUInt16BE();
  let clock = 0;
  let due = 0; // when the next piece should follow the last one
  let rest = Buffer.alloc(0);
  return (sound) => {
    const now = Date.now();
    const pause = now - due > 200;
    if (pause) { if (due) clock += Math.round((now - due) * ticks / 20); due = now; rest = Buffer.alloc(0); }
    rest = Buffer.concat([rest, sound]);
    for (let first = pause; rest.length >= PIECE; first = false) {
      const head = Buffer.alloc(12);
      head[0] = 0x80; head[1] = (first ? 0x80 : 0) | type; head.writeUInt16BE(number, 2); head.writeUInt32BE(clock >>> 0, 4); source.copy(head, 8);
      send(Buffer.concat([head, encode(rest.subarray(0, PIECE))]));
      rest = rest.subarray(PIECE);
      number = (number + 1) & 0xffff;
      clock += ticks;
      due += 20;
    }
  };
}
