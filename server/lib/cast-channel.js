// Just enough of the Google Cast protocol: length-prefixed protobuf messages over TLS.
import tls from 'node:tls';
import { EventEmitter } from 'node:events';

const varint = (n) => {
  const out = [];
  do { out.push((n & 0x7f) | (n > 0x7f ? 0x80 : 0)); n >>>= 7; } while (n);
  return Buffer.from(out);
};
const string = (field, s) => {
  const b = Buffer.from(s);
  return Buffer.concat([Buffer.from([(field << 3) | 2]), varint(b.length), b]);
};

export function encode({ source, destination, namespace, payload }) {
  const body = Buffer.concat([Buffer.from([0x08, 0x00]), string(2, source), string(3, destination), string(4, namespace), Buffer.from([0x28, 0x00]), string(6, payload)]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
}

export function decode(body) {
  const names = { 2: 'source', 3: 'destination', 4: 'namespace', 6: 'payload' };
  const out = {};
  let at = 0;
  const read = () => {
    let n = 0;
    let shift = 0;
    let b;
    do { b = body[at++]; n |= (b & 0x7f) << shift; shift += 7; } while (b & 0x80 && at < body.length);
    return n >>> 0;
  };
  while (at < body.length) {
    const tag = read();
    if ((tag & 7) === 0) read();
    else if ((tag & 7) === 2) {
      const n = read();
      if (names[tag >> 3]) out[names[tag >> 3]] = body.toString('utf8', at, at + n);
      at += n;
    } else throw new Error('Unexpected Cast message');
  }
  return out;
}

export class CastChannel extends EventEmitter {
  static open({ host, port = 8009 }, timeout = 5000) {
    return new Promise((resolve, reject) => {
      const socket = tls.connect({ host, port, rejectUnauthorized: false });
      const timer = setTimeout(() => socket.destroy(new Error('Timed out')), timeout);
      socket.once('error', (e) => { clearTimeout(timer); reject(e); });
      socket.once('secureConnect', () => { clearTimeout(timer); resolve(new CastChannel(socket)); });
    });
  }

  constructor(socket) {
    super();
    this.socket = socket;
    this.heard = Date.now();
    let buffer = Buffer.alloc(0);
    socket.on('error', () => {});
    socket.on('close', () => { clearInterval(this.beat); this.emit('close'); });
    socket.on('data', (c) => {
      buffer = Buffer.concat([buffer, c]);
      while (buffer.length >= 4 && buffer.length >= 4 + buffer.readUInt32BE(0)) {
        const size = buffer.readUInt32BE(0);
        const raw = buffer.subarray(4, 4 + size);
        buffer = buffer.subarray(4 + size);
        let m;
        let data;
        try { m = decode(raw); data = JSON.parse(m.payload ?? '{}'); } catch { continue; }
        this.heard = Date.now();
        if (data.type === 'PING') this.send('heartbeat', { type: 'PONG' }, m.source);
        else this.emit('message', { ...m, data });
      }
    });
    this.send('connection', { type: 'CONNECT' });
    this.beat = setInterval(() => {
      if (Date.now() - this.heard > 20_000) return socket.destroy();
      this.send('heartbeat', { type: 'PING' });
    }, 5000);
  }

  send(space, data, destination = 'receiver-0') {
    const prefix = space === 'receiver' || space === 'media' ? 'urn:x-cast:com.google.cast.' : 'urn:x-cast:com.google.cast.tp.';
    if (!this.socket.destroyed) this.socket.write(encode({ source: 'sender-0', destination, namespace: prefix + space, payload: JSON.stringify(data) }));
  }

  close() { clearInterval(this.beat); this.socket.destroy(); }
}
