/*
RTI video over IP
Version 1.0.0

For RTI’s VIP-UHD boxes, which send any source to any TV over network cable. You need a VIP-UHD-TX at each source, a VIP-UHD-RX at each TV, and one VIP-UHD-CTRL.

## How to connect
1. Set the boxes up first, on the VIP-UHD-CTRL’s own web page, until you can switch every TV there.
2. Connect the “Control LAN” port of the VIP-UHD-CTRL to your home network. The other port, “Video LAN (PoE)”, goes to the video boxes.
3. Find the address of the VIP-UHD-CTRL in your router’s list of connected devices. It looks like 192.168.1.20.
4. Type the address here. Under “Inputs”, type what’s plugged into input 1, 2, 3 and so on, in that order, with commas in between.
5. Choose Connect, then “Add outputs”. Tick each output that has a TV on it, and pick the TV’s room.
6. When you make an activity, say that the source, such as an Apple TV, is plugged into this, and that this is plugged into the TV.

## Good to know
- Set an activity up once in each room. Every room uses its own output, so two rooms can watch the same source or different ones.
- Choosing an input doesn’t turn the TV on. Add each TV to the app as well, so an activity can do that.
- If it doesn’t connect, check on the VIP-UHD-CTRL’s own web page, under Settings, that Telnet is on and its port is 23.
- A TV that’s part of a video wall can’t switch on its own. A custom code can switch the wall, such as VW01C01G01FR002.
- Other custom codes are in RTI’s VIP user guide, under “Telnet commands”. OUT001STRETCHON fills the TV on output 1.
- Changes made elsewhere show up in the app within about 15 seconds.
- This was tested against a simulated box, not a real one.

## Version history
- 1.0.0 (2026-12-30): First version.
*/
import { UserError } from '../server/core/errors.js';
import { openLines } from '../server/lib/line-talk.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 23;
const EVERY = 15_000;
const three = (n) => String(n).padStart(3, '0');
const MAC = /\b(?:[0-9a-f]{2}:){5}[0-9a-f]{2}\b/i; // the last thing in the box’s overview
const REFUSED = /un\w*own param|\berror\b|does not exist|offline/i;

const open = ({ host, port = PORT }) => openLines({ host, port });
/**
 * Everything the box knows. Inputs come as `001 DF009 169.254.3.1 On /On`, outputs as `001 002 169.254.6.1 On /Off 00 VW02`:
 * where the picture comes from, the address, whether the box and the TV are there, the resolution, and VW for a video wall.
 */
async function status(l) {
  const lines = await l.ask('STATUS', (all) => MAC.test(all.at(-1)), { limit: 6000, quiet: 700 });
  if (!lines.some((x) => /VIP-UHD-CTRL|IP Control Box/i.test(x))) return null;
  const inputs = [];
  const outputs = {};
  let part = '';
  for (const x of lines) {
    if (/^In\s+EDID/i.test(x)) part = 'in';
    else if (/^Out\s+FromIn/i.test(x)) part = 'out';
    else if (/^LAN\b/i.test(x)) part = '';
    const m = /^(\d{1,4})\s+(\S+)\s+\d+\.\d+\.\d+\.\d+\s+(On|Off)\b(.*)$/i.exec(x);
    if (!m || !part) continue;
    const id = String(Number(m[1]));
    if (part === 'in') inputs.push(id);
    else outputs[id] = { from: Number(m[2]) ? String(Number(m[2])) : null, there: /on/i.test(m[3]), wall: /\bVW\d/i.test(m[4]) };
  }
  return { inputs, outputs, uid: MAC.exec(lines.join('\n'))?.[0].toLowerCase() ?? '' };
}

