import { matchPhone } from './native.js';

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };
let dark = true;

export const theme = () => read('porchlight-theme') ?? 'night';
export const motion = () => read('porchlight-still') !== '1';
export function applyTheme(isDark = dark) {
  dark = isDark;
  const night = theme() === 'night' || (theme() === 'auto' && dark);
  document.documentElement.dataset.look = night ? 'night' : 'day';
  document.documentElement.classList.toggle('still', !motion());
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', night ? '#0d0c0b' : '#f4efe7');
  matchPhone();
}
export const setTheme = (v) => { write('porchlight-theme', v); applyTheme(); };
export const setMotion = (on) => { write('porchlight-still', on ? '0' : '1'); applyTheme(); };
