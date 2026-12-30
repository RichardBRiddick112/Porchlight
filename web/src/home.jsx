import { useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, ArrowUpDown, Blinds, ChevronRight, Eye, EyeOff, Fan, RobotVacuum, House, Lightbulb, LightbulbOff, Lock, Pause, Pencil, Plug, Plus, Power, Radar, Thermometer, Tv, Cctv, Warehouse } from 'lucide-preact';
import { ANYWHERE } from '../../server/core/pages.js';
import { CameraWall } from './camera.jsx';
import { app, attempt, command, group } from './client.js';
import { DeviceSheet, QuickRow, Tile } from './device.jsx';
import { EditButton, EditHead, EditTools, ItemGrid, useFavorites, usePage } from './page-items.jsx';
import { HomeName } from './homes.jsx';
import { goTo } from './route.js';
import { DueButton } from './reminders.jsx';
import { RoomSheet } from './settings.jsx';
import { SERVICES, isMusic, isScreen, visible } from './bar.jsx';
import { Backdrop } from './backdrop.jsx';
import { openPlaying } from './zones.jsx';
import { unseen } from './summary.js';
import { Button, Choice, Empty, PageHead, ROOM_ICONS, Sheet, Switch } from './ui.jsx';
import { count, isOn, listedAs, looseName, shortActivity, temp } from './words.js';
import { VoiceButton } from './voice.jsx';

const list = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
/** What's being watched or listened to: running activities first, then anything playing outside of one. */
function playing(home) {
  const live = visible(home).filter((d) => d.online && isOn(d));
  const activities = home.rooms.map((r) => home.activities.find((a) => a.id === home.current[r.id])).filter(Boolean);
  const used = new Set(activities.flatMap((a) => [...a.deviceIds, a.volumeId]));
  return { activities, music: live.filter((d) => isMusic(d) && !used.has(d.id)), screens: live.filter((d) => isScreen(d) && !used.has(d.id)) };
}

/** What's playing in one plain sentence, and anything urgent on its own. */
function headline(home) {
  const urgent = home.reminders.alerts;
  const { activities, music, screens } = playing(home);
  const names = activities.map((a) => shortActivity(a.name));
  const on = [...new Set([...names, ...(music.length ? ['music'] : []), ...(screens.length ? ['TV'] : [])])];
  const text = on.length ? `${list(on)} ${on.length > 1 ? 'are' : 'is'} on`.replace(/^./, (c) => c.toUpperCase()) : 'Nothing is playing';
  return { urgent, text, busy: on.length > 0 };
}

const LOOSE = { id: 'none', name: 'Not in a room yet', icon: 'home' };
const bulbs = (devices) => devices.filter((d) => listedAs(d) === 'light');
const lightLine = (devices) => { const lights = bulbs(devices); if (!lights.length && devices.some((d) => d.online)) return 'Scenes'; const on = lights.filter((d) => d.online && isOn(d)).length; return !lights.some((d) => d.online) ? 'Not responding' : !on ? 'All off' : on === lights.length ? (['', 'On', 'Both on'][on] ?? `All ${on} on`) : `${on} of ${lights.length} on`; };
function setLights(room, lights, on) {
  if (room.id !== 'none') return group({ target: 'lights', roomId: room.id, on });
  return Promise.all(bulbs(lights).filter((d) => d.online).map((d) => command(d, { on })));
}
const RoomSwitch = ({ room, lights }) => bulbs(lights).some((d) => d.online) && <Switch on={lights.some((d) => d.online && isOn(d))} label={`All lights, ${room.name}`} onChange={(on) => setLights(room, lights, on)} />;

/** The rooms that have lights or scenes for them, each with its own. Those without a room come last. */
function litRooms(home) {
  const lights = visible(home).filter(SERVICES.lights.has);
  return [...home.rooms.map((r) => [r, lights.filter((d) => d.roomId === r.id)]), [LOOSE, lights.filter((d) => !home.rooms.some((r) => r.id === d.roomId))]].filter(([, ds]) => ds.length);
}

/** Lighting as a list of rooms. The switch does the whole room, and the name opens the page with its lights. */
const LightRooms = ({ home }) => <ul class="light-rooms">{litRooms(home).map(([r, ds]) => { const I = ROOM_ICONS[r.icon] ?? House; return <li key={r.id} class={`quick ${ds.some((d) => d.online && isOn(d)) ? 'is-on' : ''}`}>
  <div class="quick-top"><a href={`#/see/lights/${r.id}`} class="list-main" aria-label={`${r.name}, ${lightLine(ds)}. Show each light`}><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{r.name}</strong><span class="muted">{lightLine(ds)}</span></span><ChevronRight size={20} aria-hidden="true" /></a><RoomSwitch room={r} lights={ds} /></div></li>; })}</ul>;

