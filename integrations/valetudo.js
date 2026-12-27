/*
Valetudo
Version 1.0.0

For robot vacuums from Dreame, Roborock, Xiaomi and others that run Valetudo, the free software that replaces the maker’s cloud. The app talks to the robot directly.

## How to connect
1. Valetudo has to be on the robot already. See valetudo.cloud for which robots that works with.
2. Open Valetudo in a browser and check that you can start the robot there.
3. Type the same address here and choose Connect. Only fill in a user name and password if you set them in Valetudo.

## Good to know
- If you named the rooms in Valetudo, each gets a button to clean only that room.
- Without Valetudo, a Roborock connects with the Roborock integration.
- This was tested against a simulated robot, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { UserError } from '../server/core/errors.js';
import { homeHost, request } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const CLEANING = { docked: 'docked', idle: 'stopped', returning: 'returning', cleaning: 'cleaning', paused: 'paused', manual_control: 'cleaning', moving: 'cleaning', error: 'stuck' };
const words = (s) => { const t = String(s).replaceAll('_', ' '); return t[0].toUpperCase() + t.slice(1); };
async function ask({ host, port, user, password }, path, body) {
  const text = await request(`http://${host}${port ? `:${port}` : ''}/api/v2/${path}`, { ...(body && { method: 'PUT', body }), timeout: 8000, headers: user ? { Authorization: `Basic ${Buffer.from(`${user}:${password ?? ''}`).toString('base64')}` } : {} });
  try { return JSON.parse(text); } catch { return null; }
}

export default {
  type: 'valetudo', name: 'Valetudo', category: 'other', ports: [80],
  blurb: 'Robot vacuums from Dreame, Roborock, Xiaomi and others that run Valetudo.',
  fields: [
    { key: 'host', label: 'Robot address', type: 'address', required: true },
    { key: 'user', label: 'User name', type: 'text', help: 'Only if you set one in Valetudo.' }, { key: 'password', label: 'Password', type: 'password' },
  ],

  async probe({ host, port }) { const a = await ask({ host, port }, 'robot'); return a?.modelName ? { uid: host, name: `${a.manufacturer} ${a.modelName}`, config: { host } } : null; },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, user: String(input.user ?? '').trim(), password: input.password ?? '' };
    let about;
    try { about = await ask(config, 'robot'); } catch (e) { if (e.status === 401) throw new UserError('Valetudo wants a user name and password. Fill in the ones you set there.'); }
    if (!about?.modelName) throw new UserError('Valetudo didn’t answer there. Check the address by opening it in a browser.');
    const { systemId } = await ask(config, 'valetudo').catch(() => null) ?? {};
    return { uid: systemId || config.host, name: `${about.manufacturer ?? ''} ${about.modelName}`.trim(), config: { ...config, name: `${about.manufacturer ?? ''} ${about.modelName}`.trim() } };
  },

  connect(ctx) {
    const { config } = ctx;
    let can = null;
    let learnedAt = 0;
    const learn = async () => {
      can = await ask(config, 'robot/capabilities');
      const has = (c) => can.includes(c);
      const presets = has('FanSpeedControlCapability') ? await ask(config, 'robot/capabilities/FanSpeedControlCapability/presets') : [];
      const rooms = has('MapSegmentationCapability') ? await ask(config, 'robot/capabilities/MapSegmentationCapability').catch(() => []) : [];
      ctx.setDevices([{ nativeId: 'main', name: config.name || 'Robot vacuum', kind: 'vacuum', model: config.name, caps: ['clean'], meta: { extraKeys: [
        ...(rooms ?? []).filter((r) => r.name).map((r) => ({ id: `room:${r.id}`, name: r.name, group: 'Clean one room' })),
        ...(presets ?? []).map((p) => ({ id: `suction:${p}`, name: words(p), group: 'Suction' })),
        ...(has('LocateCapability') ? [{ id: 'find', name: 'Find it' }] : []),
      ] } }]);
      learnedAt = Date.now();
    };
    const poll = poller(ctx, async () => {
      if (Date.now() - learnedAt > 10 * 60_000) await learn();
      const said = await ask(config, 'robot/state/attributes');
      const of = (name, type) => said.find((a) => a.__class === name && (!type || a.type === type));
      const s = of('StatusStateAttribute');
      const dock = of('DockStatusStateAttribute');
      const speed = of('PresetSelectionStateAttribute', 'fan_speed')?.value;
      ctx.setState('main', {
        cleaning: s?.value === 'idle' && s.flag === 'resumable' ? 'paused' : CLEANING[s?.value], battery: of('BatteryStateAttribute')?.level, active: speed ? [`suction:${speed}`] : [],
        text: s?.value === 'error' ? s.metaData?.error_description || s.error?.message || 'Something’s wrong. Have a look at the robot.' : dock && !['idle', 'pause'].includes(dock.value) ? { emptying: 'Emptying the bin', drying: 'Drying the mop', cleaning: 'Washing the mop' }[dock.value] ?? '' : '',
      });
    }, { every: 8000 });
    return {
      async command(_id, set) {
        const act = (c, body) => ask(config, `robot/capabilities/${c}`, body);
        if (set.clean) await act('BasicControlCapability', { action: { start: 'start', pause: 'pause', dock: 'home' }[set.clean] });
        else if (set.key === 'find') await act('LocateCapability', { action: 'locate' });
        else if (set.key.startsWith('suction:')) await act('FanSpeedControlCapability/preset', { name: set.key.slice(8) });
        else await act('MapSegmentationCapability', { action: 'start_segment_action', segment_ids: [set.key.slice(5)], iterations: 1, customOrder: true });
        poll.soon(1500);
      },
      close: poll.close,
    };
  },
};
