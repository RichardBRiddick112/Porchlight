import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, ArrowUpDown, Blinds, ChevronRight, Fan, House, Lightbulb, LightbulbOff, Lock, Music, Pause, Plug, Plus, Power, Radar, ShieldAlert, ShieldCheck, Thermometer, Tv } from 'lucide-preact';
import { app, attempt, command, group } from './client.js';
import { DeviceSheet, QuickRow, Tile } from './device.jsx';
import { goTo } from './route.js';
import { RoomSheet } from './settings.jsx';
import { ActivityBar } from './zones.jsx';
import { Backdrop } from './backdrop.jsx';
import { Button, Confirm, Empty, PageHead, ROOM_ICONS, Sheet, Switch } from './ui.jsx';
import { isOn, temp } from './words.js';

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const ORDER = ['light', 'fan', 'switch', 'tv', 'receiver', 'media', 'climate', 'cover', 'lock', 'sensor'];
const visible = (home) => home.devices.filter((d) => !d.hidden).sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.order - b.order);
/** Streaming boxes belong with the TV, not with the speakers. */
const isMusic = (d) => d.kind === 'media' && !d.meta.box;
const isScreen = (d) => d.kind === 'tv' || d.kind === 'receiver' || Boolean(d.meta.box);
const safety = (d) => d.kind === 'lock' || ['contact', 'leak', 'smoke', 'motion'].some((k) => d.state[k] !== undefined);

/** The things a home does. Each one is a button in the bottom row and a page of its own. */
export const SERVICES = {
  music: { name: 'Music', icon: Music, has: isMusic, active: isOn },
  lights: { name: 'Lighting', icon: Lightbulb, has: (d) => d.kind === 'light', active: isOn },
  shades: { name: 'Shades', icon: Blinds, has: (d) => d.kind === 'cover', active: (d) => d.state.position > 0 },
  security: { name: 'Security', icon: ShieldCheck, has: safety, active: (d) => d.state.locked === false || d.state.contact === false || d.state.leak || d.state.smoke },
  climate: { name: 'Climate', icon: Thermometer, has: (d) => d.kind === 'climate' || (d.kind === 'sensor' && d.state.temperature !== undefined), active: (d) => d.kind === 'climate' && d.state.mode !== 'off' },
  tv: { name: 'TV', icon: Tv, has: isScreen, active: isOn },
  fans: { name: 'Fans', icon: Fan, has: (d) => d.kind === 'fan', active: isOn },
  plugs: { name: 'Plugs', icon: Plug, has: (d) => d.kind === 'switch', active: isOn },
};

export function ServiceBar({ home, current }) {
  const devices = visible(home);
  const shown = Object.entries(SERVICES).filter(([, s]) => devices.some(s.has));
  if (!shown.length) return null;
  return <nav class="services" aria-label="What to control">{shown.map(([key, s]) => {
    const on = devices.some((d) => s.has(d) && d.online && s.active(d));
    return <a key={key} href={`#/see/${key}`} aria-current={current === key ? 'page' : undefined}><s.icon size={30} strokeWidth={1.35} aria-hidden="true" /><span>{on && <i aria-label="On" role="img" />}{s.name}</span></a>;
  })}</nav>;
}

/** What's being watched or listened to: running activities first, then anything playing outside of one. */
function playing(home) {
  const live = visible(home).filter((d) => d.online && isOn(d));
  const activities = home.rooms.map((r) => home.activities.find((a) => a.id === home.current[r.id])).filter(Boolean);
  const used = new Set(activities.flatMap((a) => [...a.deviceIds, a.volumeId]));
  return { activities, music: live.filter((d) => isMusic(d) && !used.has(d.id)), screens: live.filter((d) => isScreen(d) && !used.has(d.id)) };
}

/** What's playing in one plain sentence, and anything urgent on its own. */
function headline(home) {
  const urgent = visible(home).filter((d) => d.online && (d.state.leak || d.state.smoke)).map((d) => `${d.state.smoke ? 'Smoke' : 'Water'} detected: ${d.name}`);
  const { activities, music, screens } = playing(home);
  // "Watch Apple TV" reads better here as "Apple TV", and "Listen to music" as "music".
  const names = activities.map((a) => a.name.replace(/^(watch|play|listen to)( an?| the)? (?=\S)/i, ''));
  const on = [...new Set([...names, ...(music.length ? ['music'] : []), ...(screens.length ? ['TV'] : [])])];
  const text = on.length ? `${list(on)} ${on.length > 1 ? 'are' : 'is'} on`.replace(/^./, (c) => c.toUpperCase()) : 'Nothing is playing';
  return { urgent, text, busy: on.length > 0 };
}

