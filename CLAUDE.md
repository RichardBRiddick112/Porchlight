# Porchlight
Self-hosted home control app. Node 24 server without a framework, Preact screens, one JSON file for storage.
- People who aren't technical use this. Every message is a plain sentence that says what to do next. Throw `UserError` for those.
- Pages should fit on one screen without scrolling as much as possible, on phones and computers. Check at 390×844 and 1280×800. Only let a page scroll when its content really doesn't fit, such as a long list. An activity's page fills the screen: no menu at the top and no bar at the bottom, only a slim bar with back and the room. It never scrolls: added items go in the slide-up panel (`web/src/panel.jsx`).
- `server/core` must stay free of Node imports, because the preview build runs it in the browser.
- An activity (`core/activities.js`) is a list of steps; the guided setup only writes that list, so everything stays editable.
- A room says where TV sound and music play (`room.sound`, `soundOf` in `web/src/endpoints.js`). `web/src/setup-steps.js` turns that and the cables into an activity's steps, so what's saved stays an ordinary list.
- What people add to a page (`core/pages.js`) is saved with their account; the main part of a page is the same for everyone. A room only offers its own devices and shared ones: use `offeredIn`.
- Two kinds of activities (`core/subsystems.js`): the remote and volume of a media activity are fixed, and the owner can change the row of buttons above the arrows (`activity.buttons`, `web/src/buttons.jsx`); a subsystem's page has the owner's items (`activity.items`), the same for everyone. Both have a personal widgets bar. The owner's own pages (`customPages`, `web/src/custom-page.jsx`) have only the owner's items and use every room's devices: pass `ANYWHERE` as the room. Their buttons follow the rules of activity steps.
- An icon's name can be one someone uploaded (`core/icons.js`): draw it with `Icon` from `web/src/icons.jsx`.
- A garage door can have a sensor (`sensor`, `core/garage.js`). `hub.view` then sets the door’s position from it, so screens only look at the door.
- Automations and scenes may lock doors, never unlock them.
- Test: `npm test`. A brand is one file in `integrations`, loaded by `server/integrations.js`; it must clean up everything in `close()`, because it's reloaded while running. Each file starts with a comment holding its version, instructions and version history, shown in the app (`core/notes.js`); raise the version and add a history line with every change. New device brands need a simulated device in `test/fakes.js`.
- Infrared codes: one file per model in `ir-codes`, named `Manufacturer-Model.json`, built by `scripts/build-ir-codes.mjs`; see `ir-codes/README.md` for the format and the licenses.
