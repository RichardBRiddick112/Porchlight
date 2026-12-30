// The messages of ESPHome's own protocol ("native API") that this app uses, and how they're written down as bytes.
// Fields the app has no use for are left out: what isn't listed here is skipped when reading.

const FORMAT = { format: [1, 'string'], rate: [2, 'uint'], channels: [3, 'uint'], purpose: [4, 'uint'] };
const PAIR = { name: [1, 'string'], value: [2, 'string'] };
const WAKE_WORD = { id: [1, 'string'], name: [2, 'string'] };

/** number: [message name, { field name: [field number, type] }]. A type with "*" is a list. Fields instead of a type are a list of messages inside this one. */
const MESSAGES = {
  1: ['Hello', { client: [1, 'string'], major: [2, 'uint'], minor: [3, 'uint'] }],
  2: ['HelloAnswer', { major: [1, 'uint'], minor: [2, 'uint'], server: [3, 'string'], name: [4, 'string'] }],
  3: ['SignIn', { password: [1, 'string'] }],
  4: ['SignInAnswer', { wrong: [1, 'bool'] }],
  5: ['Goodbye', {}],
  6: ['GoodbyeAnswer', {}],
  7: ['Ping', {}],
  8: ['PingAnswer', {}],
  9: ['AboutRequest', {}],
  10: ['About', { password: [1, 'bool'], name: [2, 'string'], mac: [3, 'string'], version: [4, 'string'], model: [6, 'string'], sleeps: [7, 'bool'], project: [8, 'string'], maker: [12, 'string'], friendlyName: [13, 'string'], area: [16, 'string'], voice: [17, 'uint'], takesKey: [26, 'bool'] }],
  11: ['ListEntities', {}],
  12: ['binary_sensor', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], deviceClass: [5, 'string'], isStatus: [6, 'bool'], disabled: [7, 'bool'], category: [9, 'uint'], deviceId: [10, 'uint'] }],
  13: ['cover', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], assumed: [5, 'bool'], position: [6, 'bool'], deviceClass: [8, 'string'], disabled: [9, 'bool'], category: [11, 'uint'], stop: [12, 'bool'], deviceId: [13, 'uint'] }],
  14: ['fan', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], speed: [6, 'bool'], speeds: [8, 'uint'], disabled: [9, 'bool'], category: [11, 'uint'], deviceId: [13, 'uint'] }],
  15: ['light', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], modes: [12, 'uint*'], minMireds: [9, 'float'], maxMireds: [10, 'float'], effects: [11, 'string*'], disabled: [13, 'bool'], category: [15, 'uint'], deviceId: [16, 'uint'] }],
  16: ['sensor', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], unit: [6, 'string'], decimals: [7, 'uint'], deviceClass: [9, 'string'], disabled: [12, 'bool'], category: [13, 'uint'], deviceId: [14, 'uint'] }],
  17: ['switch', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], assumed: [6, 'bool'], disabled: [7, 'bool'], category: [8, 'uint'], deviceClass: [9, 'string'], deviceId: [10, 'uint'] }],
  18: ['text_sensor', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], disabled: [6, 'bool'], category: [7, 'uint'], deviceClass: [8, 'string'], deviceId: [9, 'uint'] }],
  19: ['ListDone', {}],
  20: ['Subscribe', {}],
  21: ['binary_sensor:state', { key: [1, 'fixed32'], state: [2, 'bool'], missing: [3, 'bool'], deviceId: [4, 'uint'] }],
  22: ['cover:state', { key: [1, 'fixed32'], legacy: [2, 'uint'], position: [3, 'float'], moving: [5, 'uint'], deviceId: [6, 'uint'] }],
  23: ['fan:state', { key: [1, 'fixed32'], on: [2, 'bool'], level: [6, 'uint'], deviceId: [8, 'uint'] }],
  24: ['light:state', { key: [1, 'fixed32'], on: [2, 'bool'], brightness: [3, 'float'], mode: [11, 'uint'], colorBrightness: [10, 'float'], red: [4, 'float'], green: [5, 'float'], blue: [6, 'float'], mireds: [8, 'float'], cold: [12, 'float'], warm: [13, 'float'], effect: [9, 'string'], deviceId: [14, 'uint'] }],
  25: ['sensor:state', { key: [1, 'fixed32'], state: [2, 'float'], missing: [3, 'bool'], deviceId: [4, 'uint'] }],
  26: ['switch:state', { key: [1, 'fixed32'], state: [2, 'bool'], deviceId: [3, 'uint'], missing: [4, 'bool'] }],
  27: ['text_sensor:state', { key: [1, 'fixed32'], state: [2, 'string'], missing: [3, 'bool'], deviceId: [4, 'uint'] }],
  30: ['cover:set', { key: [1, 'fixed32'], hasPosition: [4, 'bool'], position: [5, 'float'], stop: [8, 'bool'], deviceId: [9, 'uint'] }],
  31: ['fan:set', { key: [1, 'fixed32'], hasOn: [2, 'bool'], on: [3, 'bool'], hasLevel: [10, 'bool'], level: [11, 'uint'], deviceId: [14, 'uint'] }],
  32: ['light:set', { key: [1, 'fixed32'], hasOn: [2, 'bool'], on: [3, 'bool'], hasBrightness: [4, 'bool'], brightness: [5, 'float'], hasMode: [22, 'bool'], mode: [23, 'uint'], hasColorBrightness: [20, 'bool'], colorBrightness: [21, 'float'], hasRgb: [6, 'bool'], red: [7, 'float'], green: [8, 'float'], blue: [9, 'float'], hasMireds: [12, 'bool'], mireds: [13, 'float'], hasCold: [24, 'bool'], cold: [25, 'float'], hasWarm: [26, 'bool'], warm: [27, 'float'], hasEffect: [18, 'bool'], effect: [19, 'string'], deviceId: [28, 'uint'] }],
  33: ['switch:set', { key: [1, 'fixed32'], state: [2, 'bool'], deviceId: [3, 'uint'] }],
  36: ['TimeRequest', {}],
  37: ['Time', { seconds: [1, 'fixed32'] }],
  46: ['climate', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], hasNow: [5, 'bool'], twoPoint: [6, 'bool'], modes: [7, 'uint*'], min: [8, 'float'], max: [9, 'float'], disabled: [18, 'bool'], category: [20, 'uint'], deviceId: [26, 'uint'], features: [27, 'uint'] }],
  47: ['climate:state', { key: [1, 'fixed32'], mode: [2, 'uint'], now: [3, 'float'], target: [4, 'float'], low: [5, 'float'], high: [6, 'float'], action: [8, 'uint'], humidity: [14, 'float'], deviceId: [16, 'uint'] }],
  48: ['climate:set', { key: [1, 'fixed32'], hasMode: [2, 'bool'], mode: [3, 'uint'], hasTarget: [4, 'bool'], target: [5, 'float'], hasLow: [6, 'bool'], low: [7, 'float'], hasHigh: [8, 'bool'], high: [9, 'float'], deviceId: [24, 'uint'] }],
  49: ['number', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], min: [6, 'float'], max: [7, 'float'], step: [8, 'float'], disabled: [9, 'bool'], category: [10, 'uint'], unit: [11, 'string'], deviceClass: [13, 'string'], deviceId: [14, 'uint'] }],
  50: ['number:state', { key: [1, 'fixed32'], state: [2, 'float'], missing: [3, 'bool'], deviceId: [4, 'uint'] }],
  51: ['number:set', { key: [1, 'fixed32'], state: [2, 'float'], deviceId: [3, 'uint'] }],
  52: ['select', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], options: [6, 'string*'], disabled: [7, 'bool'], category: [8, 'uint'], deviceId: [9, 'uint'] }],
  53: ['select:state', { key: [1, 'fixed32'], state: [2, 'string'], missing: [3, 'bool'], deviceId: [4, 'uint'] }],
  54: ['select:set', { key: [1, 'fixed32'], state: [2, 'string'], deviceId: [3, 'uint'] }],
  58: ['lock', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], disabled: [6, 'bool'], category: [7, 'uint'], assumed: [8, 'bool'], needsCode: [10, 'bool'], deviceId: [12, 'uint'] }],
  59: ['lock:state', { key: [1, 'fixed32'], state: [2, 'uint'], deviceId: [3, 'uint'] }],
  60: ['lock:set', { key: [1, 'fixed32'], command: [2, 'uint'], deviceId: [5, 'uint'] }],
  61: ['button', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], disabled: [6, 'bool'], category: [7, 'uint'], deviceClass: [8, 'string'], deviceId: [9, 'uint'] }],
  62: ['button:set', { key: [1, 'fixed32'], deviceId: [2, 'uint'] }],
  63: ['media_player', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], disabled: [6, 'bool'], category: [7, 'uint'], pause: [8, 'bool'], formats: [9, FORMAT], deviceId: [10, 'uint'] }],
  64: ['media_player:state', { key: [1, 'fixed32'], state: [2, 'uint'], volume: [3, 'float'], muted: [4, 'bool'], deviceId: [5, 'uint'] }],
  65: ['media_player:set', { key: [1, 'fixed32'], hasCommand: [2, 'bool'], command: [3, 'uint'], hasVolume: [4, 'bool'], volume: [5, 'float'], deviceId: [10, 'uint'] }],
  // Talking, see esphome-voice.js.
  89: ['voice:join', { on: [1, 'bool'], flags: [2, 'uint'] }],
  90: ['voice:ask', { start: [1, 'bool'], flags: [3, 'uint'] }],
  91: ['voice:answer', { port: [1, 'uint'], failed: [2, 'bool'] }],
  92: ['voice:event', { event: [1, 'uint'], about: [2, PAIR] }],
  106: ['voice:sound', { sound: [1, 'bytes'], end: [2, 'bool'] }],
  121: ['voice:words?', {}],
  122: ['voice:words', { words: [1, WAKE_WORD], active: [2, 'string*'] }],
  123: ['voice:choose', { active: [1, 'string*'] }],
  124: ['key:set', { key: [1, 'string'] }],
  125: ['key:answer', { done: [1, 'bool'] }],
  109: ['valve', { objectId: [1, 'string'], key: [2, 'fixed32'], name: [3, 'string'], disabled: [6, 'bool'], category: [7, 'uint'], deviceClass: [8, 'string'], assumed: [9, 'bool'], position: [10, 'bool'], deviceId: [12, 'uint'] }],
  110: ['valve:state', { key: [1, 'fixed32'], position: [2, 'float'], deviceId: [4, 'uint'] }],
  111: ['valve:set', { key: [1, 'fixed32'], hasPosition: [2, 'bool'], position: [3, 'float'], deviceId: [5, 'uint'] }],
};
const NUMBERS = Object.fromEntries(Object.entries(MESSAGES).map(([n, [name]]) => [name, Number(n)]));
const EMPTY = { string: '', bool: false, bytes: Buffer.alloc(0) };
const WIRE = { uint: 0, bool: 0, string: 2, bytes: 2, fixed32: 5, float: 5 };

