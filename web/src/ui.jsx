import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { Apple, Armchair, Baby, Bath, BatteryCharging, Bed, BedDouble, BedSingle, Bell, Bike, Blinds, BookOpen, Bot, Boxes, Briefcase, Building2, Cable, Car, Cctv, Check, ChefHat, ChevronLeft, CircleAlert, CircleDot, Clapperboard, Coffee, createLucideIcon, Disc3, DoorClosed, DoorOpen, Droplet, Droplets, Dumbbell, Ellipsis, Fan, Fence, Film, Flame, Flower2, Gamepad2, Gauge, GraduationCap, Hammer, Heater, House, Info, Lamp, LampDesk, Library, Lightbulb, Lock, LogOut, Luggage, Mail, Mailbox, Minus, Monitor, MonitorPlay, Moon, Music, Palette, PartyPopper, PawPrint, PersonStanding, Piano, Play, Plug, Plus, Power, Printer, Projector, Radio, RadioReceiver, Refrigerator, RobotVacuum, Search, Server, ShieldCheck, Shirt, ShowerHead, Siren, Sofa, SolarPanel, Sparkles, Speaker, Sprout, Sun, Sunset, Tablet, Thermometer, Toilet, ToyBrick, TreePalm, Trees, Tv, Umbrella, Utensils, Vault, Warehouse, WashingMachine, WavesLadder, Wine, X, Zap } from 'lucide-preact';
import { OWN_SHAPES } from './own-shapes.js';
import { isGarage } from '../../server/core/garage.js';

export const [Stairs, Fireplace, Grill] = ['Stairs', 'Fireplace', 'Grill'].map((name) => createLucideIcon(name, OWN_SHAPES[name]));

export const ROOM_ICONS = { sofa: Sofa, utensils: Utensils, bed: Bed, door: DoorOpen, bath: Bath, baby: Baby, briefcase: Briefcase, car: Car, trees: Trees, washer: WashingMachine, armchair: Armchair, home: House,
  kitchen: ChefHat, fridge: Refrigerator, 'guest-bed': BedDouble, 'single-bed': BedSingle, shower: ShowerHead, toilet: Toilet, closet: Shirt, storage: Boxes, stairs: Stairs, entrance: DoorClosed, fireplace: Fireplace, tv: Tv, cinema: Projector, games: Gamepad2, music: Music, piano: Piano, gym: Dumbbell, books: Library, desk: LampDesk, computer: Monitor, study: GraduationCap, toys: ToyBrick, art: Palette, coffee: Coffee, bar: Wine, lamp: Lamp, guests: Luggage, pets: PawPrint, plant: Sprout, garden: Flower2, patio: Umbrella, grill: Grill, pool: WavesLadder, 'palm-tree': TreePalm, fence: Fence, 'sun-room': Sun, garage: Warehouse, bike: Bike, workshop: Hammer, server: Server, boiler: Heater, office: Building2, mailbox: Mailbox, safe: Vault };
export const SCENE_ICONS = { sparkles: Sparkles, sun: Sun, moon: Moon, film: Film, utensils: Utensils, book: BookOpen, party: PartyPopper, coffee: Coffee, music: Music, sunset: Sunset, door: DoorOpen, sofa: Sofa };
export const ACTIVITY_ICONS = { apple: Apple, tv: Tv, stream: MonitorPlay, game: Gamepad2, disc: Disc3, music: Music, film: Clapperboard, radio: Radio, party: PartyPopper, sofa: Sofa, moon: Moon, camera: Cctv, entry: DoorOpen, garage: Warehouse, zap: Zap };
const KIND_ICONS = { receiver: RadioReceiver, light: Lightbulb, switch: Plug, fan: Fan, tv: Tv, media: Speaker, cover: Blinds, lock: Lock, climate: Thermometer, camera: Cctv, garage: Warehouse, vacuum: RobotVacuum };
/** For what its readings don't say (`meta.icon`). */
const MARKS = { printer: Printer, ink: Droplet, meter: Gauge, solar: SolarPanel, tablet: Tablet, sprinkler: Sprout, siren: Siren, button: CircleDot, alarm: ShieldCheck };
const NOTE_ICONS = { ...KIND_ICONS, bell: Bell, leak: Droplets, smoke: Flame, outage: BatteryCharging, play: Play, info: Info, alert: CircleAlert, check: Check, plus: Plus, minus: Minus, power: Power, scene: Sparkles, automation: Bot, mail: Mail, out: LogOut, sun: Sun, moon: Moon };

