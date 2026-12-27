/*
Lutron RadioRA 3
Version 1.0.2

For lights, fans and shades on a RadioRA 3 processor. HomeWorks QSX and Athena processors use the same system and may work too.

## How to connect
You do this once. You need the computer that runs Docker, and you need to be able to reach the processor.

1. Find the processor's address. It's in the Lutron app, or in your router's list of devices, and looks like 192.168.1.20.
2. On the computer that runs Docker, open PowerShell (on a Mac or Linux, open Terminal).
3. Go to your Downloads folder with this command:
    cd ~/Downloads
4. Copy this command, change 192.168.1.20 to your processor's address, and press Enter:
    docker run --rm -it -v "${PWD}:/keys" python:3.12-slim sh -c "pip install -q pylutron_caseta[cli]==0.30.1 && lap-pair 192.168.1.20 --cacert /keys/ra3-ca.crt --cert /keys/ra3-cert.crt --key /keys/ra3.key"
5. Wait until it asks you to press the button. This can take a minute the first time.
6. Within 3 minutes, press the small button on the processor, next to its light. It may be labeled Program. The message calls it the black button on the back, which is where it is on other Lutron hubs.
7. When it says "Successfully paired", three files are in your Downloads folder: ra3-ca.crt, ra3-cert.crt and ra3.key.
8. Back in this app, type the processor's address, choose all three files, and choose Connect.
9. Choose "Add loads", tick the ones you want, and pick a room for each.

Already paired with Home Assistant? Its caseta-bridge.crt, caseta.crt and caseta.key files work here too.

## Good to know
- Keep the three files private. Anyone on your home network who has them can control your lights. Once connected, you can delete them from Downloads.
- Lost the files, or removed the connection? Pair again to get new ones.
- Color and white tuning lights can be switched and dimmed, but their color can't be changed yet.
- Keypads, Pico remotes and motion sensors aren't supported yet.
- This was tested against a simulated processor, not a real one.

## How it works
RadioRA 3 uses a system called LEAP: lines of JSON over an encrypted connection on port 8081. RadioRA 2 used a simpler language that Lutron publishes. LEAP isn't published, so an update from Lutron can break this.
A processor only talks to apps that hold a key it made itself. Asking for a key takes a certificate that belongs to Lutron. It isn't part of this app, which is why pairing is done with a separate tool, pylutron-caseta (https://github.com/gurumitts/pylutron-caseta). That project is also where the commands in this file come from.

## Version history
- 1.0.2 (2026-12-27): Says where to go with a Caséta hub, which has its own integration now.
- 1.0.1 (2026-12-23): The address can be changed under Configuration without choosing the files again.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { idOf, openLeap, readKeys } from '../server/lib/leap.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const PROJECTS = ['Lutron RadioRA 3 Project', 'Lutron HWQS Project', 'Lutron Athena Project'];
const FAN = ['Off', 'Low', 'Medium', 'MediumHigh', 'High']; // 0, 25, 50, 75 and 100
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

const simple = (value) => ({ CommandType: 'GoToLevel', Parameter: [{ Type: 'Level', Value: value }] });
// What each type of load turns into, and how it's told to go to a level.
const LOADS = {
  dimmer: { name: 'Dimmer', kind: 'light', caps: ['on', 'brightness'], go: simple },
  switched: { name: 'Light switch', kind: 'light', caps: ['on'], go: simple },
  outlet: { name: 'Outlet or other', kind: 'switch', caps: ['on'], go: simple },
  fan: { name: 'Ceiling fan', kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 4 }, go: (v) => ({ CommandType: 'GoToFanSpeed', FanSpeedParameters: { FanSpeed: FAN[Math.ceil(v / 25)] } }) },
  shade: { name: 'Shade', kind: 'cover', caps: ['position', 'coverMove'], go: simple },
  motor: { name: 'Motor or screen', kind: 'cover', caps: ['coverMove'], go: simple },
  color: { name: 'Color light', kind: 'light', caps: ['on', 'brightness'], go: (v) => ({ CommandType: 'GoToSpectrumTuningLevel', SpectrumTuningLevelParameters: { Level: v } }) },
  white: { name: 'White tuning light', kind: 'light', caps: ['on', 'brightness'], go: (v) => ({ CommandType: 'GoToWhiteTuningLevel', WhiteTuningLevelParameters: { Level: v } }) },
  contact: { name: 'Contact output', kind: 'switch', caps: ['on'], go: (v) => ({ CommandType: 'GoToCCOLevel', CCOLevelParameters: { CCOLevel: v ? 'Closed' : 'Open' } }) },
};
const TYPES = { Dimmed: 'dimmer', Switched: 'switched', FanSpeed: 'fan', Shade: 'shade', OpenCloseStop: 'motor', SpectrumTune: 'color', ColorTune: 'color', WhiteTune: 'white', CCO: 'contact' };

/** Says what a failed connection means for the person setting it up. */
function explain(e, opened = false) {
  if (e instanceof UserError) return e;
  if (/certificate|SELF_SIGNED|UNABLE_TO|issuer/i.test(`${e.code} ${e.message}`) && !/alert/i.test(e.message)) return new UserError('These files belong to another processor. Pair again with this one, then choose the new files.');
  // A key it doesn't know is often only refused after the connection was made, sometimes without giving a reason.
  if (opened || /alert|ssl|tls/i.test(`${e.code} ${e.message}`)) return new UserError('The processor didn’t accept these files. Pair again, then choose the new files.');
  return new UserError('No RadioRA 3 processor answered there. Check the address, and that the processor is on.');
}

