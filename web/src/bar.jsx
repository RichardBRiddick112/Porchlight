// The bar along the bottom: activities and the things a home does, in the order the household likes.
import { useEffect, useRef, useState } from 'preact/hooks';
import { ArrowDown, ArrowUp, Blinds, Fan, Lightbulb, Music, Plug, Plus, ShieldCheck, Thermometer } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { attempt } from './client.js';
import { PageForm } from './custom-page.jsx';
import { Icon } from './icons.jsx';
import { liveLook } from './live-icons.jsx';
import { recent, used } from './recent.js';
import { DeviceSheet } from './device.jsx';
import { Button, Empty, KindIcon } from './ui.jsx';
import { isOn, listedAs, shortActivity, temp } from './words.js';
import { ActivityIcon, RoomPicker, openActivity, sameActivities } from './zones.jsx';

const ORDER = ['light', 'scenes', 'fan', 'switch', 'tv', 'receiver', 'media', 'climate', 'cover', 'garage', 'lock', 'vacuum', 'camera', 'sensor'];
export const visible = (home) => home.devices.filter((d) => !d.hidden).sort((a, b) => ORDER.indexOf(listedAs(a)) - ORDER.indexOf(listedAs(b)) || ORDER.indexOf(b.kind) - ORDER.indexOf(a.kind) || a.order - b.order);
/** Streaming boxes belong with the TV, not with the speakers. */
export const isMusic = (d) => d.kind === 'media' && !d.meta.box;
export const isScreen = (d) => d.kind === 'tv' || d.kind === 'receiver' || Boolean(d.meta.box);
export const safety = (d) => d.kind === 'lock' || isGarage(d) || (d.kind !== 'camera' && ['contact', 'leak', 'smoke', 'motion', 'alarm'].some((k) => d.state[k] !== undefined));

export const isOpenGarage = (d) => isGarage(d) && d.state.position > 0;

/** The things a home does. Each one is a button in the bar and a page of its own. */
export const SERVICES = {
  music: { name: 'Music', icon: Music, has: isMusic, active: isOn },
  lights: { name: 'Lighting', icon: Lightbulb, has: (d) => ['light', 'scenes'].includes(listedAs(d)), active: isOn },
  shades: { name: 'Shades', icon: Blinds, has: (d) => listedAs(d) === 'cover', active: (d) => d.state.position > 0 },
  security: { name: 'Security', icon: ShieldCheck, has: (d) => safety(d) || (d.kind === 'camera' && !d.offSecurity), active: (d) => isOpenGarage(d) || d.state.locked === false || d.state.contact === false || d.state.leak || d.state.smoke || d.state.alarm },
  climate: { name: 'Climate', icon: Thermometer, has: (d) => d.kind === 'climate' || (d.kind === 'sensor' && d.state.temperature !== undefined), active: (d) => d.kind === 'climate' && d.state.mode !== 'off' },
  fans: { name: 'Fans', icon: Fan, has: (d) => listedAs(d) === 'fan', active: isOn },
  plugs: { name: 'Plugs', icon: Plug, has: (d) => listedAs(d) === 'switch' && !safety(d), active: isOn },
};
// "TV" alone could be the TV itself, which can have a button of its own.
const TAKEN = [...Object.values(SERVICES).map((s) => s.name.toLowerCase()), 'tv'];

/** "Watch Apple TV" is "Apple TV" here. "Watch TV" keeps its full name. */
function barName(group) {
  const name = group.map(({ a }) => a.name).reduce((x, y) => (y.length < x.length ? y : x));
  const short = shortActivity(name);
  return TAKEN.includes(short.toLowerCase()) ? name : short.replace(/^./, (c) => c.toUpperCase());
}

