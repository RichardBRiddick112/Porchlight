// What an AI reads about this home, as Markdown. It's written fresh each time, so it always matches what's in the app.
//
// `fixed` is how the home is set up, `now` is how everything is at this moment. They're apart, with `now` last, because an AI at home
// can keep what it already read as long as the beginning stays the same.
// Short codes such as [d3] stand for the real ids, which are long and easy to get wrong. `ids` turns them back.
import { zoneOf } from './equipment-zones.js';
import { isGarage } from './garage.js';
import { isSubsystem } from './subsystems.js';
import { CONDITIONS } from './weather.js';

const MOST_NAMES = 40;
const toHome = (home, c) => Math.round((home.units === 'C' ? c : c * 1.8 + 32) * 10) / 10;
const plain = (name) => String(name ?? '').replace(/[\s[\]]+/g, ' ').trim();

/** What the tool calls the things a device can do. What isn't here, such as custom codes, stays out of it. */
const SETS = {
  on: ['on'], brightness: ['brightness'], color: ['color'], ct: ['ct'], speed: ['speed'], volume: ['volume'], mute: ['muted'], playback: ['playback'], skip: ['playback'], source: ['source'],
  keys: ['key'], position: ['position'], coverMove: ['move'], locked: ['locked'], target: ['target'], range: ['heatTo', 'coolTo'], mode: ['mode'], clean: ['clean'],
};
const SAYS = {
  contact: ['closed', 'open'], locked: ['locked', 'unlocked'], motion: ['movement', 'no movement'], leak: ['water found', 'dry'], smoke: ['smoke found', 'no smoke'], outage: ['the power is out', 'the power is on'], alarm: ['the alarm is going off', 'quiet'], person: ['person seen'], vehicle: ['vehicle seen'], muted: ['muted'],
};

const kindOf = (d) => (isGarage(d) ? 'garage door' : d.kind === 'cover' ? 'shade' : d.section === 'fans' ? 'fan' : d.meta.scenes ? 'looks for the lights' : d.kind);

function howItIs(d, home) {
  const s = d.state;
  if (!d.online) return 'not responding';
  const say = [];
  const add = (key, text) => { if (s[key] != null && s[key] !== '') say.push(text(s[key])); };
  add('on', (v) => (v ? 'on' : 'off'));
  if (d.kind === 'cover') say.push(typeof s.position !== 'number' ? 'open or closed isn’t known' : s.position === 0 ? 'closed' : s.position === 100 ? 'open' : `${s.position}% open`);
  for (const [key, [yes, no]] of Object.entries(SAYS)) if (s[key] != null && (s[key] ? yes : no)) say.push(s[key] ? yes : no);
  if (s.on !== false) {
    for (const key of ['brightness', 'ct', 'speed', 'volume']) add(key, (v) => `${key} ${v}`);
    add('color', (c) => `color h ${c.h} s ${c.s}`);
    add('source', (v) => `source ${plain((d.meta.sources ?? []).find((x) => x.id === v)?.name ?? v)}`);
    add('playback', (v) => (v === 'playing' && s.title ? `playing "${plain(s.title)}"${s.artist ? ` by ${plain(s.artist)}` : ''}` : v));
  }
  add('cleaning', (v) => ({ returning: 'going back to its dock', docked: 'on its dock', stuck: 'stuck, needs help' }[v] ?? v));
  if (d.kind === 'vacuum') add('text', plain);
  add('mode', (v) => `mode ${v}`);
  for (const [key, name] of [['temperature', 'it is'], ['target', 'set to'], ['heatTo', 'heats to'], ['coolTo', 'cools to']]) if (typeof s[key] === 'number') say.push(`${name} ${toHome(home, s[key])}°`);
  add('humidity', (v) => `humidity ${v}%`);
  add('power', (v) => `${Math.round(v)} W`);
  add('value', (v) => plain(`${v} ${d.meta.unit ?? ''}`));
  add('battery', (v) => `battery ${v}%`);
  return say.join(', ');
}

/** The weather, for "Do I need a coat?". Nobody's calendar is in here: whoever hears the answer may not be who it belongs to. */
function outside(hub) {
  const w = hub.services.weather();
  if (!w) return [];
  const { home } = hub.data;
  const day = (d) => `${plain(CONDITIONS[d.condition].name).toLowerCase()}, high ${toHome(home, d.high)}°, low ${toHome(home, d.low)}°${d.chance === null ? '' : `, ${d.chance}% chance of rain or snow`}`;
  const [today, tomorrow] = w.days;
  const wet = w.hours.find((h) => h.at > Date.now() && h.at < Date.now() + 12 * 3_600_000 && (h.chance ?? 0) >= 50);
  return [
    `Outside it is ${w.now.temperature === null ? '' : `${toHome(home, w.now.temperature)}°, `}${CONDITIONS[w.now.condition].name.toLowerCase()}.${today ? ` Today: ${day(today)}.` : ''}${tomorrow ? ` Tomorrow: ${day(tomorrow)}.` : ''}`,
    ...(wet ? [`Rain or snow is likely from ${new Intl.DateTimeFormat('en-US', { hour: 'numeric', timeZone: home.tz }).format(wet.at)}.`] : []),
    ...w.warnings.map((x) => `Official weather warning: ${plain(x.title)}.`),
  ];
}

