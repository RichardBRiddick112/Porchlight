// A pretend Zigbee stick with pretend devices around it. It talks like the real chip does (EZSP inside ASH frames), but
// over the network instead of USB. What the stick remembers is in `stick.network`, also after it's unplugged.
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import herdsman from 'zigbee-herdsman';
import buffalos from 'zigbee-herdsman/dist/adapter/ember/ezsp/buffalo.js';

const { Zcl } = herdsman;
const { EzspBuffalo } = buffalos;
const FRAME = { VERSION: 0, GET_EXTENDED: 3, NETWORK_INIT: 23, STACK_STATUS: 25, FORM: 30, LEAVE: 32, PERMIT: 34, JOIN: 36, EUI64: 38, PARAMETERS: 40, UNICAST: 52, BROADCAST: 54, SENT: 63, INCOMING: 69, SECURITY: 104, GET_VALUE: 170, EXPORT_KEY: 276, KEY_INFO: 278 };
const [NOT_JOINED, UP, DOWN, NOT_DELIVERED] = [0x17, 0x15, 0x16, 0x0c02];
const SPECIAL = [0x7e, 0x11, 0x13, 0x18, 0x1a, 0x7d];

function crc(bytes) {
  let c = 0xffff;
  for (const b of bytes) { c ^= b << 8; for (let i = 0; i < 8; i += 1) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff; }
  return [c >> 8, c & 0xff];
}
function scramble(bytes) {
  let r = 0x42;
  return bytes.map((b) => { const out = b ^ r; r = r & 1 ? (r >> 1) ^ 0xb8 : r >> 1; return out; });
}
const u16 = (n) => [n & 0xff, (n >> 8) & 0xff];
const ieee = (text) => [...Buffer.from(text.slice(2), 'hex')].reverse();

