// Which page is showing. The app keeps it in the address (#/rooms); the preview can't, so it keeps it in memory.
import { useEffect, useState } from 'preact/hooks';

const listeners = new Set();
let inMemory = '';
const read = () => (__PREVIEW__ ? inMemory : location.hash).replace(/^#\/?/, '').split('/');

export function goTo(hash) {
  if (!__PREVIEW__) { location.hash = hash; return; }
  inMemory = hash;
  for (const fn of listeners) fn();
}
if (__PREVIEW__) {
  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href^="#/"]');
    if (link) { e.preventDefault(); goTo(link.getAttribute('href')); }
  });
} else addEventListener('hashchange', () => { for (const fn of listeners) fn(); });

/** Where an activity's page, or adding a device, goes back to: the last page that wasn't one of those itself. */
let before = '#/';
export const goingBack = () => before;

export function useRoute() {
  const [route, setRoute] = useState(read());
  useEffect(() => {
    const go = () => { setRoute(read()); scrollTo(0, 0); };
    listeners.add(go);
    return () => listeners.delete(go);
  }, []);
  if (!['zone', 'watch', 'page', 'play', 'add'].includes(route[0])) before = `#/${route.join('/')}`;
  return route;
}