export function KindIcon({ device, size = 22, ...rest }) {
  const s = device.state;
  const I = (device.meta?.box && MonitorPlay) || (device.meta?.hdmi && Cable) || (isGarage(device) && Warehouse) || (device.meta?.scenes && Sparkles) || MARKS[device.meta?.icon] || KIND_ICONS[device.kind] || (s.motion !== undefined ? PersonStanding : s.contact !== undefined ? DoorOpen : s.leak !== undefined ? Droplets : s.smoke !== undefined ? Flame : s.outage !== undefined ? BatteryCharging : Thermometer);
  return <I size={size} aria-hidden="true" {...rest} />;
}
export const NoteIcon = ({ name }) => { const I = NOTE_ICONS[name] ?? Info; return <I size={18} aria-hidden="true" />; };

/** The app's own sign. */
export const Mark = () => <svg class="mark" viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="38" r="18" class="mark-glow" /><path d="M10 32 32 12l22 20" /><circle cx="32" cy="38" r="8" class="mark-lamp" /></svg>;

export const Button = ({ tone = 'plain', icon: I, busy, children, class: c = '', ...rest }) => (
  <button type="button" class={`btn btn-${tone} ${c}`} disabled={busy || rest.disabled} {...rest}>
    {busy ? <span class="spinner" aria-hidden="true" /> : I && <I size={20} aria-hidden="true" />}{children}
  </button>
);

export const Switch = ({ on, label, onChange, disabled }) => (
  <button type="button" role="switch" aria-checked={Boolean(on)} aria-label={label} class="switch" disabled={disabled}
    onClick={(e) => { e.stopPropagation(); onChange(!on); }}><span /></button>
);

/** A slider that follows the finger straight away and sends changes at a pace small devices can keep up with. */
export function Slider({ name, value, min = 0, max = 100, step = 1, label, show, onChange, track, disabled }) {
  const [held, setHeld] = useState(null);
  const sent = useRef(0);
  const timer = useRef();
  useEffect(() => () => clearTimeout(timer.current), []);
  const shown = held ?? value ?? min;
  const send = (v) => { sent.current = Date.now(); onChange(v); };
  return (
    <label class="slider">
      <span class="slider-top"><span>{label}</span><output>{show ? show(shown) : `${Math.round(shown)}%`}</output></span>
      <input type="range" aria-label={name} min={min} max={max} step={step} value={shown} disabled={disabled}
        class={track ? 'has-track' : ''} style={{ '--fill': `${((shown - min) / (max - min)) * 100}%`, ...(track ? { '--track': track } : {}) }}
        onInput={(e) => {
          const v = Number(e.currentTarget.value);
          setHeld(v);
          clearTimeout(timer.current);
          if (Date.now() - sent.current > 300) send(v); else timer.current = setTimeout(() => send(v), 300);
        }}
        onChange={(e) => { clearTimeout(timer.current); send(Number(e.currentTarget.value)); setTimeout(() => setHeld(null), 600); }} />
    </label>
  );
}

export function Field({ label, help, children, ...input }) {
  const id = useId();
  return (
    <div class="field">
      <label for={id}>{label}</label>
      {children ? children(id) : <input id={id} aria-describedby={help ? `${id}-h` : undefined} {...input} />}
      {help && <p class="help" id={`${id}-h`}>{help}</p>}
    </div>
  );
}

