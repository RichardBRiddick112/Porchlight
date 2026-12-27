/*
Schlage
Version 1.0.0

For Schlage locks with Wi-Fi: Encode, Encode Plus, Encode Lever, Arrive and Sense Pro, and for the Sense with its Wi-Fi adapter. The app goes through your Schlage Home account.

## How to connect
1. Set the lock up in the Schlage Home app first, and check that you can lock it there while you’re away from home.
2. Type the email address and password of your Schlage account here.
3. Choose Connect. All your locks come along.

## Good to know
- Unlocking asks first, and automations and scenes can only lock.
- This needs the internet. When someone uses the keypad, it can take up to half a minute before it shows here.
- Your password is used once and isn’t kept.
- Schlage Connect locks use Z-Wave or Zigbee. Connect those through Z-Wave JS or Zigbee instead.
- Schlage doesn’t offer this officially, so it can stop working when they change something.
- This was tested against a simulated Schlage, not the real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { cloud } from '../server/lib/cloud.js';
import { cognito } from '../server/lib/cognito.js';
import { poller } from '../server/lib/poll.js';

// The same in every copy of the Schlage Home app.
const KEY = 'hnuu9jbbJr7MssFDWm5nU2Z7nG5Q5rxsaqWsE7e9';
const account = cognito({ brand: 'Schlage', region: 'us-west-2', pool: '2zhrVs9d4', client: 't5836cptp2s1il0u9lki03j5', secret: '1kfmt18bgaig51in4j4v1j3jbe7ioqtjhle5o6knqc5dat0tpuvo' });
const API = 'https://api.allegion.yonomi.cloud/v1';
const ITSELF = /^(be459|be489|be499|fe789|be889|gsel|ssel)/; // on Wi-Fi themselves, the others go through a bridge

class Schlage {
  constructor(saved, save = () => {}) { this.saved = saved; this.save = save; this.renewing = null; }
  async token() {
    if (Date.now() < this.saved.until) return this.saved.access;
    this.renewing ??= account.renew(this.saved).then((t) => { Object.assign(this.saved, t); this.save(t); }, (e) => { throw e.code === 'refused' ? new UserError('Schlage no longer accepts the sign-in. Open Configuration and sign in again.', 'refused') : e; }).finally(() => { this.renewing = null; });
    await this.renewing;
    return this.saved.access;
  }
  async ask(path, options = {}, again = true) {
    const { status, body } = await cloud('Schlage', `${API}/${path}`, { ...options, headers: { 'X-Api-Key': KEY, Authorization: `Bearer ${await this.token()}` } });
    if (status === 401 && again) { this.saved.until = 0; return this.ask(path, options, false); }
    if (status < 200 || status >= 300) throw new Error(`Schlage answered with ${status}: ${body?.message ?? ''}`);
    return body;
  }
  async locks() { return (await this.ask('devices?archetype=lock')).filter((d) => !/^br/.test(d.devicetypeId ?? '')); }
}

export default {
  type: 'schlage', name: 'Schlage', category: 'other',
  blurb: 'Schlage Wi-Fi locks: Encode, Encode Plus, Arrive, Sense Pro and Sense.',
  note: 'This goes through your Schlage account, so it needs the internet.',
  fields: [{ key: 'email', label: 'Email address', type: 'email', required: true }, { key: 'password', label: 'Password', type: 'password', required: true }],

  async setup(input) {
    const email = String(input.email).trim();
    const config = { email, ...await account.signIn(email, String(input.password)) };
    if (!(await new Schlage(config).locks()).length) throw new UserError('That worked, but there’s no lock in this account yet. Add it in the Schlage Home app first.');
    return { uid: `schlage-${email.toLowerCase()}`, name: 'Schlage', config };
  },

  connect(ctx) {
    const me = new Schlage({ ...ctx.config }, (t) => ctx.saveConfig(t));
    let locks = [];
    let user;
    const show = (d) => {
      const a = d.attributes ?? {};
      ctx.setOnline(d.deviceId, d.connected !== false);
      ctx.setState(d.deviceId, { locked: [1, 6].includes(a.lockState) ? true : [0, 5].includes(a.lockState) ? false : undefined, battery: a.batteryLevel, text: [2, 4].includes(a.lockState) ? 'Jammed' : a.batteryLowState ? 'Battery almost empty' : '' });
    };
    const poll = poller(ctx, async () => {
      locks = await me.locks();
      ctx.setDevices(locks.map((d) => ({ nativeId: d.deviceId, name: d.name, kind: 'lock', model: `Schlage ${d.modelName ?? ''}`.trim(), caps: ['locked'] })));
      locks.forEach(show);
    }, { every: 30_000 });
    return {
      async command(id, set) {
        const d = locks.find((x) => x.deviceId === id);
        if (!d) throw new Error('Not found yet');
        const state = set.locked ? 1 : 0;
        if (ITSELF.test(d.devicetypeId ?? '')) await me.ask(`devices/${id}`, { method: 'PUT', json: { attributes: { lockState: state } } });
        else {
          user ??= (await me.ask('users/@me')).identityId;
          await me.ask(`devices/${id}/commands`, { method: 'POST', json: { name: 'changelockstate', data: { CAT: d.CAT, deviceId: id, state, userId: user } } });
        }
        poll.soon(4000);
      },
      close: poll.close,
    };
  },
};
