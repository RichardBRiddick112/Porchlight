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

const FULL = ['zone', 'watch', 'page', 'play', 'add'];
/** Where an activity's page, or adding a device, goes back to: the last page that wasn't one of those itself. A speaker's page opened from an activity goes back to that activity. */
let before = '#/';
let last = '';
let under = '';
export const goingBack = () => under || before;
/** In the Android app someone can come from a native screen, which this page never showed. The app says which one, right after it opens a page here (`show` in Pages.kt). */
globalThis.porchlightFrom = (page) => {
  before = `#/${page}`;
  under = '';
  last = `#/${read().join('/')}`;
  for (const fn of listeners) fn(); // also when it's the page that was here last time
};

export function useRoute() {
  const [route, setRoute] = useState(read());
  useEffect(() => {
    const go = () => { setRoute(read()); scrollTo(0, 0); };
    listeners.add(go);
    return () => listeners.delete(go);
  }, []);
  const here = `#/${route.join('/')}`;
  if (here !== last) {
    if (!last && route[0] === 'play') before = '#/see/music'; // opened or loaded again right here: the page above it
    under = route[0] === 'play' && /^#\/(zone|watch|page)\//.test(last) ? last : '';
    last = here;
  }
  if (!FULL.includes(route[0])) before = here;
  return route;
}
