/*
Aqara
Version 1.0.1

For Aqara hubs that work with Apple Home, such as the Hub M2, M1S, E1 and M3, with everything connected to them: door and window sensors, motion and presence sensors, temperature and water sensors, wireless buttons, wall switches, plugs, lights, curtains, locks, thermostats, and the hub’s own alarm. Also for Aqara devices that are on your Wi-Fi themselves, such as the Presence Sensor FP2. It goes directly over your home network, without an Aqara account. You don’t need an iPhone.

## How to connect
1. Set up the hub in the Aqara Home app first, and add your sensors and switches to it there. The app keeps working next to this one.
2. Is the hub in Apple’s Home app? Remove it there first, because it only accepts one home of that kind at a time. Do that in Apple’s app, not in the Aqara app.
3. Find the hub’s 8-digit HomeKit code. It’s on the bottom or the back of the hub, or in its manual, next to a small house.
4. Choose your hub if the search found it. Otherwise look up its address in your router’s list of devices, type it here and choose Connect.
5. Type the 8 digits.

## Doesn’t the hub answer?
- An Aqara hub only accepts a new home for a few minutes after it starts. Unplug it for ten seconds, plug it back in, wait until its light is steady, and choose Connect right away.
- “Already paired”, but not in any app? Reset only its HomeKit pairing, the way Aqara’s manual says. Resetting the whole hub also removes your sensors from it.

## Good to know
- Something you add to the hub later shows up here by itself within 5 minutes.
- Many Aqara devices only say what kind they are, such as “Contact Sensor”. Give them a name here, and put them in a room.
- A wireless button can start an automation when it’s pressed, pressed twice or held, as far as the button knows these. In Automations, choose A device, and then the button. A remote with several buttons shows each one.
- A presence sensor shows every zone you made in the Aqara app as a sensor of its own.
- The alarm is the one inside the hub. Choose in the Aqara app which sensors set it off. Here you can set it to Home, Away or Night and switch it off, and automations can too. The voice can set it, but never switch it off.
- Aqara decides what it passes on this way. Infrared remotes, the hub’s speaker, the picture of its cameras, and how much power a plug uses stay in the Aqara app. A light level or a cube may be missing too.
- Some newer hubs, such as the M200, only have a Matter code, which has 11 digits. Choose Matter instead of this for those.
- This was tested against a simulated hub, made from what real Aqara hubs say about themselves, not against a real one.

## Version history
- 1.0.1 (2026-12-30): Says where a Matter code goes.
- 1.0.0 (2026-12-30): First version.
*/
import { lookUpAccessory } from '../server/lib/homekit.js';
import { throughHomeKit } from '../server/lib/homekit-devices.js';

const PORT = 4567; // where the hubs answer. Other Aqara devices choose one themselves and tell which.
const OURS = /^(aqara|lumi|presence-sensor-fp)/i;

export default {
  type: 'aqara', name: 'Aqara', category: 'hubs', ports: [PORT],
  blurb: 'Aqara hubs with everything on them: sensors, wireless buttons, switches, plugs, lights, curtains and blinds, locks and thermostats.',
  note: 'If the hub is in Apple’s Home app, remove it there first. It only accepts one home of that kind at a time.',
  fields: [{ key: 'host', label: 'Hub address', type: 'address', required: true }],
  pairing: { title: 'Have the hub’s HomeKit code ready', text: 'It has 8 digits and is on the bottom or the back of the hub, or in its manual, next to a small house. Then choose Connect.' },

  /** @param where.uid of the one that's already connected, when it got another address */
  async probe({ host, findPort, uid }) {
    const found = await lookUpAccessory(host, { port: findPort, timeout: 2500 });
    return found && (OURS.test(found.name) || OURS.test(found.model) || found.uid === uid) ? { uid: found.uid, name: found.name, config: { host } } : null;
  },

  ...throughHomeKit({
    it: 'The hub',
    silent: 'The hub didn’t answer at that address. Check that it’s plugged in and on your network, then try again.',
    closed: 'The hub didn’t answer. Check the address. If that’s right, unplug the hub for ten seconds, plug it back in, wait a minute and try again: it only accepts a new home shortly after it starts.',
    taken: 'This hub is already paired with another app, such as Apple’s Home app. Remove it there first, not in the Aqara app. Then try again.',
    code: 'It has 8 digits, such as 123-45-678, and is on the bottom or the back of the hub, or in its manual, next to a small house. A code with 11 digits is for Matter: go back and choose Matter for it.',
    empty: 'This hub has nothing this app can use yet. Add your sensors and switches to it in the Aqara Home app first.',
    name: 'Aqara hub',
  }, PORT),
};
