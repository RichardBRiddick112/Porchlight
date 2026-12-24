/*
SMLIGHT SLZB-07
Version 1.0.0

For the SMLIGHT SLZB-07 Zigbee USB stick, and the SLZB-07Mg24. It runs a Zigbee network of its own, so bulbs, plugs, sensors, locks, shades and thermostats of many brands connect straight to this app, without a hub of that brand.

## How to connect
1. Plug the stick into the computer that runs this app. A USB extension cable of a few feet helps a lot, because a computer disturbs the signal.
2. If the app runs in Docker, pass the stick on to it. The next part says how.
3. Choose Connect. The app looks for the stick by itself.
4. Choose a channel for the new network, or keep the network that’s already on the stick.
5. Choose “Search for new devices”, then put a device in pairing mode: hold its button for 5 to 10 seconds, or follow its manual.

## Docker
- Linux, such as a Raspberry Pi: in the app’s folder, run “docker compose -f docker-compose.yml -f docker-compose.zigbee.yml up -d --build”. Use that command for updates too.
- Windows: Docker can’t see USB devices by itself. Install usbipd-win and Ubuntu for WSL, then open PowerShell as administrator. Run “usbipd list” to find the stick, a CP210x, and its number, such as 2-4. Then run “usbipd bind --busid 2-4” and “usbipd attach --wsl --busid 2-4 --auto-attach”, and keep that window open. In a second window, run “wsl -d docker-desktop modprobe cp210x” and “wsl -d docker-desktop chmod 666 /dev/ttyUSB0”. After that, use the same command as on Linux. All but the bind step are needed again after each restart of the computer.
- In Docker, the app only starts while the stick is plugged in. If you unplugged it, plug it back in and run the command again.
- Mac: Docker on a Mac can’t use USB sticks. Run the app without Docker, or on a Raspberry Pi.
- Without Docker, on any computer, there’s nothing to set up. On Windows the stick needs the CP210x driver from Silicon Labs, which Windows usually installs by itself.

## Good to know
- To add devices later, go to Settings, Devices, By connection, and choose “Add devices”. You can remove them there too. It’s also on the page where you add a device.
- Plugs and bulbs with constant power pass on the signal of other devices. Add those first, and spread them through the house.
- A device that belongs to another hub has to be reset before it can join. Its manual says how.
- Remotes and wall buttons can join, but the app has no use for them yet.
- Channel 15 is a good first choice. If you have trouble, channel 25 is the farthest away from most Wi-Fi, but some older devices can’t use it. The channel can’t be changed later without adding all devices again.
- The network and its secret key are part of the app’s backup. If the stick breaks, plug in a new, empty one: it takes over the network. Some devices may have to be added again.
- Do you use this stick with Zigbee2MQTT or Home Assistant now? Stop that program first, because only one can use the stick. If you keep the network, choose the file database.db from Zigbee2MQTT’s data folder, and your devices come along. Without that file they have to be added again.
- The app can use one Zigbee stick at a time.
- The SLZB-07p7 and SLZB-07p10 have another chip and aren’t supported yet. The stick needs Zigbee coordinator software, which it comes with. With Thread software on it, it won’t work.
- What each device can do comes from the open-source projects zigbee-herdsman and zigbee-herdsman-converters.
- This was tested against a simulated stick, not a real one.

## Version history
- 1.0.0 (2026-12-24): First version.
*/
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';
import { CHANNELS, checkDatabase, findSticks, inspect, newNetwork, openNetwork, sameNetwork, settled } from '../server/lib/zigbee-network.js';

const NO_STICK = 'No Zigbee stick was found. Check that it’s plugged in. If the app runs in Docker, the stick has to be passed on to it first: the step-by-step instructions say how.';
const CHANNEL = { key: 'channel', label: 'Channel', type: 'choice', required: true, value: '15', options: CHANNELS.map((c) => ({ value: String(c), name: `${c}${c === 15 ? ' (recommended)' : c === 25 ? ' (if Wi-Fi gets in the way)' : ''}` })), help: 'The part of the air it uses. This can’t be changed later without adding all devices again.' };

/** Where the stick is. Without an address the app looks for it, because its name can change when it's plugged in again. */
async function locate(path) {
  if (path) return path;
  const sticks = await findSticks();
  if (!sticks.length) throw new UserError(NO_STICK);
  if (sticks.length > 1) throw Object.assign(new UserError('There’s more than one USB stick. Choose Configuration and type which one it is.'), { sticks });
  return sticks[0].path;
}

async function cleanPath(input) {
  const path = String(input ?? '').trim();
  const shared = /^tcp:\/\/([^/:]+):(\d{1,5})$/i.exec(path);
  if (shared) return `tcp://${await homeHost(shared[1])}:${shared[2]}`;
  if (path && !/^(\/dev\/[\w./:+-]+|COM\d{1,3})$/i.test(path)) throw new UserError('That doesn’t look right. It should look like /dev/ttyUSB0, or COM3 on Windows. Leave it empty to let the app look for it.');
  return path;
}

