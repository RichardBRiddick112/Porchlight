import { useEffect, useRef } from 'preact/hooks';
import { Menu, Settings, Sparkles, Workflow, X } from 'lucide-preact';
import { Mark } from './ui.jsx';

/** What's in the side bar on a phone. Rooms stays at the top. The Android app has the same list (`SIDE` in `App.kt`). */
const SIDE = [['scenes', 'Scenes', 'Many things in one tap', Sparkles], ['automations', 'Automations', 'What happens by itself', Workflow], ['settings', 'Settings', 'How your home works', Settings]];

/** The menu button at the top of a phone, and the bar that slides in from the right. The stylesheet hides both where the words fit next to each other. */
export function SideBar({ page }) {
  const bar = useRef();
  const button = useRef();
  const close = () => bar.current.open && bar.current.close();
  useEffect(() => {
    // A folding phone that's opened has room for the words.
    const look = () => { if (!button.current.offsetWidth) close(); };
    addEventListener('resize', look);
    return () => removeEventListener('resize', look);
  }, []);
  return <>
    <button ref={button} type="button" class={`round menu-button ${SIDE.some(([k]) => k === page) ? 'is-here' : ''}`} aria-label="Menu" aria-haspopup="dialog" onClick={() => bar.current.showModal()}><Menu size={25} aria-hidden="true" /></button>
    <dialog ref={bar} class="side" aria-label="Menu" onClick={(e) => { if (e.target === bar.current) close(); }}>
      <div class="side-in">
        <header><Mark /><strong>Porchlight</strong><button type="button" class="round" aria-label="Close" onClick={close}><X size={22} aria-hidden="true" /></button></header>
        <nav aria-label="Menu">{SIDE.map(([k, name, text, I]) => <a key={k} href={`#/${k}`} aria-current={page === k ? 'page' : undefined} onClick={close}><I size={24} aria-hidden="true" /><span><strong>{name}</strong><span class="muted">{text}</span></span></a>)}</nav>
      </div>
    </dialog>
  </>;
}
