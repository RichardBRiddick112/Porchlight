// Simulated hubs: HomeKit accessories, Z-Wave JS, Harmony, FRITZ!Box, IKEA and Broadlink.
import { createCipheriv, createDecipheriv } from 'node:crypto';
import { ecobee } from './fake-ecobee.js';
import { udp } from './fake-lights.js';

const c = (iid, type, value, perms = ['pr', 'pw', 'ev'], more = {}) => ({ iid, type, value, perms, ...more });
const about = (name, model) => ({ iid: 1, type: '3E', characteristics: [c(2, '23', name, ['pr']), c(3, '21', model, ['pr'])] });
export async function homekit() {
  const fake = await ecobee({ model: 'Bridge', kind: 2 });
  fake.state.home = [
    { aid: 1, services: [about('Bridge', 'Hub'), { iid: 4, type: 'A2', characteristics: [] }] },
    { aid: 2, services: [about('Strip', 'Four plugs'), { iid: 100, type: '47', characteristics: [c(101, '25', false), c(102, '23', 'Left', ['pr'])] }, { iid: 110, type: '47', characteristics: [c(111, '25', true), c(112, '23', 'Right', ['pr'])] }] },
    { aid: 3, services: [about('Lamp', 'Bulb'), { iid: 100, type: '43', characteristics: [c(121, '25', true), c(122, '8', 60), c(123, 'CE', 250, undefined, { minValue: 140, maxValue: 500 }), c(124, '13', 0), c(125, '2F', 0)] }] },
    { aid: 4, services: [about('Garage', 'Opener'), { iid: 100, type: '41', characteristics: [c(131, 'E', 1, ['pr', 'ev']), c(132, '32', 1), c(133, '24', false, ['pr', 'ev'])] }] },
    { aid: 5, services: [about('Front door', 'Lock'), { iid: 100, type: '45', characteristics: [c(141, '1D', 1, ['pr', 'ev']), c(142, '1E', 1)] }, { iid: 150, type: '96', characteristics: [c(151, '68', 44, ['pr'])] }] },
    { aid: 6, services: [about('Shade', 'Blind'), { iid: 100, type: '8C', characteristics: [c(161, '6D', 30, ['pr', 'ev']), c(162, '7C', 30)] }] },
    { aid: 7, services: [about('Hall', 'Multi'), { iid: 100, type: '8A', characteristics: [c(171, '11', 20.44, ['pr', 'ev'])] }, { iid: 104, type: '82', characteristics: [c(172, '10', 51, ['pr', 'ev'])] }, { iid: 106, type: '83', characteristics: [c(173, '70', 0, ['pr', 'ev'])] }] },
  ];
  return fake;
}

/** A Broadlink that gives a key of its own and understands nothing without it. */
export async function broadlink({ type = 0x51da, locked = false } = {}) {
  const s = { sent: [], learned: null, learning: false, key: Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex') };
  const iv = Buffer.from('562e17996d093d28ddb3ba695a2e6f58', 'hex');
  const first = Buffer.from('097628343fe99e23765c1513accf8b02', 'hex');
  const run = (make, key, data) => { const c = make('aes-128-cbc', key, iv).setAutoPadding(false); return Buffer.concat([c.update(data), c.final()]); };
  const sum = (b) => b.reduce((a, x) => a + x, 0xbeaf) & 0xffff;
  const newer = type > 0x3000;
  const device = await udp((m) => {
    if (m.length === 0x30) { const a = Buffer.alloc(0x80); a.writeUInt16LE(type, 0x34); Buffer.from('a1b2c3d4e5f6', 'hex').copy(a, 0x3a); a.write('Den remote', 0x40); a[0x7f] = locked ? 1 : 0; return a; }
    const claimed = m.readUInt16LE(0x20);
    const bare = Buffer.from(m);
    bare.writeUInt16LE(0, 0x20);
    if (sum(bare) !== claimed) return null;
    const reply = (key, body, error = 0) => { const h = Buffer.alloc(0x38); h.writeUInt16LE(error, 0x22); return Buffer.concat([h, run(createCipheriv, key, Buffer.concat([body, Buffer.alloc((16 - body.length % 16) % 16)]))]); };
    if (m.readUInt16LE(0x26) === 0x65) { const id = Buffer.alloc(4); id.writeUInt32LE(7); return reply(first, Buffer.concat([id, s.key])); }
    const body = run(createDecipheriv, s.key, m.subarray(0x38));
    if (m.readUInt32LE(0x30) !== 7 || sum(body) !== m.readUInt16LE(0x34)) return reply(s.key, Buffer.alloc(16), 0xfff9);
    const [command, data] = newer ? [body.readUInt32LE(2), body.subarray(6, body.readUInt16LE(0) + 2)] : [body.readUInt32LE(0), body.subarray(4)];
    const say = (d) => { const h = Buffer.alloc(newer ? 6 : 4); if (newer) h.writeUInt16LE(d.length + 4, 0); return reply(s.key, Buffer.concat([h, d])); };
    if (command === 2) s.sent.push(data.subarray(0, 4 + data.readUInt16LE(2)));
    if (command === 3) s.learning = true;
    if (command === 4) return s.learned ? say(s.learned) : reply(s.key, Buffer.alloc(16), 0xfffb);
    return say(Buffer.alloc(0));
  });
  return { ...device, state: s };
}
