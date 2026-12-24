// Pretend shared equipment for the preview: a receiver with zones and a RadioRA 2 lighting system.
/** @param made turns a part into a device, @param all every part it could have, @param fixed devices that are always there */
function pretend({ made, all, fixed = [] }) {
  return (ctx) => {
    const show = () => {
      const devices = [...fixed, ...ctx.parts.map((p) => ({ nativeId: p.id, name: p.name, ...made(p) }))];
      ctx.setDevices(devices);
      for (const d of devices) if (!known.has(d.nativeId)) { known.add(d.nativeId); ctx.setState(d.nativeId, { ...d.state }); }
    };
    const known = new Set();
    show();
    ctx.ok();
    return {
      async command(id, { key, raw, move, ...rest }) {
        if (move && move !== 'stop') ctx.setState(id, { position: move === 'open' ? 100 : 0 });
        ctx.setState(id, rest);
      },
      refresh: show,
      async find() { await new Promise((r) => { setTimeout(r, 900); }); return all; },
      close() {},
    };
  };
}

const caps = ['on', 'volume', 'mute', 'source', 'raw'];
const sources = [['apple', 'Apple TV'], ['game', 'PlayStation'], ['disc', 'Blu-ray'], ['tv', 'TV audio']].map(([id, name]) => ({ id, name }));
const rawHelp = 'A code from your receiver’s manual. The preview accepts anything.';
const extraKeys = [['movie', 'Sound mode: Movie'], ['music', 'Sound mode: Music'], ['night', 'Night mode']].map(([id, name]) => ({ id, name }));
export const receiver = pretend({
  fixed: [{ nativeId: 'main', name: 'AV receiver', kind: 'receiver', roomHint: 'Living room', caps, meta: { maxVolume: 80, sources, extraKeys, rawHelp }, model: 'Main zone', state: { on: false, volume: 32, muted: false, source: 'tv' } }],
  made: (p) => ({ kind: 'receiver', caps, meta: { maxVolume: 80, sources, rawHelp }, model: p.id.replace('Z', 'Zone '), state: { on: false, volume: 25, muted: false, source: 'apple' } }),
  all: [2, 3].map((n) => ({ id: `Z${n}`, name: `AV receiver zone ${n}`, about: `Zone ${n}` })),
});

const LOADS = {
  dimmer: { kind: 'light', caps: ['on', 'brightness'], state: { on: false, brightness: 70 } },
  switched: { kind: 'light', caps: ['on'], state: { on: false } },
  outlet: { kind: 'switch', caps: ['on'], state: { on: false } },
  fan: { kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 4 }, state: { on: false } },
  shade: { kind: 'cover', caps: ['position', 'coverMove'], state: { position: 0 } },
  motor: { kind: 'cover', caps: ['coverMove'], state: {} },
};
export const lighting = pretend({
  made: (p) => ({ ...LOADS[p.kind], model: `Lutron, ID ${p.id}` }),
  all: [['4', 'Pendants', 'dimmer', 'Kitchen'], ['5', 'Under-cabinet lights', 'dimmer', 'Kitchen'], ['7', 'Recessed lights', 'dimmer', 'Living room'], ['9', 'Wall sconces', 'dimmer', 'Hallway'], ['12', 'Closet', 'switched', 'Bedroom'], ['13', 'Bedroom shade', 'shade', 'Bedroom'], ['16', 'Garage lights', 'switched', 'Garage'], ['17', 'Workbench', 'dimmer', 'Garage']]
    .map(([id, name, kind, area]) => ({ id, name, kind, area })),
});
