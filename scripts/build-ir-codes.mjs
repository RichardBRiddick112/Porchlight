// Builds the code library in /ir-codes. Only needed to refresh it; the app doesn't use this file.
//
//   node scripts/build-ir-codes.mjs <IRDB> <Flipper-IRDB> <list>
//
// <IRDB>          https://github.com/flipperdevices/IRDB, unpacked (MIT license)
// <Flipper-IRDB>  https://github.com/Lucaslhm/Flipper-IRDB, unpacked
// <list>          a text file with the paths from it to use, one per line. Only files added after its commit 2319685 are
//                 under CC0: git diff -M50 --diff-filter=A --name-only 2319685 HEAD
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { FIXED_BUTTONS, readIr } from '../server/core/remote.js';
import { expand, isShort } from '../server/core/ir-codes.js';

const [irdb, extra, list] = process.argv.slice(2);
const OUT = new URL('../ir-codes/', import.meta.url).pathname;
const FOLDERS = { TVs: 'tv', Projector: 'projector', A_V_receiver: 'receiver', Box: 'box', DVD: 'player' };
const EXTRA_FOLDERS = { TVs: 'tv', Projectors: 'projector', Audio_and_Video_Receivers: 'receiver', SoundBars: 'receiver', Streaming_Devices: 'box', 'DVB-T': 'box', DVD_Players: 'player', CD_Players: 'player' };
const SPELLING = { Mitsubushi: 'Mitsubishi', BOSE: 'Bose', 'Curtis_Mathis': 'Curtis Mathes', CurtisMathis: 'Curtis Mathes', 'Fossi Audio': 'Fosi Audio', Hantarex_: 'Hantarex', Macintosh: 'McIntosh', Mcintosh: 'McIntosh', PolkAudio: 'Polk Audio', ContinentalEdison: 'Continental Edison', Lgm: 'LGM', Dll: 'Dell', AUX: 'AUX', RealPlay: 'RealPlay' };
const MAX_SETS = 30;

