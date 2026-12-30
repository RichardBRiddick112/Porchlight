/*
RTI audio amplifier
Version 1.0.0

For RTI’s AD-4x and AD-8x, which play any source in 4 or 8 zones. Each zone gets its own room, with its own source and volume.

## How to connect
1. Connect the amplifier’s Ethernet port to your network.
2. Search for devices in the app. If the amplifier doesn’t turn up, look for its address in your router’s list of connected devices. It looks like 192.168.1.20.
3. Close RTI’s own web page for the amplifier. If an RTI processor controls it over the network, disconnect that first: the amplifier only listens to one app at a time.
4. Under “Sources”, type what’s plugged into source 1, 2, 3 and so on, in that order, with commas in between.
5. Choose Connect, then “Add zones”. Tick the zones that have speakers and pick a room for each one.

## Good to know
- Several amplifiers linked together: add each one here, with its own address.
- Choosing a source, or changing the volume, also turns the zone on. The amplifier itself works that way too.
- Bass and treble are in the settings of a zone, under “Commands and variables”. The amplifier needs a few seconds before you hear the difference.
- “Every zone off” turns off the sound in every room this amplifier plays in.
- Changes made with a keypad or on RTI’s own page show up in the app within about 10 seconds.
- If it says the amplifier refused, something else is connected to it. When nothing is, unplug the amplifier for 10 seconds.
- RTI doesn’t publish the commands. These come from people who control their own AD-4x and AD-8x with them.
- This was tested against a simulated amplifier, not a real one.
- RTI’s AD-4, AD-8, AD-16x, AD-46-100, AD-810-100, AD-1616 and AMP models aren’t included, because their commands aren’t known yet.

## Version history
- 1.0.0 (2026-12-30): First version.
*/
import { UserError } from '../server/core/errors.js';
import { openLines } from '../server/lib/line-talk.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost, request } from '../server/lib/net.js';

const PORT = 23;
const EVERY = 10_000;
const TONE_REST = 6000;
const QUIETEST = 75; // steps below full volume
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
const two = (n) => String(n).padStart(2, '0');
const toStep = (percent) => Math.round(QUIETEST - (percent / 100) * QUIETEST);
const toPercent = (step) => Math.round(((QUIETEST - step) / QUIETEST) * 100);
/** Below zero is written as 20 more: 32 is -12. */
const toneCode = (n) => two(n < 0 ? 20 - n : n);
const TONES = { bass: 'BAS', treble: 'TRB' };
const KEYS = [['bass:2', 'Bass up'], ['bass:-2', 'Bass down'], ['treble:2', 'Treble up'], ['treble:-2', 'Treble down'], ['alloff', 'Every zone off']].map(([id, name]) => ({ id, name }));

