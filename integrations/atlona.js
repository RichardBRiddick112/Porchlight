/*
Atlona PRO3 matrix
Version 1.0.0

For Atlona HDMI matrix switches that show any source on any TV, such as the AT-UHD-PRO3-44M.

## How to connect
1. Connect the matrix’s LAN port to your network.
2. Find its address. On the front panel, press FNC, then press INFO until the IP address shows. It looks like 192.168.1.20.
3. Type the address here. Under “Inputs”, type what’s plugged into HDMI IN 1, 2, 3 and 4, in that order, with commas in between.
4. Leave the login and password empty unless you changed them. The usual ones are root and Atlona.
5. Choose Connect, then “Add outputs”. Tick each output that has a TV on it, and pick the TV’s room.
6. When you make an activity, say that the source, such as an Apple TV, is plugged into the matrix, and that the matrix is plugged into the TV.

## Good to know
- Set an activity up once in each room. Every room uses its own output, so two rooms can watch the same source or different ones.
- The matrix doesn’t switch TVs on or off. Add each TV to the app as well, so an activity can do that.
- If it doesn’t connect, open the matrix’s own web page and look at Network. “System Secure (SSH)” has to be off and the Telnet port has to be 23.
- Turning the matrix off, with “Matrix off” under “More buttons”, turns the picture off in every room. Choosing an input turns it back on.
- The speaker buttons are for an amplifier on AUDIO OUT 1, 2 or 3. Atlona’s manual doesn’t say whether they also change the sound of the TV.
- Changes made on the front panel or with the remote show up in the app within about 10 seconds.
- Custom codes come from Atlona’s API document. Recall2 goes to saved setting 2. RS232zone1[…] sends a serial command to the TV on output 1.
- The bigger PRO3 models, 66M, 88M and 1616M, use the same commands and should work too.
- This was tested against a simulated matrix, not a real one.

## Atlona AT-UHD-PRO3-44M
- It has four inputs. Outputs 1 to 4 go through network cable to a receiver box behind each TV. Output 5 is the HDMI connector.
- Output 5 starts out as a copy of output 4. When you choose an input for output 5 in the app, it stops copying and gets a picture of its own. To make it copy again, use “Copy output 4”.

## Version history
- 1.0.0 (2026-12-24): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';
import { telnet } from '../server/lib/telnet.js';

const PORT = 23;
const EVERY = 10_000;
const REFUSED = 'The matrix didn’t accept that login. It’s the same one as for the matrix’s own web page.';
// The HDMI outputs, which copy the output before them until told otherwise, and how many analog sound outputs there are.
const MODELS = { 44: { inputs: 4, outputs: 5, hdmi: [5], sound: 3 }, 66: { inputs: 6, outputs: 8, hdmi: [6, 8], sound: 4 }, 88: { inputs: 8, outputs: 10, hdmi: [8, 10], sound: 6 }, 1616: { inputs: 16, outputs: 20, hdmi: [17, 18, 19, 20], sound: 12 } };
const layout = (model) => MODELS[/(\d+)M/.exec(model)?.[1]] ?? MODELS[44];
/** What an HDMI output copies: the 1616M has them all at the end, the others right after their twin. */
const twin = (m, output) => (m.inputs === 16 ? output - 4 : output - 1);

/** Signs in if the matrix wants that, and asks for its model. Commands go one at a time, each waiting for its answer. */
function open({ host, port = PORT, user, password }) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const read = telnet(socket);
    const timer = setTimeout(() => socket.destroy(), 10_000);
    let nudge;
    let buffer = '';
    let stage = 'start';
    let queue = Promise.resolve();
    let waiting = null;
    const write = (l) => socket.write(`${l}\r`);
    const done = new Promise((r) => { socket.once('close', () => { clearTimeout(timer); clearTimeout(nudge); reject(new Error('Connection closed')); waiting?.(null); r(); }); });
    socket.on('error', reject);
    // Without a login the matrix may say nothing at all, so ask it something. If that turns out to be the login, it's asked again.
    const nudgeAfter = (ms) => { clearTimeout(nudge); nudge = setTimeout(() => write('Type'), ms); };
    const refuse = () => { reject(new UserError(REFUSED)); socket.destroy(); };
    socket.once('connect', () => nudgeAfter(1000));
    const signIn = () => {
      const model = /\b(AT-[\w-]*PRO3[\w-]*)\s*[\r\n]/.exec(buffer)?.[1];
      if (model) {
        stage = 'ready';
        buffer = '';
        clearTimeout(timer);
        clearTimeout(nudge);
        resolve(link(model));
      } else if (/(login|username)\s*:\s*$/i.test(buffer)) {
        clearTimeout(nudge);
        buffer = '';
        if (stage !== 'start') { refuse(); return; }
        stage = 'user';
        write(user);
      } else if (/password\s*:\s*$/i.test(buffer)) {
        buffer = '';
        if (stage === 'start') { write(''); return; }
        stage = 'password';
        write(password);
        nudgeAfter(500);
      }
    };
    socket.on('data', (chunk) => {
      buffer += read(chunk);
      if (stage !== 'ready') { signIn(); return; }
      const lines = buffer.split(/[\r\n]+/);
      buffer = lines.pop().slice(-500);
      for (const l of lines) if (l.trim()) waiting?.(l.trim());
    });
    const link = (model) => ({
      model, done, close: () => socket.destroy(),
      /** Resolves to the answer that fits, or null if the matrix refuses or stays silent. */
      ask(line, fits = /./) {
        const answer = queue.then(() => new Promise((r) => {
          if (socket.destroyed) throw new Error('Connection lost');
          const end = (l) => { clearTimeout(limit); waiting = null; r(l); };
          const limit = setTimeout(() => end(null), 2000);
          waiting = (l) => { if (l === null || /^Command FAILED/i.test(l)) end(null); else if (fits.test(l)) end(l); };
          write(line);
        }));
        queue = answer.catch(() => {});
        return answer;
      },
    });
  });
}

