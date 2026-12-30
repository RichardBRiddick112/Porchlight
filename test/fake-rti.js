// Simulated RTI equipment, from the commands people use with a real AD-8x and the examples in RTI's VIP user guide.
import http from 'node:http';
import net from 'node:net';

const listen = (server) => new Promise((r) => { server.listen(0, '127.0.0.1', () => r(server.address().port)); });
/** One line at a time over telnet. `one` keeps every other visitor out. */
async function lines(answer, { one = false } = {}) {
  const clients = new Set();
  const server = net.createServer((sock) => {
    if (one && clients.size) { sock.destroy(); return; }
    clients.add(sock);
    sock.on('error', () => {});
    sock.on('close', () => clients.delete(sock));
    let buffer = '';
    sock.on('data', (d) => {
      const all = (buffer + d.toString('latin1')).split('\r');
      buffer = all.pop();
      for (const l of all) answer(l, (text) => sock.write(text));
    });
  });
  return { port: await listen(server), clients, drop: () => { for (const c of clients) c.destroy(); }, close: () => { for (const c of clients) c.destroy(); server.close(); } };
}

/** An AD-4x or AD-8x: silent about commands, slow with bass and treble, and `#?` for what it doesn't know. */
export async function amplifier({ zones = 8, web = true } = {}) {
  const two = (n) => String(n).padStart(2, '0');
  const s = { got: [], deaf: false, zones: Array.from({ length: zones }, (_, i) => ({ on: false, muted: false, source: i + 1, step: 40, bass: 0, treble: 0 })) };
  const device = await lines((l, say) => {
    if (l === '\x1b2') return;
    if (l === '*ZALLPWR00') { s.got.push(l); for (const z of s.zones) z.on = false; return; }
    const m = /^\*ZN(\d\d)(STA|SET|PWR|MUT|SRC|VOL|BAS|TRB)(\d\d|UP|DN)$/.exec(l);
    const z = m && s.zones[Number(m[1]) - 1];
    if (!z) { say('#?\r\n'); return; }
    const [, id, what, value] = m;
    const n = Number(value);
    if (what === 'STA') { say(`#${id},${+z.on},${+z.muted},${two(z.source)},-${two(z.step)}\r\n`); return; }
    if (what === 'SET') { const tone = (t) => (t < 0 ? '-' : '+') + two(Math.abs(t)); say(`$${id},${tone(z.bass)},${tone(z.treble)}\r\n`); return; }
    s.got.push(l);
    if (s.deaf) return;
    if (what === 'PWR') z.on = n === 1;
    else if (what === 'VOL') { z.on = true; z.step = value === 'UP' ? z.step - 1 : value === 'DN' ? z.step + 1 : n; }
    else if (!z.on) return;
    else if (what === 'MUT') z.muted = n === 1;
    else if (what === 'SRC') z.source = n;
    else { const t = n > 12 ? 20 - n : n; setTimeout(() => { z[what === 'BAS' ? 'bass' : 'treble'] = t; }, 100); }
  }, { one: true });
  const site = http.createServer((req, res) => {
    if (!web || req.url !== '/rti.shtml') { res.statusCode = 404; res.end(); return; }
    res.end(`<script>var rtiModel="AD-${zones}x"; var rtiMaxPorts=${zones}; var fwrev='3.00'; var macaddr='00:1C:7E:00:00:01';</script>`);
  });
  const webPort = await listen(site);
  return { ...device, webPort, state: s, close: () => { device.close(); site.close(); } };
}

/** A VIP-UHD-CTRL with three inputs and three outputs. The third output is part of a video wall. */
export async function vip({ empty = false, other = false } = {}) {
  const three = (n) => String(n).padStart(3, '0');
  const s = { got: [], from: { 1: 1, 2: 2, 3: 1 }, off: new Set() };
  const device = await lines((l, say) => {
    if (other) { say('Hello\r\n'); return; }
    if (l === 'STATUS') {
      say(['================================================================', 'IP Control Box VIP-UHD-CTRL Status Info', 'FW Version: 1.14', '', 'Power\tIR\tBaud', 'On\tOn\t57600', '',
        'In\tEDID\tIP\t\t\tNET/Sig', ...(empty ? [] : [1, 2, 3].map((i) => `${three(i)}\tDF009\t169.254.003.00${i}\t\tOn /On`)), '',
        'Out\tFromIn\tIP\t\t\tNET/HDMI\tRes\tMode', ...(empty ? [] : Object.entries(s.from).map(([o, i]) => `${three(o)}\t${three(i)}\t169.254.006.00${o}\t\t${s.off.has(o) ? 'Off' : 'On '}/Off\t00\t${o === '3' ? 'VW02' : 'MX'}`)), '',
        'LAN\tDHCP\tIP\t\tGateway\t\tSubnetMask', '01_POE\tOff\t169.254.002.225\t169.254.002.001\t255.255.000.000', '02_CTRL\tOff\t010.000.000.225\t010.000.000.001\t255.255.000.000', '',
        'Telnet\tLAN01 MAC\t\tLAN02 MAC', '0023\t34:D0:B8:20:4E:19\t34:D0:B8:20:4E:1A', '================================================================', ''].join('\r\n'));
      return;
    }
    s.got.push(l);
    const m = /^OUT(\d{3})FR(\d{3})$/.exec(l);
    if (m) {
      const [o, i] = [String(Number(m[1])), Number(m[2])];
      if (s.off.has(o)) { say(`[ERROR]Output ${m[1]} is offline\r\n`); return; }
      if (o !== '3') s.from[o] = i;
      say(`[SUCCESS]Set output ${m[1]} connect from input ${m[2]}.\r\n`);
    } else if (/^OUT\d{3}(RB|STRETCHON)$/.test(l)) say('[SUCCESS]Done.\r\n');
    else say('Unkown param. Type "HELP" for more reference\r\n');
  });
  return { ...device, state: s };
}
