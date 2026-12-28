// Keeps the page as wide as the screen it's on. A folding phone can go on showing the page at the width of its other screen,
// which cuts off the menu and makes everything small. Phones only: elsewhere the browser ignores the viewport tag.
const FITS = 'width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover';
const near = (a, b) => Math.abs(a - b) <= 8;

/** Whether the page is laid out for a wider screen than this one. Some phones give the width of the screen upright, also when it lies on its side. */
export const tooWide = (page, screen) => page > screen.width + 8 && !near(page, screen.height);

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
