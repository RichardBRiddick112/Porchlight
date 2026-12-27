/*
Somfy TaHoma
Version 1.0.0

For shutters, blinds, awnings, garage doors, lights and plugs with a Somfy TaHoma, TaHoma Switch or Connexoon box. The app talks to the box directly.

## How to connect
1. Set everything up in the TaHoma app first.
2. In that app, turn on Developer Mode: open the menu, Help & advanced features, Advanced features, Developer Mode. If it isn’t there, sign in at somfy.com, open your box, and turn it on there.
3. Choose Generate a token, and copy it.
4. Find the box’s address in your router’s list of devices.
5. Type the address and the token here, and choose Connect.

## Good to know
- Motors with the older RTS radio never tell where they are, so there’s only open, close and stop for those.
- A garage door or gate asks before it opens, and automations and scenes can only close it.
- The Somfy myLink and RTS remotes without a TaHoma don’t work this way.
- Heating, alarms and sensors on the box aren’t supported yet.
- This was tested against a simulated box, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const ask = ({ host, port = 8443, token }, path, options = {}) => getJson(`https://${host}:${port}/enduser-mobile-web/1/enduserAPI/${path}`, { ...options, headers: { Authorization: `Bearer ${token}` } });
const COVERS = /^(RollerShutter|ExteriorScreen|Screen|Awning|Pergola|VenetianBlind|ExteriorVenetianBlind|AdjustableSlatsRollerShutter|SwingingShutter|Curtain|Window|Shutter)$/;
const DOORS = /^(GarageDoor|Gate)$/;

/** What this app needs to know about one thing on the box. */
export function understand(d) {
  const def = d.definition ?? {};
  const kindOf = d.uiClass ?? def.uiClass ?? '';
  const can = new Set((def.commands ?? []).map((c) => c.commandName ?? c.name));
  const state = Object.fromEntries((d.states ?? []).map((s) => [s.name, s.value]));
  const base = { nativeId: d.deviceURL, name: d.label, model: 'Somfy' };
  if (COVERS.test(kindOf) || DOORS.test(kindOf)) {
    const door = DOORS.test(kindOf);
    const exact = !door && can.has('setClosure') && state['core:ClosureState'] !== undefined;
    // An awning counts how far it's out. Everything else counts how far it's closed.
    const out = state['core:DeploymentState'];
    const word = state['core:OpenClosedState'] ?? state['core:OpenClosedUnknownState'] ?? state['core:OpenClosedPedestrianState'] ?? state['core:OpenClosedPartialState'];
    const position = typeof out === 'number' ? out : !door && typeof state['core:ClosureState'] === 'number' ? 100 - state['core:ClosureState'] : word === 'closed' ? 0 : word && word !== 'unknown' ? 100 : undefined;
    return { can, device: { ...base, kind: 'cover', caps: [...(exact || can.has('setDeployment') ? ['position'] : []), 'coverMove'], meta: door ? { garage: true } : {} }, state: { position } };
  }
  if (/^(Light|DimmableLight|OnOff)$/.test(kindOf)) {
    const dims = can.has('setIntensity');
    return { can, device: { ...base, kind: kindOf === 'OnOff' ? 'switch' : 'light', caps: dims ? ['on', 'brightness'] : ['on'], meta: {} }, state: { on: state['core:OnOffState'] === undefined ? undefined : state['core:OnOffState'] === 'on', brightness: dims ? state['core:LightIntensityState'] || undefined : undefined } };
  }
  return null;
}

export default {
  type: 'somfy', name: 'Somfy TaHoma', category: 'other',
  blurb: 'Somfy shutters, blinds, shades, awnings and garage doors with a TaHoma box.',
  note: 'You make a token in the TaHoma app first. The instructions below show where.',
  fields: [{ key: 'host', label: 'TaHoma address', type: 'address', required: true }, { key: 'token', label: 'Token', type: 'password', required: true, help: 'From Developer Mode in the TaHoma app.' }],

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, token: String(input.token).trim() };
    let gateways;
    try { gateways = await ask(config, 'setup/gateways'); } catch (e) {
      if (e.status === 401 || e.status === 403) throw new UserError('The box didn’t accept that token. Make a new one in the TaHoma app, under Developer Mode, and copy all of it.');
      throw new UserError('No TaHoma box answered there. Check the address, and that Developer Mode is on in the TaHoma app.');
    }
    if (!(await ask(config, 'setup/devices')).some(understand)) throw new UserError('The box answered, but has no shutters, blinds, doors or lights yet. Add them in the TaHoma app first.');
    return { uid: gateways[0]?.gatewayId ?? '', name: 'Somfy TaHoma', config };
  },

  connect(ctx) {
    const { config } = ctx;
    let known = new Map();
    const poll = poller(ctx, async () => {
      const list = (await ask(config, 'setup/devices')).map((d) => [d, understand(d)]).filter(([, x]) => x);
      known = new Map(list.map(([d, x]) => [d.deviceURL, x]));
      ctx.setDevices(list.map(([, x]) => x.device));
      for (const [d, x] of list) { ctx.setOnline(d.deviceURL, d.available !== false); ctx.setState(d.deviceURL, x.state); }
    }, { every: 10_000 });
    return {
      async command(id, set) {
        const x = known.get(id);
        if (!x) throw new Error('Not found yet');
        const { can } = x;
        const [name, parameters = []] = 'position' in set ? (can.has('setDeployment') ? ['setDeployment', [set.position]] : ['setClosure', [100 - set.position]])
          : set.move ? [{ open: can.has('deploy') ? 'deploy' : 'open', close: can.has('undeploy') ? 'undeploy' : 'close', stop: 'stop' }[set.move]]
            : set.brightness ? ['setIntensity', [set.brightness]] : [set.on ? 'on' : 'off'];
        if (!can.has(name)) throw new UserError('This motor can’t do that.');
        await ask(config, 'exec/apply', { method: 'POST', body: { label: 'Porchlight', actions: [{ deviceURL: id, commands: [{ name, parameters }] }] } });
        poll.soon(4000);
      },
      close: poll.close,
    };
  },
};
