// Devices that only have a remote control, a serial port or contacts to close, connected through an adapter such as Global Caché's.
// The first two are a list of buttons, and each button is a code. This file knows the buttons and the ways to write a code.
// A device on relays (contact closure) has no buttons, only contacts and how long to close them.
// Nothing here depends on Node, because the screen uses it too.
import { UserError } from './errors.js';
import { expand, isShort } from './ir-codes.js';

export const REMOTE_KINDS = [
  { value: 'tv', name: 'TV or projector' }, { value: 'receiver', name: 'AV receiver or amplifier' }, { value: 'box', name: 'Cable box, streamer or console' }, { value: 'player', name: 'Disc player or other' },
  { value: 'hdmi', name: 'HDMI switch' },
];
export const RELAY_KINDS = [
  { value: 'cover', name: 'Opens and closes (screen, shades)', relay: true }, { value: 'press', name: 'One button (garage door, gate)', relay: true }, { value: 'switch', name: 'On and off (fireplace, amplifier trigger)', relay: true },
];
const list = (o) => Object.entries(o).map(([id, name]) => ({ id, name }));
/** Every button with a fixed meaning. People can add inputs and other buttons with names of their own. */
export const BUTTON_GROUPS = [
  { name: 'Power', buttons: list({ on: 'On', off: 'Off', power: 'Power (one button for both)' }) },
  { name: 'Sound', buttons: list({ volumeUp: 'Volume up', volumeDown: 'Volume down', mute: 'Mute' }) },
  { name: 'Inputs', own: 'input', buttons: [] },
  { name: 'Arrows', buttons: list({ up: 'Up', down: 'Down', left: 'Left', right: 'Right', select: 'OK', back: 'Back', home: 'Home or menu' }) },
  { name: 'Channels', buttons: list({ channelUp: 'Channel up', channelDown: 'Channel down', ...Object.fromEntries(Array.from({ length: 10 }, (_, n) => [`digit${n}`, String(n)])), enter: 'Enter' }) },
  { name: 'Playing', buttons: list({ play: 'Play', pause: 'Pause', playPause: 'Play or pause (one button)', stop: 'Stop', previous: 'Previous', next: 'Next', rewind: 'Rewind', fastForward: 'Fast forward' }) },
  { name: 'Other buttons', own: 'extra', buttons: [] },
];
export const FIXED_BUTTONS = BUTTON_GROUPS.flatMap((g) => g.buttons);
const NAMES = Object.fromEntries(FIXED_BUTTONS.map((b) => [b.id, b.name]));
const KEYS = ['up', 'down', 'left', 'right', 'select', 'back', 'home', 'volumeUp', 'volumeDown', 'mute', 'channelUp', 'channelDown'];
const isDigit = (id) => /^digit\d$/.test(id);

const BAD_CODE = 'That code doesn’t look right. It should start with “sendir,” or with “0000” for a Pronto code. Copy all of it, then try again.';
/**
 * Reads an infrared code in Global Caché's own format, in Pronto's, or a short one such as "NEC 04 08".
 * Resolves to Global Caché's format for output 1:1, which is what's saved.
 */
export function readIr(text) {
  const t = String(text ?? '').trim();
  if (/^0000[\s,]/.test(t)) return fromPronto(t);
  if (isShort(t)) return expand(t)[0];
  const m = /^sendir,\d+:\d+,\d+,(\d+),(\d+),(\d+),([\dA-O,]+)$/.exec(t.replace(/\s+/g, ''));
  if (!m) throw new UserError(BAD_CODE);
  const [freq, repeat, offset] = m.slice(1, 4).map(Number);
  // Letters stand for pairs seen before, so only a code without them can be counted.
  const pulses = m[4].split(',');
  const complete = /[A-O]/.test(m[4]) || (pulses.length % 2 === 0 && pulses.every((p) => Number(p) > 0));
  if (freq < 15000 || freq > 500000 || repeat < 1 || repeat > 50 || offset % 2 !== 1 || !complete || t.length > 12000) throw new UserError(BAD_CODE);
  return `sendir,1:1,1,${freq},${repeat},${offset},${m[4]}`;
}
/** A few protocols need every other press to be slightly different. That second code, if there is one. */
const altOf = (code) => (isShort(String(code)) ? expand(code)[1] : undefined);
function fromPronto(t) {
  const words = t.split(/[\s,]+/).filter(Boolean);
  if (!words.every((w) => /^[\da-f]{4}$/i.test(w)) || words.length < 6 || words.length > 2000) throw new UserError(BAD_CODE);
  const [, divider, once, again, ...pulses] = words.map((w) => parseInt(w, 16));
  if (!divider || !pulses.length || pulses.length !== 2 * (once + again)) throw new UserError('Part of that Pronto code is missing. Copy all of it, then try again.');
  const freq = Math.round(1_000_000 / (divider * 0.241246));
  // The part after the introduction is what repeats while a button is held.
  const offset = once && again ? 2 * once + 1 : 1;
  return readIr(`sendir,1:1,1,${freq},1,${offset},${pulses.map((p) => Math.min(50000, Math.max(4, p))).join(',')}`);
}

