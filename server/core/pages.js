// What people add to a page for themselves. The main part of a page, such as an activity's remote and volume, is the
// same for everyone. The items in the panel below it belong to an account, so they follow it to every screen.
// A subsystem's page also has items on the page itself. The owner puts them there for everyone: activity.items.
//
// user.pages: page -> items. A page is "activity:<id>".
// An item has an id, a type, and `wide` when it takes the whole width:
//   device     deviceId, and `show`: which control or reading. See web/src/page-choices.js for the ones a device offers.
//   scene      sceneId
//   activity   activityId, one of the same room
//   heading    text
//   clock
//   link       to: another page of the app
import { UserError } from './errors.js';
import { newId } from './id.js';
import { isSubsystem } from './subsystems.js';

const MOST = 40;
const SHOWS = ['power', 'brightness', 'speed', 'volume', 'playback', 'source', 'target', 'mode', 'lock', 'garage', 'cover', 'position', 'picture'];
const LINKS = ['music', 'lights', 'shades', 'security', 'climate', 'fans', 'plugs'].map((s) => `see/${s}`);

/** Whether a device serves the whole home instead of one room. Choosing a room for it ends that. */
export const isShared = (home, d) => !d.roomId && Boolean(d.shared || home.connections.find((c) => c.id === d.connId)?.shared);
/** A room only offers its own devices and the shared ones. */
export const offeredIn = (home, roomId, d) => (d.roomId ? d.roomId === roomId : isShared(home, d));

const roomOf = (data, page) => data.activities.find((a) => `activity:${a.id}` === page)?.roomId;

/** Whether what an item is about is still there, and still belongs to this room. */
function isThere(data, roomId, item) {
  if (item.type === 'device') { const d = data.devices[item.deviceId]; return Boolean(d) && offeredIn(data, roomId, d); }
  if (item.type === 'scene') return data.scenes.some((s) => s.id === item.sceneId);
  if (item.type === 'activity') return data.activities.some((a) => a.id === item.activityId && a.roomId === roomId);
  if (item.type === 'link') return LINKS.includes(item.to) || data.rooms.some((r) => `rooms/${r.id}` === item.to);
  return ['heading', 'clock'].includes(item.type);
}

function cleanItem(data, roomId, item) {
  const base = { id: /^[\w-]{1,40}$/.test(item?.id ?? '') ? item.id : newId(), type: item?.type, wide: Boolean(item?.wide) };
  if (base.type === 'device') {
    const show = String(item.show ?? '');
    if (!SHOWS.includes(show) && !/^(read|key):.{1,100}$/.test(show)) throw new UserError('Please choose what to show.');
    Object.assign(base, { deviceId: String(item.deviceId), show });
  } else if (base.type === 'scene') base.sceneId = String(item.sceneId);
  else if (base.type === 'activity') base.activityId = String(item.activityId);
  else if (base.type === 'link') base.to = String(item.to);
  else if (base.type === 'heading') {
    base.text = String(item.text ?? '').trim().slice(0, 40);
    if (!base.text) throw new UserError('Please type a heading.');
  }
  return isThere(data, roomId, base) ? base : null;
}

/** Whatever was removed from the home in the meantime is left out. */
function cleanItems(data, roomId, items) {
  if (!roomId) throw new UserError('That page isn’t here any more.', 'missing');
  if (!Array.isArray(items)) throw new UserError('Please choose what to show.');
  if (items.length > MOST) throw new UserError(`A page has room for ${MOST} items. Remove one first.`);
  const clean = items.map((i) => cleanItem(data, roomId, i)).filter(Boolean);
  if (new Set(clean.map((i) => i.id)).size < clean.length) throw new UserError('Each item can only be on a page once.');
  return clean;
}

/** Saves someone's own items on a page. */
export function savePage(data, user, page, items) {
  const clean = cleanItems(data, roomOf(data, page), items);
  const pages = Object.fromEntries(Object.entries(user.pages ?? {}).filter(([p]) => p !== page && roomOf(data, p)));
  if (clean.length) pages[page] = clean;
  user.pages = pages;
}

/** What this person sees below the main part of each page. */
export function pagesFor(data, user) {
  return Object.fromEntries(Object.entries(user.pages ?? {}).map(([page, items]) => {
    const roomId = roomOf(data, page);
    return [page, roomId ? items.filter((i) => isThere(data, roomId, i)) : []];
  }).filter(([, items]) => items.length));
}

/** Saves the items on a subsystem's page itself, which everyone sees. */
export function saveItems(data, a, items) {
  if (!isSubsystem(a, (id) => data.devices[id])) throw new UserError('The page of a media activity always has its remote and volume. Add this to your widgets bar instead.');
  a.items = cleanItems(data, a.roomId, items);
}

/** Activities the way the screen gets them, without items whose device or scene is gone. */
export const activitiesFor = (data) => data.activities.map((a) => (a.items?.length ? { ...a, items: a.items.filter((i) => isThere(data, a.roomId, i)) } : a));