function varint(value) {
  const out = [];
  let n = value >>> 0;
  while (n > 127) { out.push((n & 127) | 128); n >>>= 7; }
  out.push(n);
  return Buffer.from(out);
}
/** Reads one number and says where the next thing starts. Bits above 32 are dropped, because nothing here needs them. */
function readVarint(b, at) {
  let value = 0;
  for (let i = 0; i < 10; i += 1) {
    if (at + i >= b.length) return null;
    const byte = b[at + i];
    if (i < 5) value = (value | ((byte & 127) << (7 * i))) >>> 0;
    if (byte < 128) return [value, at + i + 1];
  }
  throw new Error('Bad number');
}
export { readVarint, varint };

function piece(number, type, value) {
  const head = varint((number << 3) | WIRE[type]);
  if (type === 'bytes') return Buffer.concat([head, varint(value.length), value]);
  if (type === 'string') { const t = Buffer.from(String(value)); return Buffer.concat([head, varint(t.length), t]); }
  if (type === 'float' || type === 'fixed32') { const n = Buffer.alloc(4); if (type === 'float') n.writeFloatLE(value); else n.writeUInt32LE(value >>> 0); return Buffer.concat([head, n]); }
  return Buffer.concat([head, varint(Number(value))]);
}

/** @returns {[number, Buffer]} the number of the message and its bytes */
export function encode(name, values = {}) {
  const number = NUMBERS[name];
  if (!number) throw new Error(`Unknown message ${name}`);
  return [number, pack(MESSAGES[number][1], values)];
}
function pack(fields, values) {
  const out = [];
  for (const [field, [n, type]] of Object.entries(fields)) {
    const v = values[field];
    if (v === undefined) continue;
    if (typeof type === 'object') { for (const x of v) out.push(piece(n, 'bytes', pack(type, x))); continue; }
    const one = type.replace('*', '');
    // What's empty is left out, which is how the other side reads it too.
    for (const x of Array.isArray(v) ? v : [v]) if (Array.isArray(v) || x) out.push(piece(n, one, x));
  }
  return Buffer.concat(out);
}

