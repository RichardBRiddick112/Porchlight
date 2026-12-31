// Talking to the home. An AI decides what someone means, but only this file decides what it can see and do.
//
// Which AI it is doesn't matter here. Whoever runs the hub supplies `think({ about, talk, tools })`, which answers with
// { text, calls: [{ id, name, args }], own }. `own` is whatever that AI wants to see again in the next round.
// `talk` is a list of { from: 'person', text }, { from: 'assistant', text, calls, own } and { from: 'home', results: [{ id, name, text, failed }] }.
//
// It can lock doors, but never unlock them, open a garage door or switch an alarm off: a TV or a visitor can be heard too.
import { cleanCommand, KEYS } from './commands.js';
import { UserError } from './errors.js';
import { opensGarage } from './garage.js';
import { describeHome } from './home-guide.js';

const MOST_ROUNDS = 6;
const MOST_CHANGES = 40;
const LONGEST_TEXT = 1000;
const REMEMBERS = 4; // things someone said before, so "a bit brighter" makes sense

const WARMTH = ['target', 'heatTo', 'coolTo'];
const fromHome = (home, t) => (home.units === 'C' ? t : (t - 32) / 1.8);

const object = (properties, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false });
const text = (description) => ({ type: 'string', description });
const amount = (description) => ({ type: 'number', description });
const yes = (description) => ({ type: 'boolean', description });

export const TOOLS = [
  {
    name: 'change_devices', description: 'Changes one or more devices. Only give what should change.',
    input: object({ changes: { type: 'array', items: object({
      device: text('The code of the device, such as d3.'),
      set: object({
        on: yes('On or off.'), brightness: amount('1 to 100.'), color: object({ h: amount('Hue, 0 to 360.'), s: amount('Saturation, 0 to 100.') }), ct: amount('White tone in kelvin: 2700 is warm, 5000 is cool.'),
        speed: amount('Of a fan, 0 to 100.'), volume: amount('0 to 100.'), muted: yes('Sound off.'), playback: { type: 'string', enum: ['play', 'pause', 'next', 'previous'] },
        source: text('One of its sources.'), key: text(`One of its keys, or one every remote has: ${KEYS.join(', ')}.`),
        position: amount('Of a shade: 0 is closed, 100 is open.'), move: { type: 'string', enum: ['open', 'close', 'stop'] }, locked: { type: 'boolean', enum: [true], description: 'Locks a door. Unlocking isn’t possible.' },
        target: amount('The temperature to keep, in the unit of this home.'), heatTo: amount('In auto: warm up to this.'), coolTo: amount('In auto: cool down to this.'), mode: text('One of its modes.'), clean: { type: 'string', enum: ['start', 'pause', 'dock'], description: 'Of a robot vacuum: start cleaning, pause, or go back to its dock.' },
      }, []),
    }) } }),
  },
  {
    name: 'change_all', description: 'Changes everything of one kind at once, in one room or the whole home. "locks" only locks and "music" only pauses.',
    input: object({ target: { type: 'string', enum: ['lights', 'shades', 'locks', 'music', 'everything'] }, on: yes('On or off. For shades: open or closed.'), room: text('The code of a room, such as r2. Leave it out for the whole home.') }, ['target', 'on']),
  },
  { name: 'run_scene', description: 'Starts a scene.', input: object({ scene: text('The code of the scene, such as s1.') }) },
  { name: 'start_activity', description: 'Starts an activity, such as watching TV. It switches on and sets up everything it needs.', input: object({ activity: text('The code of the activity, such as a4.') }) },
  { name: 'stop_activity', description: 'Ends what is on in a room and switches off what it used.', input: object({ room: text('The code of the room, such as r2.') }) },
];

/** Only offered when the owner wants to know what goes wrong, see voice.js. */
const NOTE = { name: 'note_problem', description: "Notes for the owner that you couldn't do or answer what someone asked, or didn't understand it. Use it before you tell them.", input: object({ why: text('What was missing or unclear, in a few words.') }) };