/** Options: `id` is the stick's own address, `network` what's already on it. */
export async function zigbeeStick({ id = '0x00124b0000000001', network = null } = {}) {
  const stick = { id, network, devices: [], open: 0, sent: [], version: 14, silent: false };
  let socket = null;
  let sending = 0;
  let expected = 0;
  let aps = 0;

  const frame = (bytes) => socket?.write(Buffer.from([...[...bytes, ...crc(bytes)].flatMap((b) => (SPECIAL.includes(b) ? [0x7d, b ^ 0x20] : [b])), 0x7e]));
  const data = (bytes) => { frame([(sending << 4) | expected, ...scramble([...bytes])]); sending = (sending + 1) & 7; };
  /** Builds the answer with the library's own writer. */
  const write = (fill) => { const b = new EzspBuffalo(Buffer.alloc(220)); fill(b); return [...b.getWritten()]; };
  const news = (id_, fill) => data([0, 0x90, 1, ...u16(id_), ...write(fill)]);
  const later = (fn) => setTimeout(() => { if (socket) fn(); }, 5);

  const incoming = (device, cluster, profileId, endpoint, contents) => news(FRAME.INCOMING, (b) => {
    aps = (aps + 1) & 0xff;
    b.writeUInt8(0);
    b.writeEmberApsFrame({ profileId, clusterId: cluster, sourceEndpoint: endpoint, destinationEndpoint: profileId ? 1 : 0, options: 0, groupId: 0, sequence: aps });
    b.writeUInt16(device.address); b.writeIeeeAddr(device.id); b.writeUInt8(0xff); b.writeUInt8(0xff); b.writeUInt8(200); b.writeUInt8(0xd0); b.writeUInt32(0);
    b.writePayload(Buffer.from(contents));
  });

  // ---------- the pretend devices ----------
  const self = { id, address: 0, main: true, ends: { 1: { type: 0x0400, clusters: {} } }, got: [] }; // the stick answers questions about itself too
  const attribute = (cluster, wanted) => Object.values(cluster.attributes).find((a) => a.ID === wanted || a.name === wanted);
  function zdo(device, cluster, p) {
    const own = u16(device.address);
    const reply = (...bytes) => later(() => incoming(device, cluster | 0x8000, 0, 0, [p[0], ...bytes]));
    if (cluster === 2) reply(0, ...own, device.main ? 0 : device.battery ? 2 : 1, 0x40, device.battery ? 0x80 : 0x8e, ...u16(device.maker ?? 0x1234), 82, ...u16(255), 0, 0, ...u16(255), 0);
    else if (cluster === 5) reply(0, ...own, Object.keys(device.ends).length, ...Object.keys(device.ends).map(Number));
    else if (cluster === 4) {
      const e = device.ends[p[3]];
      const all = (list) => [list.length, ...list.flatMap((name) => u16(Number(name) || Zcl.Utils.getCluster(name).ID))];
      const about = [p[3], ...u16(0x0104), ...u16(e.type), 1, ...all(Object.keys(e.clusters)), ...all(e.out ?? [])];
      reply(0, ...own, about.length, ...about);
    } else if (cluster === 0x34) { reply(0); later(() => stick.leave(device)); } else reply(0);
  }
  function zcl(device, clusterId, endpoint, bytes) {
    const header = Zcl.Header.fromBuffer(Buffer.from(bytes));
    const { payload, cluster, command } = Zcl.Frame.fromBuffer(clusterId, header, Buffer.from(bytes), {});
    const state = device.ends[endpoint]?.clusters[cluster.name];
    const reply = (name, content) => later(() => incoming(device, clusterId, 0x0104, endpoint, Zcl.Frame.create(0, 1, true, header.manufacturerCode, header.transactionSequenceNumber, name, clusterId, content, {}).toBuffer()));
    if (header.isGlobal) {
      if (command.name === 'read') {
        reply('readRsp', payload.map(({ attrId }) => {
          const a = attribute(cluster, attrId);
          return a && state && state[a.name] !== undefined ? { attrId, status: 0, dataType: a.type, attrData: state[a.name] } : { attrId, status: 0x86 };
        }));
      } else if (command.name === 'configReport') reply('configReportRsp', [{ status: 0 }]);
      else if (command.name === 'write') { for (const w of payload) { const a = attribute(cluster, w.attrId); if (a && state) state[a.name] = w.attrData; } reply('writeRsp', [{ status: 0 }]); }
      return;
    }
    device.got.push({ cluster: cluster.name, command: command.name, ...payload });
    const { clusters } = device.ends[endpoint];
    if (command.name === 'on' || command.name === 'off') clusters.genOnOff.onOff = Number(command.name === 'on');
    if (command.name === 'moveToLevelWithOnOff') { clusters.genLevelCtrl.currentLevel = payload.level; clusters.genOnOff.onOff = Number(payload.level > 0); }
    if (!header.frameControl.disableDefaultResponse) reply('defaultRsp', { cmdId: command.ID, statusCode: 0 });
  }

  // ---------- the stick itself ----------
  function command(seq, id_, b) {
    const answer = (fill = (x) => x.writeListUInt8(Array(40).fill(0))) => data([seq, 0x80, 1, ...u16(id_), ...write(fill)]);
    const status = (code) => answer((x) => x.writeUInt32(code));
    const say = (code) => later(() => news(FRAME.STACK_STATUS, (x) => x.writeUInt32(code)));
    switch (id_) {
      case FRAME.VERSION: answer((x) => { x.writeUInt8(stick.version); x.writeUInt8(2); x.writeUInt16(0x7400); }); break;
      case FRAME.GET_VALUE: answer((x) => { x.writeUInt32(0); x.writeUInt8(7); x.writeListUInt8([0, 0, 8, 0, 0, 0, 0xaa]); }); break;
      case FRAME.GET_EXTENDED: answer((x) => { x.writeUInt32(0); x.writeUInt8(2); x.writeListUInt8([1, 0]); }); break;
      case FRAME.EUI64: answer((x) => x.writeIeeeAddr(stick.id)); break;
      case FRAME.NETWORK_INIT: status(stick.network ? 0 : NOT_JOINED); if (stick.network) say(UP); break;
      case FRAME.PARAMETERS: answer((x) => {
        const n = stick.network ?? { extendedPanID: Array(8).fill(0), panID: 0, channel: 0 };
        x.writeUInt32(stick.network ? 0 : NOT_JOINED); x.writeUInt8(1);
        x.writeEmberNetworkParameters({ extendedPanId: n.extendedPanID, panId: n.panID, radioTxPower: 5, radioChannel: n.channel, joinMethod: 0, nwkManagerId: 0, nwkUpdateId: 0, channels: 0x07fff800 });
      }); break;
      case FRAME.EXPORT_KEY: { const type = b.readUInt8(); answer((x) => { x.writeUInt32(0); x.writeListUInt8(type === 1 ? stick.network.networkKey : stick.linkKey ?? Array(16).fill(0)); x.writeListUInt8(Array(18).fill(0)); }); break; }
      case FRAME.KEY_INFO: answer((x) => { x.writeUInt32(0); x.writeListUInt8([1, 0, 0, 0]); x.writeUInt32(1000); }); break;
      case FRAME.SECURITY: { b.readUInt16(); stick.linkKey = b.readListUInt8(16); stick.nextKey = b.readListUInt8(16); status(0); break; }
      case FRAME.FORM: { const n = b.readEmberNetworkParameters(); stick.network = { panID: n.panId, extendedPanID: [...n.extendedPanId], channel: n.radioChannel, networkKey: stick.nextKey }; stick.formed = (stick.formed ?? 0) + 1; status(0); say(UP); break; }
      case FRAME.LEAVE: stick.network = null; status(0); say(DOWN); break;
      case FRAME.PERMIT: stick.open = b.readUInt8(); status(0); break;
      case FRAME.UNICAST: case FRAME.BROADCAST: {
        const one = id_ === FRAME.UNICAST;
        const type = one ? b.readUInt8() : 0;
        if (!one) b.readUInt16();
        const to = b.readUInt16();
        if (!one) b.readUInt8();
        const head = b.readEmberApsFrame();
        if (!one) b.readUInt8();
        const tag = b.readUInt16();
        const contents = [...b.readPayload()];
        aps = (aps + 1) & 0xff;
        head.sequence = aps;
        answer((x) => { x.writeUInt32(0); x.writeUInt8(head.sequence); });
        if (!one) break;
        const device = to === 0 ? self : stick.devices.find((d) => d.address === to && !d.off);
        later(() => news(FRAME.SENT, (x) => { x.writeUInt32(device ? 0 : NOT_DELIVERED); x.writeUInt8(type); x.writeUInt16(to); x.writeEmberApsFrame(head); x.writeUInt16(tag); }));
        if (device) { if (head.profileId === 0) zdo(device, head.clusterId, contents); else zcl(device, head.clusterId, head.destinationEndpoint, contents); }
        break;
      }
      default: answer();
    }
  }
  function receive(bytes) {
    if (bytes[0] === 0xc0) { sending = 0; expected = 0; frame([0xc1, 2, 0x0b]); return; }
    if (bytes[0] & 0x80) return; // it only says that it got something
    const number = (bytes[0] >> 4) & 7;
    if (number !== expected) { frame([0x80 | expected]); return; }
    expected = (expected + 1) & 7;
    const b = scramble(bytes.slice(1, -2));
    if (b.length <= 4 && b[2] === 0) { data([b[0], 0x80, 0, stick.version, 2, 0, 0x74]); return; } // the very first question has an older form
    command(b[0], b[3] | (b[4] << 8), new EzspBuffalo(Buffer.from(b), 5));
  }

  let server;
  let port;
  Object.assign(stick, {
    async plug() {
      server = net.createServer((s) => {
        socket?.destroy();
        socket = s;
        stick.used = (stick.used ?? 0) + 1;
        let left = [];
        s.on('data', (chunk) => {
          if (stick.silent) return;
          for (const x of chunk) {
            if (x === 0x1a) left = [];
            else if (x !== 0x7e) left.push(x);
            else { const plain = []; for (let i = 0; i < left.length; i += 1) plain.push(left[i] === 0x7d ? left[i += 1] ^ 0x20 : left[i]); left = []; if (plain.length > 2) receive(plain); }
          }
        });
        s.on('error', () => {});
        s.on('close', () => { if (socket === s) socket = null; });
      });
      await new Promise((r) => { server.listen(port ?? 0, '127.0.0.1', r); });
      port = server.address().port;
      stick.path = `tcp://127.0.0.1:${port}`;
    },
    async unplug() { const s = server; socket?.destroy(); socket = null; await new Promise((r) => { s.close(r); }); },
    /** A device that's in pairing mode. It only gets in when the network is open. */
    join(device) {
      if (!stick.open) return false;
      device.got ??= [];
      device.address ??= 0x1000 + stick.devices.length;
      if (!stick.devices.includes(device)) stick.devices.push(device);
      news(FRAME.JOIN, (x) => { x.writeUInt16(device.address); x.writeIeeeAddr(device.id); x.writeUInt8(1); x.writeUInt8(0); x.writeUInt16(0); });
      later(() => incoming(device, 0x13, 0, 0, [1, ...u16(device.address), ...ieee(device.id), 0x8e]));
      return true;
    },
    leave(device) {
      stick.devices = stick.devices.filter((d) => d !== device);
      news(FRAME.JOIN, (x) => { x.writeUInt16(device.address); x.writeIeeeAddr(device.id); x.writeUInt8(2); x.writeUInt8(3); x.writeUInt16(0); });
    },
    /** The device tells by itself that something changed. */
    report(device, cluster, values, endpoint = 1) {
      const c = Zcl.Utils.getCluster(cluster);
      Object.assign(device.ends[endpoint].clusters[cluster], values);
      incoming(device, c.ID, 0x0104, endpoint, Zcl.Frame.create(0, 1, true, undefined, 9, 'report', c.ID, Object.entries(values).map(([k, v]) => { const a = attribute(c, k); return { attrId: a.ID, dataType: a.type, attrData: v }; }), {}).toBuffer());
    },
  });
  await stick.plug();
  return stick;
}

export const someNetwork = (channel = 20) => ({ panID: 0x1a62, extendedPanID: [...randomBytes(8)], channel, networkKey: [...randomBytes(16)] });

export const bulb = (id = '0x000d6f0000000011') => ({ id, maker: 0x117c, ends: { 1: { type: 0x0100, out: ['genOta'], clusters: {
  genBasic: { modelId: 'TRADFRI bulb E27 W opal 1000lm', manufacturerName: 'IKEA of Sweden', powerSource: 1, zclVersion: 3 }, genIdentify: {}, genGroups: {}, genScenes: {}, genOnOff: { onOff: 0 }, genLevelCtrl: { currentLevel: 254 },
} } } });
export const thermometer = (id = '0x000d6f0000000022') => ({ id, battery: true, maker: 0x1286, ends: { 1: { type: 0x0302, clusters: {
  genBasic: { modelId: 'SNZB-02D', manufacturerName: 'SONOFF', powerSource: 3, zclVersion: 3 }, genIdentify: {}, 64529: {}, genPollCtrl: {}, genPowerCfg: { batteryPercentageRemaining: 180 }, msTemperatureMeasurement: { measuredValue: 2150 }, msRelativeHumidity: { measuredValue: 4500 },
} } } });