// ---- what each button is called there, and here ----
const fixed = {};
const say = (id, ...names) => { for (const n of names) fixed[n] = id; };
say('power', 'power', 'power toggle', 'pwr', 'on off', 'on/off', 'power on off', 'power on/off');
say('on', 'on', 'power on', 'poweron', 'turn on');
say('off', 'off', 'power off', 'poweroff', 'power off only', 'turn off');
say('volumeUp', 'vol+', 'vol up', 'volume up', 'volume+', 'volup');
say('volumeDown', 'vol-', 'vol dn', 'vol down', 'volume down', 'volume-', 'voldown');
say('channelUp', 'ch+', 'ch next', 'ch up', 'channel up'); say('channelDown', 'ch-', 'ch prev', 'ch down', 'channel down');
for (const id of ['mute', 'up', 'down', 'left', 'right', 'back', 'home', 'play', 'pause', 'stop', 'next', 'previous', 'enter']) say(id, id);
say('select', 'ok', 'select'); say('next', 'skip forward', 'next chapter'); say('previous', 'prev', 'skip back', 'prev chapter');
say('playPause', 'play pause', 'play/pause'); say('rewind', 'rew', 'rewind'); say('fastForward', 'ff', 'fast forward', 'fastforward');
for (let n = 0; n < 10; n++) say(`digit${n}`, String(n));
const EXTRAS = { menu: 'Menu', guide: 'Guide', 'program-guide': 'Guide', 'program guide': 'Guide', info: 'Info', exit: 'Exit', last: 'Last channel', 'tv av': 'Input button', input: 'Input button', source: 'Input button', display: 'Display', record: 'Record', eject: 'Open or close', sleep: 'Sleep', subtitle: 'Subtitles', caption: 'Subtitles', cc: 'Subtitles', red: 'Red', green: 'Green', yellow: 'Yellow', blue: 'Blue', settings: 'Settings', options: 'Options', option: 'Options', title: 'Title', list: 'List', favorite: 'Favorites', 'page up': 'Page up', 'page down': 'Page down', netflix: 'Netflix', prime: 'Prime Video', youtube: 'YouTube', freeze: 'Freeze', 'livetv': 'Live TV', vod: 'On demand', 'zoom': 'Zoom' };
const inputName = (n, kind) => {
  let m = /^(?:input - )?hdmi ?_?(\d)?$/.exec(n);
  if (m) return m[1] ? `HDMI ${m[1]}` : 'HDMI';
  m = /^(av|component|video|pc|aux|optical|coax|usb|tape|vcr|dvd|cd|tv|sat|game|phono|tuner|bluetooth|computer|vga)(?: input)?(?: ?(\d))?$/.exec(n);
  if (!m || (kind !== 'receiver' && ['usb', 'tape', 'vcr', 'dvd', 'cd', 'tv', 'sat', 'game', 'phono', 'tuner', 'aux', 'bluetooth'].includes(m[1])) || kind === 'box' || kind === 'player') return null;
  const words = { av: 'AV', component: 'Component', video: 'Video', pc: 'PC', aux: 'Aux', optical: 'Optical', coax: 'Coaxial', usb: 'USB', tape: 'Tape', vcr: 'VCR', dvd: 'DVD', cd: 'CD', tv: 'TV', sat: 'Satellite', game: 'Game', phono: 'Phono', tuner: 'Radio', bluetooth: 'Bluetooth', computer: 'Computer', vga: 'VGA' };
  return words[m[1]] + (m[2] ? ` ${m[2]}` : '');
};
/** 'power', 'input:HDMI 1' or 'extra:Guide'. */
function buttonFor(name, kind) {
  const n = name.toLowerCase().replace(/_/g, ' ').trim();
  if (fixed[n]) return fixed[n];
  const input = inputName(n, kind);
  return input ? `input:${input}` : EXTRAS[n] ? `extra:${EXTRAS[n]}` : null;
}

