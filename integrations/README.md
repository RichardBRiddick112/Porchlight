# Integrations

One JavaScript file per brand. Porchlight checks this folder every few seconds, so files you add, change or remove take effect without a restart.

- **Make your own:** open the whole Porchlight folder in VS Code, copy `_template.js`, take the underscore off the name, and follow the notes inside. VS Code suggests names and underlines mistakes, using `_types.d.ts`, which lists everything an integration can use. For a real example, `wled.js` is short.
- **Notes and versions:** the comment at the top of each file has its version, step-by-step instructions, things to know, and a version history. People read it in the app: when adding a device, in Settings under Devices, and in Settings, Integrations. Raise the version and add a line to the history with every change.
- **Configuration:** people can change the `fields` later, under Configuration. `setup` then runs again with the saved values and the new ones. If the integration has `pairing` and only the address changed, `probe` checks the new address instead, so nobody has to pair again. Its `uid` must be the same one `setup` returns. With a `files` field, `setup` should use the saved keys when no new files come in, as `lutron-ra3.js` does. Mark a key that's typed as text with `secret: true`, so it isn't shown again.
- **Fix a brand:** edit its file and save. Only devices of that brand reconnect.
- **Made a mistake?** Settings, Integrations shows what's wrong and the line. The last working version stays in use until you restart the app.
- **Not loaded:** files starting with `_` or `.`. If you put shared code in one, save the files that use it again after changing it.
- **One box, several rooms?** Add `parts`, and people can add its zones or loads one by one, each with a room. `denon.js` and `lutron.js` show how.
- **An adapter that sends infrared or serial codes?** Set `parts.outputs`, or `parts.behind` for a box that also has zones of its own (`atlona.js`), and people can add devices and teach them their buttons. The shared code is in `server/core/remote.js`, and `globalcache.js` shows how.
- **A network of its own, such as Zigbee?** Set `network` on the integration and return `network` from `connect`, and people can let new devices in and remove them. `smlight.js` shows how.
- **A camera?** Give it the kind `camera` and `meta: { video, sharp }`, and return `watch` from `connect`. `server/lib/camera-feed.js` turns the camera's own video into something a browser can play. `sightings` and `passwordGuard` in `server/lib/camera-events.js` keep track of what it sees and of refused passwords. `hikvision.js` shows how. A camera that speaks ONVIF already works with `onvif.js`.
- **A camera whose maker only offers a call (WebRTC)?** Add `live: true` to `meta`, and return `live` from `connect`: it passes the screen's offer on and gives back the answer. `watch` then only shows the last photo. `ring.js` and `nest.js` show how. One with a battery gets `wakes: true`, so small pictures don't wake it.
- **Something that keeps telling things over one long connection?** `openStream` and `keepOpen` in `server/lib/http-stream.js` keep it open, and open it again when it ends.
- **A box that takes lines of text?** `openLines` in `server/lib/line-talk.js` asks one question at a time and collects the answer, for use with `keepLink`. `rti.js` and `rti-vip.js` show how.
- **A doorbell people can talk through?** Add `talk: true` to `meta`, and return `talk` from `connect`. The app takes care of the microphone and the buttons. `talk: false` leaves those buttons out. `doorTalk` in `server/lib/door-talk.js` joins the two directions. `2n.js` shows how, for anything that speaks ONVIF's way of sending sound back. For a camera that takes or sends Opus, `server/lib/opus-talk.js` translates, as in `unifi-protect.js`.
- **A thermostat with two temperatures?** Add the cap `range`, and report `heatTo` and `coolTo` while the mode is `auto`. Give buttons such as Away a `group`, and list the ones in effect in `state.active`. `ecobee.js` shows how.
- **Only accepts one owner at a time?** Add `forget`, which runs when someone removes the device. A device that speaks HomeKit can use `server/lib/homekit-devices.js`, as `aqara.js` does.
- **An online service, such as weather or a calendar?** Set `service` to its kind, and call `setService` with everything it knows instead of `setDevices`. `Weather` and `Calendar` in `_types.d.ts` are the shapes. `open-meteo.js` and `calendar-link.js` show how. It then turns up in Settings, Weather and calendars, with the screens that are there already.
- **A battery that notices when the power goes out?** Report `outage`. A battery that can be charged gets `charges: true` in `meta`, so nobody is told to change it. `icon` gives a sensor or switch a fitting picture.
- **A wireless button?** Make it a `sensor` with `meta: { icon: 'button', presses }`, and report `press` for about a second. Automations and notifications then offer it.
- **An alarm system?** Make it a `switch` whose `extraKeys` are its settings, with the one in effect in `state.active` and `state.mode`, and report `alarm` while it goes off. Give the button that switches it off `byHand: true`. `server/lib/homekit-devices.js` shows both.
- **Something to pick from?** Give a field the type `choice`, with `options`.
- You can import from `../server/lib`, from Node itself, and the `ws` and `mqtt` packages. Other npm packages aren't available.
- Keep a copy of files you changed before updating Porchlight. Unzipping a new version replaces the brands that came with it, but not files you added.

**Only add files you trust.** They run as part of the app, so they can reach your home network and the keys to your devices.
