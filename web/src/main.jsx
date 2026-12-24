import '@fontsource-variable/figtree';
import './styles.css';
import { render } from 'preact';
import { useEffect } from 'preact/hooks';
import { CircleAlert, CircleCheck, WifiOff } from 'lucide-preact';
import { AddPage } from './add.jsx';
import { AutomationsPage } from './automations.jsx';
import { start, useApp } from './client.js';
import { HomePage, RoomPage, RoomsPage, ServiceBar, ServicePage, SERVICES } from './home.jsx';
import { useRoute } from './route.js';
import { ScenesPage } from './scenes.jsx';
import { SettingsPage } from './settings.jsx';
import { ZonePage } from './zones.jsx';
import { applyTheme } from './theme.js';
import { Mark, SignIn, Welcome, Wizard } from './welcome.jsx';

const NAV = [['settings', 'Settings'], ['rooms', 'Rooms'], ['scenes', 'Scenes'], ['automations', 'Automations']];

function Page({ page, sub, owner }) {
  if (page === 'rooms') return sub ? <RoomPage id={sub} /> : <RoomsPage />;
  if (page === 'see' && Object.hasOwn(SERVICES, sub)) return <ServicePage name={sub} />;
  if (page === 'zone') return <ZonePage roomId={sub} />;
  if (page === 'scenes') return <ScenesPage />;
  if (page === 'automations') return <AutomationsPage />;
  if (page === 'settings') return <SettingsPage section={sub} />;
  if (page === 'add' && owner) return <AddPage />;
  return <HomePage />;
}

function Main({ home, connected }) {
  const [page, sub] = useRoute();
  const known = [...NAV.map(([k]) => k), 'see', 'add', 'zone'].includes(page);
  return <div class={`shell ${known ? '' : 'on-front'}`}>
    <header class="top">
      <a class="brand" href="#/" aria-label="Home" aria-current={known ? undefined : 'page'}><Mark /><span>Porchlight</span></a>
      <nav aria-label="Main">{NAV.map(([k, name]) => <a key={k} href={`#/${k}`} aria-current={page === k ? 'page' : undefined}>{name}</a>)}</nav>
    </header>
    <main class="page" key={`${page}/${sub ?? ''}`}>
      {!connected && <p class="banner" role="status"><WifiOff size={18} aria-hidden="true" />Lost touch with Porchlight. Trying again…</p>}
      {home.problem && <p class="banner" role="alert"><CircleAlert size={18} aria-hidden="true" />{home.problem}</p>}
      <Page page={page} sub={sub} owner={home.user.role === 'owner'} />
    </main>
    <ServiceBar home={home} current={page === 'see' ? sub : ''} />
  </div>;
}

function App() {
  const { phase, home, toasts, connected } = useApp();
  useEffect(() => { start(); }, []);
  useEffect(() => { applyTheme(home?.dark); }, [home?.dark]);
  return <>
    {phase === 'loading' && <main class="entry"><Mark /></main>}
    {phase === 'unreachable' && <main class="entry"><div class="card"><Mark /><h1>Can’t reach Porchlight</h1><p class="muted">Check that the computer it runs on is switched on. This page keeps trying by itself.</p></div></main>}
    {phase === 'welcome' && <Welcome />}
    {phase === 'sign-in' && <SignIn />}
    {phase === 'wizard' && home && <Wizard />}
    {phase === 'main' && home && <Main home={home} connected={connected} />}
    <div class="toasts" role="status" popover="manual" ref={(el) => {
      if (!el) return;
      // Re-showing moves it above any open dialog.
      if (el.matches(':popover-open')) el.hidePopover();
      if (toasts.length) el.showPopover();
    }}>{toasts.map((t) => <p key={t.id} class={`toast toast-${t.tone}`}>{t.tone === 'bad' ? <CircleAlert size={20} aria-hidden="true" /> : <CircleCheck size={20} aria-hidden="true" />}{t.text}</p>)}</div>
  </>;
}

applyTheme();
render(<App />, document.getElementById('app'));
