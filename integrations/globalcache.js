/*
Global Caché
Version 1.2.4

Controls TVs, receivers, cable boxes and other equipment by infrared (IR) or RS-232, and screens, shades, gates and garage doors by contact closure, through a Global Caché iTach, iTach Flex or Global Connect adapter.

## Which adapters
- Infrared: IP2IR, IP2IR-P and WF2IR.
- RS-232: IP2SL, IP2SL-P and WF2SL.
- Contact closure: IP2CC, IP2CC-P and WF2CC.
- iTach Flex and Global Connect, with the matching cable or module.
- Models that end in -P also get their power through the network cable, if your network switch offers PoE. WF models use Wi-Fi.

## How to connect
1. Connect the adapter to power and to your router. For a Wi-Fi model, follow the card in its box to join your Wi-Fi first.
2. For IR, plug an emitter into the adapter and stick its other end over the little window where your device receives its remote. For RS-232, connect the serial cable to your device. For contact closure, connect the two wires of your device’s switch input to one of the adapter’s relays.
3. In Porchlight, choose the adapter if it was found, or type its address, and choose Connect.
4. Choose “Add a device”. Under “Connected to”, choose this adapter. Then choose what it is, its brand and model, its output on the adapter, and its room.
5. Turn the device on with its own remote and choose “Test”. When it reacts, its buttons are added. When it doesn’t, try the next set of codes.
6. Is a button missing, or is your brand not in the list? Teach it from the remote: choose the button, then “Learn from the remote”. Hold the remote about an inch from the adapter’s learning sensor and press the button. On an iTach it’s behind a pinhole. On a Global Connect IR module it’s the opening marked “IR IN”.
7. Choose “Try it” to see if your device reacts, then save. A device on a relay has no buttons to add, so it’s ready right away.

## Codes without a remote
- Porchlight comes with the codes of many brands’ remotes. They’re in the “ir-codes” folder, one file per model. They’re collected by other people, so not every model is there, and a button can be wrong. Teach that one yourself.
- Cable boxes in the US are often missing. Teach those from their remote.
- Global Caché has a database with codes for many brands: https://irdb.globalcache.com. Make an account, look up your device, and they send the codes by email.
- Copy a code that starts with “sendir,” and paste it. Pronto codes, which start with “0000”, work too. So do short ones such as “NEC 04 08”: the protocol, address and command.
- For RS-232, the commands are in your device’s manual, often under “RS-232 protocol” or “control codes”.
- In a serial command, \r and \n are line ends and \x02 is a byte. To send only bytes, type: hex 02 41 0D

## Contact closure
- A relay joins two wires, just like pressing a wall button. It suits equipment with a “dry contact” or “contact closure” input. For a 12-volt trigger, see the next part.
- Only low voltage: the iTach’s relays are rated for 24 volts and 0.5 amps. Never connect them to wall power.
- “Opens and closes” uses one relay for each direction, and one more for Stop if your equipment has that. Set how long each press lasts. Most equipment wants a short press.
- “One button” is for a garage door or gate where each press opens, stops or closes it. The app can’t see which, so it asks before it presses, and automations and scenes can’t press it. Make sure nobody is in the way.
- To see whether that door is open, connect a door sensor of any brand. Then open the door in the app, choose “Name and room”, and pick that sensor.
- A garage door that uses “Opens and closes” is a shade until you say otherwise: open it, choose “Name and room”, and pick “A garage door or gate”.
- “On and off” keeps the relay closed while it’s on. After a power cut, the adapter starts with every relay off.

## 12-volt triggers
Many amplifiers, screens and projector lifts switch on while they get 12 volts on a small “12V trigger” jack. A relay is only a switch, so the 12 volts come from a separate power adapter.
1. Get a regulated 12-volt DC adapter. One can feed several triggers, each through a relay of its own. Together they may not draw more than the adapter gives, and never more than 0.5 amps through one relay.
2. Check in your equipment’s manual that its trigger takes 12 volts DC with plus on the tip. If it has a “dry contact” input instead, connect that straight to the relay without the 12 volts.
3. With the adapter unplugged, connect its plus wire to one side of the relay, and the other side of the relay to the tip of the trigger plug, usually a mono 3.5 mm one. Connect the adapter’s minus wire to the sleeve of the plug.
4. Some equipment has a switch for how it turns on. Set it to “12V” or “Trigger”.
5. In Porchlight, choose “Add a device”, then “On and off”. Don’t choose “One button”, because the 12 volts have to stay on.
6. Add it to each activity that needs it. When an activity ends, it stays on if another room’s activity still uses it.
- Example: the Triad TS-PAMP8-125 V2 amplifier has a 3.5 mm “12V TRIGGER IN”. Set its POWER MODE to 12V. All eight zones switch on together, and “OUT” passes the signal on to a second amplifier.
- Does your receiver have a “Trigger Out” jack? That gives the 12 volts by itself, so you may not need a relay.

## Good to know
- IR only goes one way. The app shows what it last sent, not what the device is really doing.
- Look for separate On and Off codes. Many devices know them, even if their remote has one power button.
- With one power button for both, the app can get out of step. Choose “Power button”, under More buttons, to switch the device without changing what the app shows.
- If a cable box is best left on all the time, don’t add any power buttons. Activities then leave it on.
- When every number has a code, an activity can go to a channel: add a step, choose “Send a custom code”, and type the number.
- Does a device miss presses? Set “Send each press” to 2 or 3. Sony equipment usually needs 3.
- With RS-232, fill in the question and the answers for power, and the app sees whether the device is really on.
- An iTach Flex does IR or serial, depending on its cable. Choose the matching mode on the adapter’s own web page first.
- Not every adapter can learn. If yours can’t, paste the codes.
- Sensor inputs aren’t used. The older GC-100 wasn’t tried.
- This was tested against a simulated adapter, not a real one.

## How it works
From Global Caché’s Unified TCP API. Commands are lines on TCP port 4998: “getdevices” lists the outputs, “sendir” sends a code and is answered with “completeir”, and “get_IRL” starts learning on a connection of its own. “setstate” opens or closes a relay and “getstate” asks how it is, both answered with “state”. Presses are timed by Porchlight, and let go again if the connection was lost in between. Whatever is sent to port 4999 goes straight out of the serial port. Further serial ports are expected on 5000, 5001 and so on, which Global Caché only documents for a second port. The device’s settings have a field to change that.

## Version history
- 1.2.4 (2026-12-26): Follows the new “Connected to” list in the app.
- 1.2.3 (2026-12-26): Explains how to use a relay for a 12-volt trigger.
- 1.2.2 (2026-12-26): Explains how to link a door sensor to a garage door.
- 1.2.1 (2026-12-24): A “One button” door or gate is listed under Security and fits in a Garage activity. Works with app version 1.24.0 or later.
- 1.2.0 (2026-12-24): Choose your model, when it’s listed.
- 1.1.0 (2026-12-24): Choose a brand and test its codes. Alternate codes for remotes that change with every press.
- 1.0.0 (2026-12-24): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { contactsOf, plan, readIr, readSerial, RELAY_KINDS, REMOTE_KINDS, remoteDevice, SERIAL_ENDS } from '../server/core/remote.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PORT = 4998;
const SERIAL_PORT = 4999;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });
class Refused extends Error {}

function dial(host, port, timeout = 5000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error('Timed out')), timeout);
    socket.setEncoding('latin1');
    socket.on('error', reject); // stays on for the socket's whole life, and does nothing once it's connected
    socket.once('close', () => { clearTimeout(timer); reject(new Error('Connection lost')); });
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
  });
}

/** The adapter's command port. `ask` sends one line and waits for the line that answers it. One at a time. */
async function open({ host, port = PORT }, timeout) {
  const socket = await dial(host, port, timeout);
  let buffer = '';
  let queue = Promise.resolve();
  const listeners = new Set();
  const link = {
    heard: Date.now(),
    done: new Promise((r) => { socket.once('close', () => r(undefined)); }),
    close: () => socket.destroy(),
    listen(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    /** `answer(line)` returns something when the line is the last of the answer. */
    ask(line, answer, ms = 4000) {
      const job = queue.then(() => new Promise((resolve, reject) => {
        const end = (fn, v) => { clearTimeout(timer); stop(); socket.off('close', lost); fn(v); };
        const lost = () => end(reject, new Error('Connection lost'));
        const timer = setTimeout(() => end(reject, new Error(`No answer to ${line.slice(0, 30)}`)), ms);
        const stop = link.listen((l) => {
          if (/^(ERR|unknowncommand)/i.test(l)) { end(reject, new Refused(l)); return; }
          const v = answer(l);
          if (v !== undefined) end(resolve, v);
        });
        if (socket.destroyed) { lost(); return; }
        socket.once('close', lost);
        socket.write(`${line}\r`);
      }));
      queue = job.then(() => {}, () => {});
      return job;
    },
  };
  socket.on('data', (chunk) => {
    link.heard = Date.now();
    const lines = (buffer + chunk).split(/[\r\n]+/);
    buffer = lines.pop().slice(-20_000);
    for (const l of lines) if (l.trim()) for (const fn of [...listeners]) fn(l.trim());
  });
  return link;
}

/** Everything that can be plugged in to, in order: { id: '1:2', link: 'ir', name: 'IR output 2' }. */
async function readOutputs(link) {
  const modules = [];
  await link.ask('getdevices', (l) => {
    const m = /^device,(\d+),(\d+) (.+)$/.exec(l);
    if (m) modules.push({ module: m[1], ports: Number(m[2]), type: m[3] });
    return l === 'endlistdevices' ? true : undefined;
  });
  const usable = modules.map((m) => ({ ...m, link: /SERIAL|RS232|RS485/i.test(m.type) ? 'serial' : /^IR/i.test(m.type) && !/SENSOR|RECEIVER/i.test(m.type) ? 'ir' : /^RELAY/i.test(m.type) ? 'relay' : '' })).filter((m) => m.link && m.ports);
  let serial = 0;
  return usable.flatMap((m) => Array.from({ length: Math.min(m.ports, 16) }, (_, i) => {
    const several = usable.filter((u) => u.link === m.link).length > 1;
    const what = { ir: 'IR output', serial: 'Serial port', relay: 'Relay' }[m.link];
    return { id: `${m.module}:${i + 1}`, link: m.link, name: several ? `${what} ${i + 1} on module ${m.module}` : `${what} ${i + 1}`, ...(m.link === 'serial' ? { port: SERIAL_PORT + serial++ } : {}) };
  }));
}
async function look(config, timeout) {
  const link = await open(config, timeout);
  try { return await readOutputs(link); } finally { link.close(); }
}

export default {
  type: 'globalcache', name: 'Global Caché', category: 'hubs', ports: [PORT], shared: true,
  blurb: 'Infrared, RS-232 and contact closure for TVs, receivers, cable boxes, screens and gates, with an iTach, Flex or Global Connect.',
  note: 'After connecting, you add each device it controls, choose its room, and teach it the buttons from its remote if it has one.',
  fields: [{ key: 'host', label: 'Adapter address', type: 'address', required: true }],
  parts: { word: 'device', kinds: [...REMOTE_KINDS, ...RELAY_KINDS], outputs: true },

  async probe({ host, port }) {
    const outputs = await look({ host, port }, 2000);
    return outputs.length ? { uid: host, name: 'Global Caché', config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, serialPort: input.serialPort, seen: input.seen };
    const outputs = await look(config).catch(() => null);
    if (!outputs) throw new UserError('No Global Caché adapter answered there. Check the address, and that the adapter has power.');
    if (!outputs.length) throw new UserError('This adapter has no infrared, serial or relay outputs. If it’s an iTach Flex, choose the mode for its cable on the adapter’s own web page first.');
    return { uid: config.host, name: 'Global Caché', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const wires = new Map(); // output -> the open serial connection
    const shown = new Set();
    const timers = new Set();
    let outputs = [];
    let count = 0;
    let learning = null;
    let closed = false;
    let queue = Promise.resolve();
    const flips = new Map(); // device -> whether its last press used the alternate codes
    const partOf = (id) => ctx.parts.find((p) => p.id === id);

    // An adapter can't tell what a device is doing, so remember what was sent last, also after a restart.
    const remember = (id, patch) => {
      ctx.setState(id, patch);
      const seen = { ...config.seen, [id]: { ...config.seen?.[id], ...patch } };
      for (const key of Object.keys(seen)) if (!partOf(key)) delete seen[key];
      if (JSON.stringify(seen) !== JSON.stringify(config.seen)) ctx.saveConfig({ seen });
    };
    const show = () => {
      ctx.setDevices(ctx.parts.map(remoteDevice));
      for (const p of ctx.parts) if (!shown.has(p.id)) { shown.add(p.id); ctx.setState(p.id, { on: false, ...config.seen?.[p.id] }); }
    };

    const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };

    // ---- relays ----
    const presses = new Map(); // part id -> the contact that's closed now, and the timer that opens it
    const relayState = (output) => (x) => { const m = /^(?:set)?state,(\d+:\d+),(\d)/i.exec(x); return m?.[1] === output ? Number(m[2]) : undefined; };
    const setRelay = (l, output, value) => l.ask(`setstate,${output},${value}`, relayState(output));
    async function askRelays() {
      for (const p of ctx.parts) {
        if (p.link !== 'relay' || p.kind !== 'switch' || closed) continue;
        try { const l = await link.need(); ctx.setState(p.id, { on: (await l.ask(`getstate,${p.output}`, relayState(p.output))) > 0 }); } catch (e) { ctx.log(e.message); }
      }
    }
    async function letGo(id) {
      const press = presses.get(id);
      if (!press) return;
      clearTimeout(press.timer);
      timers.delete(press.timer);
      presses.delete(id);
      const l = await link.need(); // when the connection is gone, the next one opens the contact
      await setRelay(l, press.output, 0);
    }
    async function relayCommand(part, set) {
      if (part.kind === 'switch') {
        await setRelay(await link.need(), part.output, set.on ? 1 : 0);
        ctx.setState(part.id, { on: set.on });
        return;
      }
      const pressed = presses.has(part.id);
      await letGo(part.id); // never two directions at once
      const output = { open: part.output, close: part.relay.close, stop: part.relay.stop }[set.move ?? 'open'];
      if (!output) {
        if (pressed) return; // letting go is what stops it
        throw new UserError(`${part.name} has no relay for Stop.`);
      }
      const l = await link.need();
      const press = { output, timer: later(part.relay.seconds * 1000, () => letGo(part.id).catch((e) => ctx.log(e.message))) };
      presses.set(part.id, press);
      await setRelay(l, output, 1);
    }

    const link = keepLink(ctx, async () => {
      const l = await open(config);
      try { outputs = await readOutputs(l); } catch (e) { l.close(); throw e; }
      const beat = setInterval(() => { if (Date.now() - l.heard > 75_000) l.close(); else l.ask('getdevices', (x) => (x === 'endlistdevices' ? true : undefined)).catch(() => {}); }, 30_000);
      l.done.then(() => clearInterval(beat));
      // A press that was cut off by a lost connection must not last forever.
      for (const p of ctx.parts) if (p.link === 'relay' && p.kind !== 'switch' && !presses.has(p.id)) for (const o of contactsOf(p)) await setRelay(l, o, 0).catch((e) => ctx.log(e.message));
      later(50, askRelays);
      return l;
    });

    // ---- infrared ----
    async function sendIr(part, code) {
      const l = await link.need();
      const [, , , freq, repeat, offset, ...pulses] = readIr(code).split(',');
      const times = Math.min(20, Math.max(Number(repeat), part.repeat ?? 1));
      for (let tries = 0; ; tries++) {
        count = count % 60_000 + 1;
        const id = count;
        const end = `${part.output},${id}`;
        const answer = await l.ask(`sendir,${end},${freq},${times},${offset},${pulses.join(',')}`, (x) => (x === `completeir,${end}` ? 'sent' : /^busyir/i.test(x) ? 'busy' : undefined), 10_000);
        if (answer === 'sent') return;
        if (tries === 10) throw new UserError('The adapter is busy sending something else. Try again in a moment.');
        await wait(150);
      }
    }

    // ---- RS-232 ----
    const portOf = (part) => part.serial.port ?? (config.serialPort ? config.serialPort + (outputs.find((o) => o.id === part.output)?.port ?? SERIAL_PORT) - SERIAL_PORT : outputs.find((o) => o.id === part.output)?.port ?? SERIAL_PORT);
    const linked = (output) => ctx.parts.filter((p) => p.link === 'serial' && p.output === output);
    /** Reads answers to the power question, and news a device sends by itself. */
    const hear = (wire, chunk) => {
      wire.text = (wire.text + chunk).slice(-1000);
      for (const p of linked(wire.output)) {
        const last = (t) => (t ? wire.text.lastIndexOf(readSerial(t)) : -1);
        const [on, off] = [last(p.serial.whenOn), last(p.serial.whenOff)];
        if (on < 0 && off < 0) continue;
        // One answer can hold the other, such as "ON" and "ON STANDBY". Then the longer one counts.
        const isOn = on === off ? p.serial.whenOn.length > p.serial.whenOff.length : on > off;
        remember(p.id, { on: isOn });
        wire.text = '';
      }
    };
    async function wireFor(part) {
      const settings = `${part.serial.baud},FLOW_NONE,PARITY_${part.serial.parity}`;
      const key = `${settings},${portOf(part)}`;
      const old = wires.get(part.output);
      if (old?.key === key && !old.socket.destroyed) return old;
      old?.socket.destroy();
      const l = await link.need();
      await l.ask(`set_SERIAL,${part.output},${settings}`, (x) => (/^SERIAL,/i.test(x) ? true : undefined));
      const socket = await dial(config.host, portOf(part));
      if (closed) { socket.destroy(); throw new Error('Closed'); }
      const wire = { key, socket, output: part.output, text: '' };
      wires.set(part.output, wire);
      socket.on('data', (d) => hear(wire, d));
      return wire;
    }
    async function sendSerial(part, text) {
      const { socket } = await wireFor(part);
      const bytes = readSerial(text);
      const ending = SERIAL_ENDS[part.serial.end];
      await new Promise((resolve, reject) => { socket.write(Buffer.from(bytes + (ending && !bytes.endsWith(ending) ? ending : ''), 'latin1'), (e) => (e ? reject(e) : resolve(undefined))); });
    }
    const send = (part, code) => (part.link === 'ir' ? sendIr(part, code) : sendSerial(part, code));
    /** Everything goes out in order, with a short pause, because equipment misses what comes too fast. */
    const inTurn = (job) => { const run = queue.then(job); queue = run.then(() => {}, () => {}).then(() => wait(100)); return run; };
    const explain = (e) => (e instanceof Refused ? new UserError(`The adapter refused that (${e.message.slice(0, 40)}). Check that the device is on the right output, and that the code is complete.`) : e);
    const askPower = async () => {
      for (const p of ctx.parts) if (p.link === 'serial' && p.serial.query && !closed) await inTurn(() => sendSerial(p, p.serial.query)).catch((e) => ctx.log(e.message));
    };
    const loop = () => { if (!closed) askPower().then(askRelays).finally(() => later(15_000, loop)); };

    show();
    later(500, loop);
    return {
      async command(id, set, device) {
        const part = partOf(id);
        if (!part) throw new UserError('That device isn’t here any more.');
        if (part.link === 'relay') {
          try { await inTurn(() => relayCommand(part, set)); } catch (e) { throw explain(e); }
          return;
        }
        const { press, raw, next } = plan(part, set, device.state);
        try {
          for (const [i, b] of press.entries()) {
            if (i) await wait(250);
            const button = part.buttons.find((x) => x.id === b);
            flips.set(id, !flips.get(id));
            await inTurn(() => send(part, flips.get(id) && button.alt ? button.alt : button.code));
          }
          if (raw) await inTurn(() => send(part, raw));
        } catch (e) { throw explain(e); }
        if (Object.keys(next).length) remember(id, next);
        if ('on' in set && part.serial?.query) later(3000, askPower);
      },
      refresh() {
        show();
        for (const [output, wire] of wires) if (!linked(output).length) { wire.socket.destroy(); wires.delete(output); }
      },
      async outputs() { await link.need(); return outputs; },
      /** Sends a code that isn't saved yet, to see if the device reacts. */
      async send(part, code) { try { await inTurn(() => send(part, code)); } catch (e) { throw explain(e); } },
      /** Waits for a button press in front of the adapter's sensor. */
      async learn() {
        learning?.close();
        await link.need();
        const l = await open(config);
        learning = l;
        try {
          await l.ask('get_IRL', (x) => { if (/unavailable/i.test(x)) throw new Refused(x); return /enabled/i.test(x) ? true : undefined; });
          return await new Promise((resolve, reject) => {
            const timer = setTimeout(() => reject(new UserError('No button press arrived. Hold the remote about an inch from the sensor, try a slightly different angle, and press the button briefly.')), 20_000);
            timers.add(timer);
            l.done.then(() => { clearTimeout(timer); reject(new UserError('Learning was stopped.')); });
            l.listen((x) => {
              if (!x.startsWith('sendir,') || x.split(',').length < 14) return; // shorter is only a flicker of light
              clearTimeout(timer);
              try { resolve(readIr(x)); } catch { reject(new UserError('That press didn’t come through completely. Please try again.')); }
            });
          });
        } catch (e) {
          if (e instanceof Refused) throw new UserError('This adapter can’t learn, or not in the mode it’s in now. Paste the code instead.');
          throw e;
        } finally { l.close(); if (learning === l) learning = null; }
      },
      stopLearning() { learning?.close(); },
      close() {
        closed = true;
        for (const t of timers) clearTimeout(t);
        for (const w of wires.values()) w.socket.destroy();
        learning?.close();
        // Let go of anything that's still pressed before leaving.
        const held = [...presses.values()];
        if (!held.length) { link.close(); return; }
        Promise.all(held.map(async (h) => setRelay(await link.need(), h.output, 0))).catch(() => {}).finally(() => link.close());
      },
    };
  },
};