export default {
  type: 'rti-vip', name: 'RTI video over IP', category: 'receiver', shared: true,
  blurb: 'VIP-UHD boxes that show any source on any TV, over network cable.',
  note: 'You need the address of the VIP-UHD-CTRL box. After connecting, you add its outputs and choose a room for each one.',
  fields: [
    { key: 'host', label: 'Address of the VIP-UHD-CTRL', type: 'address', required: true },
    { key: 'inputs', label: 'Inputs', type: 'text', placeholder: 'Apple TV, Cable box, Xbox', help: 'What’s plugged into input 1, 2 and so on, with commas in between.' },
  ],
  parts: { word: 'output' },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, inputs: String(input.inputs ?? '').trim() };
    let l;
    let now;
    try { l = await open(config); now = await status(l); } catch { /* said below */ }
    l?.close();
    if (!now) throw new UserError('No RTI VIP-UHD-CTRL answered there. Check the address, and that your home network is on its “Control LAN” port.');
    if (!now.inputs.length || !Object.keys(now.outputs).length) throw new UserError('The VIP-UHD-CTRL answered, but it has no inputs or outputs yet. Set up your video boxes on its own web page first, then try again.');
    return { uid: now.uid || config.host, name: 'RTI video over IP', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const names = config.inputs.split(',').map((n) => n.trim().slice(0, 40));
    let sources = names.map((name, i) => ({ id: String(i + 1), name })).filter((s) => s.name);
    let outputs = {};
    let shown = '';
    const report = () => { for (const p of ctx.parts) ctx.setState(p.id, { source: outputs[p.id]?.from ?? null }); };
    const show = () => {
      ctx.setDevices(ctx.parts.map((p) => ({
        nativeId: p.id, name: p.name, kind: 'receiver', model: `RTI VIP-UHD, output ${p.id}`, caps: ['source', 'raw'],
        meta: { hdmi: true, sources, extraKeys: [{ id: `OUT${three(p.id)}RB`, name: 'Restart the box at this TV' }], rawHelp: `A command from RTI’s VIP user guide, such as OUT${three(p.id)}STRETCHON.` },
      })));
      report();
    };
    const look = async (l) => {
      const now = await status(l);
      if (!now) throw new Error('The control box stopped answering');
      outputs = now.outputs;
      sources = now.inputs.map((id) => ({ id, name: names[id - 1] || `Input ${id}` }));
      const text = JSON.stringify(sources);
      if (text !== shown) { shown = text; show(); } else report();
    };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config);
      try { await look(l); } catch (e) { l.close(); throw e; }
      const beat = setInterval(() => look(l).catch(() => l.close()), EVERY);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    /** Sends one command and gives back what the box had against it, if anything. */
    const send = async (l, line) => (await l.ask(line, (all) => /\[?SUCCESS|\[?ERROR/i.test(all.at(-1)), { limit: 1500, quiet: 300 })).find((x) => REFUSED.test(x));

    return {
      async command(id, set) {
        const l = await link.need();
        if (set.source) {
          await send(l, `OUT${three(id)}FR${three(set.source)}`);
          await look(l);
          if (outputs[id]?.there === false) throw new UserError('The box at this TV doesn’t answer. Check that its network cable and power are plugged in.');
          if (outputs[id]?.from !== set.source && outputs[id]?.wall) throw new UserError('This TV is part of a video wall, so it can’t switch on its own. Change that on the VIP-UHD-CTRL’s own web page.');
          if (outputs[id]?.from !== set.source) throw new UserError('The TV didn’t switch to that input. Check that the box at the source is on, and try again.');
        }
        for (const line of [set.key, set.raw].filter(Boolean)) if (await send(l, line)) throw new UserError('The control box didn’t accept that command.');
        if (set.key || set.raw) await look(l);
      },
      refresh() { show(); },
      async find() {
        await look(await link.need());
        return Object.entries(outputs).map(([id, o]) => ({ id, name: `Video output ${id}`, about: `Output ${id}${o.there ? '' : ', its box doesn’t answer now'}` }));
      },
      close: link.close,
    };
  },
};
