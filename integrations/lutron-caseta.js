/*
Lutron Caséta
Version 1.0.0

For dimmers, switches, fan controls and shades on a Caséta Smart Hub (Smart Bridge), the Pro model included. RA2 Select works the same way.

## How to connect
You do this once. You need the computer that runs Docker, and you need to be able to reach the hub.

1. Find the hub's address. It's in the Lutron app under Settings, Advanced, Integration, or in your router's list of devices. It looks like 192.168.1.20.
2. On the computer that runs Docker, open PowerShell (on a Mac or Linux, open Terminal).
3. Go to your Downloads folder with this command:
    cd ~/Downloads
4. Copy this command, change 192.168.1.20 to your hub's address, and press Enter:
    docker run --rm -it -v "${PWD}:/keys" python:3.12-slim sh -c "pip install -q pylutron_caseta[cli]==0.30.1 && lap-pair 192.168.1.20 --cacert /keys/caseta-ca.crt --cert /keys/caseta-cert.crt --key /keys/caseta.key"
5. When it asks for it, press the small black button on the back of the hub.
6. When it says "Successfully paired", three files are in your Downloads folder: caseta-ca.crt, caseta-cert.crt and caseta.key.
7. Back in this app, type the hub's address, choose all three files, and choose Connect.
8. Choose "Add loads", tick the ones you want, and pick a room for each.

Already paired with Home Assistant? Its caseta-bridge.crt, caseta.crt and caseta.key files work here too.

## Good to know
- Keep the three files private. Anyone on your home network who has them can control your lights. Once connected, you can delete them from Downloads.
- Pico remotes, keypads and motion sensors aren't supported yet. A Pico keeps working with the lights it's paired with.
- Blinds that only tilt aren't supported yet.
- Lutron doesn't publish how the hub talks, so an update from Lutron can break this.
- This was tested against a simulated hub, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { idOf, openLeap, readKeys } from '../server/lib/leap.js';
import { keepLink } from '../server/lib/link.js';
import { homeHost } from '../server/lib/net.js';

const FAN = ['Off', 'Low', 'Medium', 'MediumHigh', 'High']; // 0, 25, 50, 75 and 100
const LOADS = {
  dimmer: { name: 'Dimmer', kind: 'light', caps: ['on', 'brightness'] },
  switched: { name: 'Light switch', kind: 'light', caps: ['on'] },
  outlet: { name: 'Outlet or other', kind: 'switch', caps: ['on'] },
  fan: { name: 'Ceiling fan', kind: 'fan', caps: ['on', 'speed'], meta: { speeds: 4 } },
  shade: { name: 'Shade', kind: 'cover', caps: ['position', 'coverMove'] },
};
/** What the hub calls a device, turned into what it is here. Remotes and sensors have no load, so they're left out. */
const kindOf = (type = '') => (/tilt/i.test(type) ? undefined : /fan/i.test(type) ? 'fan' : /shade|blind|drape/i.test(type) ? 'shade' : /plugin.*switch/i.test(type) ? 'outlet' : /switch/i.test(type) ? 'switched' : /dimmer|dimmed|0-10V/i.test(type) ? 'dimmer' : undefined);

function explain(e, opened = false) {
  if (e instanceof UserError) return e;
  if (/certificate|SELF_SIGNED|UNABLE_TO|issuer/i.test(`${e.code} ${e.message}`) && !/alert/i.test(e.message)) return new UserError('These files belong to another hub. Pair again with this one, then choose the new files.');
  if (opened || /alert|ssl|tls/i.test(`${e.code} ${e.message}`)) return new UserError('The hub didn’t accept these files. Pair again, then choose the new files.');
  return new UserError('No Caséta hub answered there. Check the address, and that the hub is on.');
}

