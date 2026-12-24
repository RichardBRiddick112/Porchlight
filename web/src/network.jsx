// Devices on a radio network of our own, such as Zigbee: letting new ones in, giving them a room, and removing them.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Radio, RefreshCw, Search, Trash2 } from 'lucide-preact';
import { app, attempt, rpc } from './client.js';
import { DeviceSheet } from './device.jsx';
import { Button, Confirm, KindIcon, Sheet } from './ui.jsx';

const SEARCH = 240; // seconds
const LINES = {
  joining: 'Getting to know it. Keep it close, and press its button now and then.',
  failed: 'It didn’t finish. Bring it closer, wake it with its button, then try again.',
  unused: 'On the network, but the app has no use for it yet. Remotes and wall buttons are like that.',
  gone: 'It left the network. Search again to add it back, and it keeps its room.',
};
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

export function NetworkDevices({ c, home }) {
  const [about, setAbout] = useState(null);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState('');
  const [open, setOpen] = useState(null);
  const [removing, setRemoving] = useState(null);
  const searching = useRef(false);
  const look = () => rpc('network.about', { id: c.id }).then((a) => { setAbout(a); setProblem(''); searching.current = a.seconds > 0; return a; }, (e) => { setProblem(e.message); });
  useEffect(() => {
    let timer;
    let here = true;
    const again = () => look().then(() => { if (here) timer = setTimeout(again, 1000); });
    again();
    // Nobody is watching any more, so don't let strangers in.
    return () => { here = false; clearTimeout(timer); if (searching.current) rpc('network.open', { id: c.id, seconds: 0 }).catch(() => {}); };
  }, [c.id]);
  const act = async (name, args, done) => { setBusy(args.deviceId ?? name); await attempt(name, { id: c.id, ...args }, done); await look(); setBusy(''); };
  if (problem) return <p class="notice">{c.message || problem}</p>;
  if (!about) return <p class="looking" role="status"><span class="spinner" />Starting the network…</p>;
  const mine = (d) => home.devices.filter((x) => x.connId === c.id && d.parts.includes(x.nativeId));
  const rank = (d) => ['joining', 'failed', 'ready', 'gone', 'unused'].indexOf(d.state);
  const devices = [...about.devices].reverse().sort((a, b) => rank(a) - rank(b));
  return <div class="section network">
    {about.seconds > 0 ? <div class="pairing" role="status"><strong><span class="spinner" />{`Searching, ${clock(about.seconds)} left`}</strong>
      <p>Put the device in pairing mode now. For most, hold the button for 5 to 10 seconds until a light blinks. A new bulb only has to be switched on. Keep it within a few feet of the stick.</p>
      <Button onClick={() => act('network.open', { seconds: 0 })} busy={busy === 'network.open'}>Stop searching</Button></div>
      : <div><Button tone="primary" icon={Search} busy={busy === 'network.open'} onClick={() => act('network.open', { seconds: SEARCH })}>Search for new devices</Button></div>}
    {!devices.length && about.seconds === 0 && <p class="muted">{`There’s nothing on your ${c.network.word} network yet. Start with a plug or a bulb: those pass on the signal of the devices you add later.`}</p>}
    {devices.length > 0 && <ul class="list parts-list">{devices.map((d) => { const own = mine(d); const [first] = own; return <li key={d.id}>
      <button type="button" class="list-main" disabled={!first} onClick={() => setOpen(first.id)}><span class="disc">{d.state === 'joining' ? <span class="spinner" aria-hidden="true" /> : first ? <KindIcon device={first} /> : <Radio size={22} aria-hidden="true" />}</span>
        <span><strong>{own.map((x) => x.name).join(', ') || d.name}</strong><span class="muted">{LINES[d.state] ?? d.model}</span></span></button>
      {first && d.state === 'ready' && <select aria-label={`Room for ${first.name}`} value={first.roomId ?? ''} onChange={async (e) => { const roomId = e.currentTarget.value || null; for (const x of own) await attempt('device.update', { id: x.id, roomId }); }}><option value="">No room yet</option>{home.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}
      {d.state === 'failed' && <Button icon={RefreshCw} busy={busy === d.id} onClick={() => act('network.retry', { deviceId: d.id })}>Try again</Button>}
      {d.state !== 'joining' && <button type="button" class="round" aria-label={`Remove ${first?.name ?? d.name}`} onClick={() => setRemoving({ ...d, name: first?.name ?? d.name })}><Trash2 size={18} /></button>}</li>; })}</ul>}
    {devices.some((d) => d.state === 'ready') && <p class="help">Tap a device to change its name.</p>}
    {open && <DeviceSheet id={open} home={home} onClose={() => setOpen(null)} />}
    {removing && <Confirm title={`Remove ${removing.name}?`} text="It leaves the network and disappears from rooms, activities, scenes and automations. To use it again, add it like a new device." yes="Remove" onYes={() => act('network.remove', { deviceId: removing.id }, `${removing.name} removed`)} onClose={() => setRemoving(null)} />}
  </div>;
}

export function NetworkButton({ c }) {
  const [open, setOpen] = useState(false);
  return <><Button tone="primary" icon={Radio} onClick={() => setOpen(true)}>Add devices</Button>{open && <NetworkSheet c={c} onClose={() => setOpen(false)} />}</>;
}

function NetworkSheet({ c, onClose }) {
  return <Sheet wide title={`${c.network.word} network`} sub={c.name} onClose={onClose}><NetworkDevices c={c} home={app.home} /></Sheet>;
}
