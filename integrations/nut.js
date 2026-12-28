/*
Network UPS Tools
Version 1.0.0

For backup batteries (UPS) that keep your network or computers on when the power goes out, from APC, CyberPower, Eaton and most others. The battery is connected by USB to a NAS or computer that shares it with the free software Network UPS Tools (NUT).

## How to connect
1. Connect the battery by USB to your NAS or to a computer with Network UPS Tools.
2. On a Synology NAS, open Control Panel, Hardware & Power, UPS. Switch on UPS support and the network UPS server, then choose Permitted DiskStation Devices and add the address of the computer that Porchlight runs on.
3. On a QNAP NAS, open Control Panel, External Device, UPS. Switch on the network UPS support and add the same address.
4. On a computer with Network UPS Tools, let it listen on your home network (LISTEN in upsd.conf).
5. Search for it here, or type the address of the NAS or computer, and choose Connect.

## Good to know
- An automation can start when the power goes out or comes back, or when the battery gets below a number you choose.
- Porchlight can only tell you while it has power itself, so connect its computer and your router to the battery too.
- The app only reads. It never switches the battery or what’s connected to it off.
- This was tested with the real Network UPS Tools software and a pretend battery, not with a real one.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import net from 'node:net';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 3493;
const MOST = 256 * 1024;
const closing = new Set(['ACCESS-DENIED', 'INVALID-HOST']);
const DENIED = 'The NAS or computer doesn’t let Porchlight look at the battery. Add the address of Porchlight’s computer to the ones it permits, then try again.';

/** Opens a line, asks one thing after the other, and closes it. `talk` gets `list`, which resolves to the lines in between. */
function visit({ host, port }, talk, timeout = 6000) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port: port || PORT });
    let text = '';
    let waiting = null;
    const end = (error, value) => { clearTimeout(timer); socket.destroy(); waiting?.reject(error ?? new Error('Closed')); waiting = null; if (error) reject(error); else resolve(value); };
    const timer = setTimeout(() => end(new Error('Timed out')), timeout);
    socket.on('error', (e) => end(e));
    socket.on('close', () => end(new Error('The line was closed')));
    socket.on('data', (d) => {
      text += d.toString('utf8');
      if (text.length > MOST) { end(new Error('Too much')); return; }
      if (!waiting) return;
      const error = /^ERR ([A-Z-]+)/m.exec(text)?.[1];
      const done = text.indexOf(`END LIST ${waiting.what}\n`);
      if (done < 0 && !(error && text.endsWith('\n') && !text.startsWith('BEGIN'))) return;
      const { resolve: give, reject: refuse } = waiting;
      const lines = text.slice(0, Math.max(done, 0)).split('\n').slice(1, -1);
      waiting = null;
      text = '';
      if (done < 0) refuse(closing.has(error) ? new UserError(DENIED) : Object.assign(new Error(error), { answer: error })); else give(lines);
    });
    const list = (what) => new Promise((a, b) => { waiting = { what, resolve: a, reject: b }; socket.write(`LIST ${what}\n`); });
    socket.on('connect', () => { talk(list).then((v) => end(null, v), end); });
  });
}
const quoted = (line) => /"((?:[^"\\]|\\.)*)"/.exec(line)?.[1].replace(/\\(.)/g, '$1') ?? '';
/** The batteries this server knows, as [name, what it's called]. */
const batteries = async (list) => (await list('UPS')).map((l) => [l.split(' ')[1], quoted(l)]).filter(([id]) => /^[\w.-]+$/.test(id ?? ''));

const lasts = (seconds) => (seconds >= 5400 ? `${Math.round(seconds / 3600)} hours` : seconds >= 90 ? `${Math.round(seconds / 60)} minutes` : 'a minute');
/** What a battery reports, the way the app says it. */
export function readBattery(v) {
  const flags = (v['ups.status'] ?? '').split(' ');
  const has = (f) => flags.includes(f);
  const number = (key) => (v[key] !== undefined && Number.isFinite(Number(v[key])) ? Number(v[key]) : undefined);
  const left = number('battery.runtime');
  const outage = has('OB') ? true : has('OL') ? false : undefined;
  const text = has('RB') ? 'The battery needs replacing' : outage && has('LB') ? 'Almost empty' : has('OVER') ? 'Too much is connected to it' : left > 0 ? `${outage ? '' : 'Enough for '}${lasts(left)}${outage ? ' left' : ''}` : '';
  return { outage, value: number('battery.charge'), power: number('ups.realpower'), text };
}

export default {
  type: 'nut', name: 'Network UPS Tools', category: 'energy', ports: [PORT],
  blurb: 'Backup batteries (UPS) from APC, CyberPower, Eaton and others, through a NAS or computer.',
  fields: [{ key: 'host', label: 'Address of the NAS or computer', type: 'address', required: true, help: 'The one that the battery is connected to by USB.' }],

  async probe({ host, port }) {
    await visit({ host, port }, batteries, 2500);
    return { uid: '', name: 'Backup battery', config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let found;
    try { found = await visit(config, batteries); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No backup battery is shared at that address. Check the address, and that the network UPS server is switched on there.');
    }
    if (!found.length) throw new UserError('It’s there, but no battery is connected to it. Check the USB cable, then try again.');
    return { uid: '', name: 'Backup battery', config };
  },

  connect(ctx) {
    let shown = '';
    const poll = poller(ctx, async () => {
      const all = await visit(ctx.config, async (list) => {
        const out = [];
        for (const [id, called] of await batteries(list)) {
          try { out.push({ id, called, vars: Object.fromEntries((await list(`VAR ${id}`)).map((l) => [l.split(' ')[2], quoted(l)])) }); } catch (e) {
            if (!e.answer) throw e;
            out.push({ id, called }); // the server lost this one, such as when its cable is out
          }
        }
        return out;
      });
      const list = all.map((b) => b.id).join();
      const fresh = list !== shown;
      if (fresh) {
        shown = list;
        ctx.setDevices(all.map(({ id, called, vars }) => ({
          nativeId: id, name: called && !/^(description unavailable|unavailable)$/i.test(called) ? called : all.length > 1 ? `Backup battery ${id}` : 'Backup battery', kind: 'sensor',
          model: [vars?.['device.mfr'] ?? vars?.['ups.mfr'], vars?.['device.model'] ?? vars?.['ups.model']].filter(Boolean).join(' ') || 'UPS', caps: [], meta: { unit: '%' },
        })));
      }
      for (const { id, vars } of all) { ctx.setOnline(id, Boolean(vars)); if (vars) ctx.setState(id, readBattery(vars)); }
    }, { every: 10_000 });
    return { command() {}, close: poll.close };
  },
};
