// Pretend shared equipment for the preview: a receiver with zones, a RadioRA 2 lighting system and an infrared adapter.
import { plan, remoteDevice } from '../../server/core/remote.js';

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
        if (['movie', 'music'].includes(key)) ctx.setState(id, { soundMode: key === 'movie' ? 'Movie' : 'Music' });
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
  fixed: [{ nativeId: 'main', name: 'AV receiver', kind: 'receiver', roomHint: 'Living room', caps, meta: { maxVolume: 80, sources, extraKeys, rawHelp }, model: 'Main zone', state: { on: false, volume: 32, muted: false, source: 'tv', soundMode: 'Movie' } }],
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

const CODE = 'sendir,1:1,1,38000,1,1,342,171,21,21,21,64,21,21,21,64,21,1500';
export const cableBox = (roomId) => ({ id: 'cable', name: 'Cable box', kind: 'box', roomId, link: 'ir', output: '1:1', repeat: 1, buttons: ['on', 'off', 'up', 'down', 'left', 'right', 'select', 'back', 'channelUp', 'channelDown', ...Array.from({ length: 10 }, (_, n) => `digit${n}`)].map((id) => ({ id, code: CODE })).concat({ id: 'extra-guide', name: 'Guide', code: CODE }) });
export function adapter(ctx) {
  const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });
  const known = new Set();
  const show = () => { ctx.setDevices(ctx.parts.map(remoteDevice)); for (const p of ctx.parts) if (!known.has(p.id)) { known.add(p.id); ctx.setState(p.id, { on: false }); } };
  show();
  ctx.ok();
  return {
    async command(id, set, device) { if (ctx.parts.find((p) => p.id === id).link === 'relay') { if ('on' in set) ctx.setState(id, { on: set.on }); return; } ctx.setState(id, plan(ctx.parts.find((p) => p.id === id), set, device.state).next); },
    refresh: show,
    async outputs() { return [1, 2, 3].map((n) => ({ id: `1:${n}`, link: 'ir', name: `IR output ${n}` })).concat({ id: '2:1', link: 'serial', name: 'Serial port 1' }, [1, 2, 3].map((n) => ({ id: `3:${n}`, link: 'relay', name: `Relay ${n}` }))); },
    async send() { await pause(400); },
    async learn() { await pause(2500); return CODE; },
    close() {},
  };
}