/** Turns typed text into bytes, one per character: \r, \n and \x02 mean what programmers expect, and "hex 02 41 0D" is bytes. */
export function readSerial(text) {
  const t = String(text ?? '').trim();
  if (!t || t.length > 500) throw new UserError('Please type what to send.');
  const hex = /^hex[:\s]\s*(.*)$/i.exec(t);
  if (hex) {
    const digits = hex[1].replace(/0x|[\s,]/gi, '');
    if (!digits || digits.length % 2 || !/^[\da-f]+$/i.test(digits)) throw new UserError('Please type the bytes as pairs, such as hex 02 41 0D.');
    return digits.match(/../g).map((b) => String.fromCharCode(parseInt(b, 16))).join('');
  }
  const out = t.replace(/\\(?:x([\da-f]{2})|([rnt\\]))/gi, (_, x, c) => (x ? String.fromCharCode(parseInt(x, 16)) : { r: '\r', n: '\n', t: '\t', '\\': '\\' }[c.toLowerCase()]));
  if (/[^\x00-\xff]/.test(out)) throw new UserError('Serial commands can only have plain letters, numbers and signs.'); // eslint-disable-line no-control-regex
  return out;
}

const number = (v, min, max, or) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= min && n <= max ? n : or; };
export const SERIAL_ENDS = { cr: '\r', crlf: '\r\n', lf: '\n', none: '' };
const OUTPUT = /^\d{1,2}:\d{1,2}$/;
/** A device on relays. `output` opens a cover, or is the only contact. */
export const contactsOf = (part) => (part.link === 'relay' ? [part.output, part.relay.close, part.relay.stop].filter(Boolean) : []);
function cleanRelay(kind, input, old) {
  const output = input.output ?? old.output;
  const r = { ...old.relay, ...input.relay };
  if (!OUTPUT.test(output ?? '')) throw new UserError('Please choose which relay it’s connected to.');
  const relay = { close: kind === 'cover' ? r.close : null, stop: kind === 'cover' && OUTPUT.test(r.stop ?? '') ? r.stop : null, seconds: Math.min(120, Math.max(0.2, Number(r.seconds) || 0.5)) };
  if (kind === 'cover' && !OUTPUT.test(relay.close ?? '')) throw new UserError('Please choose which relay closes it.');
  const used = [output, relay.close, relay.stop].filter(Boolean);
  if (new Set(used).size < used.length) throw new UserError('Open, close and stop each need a relay of their own. If one contact does it all, choose “One button”.');
  return { link: 'relay', output, relay };
}
/** Checks the settings of one device behind an adapter. `old` is what was saved before. */
export function cleanRemote(input, old = {}) {
  const relay = RELAY_KINDS.some((k) => k.value === input.kind);
  if (old.link && relay !== (old.link === 'relay')) throw new UserError('It’s connected in another way, so it can’t become that. Add it as a new device instead.');
  if (relay) return cleanRelay(input.kind, input, old);
  const p = { link: old.link, output: old.output, buttons: old.buttons ?? [], ...input };
  if (!/^\d{1,2}:\d{1,2}$/.test(p.output ?? '') || !['ir', 'serial'].includes(p.link)) throw new UserError('Please choose which output it’s connected to.');
  if (old.link && old.link !== p.link && p.buttons.length) throw new UserError('Its buttons were made for the other kind of output. Add it as a new device instead.');
  const s = { ...old.serial, ...input.serial };
  const line = (v) => { const t = String(v ?? '').trim().slice(0, 200); if (t) readSerial(t); return t; };
  return {
    link: p.link, output: p.output, buttons: p.buttons, repeat: number(input.repeat ?? old.repeat, 1, 10, 1),
    ...(p.link === 'serial' ? { serial: { baud: number(s.baud, 300, 115200, 9600), parity: ['NO', 'ODD', 'EVEN'].includes(s.parity) ? s.parity : 'NO', end: s.end in SERIAL_ENDS ? s.end : 'cr', port: number(s.port, 1, 65535, null), query: line(s.query), whenOn: line(s.whenOn), whenOff: line(s.whenOff) } } : {}),
  };
}

