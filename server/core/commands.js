// The one vocabulary every device speaks, whatever brand it is.
//
// kinds: light, switch, fan, tv, media, receiver, cover, lock, climate, vacuum, camera, sensor
// caps:  on, brightness, color, ct, speed, volume, mute, playback, skip, source, group, keys, raw, position, coverMove, locked, target, range, mode, clean
// A device can offer more buttons than the usual ones in meta.extraKeys, and take its brand's own codes if it has "raw".
// Temperatures are always stored in Celsius. Percentages are 0-100. Color is { h: 0-360, s: 0-100 }.
import { UserError } from './errors.js';
import { isGarage } from './garage.js';

export const KEYS = ['up', 'down', 'left', 'right', 'select', 'back', 'home', 'volumeUp', 'volumeDown', 'mute', 'channelUp', 'channelDown'];
const PLAYBACK = ['play', 'pause', 'next', 'previous'];

const clamp = (value, min, max, what) => {
  const n = Number(value);
  if (value === null || value === '' || !Number.isFinite(n)) throw new UserError(`That isn't a valid ${what}.`);
  return Math.min(max, Math.max(min, n));
};

/** Checks a requested change against what the device can do and returns a clean copy. */
export function cleanCommand(device, patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new UserError('Nothing to change.');
  const { caps, meta = {} } = device;
  const need = (...any) => {
    if (!any.some((c) => caps.includes(c))) throw new UserError(`${device.name} can't do that.`);
  };
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    switch (key) {
      case 'on': need('on'); out.on = Boolean(value); break;
      case 'brightness': need('brightness'); out.brightness = Math.round(clamp(value, 1, 100, 'brightness')); break;
      case 'color':
        need('color');
        out.color = { h: Math.round(clamp(value?.h, 0, 360, 'color')) % 360, s: Math.round(clamp(value?.s, 0, 100, 'color')) };
        break;
      case 'ct': {
        need('ct');
        const [min, max] = meta.ctRange ?? [2200, 6500];
        out.ct = Math.round(clamp(value, min, max, 'white tone'));
        break;
      }
      case 'speed': need('speed'); out.speed = Math.round(clamp(value, 0, 100, 'speed')); break;
      case 'volume': need('volume'); out.volume = Math.round(clamp(value, 0, meta.maxVolume ?? 100, 'volume')); break;
      case 'muted': need('mute'); out.muted = Boolean(value); break;
      case 'playback':
        need(value === 'next' || value === 'previous' ? 'skip' : 'playback');
        if (!PLAYBACK.includes(value)) throw new UserError("That isn't a playback control.");
        out.playback = value;
        break;
      case 'key':
        if (!(meta.extraKeys ?? []).some((k) => k.id === value)) {
          need('keys');
          if (!KEYS.includes(value)) throw new UserError("That isn't a remote button.");
        }
        out.key = value;
        break;
      case 'raw': {
        need('raw');
        const code = String(value ?? '').trim();
        if (!/^[\x20-\x7e]{1,200}$/.test(code)) throw new UserError('Please type the code to send, in plain letters and numbers.');
        out.raw = code;
        break;
      }
      case 'source':
        need('source');
        if (!(meta.sources ?? []).some((s) => s.id === value)) throw new UserError(`${device.name} doesn't have that app or input any more.`);
        out.source = value;
        break;
      case 'with':
        // The other speakers that play the same thing. An empty list means by itself.
        need('group');
        if (!Array.isArray(value) || value.some((v) => !(meta.partners ?? []).some((p) => p.id === v))) throw new UserError('One of those speakers isn’t there any more.');
        out.with = [...new Set(value)];
        break;
      case 'position': need('position'); out.position = Math.round(clamp(value, 0, 100, 'position')); break;
      case 'move':
        need('coverMove');
        if (!['open', 'close', 'stop'].includes(value)) throw new UserError("Blinds can open, close or stop.");
        out.move = value;
        break;
      case 'locked': need('locked'); out.locked = Boolean(value); break;
      case 'clean':
        need('clean');
        if (!['start', 'pause', 'dock'].includes(value)) throw new UserError('A robot vacuum can start, pause or go back to its dock.');
        out.clean = value;
        break;
      case 'target': need('target'); out.target = Math.round(clamp(value, meta.min ?? 5, meta.max ?? 32, 'temperature') * 10) / 10; break;
      case 'heatTo': case 'coolTo': need('range'); out[key] = Math.round(clamp(value, meta.min ?? 5, meta.max ?? 32, 'temperature') * 10) / 10; break;
      case 'mode':
        need('mode');
        if (!(meta.modes ?? []).includes(value)) throw new UserError(`${device.name} doesn't have that mode.`);
        out.mode = value;
        break;
      default: throw new UserError("That isn't something a device can do.");
    }
  }
  // Choosing a brightness or color means "I want this light on".
  if (caps.includes('on') && out.on === undefined && ['brightness', 'color', 'ct'].some((k) => k in out)) out.on = true;
  if ('speed' in out) {
    if (out.speed === 0) { out.on = false; delete out.speed; } else out.on ??= true;
  }
  if (out.on === false) for (const k of ['brightness', 'color', 'ct', 'speed']) delete out[k];
  if (!Object.keys(out).length) throw new UserError('Nothing to change.');
  return out;
}

/** What we expect the device to report once a command lands, so the screen can react at once. */
export function predict(patch) {
  const { key, raw, playback, move, source, clean, ...state } = patch;
  if (playback === 'play') state.playback = 'playing';
  if (playback === 'pause') state.playback = 'paused';
  if (source) state.source = source;
  if (move === 'open') state.position = 100;
  if (move === 'close') state.position = 0;
  if (clean) state.cleaning = { start: 'cleaning', pause: 'paused', dock: 'returning' }[clean];
  if (patch.color) state.colorMode = 'color';
  if (patch.ct) state.colorMode = 'white';
  return state;
}

/** The parts of a device's current state that a scene should bring back. */
export function captureState(device, state) {
  const has = (c) => device.caps.includes(c);
  const set = {};
  if (device.kind === 'light' || device.kind === 'switch' || device.kind === 'fan') {
    if (!state.on) return has('on') ? { on: false } : null;
    set.on = true;
    if (has('brightness') && state.brightness) set.brightness = state.brightness;
    if (has('speed') && state.speed) set.speed = state.speed;
    if (state.colorMode === 'color' && has('color') && state.color) set.color = state.color;
    else if (has('ct') && state.ct) set.ct = state.ct;
  } else if (isGarage(device)) return null;
  else if (device.kind === 'cover' && has('position') && state.position !== undefined) set.position = state.position;
  else if (device.kind === 'cover' && has('coverMove')) set.move = state.position === 0 ? 'close' : 'open';
  else if (device.kind === 'climate' && state.mode === 'auto' && typeof state.heatTo === 'number' && typeof state.coolTo === 'number') Object.assign(set, { heatTo: state.heatTo, coolTo: state.coolTo });
  else if (device.kind === 'climate' && typeof state.target === 'number') set.target = state.target;
  else if (['tv', 'media', 'receiver'].includes(device.kind) && has('on') && state.on !== undefined) set.on = Boolean(state.on);
  else if (device.kind === 'media' && has('volume') && state.volume !== undefined) set.volume = state.volume;
  return Object.keys(set).length ? set : null;
}