/** The big glass tiles: what matters most, readable from across the room. */
function statusTiles(home) {
  const live = visible(home).filter((d) => d.online);
  const out = [];
  const lights = live.filter((d) => d.kind === 'light');
  if (lights.length) {
    const on = lights.filter(isOn);
    const rooms = new Set(on.map((d) => d.roomId).filter(Boolean)).size;
    out.push({ to: 'lights', icon: on.length ? Lightbulb : LightbulbOff, title: on.length ? count(on.length, 'light') + ' on' : 'Lights off', text: on.length ? (rooms ? `In ${count(rooms, 'room')}` : 'Tap to see them') : 'In every room' });
  }
  const guard = live.filter(safety);
  if (guard.length) {
    const open = guard.filter((d) => d.state.contact === false || d.state.locked === false);
    const doors = guard.some((d) => d.kind === 'lock' || d.state.contact !== undefined);
    out.push({ to: 'security', alert: open.length > 0, icon: open.length ? ShieldAlert : ShieldCheck, title: open.length ? 'Check doors' : doors ? 'Home secure' : 'All clear', text: open.length ? open.map((d) => `${d.name} ${d.kind === 'lock' ? 'unlocked' : 'open'}`).join(', ') : doors ? 'Closed and locked' : 'Nothing to report' });
  }
  const heat = live.find((d) => d.kind === 'climate' && d.state.temperature !== undefined) ?? live.find((d) => d.state.temperature !== undefined);
  if (heat) out.push({ to: 'climate', icon: Thermometer, title: `${temp(heat.state.temperature, home.home.units)} inside`, text: heat.state.target !== undefined ? `Set to ${temp(heat.state.target, home.home.units)}` : heat.name });
  const playing = live.find((d) => isMusic(d) && isOn(d));
  if (playing) out.push({ to: 'music', icon: Music, title: playing.state.title || 'Music playing', text: playing.name });
  return out;
}

const LOOSE = { id: 'none', name: 'Not in a room yet', icon: 'home' };
const lightLine = (lights) => { const on = lights.filter((d) => d.online && isOn(d)).length; return !lights.some((d) => d.online) ? 'Not responding' : !on ? 'All off' : on === lights.length ? (['', 'On', 'Both on'][on] ?? `All ${on} on`) : `${on} of ${lights.length} on`; };
function setLights(room, lights, on) {
  if (room.id !== 'none') return group({ target: 'lights', roomId: room.id, on });
  return Promise.all(lights.filter((d) => d.online).map((d) => command(d, { on })));
}
const RoomSwitch = ({ room, lights }) => lights.some((d) => d.online) && <Switch on={lights.some((d) => d.online && isOn(d))} label={`All lights, ${room.name}`} onChange={(on) => setLights(room, lights, on)} />;

/** Lighting as a list of rooms. The switch does the whole room, and the name opens its lights one by one. */
function LightRooms({ home, onOpen }) {
  const [inside, setInside] = useState(null);
  const lights = visible(home).filter((d) => d.kind === 'light');
  const rooms = [...home.rooms.map((r) => [r, lights.filter((d) => d.roomId === r.id)]), [LOOSE, lights.filter((d) => !home.rooms.some((r) => r.id === d.roomId))]].filter(([, ds]) => ds.length);
  const picked = rooms.find(([r]) => r.id === inside);
  return <>
    <ul class="light-rooms">{rooms.map(([r, ds]) => { const I = ROOM_ICONS[r.icon] ?? House; return <li key={r.id} class={`quick ${ds.some((d) => d.online && isOn(d)) ? 'is-on' : ''}`}>
      <div class="quick-top"><button type="button" class="list-main" onClick={() => setInside(r.id)} aria-label={`${r.name}, ${lightLine(ds)}. Show each light`}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{r.name}</strong><span class="muted">{lightLine(ds)}</span></span><ChevronRight size={20} aria-hidden="true" /></button><RoomSwitch room={r} lights={ds} /></div></li>; })}</ul>
    {picked && <Sheet title={picked[0].id === 'none' ? 'Lights without a room' : `${picked[0].name} lights`} sub="Tap a name for all its controls." onClose={() => setInside(null)}>
      {picked[1].length > 1 && <div class="row-line big-power"><span>All lights</span><RoomSwitch room={picked[0]} lights={picked[1]} /></div>}
      <ul class="light-rooms">{picked[1].map((d) => <QuickRow key={d.id} device={d} onOpen={onOpen} />)}</ul>
    </Sheet>}
  </>;
}