export default {
  type: 'lutron-ra3', name: 'Lutron RadioRA 3', category: 'lights', shared: true,
  blurb: 'Lights, fans and shades on a RadioRA 3 processor.',
  note: 'This one needs three key files, which you make once by pairing with the processor. Open the instructions below and follow them first.',
  fields: [
    { key: 'host', label: 'Processor address', type: 'address', required: true },
    { key: 'files', label: 'The three files from pairing', type: 'files', required: true, help: 'Choose ra3-ca.crt, ra3-cert.crt and ra3.key together. On Windows, hold Ctrl while you click each one.' },
  ],
  parts: { word: 'load', kinds: Object.entries(LOADS).map(([value, l]) => ({ value, name: l.name })) },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, ...(input.key && !input.files ? { ca: input.ca, cert: input.cert, key: input.key } : readKeys(input.files)) };
    let link;
    try {
      link = await openLeap(config, () => {});
      // Some systems only refuse a key after the first question.
      const { Project } = await link.read('/project');
      if (!PROJECTS.includes(Project?.ProductType)) throw new UserError('This isn’t a RadioRA 3 processor. If it’s a Caséta or RA2 Select hub, add it as “Lutron Caséta” instead.');
      const { Devices } = await link.read('/device?where=IsThisDevice:true').catch(() => ({}));
      return { uid: String(Devices?.[0]?.SerialNumber ?? config.host), name: Project.ProductType.includes('RadioRA') ? 'RadioRA 3' : 'Lutron', config };
    } catch (e) { throw explain(e, Boolean(link)); } finally { link?.close(); }
  },

  connect(ctx) {
    const levels = new Map(); // the last known level of every load, also the ones that aren't added
    const last = {}; // the level a light had before it went off
    const typeFor = (id) => LOADS[ctx.parts.find((p) => p.id === id)?.kind];
    const tell = (id) => {
      const type = typeFor(id);
      const level = levels.get(id);
      if (!type || level === undefined) return;
      if (type.kind === 'cover') { if (type.caps.includes('position')) ctx.setState(id, { position: level }); return; }
      ctx.setState(id, { on: level > 0, ...(level > 0 && type.caps.length > 1 ? { [type.caps[1]]: level } : {}) });
    };
    const onNews = (body) => {
      for (const s of body.ZoneStatuses ?? (body.ZoneStatus ? [body.ZoneStatus] : [])) {
        const id = idOf(s.Zone);
        const level = s.CCOLevel ? (s.CCOLevel === 'Closed' ? 100 : 0) : s.FanSpeed ? FAN.indexOf(s.FanSpeed) * 25 : Math.round(s.Level ?? -1);
        if (!id || level < 0) continue;
        levels.set(id, level);
        if (level > 0) last[id] = level;
        tell(id);
      }
    };
    const show = () => {
      ctx.setDevices(ctx.parts.map((p) => { const { kind, caps, meta } = LOADS[p.kind] ?? LOADS.dimmer; return { nativeId: p.id, name: p.name, kind, caps, meta, model: `Lutron, zone ${p.id}` }; }));
      for (const p of ctx.parts) tell(p.id);
    };
    show();
    const link = keepLink(ctx, async () => {
      let l;
      try {
        l = await openLeap(ctx.config, onNews);
        await l.subscribe('/zone/status'); // answers with everything as it is now, then with every change
      } catch (e) {
        l?.close();
        const why = explain(e, Boolean(l) && !/No answer/.test(e.message));
        throw /files/.test(why.message) ? why : e; // anything else may well be back in a minute
      }
      const beat = setInterval(() => { l.read('/server/1/status/ping').catch(() => l.close()); }, 60_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        const type = typeFor(id) ?? LOADS.dimmer;
        const steady = type.caps.includes('brightness') || type.caps.includes('speed');
        const level = 'position' in set ? set.position : set.on === false ? 0 : steady ? set.brightness ?? set.speed ?? last[id] ?? 100 : 100;
        const command = set.move ? { CommandType: { open: 'Raise', close: 'Lower', stop: 'Stop' }[set.move] } : type.go(level);
        await l.send(`/zone/${id}/commandprocessor`, { Command: command });
      },
      refresh: show,
      /** Rooms are "areas", which can be inside each other. Loads are "zones" inside those. */
      async find() {
        const l = await link.need();
        const { Areas = [] } = await l.read('/area');
        const found = [];
        for (const area of Areas) {
          const { Zones = [] } = await l.read(`/area/${idOf(area)}/associatedzone`);
          for (const z of Zones) {
            const kind = z.ControlType === 'Switched' && z.Category?.IsLight === false ? 'outlet' : TYPES[z.ControlType];
            // The area without a parent is the whole house, so it says nothing about the room.
            if (kind) found.push({ id: idOf(z), name: z.Name, kind, area: area.Parent ? area.Name : '' });
          }
          await wait(5);
        }
        return found;
      },
      close: link.close,
    };
  },
};
