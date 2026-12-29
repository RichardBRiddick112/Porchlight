// Icons for the bar at the bottom and for buttons: the ones that come with the app, and pictures people add themselves.
import { useEffect, useRef, useState } from 'preact/hooks';
import { AlarmClock, Antenna, Baby, Bath, Bed, Beer, Bell, Bike, Bird, Blinds, BookOpen, Briefcase, BrushCleaning, Building2, Cake, CalendarDays, Camera, Car, Cast, Cat, ChefHat, Church, CloudMoon, CloudSun, Coffee, Dices, Dog, Drama, Drum, Dumbbell, Fan, Fish, Flame, FlameKindling, Flower2, Football, Ghost, Gift, Globe, Goal, GraduationCap, Guitar, Headphones, Heart, HeartPulse, House, ImagePlus, Joystick, KeyRound, Lamp, Laptop, Leaf, Lightbulb, Lock, Luggage, Martini, Mic, Monitor, Newspaper, Palette, PawPrint, Piano, Pizza, Plane, Plug, Podcast, Popcorn, Power, Projector, Puzzle, RobotVacuum, Rocket, Sailboat, SatelliteDish, Shield, Siren, Snowflake, Sparkles, Speaker, Spotlight, Sprout, Star, Sun, Sunrise, Sunset, Thermometer, ToyBrick, TreePalm, TreePine, Trophy, Umbrella, Users, Utensils, Video, Volleyball, WashingMachine, Waves, Wine, Wrench, Zap } from 'lucide-preact';
import { app, rpc, toast } from './client.js';
import { ACTIVITY_ICONS, Button, Fireplace, Grill, IconPicker, Switch } from './ui.jsx';

export const ALL_ICONS = { ...ACTIVITY_ICONS, sparkles: Sparkles, star: Star, heart: Heart, home: House, light: Lightbulb, lamp: Lamp, power: Power, plug: Plug, fan: Fan, sun: Sun, weather: CloudSun, temperature: Thermometer, snow: Snowflake, flame: Flame, pool: Waves, garden: Flower2, leaf: Leaf, tree: TreePine, patio: Umbrella, shield: Shield, key: KeyRound, bell: Bell, clock: AlarmClock, calendar: CalendarDays, speaker: Speaker, headphones: Headphones, mic: Mic, projector: Projector, monitor: Monitor, kitchen: Utensils, wine: Wine, gym: Dumbbell, bike: Bike, dog: Dog, pets: PawPrint, people: Users, gift: Gift, office: Building2, church: Church, tools: Wrench,
  popcorn: Popcorn, theater: Drama, trophy: Trophy, football: Football, soccer: Goal, volleyball: Volleyball, podcast: Podcast, news: Newspaper, guitar: Guitar, piano: Piano, drum: Drum, cast: Cast, satellite: SatelliteDish, antenna: Antenna, laptop: Laptop, joystick: Joystick, dice: Dices, puzzle: Puzzle, book: BookOpen, study: GraduationCap, work: Briefcase, coffee: Coffee, cooking: ChefHat, pizza: Pizza, beer: Beer, cocktail: Martini, cake: Cake, ghost: Ghost, bed: Bed, bath: Bath, baby: Baby, toys: ToyBrick, sunrise: Sunrise, sunset: Sunset, night: CloudMoon, fireplace: Fireplace, campfire: FlameKindling, grill: Grill, 'palm-tree': TreePalm, plant: Sprout, spotlight: Spotlight, blinds: Blinds, lock: Lock, laundry: WashingMachine, vacuum: RobotVacuum, cleaning: BrushCleaning, car: Car, travel: Luggage, plane: Plane, boat: Sailboat, cat: Cat, fish: Fish, bird: Bird, rocket: Rocket, globe: Globe, photo: Camera, video: Video, art: Palette, health: HeartPulse, siren: Siren };
const SIZE = 128;