/** @returns {{ fixed: string, now: string, ids: Map<string, string> }} */
export function describeHome(hub) {
  const { home, rooms, equipmentZones, scenes, activities, current } = hub.data;
  const devices = hub.devices().filter((d) => !d.hidden);
  const ids = new Map();
  const codes = new Map();
  const code = (letter, list) => list.forEach((x, i) => { ids.set(`${letter}${i + 1}`, x.id); codes.set(`${letter}:${x.id}`, `${letter}${i + 1}`); });
  // Opening a page such as "Cameras" does nothing anyone can hear.
  const useful = activities.filter((a) => a.steps.length || !isSubsystem(a, (id) => hub.data.devices[id]));
  code('r', rooms); code('d', devices); code('a', useful); code('s', scenes);
  const called = (letter, x) => `${plain(x.name)} [${codes.get(`${letter}:${x.id}`)}]`;
  const find = (id) => devices.find((d) => d.id === id);

  const lists = new Map(); // three of the same TV have the same forty buttons
  const names = (d, what, list) => {
    if (!list?.length) return '';
    // "Quiet" says little without "Suction" in front of it.
    const groups = Map.groupBy(list.slice(0, MOST_NAMES), (x) => plain(x.group));
    const text = [...groups].map(([group, some]) => `${group ? `${group}: ` : ''}${some.map((x) => plain(x.name)).join(', ')}`).join('; ');
    const same = text.length > 60 && lists.get(text);
    if (!same) lists.set(text, d);
    return ` ${what}: ${same ? `the same as ${called('d', same)}` : text}.`;
  };
  const device = (d) => {
    const can = [...new Set([...d.caps.flatMap((c) => (Object.hasOwn(SETS, c) ? SETS[c] : [])), ...(d.meta.extraKeys?.length ? ['key'] : [])])];
    return `- ${called('d', d)}, ${kindOf(d)}: ${can.join(', ') || 'only says how it is'}.${d.caps.includes('source') ? names(d, 'Sources', d.meta.sources) : ''}${names(d, 'Keys', d.meta.extraKeys)}${d.caps.includes('mode') && d.meta.modes?.length ? ` Modes: ${d.meta.modes.join(', ')}.` : ''}${d.rooms?.length ? ` For ${rooms.filter((r) => d.rooms.includes(r.id)).map((r) => plain(r.name)).join(', ')}.` : ''}`;
  };
  const activity = (a) => {
    const uses = a.deviceIds.map(find).filter(Boolean).map((d) => called('d', d)).join(', ');
    const sound = find(a.volumeId);
    return `- ${called('a', a)}, activity${uses && `. Uses ${uses}`}${sound ? `. Sound from ${called('d', sound)}` : ''}.`;
  };
  const known = new Set(rooms.map((r) => r.id));
  const loose = devices.filter((d) => !known.has(d.roomId));
  const part = (title, lines) => (lines.length ? [`## ${title}`, ...lines, ''] : []);
  const fixed = [
    `# The home: ${plain(home.name)}`, `Temperatures are in ${home.units === 'C' ? 'Celsius' : 'Fahrenheit'}.`, '',
    ...rooms.flatMap((r) => [`## ${called('r', r)}`, ...useful.filter((a) => a.roomId === r.id).map(activity), ...devices.filter((d) => d.roomId === r.id).map(device), '']),
    ...(equipmentZones ?? []).flatMap((z) => part(`Shared equipment: ${plain(z.name)}`, loose.filter((d) => zoneOf(hub.data, d) === z).map(device))),
    ...part('Not in a room', loose.filter((d) => !zoneOf(hub.data, d)).map(device)),
    ...part('Scenes', scenes.map((s) => `- ${called('s', s)}`)),
  ].join('\n').trim();

  const on = rooms.flatMap((r) => { const a = activities.find((x) => x.id === current[r.id]); return a ? [`- ${called('r', r)}: the activity ${codes.has(`a:${a.id}`) ? called('a', a) : plain(a.name)} is on`] : []; });
  const now = [
    '# Right now', `It is ${new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeStyle: 'short', timeZone: home.tz }).format(new Date())}.`, ...outside(hub),
    ...hub.reminders.due().map((r) => `To do in the home: ${plain(r.title)}. ${r.text}.`),
    ...on, ...devices.flatMap((d) => { const how = howItIs(d, home); return how ? [`- ${called('d', d)}: ${how}`] : []; }),
  ].join('\n');
  return { fixed, now, ids };
}
