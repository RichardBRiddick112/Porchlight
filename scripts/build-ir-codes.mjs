// Builds the code library in /ir-codes. Only needed to refresh it; the app doesn't use this file.
//
//   node scripts/build-ir-codes.mjs <IRDB> <Flipper-IRDB> <list> <SmartIR>
//
// <IRDB>          https://github.com/flipperdevices/IRDB, unpacked (MIT license)
// <Flipper-IRDB>  https://github.com/Lucaslhm/Flipper-IRDB, unpacked
// <list>          a text file with the paths from it to use, one per line. Only files added after its commit 2319685 are
//                 under CC0: git diff -M50 --diff-filter=A --name-only 2319685 HEAD
// <SmartIR>       https://github.com/smartHomeHub/SmartIR, unpacked (MIT license)
//
// It replaces the files it made before, and leaves files with another "source" alone.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { FIXED_BUTTONS, readIr } from '../server/core/remote.js';
import { expand, isShort } from '../server/core/ir-codes.js';

const [irdb, extra, list, smartir] = process.argv.slice(2);
const OUT = new URL('../ir-codes/', import.meta.url).pathname;
const FOLDERS = { TVs: 'tv', Projector: 'projector', A_V_receiver: 'receiver', Box: 'box', DVD: 'player' };
const EXTRA_FOLDERS = { TVs: 'tv', Projectors: 'projector', Audio_and_Video_Receivers: 'receiver', SoundBars: 'receiver', Streaming_Devices: 'box', 'DVB-T': 'box', DVD_Players: 'player', CD_Players: 'player' };
const SPELLING = { Mitsubushi: 'Mitsubishi', BOSE: 'Bose', 'Curtis_Mathis': 'Curtis Mathes', CurtisMathis: 'Curtis Mathes', 'Fossi Audio': 'Fosi Audio', Hantarex_: 'Hantarex', Macintosh: 'McIntosh', Mcintosh: 'McIntosh', PolkAudio: 'Polk Audio', ContinentalEdison: 'Continental Edison', Lgm: 'LGM', Dll: 'Dell', AUX: 'AUX', RealPlay: 'RealPlay', OPTOMA: 'Optoma', Grunding: 'Grundig', OKI: 'Oki', OPPO: 'Oppo', CITIZEN: 'Citizen', WiMiUS: 'Wimius', EliteScreens: 'Elite Screens' };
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

/** The model, when the folder is named after one. Most are numbered lists: Samsung_125_kk_1_125_3601. */
const modelOf = (folder, brand) => {
  if (/_(kk|xm|mx)_?|_\d+_\d+$/.test(folder)) return undefined;
  const plain = (t) => t.toLowerCase().replace(/[^a-z\d]/g, '');
  let t = folder.replace(/_/g, ' ').trim();
  // Take the brand off the front, however it's written.
  for (let i = 1; i <= t.length; i++) if (plain(t.slice(0, i)) === plain(brand)) { t = t.slice(i); break; }
  t = t.replace(/^[\s.-]+/, '').replace(/[\s.-]+$/, '').replace(/^(tv|dvd player|dvd|projector|soundbar)[ -]+(?=\S*\d)/i, '');
  t = t.replace(/^remote /i, '').replace(/ (raw|full|remote|tv|projector)$/i, '');
  return /\d/.test(t) && !/^(\d{1,2}|AA59|BN59|4K ?(TV)?|TV ?\d)$/i.test(t) || /\s/.test(t) ? t : undefined; // "TV" or "2" isn't a model
};