const pictures = new Map(); // icon id -> a promise of its picture. An icon never changes, so each is fetched once.
const pictureOf = (id) => {
  if (!pictures.has(id)) pictures.set(id, rpc('icon.get', { id }).then((r) => r.image, () => { pictures.delete(id); return ''; }));
  return pictures.get(id);
};

/** Any icon by its name. A picture that takes the color of the text is drawn as a stencil. */
export function Icon({ name, size = 22, strokeWidth }) {
  const [, how, id] = /^(own|tint):(.+)$/.exec(name ?? '') ?? [];
  const [got, setGot] = useState({});
  useEffect(() => {
    let here = true;
    if (id) pictureOf(id).then((image) => { if (here) setGot({ id, image }); });
    return () => { here = false; };
  }, [id]);
  if (!id) { const I = ALL_ICONS[name] ?? Zap; return <I size={size} strokeWidth={strokeWidth} aria-hidden="true" />; }
  const image = got.id === id && got.image;
  const box = { width: `${size}px`, height: `${size}px` };
  if (!image) return <span class="own-icon" style={box} aria-hidden="true" />;
  return how === 'tint' ? <span class="own-icon is-tint" style={{ ...box, maskImage: `url("${image}")`, WebkitMaskImage: `url("${image}")` }} aria-hidden="true" /> : <img class="own-icon" src={image} style={box} alt="" />;
}

/** Makes any picture a small square one. @returns the picture, and whether it's a drawing in one color on nothing, like the app's own icons */
async function shrink(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    // A drawing without a size of its own fills the square.
    const [w, h] = [img.naturalWidth || SIZE, img.naturalHeight || SIZE];
    const scale = SIZE / Math.max(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, (SIZE - w * scale) / 2, (SIZE - h * scale) / 2, w * scale, h * scale);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
    const low = [255, 255, 255];
    const high = [0, 0, 0];
    let solid = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 200) continue;
      solid += 1;
      for (let c = 0; c < 3; c++) { low[c] = Math.min(low[c], data[i + c]); high[c] = Math.max(high[c], data[i + c]); }
    }
    if (!solid) throw new Error('empty');
    return { image: canvas.toDataURL('image/png'), drawing: solid < SIZE * SIZE * 0.75 && low.every((v, c) => high[c] - v < 40) };
  } finally { URL.revokeObjectURL(url); }
}

/** Choosing an icon, or adding a picture. @param props.none lets people go without one */
export function IconChoice({ value, onChange, none }) {
  const file = useRef();
  const [busy, setBusy] = useState(false);
  const [, how, id] = /^(own|tint):(.+)$/.exec(value ?? '') ?? [];
  const pick = async (e) => {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (!f) return;
    setBusy(true);
    try {
      let made;
      try { made = await shrink(f); } catch { throw new Error('That picture couldn’t be opened. Try a PNG, JPEG or SVG file.'); }
      const saved = await rpc('icon.save', { image: made.image });
      onChange(`${made.drawing ? 'tint' : 'own'}:${saved.id}`);
    } catch (x) { toast(x.message, 'bad'); }
    setBusy(false);
  };
  return <div class="icon-choice"><p class="label">Icon</p>
    <IconPicker label="Icon" icons={ALL_ICONS} value={value} onChange={onChange}>
      {none && <button type="button" class="icon-none" aria-pressed={!value} onClick={() => onChange('')}>None</button>}
      {id && <button type="button" aria-label="Your own icon" aria-pressed="true"><Icon name={value} size={26} /></button>}
    </IconPicker>
    <div class="button-row">{app.home.user.role === 'owner' && <Button icon={ImagePlus} busy={busy} onClick={() => file.current.click()}>{id ? 'Use another picture' : 'Upload your own'}</Button>}</div>
    {id && <div class="row-line"><div><strong>Match the other icons</strong><p class="help">Draws it in one color. Turn this off for a logo or a photo.</p></div><Switch on={how === 'tint'} label="Match the other icons" onChange={(on) => onChange(`${on ? 'tint' : 'own'}:${id}`)} /></div>}
    <input ref={file} type="file" accept="image/*,.svg" hidden onChange={pick} />
  </div>;
}
