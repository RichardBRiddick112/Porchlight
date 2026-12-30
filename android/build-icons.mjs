// Writes the icons that the native screens use, taken from the same set as the web screens. Run after adding one to the list:
//   node android/build-icons.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { OWN_SHAPES } from '../web/src/own-shapes.js';

const NAMES = `AlarmClock AlarmSmoke Antenna Apple Armchair ArrowDown ArrowLeft ArrowRight ArrowUp Baby Bath BatteryCharging BatteryLow Bed BedDouble BedSingle Beer Bell BellRing Bike Bird Blinds BookOpen Boxes Briefcase BrushCleaning Building2 Cable Cake CalendarDays Camera Car Cast Cat Cctv Check ChefHat ChevronDown ChevronLeft ChevronRight ChevronUp Church CircleAlert CircleCheck CircleDot Clapperboard Cloud CloudFog CloudHail CloudLightning CloudMoon CloudRain CloudRainWind CloudSnow CloudSun Coffee Dices Disc3 Dog DoorClosed DoorOpen Drama Droplet Droplets Drum Dumbbell EyeOff Fan Fence Film Fireplace Fish Flame FlameKindling Flower2 Football Gamepad2 Gauge Ghost Gift Globe Goal GraduationCap Grill Guitar Hammer Headphones Heart HeartPulse Heater House Joystick KeyRound Lamp LampDesk Laptop Leaf Library Lightbulb LightbulbOff Lock LockOpen LogOut Luggage Mail Mailbox Martini Mic Minus Monitor MonitorPlay Moon Music Newspaper Palette PartyPopper Pause PawPrint Pencil PersonStanding Piano Pizza Plane Play Plug Plus Podcast Popcorn Power Printer Projector Puzzle Radar Radio RadioReceiver Refrigerator RobotVacuum Rocket Sailboat SatelliteDish Server Settings Settings2 Shield ShieldAlert ShieldCheck Shirt ShowerHead Siren SkipBack SkipForward SlidersHorizontal Snowflake Sofa SolarPanel Sparkles Workflow Menu Speaker Spotlight Sprout Square Stairs Star Sun Sunrise Sunset Tablet Thermometer Toilet ToyBrick TreePalm TreePine Trees TriangleAlert Trophy Tv Umbrella Undo2 Users Utensils Vault Video Volleyball Volume1 Volume2 VolumeX Warehouse WashingMachine Waves WavesLadder WifiOff Wind Wine Wrench X Zap`.split(/\s+/);

const round = (x, y, rx, ry) => `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`;
const SHAPES = {
  path: (a) => a.d,
  circle: (a) => round(+a.cx, +a.cy, +a.r, +a.r),
  ellipse: (a) => round(+a.cx, +a.cy, +a.rx, +a.ry),
  line: (a) => `M${a.x1} ${a.y1}L${a.x2} ${a.y2}`,
  polyline: (a) => `M${a.points}`,
  polygon: (a) => `M${a.points}Z`,
  rect({ x = 0, y = 0, width: w, height: h, rx, ry }) {
    const r = +(rx ?? ry ?? 0);
    const c = (dx, dy) => (r ? `a${r} ${r} 0 0 1 ${dx} ${dy}` : '');
    return `M${+x + r} ${y}h${w - 2 * r}${c(r, r)}v${h - 2 * r}${c(-r, r)}h${-(w - 2 * r)}${c(-r, -r)}v${-(h - 2 * r)}${c(r, -r)}Z`;
  },
};
const index = readFileSync(new URL('../node_modules/lucide-preact/dist/esm/lucide-preact.mjs', import.meta.url), 'utf8');
const shapes = async (name) => {
  const drawn = (list) => list.map(([tag, a]) => SHAPES[tag](a)).join('|');
  if (OWN_SHAPES[name]) return drawn(OWN_SHAPES[name]);
  // Some have been renamed since, so look the file up instead of guessing it.
  const [, file] = new RegExp(`\\bas ${name}\\b[^;]*'\\./icons/([^']+)\\.mjs'`).exec(index) ?? [];
  if (!file) throw new Error(`There's no icon called ${name}`);
  const { __iconData } = await import(new URL(`../node_modules/lucide-preact/dist/esm/icons/${file}.mjs`, import.meta.url));
  return drawn(__iconData.node);
};
const lines = await Promise.all(NAMES.map(async (n) => `    "${n}" to "${await shapes(n)}",`));
writeFileSync(new URL('./screens/src/commonMain/kotlin/com/porchlightha/screens/IconShapes.kt', import.meta.url), `package com.porchlightha.screens

// Made by android/build-icons.mjs from Lucide (https://lucide.dev, ISC license). Don't change it by hand.
internal val SHAPES: Map<String, String> = mapOf(
${lines.join('\n')}
)
`);
console.log(`${NAMES.length} icons`);
