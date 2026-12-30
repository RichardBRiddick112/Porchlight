// Simulated Matter devices, made with the same open-source project the app uses: they speak real Matter, over this computer's own network.
import dgram from 'node:dgram';
import { library } from '../server/lib/matter.js';
import { nameBytes, readName } from '../server/lib/companion.js';

let count = 0;
const free = () => new Promise((resolve) => { const s = dgram.createSocket('udp4'); s.bind(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

/** @param build adds what the device has, and returns what the test wants to reach */
export async function matter(build, { port, passcode = 20202021, discriminator = 3840, about = {} } = {}) {
  const { main, types, env } = await library();
  count += 1;
  const at = port ?? await free();
  const node = await main.ServerNode.create({
    id: `fake${count}`, environment: env, network: { port: at }, commissioning: { passcode, discriminator },
    basicInformation: { vendorName: 'Acme', vendorId: types.VendorId(0xfff1), productId: 0x8000, productName: 'Lamp', nodeLabel: '', serialNumber: `S${count}`, uniqueId: `u${count}`, hardwareVersion: 1, softwareVersion: 1, ...about },
  });
  const parts = await build(node, main);
  await node.start();
  let gone = false;
  const close = async () => { if (gone) return; gone = true; await node.close(); };
  return { port: at, node, parts, code: node.state.commissioning.pairingCodes.manualPairingCode, qr: node.state.commissioning.pairingCodes.qrPairingCode, apps: () => node.state.operationalCredentials.commissionedFabrics, stop: () => node.stop(), start: () => node.start(), close };
}

/** Answers what a device would when it's asked directly what it offers. `services` is a list of { name, type, port, info }. Shy ones only say their name at first. */
export async function answers(services, { shy = false } = {}) {
  const one = (n) => Buffer.from([n]);
  const record = (owner, type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type); h.writeUInt16BE(1, 2); h.writeUInt32BE(120, 4); h.writeUInt16BE(data.length, 8); return Buffer.concat([nameBytes(owner), h, data]); };
  const asked = [];
  const socket = dgram.createSocket('udp4');
  socket.on('message', (b, from) => {
    const { labels, end } = readName(b, 12);
    const type = b.readUInt16BE(end);
    const name = labels.join('.');
    asked.push(`${type} ${name}`);
    const out = [];
    for (const s of services) {
      const full = `${s.name}.${s.type}`;
      const where = Buffer.alloc(6);
      where.writeUInt16BE(s.port, 4);
      const srv = record(full, 33, Buffer.concat([where, nameBytes('device.local')]));
      const txt = record(full, 16, Buffer.concat(Object.entries(s.info ?? {}).map(([k, v]) => Buffer.concat([one(`${k}=${v}`.length), Buffer.from(`${k}=${v}`)]))));
      if (type === 12 && name === s.type) out.push(record(s.type, 12, nameBytes(full)), ...(shy ? [] : [srv, txt]));
      if (name.toLowerCase() === full.toLowerCase()) out.push(...(type === 33 ? [srv] : type === 16 ? [txt] : []));
    }
    if (!out.length) return;
    const head = Buffer.from([0, 0, 0x84, 0, 0, 0, 0, out.length, 0, 0, 0, 0]);
    socket.send(Buffer.concat([head, ...out]), from.port, from.address);
  });
  await new Promise((r) => { socket.bind(0, '127.0.0.1', r); });
  return { port: socket.address().port, asked, close: () => socket.close() };
}
