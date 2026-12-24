/*
Bond
Version 1.0.1

For ceiling fans, fan lights, fireplaces and shades that came with a remote control, through a Bond Bridge.

## How to connect
1. Add your fans and shades in the Bond app first.
2. Unplug the Bond, then plug it back in, and wait until its light is steady. It shares its key only during the first few minutes.
3. Choose the Bond if it was found, or type its address, and choose Connect.
4. Missed the moment? Copy the “Local token” from the Bond’s settings in the Bond app, and paste it here.

## Good to know
- A Bond sends radio signals like the remote does, and can’t hear if they arrived. If someone uses the old remote, this app may show the wrong state.
- The light on a ceiling fan is a device of its own. In its settings, “Show this light under” puts it under Lighting or Fans.
- Does it control several rooms? Add it as shared equipment in Settings, Rooms.
- This was tested against a simulated device, not a real one.

## Version history
- 1.0.1 (2026-12-23): The saved token isn’t shown under Configuration.
- 1.0.0 (2026-12-23): First version.
*/
import { UserError } from '../server/core/errors.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const call = (c, path, options = {}) => getJson(`http://${c.host}${c.port ? `:${c.port}` : ''}/v2/${path}`, { ...options, headers: { 'BOND-Token': c.token ?? '' } });

export default {
  type: 'bond', name: 'Bond', category: 'fans', ports: [80],
  blurb: 'Ceiling fans, fireplaces and shades that came with a remote control.',
  fields: [
    { key: 'host', label: 'Bond address', type: 'address', required: true },
    { key: 'token', label: 'Bond token', type: 'text', secret: true, help: 'You can leave this empty if the Bond was plugged in during the last 10 minutes. Otherwise find it in the Bond app under your Bond’s settings, as “Local token”.' },
  ],
  pairing: { title: 'Unplug your Bond, then plug it back in', text: 'Wait until its light is steady, then choose Connect. It only shares its key for the first few minutes after it starts.' },

  async probe({ host, port }) {
    const v = await call({ host, port }, 'sys/version', { timeout: 2500 });
    return v.bondid ? { uid: v.bondid, name: `Bond ${v.bondid}`, config: { host } } : null;
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port, token: input.token || undefined };
    const v = await call(config, 'sys/version').catch(() => null);
    if (!v?.bondid) throw new UserError('There is no Bond at that address.');
    if (!config.token) config.token = (await call(config, 'token').catch(() => ({}))).token;
    if (!config.token) throw new UserError('The Bond is locked. Unplug it, plug it back in, wait a minute and try again.', 'press-button');
    await call(config, 'devices').catch((e) => { throw e.status === 401 ? new UserError("That token didn't work for this Bond.", 'password') : e; });
    return { uid: v.bondid, name: 'Bond', config };
  },

  connect(ctx) {
    let list = [];
    let listAt = 0;
    const ids = (o) => Object.keys(o).filter((k) => !k.startsWith('_'));
    const act = (id, action, argument) => call(ctx.config, `devices/${id}/actions/${action}`, { method: 'PUT', body: argument === undefined ? {} : { argument } });
    const poll = poller(ctx, async () => {
      if (Date.now() - listAt > 60_000) {
        const next = [];
        for (const id of ids(await call(ctx.config, 'devices'))) {
          const d = await call(ctx.config, `devices/${id}`);
          const can = (a) => d.actions.includes(a);
          const max = d.type === 'CF' && can('SetSpeed') ? (await call(ctx.config, `devices/${id}/properties`)).max_speed ?? 3 : 0;
          next.push({ id, d, can, max });
        }
        list = next;
        listAt = Date.now();
      }
      const devices = [];
      const states = [];
      for (const { id, d, can, max } of list) {
        const s = await call(ctx.config, `devices/${id}/state`);
        const add = (suffix, name, kind, caps, state, meta) => { devices.push({ nativeId: id + suffix, name, kind, caps, meta, model: 'Bond', roomHint: d.location }); states.push([id + suffix, state]); };
        if (d.type === 'MS') add('', d.name, 'cover', can('SetPosition') ? ['position', 'coverMove'] : ['coverMove'], { position: s.position !== undefined ? 100 - s.position : s.open === undefined ? undefined : s.open * 100 });
        else if (d.type === 'CF') add('', d.name, 'fan', max ? ['on', 'speed'] : ['on'], { on: Boolean(s.power), speed: max && s.speed ? Math.round(s.speed / max * 100) : undefined }, { speeds: max });
        else if (d.type !== 'LT') add('', d.name, 'switch', ['on'], { on: Boolean(s.power) });
        if (can('TurnLightOn')) add('/light', d.type === 'LT' ? d.name : `${d.name} light`, 'light', can('SetBrightness') ? ['on', 'brightness'] : ['on'], { on: Boolean(s.light), brightness: s.brightness || undefined });
      }
      ctx.setDevices(devices);
      for (const [id, state] of states) ctx.setState(id, state);
    }, { every: 6000 });

    return {
      async command(nativeId, set) {
        const [id, light] = nativeId.split('/');
        const max = list.find((x) => x.id === id)?.max;
        if (light) {
          if (set.brightness) await act(id, 'SetBrightness', set.brightness);
          else await act(id, set.on ? 'TurnLightOn' : 'TurnLightOff');
        } else if ('position' in set) await act(id, 'SetPosition', 100 - set.position);
        else if (set.move) await act(id, { open: 'Open', close: 'Close', stop: 'Hold' }[set.move]);
        else if (set.speed) await act(id, 'SetSpeed', Math.max(1, Math.round(set.speed / 100 * max)));
        else await act(id, set.on ? 'TurnOn' : 'TurnOff');
        poll.soon();
      },
      close: poll.close,
    };
  },
};
