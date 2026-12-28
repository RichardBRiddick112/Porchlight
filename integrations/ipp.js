/*
Printers
Version 1.0.0

For printers on your network from HP, Canon, Epson, Brother and most others. It shows whether the printer is ready, what’s wrong when it isn’t, and how much ink or toner is left.

## How to connect
1. Make sure the printer is on your network, by Wi-Fi or with a cable, and switched on.
2. Search for it here, or type its address. The printer shows it in its network settings.
3. Choose Connect.

## Good to know
- It works with printers that can print without an app of their own (IPP, also called AirPrint or Mopria). Nearly every printer from the last ten years can.
- An automation can email you when the ink gets low.
- Some printers only say “OK” or “low” instead of how much ink is left. Those show no number.
- A printer that’s asleep may take a moment to answer. One that’s off shows as not responding.
- The app only reads. It prints nothing.
- This was tested against the practice printer that comes with CUPS and a simulated one, not a real printer.

## Version history
- 1.0.0 (2026-12-28): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const PORT = 631;
const PATHS = ['/ipp/print', '/ipp/printer', '/ipp'];
const WANTED = ['printer-make-and-model', 'printer-info', 'printer-uuid', 'printer-state', 'printer-state-reasons', 'marker-names', 'marker-levels', 'marker-types', 'marker-high-levels'];
const [INTEGER, ENUM, KEYWORD, URI, CHARSET, LANGUAGE] = [0x21, 0x23, 0x44, 0x45, 0x47, 0x48];

const short = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const attribute = (tag, name, value) => Buffer.concat([Buffer.from([tag]), short(Buffer.byteLength(name)), Buffer.from(name), short(Buffer.byteLength(value)), Buffer.from(value)]);
/** Asks a printer to describe itself. */
const question = (uri) => Buffer.concat([
  Buffer.from([2, 0, 0, 0x0b, 0, 0, 0, 1, 1]), attribute(CHARSET, 'attributes-charset', 'utf-8'), attribute(LANGUAGE, 'attributes-natural-language', 'en'), attribute(URI, 'printer-uri', uri),
  ...WANTED.map((w, i) => attribute(KEYWORD, i ? '' : 'requested-attributes', w)), Buffer.from([3]),
]);

/** Reads the answer into { name: [values] }. */
export function readPrinter(b) {
  if (b.length < 9 || b.readUInt16BE(2) > 0xff) throw new Error('Not a printer');
  const out = {};
  let name = '';
  for (let i = 8; i < b.length && b[i] !== 3;) {
    const tag = b[i];
    i += 1;
    if (tag < 0x10) continue; // the start of a group
    const n = b.readUInt16BE(i);
    if (n) name = b.toString('utf8', i + 2, i + 2 + n);
    i += 2 + n;
    const size = b.readUInt16BE(i);
    const value = b.subarray(i + 2, i + 2 + size);
    i += 2 + size;
    // Text can come with its language in front.
    const text = () => (tag === 0x35 || tag === 0x36 ? value.toString('utf8', 4 + value.readUInt16BE(0)) : value.toString('utf8'));
    if (tag >= 0x20) (out[name] ??= []).push((tag === INTEGER || tag === ENUM) && size === 4 ? value.readInt32BE(0) : text());
  }
  return out;
}

const REASONS = [
  [/^media-jam/, 'Paper is stuck'], [/^(media-empty|media-needed)/, 'Out of paper'], [/^(cover|door|interlock).*-open/, 'A cover is open'], [/^marker-supply-empty|^toner-empty/, 'Out of ink or toner'],
  [/^input-tray-missing/, 'The paper tray is missing'], [/^output-area-full/, 'The output tray is full'], [/^marker-waste-full/, 'The waste ink container is full'], [/^paused/, 'Paused'], [/^(marker-supply-low|toner-low)/, 'Low on ink or toner'], [/^media-low/, 'Low on paper'],
];
const doing = (p) => {
  const [state] = p['printer-state'] ?? [];
  const why = REASONS.find(([r]) => (p['printer-state-reasons'] ?? []).some((x) => r.test(x)))?.[1];
  return [state === 4 ? 'Printing' : state === 5 ? 'Stopped' : why ? '' : 'Ready', why].filter(Boolean).join(': ');
};
/** What's in it that runs out, in percent. Below zero means that the printer doesn't know. */
const supplies = (p) => (p['marker-names'] ?? []).map((name, i) => {
  const [level, high] = [p['marker-levels']?.[i], p['marker-high-levels']?.[i]];
  return { id: `supply-${i}`, name: name.trim(), waste: /waste/i.test(p['marker-types']?.[i] ?? ''), level: typeof level === 'number' && level >= 0 ? Math.min(100, Math.round(level * 100 / (high > 0 ? high : 100))) : undefined };
}).filter((s) => s.name && !s.waste && s.level !== undefined);

