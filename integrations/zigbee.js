/*
Zigbee2MQTT
Version 1.0.1

For Zigbee bulbs, sensors, locks, blinds and thermostats, through a Zigbee2MQTT hub you already run.

## How to connect
1. Pair your Zigbee devices in Zigbee2MQTT first.
2. Type the address of your MQTT server. It’s in the settings of Zigbee2MQTT, under MQTT.
3. Type its user name and password if it needs them.
4. Leave the main topic empty, unless you changed it in Zigbee2MQTT.
5. Choose Connect. All devices appear by themselves.

## Good to know
- Rename devices in Zigbee2MQTT before connecting, so they arrive here with good names.
- This isn’t for a Zigbee USB stick alone. If you have an SMLIGHT SLZB-07, add that one instead: it doesn’t need Zigbee2MQTT.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.1 (2026-12-24): Points to the SMLIGHT integration for a USB stick.
- 1.0.0 (2026-12-23): First version.
*/
import mqtt from 'mqtt';
import { randomUUID } from 'node:crypto';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { describe } from '../server/lib/zigbee.js';

const open = (c, extra) => mqtt.connect({ protocol: 'mqtt', host: c.host, port: Number(c.port) || 1883, username: c.username || undefined, password: c.password || undefined, connectTimeout: 6000, reconnectPeriod: 5000, clientId: `porchlight_${randomUUID().slice(0, 8)}`, ...extra });
const loginRefused = (e) => [4, 5, 134, 135].includes(e.code);

export default {
  type: 'zigbee', name: 'Zigbee (Zigbee2MQTT)', category: 'hubs', ports: [1883],
  blurb: 'Zigbee bulbs, sensors, locks, blinds and thermostats, through a Zigbee2MQTT hub.',
  note: 'This one is for people who already run Zigbee2MQTT.',
  fields: [
    { key: 'host', label: 'MQTT server address', type: 'address', required: true },
    { key: 'username', label: 'User name', type: 'text', help: 'Leave empty if your MQTT server doesn’t need one.' },
    { key: 'password', label: 'Password', type: 'password' },
    { key: 'base', label: 'Main topic', type: 'text', placeholder: 'zigbee2mqtt', help: 'Leave this alone unless you changed it in Zigbee2MQTT.' },
  ],

  probe({ host, port }) {
    return new Promise((resolve) => {
      const c = open({ host, port }, { connectTimeout: 2500, reconnectPeriod: 0 });
      const done = (v) => { clearTimeout(timer); c.end(true); resolve(v); };
      const timer = setTimeout(() => done(null), 3000);
      const found = { uid: `mqtt-${host}`, name: 'Zigbee hub (MQTT)', config: { host } };
      c.on('connect', () => done(found));
      c.on('error', (e) => done(loginRefused(e) ? { ...found, ask: ['username', 'password'] } : null));
    });
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, username: input.username || undefined, password: input.password || undefined, base: (input.base || 'zigbee2mqtt').replace(/[/#+\s]+$/g, '') };
    await new Promise((resolve, reject) => {
      const c = open(config);
      const end = (error) => { clearTimeout(timer); c.end(true); if (error) reject(error); else resolve(); };
      const unreachable = "Couldn't reach an MQTT server at that address.";
      const timer = setTimeout(() => end(new UserError(c.connected ? `Connected, but Zigbee2MQTT isn't sending anything under "${config.base}". Check that it's running.` : unreachable)), 7000);
      c.on('connect', () => c.subscribe(`${config.base}/bridge/devices`));
      c.on('message', () => end());
      c.on('error', (e) => end(loginRefused(e) ? new UserError("That user name or password didn't work.", 'password') : new UserError(unreachable)));
    });
    return { uid: `mqtt-${config.host}`, name: 'Zigbee hub', config };
  },

  connect(ctx) {
    const { config } = ctx;
    const root = `${config.base}/`;
    const parts = new Map(); // friendly name -> described devices
    const last = new Map(); // friendly name -> latest report
    const alive = new Map(); // friendly name -> online or not
    const client = open(config);
    const apply = (name) => {
      for (const p of parts.get(name) ?? []) {
        if (last.has(name)) ctx.setState(p.device.nativeId, p.read(last.get(name)));
        if (alive.has(name)) ctx.setOnline(p.device.nativeId, alive.get(name));
      }
    };
    client.on('connect', () => { client.subscribe(`${root}#`); ctx.ok(); });
    client.on('error', (e) => ctx.fail(e));
    client.on('close', () => ctx.fail(new Error('MQTT connection closed')));
    client.on('message', (topic, raw) => {
      const name = topic.slice(root.length);
      let data;
      try { data = JSON.parse(raw); } catch { data = String(raw); }
      if (name === 'bridge/devices' && Array.isArray(data)) {
        parts.clear();
        for (const z of data) if (z.type !== 'Coordinator' && !z.disabled) parts.set(z.friendly_name, describe(z));
        ctx.setDevices([...parts.values()].flat().map((p) => p.device));
        for (const n of parts.keys()) apply(n);
      } else if (name.endsWith('/availability')) {
        const who = name.slice(0, -'/availability'.length);
        alive.set(who, (data?.state ?? data) === 'online');
        apply(who);
      } else if (!name.startsWith('bridge/') && data && typeof data === 'object' && !/\/(set|get)(\/|$)/.test(name)) {
        last.set(name, { ...last.get(name), ...data });
        apply(name);
      }
    });
    return {
      async command(id, set) {
        for (const [name, list] of parts) {
          const part = list.find((p) => p.device.nativeId === id);
          if (part) return void await client.publishAsync(`${root}${name}/set`, JSON.stringify(part.write(set)));
        }
        throw new Error('Unknown Zigbee device');
      },
      close: () => client.endAsync(true),
    };
  },
};