/** Adds a button, or changes the one with that id. `makeId` names inputs and other buttons people add. */
export function cleanButton(part, { id, name, own, code }, makeId) {
  if (!part.buttons) throw new UserError('A device on a relay has no buttons to teach.');
  const old = part.buttons.find((b) => b.id === id);
  if (id && !old && !NAMES[id]) throw new UserError('That button isn’t here any more.', 'missing');
  const clean = part.link === 'ir' ? readIr(code) : (readSerial(code), String(code).trim());
  const alt = part.link === 'ir' ? altOf(code) ?? (old?.code === clean ? old.alt : undefined) : undefined;
  if (id && NAMES[id]) return { id, code: clean, ...(alt ? { alt } : {}) };
  const label = String(name ?? old?.name ?? '').trim().slice(0, 40);
  if (!label) throw new UserError('Please give it a name.');
  return { id: old?.id ?? `${own === 'input' ? 'input' : 'extra'}-${makeId()}`, name: label, code: clean, ...(alt ? { alt } : {}) };
}

/** The buttons that show whether a device listens to a set of codes. A set without any of them is tested with its inputs. */
export const TESTS = ['power', 'on', 'off', 'volumeUp', 'mute'];
/**
 * The order to try a brand's code files in when the model isn't known: the codes most remotes share first, and
 * each combination of power, volume and mute only once, because that's what people can see and hear.
 */
export function orderToTry(sets) {
  const size = (s) => Object.keys(s.buttons).length;
  const seen = new Map();
  for (const s of sets) {
    const key = JSON.stringify(TESTS.some((b) => s.buttons[b]) ? ['power', 'volumeUp', 'mute'].map((b) => s.buttons[b] ?? s.buttons.off) : s.buttons);
    const best = seen.get(key);
    seen.set(key, { set: !best || size(s) > size(best.set) ? s : best.set, alike: Math.max(best?.alike ?? 0, s.alike ?? 1) });
  }
  return [...seen.values()].sort((a, b) => b.alike - a.alike || size(b.set) - size(a.set)).map((x) => x.set);
}

/** One file of the code library, as buttons: { "power": "NEC 04 08", "input:HDMI 1": [code, alternate], … }. Keeps the other buttons in `old`. */
export function libraryButtons(set, old, makeId) {
  const out = [...old];
  for (const [key, value] of Object.entries(set.buttons)) {
    const [text, second] = Array.isArray(value) ? value : [value];
    const full = (t) => readIr(/^\d+,/.test(t) ? `sendir,1:1,1,${t}` : t);
    const alt = second ? full(second) : altOf(text);
    const [own, name] = key.includes(':') ? [key.slice(0, key.indexOf(':')), key.slice(key.indexOf(':') + 1)] : [];
    if (own ? !['input', 'extra'].includes(own) : !NAMES[key]) continue;
    const at = out.findIndex((b) => (own ? b.name === name && b.id.startsWith(`${own}-`) : b.id === key));
    const button = { id: own ? out[at]?.id ?? `${own}-${makeId()}` : key, ...(own ? { name } : {}), code: full(text), ...(alt ? { alt } : {}) };
    if (at < 0) out.push(button); else out[at] = button;
  }
  return out;
}
export const buttonName = (b) => b.name ?? NAMES[b.id] ?? b.id;