/** What's playing, with its volume. Lights and the rest have pages of their own. */
function OnNow({ home, onOpen, onClose }) {
  const { activities, music, screens } = playing(home);
  const [seen] = useState(() => new Set());
  // Something paused or switched off here stays in the list, so it can be started again.
  for (const d of [...music, ...screens]) seen.add(d.id);
  const used = new Set(activities.flatMap((a) => [...a.deviceIds, a.volumeId]));
  const rest = visible(home).filter((d) => seen.has(d.id) && !used.has(d.id));
  const row = (d, plain) => <QuickRow key={d.id} device={d} plain={plain} onOpen={onOpen} />;
  return <Sheet title="Playing now" sub="Tap a name for all its controls." onClose={onClose}>
    {activities.map((a) => {
      const devices = [...new Set([a.volumeId, a.controlId, ...a.deviceIds])].map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
      return <section class="on-now" key={a.id}>
        <div class="row-line"><div><h3>{a.name}</h3><p class="muted">{home.rooms.find((r) => r.id === a.roomId)?.name}</p></div>
          <div class="card-actions"><Button onClick={() => goTo(`#/zone/${a.roomId}`)}>Remote</Button><Button icon={Power} onClick={() => attempt('activity.stop', { roomId: a.roomId })}>Off</Button></div></div>
        <ul>{devices.map((d) => row(d, d.id !== a.volumeId))}</ul></section>;
    })}
    {[['Music', isMusic], ['TV', isScreen]].map(([name, is]) => [name, rest.filter(is)]).filter(([, ds]) => ds.length).map(([name, ds]) => <section class="on-now" key={name}><h3>{name}</h3><ul>{ds.map((d) => row(d))}</ul></section>)}
    {!activities.length && !rest.length && <p class="muted">Nothing is playing.</p>}
  </Sheet>;
}

