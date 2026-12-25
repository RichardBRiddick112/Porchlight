# Porchlight
Self-hosted home control app. Node 24 server without a framework, Preact screens, one JSON file for storage.
- People who aren't technical use this. Every message is a plain sentence that says what to do next. Throw `UserError` for those.
- `server/core` must stay free of Node imports, because the preview build runs it in the browser.
- An activity (`core/activities.js`) is a list of steps; the guided setup only writes that list, so everything stays editable.
- Automations and scenes may lock doors, never unlock them.
- Test: `npm test`. A brand is one file in `integrations`, loaded by `server/integrations.js`; it must clean up everything in `close()`, because it's reloaded while running. Each file starts with a comment holding its version, instructions and version history, shown in the app (`core/notes.js`); raise the version and add a history line with every change. New device brands need a simulated device in `test/fakes.js`.
- Infrared codes: one file per model in `ir-codes`, named `Manufacturer-Model.json`, built by `scripts/build-ir-codes.mjs`; see `ir-codes/README.md` for the format and the licenses.

## Agent skills

### Issue tracker

Issues and specs live in this repo's GitHub Issues, which are public. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root, created when first needed. See `docs/agents/domain.md`.
