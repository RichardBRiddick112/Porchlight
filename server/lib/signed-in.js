// Someone's account at a maker, for as long as they let this app in: keeps the short key fresh and saves the long one.
import { UserError } from '../core/errors.js';
import { cloud } from './cloud.js';

/** What a maker's answer to a sign-in says, the way we keep it. */
export const tokensOf = (t, old) => ({ refresh: t.refresh_token ?? old, access: t.access_token, until: Date.now() + ((t.expires_in ?? 3600) - 60) * 1000 });

export class SignedIn {
  /**
   * @param {string} brand
   * @param {any} saved holds refresh, access and until
   * @param {{ save?: (tokens: any) => void, renew: (saved: any) => Promise<{ status: number, body: any }>, again: string }} how `again` is what to do when the maker no longer accepts the sign-in
   */
  constructor(brand, saved, { save = () => {}, renew, again }) { Object.assign(this, { brand, saved, save, renew, again }); this.renewing = null; }

  async access() {
    if (this.saved.access && Date.now() < this.saved.until) return this.saved.access;
    // Often a long key works once, so there may only be one renewal at a time.
    this.renewing ??= (async () => {
      const { status, body } = await this.renew(this.saved);
      if (!body?.access_token) {
        if (status === 400 || status === 401) throw new UserError(this.again, 'refused');
        throw new Error(`${this.brand} didn’t renew the sign-in: ${status}`);
      }
      const fresh = tokensOf(body, this.saved.refresh);
      Object.assign(this.saved, fresh);
      this.save(fresh);
    })().finally(() => { this.renewing = null; });
    await this.renewing;
    return this.saved.access;
  }

  /** Asks something in this account's name. Resolves to the answer's body. */
  async call(url, options = {}, again = true) {
    const r = await cloud(this.brand, url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${await this.access()}` } });
    if (r.status === 401 && again) { this.saved.until = 0; return this.call(url, options, false); }
    if (r.status === 429) throw new UserError(`${this.brand} got too many questions today or this minute. It works again after a while.`, 'busy');
    if (r.status < 200 || r.status >= 300) throw Object.assign(new Error(`${this.brand} answered with ${r.status}: ${r.bytes.toString('utf8').slice(0, 200)}`), { status: r.status, body: r.body });
    return r.body;
  }

  /** A renewal that's under way has to finish, or the new key is lost. */
  async close() { await this.renewing?.catch(() => {}); }
}
