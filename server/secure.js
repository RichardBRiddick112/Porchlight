// The app's secure address (https). Browsers only let a page use the microphone there, or on the computer the app runs on.
import { X509Certificate } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import https from 'node:https';
import { isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';
import { UserError } from './core/errors.js';
import { atHome, makeAuthority, makeCertificate } from './lib/certificate.js';

const MOST = 20;
const RENEW = 30 * 86_400_000;

export class Secure {
  /** The keys have a file of their own, so they never end up in a backup. */
  constructor(dataDir) {
    this.file = join(dataDir, 'secure.json');
    try { this.saved = JSON.parse(readFileSync(this.file, 'utf8')); new X509Certificate(this.saved.authority.cert); } catch { this.saved = { authority: makeAuthority(), names: [] }; }
    this.port = null;
  }

  /** The address it can be reached at isn't known inside Docker, so every address someone uses is added when they need it. */
  names() {
    const own = Object.values(networkInterfaces()).flat().filter((i) => i.family === 'IPv4').map((i) => i.address);
    return [...new Set(['localhost', '127.0.0.1', ...own, ...this.saved.names])].filter(atHome);
  }

  renew() {
    this.saved.own = makeCertificate(this.saved.authority, this.names());
    writeFileSync(`${this.file}.tmp`, JSON.stringify(this.saved), { mode: 0o600 });
    renameSync(`${this.file}.tmp`, this.file);
    this.server?.setSecureContext(this.saved.own);
  }

  fresh() {
    try {
      const c = new X509Certificate(this.saved.own.cert);
      return Date.parse(c.validTo) - Date.now() > RENEW && this.names().every((n) => (isIP(n) ? c.checkIP(n) : c.checkHost(n)));
    } catch { return false; }
  }

  listen(port, onRequest, onUpgrade) {
    if (!this.fresh()) this.renew();
    this.server = https.createServer(this.saved.own, onRequest);
    this.server.on('upgrade', onUpgrade);
    this.timer = setInterval(() => { if (!this.fresh()) this.renew(); }, 86_400_000);
    this.timer.unref();
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, () => { this.port = this.server.address().port; resolve(this.port); });
    });
  }

  /** Someone who comes in through Porchlight Cloud, see cloud.js. The stream has no address of its own, so near.js never takes it for one at home. */
  take(stream) { this.server?.emit('connection', stream); }

  /** Gets it ready for the address in someone's browser, and says where to go. */
  prepare(host) {
    let name;
    try { name = new URL(`http://${host}`).hostname.replace(/^\[|\]$/g, ''); } catch { /* handled below */ }
    if (!this.port || !name) throw new UserError('The secure address isn’t working. Restart Porchlight, and check that nothing else on that computer uses port 8343.');
    // At any other address it works too, but every browser will warn about it.
    if (atHome(name) && !this.names().includes(name)) { this.saved.names = [...this.saved.names, name].slice(-MOST); this.renew(); }
    return { url: `https://${isIP(name) === 6 ? `[${name}]` : name}:${this.port}/`, name: this.saved.authority.name };
  }

  close() {
    clearInterval(this.timer);
    this.server?.closeAllConnections();
    this.server?.close();
  }
}
