// The encryption ESPHome uses: Noise_NNpsk0_25519_ChaChaPoly_SHA256. Both sides know the same key, and make up a new one
// for every connection. See https://noiseprotocol.org/noise.html, sections 5 and 9.
import { createCipheriv, createDecipheriv, createHash, createHmac, createPublicKey, diffieHellman, generateKeyPairSync } from 'node:crypto';

const NAME = 'Noise_NNpsk0_25519_ChaChaPoly_SHA256';
const X25519 = Buffer.from('302a300506032b656e032100', 'hex'); // what goes before a bare public key to make it one Node can read
const sha = (...parts) => { const h = createHash('sha256'); for (const p of parts) h.update(p); return h.digest(); };
const mac = (key, ...parts) => { const h = createHmac('sha256', key); for (const p of parts) h.update(p); return h.digest(); };

/** One direction. Every message has a number of its own, so none can be sent twice. */
class Cipher {
  constructor(key) { this.key = key; this.count = 0n; }
  nonce() { const n = Buffer.alloc(12); n.writeBigUInt64LE(this.count, 4); this.count += 1n; return n; }
  encrypt(text, about = Buffer.alloc(0)) {
    const c = createCipheriv('chacha20-poly1305', this.key, this.nonce(), { authTagLength: 16 });
    c.setAAD(about, { plaintextLength: text.length });
    return Buffer.concat([c.update(text), c.final(), c.getAuthTag()]);
  }
  /** Throws when the message was changed, or made with another key. */
  decrypt(data, about = Buffer.alloc(0)) {
    if (data.length < 16) throw new Error('Too short');
    const d = createDecipheriv('chacha20-poly1305', this.key, this.nonce(), { authTagLength: 16 });
    d.setAAD(about, { plaintextLength: data.length - 16 });
    d.setAuthTag(data.subarray(-16));
    return Buffer.concat([d.update(data.subarray(0, -16)), d.final()]);
  }
}

/** The start of a connection. Whoever calls does `write`, `read`, `split`, the other side `read`, `write`, `split`. */
export class Handshake {
  /** @param {Buffer} psk the 32 bytes both sides know */
  constructor(psk, prologue, { first = true } = {}) {
    this.first = first;
    this.hash = sha(NAME);
    this.chain = this.hash;
    this.cipher = null;
    this.mix(prologue);
    const [chain, extra, key] = this.derive(psk, 3);
    this.chain = chain;
    this.mix(extra);
    this.cipher = new Cipher(key);
  }

  mix(data) { this.hash = sha(this.hash, data); }
  derive(input, n) {
    const secret = mac(this.chain, input);
    const out = [];
    for (let i = 1; i <= n; i += 1) out.push(mac(secret, out.at(-1) ?? '', Buffer.from([i])));
    return out;
  }
  mixKey(input) { const [chain, key] = this.derive(input, 2); this.chain = chain; this.cipher = new Cipher(key); }
  shared() { this.mixKey(diffieHellman({ privateKey: this.own.privateKey, publicKey: createPublicKey({ key: Buffer.concat([X25519, this.theirs]), format: 'der', type: 'spki' }) })); }

  write() {
    this.own = generateKeyPairSync('x25519');
    const key = this.own.publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
    this.mix(key);
    this.mixKey(key);
    if (this.theirs) this.shared();
    const seal = this.cipher.encrypt(Buffer.alloc(0), this.hash);
    this.mix(seal);
    return Buffer.concat([key, seal]);
  }

  read(data) {
    this.theirs = Buffer.from(data.subarray(0, 32));
    if (this.theirs.length < 32) throw new Error('Too short');
    this.mix(this.theirs);
    this.mixKey(this.theirs);
    if (this.own) this.shared();
    const seal = data.subarray(32);
    this.cipher.decrypt(seal, this.hash);
    this.mix(seal);
  }

  split() {
    const [a, b] = this.derive(Buffer.alloc(0), 2).map((k) => new Cipher(k));
    return this.first ? { out: a, in: b } : { out: b, in: a };
  }
}