export function Choice({ label, options, value, onChange, small }) {
  return (
    <div class={`choice ${small ? 'choice-small' : ''}`} role="group" aria-label={label}>
      {options.map((o) => (
        <button type="button" key={o.value} aria-pressed={o.value === value} onClick={() => onChange(o.value)}>{o.icon && <o.icon size={18} aria-hidden="true" />}{o.name}</button>
      ))}
    </div>
  );
}

/** A few icons to choose from, and the rest behind More, where they can be searched. @param props.children come first */
export function IconPicker({ icons, value, onChange, label, children }) {
  const [all, setAll] = useState(false);
  const [text, setText] = useState('');
  const names = Object.keys(icons);
  const find = text.trim().toLowerCase();
  const shown = all ? names.filter((n) => said(n).includes(find)) : [...new Set([...(icons[value] ? [value] : []), ...names])].slice(0, FIRST);
  return <>
    {all && <label class="icon-search"><Search size={20} aria-hidden="true" /><input type="search" aria-label="Search icons" placeholder="Search, such as pool or music" value={text} maxLength={30} enterkeyhint="done" onInput={(e) => setText(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.blur(); } }} /></label>}
    <div class="icon-picker" role="group" aria-label={label}>
      {children}
      {shown.map((name) => { const I = icons[name]; return <button type="button" key={name} aria-label={said(name)} title={said(name)} aria-pressed={name === value} onClick={() => { onChange(name); setAll(false); setText(''); }}><I size={22} aria-hidden="true" /></button>; })}
      {!all && names.length > FIRST && <button type="button" aria-label="More icons" title="More icons" onClick={() => setAll(true)}><Ellipsis size={22} aria-hidden="true" /></button>}
    </div>
    {all && !shown.length && <p class="muted">No icon with that name. Try another word.</p>}
  </>;
}
const FIRST = 11; // with More it makes two rows on most phones
const said = (name) => name.replaceAll('-', ' ');

export function Sheet({ title, sub, onClose, children, footer, wide }) {
  const ref = useRef();
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const el = ref.current;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={ref} class={`sheet ${wide ? 'sheet-wide' : ''}`} aria-label={title}
      onCancel={(e) => { e.preventDefault(); close.current(); }} onMouseDown={(e) => { if (e.target === ref.current) close.current(); }}>
      <div class="sheet-in">
        <header><div><h2>{title}</h2>{sub && <p class="muted">{sub}</p>}</div>
          <button type="button" class="round" aria-label="Close" onClick={onClose}><X size={22} aria-hidden="true" /></button></header>
        <div class="sheet-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </dialog>
  );
}

export function Confirm({ title, text, yes, onYes, onClose, danger = true }) {
  const [busy, setBusy] = useState(false);
  return (
    <Sheet title={title} onClose={onClose} footer={<>
      <Button onClick={onClose}>Cancel</Button>
      <Button tone={danger ? 'danger' : 'primary'} busy={busy} onClick={async () => { setBusy(true); await onYes(); onClose(); }}>{yes}</Button>
    </>}><p>{text}</p></Sheet>
  );
}

export const Empty = ({ icon: I, title, text, children }) => (
  <div class="empty">{I && <I size={34} aria-hidden="true" />}<h2>{title}</h2><p>{text}</p>{children}</div>
);

/** @param props.icons shows the buttons as icons alone on a phone, for pages with several of them. */
/** @param back where the arrow goes, and its name. A page of the menu or the bar goes back to the home page. @param voice the button to talk, on a page that hides the one at the bottom */
export const PageHead = ({ title, text, back = ['#/', 'Home'], icons, voice, children }) => (
  <header class="page-head">
    <a class="round back" href={back[0]} aria-label={`Back to ${back[1]}`}><ChevronLeft size={28} aria-hidden="true" /></a>
    <div class="page-title"><h1>{title}</h1>{text && <p class="muted">{text}</p>}</div>
    {voice}
    {children && <div class={`page-actions ${icons ? 'just-icons' : ''}`}>{children}</div>}
  </header>
);
