// Icons people add themselves, for the bar at the bottom and for buttons. An icon's name is "own:<id>" for one that keeps its
// colors, or "tint:<id>" for one that takes the color of the icons around it. Any other name is one that comes with the app.
import { UserError } from './errors.js';
import { newId } from './id.js';
import { itemIcons } from './item-lists.js';

const LARGEST = 120_000; // characters; the screen makes every picture 128 pixels wide first
const PNG = /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+=*$/;

export const ownIcon = (name) => /^(?:own|tint):([\w-]{1,20})$/.exec(name ?? '')?.[1] ?? null;

/** Every icon that's in use. */
const used = (data) => new Set([...[...data.customPages, ...data.activities].map((x) => x.icon), ...itemIcons(data)].map(ownIcon));

/** Keeps a new icon, and lets go of the ones nothing uses any more. */
export function saveIcon(data, image) {
  if (typeof image !== 'string' || image.length > LARGEST || !PNG.test(image)) throw new UserError('That picture can’t be used as an icon. Try a PNG, JPEG or SVG file.');
  const keep = used(data);
  const now = Date.now();
  // Someone else could be choosing an icon right now, so a new one gets a day to be used.
  data.icons = Object.fromEntries(Object.entries(data.icons).filter(([id, i]) => keep.has(id) || now - i.added < 86_400_000));
  const id = newId();
  data.icons[id] = { image, added: now };
  return { id };
}

export function cleanIcon(data, name, instead) {
  const id = ownIcon(name);
  if (id) return Object.hasOwn(data.icons, id) ? name : instead;
  return /^[\w-]{1,20}$/.test(name ?? '') ? name : instead;
}