/** The lights of one room. Everything about a light is on its own row, so there's nothing to open. */
export function LightRoomPage({ id }) {
  const { home } = app;
  const [room, lights] = litRooms(home).find(([r]) => r.id === id) ?? [];
  if (!room) return <ServicePage name="lights" />;
  return <>
    <PageHead voice={<VoiceButton head />} title={room.name} text={lightLine(lights)} back={['#/see/lights', 'Lighting']} icons>{bulbs(lights).length > 1 && <RoomSwitch room={room} lights={lights} />}</PageHead>
    <ul class="light-rooms">{lights.map((d) => <QuickRow key={d.id} device={d} />)}</ul>
  </>;
}

/** What's playing, with its volume. Lights and the rest have pages of their own. */
function OnNow({ home, onClose }) {
  const { activities, music, screens } = playing(home);
  const [seen] = useState(() => new Set());
  // Something paused or switched off here stays in the list, so it can be started again.
  for (const d of [...music, ...screens]) seen.add(d.id);
  const used = new Set(activities.flatMap((a) => [...a.deviceIds, a.volumeId]));
  const rest = visible(home).filter((d) => seen.has(d.id) && !used.has(d.id));
  const row = (d, plain, activity) => <QuickRow key={d.id} device={d} plain={plain} opens="Open its page" onOpen={() => (activity ? goTo(`#/zone/${activity.roomId}`) : openPlaying(home, d))} />;
  return <Sheet title="Playing now" sub="Tap a name to open its page." onClose={onClose}>
    {activities.map((a) => {
      const devices = [...new Set([a.volumeId, a.controlId, ...a.deviceIds])].map((id) => home.devices.find((d) => d.id === id)).filter(Boolean);
      return <section class="on-now" key={a.id}>
        <div class="row-line"><div><h3>{a.name}</h3><p class="muted">{home.rooms.find((r) => r.id === a.roomId)?.name}</p></div>
          <div class="card-actions"><Button onClick={() => goTo(`#/zone/${a.roomId}`)}>Remote</Button><Button icon={Power} onClick={() => attempt('activity.stop', { roomId: a.roomId })}>Off</Button></div></div>
        <ul>{devices.map((d) => row(d, d.id !== a.volumeId, a))}</ul></section>;
    })}
    {[['Music', isMusic], ['TV', isScreen]].map(([name, is]) => [name, rest.filter(is)]).filter(([, ds]) => ds.length).map(([name, ds]) => <section class="on-now" key={name}><h3>{name}</h3><ul>{ds.map((d) => row(d))}</ul></section>)}
    {!activities.length && !rest.length && <p class="muted">Nothing is playing.</p>}
  </Sheet>;
}

export function HomePage() {
  const { home } = app;
  const owner = home.user.role === 'owner';
  const devices = visible(home);
  const { urgent, text, busy } = headline(home);
  const [showing, setShowing] = useState(false);
  const mine = usePage(home, 'home');
  const shared = useFavorites(home);
  const edit = [mine, shared].find((e) => e.editing);
  const change = (next) => { edit?.done(); next.start(); };
  if (edit) return <EditFavorites key={edit.everyone} edit={edit} home={home} onSwitch={owner && (() => change(edit === mine ? shared : mine))} />;
  // Everyone's come first, so they're at the same place for the whole family.
  const items = [...shared.items.map((i) => ({ ...i, page: shared.page })), ...mine.items];
  return <div class="front">
    <Backdrop home={home} />
    <div class="front-main">
      <HomeName home={home} />
      <div class="front-top">{busy ? <button type="button" class="front-line" aria-haspopup="dialog" onClick={() => setShowing(true)}>{text}<ChevronRight size={22} aria-hidden="true" /></button> : <p class="front-line">{devices.length ? text : 'Nothing connected yet'}</p>}
        {items.length > 0 && <EditButton onClick={() => change(mine)} />}</div>
      {urgent.map((u) => <p key={u.key} class="front-alarm" role="alert">{u.title}<span>{u.text}</span></p>)}
      <DueButton home={home} />
      {!devices.length && (owner ? <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add your first device</a> : <p>Ask the owner of this home to add some devices.</p>)}
      {items.length > 0 ? <section class="favorites" aria-label="Favorites"><ItemGrid edit={{ ...mine, items }} home={home} /></section>
        : devices.length > 0 && <button type="button" class="front-add" onClick={() => change(mine)}><Plus size={22} aria-hidden="true" />Add favorites</button>}
    </div>
    {showing && <OnNow home={home} onClose={() => setShowing(false)} />}
  </div>;
}

