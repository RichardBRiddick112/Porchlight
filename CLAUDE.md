# Porchlight

**Before planning or changing anything, go through `PHILOSOPHY.md`** (included here): what the app is for, the ideas behind every decision, and what to check first. If a request goes against one of them, build the closest version that fits and say what's different.

@PHILOSOPHY.md

## Rules

Self-hosted home control app. Node 24 server without a framework, Preact screens, one JSON file for storage.
- People who aren't technical use this. Every message is a plain sentence that says what to do next. Throw `UserError` for those.
- Pages should fit on one screen without scrolling as much as possible, on phones and computers. Check at 390×844 and 1280×800, and that nothing is wider than the screen from 344 up to a folding phone’s 762. `web/src/fit.js` makes the page follow the screen when someone folds a phone. The Android app follows the phone's text size, so check a phone with text at 130% too; `fitMenu` keeps the menu at the top on one line. Only let a page scroll when its content really doesn't fit, such as a long list. An activity's page fills the screen: no menu at the top and no bar at the bottom, only a slim bar with back and the room. It never scrolls: added items go in the slide-up panel (`web/src/panel.jsx`).
- `server/core` must stay free of Node imports, because the preview build runs it in the browser.
- An activity (`core/activities.js`) is a list of steps; the guided setup only writes that list, so everything stays editable.
- An activity's speakers are its `volumeId`: they decide where the sound goes (`wiring` in `web/src/endpoints.js`), and `web/src/setup-steps.js` turns that into ordinary steps. A room has no sound settings.
- The home page starts without buttons: people add their own favorites (`user.pages.home`), and the owner adds some for everyone (`data.favorites`). Don't put built-in tiles there; a new one is a `summary` item (`web/src/summary.js`). Lists of items are walked in `core/item-lists.js`.
- Speakers with `meta.browse` can be looked through (`core/music.js`, `web/src/music.jsx`): the integration has `browse`, `playItem`, `queue` and `changeQueue`. Paths and ids are the integration's own, and it checks them again when they come back. Sonos reaches services itself (`server/lib/sonos-services.js`); a `signIn` in the answer makes the screen show the sign-in step. Sign-in tokens stay on the server.
- What people add to a page (`core/pages.js`) is saved with their account; the main part of a page is the same for everyone. A room only offers its own devices and the ones shared with it: use `offeredIn`.
- Shared equipment can be in equipment zones (`core/equipment-zones.js`), such as a media closet. A zone only says where things are: which rooms can use something is up to each device (`rooms`, without it every room).
- Two kinds of activities (`core/subsystems.js`): the remote and volume of a media activity are fixed, and the owner can change the row of buttons above the arrows (`activity.buttons`, `web/src/buttons.jsx`); a subsystem's page has the owner's items (`activity.items`), the same for everyone. Both have a personal widgets bar. The owner's own pages (`customPages`, `web/src/custom-page.jsx`) have only the owner's items and use every room's devices: pass `ANYWHERE` as the room. Their buttons follow the rules of activity steps.
- Adding a device (`web/src/add.jsx`) starts in a room (`#/add/<room id>`, which fills in that room) or in Settings, Devices (`#/add`). Kinds and brand search are in `web/src/add-kinds.js`; a new brand must turn up under at least one kind.
- Volume in an activity is a slider when the device takes a level (`volume` in its caps), otherwise plus and minus. Never both.
- An icon's name can be one someone uploaded (`core/icons.js`): draw it with `Icon` from `web/src/icons.jsx`.
- A garage door can have a sensor (`sensor`, `core/garage.js`). `hub.view` then sets the door’s position from it, so screens only look at the door.
- Add-ons (`web/src/addons.jsx`) are other people's programs in a container of their own. Only the helper (`server/addon-helper.js`, `server/lib/addon-keeper.js`) reaches Docker, and only for what's in its `CATALOG`; never give the app itself access to Docker, or the helper a name, image or option that comes from the app.
- ESPHome (`#/settings/esphome`, `web/src/esphome.jsx`): `core/esphome.js` asks ESPHome's own Device Builder, installed as an add-on, for everything (`server/lib/esphome-builder.js`), and never builds anything itself. Parts people can add are in `core/esphome-parts.js`. The preview and the tests share a pretend builder (`web/src/preview-esphome.js`). Devices themselves go through `integrations/esphome.js`, whichever way they were made. Keys and Wi-Fi passwords stay out of the snapshot.
- Doorbells whose maker only offers WebRTC (`meta.live`, Ring and Nest) go screen to maker: `server/live-call.js` only passes the offer and the answer on, `web/src/live-call.js` shows it. A camera with a battery (`meta.live` or `meta.wakes`) may only wake up when someone opens it, never for a small picture. Eufy goes through an add-on that starts with our own `server/lib/eufy-starter.mjs`; the app brings it the account, never the helper.
- Emails (`core/mail.js`, sent by `server/lib/smtp.js`) are a step only automations have. Who to choose from, and what to do at each provider, is in `PROVIDERS`. The password never goes to the screens.
- People (`web/src/people.jsx`) are invited by email (`server/invites.js`): the link is only in the email, works once for a week, and the invitation decides the role. One account can open several homes (`server/homes.js`, `web/src/homes.jsx`): the browser carries everything between them, after the # of the address, and the homes never talk to each other. It works in one direction: the home with the account can open the others, never the other way around. Secrets never go to the screens; `test/homes.test.js` runs two whole homes.
- Porchlight Cloud is a website in a repository of its own that takes the place of the home with the account, with the same tickets. The home decides who gets in (`from` and `unlink` in `server/homes.js`), and checks a ticket without internet. A ticket works for 15 minutes, so someone can fetch it on mobile data and go back to the Wi-Fi: don't make that shorter.
- Local accounts (`user.local`) are for shared screens: never an owner, no email address, not in other homes, and only from the home's own network. `server/near.js` decides that, on every request: use `who(req)` in `server/index.js`, never the session alone. Links for a new password (`server/resets.js`) only go to addresses an owner has used, and the answer never says whether someone has an account.
- Talking to the home (`core/voice.js`, `web/src/voice.jsx`) is all sound: never show what someone said or the answer. The one exception is the owner's list of requests that didn't work (`data.voiceGuide`), off by default. Every AI first reads `server/voice-guide.md`, the same for every home; `core/home-guide.js` writes the rest from the home itself. Keep both short, and what changes last. `core/assistant.js` decides what an AI can see and do, whichever AI it is; `server/lib/voice-ai.js` reaches OpenAI or AI software at home. The key never goes to the screens.
- Weather and calendars are services, not devices (`core/services.js`, `web/src/online.jsx`): an integration with `service` calls `setService` in the shape of its kind (`Weather` and `Calendar` in `integrations/_types.d.ts`), so another one needs no new screens. A calendar belongs to who connected it (`userId`) and is private until they share it; automations only use shared ones, and the voice gets the weather but never a calendar. Send a weather service only `placeOf(home)`, which is rounded. Members may only connect https addresses.
- Automations, scenes and the voice may lock and close doors, never unlock them or open a garage door. The one exception: the owner allows it for one automation or scene (`opensDoors`, `core/doors.js`), and both lists mark it (`web/src/doors.jsx`). It's checked when saving and again when running. Never for the voice, an activity or a button, also not through a scene.
- The Android app (`android`, see its README) finds the home and shows its own pages, so a screen is never built twice. What a browser does and a page in an app can't (saving a file, speaking) goes through `web/src/native.js`: use its `saveFile` and `speech`, never a download link or `speechSynthesis` directly. The app opens the secure address and only trusts the certificate of that one home (`Trust.kt`); never let it accept another, or fall back to the plain address. Addresses that leave the home come from `originOf` in `server/index.js`, which gives the plain one.
- Test: `npm test`. A brand is one file in `integrations`, loaded by `server/integrations.js`; it must clean up everything in `close()`, because it's reloaded while running. Each file starts with a comment holding its version, instructions and version history, shown in the app (`core/notes.js`); raise the version and add a history line with every change. New device brands need a simulated device in `test/fakes.js` or the `test/fake-*.js` of their group, and tests import `test/helpers.js` first. A brand that only works through its maker's computers answers through `internet()` there.
- Robot vacuums have the kind `vacuum` and take `{ clean: 'start' | 'pause' | 'dock' }`. Rooms and suction are `meta.extraKeys`.
- Signing in at makers: `server/lib/signed-in.js` (Google-style tokens) and `server/lib/cognito.js` (Amazon). Keep a token rather than a password where the maker allows it.
- Infrared codes: one file per model in `ir-codes`, named `Manufacturer-Model.json`, built by `scripts/build-ir-codes.mjs`; see `ir-codes/README.md` for the format and the licenses.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, which are public. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when first needed. See `docs/agents/domain.md`.