export default {
  type: 'smlight', name: 'SMLIGHT SLZB-07 (Zigbee)', category: 'hubs',
  blurb: 'A USB stick with a Zigbee network of its own, for bulbs, plugs and sensors of many brands.',
  note: 'Plug the stick in first. The app looks for it by itself.',
  fields: [{ key: 'path', label: 'USB port', type: 'text', placeholder: '/dev/ttyUSB0', help: 'Leave this empty to let the app look for the stick. Otherwise it looks like /dev/ttyUSB0, or COM3 on Windows.' }],
  network: { word: 'Zigbee' },

  /** The same stick was added a second time: keep the devices if it still has the same network. */
  again: (old, fresh) => (sameNetwork(old.network, fresh.network) ? { ...old, path: fresh.path } : fresh),

  async setup(input) {
    const path = await cleanPath(input.path);
    let at;
    try { at = await locate(path); } catch (e) {
      if (!e.sticks) throw e;
      return { ask: { title: 'Which stick is it?', text: 'There’s more than one USB stick. If you’re not sure, unplug the others and go back.', fields: [{ key: 'path', label: 'USB port', type: 'choice', required: true, value: e.sticks[0].path, options: e.sticks.map((s) => ({ value: s.path, name: [s.path, s.about].filter(Boolean).join(', ') })) }] } };
    }
    const stick = await inspect(at);
    if (input.network) {
      // Only the USB port changed. A stick without a network takes over the one we have.
      if (stick.network && !sameNetwork(stick.network, input.network)) throw new UserError('That stick already has a different Zigbee network. To use it, remove this one and add it as a new device.');
      return { uid: input.stick, name: 'Zigbee', config: { ...input, path } };
    }
    if (!input.channel) {
      const { network } = stick;
      const files = { key: 'database', label: 'Devices from Zigbee2MQTT', type: 'files', help: 'Only if you keep the network and used Zigbee2MQTT: choose the file database.db from its data folder.' };
      return { ask: network
        ? { title: 'This stick already has a Zigbee network', text: `It’s on channel ${network.channel}. You can keep it, or start a new, empty one. With a new one, the devices on the old network have to be reset and added again.`,
          fields: [{ key: 'start', label: 'Network', type: 'choice', required: true, value: 'keep', options: [{ value: 'keep', name: 'Keep the network that’s on it' }, { value: 'new', name: 'Create a new one' }] }, files, { ...CHANNEL, label: 'Channel for a new network' }] }
        : { title: 'Create your Zigbee network', text: 'The stick is found and still empty. The app makes a new network on it, with its own secret key.', fields: [CHANNEL] } };
    }
    const channel = Number(input.channel);
    if (!CHANNELS.includes(channel)) throw new UserError('Please choose a channel.');
    const keep = input.start === 'keep';
    if (stick.network && !['keep', 'new'].includes(input.start)) throw new UserError('Please choose what to do with the network that’s on the stick.');
    if (keep && !stick.network) throw new UserError('The network is no longer on the stick. Go back and connect it again.', 'start-over');
    // `stick` stays the same when a broken stick is replaced, because the network does too.
    const config = { path, stick: stick.id, network: keep ? stick.network : newNetwork(channel) };
    const file = [input.database].flat().find(Boolean);
    if (keep && file) config.database = checkDatabase(file);
    // Makes the network now, so any problem shows up here.
    const nothing = () => {};
    const net = await openNetwork({ path: at, network: config.network, saved: config, save: (patch) => Object.assign(config, patch), setDevices: nothing, setState: nothing, setOnline: nothing });
    await net.close();
    return { uid: stick.id, name: 'Zigbee', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let net = null;
    let closed = false;
    const link = keepLink(ctx, async () => {
      const path = await locate(config.path);
      const stick = await inspect(path, ctx.log);
      // Starting with our own network would erase the other one without asking.
      if (stick.network && !sameNetwork(stick.network, config.network)) throw new UserError('There’s a different Zigbee network on this stick now. Plug in the right stick, or remove this one and add it again.');
      if (closed) throw new Error('Closed');
      const opened = await openNetwork({
        path, network: config.network, saved: config, log: ctx.log, setDevices: ctx.setDevices, setState: ctx.setState, setOnline: ctx.setOnline,
        // Also when closing, just before the app stops.
        save: (patch) => { Object.assign(config, patch); ctx.saveConfig(patch); },
      });
      net = opened;
      opened.done.then(() => { if (net === opened) net = null; });
      return opened;
    });
    const live = () => { if (!net) throw new UserError('The Zigbee stick isn’t connected right now. Check that it’s plugged in.', 'offline'); return net; };
    return {
      async command(id, set) { await (await link.need()).command(id, set); },
      network: { about: () => live().about(), open: (seconds) => live().open(seconds), remove: (id) => live().remove(id), retry: (id) => live().retry(id) },
      async close() { closed = true; link.close(); await settled(); },
    };
  },
};