/** An AI writes what it read: a short code, and the name of a source or button. */
const real = (ids, code) => { const c = String(code ?? '').replace(/[[\]\s]/g, ''); return ids.get(c) ?? c; };
const byName = (list, name) => {
  const said = String(name).trim().toLowerCase();
  return list?.find((x) => x.id === name) ?? list?.find((x) => `${x.group}: ${x.name}`.toLowerCase() === said) ?? list?.find((x) => x.name.toLowerCase() === said);
};

/** A button that a TV or a visitor shouldn't be able to press, such as the one that switches the alarm off. */
const needsHand = (device, set) => set.key !== undefined && Boolean(device.meta.extraKeys?.find((k) => k.id === set.key)?.byHand);

/** The same check for every AI: whatever it asks for, these stay by hand. */
function allowed(device, set) {
  if (device.hidden) throw new UserError("That device isn't here any more.", 'missing');
  if (set.raw !== undefined) throw new UserError('Custom codes can’t be sent by voice.');
  if (device.kind === 'lock' && (set.locked !== true || Object.keys(set).length > 1)) throw new UserError(`For safety, ${device.name} can be locked by voice, but not unlocked. Unlock it by hand in the app.`);
  if (needsHand(device, set)) throw new UserError(`For safety, ${device.name} can't be switched off by voice. Do that by hand in the app.`);
  if (opensGarage(device, set)) throw new UserError(`For safety, ${device.name} can't be opened by voice. Open it by hand in the app.`);
}

/** A shade can become a garage door after a scene or an activity was made with it, so these are checked again. */
function allowedSteps(hub, steps) {
  for (const s of steps) {
    if (s.type === 'scene') allowedSteps(hub, hub.data.scenes.find((x) => x.id === s.sceneId)?.items ?? []);
    else if (s.set) {
      const device = hub.device(s.deviceId);
      if (needsHand(device, s.set)) throw new UserError(`For safety, this can't be started by voice, because it switches off ${device.name}. Start it by hand in the app.`);
      if (opensGarage(device, s.set) || s.set.locked === false) throw new UserError(`For safety, this can't be started by voice, because it opens ${device.name}. Start it by hand in the app.`);
    }
  }
}

async function changeOne(hub, { device: code, set }, by, ids) {
  const id = real(ids, code);
  const device = hub.device(id);
  const wanted = { ...set };
  if (wanted.source != null) wanted.source = byName(device.meta.sources, wanted.source)?.id ?? wanted.source;
  if (wanted.key != null) wanted.key = byName(device.meta.extraKeys, wanted.key)?.id ?? wanted.key;
  for (const k of WARMTH) if (typeof wanted[k] === 'number') wanted[k] = fromHome(hub.data.home, wanted[k]);
  const clean = cleanCommand(device, wanted);
  allowed(device, clean);
  await hub.command(id, clean, by, { hand: true });
}

const failures = (result) => (result?.failed?.length ? { failed: result.failed.map((name) => `${name} didn't respond.`) } : { done: true });
const roomIn = (hub, id) => hub.data.rooms.find((r) => r.id === id) ?? (() => { throw new UserError("That room isn't here any more.", 'missing'); })();

const DOES = {
  async change_devices(hub, { changes }, by, ids) {
    if (!Array.isArray(changes) || !changes.length) throw new UserError('Nothing to change.');
    if (changes.length > MOST_CHANGES) throw new UserError(`No more than ${MOST_CHANGES} devices at a time.`);
    // One device being unplugged never stops the others.
    const results = await Promise.allSettled(changes.map(async (c) => changeOne(hub, c ?? {}, by, ids)));
    const failed = results.filter((r) => r.status === 'rejected').map((r) => inWords(hub, r.reason));
    return failed.length ? { done: results.length - failed.length, failed } : { done: true };
  },
  async change_all(hub, { target, on, room: code }, by, ids) {
    const room = code && real(ids, code);
    if (room) roomIn(hub, room);
    return failures(await hub.group({ target, roomId: room || undefined, on: Boolean(on) }, by));
  },
  async run_scene(hub, { scene: code }, by, ids) { const scene = real(ids, code); allowedSteps(hub, [{ type: 'scene', sceneId: scene }]); return failures(await hub.runScene(scene, by)); },
  start_activity(hub, { activity: code }, by, ids) { const activity = real(ids, code); allowedSteps(hub, hub.data.activities.find((a) => a.id === activity)?.steps ?? []); hub.activities.start(activity, by); return { started: true }; },
  stop_activity(hub, { room }, by, ids) {
    const { id, name } = roomIn(hub, real(ids, room));
    if (!hub.data.current[id]) throw new UserError(`Nothing is on in ${name}.`);
    hub.activities.stop(id, by);
    return { stopped: true };
  },
  note_problem: () => ({ noted: true }),
};

