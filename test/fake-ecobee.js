// A stand-in ecobee: HomeKit pairing, the encrypted connection, and the readings a real one with one room sensor and one door sensor has.
import { diffieHellman, generateKeyPairSync, sign, verify } from 'node:crypto';
import dgram from 'node:dgram';
import net from 'node:net';
import { derive, publicKey, rawPublic, readTags, seal, srp, unseal, writeTags } from '../server/lib/companion.js';
import { counter } from '../server/lib/homekit.js';

const one = (n) => Buffer.from([n]);
const long = (t) => (t.length > 8 ? t : `${t.padStart(8, '0')}-0000-1000-8000-0026BB765291`);
const c = (iid, type, value, perms = ['pr', 'ev'], more = {}) => ({ iid, type: long(type), value, perms, format: 'x', ...more });
const rw = ['pr', 'pw', 'ev'];
const info = (name, model) => ({ iid: 1, type: long('3E'), characteristics: [c(2, '23', name, ['pr']), c(5, '21', model, ['pr'])] });
export const ecobeeHome = () => [
  { aid: 1, services: [info('Hallway', 'ecobee3'), { iid: 16, type: long('4A'), characteristics: [
    c(17, 'F', 1), c(18, '33', 1, rw, { minValue: 0, maxValue: 3, 'valid-values': [0, 1, 2, 3] }), c(19, '11', 21.8), c(20, '35', 22.2, rw, { minValue: 7.2, maxValue: 33.3 }),
    c(22, 'D', 24.4, rw, { minValue: 18.3, maxValue: 33.3 }), c(23, '12', 20, rw, { minValue: 7.2, maxValue: 26.1 }), c(24, '10', 34), c(75, 'BF', 1, rw),
    c(33, 'B7DDB9A3-54BB-4572-91D2-F1F5B0510F8C', 0, ['pr']), { ...c(40, '1B300BC2-CFFC-47FF-89F9-BD6CCF5F2853', 0, ['pw']), value: undefined }, { ...c(48, 'FA128DE6-9D7D-49A4-B6D8-4E4E234DEE38', 0, ['pw']), value: undefined }] },
  { iid: 56, type: long('85'), characteristics: [c(66, '22', false)] }, { iid: 57, type: long('86'), characteristics: [c(65, '71', 1)] }] },
  { aid: 2, services: [info('Kitchen', 'REMOTE SENSOR'), { iid: 55, type: long('8A'), characteristics: [c(2064, '11', 21.5), c(2066, '75', true)] }, { iid: 56, type: long('85'), characteristics: [c(2060, '22', false)] }] },
  { aid: 3, services: [info('Back door', 'EBDWC01'), { iid: 60, type: long('80'), characteristics: [c(70, '6A', 0)] }] },
];

