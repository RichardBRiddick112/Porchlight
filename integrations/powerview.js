/*
Hunter Douglas PowerView
Version 1.0.0

For Hunter Douglas and Luxaflex shades with a PowerView hub or gateway, generations 2 and 3. The app talks to it directly.

## How to connect
1. Set your shades up in the PowerView app first.
2. Find the hub’s address in your router’s list of devices.
3. Type the address here and choose Connect. All your shades come along, with their names and rooms.

## Good to know
- A shade that moves at the top and at the bottom shows as two.
- Shades that tilt get “Tilt open” and “Tilt closed” buttons.
- PowerView shades report where they are when the hub asks them, which it does now and then to save their batteries. After the remote control was used, it can take a while before the right position shows here.
- The first generation of the hub works too, except for Stop.
- This was tested against simulated hubs, not real ones.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const FULL = 65535;
const TILTS = new Set([18, 23, 38, 39, 40, 43, 44, 51, 54, 55, 56, 62, 66, 72, 81]);
const ONLY_TILT = new Set([39, 40, 66]);
const FROM_TOP = new Set([7]);
const BOTH_ENDS = new Set([8, 9, 33, 47]);
const FRONT_BACK = new Set([38, 65, 79, 81, 95]); // a sheer and a dark one on the same roller
const plain = (s) => { try { return Buffer.from(s ?? '', 'base64').toString('utf8'); } catch { return ''; } };
const base = ({ host, port }) => `http://${host}${port ? `:${port}` : ''}`;

/** Both kinds of hub, in the same words: positions from 0 to 100. */
const older = {
  async about(c) { const { userData: u } = await getJson(`${base(c)}/api/userdata`); return { uid: u.serialNumber ?? '', name: plain(u.hubName) || 'PowerView' }; },
  async read(c) {
    const { roomData = [] } = await getJson(`${base(c)}/api/rooms`);
    const { shadeData = [] } = await getJson(`${base(c)}/api/shades`);
    return shadeData.map((s) => {
      const p = s.positions ?? {};
      const at = Object.fromEntries([[p.posKind1, p.position1], [p.posKind2, p.position2]].map(([k, v]) => [{ 1: 'primary', 2: 'secondary', 3: 'tilt' }[k], Math.round(((v ?? 0) / FULL) * 100)]));
      return { id: s.id, type: s.type, name: plain(s.name) || 'Shade', room: plain(roomData.find((r) => r.id === s.roomId)?.name), at };
    });
  },
  move(c, s, at) {
    const list = Object.entries(at).slice(0, 2);
    const positions = Object.fromEntries(list.flatMap(([k, v], i) => [[`posKind${i + 1}`, { primary: 1, secondary: 2, tilt: 3 }[k]], [`position${i + 1}`, Math.floor((v / 100) * FULL)]]));
    return getJson(`${base(c)}/api/shades/${s.id}`, { method: 'PUT', body: { shade: { id: s.id, positions } } });
  },
  stop: (c, s) => getJson(`${base(c)}/api/shades/${s.id}`, { method: 'PUT', body: { shade: { motion: 'stop' } } }),
};
const newer = {
  async about(c) { const { config: g } = await getJson(`${base(c)}/gateway`); return { uid: g.serialNumber ?? '', name: g.hubName || 'PowerView' }; },
  async read(c) {
    const rooms = await getJson(`${base(c)}/home/rooms`);
    return (await getJson(`${base(c)}/home/shades`)).map((s) => ({ id: s.id, type: s.type, name: s.ptName || plain(s.name) || 'Shade', room: rooms.find((r) => r.id === s.roomId)?.ptName, at: Object.fromEntries(['primary', 'secondary', 'tilt'].filter((k) => typeof s.positions?.[k] === 'number').map((k) => [k, Math.round(s.positions[k] * 100)])) }));
  },
  move: (c, s, at) => getJson(`${base(c)}/home/shades/positions?ids=${s.id}`, { method: 'PUT', body: { positions: Object.fromEntries(Object.entries(at).map(([k, v]) => [k, Math.round(v) / 100])) } }),
  stop: (c, s) => getJson(`${base(c)}/home/shades/stop?ids=${s.id}`, { method: 'PUT' }),
};

export default {
  type: 'powerview', name: 'Hunter Douglas PowerView', category: 'other',
  blurb: 'Hunter Douglas and Luxaflex shades and blinds with a PowerView hub.',
  fields: [{ key: 'host', label: 'Hub address', type: 'address', required: true }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    for (const [generation, way] of [[3, newer], [2, older]]) {
      try { return { ...await way.about(config), config: { ...config, generation } }; } catch { /* the other kind, or none */ }
    }
    throw new UserError('No PowerView hub answered there. Check the address, and that your shades work in the PowerView app.');
  },

  connect(ctx) {
    const { config } = ctx;
    const way = config.generation === 3 ? newer : older;
    let shades = [];
    const parts = (s) => (BOTH_ENDS.has(s.type) ? [['', 'primary', ' bottom'], ['-2', 'secondary', ' top']] : FRONT_BACK.has(s.type) ? [['', 'primary', ' front'], ['-2', 'secondary', ' back']] : ONLY_TILT.has(s.type) ? [['', 'tilt', '']] : [['', 'primary', '']]);
    // A shade that comes down from the top counts the other way around.
    const turned = (s, kind, v) => (FROM_TOP.has(s.type) || (BOTH_ENDS.has(s.type) && kind === 'secondary') ? 100 - v : v);
    const poll = poller(ctx, async () => {
      shades = await way.read(config);
      ctx.setDevices(shades.flatMap((s) => parts(s).map(([end, kind, word]) => ({ nativeId: `${s.id}${end}`, name: s.name + word, kind: 'cover', model: 'PowerView', roomHint: s.room, caps: ['position', 'coverMove'], meta: TILTS.has(s.type) && kind === 'primary' ? { extraKeys: [{ id: 'tilt:100', name: 'Tilt open' }, { id: 'tilt:0', name: 'Tilt closed' }] } : {} }))));
      // While it's tilted, it's down.
      for (const s of shades) for (const [end, kind] of parts(s)) ctx.setState(`${s.id}${end}`, { position: turned(s, kind, s.at[kind] ?? 0) });
    }, { every: 30_000 });
    return {
      async command(id, set) {
        const s = shades.find((x) => id === String(x.id) || id === `${x.id}-2`);
        if (!s) throw new Error('Not found yet');
        const [, kind] = parts(s).find(([end]) => id === `${s.id}${end}`);
        if (set.move === 'stop') {
          try { await way.stop(config, s); } catch (e) { if (e.status) throw new UserError('This hub can’t stop a shade on its way.'); throw e; }
        } else if (set.key?.startsWith('tilt:')) await way.move(config, s, { tilt: Number(set.key.slice(5)) });
        else {
          const at = { [kind]: turned(s, kind, set.move ? (set.move === 'open' ? 100 : 0) : set.position) };
          if (BOTH_ENDS.has(s.type)) { // the two ends may not pass each other
            const other = kind === 'primary' ? 'secondary' : 'primary';
            at[other] = Math.min(s.at[other] ?? 0, 100 - at[kind]);
          }
          await way.move(config, s, at);
          Object.assign(s.at, at);
        }
        poll.soon(8000);
      },
      close: poll.close,
    };
  },
};
