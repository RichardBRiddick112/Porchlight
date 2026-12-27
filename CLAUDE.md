# Porchlight
Self-hosted home control app. Node 24 server without a framework, Preact screens, one JSON file for storage.
- People who aren't technical use this. Every message is a plain sentence that says what to do next. Throw `UserError` for those.
- Pages should fit on one screen without scrolling as much as possible, on phones and computers. Check at 390×844 and 1280×800. Only let a page scroll when its content really doesn't fit, such as a long list. An activity's page fills the screen: no menu at the top and no bar at the bottom, only a slim bar with back and the room. It never scrolls: added items go in the slide-up panel (`web/src/panel.jsx`).
- `server/core` must stay free of Node imports, because the preview build runs it in the browser.
- An activity (`core/activities.js`) is a list of steps; the guided setup only writes that list, so everything stays editable.
- An activity's speakers are its `volumeId`: they decide where the sound goes (`wiring` in `web/src/endpoints.js`), and `web/src/setup-steps.js` turns that into ordinary steps. A room has no sound settings.
- The home page starts without buttons: people add their own favorites (`user.pages.home`), and the owner adds some for everyone (`data.favorites`). Don't put built-in tiles there; a new one is a `summary` item (`web/src/summary.js`). Lists of items are walked in `core/item-lists.js`.
- Speakers with `meta.browse` can be looked through (`core/music.js`, `web/src/music.jsx`): the integration has `browse`, `playItem`, `queue` and `changeQueue`. Paths and ids are the integration's own, and it checks them again when they come back. Sonos reaches services itself (`server/lib/sonos-services.js`); a `signIn` in the answer makes the screen show the sign-in step. Sign-in tokens stay on the server.
- What people add to a page (`core/pages.js`) is saved with their account; the main part of a page is the same for everyone. A room only offers its own devices and shared ones: use `offeredIn`.
- Two kinds of activities (`core/subsystems.js`): the remote and volume of a media activity are fixed, and the owner can change the row of buttons above the arrows (`activity.buttons`, `web/src/buttons.jsx`); a subsystem's page has the owner's items (`activity.items`), the same for everyone. Both have a personal widgets bar. The owner's own pages (`customPages`, `web/src/custom-page.jsx`) have only the owner's items and use every room's devices: pass `ANYWHERE` as the room. Their buttons follow the rules of activity steps.
- An icon's name can be one someone uploaded (`core/icons.js`): draw it with `Icon` from `web/src/icons.jsx`.
- A garage door can have a sensor (`sensor`, `core/garage.js`). `hub.view` then sets the door’s position from it, so screens only look at the door.
- Emails (`core/mail.js`, sent by `server/lib/smtp.js`) are a step only automations have. Who to choose from, and what to do at each provider, is in `PROVIDERS`. The password never goes to the screens.
- Talking to the home (`core/voice.js`, `web/src/voice.jsx`) is all sound: never show what someone said or the answer. The one exception is the owner's list of requests that didn't work (`data.voiceGuide`), off by default. Every AI first reads `server/voice-guide.md`, the same for every home; `core/home-guide.js` writes the rest from the home itself. Keep both short, and what changes last. `core/assistant.js` decides what an AI can see and do, whichever AI it is; `server/lib/voice-ai.js` reaches OpenAI or AI software at home. The key never goes to the screens.
- Automations, scenes and the voice may lock doors, never unlock them or open a garage door.
- Test: `npm test`. A brand is one file in `integrations`, loaded by `server/integrations.js`; it must clean up everything in `close()`, because it's reloaded while running. Each file starts with a comment holding its version, instructions and version history, shown in the app (`core/notes.js`); raise the version and add a history line with every change. New device brands need a simulated device in `test/fakes.js`.
- Infrared codes: one file per model in `ir-codes`, named `Manufacturer-Model.json`, built by `scripts/build-ir-codes.mjs`; see `ir-codes/README.md` for the format and the licenses.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, which are public. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when first needed. See `docs/agents/domain.md`.
