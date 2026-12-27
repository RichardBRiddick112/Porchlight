// Settings, Add-ons: programs of other people that run next to the app, installed with one button.
import { useEffect, useState } from 'preact/hooks';
import { ChevronRight, Cctv, Cpu, Download, Play, RefreshCw, Square, Trash2 } from 'lucide-preact';
import { attempt, rpc } from './client.js';
import { Button, Confirm } from './ui.jsx';

const ADDONS = {
  esphome: { name: 'ESPHome', icon: Cpu, page: '#/settings/esphome', text: 'Makes the software for small Wi-Fi boards, so you can build your own sensors, relays and lights.', size: 'It downloads about 300 MB, and needs 2 GB of memory and several GB of room to work.', kept: 'The devices you made keep working, and their configurations are kept for when you install it again.' },
  eufy: { name: 'Eufy Security', icon: Cctv, page: '#/add', open: 'Add a device', text: 'Reaches Eufy doorbells and cameras, with your Eufy account. Once it’s running, add Eufy Security as a device.', size: 'It downloads about 65 MB.', kept: 'Your Eufy doorbells and cameras stop working here until you install it again.' },
};
const DOING = { install: 'Installing', update: 'Updating', start: 'Starting', stop: 'Stopping', remove: 'Removing' };

/** What's installed, asked again and again while something is going on. */
export function useAddons() {
  const [all, setAll] = useState(null);
  const look = () => rpc('addon.list').then(setAll, () => setAll({ helper: false, addons: [] }));
  const busy = all?.addons.some((a) => a.doing);
  useEffect(() => { look(); }, []);
  useEffect(() => { if (!busy) return undefined; const t = setInterval(look, 1500); return () => clearInterval(t); }, [busy]);
  return [all, look];
}

/** @param children more buttons, for the page of the add-on itself */
export function Addon({ a, look, children, here }) {
  const [removing, setRemoving] = useState(false);
  const it = ADDONS[a.id];
  if (!it) return null;
  const Icon = it.icon;
  const act = async (action) => { await attempt('addon.act', { id: a.id, action }); look(); };
  const inUse = a.state !== 'absent';
  const line = a.state === 'running' ? 'Running' : a.state === 'stopped' ? 'Stopped' : 'Not installed';
  return <section class="card addon"><div class="kind-head"><span class="disc"><Icon size={22} aria-hidden="true" /></span><div><h2>{it.name}</h2><p class="muted">{[line, a.version && `version ${a.version}`, a.update && 'update available'].filter(Boolean).join(', ')}</p></div></div>
    <p>{it.text}</p>
    {a.problem && !a.doing && <p class="notice" role="alert">{a.problem}</p>}
    {a.doing ? <div class="esp-job"><strong role="status">{`${DOING[a.doing]}${a.percent != null ? `, ${a.percent}%` : '…'}`}</strong><progress max="100" value={a.percent ?? undefined} aria-label={DOING[a.doing]} />{['install', 'update'].includes(a.doing) && <p class="help">This can take a few minutes. You can leave this page, it goes on by itself.</p>}</div>
      : <>{!inUse && <p class="help">{`${it.size} It runs in a container of its own, and Porchlight connects to it by itself.`}</p>}
        <div class="form-end">
          {inUse && <Button tone="danger-quiet" icon={Trash2} onClick={() => setRemoving(true)}>Remove</Button>}
          {children}
          {a.state === 'running' && <Button icon={Square} onClick={() => act('stop')}>Stop</Button>}
          {a.update && <Button tone="primary" icon={RefreshCw} onClick={() => act('update')}>Update</Button>}
          {a.state === 'stopped' && <Button tone="primary" icon={Play} onClick={() => act('start')}>Start</Button>}
          {!inUse && <Button tone="primary" icon={Download} onClick={() => act('install')}>Install</Button>}
          {a.state === 'running' && !here && <a class={`btn btn-${a.update ? 'plain' : 'primary'}`} href={it.page}>{it.open ?? 'Open'}<ChevronRight size={20} aria-hidden="true" /></a>}
        </div></>}
    {removing && <Confirm title={`Remove ${it.name}?`} text={it.kept} yes="Remove" onClose={() => setRemoving(false)} onYes={() => act('remove')} />}</section>;
}

/** For whoever runs the app in another way, or an older docker-compose.yml. */
export const NoHelper = ({ children }) => <section class="card stack"><div><h2>Porchlight can’t install add-ons here</h2>
  <p>That takes its helper, which starts together with Porchlight when you use the docker-compose.yml that comes with it. Get the newest version of that file, start Porchlight again, and come back here.</p></div>{children && <div class="form-end">{children}</div>}</section>;

export function AddonsSection() {
  const [all, look] = useAddons();
  if (!all) return <p class="looking" role="status"><span class="spinner" />Looking…</p>;
  return all.helper ? all.addons.map((a) => <Addon key={a.id} a={a} look={look} />) : <NoHelper />;
}