export function HomePage() {
  const { home } = app;
  const [openId, setOpen] = useState(null);
  const [asking, setAsking] = useState(false);
  const owner = home.user.role === 'owner';
  const devices = visible(home);
  const favorites = devices.filter((d) => d.favorite);
  const { urgent, text, busy } = headline(home);
  const [showing, setShowing] = useState(false);
  return <div class="front">
    <Backdrop home={home} />
    <div class={`front-main ${favorites.length ? 'has-more' : ''}`}>
      <h1>{home.home.name}</h1>
      {busy ? <button type="button" class="front-line" aria-haspopup="dialog" onClick={() => setShowing(true)}>{text}<ChevronRight size={22} aria-hidden="true" /></button> : <p class="front-line">{devices.length ? text : 'Nothing connected yet'}</p>}
      {urgent.map((u) => <p key={u} class="front-alarm" role="alert">{u}</p>)}
      {!devices.length && (owner ? <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add your first device</a> : <p>Ask the owner of this home to add some devices.</p>)}
      <ActivityBar home={home} />
      {devices.length > 0 && <>
        <ul class="glass-tiles">{statusTiles(home).map((t) => <li key={t.to}><a href={`#/see/${t.to}`} class={t.alert ? 'is-alert' : ''}><t.icon size={34} strokeWidth={1.3} aria-hidden="true" /><strong>{t.title}</strong><span>{t.text}</span></a></li>)}</ul>
        <Button class="btn-glass" icon={Power} onClick={() => setAsking(true)}>Turn everything off</Button>
      </>}
    </div>
    {favorites.length > 0 && <section class="front-favorites" aria-label="Favorites"><h2>Favorites</h2><div class="tiles">{favorites.map((d) => <Tile key={d.id} device={d} onOpen={setOpen} />)}</div></section>}
    {showing && <OnNow home={home} onOpen={setOpen} onClose={() => setShowing(false)} />}
    {asking && <Confirm title="Turn everything off?" text="This switches off lights, fans, TVs and music. Plugs marked “leave alone” stay on." yes="Turn everything off" danger={false} onYes={() => group({ target: 'everything', on: false })} onClose={() => setAsking(false)} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </div>;
}

/** Tiles under a heading for each room. */
function ByRoom({ home, devices, onOpen }) {
  const groups = [...home.rooms.map((r) => [r, devices.filter((d) => d.roomId === r.id)]), [{ id: 'none', name: 'Not in a room yet', icon: 'home' }, devices.filter((d) => !home.rooms.some((r) => r.id === d.roomId))]];
  return groups.filter(([, ds]) => ds.length).map(([r, ds]) => { const I = ROOM_ICONS[r.icon] ?? House; return (
    <section class="room" key={r.id}><header><h2><I size={22} aria-hidden="true" />{r.name}</h2></header><div class="tiles">{ds.map((d) => <Tile key={d.id} device={d} onOpen={onOpen} />)}</div></section>); });
}

/** The rows on a room's page. Every kind of device belongs to exactly one. */
const TYPES = {
  lights: ['Lights', Lightbulb, ['light']], fans: ['Fans', Fan, ['fan']], media: ['Media players', Tv, ['tv', 'receiver', 'media']], climate: ['Climate', Thermometer, ['climate']],
  shades: ['Shades', Blinds, ['cover']], plugs: ['Plugs', Plug, ['switch']], locks: ['Locks', Lock, ['lock']], sensors: ['Sensors', Radar, ['sensor']],
};
/** The order this room uses. Kinds that aren't in a saved order go last. */
const rowOrder = (home, room) => [...new Set([...(room.rows ?? home.home.rows ?? []).filter((k) => TYPES[k]), ...Object.keys(TYPES)])];
const rowsOf = (home, room, devices) => rowOrder(home, room).map((key) => [key, devices.filter((d) => TYPES[key][2].includes(d.kind))]).filter(([, ds]) => ds.length);

function ByType({ rows, onOpen }) {
  return rows.map(([key, ds]) => { const [name, I] = TYPES[key]; return (
    <section class="room" key={key}><header><h2><I size={22} aria-hidden="true" />{name}</h2></header><div class="tiles">{ds.map((d) => <Tile key={d.id} device={d} onOpen={onOpen} />)}</div></section>); });
}

/** Moves whole rows up and down. Each move is saved right away. */
function ArrangeRows({ home, room, rows, onDone }) {
  const move = (i, by) => {
    const order = rowOrder(home, room);
    const [a, b] = [order.indexOf(rows[i][0]), order.indexOf(rows[i + by][0])];
    [order[a], order[b]] = [order[b], order[a]];
    attempt('room.rows', { id: room.id, rows: order });
  };
  return <section class="arrange">
    <p>Use the arrows to move a row up or down.</p>
    <ul class="list">{rows.map(([key, ds], i) => { const [name, I] = TYPES[key]; return <li key={key}>
      <div class="list-main"><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{name}</strong><span class="muted">{ds.map((d) => d.name).join(', ')}</span></span></div>
      <button type="button" class="round" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={20} aria-hidden="true" /></button>
      <button type="button" class="round" aria-label={`Move ${name} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown size={20} aria-hidden="true" /></button></li>; })}</ul>
    <div class="button-row"><Button tone="primary" onClick={onDone}>Done</Button>{home.rooms.length > 1 && <Button onClick={() => attempt('room.rows', { id: room.id, rows: rowOrder(home, room), everywhere: true }, 'Every room now uses this order')}>Use this order in every room</Button>}</div>
  </section>;
}

function serviceActions(key, devices) {
  const live = devices.filter((d) => d.online);
  if (key === 'lights') return <><Button icon={LightbulbOff} disabled={!live.some(isOn)} onClick={() => group({ target: 'lights', on: false })}>All off</Button><Button icon={Lightbulb} disabled={live.every(isOn)} onClick={() => group({ target: 'lights', on: true })}>All on</Button></>;
  if (key === 'shades') return <><Button onClick={() => group({ target: 'shades', on: true })}>Open all</Button><Button onClick={() => group({ target: 'shades', on: false })}>Close all</Button></>;
  if (key === 'security' && live.some((d) => d.kind === 'lock')) return <Button icon={Lock} disabled={!live.some((d) => d.state.locked === false)} onClick={() => group({ target: 'locks', on: true })}>Lock all doors</Button>;
  if (key === 'music') return <Button icon={Pause} disabled={!live.some(isOn)} onClick={() => group({ target: 'music', on: false })}>Pause all</Button>;
  return null;
}

export function ServicePage({ name }) {
  const { home } = app;
  const [openId, setOpen] = useState(null);
  const s = SERVICES[name];
  const devices = visible(home).filter(s.has);
  const on = devices.filter((d) => d.online && s.active(d)).length;
  const line = { security: on ? 'Something is open or unlocked.' : 'Everything is closed and locked.', climate: '', shades: on ? `${on} open` : 'All closed' }[name] ?? (on ? `${on} of ${devices.length} on` : 'All off');
  return <>
    <PageHead title={s.name} text={devices.length ? line : ''}>{serviceActions(name, devices)}</PageHead>
    {devices.length ? (name === 'lights' ? <LightRooms home={home} onOpen={setOpen} /> : <ByRoom home={home} devices={devices} onOpen={setOpen} />) : <Empty icon={s.icon} title={`No ${s.name.toLowerCase()} yet`} text="Devices you add show up here." />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </>;
}

const roomLine = (home, devices) => {
  const lights = devices.filter((d) => d.kind === 'light' && d.online);
  const warm = devices.find((d) => d.state.temperature !== undefined);
  const others = devices.filter((d) => ['tv', 'receiver', 'media', 'fan'].includes(d.kind) && d.online && isOn(d)).map((d) => d.name);
  return [lights.length && (lights.some(isOn) ? `${count(lights.filter(isOn).length, 'light')} on` : 'Lights off'), warm && temp(warm.state.temperature, home.home.units), ...others.slice(0, 2)].filter(Boolean).join(', ') || (devices.length ? count(devices.length, 'device') : 'No devices yet');
};

export function RoomsPage() {
  const { home } = app;
  const all = visible(home);
  const loose = all.filter((d) => !home.rooms.some((r) => r.id === d.roomId));
  const rooms = [...home.rooms, ...(loose.length ? [{ id: 'none', name: 'Not in a room yet', icon: 'home' }] : [])];
  return <>
    <PageHead title="Rooms">{home.user.role === 'owner' && <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add a device</a>}</PageHead>
    <ul class="room-cards">{rooms.map((r) => {
      const ds = r.id === 'none' ? loose : all.filter((d) => d.roomId === r.id);
      const I = ROOM_ICONS[r.icon] ?? House;
      const lit = ds.some((d) => d.kind === 'light' && d.online && isOn(d));
      return <li key={r.id}><a href={`#/rooms/${r.id}`} class={lit ? 'is-lit' : ''}><I size={32} strokeWidth={1.35} aria-hidden="true" /><span><strong>{r.name}</strong><span>{roomLine(home, ds)}</span></span><ChevronRight size={20} aria-hidden="true" /></a></li>;
    })}</ul>
    {!rooms.length && <Empty icon={House} title="No rooms yet" text="Add rooms in Settings to keep your devices organized." />}
  </>;
}

export function RoomPage({ id }) {
  const { home } = app;
  const [openId, setOpen] = useState(null);
  const [editing, setEditing] = useState(false);
  const [arranging, setArranging] = useState(false);
  const owner = home.user.role === 'owner' && id !== 'none';
  const room = id === 'none' ? { id, name: 'Not in a room yet' } : home.rooms.find((r) => r.id === id);
  if (!room) return <RoomsPage />;
  const devices = visible(home).filter((d) => (id === 'none' ? !home.rooms.some((r) => r.id === d.roomId) : d.roomId === id));
  const lights = devices.filter((d) => d.kind === 'light' && d.online);
  const on = lights.some(isOn);
  const rows = rowsOf(home, room, devices);
  return <>
    <PageHead title={room.name} text={roomLine(home, devices)} back={['#/rooms', 'Rooms']}>
      {lights.length > 1 && id !== 'none' && <Button icon={on ? LightbulbOff : Lightbulb} onClick={() => group({ target: 'lights', roomId: id, on: !on })}>{on ? 'Lights off' : 'Lights on'}</Button>}
      {owner && rows.length > 1 && !arranging && <Button icon={ArrowUpDown} onClick={() => setArranging(true)}>Arrange</Button>}
      {owner && <Button icon={Plus} onClick={() => setEditing(true)}>Add or remove devices</Button>}
    </PageHead>
    {devices.length ? (arranging ? <ArrangeRows home={home} room={room} rows={rows} onDone={() => setArranging(false)} /> : <ByType rows={rows} onOpen={setOpen} />) : <Empty icon={Lightbulb} title="Nothing in this room yet" text="Choose which of your devices belong here.">{owner && <Button tone="primary" onClick={() => setEditing(true)}>Choose devices</Button>}</Empty>}
    {editing && <RoomSheet room={room} home={home} onClose={() => setEditing(false)} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </>;
}