const open = ({ host, port = PORT }) => openLines({ host, port, hello: '\x1b2\r', pause: 100 });
/** What a zone does now, from an answer such as #01,1,0,08,-55: on, muted, its source, and how far below full volume. */
async function askZone(l, zone) {
  const find = (lines) => lines.map((x) => /^#(\d+),\s*([01]),\s*([01]),\s*(\d+),\s*-?(\d+)$/.exec(x)).findLast((m) => m && Number(m[1]) === Number(zone));
  const m = find(await l.ask(`*ZN${two(zone)}STA00`, (lines) => find(lines) || lines.at(-1) === '#?', { limit: 1200 }));
  return m ? { on: m[2] === '1', muted: m[3] === '1', source: Number(m[4]), step: Math.min(QUIETEST, Number(m[5])) } : null;
}
/** The amplifier’s own web page says which model it is, and doesn't need the one connection for apps. */
async function describe(host, port = 80) {
  const page = await request(`http://${host}:${port}/rti.shtml`, { timeout: 2500 }).catch(() => '');
  const says = (name) => new RegExp(`var ${name}\\s*=\\s*["']?([^"';\\s]+)`).exec(page)?.[1] ?? '';
  const model = says('rtiModel');
  return /^AD-?[48]x$/i.test(model) ? { model, uid: says('macaddr').toLowerCase(), zones: Number(says('rtiMaxPorts')) || 0 } : null;
}

export default {
  type: 'rti', name: 'RTI audio amplifier', category: 'receiver', shared: true, ports: [80],
  blurb: 'AD-4x and AD-8x amplifiers, which play any source in 4 or 8 zones.',
  note: 'The amplifier only listens to one app at a time, so close RTI’s own web page first. After connecting, you add its zones and choose a room for each one.',
  fields: [
    { key: 'host', label: 'Amplifier address', type: 'address', required: true },
    { key: 'inputs', label: 'Sources', type: 'text', placeholder: 'Sonos, TV, Turntable', help: 'What’s plugged into source 1, 2 and so on, with commas in between.' },
  ],
  parts: { word: 'zone' },

  async probe({ host, port }) {
    const about = await describe(host, port);
    return about && { uid: about.uid, name: `RTI ${about.model}`, config: { host }, ask: ['inputs'] };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, webPort: input.webPort, inputs: String(input.inputs ?? '').trim() };
    const about = await describe(config.host, config.webPort);
    let l;
    let zones = 0;
    try {
      l = await open(config);
      for (let z = 1; z <= 8; z++) if ((await askZone(l, z))?.source) zones = z; else if (z === 1 || z > 4) break;
    } catch { /* said below */ }
    l?.close();
    // It takes a moment before it lets the next one in, which is this app again.
    await wait(300);
    if (!zones) throw new UserError(about ? 'The amplifier is there, but it didn’t let the app in. It only listens to one app at a time, so close RTI’s own web page, disconnect an RTI processor, and try again.' : 'No RTI AD-4x or AD-8x answered there. Check the address, close RTI’s own web page, and try again.');
    return { uid: about?.uid ?? '', name: about ? `RTI ${about.model}` : 'RTI amplifier', config: { ...config, zones: about?.zones || (zones > 4 ? 8 : 4), model: about?.model ?? (zones > 4 ? 'AD-8x' : 'AD-4x') } };
  },

  connect(ctx) {
    const { config } = ctx;
    const names = config.inputs.split(',').map((n) => n.trim().slice(0, 40));
    // As many sources as zones, on both models.
    const sources = Array.from({ length: config.zones }, (_, i) => ({ id: String(i + 1), name: names[i] || `Source ${i + 1}` }));
    const wanted = {}; // the latest volume someone asked for, for each zone
    const last = {}; // the percentage behind the step a zone is on, because there are fewer steps than percents
    const tones = {};
    let queue = Promise.resolve();
    const inTurn = (work) => { const job = queue.then(work); queue = job.catch(() => {}); return job; };

    const show = () => ctx.setDevices(ctx.parts.map((p) => ({
      nativeId: p.id, name: p.name, kind: 'receiver', model: `RTI ${config.model}, zone ${p.id}`, caps: ['on', 'volume', 'mute', 'source', 'raw'],
      meta: { sources, extraKeys: KEYS, rawHelp: `A command the amplifier knows, such as *ZN${two(p.id)}VOLUP.` },
    })));
    const look = async (l, id) => {
      const now = await askZone(l, id);
      if (!now) throw new Error('The amplifier stopped answering');
      const volume = id in last && toStep(last[id]) === now.step ? last[id] : toPercent(now.step);
      ctx.setState(id, { on: now.on, muted: now.muted, source: now.source ? String(now.source) : null, volume });
      return now;
    };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config);
      const all = async () => { for (const id of ctx.parts.length ? ctx.parts.map((p) => p.id) : ['1']) await look(l, id); };
      try { await all(); } catch (e) { l.close(); throw e; }
      // It never says anything by itself.
      const beat = setInterval(() => inTurn(all).catch(() => l.close()), EVERY);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    /** Commands get no answer of their own that can be trusted, so the zone is asked afterwards. */
    const say = (l, line) => l.ask(line, undefined, { limit: 60 });

    async function tone(l, id, what, by) {
      // While the amplifier is still busy with a change, it gives the old value.
      if (!(tones[id]?.until > Date.now())) {
        const line = (await l.ask(`*ZN${two(id)}SET00`, (lines) => /^\$\d/.test(lines.at(-1)))).at(-1);
        const m = /^\$\d+,\s*([+-]?\d+),\s*([+-]?\d+)$/.exec(line ?? '');
        if (!m) throw new UserError('The amplifier didn’t say how its bass and treble are set. Please try again.');
        tones[id] = { bass: Number(m[1]), treble: Number(m[2]), until: 0 };
      }
      const next = Math.max(-12, Math.min(12, tones[id][what] + by));
      await say(l, `*ZN${two(id)}${TONES[what]}${toneCode(next)}`);
      tones[id] = { ...tones[id], [what]: next, until: Date.now() + TONE_REST };
    }

    return {
      async command(id, set) {
        if ('volume' in set) wanted[id] = set.volume;
        const l = await link.need();
        await inTurn(async () => {
          const zn = `*ZN${two(id)}`;
          if (set.key === 'alloff') {
            await say(l, '*ZALLPWR00');
            for (const p of ctx.parts) await look(l, p.id);
            return;
          }
          const [what, by] = String(set.key ?? '').split(':');
          if ('on' in set) await say(l, `${zn}PWR${set.on ? '01' : '00'}`);
          // A zone that's off ignores the rest.
          else if ((set.source || what in TONES) && !(await look(l, id)).on) await say(l, `${zn}PWR01`);
          if (set.source) await say(l, `${zn}SRC${two(set.source)}`);
          // While someone slides, only the latest position counts.
          if ('volume' in set && id in wanted) {
            last[id] = wanted[id];
            delete wanted[id];
            await say(l, `${zn}VOL${two(toStep(last[id]))}`);
          }
          if ('muted' in set) await say(l, `${zn}MUT${set.muted ? '01' : '00'}`);
          if (what in TONES) await tone(l, id, what, Number(by));
          if (set.raw && (await say(l, set.raw)).includes('#?')) throw new UserError('The amplifier didn’t accept that command.');
          let now = await look(l, id);
          const right = () => (!('on' in set) || now.on === set.on) && (!set.source || now.source === Number(set.source)) && (!('muted' in set) || now.muted === set.muted);
          // It can still be busy with what it was just told.
          for (let n = 0; n < 3 && !right(); n++) { await wait(300); now = await look(l, id); }
          if (!right()) throw new UserError('The amplifier didn’t do that. Please try again.');
        });
      },
      refresh() { show(); link.need().then((l) => inTurn(async () => { for (const p of ctx.parts) await look(l, p.id); })).catch(() => {}); },
      async find() {
        return Array.from({ length: config.zones }, (_, i) => ({ id: String(i + 1), name: `Amplifier zone ${i + 1}`, about: `Zone ${i + 1}` }));
      },
      close: link.close,
    };
  },
};