/** Every button, in the arranged order. `keys` are the names it's saved under: one for each room's version of an activity. */
function arranged(home) {
  const devices = visible(home);
  const items = [
    ...sameActivities(home).map((group) => ({ keys: group.map(({ a }) => `activity:${a.id}`), name: barName(group), group, on: group.some(({ a, room }) => home.current[room.id] === a.id), look: liveLook(group[0].a.icon, devices.filter((d) => group.some(({ a }) => a.deviceIds.includes(d.id)))) })),
    ...home.customPages.map((p) => ({ keys: [`page:${p.id}`], name: p.name, page: p })),
    ...Object.entries(SERVICES).filter(([, s]) => devices.some(s.has)).map(([key, s]) => ({ keys: [key], name: s.name, service: key, look: liveLook(key, devices.filter(s.has), s.active), on: key === 'music' && devices.some((d) => s.has(d) && d.online && s.active(d)) })),
    // Single devices are only here when someone ticked that in their settings.
    ...devices.filter((d) => d.inBar).map((d) => ({ keys: [`device:${d.id}`], name: d.name, device: d, on: d.online && isOn(d) })),
  ];
  // Buttons that haven't been arranged yet: activities come first, the rest last.
  const place = placeIn(home.home.bar?.order ?? []);
  return sortBy(items, (x) => place(x) ?? (x.group || x.page ? -1 : Infinity));
}
const placeIn = (list) => (item) => { const at = list.findIndex((k) => item.keys.includes(k)); return at < 0 ? null : at; };
const sortBy = (items, of) => items.map((x) => [of(x), x]).sort(([a], [b]) => (a === b ? 0 : a - b)).map(([, x]) => x);

const ItemIcon = ({ item, ...rest }) => { if (item.group) return <ActivityIcon activity={item.group[0].a} {...rest} />; if (item.page) return <Icon name={item.page.icon} {...rest} />; if (item.device) return <KindIcon device={item.device} {...rest} />; const I = SERVICES[item.service].icon; return <I aria-hidden="true" {...rest} />; };

/** The thermostats that know how warm it is, each with the name of its room, or its own when it shares that room with another. */
function readings(home) {
  const list = visible(home).filter((d) => d.kind === 'climate' && d.online && d.state.temperature !== undefined);
  const nameOf = (d) => (list.filter((x) => x.roomId === d.roomId).length > 1 ? null : home.rooms.find((r) => r.id === d.roomId)?.name) ?? d.name;
  return list.map((d) => ({ id: d.id, name: nameOf(d), temp: temp(d.state.temperature, home.home.units) }));
}

/** Climate shows the temperature instead of an icon. Several thermostats take turns, and the room says whose it is. */
function ClimateFace({ list }) {
  const [turn, setTurn] = useState(0);
  const many = list.length > 1;
  useEffect(() => {
    if (!many) return undefined;
    const t = setInterval(() => setTurn((n) => n + 1), 4000);
    return () => clearInterval(t);
  }, [many]);
  const now = list[turn % list.length];
  return <><strong class="bar-temp" key={`t-${now.id}`}>{now.temp}</strong><span>{many ? <b class="bar-turns">{list.map((r) => <span key={r.id} class={r === now ? 'is-now' : ''}>{r.name}</span>)}</b> : <b>Climate</b>}</span></>;
}

/** The dot means that it's playing. Buttons that change along with the home say it with their icon. */
function Face({ item: x }) {
  const [I, props] = x.look ?? [];
  return <>{I ? <I size={30} strokeWidth={1.35} aria-hidden="true" {...props} /> : <ItemIcon item={x} size={30} strokeWidth={1.35} />}<span>{x.on && !x.look && <i aria-label="On" role="img" />}<b>{x.name}</b></span></>;
}

