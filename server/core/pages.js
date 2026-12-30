// What people add to a page for themselves. The main part of a page, such as an activity's remote and volume, is the
// same for everyone. The items in the panel below it belong to an account, so they follow it to every screen.
// A subsystem's page also has items on the page itself. The owner puts them there for everyone: activity.items.
// A page of the household's own starts blank and has a button in the bar: customPages, a list of { id, name, icon, items }. It's
// about the whole home instead of one room, so it can use every device.
// The home page starts without buttons. People add their own favorites (user.pages.home), and the owner adds some for everyone (data.favorites).
//
// user.pages: page -> items. A page is "activity:<id>", "home" for the home page, or "custom:<id>" for a page of the household's own.
// An item has an id, a type, and `wide` when it takes the whole width:
//   device     deviceId, and `show`: which control or reading. See web/src/page-choices.js for the ones a device offers.
//   scene      sceneId
//   activity   activityId, one of the same room
//   heading    text
//   clock
//   link       to: another page of the app
//   summary    of: what a tile sums up about the whole home, such as how many lights are on. See web/src/summary.js
//   sleep      groupId: a group of lights that follow the day, to make it as dim and warm as it goes. See natural-light.js
//   button     name, icon, tone, steps, and lit: what lights it up. Only on pages the owner fills, and on someone's own home page.
//              `small` fits three in a row. `text` is a line below the name, or instead of it with `only`
//   text       text: a list of someone's own words and live values, { deviceId, key }. See web/src/values.js
import { serves } from './equipment-zones.js';
import { UserError } from './errors.js';
import { cleanIcon } from './icons.js';
import { newId } from './id.js';
import { isSubsystem } from './subsystems.js';

const MOST = 40;
const SHOWS = ['power', 'brightness', 'speed', 'volume', 'playback', 'music', 'source', 'target', 'mode', 'lock', 'garage', 'cover', 'position', 'clean', 'picture'];
export const TONES = ['plain', 'amber', 'green', 'blue', 'red'];
const LINKS = ['music', 'lights', 'shades', 'security', 'climate', 'fans', 'plugs', 'weather', 'calendar'].map((s) => `see/${s}`);

const SUMMARIES = ['lights', 'security', 'climate', 'music', 'weather', 'calendar'];

/** Whether a device serves several rooms instead of one. Choosing a room for it ends that. */
export const isShared = (home, d) => !d.roomId && Boolean(d.shared || home.connections.find((c) => c.id === d.connId)?.shared);
/** Instead of a room, for a page about the whole home. */
export const ANYWHERE = 'anywhere';
/** A room only offers its own devices and the ones shared with it. */
export const offeredIn = (home, roomId, d) => roomId === ANYWHERE || (d.roomId ? d.roomId === roomId : isShared(home, d) && serves(d, roomId));

/** The locks that came with one of these cameras, such as the ones an intercom opens. */
export const locksOf = (devices, cameraIds) => devices.filter((d) => d.kind === 'lock' && devices.some((c) => c.kind === 'camera' && c.connId === d.connId && cameraIds.includes(c.id)));

const activityOf = (data, page) => data.activities.find((a) => `activity:${a.id}` === page);
const roomOf = (data, page) => (page === 'home' ? ANYWHERE : activityOf(data, page)?.roomId);

/** Whether what an item is about is still there, and still belongs to this room. The page of a doorbell can have its own locks, whichever room they're in.
 *  @param activity the one whose page this is, if it's one of an activity */
function isThere(data, roomId, item, activity) {
  if (item.type === 'device') { const d = data.devices[item.deviceId]; return Boolean(d) && (offeredIn(data, roomId, d) || Boolean(activity && locksOf(Object.values(data.devices), activity.deviceIds).includes(d))); }
  if (item.type === 'scene') return data.scenes.some((s) => s.id === item.sceneId);
  if (item.type === 'activity') return data.activities.some((a) => a.id === item.activityId && (roomId === ANYWHERE || a.roomId === roomId));
  if (item.type === 'button') return item.steps.length > 0;
  if (item.type === 'link') return LINKS.includes(item.to) || data.customPages.some((p) => `page/${p.id}` === item.to) || data.rooms.some((r) => `rooms/${r.id}` === item.to);
  if (item.type === 'summary') return roomId === ANYWHERE && SUMMARIES.includes(item.of);
  if (item.type === 'sleep') return data.naturalLight.on && data.naturalLight.groups.some((g) => g.id === item.groupId);
  return ['heading', 'clock', 'text'].includes(item.type);
}

const LONGEST_TEXT = 200;
/** Someone's own words, and values of devices that keep themselves up to date. */
function cleanText(data, roomId, parts) {
  const clean = (Array.isArray(parts) ? parts : []).slice(0, 20).map((p) => {
    if (typeof p === 'string') return p.replace(/\s+/g, ' ');
    const d = data.devices[p?.deviceId];
    return d && offeredIn(data, roomId, d) && /^\w{1,40}$/.test(p.key ?? '') ? { deviceId: d.id, key: p.key } : '';
  }).filter(Boolean);
  if (clean.reduce((sum, p) => sum + (typeof p === 'string' ? p.length : 0), 0) > LONGEST_TEXT) throw new UserError('That text is too long. Please make it shorter.');
  return clean.some((p) => typeof p !== 'string' || p.trim()) ? clean : [];
}

