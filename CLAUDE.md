# Porchlight
Self-hosted home control app. Node 24 server without a framework, Preact screens, one JSON file for storage.
- People who aren't technical use this. Every message is a plain sentence that says what to do next. Throw `UserError` for those.
- `server/core` must stay free of Node imports, because the preview build runs it in the browser.
- Automations and scenes may lock doors, never unlock them.
- Test: `npm test`. New device brands need a simulated device in `test/fakes.js`.
