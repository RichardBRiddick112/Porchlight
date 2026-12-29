// Settings, Update: the version of Porchlight that's running, what's new, and one button to get it.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Download, RefreshCw, Sparkles } from 'lucide-preact';
import { attempt, rpc, toast } from './client.js';
import { Button } from './ui.jsx';

const DOING = { download: 'Downloading the new version', build: 'Preparing the new version', save: 'Saving the new version', restart: 'Starting the new version' };
const STEPS = Object.keys(DOING);
const SHOWN = 4;

function useUpdate() {
  const [about, setAbout] = useState(null);
  // Porchlight itself goes away for a moment near the end. Then what it said last stays on the screen, and once it's
  // back with another version, the page loads again by itself (client.js).
  const look = (fresh = false) => rpc('update.about', { fresh }).then(setAbout, () => setAbout((was) => was ?? { failed: true }));
  const busy = Boolean(about?.step);
  // Every time the page opens, and when someone comes back to it, such as on a phone that kept it open.
  useEffect(() => {
    look(true);
    const back = () => { if (!document.hidden) look(true); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, []);
  useEffect(() => { if (!busy && !about?.failed) return undefined; const t = setInterval(look, 2000); return () => clearInterval(t); }, [busy, about?.failed]);
  const again = async () => { const now = await attempt('update.about', { fresh: true }); if (now) setAbout(now); return now; };
  return [about, look, again];
}

/** In the list of settings: there's a newer version. */
export function UpdateTag() {
  const [about, setAbout] = useState(null);
  useEffect(() => { let here = true; rpc('update.about').then((a) => here && setAbout(a), () => {}); return () => { here = false; }; }, []);
  if (about?.step) return <span class="tag">Updating</span>;
  return about?.update ? <span class="tag">New version</span> : null;
}

const Changes = ({ list }) => <div><p class="label">What’s new</p><ul class="changes">{list.slice(0, SHOWN).map((c) => <li key={c.version}>{c.text}</li>)}</ul>
  {list.length > SHOWN && <p class="help">{`And ${list.length - SHOWN} more.`}</p>}</div>;

export function UpdateSection() {
  const [about, look, again] = useUpdate();
  const [checking, setChecking] = useState(false);
  const [asked, setAsked] = useState(false);
  const spot = useRef();
  if (!about || about.failed) return <p class="looking" role="status"><span class="spinner" />Looking…</p>;
  const { version, newest, update, changes, reached, helper, step, problem, kept } = about;
  const start = async () => { setAsked(true); await attempt('update.start'); await look(); setAsked(false); spot.current?.focus(); };
  const check = async () => {
    setChecking(true);
    const now = await again();
    setChecking(false);
    if (now?.reached && !now.step && now.newest === newest) toast(now.update ? `Version ${now.newest} is the newest` : 'You have the newest version');
  };
  const line = step ? `Version ${version}` : update ? `You have version ${version}` : `Version ${version}${reached ? ', the newest' : ''}`;
  return <section class="card addon"><div class="kind-head"><span class="disc">{update && !step ? <Sparkles size={22} aria-hidden="true" /> : <RefreshCw size={22} aria-hidden="true" />}</span>
    <div><h2 ref={spot} tabIndex={-1}>{step ? 'Updating Porchlight' : update ? `Version ${newest} is ready` : reached ? 'Porchlight is up to date' : 'Porchlight'}</h2><p class="muted">{line}</p></div></div>
    {step ? <div class="esp-job"><strong role="status">{`${DOING[step] ?? DOING.download}…`}</strong><progress max={STEPS.length} value={Math.max(0, STEPS.indexOf(step)) + 0.5} aria-label="Update" />
      <p class="help">This takes a few minutes, and goes on when you leave this page. Everything keeps working until the end. Then Porchlight is away for about a minute, and comes back by itself.</p></div>
      : <>
        {update && problem && <p class="notice" role="alert">{problem}</p>}
        {!reached && <p class="notice" role="alert">Porchlight couldn’t look for a new version. Check that the computer it runs on has internet, then check again.</p>}
        {update && changes.length > 0 && <Changes list={changes} />}
        {!update && kept && <p class="help">You changed docker-compose.yml yourself, and that didn’t fit together with the new one. Yours is still used. The new one is next to it, as docker-compose.new.yml.</p>}
        {update && (helper ? <p class="help">Your settings are kept. It takes a few minutes, and near the end Porchlight is away for about a minute. Automations don’t run in that minute.</p>
          : <p>This Porchlight can’t update itself, because the helper that does it isn’t running. Get the newest Porchlight the way you did the first time, and start it. Your settings are kept, and after that you can update here.</p>)}
        {!update && reached && <p class="help">Porchlight asks GitHub, where it’s made, for the newest version when you open Settings. Nothing about your home goes along.</p>}
        <div class="form-end"><Button icon={RefreshCw} busy={checking} disabled={checking || asked} onClick={check}>Check again</Button>
          {update && helper && <Button tone="primary" icon={Download} busy={asked} disabled={checking || asked} onClick={start}>Update</Button>}</div>
      </>}
  </section>;
}