/** @param cleanButton checks what a button does, for pages that can have buttons */
function cleanItem(data, roomId, item, cleanButton, activity) {
  const base = { id: /^[\w-]{1,40}$/.test(item?.id ?? '') ? item.id : newId(), type: item?.type, wide: Boolean(item?.wide) };
  if (base.type === 'device') {
    const show = String(item.show ?? '');
    if (!SHOWS.includes(show) && !/^(read|key):.{1,100}$/.test(show)) throw new UserError('Please choose what to show.');
    Object.assign(base, { deviceId: String(item.deviceId), show });
  } else if (base.type === 'scene') base.sceneId = String(item.sceneId);
  else if (base.type === 'activity') base.activityId = String(item.activityId);
  else if (base.type === 'link') base.to = String(item.to);
  else if (base.type === 'sleep') base.groupId = String(item.groupId);
  else if (base.type === 'summary') base.of = String(item.of);
  else if (base.type === 'button') {
    if (!cleanButton) throw new UserError('Only the owner can make buttons, on a page that everyone sees.');
    const { name, steps } = cleanButton(item);
    Object.assign(base, { name, steps, small: Boolean(item.small) && !base.wide, icon: item.icon ? cleanIcon(data, item.icon, '') : '', tone: TONES.includes(item.tone) ? item.tone : 'plain', lit: item.lit === 'never' || data.devices[item.lit] ? item.lit : '' });
    const line = cleanText(data, roomId, item.text);
    if (line.length) Object.assign(base, { text: line, only: Boolean(item.only) });
  } else if (base.type === 'text') {
    base.text = cleanText(data, roomId, item.text);
    if (!base.text.length) throw new UserError('Please type a text, or choose a live value.');
  } else if (base.type === 'heading') {
    base.text = String(item.text ?? '').trim().slice(0, 40);
    if (!base.text) throw new UserError('Please type a heading.');
  }
  return isThere(data, roomId, base, activity) ? base : null;
}

/** Whatever was removed from the home in the meantime is left out. */
function cleanItems(data, roomId, items, { cleanButton, before = [], activity } = {}) {
  if (!roomId) throw new UserError('That page isn’t here any more.', 'missing');
  if (!Array.isArray(items)) throw new UserError('Please choose what to show.');
  if (items.length > MOST) throw new UserError(`A page has room for ${MOST} items. Remove one first.`);
  const clean = items.map((i) => {
    // What didn't change stays as it is. Otherwise one button whose device has changed since would keep the whole page from being saved.
    const same = cleanButton && before.find((b) => b.id === i?.id && b.type === 'button' && JSON.stringify(b) === JSON.stringify(i));
    return same || cleanItem(data, roomId, i, cleanButton, activity);
  }).filter(Boolean);
  if (new Set(clean.map((i) => i.id)).size < clean.length) throw new UserError('Each item can only be on a page once.');
  return clean;
}

/** Saves someone's own items on a page. Only their home page can have buttons they made. */
export function savePage(data, user, page, items, cleanButton) {
  const clean = cleanItems(data, roomOf(data, page), items, page === 'home' ? { cleanButton, before: user.pages?.home } : { activity: activityOf(data, page) });
  const pages = Object.fromEntries(Object.entries(user.pages ?? {}).filter(([p]) => p !== page && roomOf(data, p)));
  if (clean.length) pages[page] = clean;
  user.pages = pages;
}

/** What this person sees below the main part of each page. */
export function pagesFor(data, user) {
  return Object.fromEntries(Object.entries(user.pages ?? {}).map(([page, items]) => {
    const roomId = roomOf(data, page);
    return [page, roomId ? items.filter((i) => isThere(data, roomId, i, activityOf(data, page))) : []];
  }).filter(([, items]) => items.length));
}

/** Saves the items on a subsystem's page itself, which everyone sees. */
export function saveItems(data, a, items, cleanButton) {
  if (!isSubsystem(a, (id) => data.devices[id])) throw new UserError('The page of a media activity always has its remote and volume. Add this to your widgets bar instead.');
  a.items = cleanItems(data, a.roomId, items, { cleanButton, before: a.items, activity: a });
}

/** Saves what's on a page of the household's own. */
export function saveCustom(data, page, items, cleanButton) { page.items = cleanItems(data, ANYWHERE, items, { cleanButton, before: page.items }); }

/** Saves the favorites on the home page that everyone sees. */
export function saveFavorites(data, items, cleanButton) { data.favorites = cleanItems(data, ANYWHERE, items, { cleanButton, before: data.favorites }); }
export const favoritesFor = (data) => data.favorites.filter((i) => isThere(data, ANYWHERE, i));

/** A button that's on a page itself, or among someone's own favorites. */
export function buttonOn(data, page, id, user) {
  const [kind, of] = String(page).split(':');
  const items = kind === 'home' ? (of === 'all' ? data.favorites : user?.pages?.home) : (kind === 'custom' ? data.customPages : data.activities).find((x) => x.id === of)?.items;
  return items?.find((i) => i.id === id && i.type === 'button');
}

/** Pages of the household's own the way the screen gets them. */
export const customPagesFor = (data) => data.customPages.map((p) => ({ ...p, items: p.items.filter((i) => isThere(data, ANYWHERE, i)) }));

/** Activities the way the screen gets them, without items whose device or scene is gone. */
export const activitiesFor = (data) => data.activities.map((a) => (a.items?.length ? { ...a, items: a.items.filter((i) => isThere(data, a.roomId, i, a)) } : a));