/** What a device can do follows from which of its buttons have a code. */
export function remoteDevice(part) {
  if (part.link === 'relay') {
    const about = { nativeId: part.id, name: part.name, model: 'Contact closure' };
    if (part.kind === 'switch') return { ...about, kind: 'switch', caps: ['on'], meta: {} };
    // One contact for everything can't say which way a door goes, so it's never part of "close all shades".
    if (part.kind === 'press') return { ...about, kind: 'switch', caps: [], meta: { garage: true, extraKeys: [{ id: 'press', name: 'Press' }] } };
    return { ...about, kind: 'cover', caps: ['coverMove'], meta: {} };
  }
  const buttons = part.buttons ?? [];
  const has = (id) => buttons.some((b) => b.id === id);
  const keys = KEYS.filter(has);
  const inputs = buttons.filter((b) => b.id.startsWith('input-')).map((b) => ({ id: b.id, name: b.name }));
  const digits = Array.from({ length: 10 }, (_, n) => `digit${n}`).every(has);
  const toggle = has('playPause') && has('previous') && has('next') && !(has('play') && has('pause'));
  const playback = has('play') && has('pause');
  // Only what has no place of its own on the remote. The single power button stays, to put things right when it's out of step.
  const power = (has('on') && has('off')) || has('power');
  const placed = new Set([...KEYS, ...(power ? ['on', 'off'] : []), ...(toggle ? ['playPause', 'previous', 'next'] : []), ...(playback ? ['play', 'pause', ...(has('next') && has('previous') ? ['next', 'previous'] : [])] : [])]);
  const extraKeys = buttons.filter((b) => !placed.has(b.id) && !b.id.startsWith('input-')).map((b) => ({ id: b.id, name: b.id === 'power' ? 'Power button' : isDigit(b.id) ? `Number ${NAMES[b.id]}` : b.id === 'playPause' ? 'Play or pause' : buttonName(b) }));
  const caps = [
    ...(power ? ['on'] : []), ...(keys.length ? ['keys'] : []), ...(inputs.length ? ['source'] : []),
    ...(playback ? ['playback', ...(has('next') && has('previous') ? ['skip'] : [])] : []), ...(part.link === 'serial' || digits ? ['raw'] : []),
  ];
  // An HDMI switch works like a receiver without sound of its own: things are plugged into it, and it goes to a TV or receiver.
  const hdmi = part.kind === 'hdmi';
  const box = part.kind === 'box' || part.kind === 'player';
  return {
    nativeId: part.id, name: part.name, kind: box ? 'media' : hdmi ? 'receiver' : part.kind, caps, model: part.link === 'ir' ? 'Infrared' : 'RS-232',
    meta: {
      keys, ...(inputs.length ? { sources: inputs } : {}), extraKeys, ...(box ? { box: true } : {}), ...(hdmi ? { hdmi: true } : {}), ...(toggle ? { toggle: true } : {}),
      // Nobody hears back from a remote control, so an activity shouldn't trust "already on".
      ...(part.serial?.query ? {} : { assumed: true }),
      ...(caps.includes('raw') ? { rawHelp: part.link === 'serial' ? 'What to send, such as PWON. The end of the line is added for you.' : 'A channel number, such as 502.' } : {}),
    },
  };
}

/**
 * Which buttons to press for a command, in order.
 * @returns {{ press: string[], raw?: string, next: object }} `next` is what the device should be doing afterwards
 */
export function plan(part, set, state) {
  const has = (id) => part.buttons.some((b) => b.id === id);
  const need = (id) => { if (!has(id)) throw new UserError(`${part.name} has no code for “${NAMES[id] ?? id}” yet. Add it in Settings, Rooms, under the adapter.`); return id; };
  const press = [];
  const next = {};
  if ('on' in set) {
    // One button for both only helps when it isn't already the way it should be.
    if (has(set.on ? 'on' : 'off')) press.push(set.on ? 'on' : 'off'); else if (Boolean(state.on) !== set.on) press.push(need('power'));
    next.on = set.on;
    if (!set.on && state.playback) next.playback = 'paused';
  }
  if (set.source) { press.push(need(set.source)); next.source = set.source; }
  if (set.playback) press.push(need(set.playback));
  // The screen has one button for play and pause, so it has to know which comes next.
  if (set.playback === 'play') next.playback = 'playing';
  if (set.playback === 'pause' || set.key === 'stop') next.playback = 'paused';
  if (set.key) press.push(need(set.key)); // the power button on its own changes nothing here, which is how someone corrects the app
  if (set.raw && part.link === 'ir') {
    if (!/^\d{1,5}$/.test(set.raw)) throw new UserError('Please type a channel number, such as 502.');
    press.push(...[...set.raw].map((n) => need(`digit${n}`)), ...(has('enter') ? ['enter'] : []));
  }
  return { press, raw: part.link === 'serial' ? set.raw : undefined, next };
}