/** SmartIR's recordings are for a Broadlink device: base64, in ticks of 32.84 microseconds. */
function broadlink(text) {
  const bytes = Buffer.from(text, 'base64');
  if (bytes[0] !== 0x26) return null;
  const end = 4 + bytes.readUInt16LE(2);
  const out = [];
  for (let i = 4; i < end && i < bytes.length; i++) { let t = bytes[i]; if (!t) { if (i + 2 >= bytes.length) break; t = bytes.readUInt16BE(i + 1); i += 2; } out.push(Math.round(t * 8192 / 269)); }
  return out.join(' ');
}
const RECEIVERS = [1041, 1120, 1121, 1122, 1123, 1124, 1140, 1160, 1161, 1162, 1280, 1400, 1420, 1421, 1460, 1461, 1480, 1500, 1520, 1580, 1660, 8100, 9999];
const BOXES = [1200, 1220, 1320, 7460];
const SMART_NAMES = { previousChannel: 'ch-', nextChannel: 'ch+', volumeDown: 'vol-', volumeUp: 'vol+', 'Up Arrow': 'up', 'Down Arrow': 'down', 'Left Arrow': 'left', 'Right Arrow': 'right', Up_Arrow: 'up', Down_Arrow: 'down', Left_Arrow: 'left', Right_Arrow: 'right', NavUp: 'up', NavDown: 'down', NavLeft: 'left', NavRight: 'right', Fast_Forward: 'ff', 'Prime Video': 'prime' };
function smartSources() {
  const folder = join(smartir, 'codes/media_player');
  return readdirSync(folder).filter((f) => f.endsWith('.json')).flatMap((f) => {
    const d = JSON.parse(readFileSync(join(folder, f), 'utf8'));
    const signals = [];
    const add = (name, code) => {
      const data = d.commandsEncoding === 'Base64' ? broadlink(code) : d.commandsEncoding === 'Raw' ? JSON.parse(code).map(Math.abs).join(' ') : null;
      if (data) signals.push({ name: SMART_NAMES[name] ?? name.replace(/^Channel (\d)$/, '$1').replace(/^(HDMI)(\d)$/i, '$1 $2'), frequency: '38000', data });
    };
    for (const [name, code] of Object.entries(d.commands)) if (typeof code === 'string') { if (code) add(name, code); } else for (const [n, c] of Object.entries(code)) if (typeof c === 'string' && c) add(n, c);
    // One button for both is listed twice there.
    const [on, off] = ['on', 'off'].map((n) => signals.find((x) => x.name === n));
    if (on && off && on.data === off.data) { on.name = 'power'; signals.splice(signals.indexOf(off), 1); }
    const id = parseInt(f, 10);
    const models = d.supportedModels.filter((m) => m !== 'Unknown' && m !== 'Aldi').map((m) => m.replace(/_/g, ' '));
    return (models.length ? models : [undefined]).map((model) => {
      const other = /^(Noblex|Sansei|Admiral|Fisher|Recco|Philips) (.+)$/.exec(model ?? '');
      return { kind: RECEIVERS.includes(id) ? 'receiver' : BOXES.includes(id) ? 'box' : id === 1360 ? 'projector' : 'tv', brand: other?.[1] ?? d.manufacturer, model: other?.[2] ?? model, from: 'SmartIR', signals };
    });
  });
}

const sources = [
  ...Object.entries(FOLDERS).flatMap(([folder, kind]) => { const root = join(irdb, 'database/categories', folder); return walk(root).map((p) => { const [brand, name] = relative(root, p).split('/'); return { kind, brand, p, model: modelOf(name, brand), from: 'IRDB' }; }); }),
  ...readFileSync(list, 'utf8').split('\n').filter(Boolean).map((l) => ({ kind: EXTRA_FOLDERS[l.split('/')[0]], brand: l.split('/')[1], p: join(extra, l), model: modelOf(basename(l, '.ir'), l.split('/')[1]), from: 'Flipper-IRDB' })).filter((s) => s.kind && !s.brand.endsWith('.ir')),
].map((s) => ({ ...s, signals: parse(s.p) })).concat(smartSources());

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
  if (!codes.power && !codes.on && !codes.volumeUp) continue;
  if (Object.keys(codes).length < (s.model ? 2 : 3)) continue;
  const name = SPELLING[s.brand] ?? s.brand.replace(/_/g, ' ').trim();
  const known = [...brands.keys()].find((b) => b.toLowerCase() === `${s.kind}/${name}`.toLowerCase()) ?? `${s.kind}/${name}`;
  if (!brands.has(known)) brands.set(known, []);
  brands.get(known).push({ codes, model: s.model, from: s.from });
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

