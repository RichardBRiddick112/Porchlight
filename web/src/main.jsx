import '@fontsource-variable/figtree';
import './styles.css';
import { render } from 'preact';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { CircleAlert, CircleCheck, RotateCcwSquare, WifiOff } from 'lucide-preact';
import { AddPage } from './add.jsx';
import { HomesPage, JoinPage, LinkPage } from './homes.jsx';
import { AutomationsPage } from './automations.jsx';
import { start, useApp } from './client.js';
import { PagePicture } from './backdrop.jsx';
import { BottomBar, SERVICES } from './bar.jsx';
import { HomePage, LightRoomPage, RoomPage, RoomsPage, ServicePage } from './home.jsx';
import { DoorCalls } from './door-call.jsx';
import { CalendarPage, WeatherPage } from './online.jsx';
import { matchPhone } from './native.js';
import { Alerts } from './reminders.jsx';
import { useRoute } from './route.js';
import { ScenesPage } from './scenes.jsx';
import { CustomPage } from './custom-page.jsx';
import { SideBar } from './side.jsx';
import { SettingsPage } from './settings.jsx';
import { PlayPage, WatchPage, ZonePage } from './zones.jsx';
import { Mark } from './ui.jsx';
import { applyTheme } from './theme.js';
import { fitMenu, fitPage, keepFitting } from './fit.js';
import { VoiceButton, VoiceStage } from './voice.jsx';
import { ResetPage, SignIn, Welcome, Wizard } from './welcome.jsx';

const NAV = [['settings', 'Settings'], ['rooms', 'Rooms'], ['scenes', 'Scenes'], ['automations', 'Automations']];

function Page({ page, sub, part, owner }) {
  if (page === 'rooms') return sub ? <RoomPage id={sub} /> : <RoomsPage />;
  if (page === 'see' && Object.hasOwn(SERVICES, sub)) return sub === 'lights' && part ? <LightRoomPage id={part} /> : <ServicePage key={sub + part} name={sub} open={sub === 'security' && part ? decodeURIComponent(part) : null} />;
  if (page === 'see' && sub === 'weather') return <WeatherPage />;
  if (page === 'see' && sub === 'calendar') return <CalendarPage />;
  if (page === 'zone') return <ZonePage roomId={sub} />;
  if (page === 'play') return <PlayPage id={decodeURIComponent(sub)} />;
  if (page === 'watch') return <WatchPage id={sub} />;
  if (page === 'page') return <CustomPage id={sub} />;
  if (page === 'scenes') return <ScenesPage />;
  if (page === 'automations') return <AutomationsPage />;
  if (page === 'settings') return <SettingsPage section={sub} detail={part} />;
  if (page === 'homes') return <HomesPage key={part} what={sub} value={part} />;
  if (page === 'add' && owner) return <AddPage key={sub} roomId={sub} />;
  return <HomePage />;
}

function Main({ home, connected }) {
  const [page, sub, part] = useRoute();
  const menu = useRef();
  const body = useRef();
  useEffect(() => fitMenu(menu.current), []);
  useLayoutEffect(() => fitPage(body.current), [page, sub, part]);
  useEffect(matchPhone);
  const known = [...NAV.map(([k]) => k), 'see', 'add', 'homes', 'zone', 'watch', 'page', 'play'].includes(page);
  const room = ['rooms', 'zone'].includes(page) ? sub : page === 'watch' ? home.activities.find((a) => a.id === sub)?.roomId : page === 'see' && sub === 'lights' ? part : '';
  return <div class={`shell ${known ? '' : 'on-front'} ${home.voice ? 'has-voice' : ''} ${page === 'see' ? 'is-full' : ''}`}>
    {known && !['zone', 'watch', 'page', 'play'].includes(page) && <PagePicture home={home} room={page === 'rooms' && sub} />}
    <header class="top">
      <a class="brand" href="#/" aria-label="Home" aria-current={known ? undefined : 'page'}><Mark /><span>Porchlight</span></a>
      <nav ref={menu} aria-label="Main">{NAV.map(([k, name]) => <a key={k} href={`#/${k}`} aria-current={page === k ? 'page' : undefined}>{name}</a>)}</nav>
      <SideBar page={page} />
    </header>
    <main class="page" ref={body} key={`${page}/${sub ?? ''}/${part ?? ''}`}>
      {!connected && <p class="banner" role="status"><WifiOff size={18} aria-hidden="true" />Lost touch with Porchlight. Trying again…</p>}
      {home.problem && <p class="banner" role="alert"><CircleAlert size={18} aria-hidden="true" />{home.problem}</p>}
      <Alerts home={home} front={!known} />
      <Page page={page} sub={sub} part={part} owner={home.user.role === 'owner'} />
    </main>
    <BottomBar home={home} service={page === 'see' ? sub : ''} zone={page === 'zone' ? sub : ''} watching={page === 'watch' ? sub : ''} />
    <VoiceButton />
    <VoiceStage roomId={room} />
    <DoorCalls home={home} watching={page === 'watch' ? sub : ''} />
  </div>;
}

function App() {
  const { phase, value, home, toasts, connected } = useApp();
  useEffect(() => { start(); }, []);
  useEffect(() => { applyTheme(home?.dark); }, [home?.dark]);
  useEffect(matchPhone);
  return <>
    <div class="entry upright"><div><RotateCcwSquare size={44} strokeWidth={1.5} aria-hidden="true" /><h1>Turn your phone upright</h1></div></div>
    {phase === 'loading' && <main class="entry"><Mark /></main>}
    {phase === 'unreachable' && <main class="entry"><div class="card"><Mark /><h1>Can’t reach Porchlight</h1><p class="muted">Check that the computer it runs on is switched on. This page keeps trying by itself.</p></div></main>}
    {phase === 'welcome' && <Welcome />}
    {phase === 'join' && <JoinPage key={value} token={value} />}
    {phase === 'reset' && <ResetPage key={value} token={value} />}
    {phase === 'link' && <LinkPage key={value} value={value} />}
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

// Phones stay upright. An installed app can lock the screen; a browser tab can only ask. Tablets and computers turn freely.
if (Math.min(screen.width, screen.height) < 500 && matchMedia('(pointer: coarse)').matches) {
  screen.orientation?.lock?.('portrait').catch(() => {});
  // The width rules out an upright phone with its keyboard open, which is also wider than it is tall.
  const sideways = matchMedia('(orientation: landscape) and (min-width: 520px)');
  const check = () => document.documentElement.classList.toggle('sideways', sideways.matches);
  sideways.addEventListener('change', check);
  check();
}

applyTheme();
keepFitting();
render(<App />, document.getElementById('app'));
