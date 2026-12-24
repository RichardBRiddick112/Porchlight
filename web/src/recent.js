// What was used last on this phone or computer, newest first. Everyone's own device remembers its own.
import { update } from './client.js';

const KEY = 'porchlight-recent';
let list = [];
try { list = JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { /* private window */ }

export const recent = () => list;
export function used(key) {
  if (list[0] === key) return;
  list = [key, ...list.filter((k) => k !== key)].slice(0, 40);
  try { localStorage.setItem(KEY, JSON.stringify(list)); } catch { /* private window */ }
  update({});
}