/** @param options.shy doesn't answer the network question. options.chunked sends answers in pieces. */
export async function ecobee({ code = '123-45-678', host = '127.0.0.1', port = 0, findPort = 0, shy = false, chunked = false, model = 'ecobee3', kind = 9 } = {}) {
  const s = { code, home: ecobeeHome(), paired: null, refuse: null, puts: [], listeners: new Set(), kind };
  const id = Buffer.from('AA:BB:CC:DD:EE:0F');
  const me = generateKeyPairSync('ed25519');
  const socks = new Set();
  const find = (aid, iid) => s.home.find((a) => a.aid === aid)?.services.flatMap((x) => x.characteristics).find((x) => x.iid === iid);
  const server = net.createServer((sock) => {
    socks.add(sock);
    sock.on('error', () => {});
    let keys = null;
    let raw = Buffer.alloc(0);
    let plain = Buffer.alloc(0);
    let setup;
    let session;
    let check;
    const heard = new Set();
    const out = (data) => {
      if (!keys) { sock.write(data); return; }
      for (let i = 0; i < data.length; i += 1024) {
        const piece = data.subarray(i, i + 1024);
        const size = Buffer.alloc(2);
        size.writeUInt16LE(piece.length);
        const whole = Buffer.concat([size, seal(keys.write, counter(keys.sent++), piece, size)]);
        sock.write(whole.subarray(0, 7)); // real ones don't send tidy pieces either
        sock.write(whole.subarray(7));
      }
    };
    const answer = (status, body = Buffer.alloc(0), type = 'application/hap+json', first = 'HTTP/1.1') => {
      const data = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
      if (chunked && data.length > 20) out(Buffer.concat([Buffer.from(`${first} ${status} OK\r\nContent-Type: ${type}\r\nTransfer-Encoding: chunked\r\n\r\n14\r\n`), data.subarray(0, 20), Buffer.from(`\r\n${(data.length - 20).toString(16)}\r\n`), data.subarray(20), Buffer.from('\r\n0\r\n\r\n')]));
      else out(Buffer.concat([Buffer.from(`${first} ${status} OK\r\n${data.length ? `Content-Type: ${type}\r\nContent-Length: ${data.length}\r\n` : ''}\r\n`), data]));
    };
    const tell = (aid, iid) => { if (heard.has(`${aid}.${iid}`)) answer(200, { characteristics: [{ aid, iid, value: find(aid, iid).value }] }, 'application/hap+json', 'EVENT/1.0'); };
    s.listeners.add(tell);
    sock.on('close', () => { s.listeners.delete(tell); socks.delete(sock); });
    const tags = (t) => answer(200, writeTags(t), 'application/pairing+tlv8');
    const handle = (method, path, body) => {
      if (path === '/pair-setup') {
        const t = readTags(body);
        if (s.paired) return tags({ step: one(2), error: one(6) });
        if (t.step[0] === 1) { setup = srp.server(s.code); return tags({ step: one(2), salt: setup.salt, key: setup.public }); }
        if (t.step[0] === 3) { session = setup.check(t.key, t.proof); return tags(session ? { step: one(4), proof: session.answer } : { step: one(4), error: one(2) }); }
        const key = derive(session.key, 'Pair-Setup-Encrypt-Salt', 'Pair-Setup-Encrypt-Info');
        const them = readTags(unseal(key, 'PS-Msg05', t.sealed));
        if (!verify(null, Buffer.concat([derive(session.key, 'Pair-Setup-Controller-Sign-Salt', 'Pair-Setup-Controller-Sign-Info'), them.id, them.key]), publicKey('ed25519', them.key), them.signature)) return tags({ step: one(6), error: one(2) });
        s.paired = { id: them.id.toString(), key: them.key };
        const ours = rawPublic(me.privateKey);
        const signature = sign(null, Buffer.concat([derive(session.key, 'Pair-Setup-Accessory-Sign-Salt', 'Pair-Setup-Accessory-Sign-Info'), id, ours]), me.privateKey);
        return tags({ step: one(6), sealed: seal(key, 'PS-Msg06', writeTags({ id, key: ours, signature })) });
      }
      if (path === '/pair-verify') {
        const t = readTags(body);
        if (t.step[0] === 1) {
          const mine = generateKeyPairSync('x25519');
          const ours = rawPublic(mine.privateKey);
          const shared = diffieHellman({ privateKey: mine.privateKey, publicKey: publicKey('x25519', t.key) });
          const key = derive(shared, 'Pair-Verify-Encrypt-Salt', 'Pair-Verify-Encrypt-Info');
          check = { shared, key, ours, theirs: t.key };
          return tags({ step: one(2), key: ours, sealed: seal(key, 'PV-Msg02', writeTags({ id, signature: sign(null, Buffer.concat([ours, id, t.key]), me.privateKey) })) });
        }
        const them = readTags(unseal(check.key, 'PV-Msg03', t.sealed));
        if (s.paired?.id !== them.id.toString() || !verify(null, Buffer.concat([check.theirs, them.id, check.ours]), publicKey('ed25519', s.paired.key), them.signature)) return tags({ step: one(4), error: one(2) });
        tags({ step: one(4) });
        keys = { write: derive(check.shared, 'Control-Salt', 'Control-Read-Encryption-Key'), read: derive(check.shared, 'Control-Salt', 'Control-Write-Encryption-Key'), sent: 0, got: 0 };
        return undefined;
      }
      if (!keys) return answer(470, { status: -70401 });
      if (path === '/pairings') { const t = readTags(body); if (t.method[0] === 4 && t.id.toString() === s.paired.id) s.paired = null; return tags({ step: one(2) }); }
      if (path === '/accessories') return answer(200, { accessories: s.home });
      if (method === 'GET') return answer(200, { characteristics: path.split('id=')[1].split(',').map((x) => { const [aid, iid] = x.split('.').map(Number); return s.lost?.has(aid) ? { aid, iid, status: -70402 } : { aid, iid, value: find(aid, iid).value }; }) });
      const list = JSON.parse(body.toString()).characteristics;
      const results = list.map(({ aid, iid, value, ev }) => {
        if (ev) { heard.add(`${aid}.${iid}`); return { aid, iid, status: 0 }; }
        if (s.refuse === iid) return { aid, iid, status: -70402 };
        s.puts.push([iid, value]);
        if (iid === 40) { find(1, 33).value = value; if (value === 2) { find(1, 20).value = 17.8; find(1, 23).value = 17.8; find(1, 22).value = 27.8; } } else if (iid === 48) find(1, 33).value = 0;
        else { find(aid, iid).value = value; if ([20, 22, 23, 75].includes(iid)) find(1, 33).value = 3; }
        return { aid, iid, status: 0 };
      });
      return results.some((r) => r.status) ? answer(207, { characteristics: results }) : answer(204);
    };
    sock.on('data', (chunk) => {
      if (keys) {
        raw = Buffer.concat([raw, chunk]);
        while (raw.length >= 2 && raw.length >= 18 + raw.readUInt16LE(0)) { const end = 18 + raw.readUInt16LE(0); plain = Buffer.concat([plain, unseal(keys.read, counter(keys.got++), raw.subarray(2, end), raw.subarray(0, 2))]); raw = raw.subarray(end); }
      } else plain = Buffer.concat([plain, chunk]);
      for (let end = plain.indexOf('\r\n\r\n'); end >= 0; end = plain.indexOf('\r\n\r\n')) {
        const head = plain.toString('latin1', 0, end);
        const size = Number(/content-length: (\d+)/i.exec(head)?.[1] ?? 0);
        if (plain.length < end + 4 + size) return;
        const body = plain.subarray(end + 4, end + 4 + size);
        plain = plain.subarray(end + 4 + size);
        const [method, path] = head.split(' ');
        handle(method, path, body);
      }
    });
  });
  const at = await new Promise((r) => { server.listen(port, host, () => r(server.address().port)); });
  const finder = dgram.createSocket('udp4');
  finder.on('message', (q, from) => {
    if (shy || !q.includes('_hap')) return;
    const name = (...l) => Buffer.concat([...l.map((x) => Buffer.concat([one(x.length), Buffer.from(x)])), one(0)]);
    const owner = name('Hallway', '_hap', '_tcp', 'local');
    const record = (type, data) => { const h = Buffer.alloc(10); h.writeUInt16BE(type); h.writeUInt16BE(1, 2); h.writeUInt32BE(120, 4); h.writeUInt16BE(data.length, 8); return Buffer.concat([owner, h, data]); };
    const where = Buffer.alloc(6);
    where.writeUInt16BE(at, 4);
    const text = Buffer.concat([`md=${model}`, 'id=aa:bb:cc:dd:ee:0f', `ci=${s.kind}`, `sf=${s.paired ? 0 : 1}`, 'pv=1.1'].map((x) => Buffer.concat([one(x.length), Buffer.from(x)])));
    finder.send(Buffer.concat([Buffer.from([0x35, 0xff, 0x84, 0, 0, 0, 0, 2, 0, 0, 0, 0]), record(33, Buffer.concat([where, name('ecobee', 'local')])), record(16, text)]), from.port, from.address);
  });
  await new Promise((r) => { finder.bind(findPort, host, r); });
  return {
    port: at, findPort: finder.address().port, state: s, value: (aid, iid) => find(aid, iid).value,
    /** Something changes at the thermostat itself. */
    change(aid, iid, value) { find(aid, iid).value = value; for (const tell of s.listeners) tell(aid, iid); },
    drop() { for (const k of socks) k.destroy(); },
    close() { if (!server.listening) return; server.close(); finder.close(); for (const k of socks) k.destroy(); },
  };
}
