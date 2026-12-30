/*
Apple HomeKit accessories
Version 1.1.1

For things that carry the “Works with Apple Home” label and use Wi-Fi or a network cable, whatever the brand: lights, plugs, switches, fans, blinds, garage doors, locks, thermostats and sensors, and hubs with everything behind them. Aqara has an integration of its own. You don’t need an iPhone.

## How to connect
1. Put the accessory on your Wi-Fi first, with its own app or an iPhone.
2. Is it in Apple’s Home app, or another app that uses HomeKit? Remove it there first. It only accepts one at a time.
3. Find its 8-digit HomeKit code. It’s on the accessory, its box or its manual, next to a small house.
4. Look up the accessory’s address in your router’s list of devices, type it here and choose Connect.
5. Type the 8 digits.

## Good to know
- Accessories that use Bluetooth or Thread don’t work this way, and neither do cameras.
- A code with 11 digits is a Matter code. Choose Matter instead of this for it. Some accessories have both codes.
- Unlocking and opening a garage door asks first. Automations and scenes can only lock and close.
- For an ecobee thermostat, choose ecobee Local instead. It knows more of what an ecobee can do.
- Removing the accessory here also frees it for another app, if it’s switched on at that moment.
- “Already paired”, but not in any app? Reset the accessory the way its manual says.
- This was tested against a simulated accessory, not a real one.

## Version history
- 1.1.1 (2026-12-30): Says where a Matter code goes.
- 1.1.0 (2026-12-30): Wireless buttons, alarms, light and air quality sensors, and every zone of a presence sensor. Something behind a hub that doesn’t answer says so.
- 1.0.0 (2026-12-27): First version.
*/
import { throughHomeKit } from '../server/lib/homekit-devices.js';

export default {
  type: 'homekit', name: 'Apple HomeKit accessories', category: 'hubs',
  blurb: 'Lights, plugs, blinds, locks and sensors of any brand with the Apple Home label, on your Wi-Fi.',
  note: 'If it’s in Apple’s Home app, remove it there first. It only accepts one app of that kind at a time.',
  fields: [{ key: 'host', label: 'Accessory address', type: 'address', required: true }],
  pairing: { title: 'Have the HomeKit code ready', text: 'It has 8 digits and is on the accessory, its box or its manual, next to a small house. Then choose Connect.' },
  ...throughHomeKit(),
};