/** Arranging the favorites takes the whole screen, like on every other page. @param props.onSwitch goes to the other list, for the owner */
function EditFavorites({ edit, home, onSwitch }) {
  return <div class="zone-live zone-watch is-plain is-editing">
    <header class="zone-head"><EditHead edit={edit} /></header>
    <div class="zone-tabs">{onSwitch && <Choice label="Whose favorites" value={edit.everyone} options={[{ value: false, name: 'Only mine' }, { value: true, name: 'For everyone' }]} onChange={(all) => { if (all !== edit.everyone) onSwitch(); }} />}
      <p class="muted">{edit.everyone ? 'Everyone in your home sees these, above their own.' : 'Only you see these on your home page.'}</p></div>
    <section class="page-buttons" aria-label="Favorites"><ItemGrid edit={edit} home={home} /></section>
    <EditTools edit={edit} home={home} roomId={ANYWHERE} />
  </div>;
}

/** Tiles under a heading for each room. */
function ByRoom({ home, devices, onOpen }) {
  const loose = devices.filter((d) => !home.rooms.some((r) => r.id === d.roomId));
  const groups = [...home.rooms.map((r) => [r, devices.filter((d) => d.roomId === r.id)]), [{ id: 'none', name: looseName(home, loose), icon: 'home' }, loose]];
  return <div class="rows">{groups.filter(([, ds]) => ds.length).map(([r, ds]) => { const I = ROOM_ICONS[r.icon] ?? House; return (
    <section class="room" key={r.id}><header><h2><I size={22} aria-hidden="true" />{r.name}</h2></header><div class="tiles">{ds.map((d) => <Tile key={d.id} device={d} onOpen={onOpen} />)}</div></section>); })}</div>;
}

/** The rows on a room's page. Every kind of device belongs to exactly one. */
const TYPES = {
  lights: ['Lights', Lightbulb, ['light', 'scenes']], fans: ['Fans', Fan, ['fan']], media: ['Media players', Tv, ['tv', 'receiver', 'media']], climate: ['Climate', Thermometer, ['climate']],
  shades: ['Shades', Blinds, ['cover']], plugs: ['Plugs', Plug, ['switch']], locks: ['Locks', Lock, ['lock']], vacuums: ['Robot vacuums', RobotVacuum, ['vacuum']], garage: ['Garage doors', Warehouse, ['garage']], cameras: ['Cameras', Cctv, ['camera']], sensors: ['Sensors', Radar, ['sensor']],
};
/** What a row is called. Not everything that switches is a plug: a tablet or a sprinkler isn't. */
const rowLabel = (key, devices) => (key === 'plugs' && devices.some((d) => d.kind === 'switch' && d.meta.icon) ? ['Switches', Power] : TYPES[key]);
/** The order this room uses. Kinds that aren't in a saved order go last. */
const rowOrder = (home, room) => [...new Set([...(room.rows ?? home.home.rows ?? []).filter((k) => TYPES[k]), ...Object.keys(TYPES)])];
const rowsOf = (home, room, devices) => rowOrder(home, room).map((key) => [key, devices.filter((d) => TYPES[key][2].includes(listedAs(d)))]).filter(([, ds]) => ds.length);

function ByType({ rows, onOpen }) {
  return <div class="rows">{rows.map(([key, ds]) => { const [name, I] = rowLabel(key, ds); return (
    <section class="room" key={key}><header><h2><I size={22} aria-hidden="true" />{name}</h2></header><div class="tiles">{ds.map((d) => <Tile key={d.id} device={d} onOpen={onOpen} />)}</div></section>); })}</div>;
}

