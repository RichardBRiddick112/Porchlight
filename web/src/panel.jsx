// The panel at the bottom of an activity's page. Its top row always shows, and it slides up over the remote for the rest, so the page itself never scrolls.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { onPage } from './fit.js';

const HANDLE = 34;
const END = 14; // the space below the last item
const PEEK = 10; // and below the top row, just short of where the next one starts
const TIGHT = 480; // with less room than this, the remote needs all of it and only the handle shows
const same = (a, b) => a && Object.keys(b).every((k) => a[k] === b[k]);

/** Where the top row ends, and how many items come after it. A heading at the top takes the row below it along. */
function topRow(box) {
  const start = box.getBoundingClientRect().top;
  const all = [...box.children].map((el) => { const r = el.getBoundingClientRect(); return { top: onPage(r.top - start), bottom: onPage(r.bottom - start), heading: el.classList.contains('is-heading') }; });
  const lead = all.find((x) => !x.heading) ?? all.at(-1);
  const bottom = Math.max(...all.filter((x) => x.top <= lead.top + 1).map((x) => x.bottom));
  const shown = all.filter((x) => x.top < bottom).length;
  const real = (list) => list.filter((x) => !x.heading).length;
  return { bottom, shown, more: real(all.slice(shown)), all: real(all) };
}

/** @param props.order changes when the items or their places do.
 *  @param props.children gets the number of items that can be used, which is only the top row while the panel is down. */
export function Panel({ editing, count, order, children }) {
  const slot = useRef();
  const list = useRef();
  const [size, setSize] = useState(null);
  const [open, setOpen] = useState(false);
  const [pulled, setPulled] = useState(null); // the height while a finger is on the handle
  const drag = useRef(null);
  useLayoutEffect(() => {
    const measure = () => {
      const page = slot.current?.parentElement;
      const box = list.current?.querySelector('.items');
      if (!page) return;
      // From just below the header down to the bar, or to the tools while editing.
      const full = Math.round(onPage(slot.current.getBoundingClientRect().bottom - (page.querySelector('.zone-tabs') ?? page.querySelector('.zone-head')).getBoundingClientRect().bottom) + 4);
      const row = box ? topRow(box) : { bottom: list.current.firstElementChild?.offsetHeight ?? 0, shown: 0, more: 0, all: 0 };
      const tight = full < TIGHT;
      const handle = editing || row.more || tight ? HANDLE : 0;
      // A camera's picture at the top may be cut off rather than leave no room for the remote.
      const next = { full, tight, handle, more: tight ? row.all : row.more, shown: tight ? 0 : row.shown, low: tight ? HANDLE : Math.round(handle + Math.min(row.bottom, Math.max(96, full * 0.28)) + PEEK), high: Math.min(full, Math.ceil(handle + (box?.offsetHeight ?? row.bottom) + END)) };
      setSize((old) => (same(old, next) ? old : next));
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(slot.current.parentElement);
    for (const el of list.current.querySelectorAll('.items, .item')) watch.observe(el);
    return () => watch.disconnect();
  }, [editing, order]);
  const cut = size && size.high > size.low + 1;
  const up = open && !editing && Boolean(cut);
  useEffect(() => { if (!open && !editing && list.current) list.current.scrollTop = 0; }, [open, editing]);
  useEffect(() => { if (editing) setOpen(false); }, [editing]);
  useEffect(() => {
    if (!up) return undefined;
    const key = (e) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) setOpen(false); };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [up]);
  const down = (e) => { e.currentTarget.setPointerCapture(e.pointerId); drag.current = { y: e.clientY, from: up ? size.high : size.low, moved: false }; };
  const move = (e) => {
    const d = drag.current;
    if (!d) return;
    const by = onPage(d.y - e.clientY);
    if (Math.abs(by) > 5) d.moved = true;
    if (d.moved) setPulled(Math.min(size.high, Math.max(size.low, d.from + by)));
  };
  const letGo = (e) => {
    const d = drag.current;
    if (!d) return;
    const by = onPage(d.y - e.clientY);
    // A short pull in either direction is enough.
    if (d.moved && Math.abs(by) > 24) setOpen(by > 0);
    setPulled(null);
    // The click that follows a pull isn't a tap. One from the keyboard comes without a pull.
    drag.current = null;
    slot.current.dataset.pulled = d.moved ? '1' : '';
  };
  const tap = () => { if (slot.current.dataset.pulled) slot.current.dataset.pulled = ''; else setOpen(!up); };
  const rest = size && (size.tight ? `${size.more} ${size.more === 1 ? 'item' : 'items'}` : `${size.more} more`);
  const height = !size ? undefined : editing ? size.high : pulled ?? (up ? size.high : size.low);
  return <div class="panel-slot" ref={slot} style={{ height: size ? `${size.low}px` : undefined }}>
    <div class={`panel-shade ${up ? 'is-up' : ''}`} aria-hidden="true" onClick={() => setOpen(false)} />
    <section class={`panel ${pulled === null ? '' : 'is-pulled'} ${up || editing ? 'is-up' : ''}`} aria-label="Widgets bar" style={{ height: height === undefined ? undefined : `${height}px` }}>
      {editing ? <p class="panel-hint">{size?.tight && count ? 'Pull this up from the bottom of the page.' : count > 1 ? 'The top row always shows. The rest slides up.' : 'Only you see what’s here.'}</p>
        : cut && size.handle > 0 && <button type="button" class="panel-handle" aria-expanded={up} aria-label={up ? 'Show less' : `Show ${rest}`} onPointerDown={down} onPointerMove={move} onPointerUp={letGo} onPointerCancel={letGo} onClick={tap}><i /><span>{up ? 'Less' : rest}</span></button>}
      <div class="panel-list" ref={list}>{children(up || editing || pulled !== null || !size ? Infinity : size.shown)}</div>
    </section>
  </div>;
}