/** Only messages written for people go to the AI. The rest is for the log. */
function inWords(hub, e) {
  if (e instanceof UserError) return e.message;
  hub.log('assistant failed:', e);
  return "That didn't work.";
}

async function use(hub, { id, name, args }, by, ids) {
  try {
    if (!Object.hasOwn(DOES, name)) throw new UserError("That isn't something this home can do.");
    return { id, name, text: JSON.stringify(await DOES[name](hub, args ?? {}, by, ids)) };
  } catch (e) { return { id, name, text: inWords(hub, e), failed: true }; }
}

/** The end of a conversation, always from something the person said, so every result keeps the question it belongs to. */
function recent(talk) {
  const said = talk.flatMap((t, i) => (t.from === 'person' ? [i] : []));
  return talk.slice(said.at(-REMEMBERS) ?? 0);
}

/** Everything an AI reads before it hears what someone said. */
export function whatItReads(hub, { guide = '', notes = '' } = {}) {
  const { fixed, now, ids } = describeHome(hub);
  return { ids, about: [guide, fixed, notes && `# What the owner of this home wants you to know\n${notes}`, now].filter(Boolean).join('\n\n') };
}

/** What went wrong with a tool, in the words the AI got. */
function wentWrong({ name, args }, { text: said, failed }) {
  if (name === 'note_problem') return [String(args?.why ?? '').slice(0, 300)];
  return failed ? [said] : JSON.parse(said).failed ?? [];
}

/**
 * Answers one thing someone said, and does what they asked.
 * @param options.talk what was said before in this conversation. Pass on the `talk` of the last answer.
 * @param options.roomId the room that's on their screen, if there is one, or with `inRoom` the room they're in
 * @param options.guide how a home works, for any home. @param options.notes what the owner added about this one
 * @param options.noting whether the AI can note what it couldn't do
 * @returns {Promise<{ text: string, talk: object[], problems: string[] }>}
 */
export async function answer(hub, think, { text: said, talk = [], roomId, inRoom = false, guide, notes, noting }, user) {
  const words = String(said ?? '').trim().slice(0, LONGEST_TEXT);
  if (!words) throw new UserError('I didn’t hear anything. Please try again.');
  const room = hub.data.rooms.find((r) => r.id === roomId);
  const now = [...recent(talk), { from: 'person', text: room ? `(${inRoom ? 'They are in' : 'On their screen'}: ${room.name})\n${words}` : words }];
  const tools = noting ? [...TOOLS, NOTE] : TOOLS;
  const problems = [];
  for (let round = 0; round < MOST_ROUNDS; round += 1) {
    const { about, ids } = whatItReads(hub, { guide, notes });
    const { text: reply = '', calls = [], own } = await think({ about, talk: now, tools });
    now.push({ from: 'assistant', text: reply, calls, own });
    if (!calls.length) return { text: reply.trim() || 'Sorry, I have no answer to that. Please say it another way.', talk: now, problems: reply.trim() ? problems : [...problems, 'The AI gave no answer.'] };
    const results = [];
    // In order, because someone can ask for one thing and then another.
    for (const call of calls) {
      const result = await use(hub, call, user.name, ids);
      results.push(result);
      problems.push(...wentWrong(call, result));
    }
    now.push({ from: 'home', results });
  }
  throw new UserError('That took too many steps. Please ask for one thing at a time.');
}
