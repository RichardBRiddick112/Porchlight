// Every list of items on a page, wherever it's kept, so nothing forgets one of them when a device, scene or icon goes away.

/** Lists that everyone sees. `on` says where, for a message. */
const sharedLists = (data) => [
  ...[...data.customPages, ...data.activities].filter((x) => x.items).map((x) => ({ on: `on "${x.name}"`, items: x.items, set: (items) => { x.items = items; } })),
  { on: 'on the home page', items: data.favorites, set: (items) => { data.favorites = items; } },
];
/** Lists of one person. */
const ownLists = (data) => data.users.flatMap((u) => Object.entries(u.pages ?? {}).map(([page, items]) => ({ items, set: (next) => { u.pages[page] = next; } })));

const usesScene = (id) => (s) => s.sceneId === id;
const usesGroup = (id) => (s) => s.groupId === id;
/** Takes steps out of buttons, and the buttons that have nothing left to do. */
function dropSteps({ items, set }, gone, deviceId) {
  set(items.map((i) => (i.type === 'button' ? { ...i, steps: i.steps.filter((s) => !gone(s)), lit: deviceId && i.lit === deviceId ? '' : i.lit } : i)).filter((i) => i.type !== 'button' || i.steps.some((s) => s.type !== 'wait')));
}

export const forgetDevice = (data, id) => { for (const l of [...sharedLists(data), ...ownLists(data)]) dropSteps(l, (s) => s.deviceId === id, id); };
/** Where everyone sees a button that uses this scene. */
export const sceneUsedOn = (data, id) => sharedLists(data).find((l) => l.items.some((i) => i.steps?.some(usesScene(id))))?.on;
/** Only from people's own buttons: the owner can't see or change those, so they can't be a reason to keep the scene. */
export const forgetScene = (data, id) => { for (const l of ownLists(data)) dropSteps(l, usesScene(id)); };
/** The same for a group of lights that follow the day, which can also be an item by itself. */
export const groupUsedOn = (data, id) => sharedLists(data).find((l) => l.items.some((i) => i.steps?.some(usesGroup(id))))?.on;
export const forgetGroup = (data, id) => {
  for (const l of [...sharedLists(data), ...ownLists(data)]) l.set(l.items.filter((i) => i.groupId !== id));
  for (const l of ownLists(data)) dropSteps(l, usesGroup(id));
};
export const itemIcons = (data) => [...sharedLists(data), ...ownLists(data)].flatMap((l) => l.items.map((i) => i.icon));