export default {
  type: 'lutron-caseta', name: 'Lutron Caséta', category: 'lights', shared: true,
  blurb: 'Dimmers, switches, fans and shades on a Caséta or RA2 Select hub.',
  note: 'This one needs three key files, which you make once by pairing with the hub. Open the instructions below and follow them first.',
  fields: [
    { key: 'host', label: 'Hub address', type: 'address', required: true },
    { key: 'files', label: 'The three files from pairing', type: 'files', required: true, help: 'Choose caseta-ca.crt, caseta-cert.crt and caseta.key together. On Windows, hold Ctrl while you click each one.' },
  ],
  parts: { word: 'load', kinds: Object.entries(LOADS).map(([value, l]) => ({ value, name: l.name })) },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, ...(input.key && !input.files ? { ca: input.ca, cert: input.cert, key: input.key } : readKeys(input.files)) };
    let link;
    try {
      link = await openLeap(config, () => {});
      const { Project } = await link.read('/project');
      if (/RadioRA 3|HWQS|Athena/.test(Project?.ProductType ?? '')) throw new UserError('This is a RadioRA 3 or HomeWorks processor. Add it as “Lutron RadioRA 3” instead.');
      const { Devices = [] } = await link.read('/device');
      return { uid: String(Devices.find((d) => d.href === '/device/1')?.SerialNumber ?? config.host), name: 'Lutron Caséta', config };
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
      if (type.kind === 'cover') ctx.setState(id, { position: level });
      else ctx.setState(id, { on: level > 0, ...(level > 0 && type.caps.length > 1 ? { [type.caps[1]]: level } : {}) });
    };
    const onNews = ({ ZoneStatus: s }) => {
      const id = idOf(s?.Zone);
      const level = s?.FanSpeed ? FAN.indexOf(s.FanSpeed) * 25 : Math.round(s?.Level ?? -1);
      if (!id || level < 0) return;
      levels.set(id, level);
      if (level > 0) last[id] = level;
      tell(id);
    };
    const show = () => {
      ctx.setDevices(ctx.parts.map((p) => { const { kind, caps, meta } = LOADS[p.kind] ?? LOADS.dimmer; return { nativeId: p.id, name: p.name, kind, caps, meta, model: 'Lutron Caséta' }; }));
      for (const p of ctx.parts) tell(p.id);
    };
    // The hub tells about changes by itself. What's on now has to be asked load by load.
    const look = async (l) => { for (const p of ctx.parts) if (!levels.has(p.id)) await l.read(`/zone/${p.id}/status`).catch(() => {}); };
    show();
    const link = keepLink(ctx, async () => {
      let l;
      try {
        l = await openLeap(ctx.config, onNews);
        levels.clear();
        await l.read('/server/1/status/ping');
        await look(l);
      } catch (e) {
        l?.close();
        const why = explain(e, Boolean(l) && !/No answer/.test(e.message));
        throw /files/.test(why.message) ? why : e;
      }
      const beat = setInterval(() => { l.read('/server/1/status/ping').catch(() => l.close()); }, 60_000);
      l.done.then(() => clearInterval(beat));
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        const type = typeFor(id) ?? LOADS.dimmer;
        const level = 'position' in set ? set.position : set.on === false ? 0 : type.caps.length > 1 ? set.brightness ?? set.speed ?? last[id] ?? 100 : 100;
        const command = set.move ? { CommandType: { open: 'Raise', close: 'Lower', stop: 'Stop' }[set.move] }
          : type.kind === 'fan' ? { CommandType: 'GoToFanSpeed', FanSpeedParameters: { FanSpeed: FAN[Math.ceil(level / 25)] } }
            : { CommandType: 'GoToLevel', Parameter: [{ Type: 'Level', Value: level }] };
        await l.send(`/zone/${id}/commandprocessor`, { Command: command });
      },
      refresh() { show(); link.need().then(look).catch(() => {}); },
      async find() {
        const l = await link.need();
        const [{ Areas = [] }, { Devices = [] }] = [await l.read('/area').catch(() => ({})), await l.read('/device')];
        const rooms = new Map(Areas.filter((a) => a.Parent).map((a) => [idOf(a), a.Name]));
        return Devices.map((d) => ({ id: idOf(d.LocalZones?.[0]), name: d.Name, kind: kindOf(d.DeviceType), area: rooms.get(idOf(d.AssociatedArea)) ?? '' })).filter((d) => d.id && d.kind);
      },
      close: link.close,
    };
  },
};
