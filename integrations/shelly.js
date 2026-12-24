/*
Shelly
Version 1.0.0

For Shelly relays, plugs, dimmers and blind controllers.

## How to connect
1. Put the Shelly on your Wi-Fi with the Shelly app.
2. Choose it if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
3. Type the password only if you set one for the device itself. Most people haven’t.
4. Choose Connect.

## Good to know
- No Shelly cloud account is needed. The app talks to the device directly.
- Battery-powered Shelly sensors sleep most of the time, so they don’t work here.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.0 (2026-12-23): First version.
*/
import { createHash, randomBytes } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const at = (c) => `http://${c.host}${c.port ? `:${c.port}` : ''}`;
const sha = (s) => createHash('sha256').update(s).digest('hex');

/** Older Shellys use plain passwords, newer ones a challenge. Try without first, then answer whichever is asked. */
async function call(config, path) {
  const url = at(config) + path;
  try {
    return await getJson(url);
  } catch (e) {
    if (e.status !== 401) throw e;
    if (!config.password) throw new UserError('This Shelly has a password. Add it to connect.', 'password');
    const challenge = e.headers['www-authenticate'] ?? '';
    let auth;
    if (/^digest/i.test(challenge)) {
      const part = (k) => new RegExp(`${k}="?([^",]+)"?`).exec(challenge)?.[1];
      const [realm, nonce] = [part('realm'), part('nonce')];
      const cnonce = randomBytes(8).toString('hex');
      const answer = sha(`${sha(`admin:${realm}:${config.password}`)}:${nonce}:00000001:${cnonce}:auth:${sha(`GET:${path}`)}`);
      auth = `Digest username="admin", realm="${realm}", nonce="${nonce}", uri="${path}", algorithm=SHA-256, qop=auth, nc=00000001, cnonce="${cnonce}", response="${answer}"`;
    } else auth = `Basic ${Buffer.from(`${config.username || 'admin'}:${config.password}`).toString('base64')}`;
    try {
      return await getJson(url, { headers: { Authorization: auth } });
    } catch (again) {
      throw again.status === 401 ? new UserError("That password didn't work for this Shelly.", 'password') : again;
    }
  }
}

function readGen1(status, settings) {
  const out = [];
  const label = (part, n, many) => part?.name || (many ? `${settings.name || 'Shelly'} ${n + 1}` : settings.name || 'Shelly');
  if (status.rollers?.length && settings.mode !== 'relay') {
    status.rollers.forEach((r, n) => out.push([{ nativeId: `roller-${n}`, name: label(settings.rollers?.[n], n, status.rollers.length > 1), kind: 'cover', caps: r.positioning ? ['position', 'coverMove'] : ['coverMove'] }, { position: r.positioning ? r.current_pos : undefined }]));
  } else {
    status.relays?.forEach((r, n) => out.push([{ nativeId: `relay-${n}`, name: label(settings.relays?.[n], n, status.relays.length > 1), kind: 'switch', caps: ['on'] }, { on: r.ison, power: status.meters?.[n]?.power }]));
  }
  status.lights?.forEach((l, n) => out.push([{ nativeId: `light-${n}`, name: label(settings.lights?.[n], n, status.lights.length > 1), kind: 'light', caps: ['on', 'brightness'] }, { on: l.ison, brightness: l.brightness || undefined }]));
  return out;
}

function readGen2(status, config) {
  const out = [];
  const main = config.sys?.device?.name;
  const parts = Object.keys(status).filter((k) => /^(switch|light|cover):/.test(k));
  for (const [key, s] of Object.entries(status)) {
    const [type, n] = key.split(':');
    const name = config[key]?.name || (main && parts.length > 1 ? `${main} ${Number(n) + 1}` : main) || 'Shelly';
    if (type === 'switch') out.push([{ nativeId: key, name, kind: 'switch', caps: ['on'] }, { on: s.output, power: s.apower }]);
    if (type === 'light') out.push([{ nativeId: key, name, kind: 'light', caps: ['on', 'brightness'] }, { on: s.output, brightness: s.brightness || undefined }]);
    if (type === 'cover') out.push([{ nativeId: key, name, kind: 'cover', caps: s.pos_control ? ['position', 'coverMove'] : ['coverMove'] }, { position: s.current_pos ?? undefined }]);
    if (type === 'temperature' && typeof s.tC === 'number') out.push([{ nativeId: key, name: config[key]?.name || `${main || 'Shelly'} temperature`, kind: 'sensor', caps: [] }, { temperature: s.tC, humidity: status[`humidity:${n}`]?.rh }]);
  }
  return out;
}

export default {
  type: 'shelly', name: 'Shelly', category: 'switches', ports: [80],
  blurb: 'Smart relays, plugs, dimmers and blind controllers.',
  fields: [
    { key: 'host', label: 'Shelly address', type: 'address', required: true },
    { key: 'password', label: 'Password', type: 'password', help: 'Only if you set one in the Shelly app. Most people haven’t.' },
  ],

  async probe({ host, port }) {
    const info = await getJson(`${at({ host, port })}/shelly`, { timeout: 2500 });
    if (!info.mac || !(info.type || info.gen)) return null;
    return { uid: info.mac, name: info.name || `Shelly ${info.app ?? info.type}`, config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, password: input.password || undefined };
    const info = await getJson(`${at(config)}/shelly`).catch(() => null);
    if (!info?.mac) throw new UserError('There is no Shelly at that address.');
    config.gen = info.gen ?? 1;
    await call(config, config.gen > 1 ? '/rpc/Shelly.GetStatus' : '/status'); // proves the password
    return { uid: info.mac, name: info.name || `Shelly ${info.app ?? info.type}`, config };
  },

  connect(ctx) {
    const { config } = ctx;
    let names; // names rarely change, so only read them once a minute
    let namesAt = 0;
    const poll = poller(ctx, async () => {
      if (Date.now() - namesAt > 60_000) { names = await call(config, config.gen > 1 ? '/rpc/Shelly.GetConfig' : '/settings'); namesAt = Date.now(); }
      const found = config.gen > 1 ? readGen2(await call(config, '/rpc/Shelly.GetStatus'), names) : readGen1(await call(config, '/status'), names);
      ctx.setDevices(found.map(([d]) => ({ ...d, model: 'Shelly' })));
      for (const [d, state] of found) ctx.setState(d.nativeId, state);
    });
    return {
      async command(nativeId, set) {
        const [part, id] = nativeId.split(/[-:]/);
        const go = (path) => call(config, path);
        if (config.gen > 1) {
          if (part === 'switch') await go(`/rpc/Switch.Set?id=${id}&on=${set.on}`);
          if (part === 'light') await go(`/rpc/Light.Set?id=${id}&on=${set.on}${set.brightness ? `&brightness=${set.brightness}` : ''}`);
          if (part === 'cover') await go('position' in set ? `/rpc/Cover.GoToPosition?id=${id}&pos=${set.position}` : `/rpc/Cover.${{ open: 'Open', close: 'Close', stop: 'Stop' }[set.move]}?id=${id}`);
        } else {
          if (part === 'relay') await go(`/relay/${id}?turn=${set.on ? 'on' : 'off'}`);
          if (part === 'light') await go(`/light/${id}?turn=${set.on ? 'on' : 'off'}${set.brightness ? `&brightness=${set.brightness}` : ''}`);
          if (part === 'roller') await go('position' in set ? `/roller/${id}?go=to_pos&roller_pos=${set.position}` : `/roller/${id}?go=${set.move}`);
        }
        poll.soon();
      },
      close: poll.close,
    };
  },
};