/** @param props.service the page that's open, if it's one of the services. props.zone is the room whose activity is on screen, props.watching the camera activity that is. */
export function BottomBar({ home, service, zone, watching }) {
  const [asking, setAsking] = useState(null);
  const [openId, setOpen] = useState(null);
  const bar = useRef();
  const lastFirst = Boolean(home.home.bar?.recent);
  const place = placeIn(recent());
  const items = lastFirst ? sortBy(arranged(home), (x) => place(x) ?? Infinity) : arranged(home);
  const first = items[0]?.keys[0];
  useEffect(() => { if (Object.hasOwn(SERVICES, service)) used(service); }, [service]);
  useEffect(() => { if (lastFirst && bar.current) bar.current.scrollLeft = 0; }, [lastFirst, first]);
  // A mouse wheel only scrolls up and down, so turn that into sideways.
  const warm = readings(home);
  const wheel = (e) => { if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY; };
  if (!items.length) return null;
  return <>
    <nav class="services" aria-label="Activities and controls" ref={bar} onWheel={wheel}>{items.map((x) => {
      const showTemp = x.service === 'climate' && warm.length > 0;
      const inside = showTemp ? <ClimateFace list={warm} /> : <Face item={x} />;
      const words = x.look?.[2] ? `${x.name}, ${x.look[2]}` : undefined;
      if (x.service) return <a key={x.keys[0]} href={`#/see/${x.service}`} aria-label={showTemp ? `Climate, ${warm.map((r) => `${r.name} ${r.temp}`).join(', ')}` : words} aria-current={service === x.service ? 'page' : undefined}>{inside}</a>;
      if (x.page) return <a key={x.keys[0]} href={`#/page/${x.page.id}`} onClick={() => used(x.keys[0])}>{inside}</a>;
      if (x.device) return <button type="button" key={x.keys[0]} aria-haspopup="dialog" onClick={() => { used(x.keys[0]); setOpen(x.device.id); }}>{inside}</button>;
      const here = x.group.some(({ a, room }) => a.id === watching || room.id === zone && home.current[zone] === a.id);
      return <button type="button" key={x.keys[0]} aria-label={words} aria-current={here ? 'page' : undefined} onClick={() => (x.group.length > 1 ? setAsking(x) : openActivity(home, x.group[0].a))}>{inside}</button>;
    })}</nav>
    {asking && <RoomPicker home={home} name={asking.name} group={asking.group} onClose={() => setAsking(null)} />}
    {openId && <DeviceSheet id={openId} home={home} onClose={() => setOpen(null)} />}
  </>;
}

export function BarSection({ home }) {
  const items = arranged(home);
  const [making, setMaking] = useState(false);
  const own = <><Button tone="primary" icon={Plus} onClick={() => setMaking(true)}>Add a page of your own</Button>{making && <PageForm onClose={() => setMaking(false)} />}</>;
  const move = (i, by) => {
    const next = [...items];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    attempt('home.bar', { order: next.flatMap((x) => x.keys) });
  };
  if (!items.length) return <Empty icon={Lightbulb} title="Nothing in the bar yet" text="Its buttons appear when you add devices, activities and pages of your own.">{own}</Empty>;
  return <>
    <div>{own}<p class="help">It starts blank. Give it a name and an icon, then fill it with your own buttons.</p></div>
    <ul class="ticks"><li><label><input type="checkbox" checked={Boolean(home.home.bar?.recent)} onChange={(e) => attempt('home.bar', { recent: e.currentTarget.checked })} />
      <span>Move the most recently used to the far left<span class="muted">Each phone and computer remembers its own.</span></span></label></li></ul>
    <p>{home.home.bar?.recent ? 'Buttons you haven’t used yet follow in this order.' : 'The top one is on the far left. Use the arrows to move a button.'} To add a single device, such as a TV, open it under <a href="#/settings/devices">Devices</a> and tick “Show on the bottom bar”.</p>
    <ul class="list">{items.map((x, i) => <li key={x.keys[0]}>
      <div class="list-main"><span class="disc"><ItemIcon item={x} size={22} /></span><span><strong>{x.name}</strong>{x.group && <span class="muted">Activity, {x.group.map(({ room }) => room.name).join(' and ')}</span>}{x.page && <span class="muted"><a href={`#/page/${x.page.id}`}>Your own page</a></span>}{x.device && <span class="muted">Device{home.rooms.filter((r) => r.id === x.device.roomId).map((r) => `, ${r.name}`)}</span>}</span></div>
      <button type="button" class="round" aria-label={`Move ${x.name} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={20} aria-hidden="true" /></button>
      <button type="button" class="round" aria-label={`Move ${x.name} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown size={20} aria-hidden="true" /></button></li>)}</ul>
  </>;
}