async function ask({ host, port, path, secure }, timeout = 8000) {
  const where = `${host}:${port || PORT}${path}`;
  const { status, body } = await request(`http${secure ? 's' : ''}://${where}`, { method: 'POST', headers: { 'Content-Type': 'application/ipp', Accept: 'application/ipp' }, body: question(`ipp${secure ? 's' : ''}://${where}`), timeout, raw: true });
  if (status !== 200) throw Object.assign(new Error(`HTTP ${status}`), { status });
  return readPrinter(body);
}
/** Printers keep themselves at different places, and some only answer over a secure line. */
async function look(where, timeout) {
  let error;
  for (const path of PATHS) {
    for (const secure of [false, true]) {
      const config = { ...where, path, secure };
      try {
        const about = await ask(config, timeout);
        if (about['printer-state']) return { config, about };
      } catch (e) {
        error = e;
        if (!e.status && !secure && /refused|unreach|Timed out/i.test(`${e.code} ${e.message}`)) throw e; // nobody there at all
        if (e.status && e.status !== 426 && !(e.status >= 300 && e.status < 400)) break;
      }
    }
  }
  throw error ?? new Error('Not a printer');
}
const nameOf = (p) => p['printer-make-and-model']?.[0]?.trim() || p['printer-info']?.[0]?.trim() || 'Printer';
const uidOf = (p) => (p['printer-uuid']?.[0] ?? '').replace(/^urn:uuid:/i, '');

export default {
  type: 'ipp', name: 'Printers', category: 'office', ports: [PORT],
  blurb: 'HP, Canon, Epson, Brother and other network printers: status and ink.',
  fields: [{ key: 'host', label: 'Address of the printer', type: 'address', required: true, help: 'The printer shows it in its network settings.' }],

  async probe({ host, port }) {
    const { about } = await look({ host, port }, 3000);
    return { uid: uidOf(about), name: nameOf(about), config: { host } };
  },

  async setup(input) {
    const host = await homeHost(input.host);
    let found;
    try { found = await look({ host, port: input.port }); } catch { throw new UserError('No printer answered there. Check the address, and that the printer is on. It also has to work without an app of its own (AirPrint or Mopria).'); }
    return { uid: uidOf(found.about), name: nameOf(found.about), config: { ...found.config, name: nameOf(found.about) } };
  },

  connect(ctx) {
    const { config } = ctx;
    let shown = '';
    const poll = poller(ctx, async () => {
      const p = await ask(config);
      const ink = supplies(p);
      const list = ink.map((s) => s.name).join('\n');
      if (!shown || shown !== `.${list}`) {
        shown = `.${list}`;
        ctx.setDevices([{ nativeId: 'main', name: config.name, kind: 'sensor', model: config.name, caps: [], meta: { icon: 'printer' } },
          ...ink.map((s) => ({ nativeId: s.id, name: /ink|toner|cartridge|drum/i.test(s.name) ? s.name : `${s.name} ink`, kind: 'sensor', model: config.name, caps: [], meta: { icon: 'ink', unit: '%' } }))]);
      }
      ctx.setState('main', { text: doing(p) });
      for (const s of ink) ctx.setState(s.id, { value: s.level });
    }, { every: 60_000 });
    return { command() {}, close: poll.close };
  },
};
