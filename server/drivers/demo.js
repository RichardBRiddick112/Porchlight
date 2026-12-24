// A pretend home, for trying the app out before connecting anything real.
const APPS = [{ id: 'hdmi1', name: 'HDMI 1' }, { id: 'netflix', name: 'Netflix' }, { id: 'youtube', name: 'YouTube' }, { id: 'prime', name: 'Prime Video' }];
const whites = { ctRange: [2200, 6500] };
const DEVICES = [
  { id: 'ceiling', name: 'Ceiling light', kind: 'light', room: 'Living room', caps: ['on', 'brightness', 'ct'], meta: whites, state: { on: true, brightness: 80, ct: 2900, colorMode: 'white' } },
  { id: 'corner', name: 'Corner lamp', kind: 'light', room: 'Living room', caps: ['on', 'brightness', 'color', 'ct'], meta: whites, state: { on: true, brightness: 45, color: { h: 28, s: 70 }, ct: 2700, colorMode: 'color' } },
  { id: 'tv', name: 'Living room TV', kind: 'tv', room: 'Living room', caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys'], meta: { sources: APPS }, state: { on: true, volume: 24, muted: false, playback: 'playing', source: 'netflix' } },
  { id: 'fan', name: 'Ceiling fan', kind: 'fan', room: 'Living room', caps: ['on', 'speed'], meta: { speeds: 4 }, state: { on: false, speed: 50 } },
  { id: 'blinds', name: 'Window blinds', kind: 'cover', room: 'Living room', caps: ['position', 'coverMove'], state: { position: 60 } },
  { id: 'counter', name: 'Counter lights', kind: 'light', room: 'Kitchen', caps: ['on', 'brightness'], state: { on: true, brightness: 100 } },
  { id: 'coffee', name: 'Coffee maker', kind: 'switch', room: 'Kitchen', caps: ['on'], state: { on: false, power: 0 } },
  { id: 'speaker', name: 'Kitchen speaker', kind: 'media', room: 'Kitchen', caps: ['playback', 'skip', 'volume', 'mute'], state: { playback: 'playing', volume: 30, muted: false, title: 'Morning Coffee', artist: 'The Demo Band' } },
  { id: 'leak', name: 'Under the sink', kind: 'sensor', room: 'Kitchen', caps: [], state: { leak: false, battery: 88 } },
  { id: 'bedside', name: 'Bedside lamp', kind: 'light', room: 'Bedroom', caps: ['on', 'brightness', 'ct'], meta: { ctRange: [2200, 5000] }, state: { on: false, brightness: 30, ct: 2400, colorMode: 'white' } },
  { id: 'bedfan', name: 'Bedroom fan', kind: 'fan', room: 'Bedroom', caps: ['on', 'speed'], meta: { speeds: 3 }, state: { on: true, speed: 33 } },
  { id: 'climate', name: 'Thermostat', kind: 'climate', room: 'Hallway', caps: ['target', 'mode'], meta: { min: 7, max: 30, modes: ['off', 'heat', 'cool', 'auto'] }, state: { target: 21, temperature: 20.4, mode: 'heat' } },
  { id: 'door', name: 'Front door', kind: 'sensor', room: 'Hallway', caps: [], state: { contact: true, battery: 91 } },
  { id: 'lock', name: 'Front door lock', kind: 'lock', room: 'Hallway', caps: ['locked'], state: { locked: true, battery: 74 } },
  { id: 'motion', name: 'Hallway motion', kind: 'sensor', room: 'Hallway', caps: [], state: { motion: false, temperature: 20.1, battery: 63 } },
];

export default {
  type: 'demo', name: 'Demo home', category: 'demo',
  blurb: 'Pretend devices for trying things out. Remove it whenever you like.',
  fields: [],
  async setup() { return { uid: 'demo', name: 'Demo home', config: {} }; },

  connect(ctx) {
    const state = Object.fromEntries(DEVICES.map((d) => [d.id, { ...d.state }]));
    const timers = new Set();
    const later = (ms, fn) => {
      const t = setTimeout(() => { timers.delete(t); fn(); }, ms);
      timers.add(t);
    };
    const set = (id, patch) => { Object.assign(state[id], patch); ctx.setState(id, patch); };

    ctx.setDevices(DEVICES.map((d) => ({ nativeId: d.id, name: d.name, kind: d.kind, caps: d.caps, roomHint: d.room, meta: d.meta, model: 'Demo' })));
    for (const [id, s] of Object.entries(state)) ctx.setState(id, s);
    ctx.ok();
    const stroll = () => later(45_000 + Math.random() * 60_000, () => {
      set('motion', { motion: true });
      later(8000, () => set('motion', { motion: false }));
      stroll();
    });
    stroll();

    return {
      async command(id, { key, playback, source, move, ...rest }) {
        if (playback === 'next' || playback === 'previous') set(id, { title: state[id].title === 'Morning Coffee' ? 'Sunday Slow' : 'Morning Coffee', playback: 'playing' });
        else if (playback) set(id, { playback: playback === 'play' ? 'playing' : 'paused' });
        if (source) set(id, { source, on: true });
        if (move && move !== 'stop') set(id, { position: move === 'open' ? 100 : 0 });
        if (key === 'volumeUp' || key === 'volumeDown') set(id, { volume: Math.max(0, Math.min(100, state[id].volume + (key === 'volumeUp' ? 2 : -2))) });
        if (key === 'mute') set(id, { muted: !state[id].muted });
        set(id, rest);
        if (id === 'coffee' && 'on' in rest) set(id, { power: rest.on ? 900 : 0 });
      },
      close() { for (const t of timers) clearTimeout(t); },
    };
  },
};