const OURS = ['IRDB', 'Flipper-IRDB', 'SmartIR'];
const safe = (t) => t.replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').replace(/[. ]+$/, '').trim();
for (const kind of new Set(Object.values(EXTRA_FOLDERS))) {
  mkdirSync(join(OUT, kind), { recursive: true });
  for (const f of readdirSync(join(OUT, kind))) { const old = JSON.parse(readFileSync(join(OUT, kind, f), 'utf8')); if (Array.isArray(old) || OURS.includes(old.source)) rmSync(join(OUT, kind, f)); }
}
/** Whether two remotes agree on every button they share, and share enough of them to tell. */
const agree = (a, b) => {
  const shared = Object.keys(a).filter((id) => b[id] && !id.includes(':'));
  return shared.length >= Math.min(3, Object.keys(a).length) && shared.every((id) => mark(first(a[id])) === mark(first(b[id])));
};
let [named, unnamed] = [0, 0];
for (const [key, all] of brands) {
  const [kind, brand] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
  // Some lists say On or Off for what is the power button on the brand's other remotes. That would do the opposite half the time.
  const uses = (id, code) => all.filter((s) => s.codes[id] && mark(first(s.codes[id])) === code).length;
  for (const s of all) for (const id of ['on', 'off']) {
    const code = s.codes[id] && mark(first(s.codes[id]));
    if (!code || uses('power', code) < 2 || uses('power', code) <= uses(id, code)) continue;
    s.codes.power ??= s.codes[id];
    delete s.codes[id];
  }
  const known = [];
  for (const s of all.filter((x) => x.model)) {
    // Two recordings of one model belong together, unless they contradict each other.
    const same = known.filter((k) => safe(k.model).toLowerCase() === safe(s.model).toLowerCase());
    const twin = same.find((k) => agree(s.codes, k.codes));
    if (twin) twin.codes = { ...s.codes, ...twin.codes }; else known.push({ ...s, model: same.length ? `${s.model} (${same.length + 1})` : s.model, alike: 1 });
  }
  // The rest came without a model number. Those that agree are one set.
  let others = [];
  for (const s of all.filter((x) => !x.model).sort((a, b) => Object.keys(b.codes).length - Object.keys(a.codes).length)) {
    const twin = others.find((m) => agree(s.codes, m.codes));
    if (twin) { twin.alike++; twin.codes = { ...s.codes, ...twin.codes }; } else others.push({ ...s, alike: 1 });
  }
  const score = (s) => s.alike * 3 + (isShort(first(s.codes.power ?? s.codes.volumeUp ?? '')) ? 4 : 0) + Object.keys(s.codes).length / 20;
  others = others.sort((a, b) => score(b) - score(a)).slice(0, MAX_SETS);
  for (const k of known) k.alike += others.filter((o) => agree(o.codes, k.codes)).reduce((n, o) => n + o.alike, 0) + known.filter((o) => o !== k && agree(o.codes, k.codes)).length;
  for (const [i, s] of [...known, ...others].entries()) {
    const extraCodes = WIDELY_KNOWN.find((w) => w.brand === key && s.codes[w.if[0]] === w.if[1])?.codes ?? {};
    const added = Object.keys(extraCodes).filter((id) => !s.codes[id]);
    const buttons = { ...extraCodes, ...s.codes };
    const about = {
      manufacturer: brand, model: s.model ?? null, version: '1.0.0', source: s.from, alike: s.alike,
      ...(added.length ? { notes: `Not from this remote, but used by most ${brand} TVs: ${added.map((id) => id.replace(/^input:/, '').replace(/^on$/, 'On').replace(/^off$/, 'Off')).join(', ')}.` } : {}),
    };
    const lines = Object.entries(buttons).sort((a, b) => place(a[0]) - place(b[0])).map(([id, c]) => `    ${JSON.stringify(id)}: ${JSON.stringify(c)}`);
    const name = `${safe(brand).replace(/-/g, ' ')}-${s.model ? safe(s.model) : `Unknown ${String(i - known.length + 1).padStart(2, '0')}`}.json`;
    const file = join(OUT, kind, name);
    if (existsSync(file)) continue; // made by hand, or another spelling of the same brand
    writeFileSync(file, `${JSON.stringify(about, null, 2).slice(0, -2)},\n  "buttons": {\n${lines.join(',\n')}\n  }\n}\n`);
    if (s.model) named++; else unnamed++;
  }
}
console.log(`${named} files for a model, ${unnamed} without a model number`);