export default {
  type: 'atlona', name: 'Atlona PRO3 matrix', category: 'receiver', shared: true,
  blurb: 'HDMI matrix switches that show any source on any TV.',
  note: 'You need the address of the matrix. After connecting, you add its outputs and choose a room for each one.',
  fields: [
    { key: 'host', label: 'Matrix address', type: 'address', required: true },
    { key: 'inputs', label: 'Inputs', type: 'text', placeholder: 'Apple TV, Cable box, Xbox', help: 'What’s plugged into input 1, 2 and so on, with commas in between.' },
    { key: 'user', label: 'Login', type: 'text', help: 'Leave this empty for the usual one, “root”.' },
    { key: 'password', label: 'Password', type: 'password', help: 'Leave this empty for the usual one, “Atlona”.' },
  ],
  parts: { word: 'output' },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, inputs: String(input.inputs ?? '').trim(), user: input.user || 'root', password: input.password || 'Atlona' };
    let link;
    try { link = await open(config); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No Atlona PRO3 matrix answered there. Check the address, and that its network cable is plugged in.');
    }
    link.close();
    return { uid: config.host, name: 'Atlona matrix', config: { ...config, model: link.model } };
  },

  connect(ctx) {
    const { config } = ctx;
    const m = layout(config.model);
    const names = config.inputs.split(',').map((n) => n.trim().slice(0, 40));
    const sources = Array.from({ length: m.inputs }, (_, i) => ({ id: String(i + 1), name: names[i] || `Input ${i + 1}` }));
    let power;
    let routes = {};

    const keys = (o) => [
      ...(m.hdmi.includes(o) ? [[`MirrorHdmi${o} Out${twin(m, o)}`, `Copy output ${twin(m, o)}`]] : [[`x${o}$ on`, 'Picture on'], [`x${o}$ off`, 'Picture off']]),
      ...(o <= m.sound ? [[`VOUT${o} +`, 'Speakers louder'], [`VOUT${o} -`, 'Speakers quieter'], [`VOUTMute${o} on`, 'Mute speakers'], [`VOUTMute${o} off`, 'Unmute speakers']] : []),
      ['PWON', 'Matrix on'], ['PWOFF', 'Matrix off, in every room'],
    ].map(([id, name]) => ({ id, name }));
    const report = () => { for (const p of ctx.parts) ctx.setState(p.id, { source: (power !== false && routes[p.id]) || null }); };
    const show = () => {
      ctx.setDevices(ctx.parts.map((p) => ({
        nativeId: p.id, name: p.name, kind: 'receiver', model: `${config.model}, output ${p.id}`, caps: ['source', 'raw'],
        meta: { hdmi: true, sources, extraKeys: keys(Number(p.id)), rawHelp: 'A command from Atlona’s API document, such as Recall2.' },
      })));
      report();
    };
    /** Asks what goes where. An output without a picture is on input 0. */
    const look = async (l) => {
      const status = await l.ask('Status', /^x\d+AVx\d+/);
      if (!status) throw new Error('The matrix stopped answering');
      const on = await l.ask('PWSTA', /^PW(ON|OFF)$/);
      if (on) power = on === 'PWON';
      routes = Object.fromEntries([...status.matchAll(/x(\d+)AVx(\d+)/g)].map(([, i, o]) => [o, i === '0' ? null : i]));
      report();
    };
    show();
    const link = keepLink(ctx, async () => {
      const l = await open(config);
      try { await look(l); } catch (e) { l.close(); throw e; }
      // It doesn't tell about changes made elsewhere, and hangs up when nobody asks for a few minutes.
      const beat = setInterval(() => look(l).catch(() => l.close()), EVERY);
      l.done.then(() => clearInterval(beat));
      return l;
    });

    const route = async (l, output, input) => {
      if (await l.ask('PWSTA', /^PW(ON|OFF)$/) === 'PWOFF') await l.ask('PWON', /^PWON$/);
      if (m.hdmi.includes(Number(output))) {
        const copies = await l.ask(`MirrorHdmi${output} sta`, /^MirrorHdmi/i);
        if (!/off$/i.test(copies ?? '')) await l.ask(`UnMirror${output}`, /^UnMirror/i);
      } else if (/off$/.test(await l.ask(`x${output}$ sta`, /^x\d+\$ (on|off)$/) ?? '')) await l.ask(`x${output}$ on`, /^x\d+\$/);
      // Right after it wakes up it can miss a command.
      for (let n = 0; n < 4; n++) {
        if (n) await new Promise((r) => { setTimeout(r, 700); });
        await l.ask(`x${input}AVx${output}`, /^x\d+AVx/);
        await look(l);
        if (routes[output] === input) return;
      }
      throw new UserError('The matrix didn’t switch to that input. Please try again.');
    };
    return {
      async command(id, set) {
        const l = await link.need();
        if (set.source) await route(l, id, set.source);
        for (const line of [set.key, set.raw].filter(Boolean)) if (!await l.ask(line)) throw new UserError('The matrix didn’t accept that command.');
        if (set.key || set.raw) await look(l);
      },
      refresh() { show(); },
      async find() {
        return Array.from({ length: m.outputs }, (_, i) => i + 1).map((o) => ({ id: String(o), name: `Matrix output ${o}`, about: m.hdmi.includes(o) ? `The HDMI connector, a copy of output ${twin(m, o)} until you choose an input` : `Output ${o}` }));
      },
      close: link.close,
    };
  },
};