/** Moves whole rows up and down. Each move is saved right away. */
function ArrangeRows({ home, room, rows, all, onDone }) {
  const [tab, setTab] = useState('show');
  const order = tab === 'order' && rows.length > 1;
  const show = async (list, on) => { for (const d of list) if (!await attempt('device.update', { id: d.id, offRoom: !on })) return; };
  // What an activity switches on and gives its input doesn't need a tile too.
  const handled = all.filter((d) => !d.offRoom && isScreen(d) && home.activities.some((a) => a.steps.some((s) => s.deviceId === d.id)));
  const move = (i, by) => {
    const next = rowOrder(home, room);
    const [a, b] = [next.indexOf(rows[i][0]), next.indexOf(rows[i + by][0])];
    [next[a], next[b]] = [next[b], next[a]];
    attempt('room.rows', { id: room.id, rows: next });
  };
  return <section class="arrange">
    {rows.length > 1 && <Choice label="What to change" value={order ? 'order' : 'show'} options={[{ value: 'show', name: 'Show or hide' }, { value: 'order', name: 'Order' }]} onChange={setTab} />}
    {!order && <><p>Tap a device to hide it from this page. Activities can still use it.</p>
    <div class="chips">{all.map((d) => <button type="button" key={d.id} aria-pressed={!d.offRoom} aria-label={`${d.name}, ${d.offRoom ? 'hidden' : 'shown'}`} onClick={() => show([d], Boolean(d.offRoom))}>{d.offRoom ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}{d.name}</button>)}</div>
    {handled.length > 0 && <div><Button icon={EyeOff} onClick={() => show(handled, false)}>Hide what activities handle</Button><p class="help">{handled.map((d) => d.name).join(', ')}</p></div>}</>}
    {order && <ul class="list">{rows.map(([key, ds], i) => { const [name, I] = rowLabel(key, ds); return <li key={key}>
      <div class="list-main"><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{name}</strong><span class="muted">{ds.map((d) => d.name).join(', ')}</span></span></div>
      <button type="button" class="round" aria-label={`Move ${name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={20} aria-hidden="true" /></button>
      <button type="button" class="round" aria-label={`Move ${name} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}><ArrowDown size={20} aria-hidden="true" /></button></li>; })}</ul>}
    <div class="button-row"><Button tone="primary" onClick={onDone}>Done</Button>{order && home.rooms.length > 1 && <Button onClick={() => attempt('room.rows', { id: room.id, rows: rowOrder(home, room), everywhere: true }, 'Every room now uses this order')}>Use this order in every room</Button>}</div>
  </section>;
}

function serviceActions(key, devices) {
  const live = devices.filter((d) => d.online);
  if (key === 'lights') return live.length > 0 && <><Button icon={LightbulbOff} disabled={!live.some(isOn)} onClick={() => group({ target: 'lights', on: false })}>All off</Button><Button icon={Lightbulb} disabled={live.every(isOn)} onClick={() => group({ target: 'lights', on: true })}>All on</Button></>;
  if (key === 'shades') return <><Button onClick={() => group({ target: 'shades', on: true })}>Open all</Button><Button onClick={() => group({ target: 'shades', on: false })}>Close all</Button></>;
  if (key === 'security' && live.some((d) => d.kind === 'lock')) return <Button icon={Lock} disabled={!live.some((d) => d.state.locked === false)} onClick={() => group({ target: 'locks', on: true })}>Lock all doors</Button>;
  if (key === 'music') return <Button icon={Pause} disabled={!live.some(isOn)} onClick={() => group({ target: 'music', on: false })}>Pause all</Button>;
  return null;
}