/** @returns {{ message: string, [field: string]: any } | null} nothing for a message this app has no use for */
export function decode(number, b) {
  if (!Object.hasOwn(MESSAGES, number)) return null;
  const [message, fields] = MESSAGES[number];
  return { message, ...unpack(fields, b) };
}
function unpack(fields, b) {
  const out = Object.fromEntries(Object.entries(fields).map(([k, [, type]]) => [k, typeof type === 'object' || type.endsWith('*') ? [] : EMPTY[type] ?? 0]));
  const known = new Map(Object.entries(fields).map(([k, [n, type]]) => [n, [k, type]]));
  const next = (at) => readVarint(b, at) ?? (() => { throw new Error('Message ends too early'); })();
  let at = 0;
  while (at < b.length) {
    let tag;
    [tag, at] = next(at);
    const wire = tag & 7;
    let raw;
    if (wire === 0) [raw, at] = next(at);
    else if (wire === 1 || wire === 5 || wire === 2) {
      let size = wire === 1 ? 8 : 4;
      if (wire === 2) [size, at] = next(at);
      if (at + size > b.length) throw new Error('Message ends too early');
      raw = b.subarray(at, at + size);
      at += size;
    } else throw new Error('Unknown kind of field');
    const field = known.get(tag >>> 3);
    if (!field) continue;
    const [key, type] = field;
    if (typeof type === 'object') { if (wire === 2) out[key].push(unpack(type, raw)); continue; }
    const one = type.replace('*', '');
    const read = () => (one === 'string' ? raw.toString() : one === 'bytes' ? raw : one === 'float' ? raw.readFloatLE() : one === 'fixed32' ? raw.readUInt32LE() : one === 'bool' ? Boolean(raw) : raw);
    if (!type.endsWith('*')) { if (WIRE[one] === wire) out[key] = read(); }
    // A list of numbers can come in one go.
    else if (one === 'uint' && wire === 2) { for (let i = 0; i < raw.length;) { const [v, to] = readVarint(raw, i) ?? [0, raw.length]; out[key].push(v); i = to; } }
    else if (WIRE[one] === wire) out[key].push(read());
  }
  return out;
}
