// Keeps the page as wide as the screen it's on. A folding phone can go on showing the page at the width of its other screen,
// which cuts off the menu and makes everything small. Phones only: elsewhere the browser ignores the viewport tag.
const FITS = 'width=device-width, initial-scale=1, minimum-scale=1, viewport-fit=cover';
const PHONE = 390; // how wide a phone's page is made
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

/**
 * How much bigger a phone's page has to be drawn. A browser that's zoomed out, or that shows the "desktop site", gives a phone the width of a tablet,
 * and everything gets tiny. Phones are much taller than they're wide, which tablets and open folding phones aren't.
 * @param {{ width: number, height: number }} page what the browser says the window measures
 * @param {{ width: number, height: number }} screen
 */
export function phoneScale(page, screen, touch) {
  const tall = (s) => s.height / s.width >= 1.9;
  const phone = touch && page.height > page.width && (tall(screen) || tall(page));
  return phone && page.width > 500 ? page.width / PHONE : 1;
}

/** Sizes in the stylesheets that go by the window: `zoom` alone would leave them as they were. */
function* windowSizes(rules) {
  for (const rule of rules) {
    if (rule.media) yield { get: () => rule.media.mediaText, set: (t) => { rule.media.mediaText = t; }, find: /([\d.]+)px/g, by: (n, k) => `${n * k}px` };
    if (rule.selectorText && /\d[dsl]?v[hw]\b/.test(rule.style.cssText)) yield { get: () => rule.style.cssText, set: (t) => { rule.style.cssText = t; }, find: /([\d.]+)([dsl]?v[hw])\b/g, by: (n, k, unit) => `${n / k}${unit}` };
    if (rule.cssRules) yield* windowSizes(rule.cssRules);
  }
}
let scale = 1;
let sizes = null;
function draw(k) {
  if (Math.abs(k - scale) < 0.01) return;
  scale = k;
  sizes ??= [...document.styleSheets].flatMap((sheet) => [...windowSizes(sheet.cssRules)]).map((s) => ({ ...s, text: s.get() }));
  for (const s of sizes) s.set(k === 1 ? s.text : s.text.replace(s.find, (_all, n, unit) => s.by(Number(n), k, unit)));
  document.documentElement.style.zoom = k === 1 ? '' : k;
}
/**
 * Draws a page a little smaller when that saves someone from scrolling. Words stay easy to read: a page that would have to get
 * smaller than this scrolls at its full size instead.
 */
const SMALLEST = 0.88;
export function fitPage(page) {
  const fit = () => {
    const shell = page.parentElement;
    if (!shell || page.contains(document.activeElement) && document.activeElement.matches('input, textarea, select')) return; // nothing moves while someone types
    const over = () => shell.getBoundingClientRect().height - innerHeight;
    page.style.removeProperty('--tight');
    if (over() <= 1) return;
    for (const tight of [0.96, 0.92, SMALLEST]) {
      page.style.setProperty('--tight', tight);
      if (over() <= 1) return;
    }
    page.style.removeProperty('--tight');
  };
  const watch = new ResizeObserver(fit);
  for (const e of [page, document.documentElement]) watch.observe(e);
  addEventListener('resize', fit);
  fit();
  return () => { watch.disconnect(); removeEventListener('resize', fit); };
}

/** Where a finger is, and where things are on the glass, in the sizes the stylesheet uses. */
export const onPage = (pixels) => pixels / scale;

export function keepFitting() {
  const size = () => draw(phoneScale({ width: innerWidth, height: innerHeight }, screen, navigator.maxTouchPoints > 0));
  size();
  const tag = document.querySelector('meta[name="viewport"]');
  if (!tag) return;
  const frame = () => new Promise((r) => { setTimeout(r, 60); });
  const page = () => innerWidth;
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
    size();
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
