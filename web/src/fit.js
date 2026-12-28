// Keeps the page as wide as the screen it's on. A folding phone can go on showing the page at the width of its other screen,
// which cuts off the menu and makes everything small. Phones only: elsewhere the browser ignores the viewport tag.
const FITS = 'width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover';
const near = (a, b) => Math.abs(a - b) <= 8;

/** Whether the page is laid out for a wider screen than this one. Some phones give the width of the screen upright, also when it lies on its side. */
export const tooWide = (page, screen) => page > screen.width + 8 && !near(page, screen.height);

/**
 * Makes the words of the menu smaller when they don't fit next to each other. Someone can choose larger text on their phone, which the Android app
 * follows, and no size in the stylesheet can take that into account. `nav` has to be able to get narrower than its words.
 */
export function fitMenu(nav) {
  const fit = () => {
    let size = 1;
    nav.style.setProperty('--fit', size);
    // The space around the words stays, so once isn't always enough.
    for (let i = 0; i < 6 && size > 0.4 && nav.scrollWidth > nav.clientWidth; i += 1) {
      size *= Math.min(0.98, nav.clientWidth / nav.scrollWidth);
      nav.style.setProperty('--fit', size);
    }
  };
  const watch = new ResizeObserver(fit);
  // The words too: they change size when the font arrives.
  for (const e of [nav, ...nav.children]) watch.observe(e);
  fit();
  return () => watch.disconnect();
}

export function keepFitting() {
  const tag = document.querySelector('meta[name="viewport"]');
  if (!tag) return;
  const frame = () => new Promise((r) => { setTimeout(r, 60); });
  const page = () => document.documentElement.clientWidth;
  let width = screen.width;
  let busy = false;
  let again = false;
  const fit = async (other) => {
    if (busy) { again = true; return; }
    busy = true;
    if (other || tooWide(page(), screen)) {
      // The browser only measures again when the tag really changes.
      tag.content = `${FITS}, maximum-scale=1`;
      await frame();
      tag.content = FITS;
      await frame();
      if (tooWide(page(), screen)) tag.content = FITS.replace('device-width', String(screen.width));
    }
    busy = false;
    if (again) { again = false; fit(false); }
  };
  let later;
  const check = () => { const other = !near(width, screen.width); width = screen.width; fit(other); };
  // While someone folds the phone, its sizes don't all change at the same moment.
  const look = () => { check(); clearTimeout(later); later = setTimeout(check, 600); };
  addEventListener('resize', look);
  addEventListener('pageshow', look);
  screen.addEventListener?.('change', look);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) look(); });
  look();
}
