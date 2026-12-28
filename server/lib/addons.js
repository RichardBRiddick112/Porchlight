// Asks the helper container (addon-helper.js) to install, update or remove an add-on, or to update Porchlight itself.
import http from 'node:http';
import { UserError } from '../core/errors.js';

export function createAddons(socketPath = process.env.ADDONS_SOCKET ?? '/run/porchlight/addons.sock') {
  const ask = (method, path) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, method, path, timeout: 10_000 }, (res) => {
      let text = '';
      res.setEncoding('utf8').on('data', (t) => { text += t; }).on('error', reject).on('end', () => (res.statusCode < 400 ? resolve(JSON.parse(text)) : reject(new Error(`The helper answered ${res.statusCode}`))));
    });
    req.on('timeout', () => req.destroy(new Error('The helper took too long')));
    req.on('error', reject).end();
  });
  const list = async () => { try { return { helper: true, addons: await ask('GET', '/') }; } catch { return { helper: false, addons: [] }; } };
  const silent = () => { throw new UserError('Porchlight’s helper isn’t answering. Start Porchlight again, then try once more.', 'offline'); };
  return {
    list,
    async act({ id, action }) {
      try { await ask('POST', `/${encodeURIComponent(id)}/${encodeURIComponent(action)}`); } catch { silent(); }
    },
    /** How an update of Porchlight itself is going: { step, problem, kept }, or null without a helper that can do it. */
    async updating() { try { return await ask('GET', '/porchlight'); } catch { return null; } },
    async update() { try { await ask('POST', '/porchlight/update'); } catch { silent(); } },
    /** Where an installed add-on can be reached, or ''. */
    async url(id) { const a = (await list()).addons.find((x) => x.id === id); return a?.state === 'running' ? a.url : ''; },
  };
}