// ---- reading the files ----
const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(join(d, f.name)) : f.name.endsWith('.ir') ? [join(d, f.name)] : []));
const parse = (p) => readFileSync(p, 'latin1').split(/\n#[^\n]*/).map((b) => Object.fromEntries([...b.matchAll(/^(\w+): *(.*?)\r?$/gm)].map((m) => [m[1], m[2]]))).filter((k) => k.name && (k.protocol || k.data));
const hex = (s) => s.trim().split(/\s+/).reverse().join('').replace(/^0+(?=..)/, '').toUpperCase();
const short = (k) => `${k.protocol} ${hex(k.address)} ${hex(k.command)}`;
const frameOf = (a) => { const i = a.findIndex((x, n) => n % 2 && x > 8000 && n > 2); return i < 0 ? a : a.slice(0, i); };
const timesOf = (code) => { const [, , , freq, , , ...c] = code.split(','); return frameOf(c.map((v) => v * 1e6 / freq)); };
const keyOf = (a) => { const m = [...a].sort((x, y) => x - y)[Math.floor(a.length / 5)]; return a.map((d) => (d / m < 1.5 ? 1 : d / m < 2.55 ? 2 : 3)).join(''); };

const sources = [
  ...Object.entries(FOLDERS).flatMap(([folder, kind]) => { const root = join(irdb, 'database/categories', folder); return walk(root).map((p) => ({ kind, brand: relative(root, p).split('/')[0], p })); }),
  ...readFileSync(list, 'utf8').split('\n').filter(Boolean).map((l) => ({ kind: EXTRA_FOLDERS[l.split('/')[0]], brand: l.split('/')[1], p: join(extra, l), model: basename(l, '.ir') })).filter((s) => s.kind && !s.brand.endsWith('.ir')),
].map((s) => ({ ...s, signals: parse(s.p) }));

// Many recordings are of a protocol we know. Then the short code is better: exact, and it says what it is.
const known = new Map();
for (const s of sources) for (const k of s.signals) {
  if (!k.protocol) continue;
  const code = short(k);
  if (known.has(code) || !isShort(code)) continue;
  known.set(code, null);
  for (const c of expand(code)) { const t = timesOf(c); const key = keyOf(t); if (!known.has(key)) known.set(key, []); known.get(key).push([code, t]); }
}
function codeOf(k) {
  if (k.protocol) { const c = short(k); return isShort(c) ? c : null; }
  const freq = Number(k.frequency);
  const all = k.data.trim().split(/\s+/).map(Number);
  const frame = frameOf(all);
  const same = (known.get(keyOf(frame)) ?? []).find(([, t]) => t.length === frame.length && t.every((v, i) => Math.abs(v - frame[i]) < 120 + v * 0.2));
  if (same) return same[0];
  // A recording often holds the same thing twice. Once is enough, sent twice.
  const next = all.slice(frame.length + 1, 2 * frame.length + 1);
  const twice = next.length === frame.length && next.every((v, i) => Math.abs(v - frame[i]) < 100 + v * 0.15);
  let part = twice ? all.slice(0, frame.length + 1) : all;
  if (part.length % 2) part = [...part, 40_000];
  if (part.length < 12 || part.length > 500) return null;
  try { return readIr(`sendir,1:1,1,${freq},${twice ? 2 : 1},1,${part.map((t) => Math.min(50_000, Math.max(4, Math.round(t * freq / 1e6)))).join(',')}`).slice(13); } catch { return null; }
}
/** What makes two recordings the same, however they were timed. */
const mark = (code) => { if (isShort(code)) return code; const [f, , , ...c] = code.split(','); return `raw ${keyOf(frameOf(c.map((v) => v * 1e6 / f)))}`; };

// ---- one list per brand ----
const brands = new Map();
for (const s of sources) {
  const codes = {};
  const flips = {};
  for (const k of s.signals) {
    const flip = /_r$/.test(k.name);
    const id = buttonFor(flip ? k.name.slice(0, -2) : k.name, s.kind);
    const code = id && codeOf(k);
    if (code) (flip ? flips : codes)[id] ??= code;
  }
  // Some lists call the power button On as well. It would switch a TV off that's already on.
  for (const id of ['on', 'off']) if (codes.power && codes[id] === codes.power) delete codes[id];
  if (!codes.home && codes['extra:Menu']) { codes.home = codes['extra:Menu']; if (flips['extra:Menu']) flips.home = flips['extra:Menu']; delete codes['extra:Menu']; }
  // Recordings of remotes that flip a bit with every press come in pairs.
  for (const [id, code] of Object.entries(flips)) if (codes[id] && !isShort(codes[id]) && !isShort(code) && mark(code) !== mark(codes[id])) codes[id] = [codes[id], code];
  if (!(codes.power || codes.on) && !codes.volumeUp) continue;
  if (Object.keys(codes).length < 3) continue;
  const name = SPELLING[s.brand] ?? s.brand.replace(/_/g, ' ').trim();
  const known = [...brands.keys()].find((b) => b.toLowerCase() === `${s.kind}/${name}`.toLowerCase()) ?? `${s.kind}/${name}`;
  if (!brands.has(known)) brands.set(known, []);
  brands.get(known).push({ codes, model: s.model });
}
// Listed under TVs, but it's the remote of a cable box.
if (brands.has('tv/Xfinity')) brands.set('box/Xfinity', brands.get('tv/Xfinity').map((s) => ({ ...s, codes: { ...s.codes } })));
const first = (c) => (Array.isArray(c) ? c[0] : c);
// Widely known commands that few remotes have, and that activities need: separate on and off, and one for each input.
const WIDELY_KNOWN = [
  { if: ['volumeUp', 'Samsung32 07 07'], codes: { on: 'Samsung32 07 99', off: 'Samsung32 07 98', 'input:HDMI 1': 'Samsung32 07 E9', 'input:HDMI 2': 'Samsung32 07 BE', 'input:HDMI 3': 'Samsung32 07 C2', 'input:HDMI 4': 'Samsung32 07 C5' }, brand: 'tv/Samsung' },
  { if: ['volumeUp', 'NEC 04 02'], codes: { on: 'NEC 04 C4', off: 'NEC 04 C5', 'input:HDMI 1': 'NEC 04 CE', 'input:HDMI 2': 'NEC 04 CC', 'input:HDMI 3': 'NEC 04 E9', 'input:HDMI 4': 'NEC 04 DA' }, brand: 'tv/LG' },
  { if: ['volumeUp', 'SIRC 01 12'], codes: { on: 'SIRC 01 2E', off: 'SIRC 01 2F', 'input:HDMI 1': 'SIRC15 1A 5A', 'input:HDMI 2': 'SIRC15 1A 5B', 'input:HDMI 3': 'SIRC15 1A 5C', 'input:HDMI 4': 'SIRC15 1A 5D' }, brand: 'tv/Sony' },
];
const ORDER = [...FIXED_BUTTONS.map((b) => b.id)];
const place = (id) => { const i = ORDER.indexOf(id); return i < 0 ? (id.startsWith('input:') ? 500 : 600) : i; };

for (const kind of new Set(Object.values(EXTRA_FOLDERS))) rmSync(join(OUT, kind), { recursive: true, force: true });
let [files, total, before] = [0, 0, 0];
for (const [key, sets] of brands) {
  before += sets.length;
  // Remotes that agree on every button they share, and share enough of them, are one set.
  const merged = [];
  for (const s of sets.sort((a, b) => Object.keys(b.codes).length - Object.keys(a.codes).length)) {
    const twin = merged.find((m) => {
      const shared = Object.keys(s.codes).filter((id) => m.codes[id] && !id.includes(':'));
      return shared.length >= Math.min(3, Object.keys(s.codes).length) && shared.every((id) => mark(first(m.codes[id])) === mark(first(s.codes[id])));
    });
    if (twin) { twin.count++; twin.codes = { ...s.codes, ...twin.codes }; if (s.model) (twin.models ??= []).push(s.model); } else merged.push({ count: 1, codes: s.codes, models: s.model ? [s.model] : undefined });
  }
  for (const s of merged) for (const w of WIDELY_KNOWN) if (w.brand === key && s.codes[w.if[0]] === w.if[1]) s.codes = { ...w.codes, ...s.codes };
  const score = (s) => s.count * 3 + (isShort(first(s.codes.power ?? s.codes.volumeUp ?? '')) ? 4 : 0) + Object.keys(s.codes).length / 20 + (s.models ? 3 : 0) + (s.codes['input:HDMI 1'] ? 6 : 0);
  const best = merged.sort((a, b) => score(b) - score(a)).slice(0, MAX_SETS);
  const [kind, brand] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
  const lines = best.map((s) => {
    const models = [...new Set(s.models ?? [])].map((m) => m.replace(/_/g, ' ').replace(new RegExp(`^${brand.replace(/[^\w ]/g, '.')}[ -]*`, 'i'), '').trim()).filter(Boolean).slice(0, 3);
    return `  { ${models.length ? `"remote": ${JSON.stringify(models.join(', '))}, ` : ''}"buttons": {${Object.entries(s.codes).sort((a, b) => place(a[0]) - place(b[0])).map(([id, c]) => `${JSON.stringify(id)}: ${JSON.stringify(c)}`).join(', ')}} }`;
  });
  mkdirSync(join(OUT, kind), { recursive: true });
  writeFileSync(join(OUT, kind, `${brand}.json`), `[\n${lines.join(',\n')}\n]\n`);
  files++; total += best.length;
}
console.log(`${files} files, ${total} sets of buttons from ${before} remotes`);