/** @param props.open a camera to open right away, for the Android app, which has no live pictures of its own */
export function ServicePage({ name, open = null }) {
  const { home } = app;
  const [openId, setOpen] = useState(open);
  const s = SERVICES[name];
  const all = visible(home).filter(s.has);
  // Cameras are pictures at the top, so they aren't in the list too.
  const [eyes, devices] = [all.filter((d) => d.kind === 'camera'), all.filter((d) => d.kind !== 'camera')];
  // Scenes are listed with the lights, but can't be on.
  const counted = devices.filter((d) => listedAs(d) !== 'scenes');
  const on = counted.filter((d) => d.online && s.active(d)).length;
  const line = { security: devices.some((d) => d.online && d.state.alarm) ? 'The alarm is going off.' : on ? 'Something is open or unlocked.' : devices.some(unseen) ? 'Everything the app can check is closed and locked.' : 'Everything is closed and locked.', climate: '', shades: on ? `${on} open` : 'All closed' }[name] ?? (on ? `${on} of ${counted.length} on` : counted.length ? 'All off' : '');
  return <>
    <PageHead voice={<VoiceButton head />} title={s.name} text={devices.length ? line : ''}>{serviceActions(name, counted)}</PageHead>
    {eyes.length > 0 && <CameraWall home={home} cameras={eyes} onOpen={setOpen} />}
    {eyes.length && !devices.length ? null : devices.length ? (name === 'lights' ? <LightRooms home={home} /> : <ByRoom home={home} devices={devices} onOpen={name === 'music' ? (id) => goTo(`#/play/${encodeURIComponent(id)}`) : setOpen} />) : <Empty icon={s.icon} title={`No ${s.name.toLowerCase()} yet`} text="Devices you add show up here." />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </>;
}

/** What a room's page shows. The owner can leave out what activities take care of, such as the receiver. */
const inRoom = (home, id) => visible(home).filter((d) => d.roomId === id && !d.offRoom);

const roomLine = (home, devices) => {
  const lights = devices.filter((d) => listedAs(d) === 'light' && d.online);
  const warm = devices.find((d) => d.state.temperature !== undefined);
  const others = devices.filter((d) => ['tv', 'receiver', 'media', 'fan'].includes(listedAs(d)) && d.online && isOn(d)).map((d) => d.name);
  return [lights.length && (lights.some(isOn) ? `${count(lights.filter(isOn).length, 'light')} on` : 'Lights off'), warm && temp(warm.state.temperature, home.home.units), ...others.slice(0, 2)].filter(Boolean).join(', ') || (devices.length ? count(devices.length, 'device') : 'Nothing to show');
};

export function RoomsPage() {
  const { home } = app;
  const all = visible(home);
  const loose = all.filter((d) => !home.rooms.some((r) => r.id === d.roomId));
  const rooms = [...home.rooms, ...(loose.length ? [{ id: 'none', name: looseName(home, loose), icon: 'home' }] : [])];
  return <>
    <PageHead title="Rooms">{home.user.role === 'owner' && <a class="btn btn-primary" href="#/add"><Plus size={20} aria-hidden="true" />Add a device</a>}</PageHead>
    <ul class="room-cards">{rooms.map((r) => {
      const ds = r.id === 'none' ? loose : inRoom(home, r.id);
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
  const room = id === 'none' ? { id, name: looseName(home, visible(home).filter((d) => !home.rooms.some((r) => r.id === d.roomId))) } : home.rooms.find((r) => r.id === id);
  if (!room) return <RoomsPage />;
  const devices = visible(home).filter((d) => (id === 'none' ? !home.rooms.some((r) => r.id === d.roomId) : d.roomId === id && !d.offRoom));
  const all = owner ? visible(home).filter((d) => d.roomId === id) : devices;
  const lights = devices.filter((d) => listedAs(d) === 'light' && d.online);
  const on = lights.some(isOn);
  const rows = rowsOf(home, room, devices);
  return <>
    <PageHead title={room.name} text={roomLine(home, devices)} back={['#/rooms', 'Rooms']} icons>
      {lights.length > 1 && id !== 'none' && <Button icon={on ? LightbulbOff : Lightbulb} onClick={() => group({ target: 'lights', roomId: id, on: !on })}>{on ? 'Lights off' : 'Lights on'}</Button>}
      {owner && all.length > 1 && !arranging && <Button icon={ArrowUpDown} onClick={() => setArranging(true)}>Arrange or hide</Button>}
      {owner && <><Button icon={Pencil} onClick={() => setEditing(true)}>Edit room</Button><Button tone="primary" icon={Plus} onClick={() => goTo(`#/add/${id}`)}>Add a device</Button></>}
    </PageHead>
    {arranging ? <ArrangeRows home={home} room={room} rows={rows} all={all} onDone={() => setArranging(false)} /> : devices.length ? <ByType rows={rows} onOpen={setOpen} /> : all.length ? <Empty icon={EyeOff} title="Everything here is hidden" text="Activities can still use these devices."><Button tone="primary" onClick={() => setArranging(true)}>Show devices</Button></Empty> : <Empty icon={Lightbulb} title="Nothing in this room yet" text={owner ? 'Add something new, or bring in a device you already have.' : 'The owner of this home can add devices here.'}>{owner && <Button tone="primary" icon={Plus} onClick={() => goTo(`#/add/${id}`)}>Add a device</Button>}</Empty>}
    {editing && <RoomSheet room={room} home={home} onClose={() => setEditing(false)} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </>;
}
