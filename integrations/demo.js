/*
Demo home
Version 1.6.0

A pretend home, for trying the app out before connecting anything real.

## How to connect
1. Choose Connect. There’s nothing to fill in.

## Good to know
- Nothing here controls a real device.
- Remove it in Settings, Devices, under “By connection”.

## Version history
- 1.6.0 (2026-12-27): Added a robot vacuum.
- 1.5.0 (2026-12-26): The receiver tells which sound mode is on.
- 1.4.0 (2026-12-26): The TVs have rewind, fast forward and more buttons.
- 1.3.0 (2026-12-24): The kitchen speaker has favorites, and plays together with other rooms.
- 1.2.0 (2026-12-24): The thermostat in the hallway has two temperatures in Auto, comfort settings and a fan.
- 1.1.0 (2026-12-24): Added a garage door.
- 1.0.0 (2026-12-23): First version.
*/
const APPS = [{ id: 'hdmi1', name: 'HDMI 1' }, { id: 'hdmi2', name: 'HDMI 2' }, { id: 'netflix', name: 'Netflix' }, { id: 'youtube', name: 'YouTube' }, { id: 'prime', name: 'Prime Video' }];
const TV_KEYS = [{ id: 'rewind', name: 'Rewind' }, { id: 'fastForward', name: 'Fast forward' }, { id: 'guide', name: 'Guide' }, { id: 'menu', name: 'Menu' }, { id: 'info', name: 'Info' }, { id: 'exit', name: 'Exit' }, { id: 'captions', name: 'Captions' }, { id: 'sleep', name: 'Sleep timer' }, { id: 'picture', name: 'Picture mode' }, { id: 'channels', name: 'Channel list' }, ...['Red', 'Green', 'Yellow', 'Blue'].map((name) => ({ id: name.toLowerCase(), name })), ...Array.from({ length: 10 }, (_, n) => ({ id: `digit${n}`, name: `Number ${n}` })), { id: 'dash', name: 'Dash' }, { id: 'enter', name: 'Enter' }];
const FAVORITES = [{ id: 'coffee', name: 'Morning coffee playlist' }, { id: 'jazz', name: 'Jazz radio' }, { id: 'dinner', name: 'Dinner party' }];
const COMFORT = [['comfort:home', 'Home', 'Comfort'], ['comfort:sleep', 'Sleep', 'Comfort'], ['comfort:away', 'Away', 'Comfort'], ['fan:auto', 'Automatic', 'Fan'], ['fan:on', 'On', 'Fan'], ['resume', 'Back to the schedule']].map(([id, name, group]) => ({ id, name, group }));
const whites = { ctRange: [2200, 6500] };
const DEVICES = [
  { id: 'ceiling', name: 'Ceiling light', kind: 'light', room: 'Living room', caps: ['on', 'brightness', 'ct'], meta: whites, state: { on: true, brightness: 80, ct: 2900, colorMode: 'white' } },
  { id: 'corner', name: 'Corner lamp', kind: 'light', room: 'Living room', caps: ['on', 'brightness', 'color', 'ct'], meta: whites, state: { on: true, brightness: 45, color: { h: 28, s: 70 }, ct: 2700, colorMode: 'color' } },
  { id: 'tv', name: 'Living room TV', kind: 'tv', room: 'Living room', caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys'], meta: { sources: APPS, extraKeys: TV_KEYS }, state: { on: true, volume: 24, muted: false, playback: 'playing', source: 'netflix' } },
  { id: 'receiver', name: 'AV receiver', kind: 'receiver', room: 'Living room', caps: ['on', 'volume', 'mute', 'source', 'raw'], meta: { maxVolume: 80, sources: [['apple', 'Apple TV'], ['game', 'PlayStation'], ['disc', 'Blu-ray'], ['tv', 'TV audio']].map(([id, name]) => ({ id, name })), extraKeys: [['movie', 'Sound mode: Movie'], ['music', 'Sound mode: Music'], ['night', 'Night mode']].map(([id, name]) => ({ id, name })), rawHelp: 'A code from your receiver’s manual. The demo accepts anything.' }, state: { on: false, volume: 32, muted: false, source: 'tv', soundMode: 'Movie' } },
  { id: 'appletv', name: 'Apple TV', kind: 'media', room: 'Living room', caps: ['on', 'source', 'keys'], meta: { box: true, toggle: true, sources: [['tvapp', 'TV'], ['netflix', 'Netflix'], ['music', 'Music'], ['photos', 'Photos']].map(([id, name]) => ({ id, name })), extraKeys: [['playPause', 'Play or pause'], ['next', 'Next'], ['previous', 'Previous'], ['skipForward', 'Skip ahead 10 seconds'], ['skipBack', 'Skip back 10 seconds'], ['guide', 'TV guide'], ['controlCenter', 'Control Center'], ['screensaver', 'Screen saver']].map(([id, name]) => ({ id, name })) }, state: { on: false } },
  { id: 'fan', name: 'Ceiling fan', kind: 'fan', room: 'Living room', caps: ['on', 'speed'], meta: { speeds: 4 }, state: { on: false, speed: 50 } },
  { id: 'blinds', name: 'Window blinds', kind: 'cover', room: 'Living room', caps: ['position', 'coverMove'], state: { position: 60 } },
  { id: 'counter', name: 'Counter lights', kind: 'light', room: 'Kitchen', caps: ['on', 'brightness'], state: { on: true, brightness: 100 } },
  { id: 'coffee', name: 'Coffee maker', kind: 'switch', room: 'Kitchen', caps: ['on'], state: { on: false, power: 0 } },
  { id: 'speaker', name: 'Kitchen speaker', kind: 'media', room: 'Kitchen', caps: ['playback', 'skip', 'volume', 'mute', 'source', 'group'], meta: { music: true, sources: FAVORITES, partners: [{ id: 'dining', name: 'Dining room' }, { id: 'patio', name: 'Patio' }] }, state: { playback: 'playing', volume: 30, muted: false, source: 'coffee', with: [], title: 'Morning Coffee', artist: 'The Demo Band' } },
  { id: 'kitchentv', name: 'Kitchen TV', kind: 'tv', room: 'Kitchen', caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys'], meta: { sources: APPS, extraKeys: TV_KEYS }, state: { on: false, volume: 18, muted: false, playback: 'paused', source: 'hdmi1' } },
  { id: 'leak', name: 'Under the sink', kind: 'sensor', room: 'Kitchen', caps: [], state: { leak: false, battery: 88 } },
  { id: 'bedside', name: 'Bedside lamp', kind: 'light', room: 'Bedroom', caps: ['on', 'brightness', 'ct'], meta: { ctRange: [2200, 5000] }, state: { on: false, brightness: 30, ct: 2400, colorMode: 'white' } },
  { id: 'bedfan', name: 'Bedroom fan', kind: 'fan', room: 'Bedroom', caps: ['on', 'speed'], meta: { speeds: 3 }, state: { on: true, speed: 33 } },
  { id: 'bedfanlight', name: 'Bedroom fan light', kind: 'light', room: 'Bedroom', caps: ['on', 'brightness'], state: { on: false, brightness: 60 } },
  { id: 'bedtv', name: 'Bedroom TV', kind: 'tv', room: 'Bedroom', caps: ['on', 'volume', 'mute', 'playback', 'source', 'keys'], meta: { sources: APPS, extraKeys: TV_KEYS }, state: { on: false, volume: 18, muted: false, playback: 'paused', source: 'hdmi1' } },
  { id: 'bedappletv', name: 'Bedroom Apple TV', kind: 'media', room: 'Bedroom', caps: ['on', 'source', 'keys'], meta: { box: true, toggle: true, sources: [['tvapp', 'TV'], ['netflix', 'Netflix'], ['music', 'Music'], ['photos', 'Photos']].map(([id, name]) => ({ id, name })), extraKeys: [['playPause', 'Play or pause'], ['next', 'Next'], ['previous', 'Previous'], ['skipForward', 'Skip ahead 10 seconds'], ['skipBack', 'Skip back 10 seconds'], ['guide', 'TV guide'], ['controlCenter', 'Control Center'], ['screensaver', 'Screen saver']].map(([id, name]) => ({ id, name })) }, state: { on: false } },
  { id: 'climate', name: 'Thermostat', kind: 'climate', room: 'Hallway', caps: ['target', 'range', 'mode'], meta: { min: 7, max: 30, modes: ['off', 'heat', 'cool', 'auto'], extraKeys: COMFORT }, state: { target: 21, heatTo: 20, coolTo: 24, temperature: 20.4, mode: 'heat', active: ['comfort:home', 'fan:auto'] } },
  { id: 'bedclimate', name: 'Bedroom thermostat', kind: 'climate', room: 'Bedroom', caps: ['target', 'mode'], meta: { min: 7, max: 30, modes: ['off', 'heat', 'cool', 'auto'] }, state: { target: 19, temperature: 18.6, mode: 'heat' } },
  { id: 'garage', name: 'Garage door', kind: 'cover', room: 'Garage', caps: ['coverMove'], meta: { garage: true }, state: { position: 0 } },
  { id: 'door', name: 'Front door', kind: 'sensor', room: 'Hallway', caps: [], state: { contact: true, battery: 91 } },
  { id: 'lock', name: 'Front door lock', kind: 'lock', room: 'Hallway', caps: ['locked'], state: { locked: true, battery: 74 } },
  { id: 'vacuum', name: 'Robot vacuum', kind: 'vacuum', room: 'Hallway', caps: ['clean'], meta: { extraKeys: [['room:kitchen', 'Kitchen', 'Clean one room'], ['room:living', 'Living room', 'Clean one room'], ['suction:quiet', 'Quiet', 'Suction'], ['suction:standard', 'Standard', 'Suction'], ['suction:max', 'Max', 'Suction'], ['find', 'Find it']].map(([id, name, group]) => ({ id, name, group })) }, state: { cleaning: 'docked', battery: 96, active: ['suction:standard'] } },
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
      return t;
    };
    let door = null;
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
      async command(id, { key, raw, playback, source, move, clean, ...rest }) {
        if (clean) set(id, { cleaning: { start: 'cleaning', pause: 'paused', dock: 'docked' }[clean], active: state[id].active.filter((k) => !k.startsWith('room')) });
        if (id === 'vacuum' && key?.includes(':')) set(id, { active: [...state[id].active.filter((k) => !k.startsWith(key.split(':')[0])), key], ...(key.startsWith('room') && { cleaning: 'cleaning' }) });
        if (playback === 'next' || playback === 'previous') set(id, { title: state[id].title === 'Morning Coffee' ? 'Sunday Slow' : 'Morning Coffee', playback: 'playing' });
        else if (playback) set(id, { playback: playback === 'play' ? 'playing' : 'paused' });
        if (source && id === 'speaker') set(id, { source, playback: 'playing', title: FAVORITES.find((f) => f.id === source).name, artist: 'The Demo Band' }); else if (source) set(id, { source, on: true });
        // A garage door takes a while, and can be stopped on the way.
        if (id === 'garage' && move) { clearTimeout(door); if (move === 'stop') set(id, { position: 50 }); else door = later(5000, () => set(id, { position: move === 'open' ? 100 : 0 })); } else if (move && move !== 'stop') set(id, { position: move === 'open' ? 100 : 0 });
        if (key === 'volumeUp' || key === 'volumeDown') set(id, { volume: Math.max(0, Math.min(100, state[id].volume + (key === 'volumeUp' ? 2 : -2))) });
        if (id === 'receiver' && ['movie', 'music'].includes(key)) set(id, { soundMode: key === 'movie' ? 'Movie' : 'Music' });
        if (key === 'mute') set(id, { muted: !state[id].muted });
        if (id === 'climate' && key) {
          const [group] = key.split(':');
          if (key === 'resume') set(id, { active: ['comfort:home', 'fan:auto'] }); else set(id, { active: [...state[id].active.filter((k) => !k.startsWith(group)), key] });
        }
        set(id, rest);
        if (id === 'coffee' && 'on' in rest) set(id, { power: rest.on ? 900 : 0 });
      },
      close() { for (const t of timers) clearTimeout(t); },
    };
  },
};
