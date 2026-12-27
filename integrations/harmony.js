/*
Logitech Harmony
Version 1.0.0

For a Logitech Harmony Hub, also the one that came with a Harmony Companion, Ultimate, Elite or Smart Control. Its activities and all the equipment it controls come along. The app talks to the hub directly.

## How to connect
1. Set the hub up in the Harmony app first, and check that its activities work.
2. Look up the hub’s address in your router’s list of devices.
3. Type the address here and choose Connect.

## Good to know
- The hub itself becomes a device with your Harmony activities as its sources. Switching it off ends the activity.
- Every piece of equipment becomes a device with the buttons it has in the Harmony app. Infrared only goes one way, so the app can’t tell whether that equipment is on.
- Logitech no longer makes these hubs. Changing their setup still goes through the Harmony app, but using them here doesn’t need the internet.
- This was tested against a simulated hub, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { UserError } from '../server/core/errors.js';
import { keepLink } from '../server/lib/link.js';
import { getJson, homeHost } from '../server/lib/net.js';

const PORT = 8088;
const ENGINE = 'vnd.logitech.harmony/vnd.logitech.harmony.engine';
const OFF = '-1';
// Harmony's names for the usual buttons, in the order of what fits best.
const USUAL = { up: ['DirectionUp', 'Up'], down: ['DirectionDown', 'Down'], left: ['DirectionLeft', 'Left'], right: ['DirectionRight', 'Right'], select: ['Select', 'OK', 'Enter'], back: ['Back', 'Return', 'Exit'], home: ['Home', 'Menu', 'SmartHub'], volumeUp: ['VolumeUp'], volumeDown: ['VolumeDown'], mute: ['Mute'], channelUp: ['ChannelUp'], channelDown: ['ChannelDown'] };
const KIND = { Television: 'tv', Projector: 'tv', StereoReceiver: 'receiver' };

async function lookUp({ host, port = PORT }, timeout = 5000) {
  const a = await getJson(`http://${host}:${port}/`, { method: 'POST', timeout, headers: { Origin: 'http://sl.dhg.myharmony.com', 'Content-Type': 'application/json', Accept: 'application/json', 'Accept-Charset': 'utf-8' }, body: JSON.stringify({ 'id ': 1, cmd: 'setup.account?getProvisionInfo', params: {} }) });
  const id = a?.data?.activeRemoteId;
  if (!id) throw new Error('Not a Harmony Hub');
  let domain = 'svcs.myharmony.com';
  try { domain = new URL(a.data.discoveryServer).host || domain; } catch { /* the usual one */ }
  return { id: String(id), domain };
}

/** The hub's lasting connection. Every question has a number, and its answer the same one. */
async function open(config) {
  const { id, domain } = await lookUp(config);
  const ws = new WebSocket(`ws://${config.host}:${config.port ?? PORT}/?domain=${domain}&hubId=${id}`, { handshakeTimeout: 8000 });
  const waiting = new Map();
  await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  ws.on('error', () => {});
  const link = {
    onNews: (_type, _data) => {},
    done: new Promise((r) => { ws.once('close', () => { for (const w of waiting.values()) w.reject(new Error('The hub hung up')); r(undefined); }); }),
    close: () => ws.terminate(),
    say(cmd, params) { const number = randomUUID(); ws.send(JSON.stringify({ hubId: id, timeout: 30, hbus: { cmd, id: number, params } })); return number; },
    ask(cmd, params) {
      return new Promise((resolve, reject) => {
        if (ws.readyState !== WebSocket.OPEN) { reject(new Error('Not connected')); return; }
        const number = link.say(cmd, params);
        const end = (fn) => (v) => { clearTimeout(timer); waiting.delete(number); fn(v); };
        const timer = setTimeout(() => waiting.get(number)?.reject(new Error('No answer from the hub')), 15_000);
        waiting.set(number, { resolve: end(resolve), reject: end(reject) });
      });
    },
  };
  let alive = true;
  ws.on('pong', () => { alive = true; });
  const beat = setInterval(() => { if (!alive) { ws.terminate(); return; } alive = false; ws.ping(); }, 30_000);
  link.done.then(() => clearInterval(beat));
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(String(raw)); } catch { return; }
    if (m.type) { link.onNews(m.type, m.data ?? {}); return; }
    const w = waiting.get(m.id);
    if (!w || Number(m.code) === 100) return; // 100 means it's still busy with it
    if (m.code !== undefined && Number(m.code) >= 300) w.reject(new Error(`The hub answered ${m.code} ${m.msg ?? ''}`)); else w.resolve(m.data ?? {});
  });
  return link;
}

const buttonsOf = (thing) => (thing.controlGroup ?? []).flatMap((g) => (g.function ?? []).map((f) => { try { return { ...JSON.parse(f.action), name: f.label || f.name, group: g.name }; } catch { return null; } })).filter((f) => f?.command);

export default {
  type: 'harmony', name: 'Logitech Harmony', category: 'hubs', ports: [PORT],
  blurb: 'A Harmony Hub with its activities and everything it controls.',
  fields: [{ key: 'host', label: 'Hub address', type: 'address', required: true }],

  async probe({ host, port }) { const { id } = await lookUp({ host, port }, 2500); return { uid: id, name: 'Harmony Hub', config: { host } }; },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    let link;
    try {
      const { id } = await lookUp(config);
      link = await open(config);
      const { activity = [], device = [] } = await link.ask(`${ENGINE}?config`, { verb: 'get' });
      if (!activity.length && !device.length) throw new UserError('This hub isn’t set up yet. Do that in the Harmony app first.');
      return { uid: id, name: 'Harmony', config };
    } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('No Harmony Hub answered there. Check the address, and that the hub’s light is on.');
    } finally { link?.close(); }
  },

  connect(ctx) {
    let activities = [];
    let equipment = [];
    let now = OFF;
    let before = '';
    const show = () => {
      ctx.setState('hub', { on: now !== OFF, source: now === OFF ? null : now, playback: null });
    };
    const usual = (buttons) => Object.fromEntries(Object.entries(USUAL).flatMap(([key, names]) => { const b = names.map((n) => buttons.find((x) => x.command === n)).find(Boolean); return b ? [[key, b.command]] : []; }));
    const learn = ({ activity = [], device = [] }) => {
      activities = activity.filter((a) => String(a.id) !== OFF).sort((a, b) => (a.activityOrder ?? 0) - (b.activityOrder ?? 0));
      equipment = device.map((d) => { const buttons = buttonsOf(d); return { d, buttons, usual: usual(buttons) }; }).filter((e) => e.buttons.length);
      ctx.setDevices([
        { nativeId: 'hub', name: 'Harmony', kind: 'media', model: 'Harmony Hub', caps: ['on', 'source'], meta: { box: true, sources: activities.map((a) => ({ id: String(a.id), name: a.label })) } },
        ...equipment.map(({ d, buttons, usual: known }) => ({
          nativeId: String(d.id), name: d.label, kind: KIND[d.type] ?? 'media', model: `${d.manufacturer ?? ''} ${d.model ?? ''}`.trim() || 'Harmony',
          caps: Object.keys(known).length ? ['keys'] : [], meta: { ...(KIND[d.type] ? {} : { box: true }), extraKeys: buttons.filter((b) => !Object.values(known).includes(b.command)).map((b) => ({ id: `h:${b.command}`, name: b.name })) },
        })),
      ]);
      show();
    };
    const link = keepLink(ctx, async () => {
      const l = await open(ctx.config);
      try {
        l.onNews = (type, data) => {
          if (type === 'harmony.engine?startActivityFinished') { now = String(data.activityId ?? now); show(); }
          if (type === 'connect.stateDigest?notify') {
            if (data.activityId !== undefined) { now = Number(data.activityStatus) === 0 ? OFF : String(data.activityId); show(); }
            // Someone changed the hub in the Harmony app.
            if (data.configVersion && before && String(data.configVersion) !== before) l.ask(`${ENGINE}?config`, { verb: 'get' }).then(learn).catch((e) => ctx.log(e.message));
            if (data.configVersion) before = String(data.configVersion);
          }
        };
        learn(await l.ask(`${ENGINE}?config`, { verb: 'get' }));
        now = String((await l.ask(`${ENGINE}?getCurrentActivity`, { verb: 'get' })).result ?? OFF);
        show();
      } catch (e) { l.close(); throw e; }
      return l;
    });
    return {
      async command(id, set) {
        const l = await link.need();
        if (id === 'hub') {
          let to = set.source;
          if (!to && 'on' in set) to = set.on ? (now !== OFF ? now : String(activities[0]?.id ?? '')) : OFF;
          if (!to) throw new UserError('Choose one of the Harmony activities first.');
          l.say('harmony.activityengine?runactivity', { async: 'true', timestamp: 0, activityId: to }); // the hub only answers when everything is on
          now = to;
          show();
          return;
        }
        const it = equipment.find((e) => String(e.d.id) === id);
        const command = it?.usual[set.key] ?? (set.key?.startsWith('h:') ? set.key.slice(2) : null);
        if (!command) throw new UserError('That equipment doesn’t have this button in the Harmony app.');
        const press = { timestamp: '0', verb: 'render', action: `{"command"::"${command}","type"::"IRCommand","deviceId"::"${id}"}` };
        l.say(`${ENGINE}?holdAction`, { ...press, status: 'press' });
        l.say(`${ENGINE}?holdAction`, { ...press, status: 'release', timestamp: '50' });
      },
      close: link.close,
    };
  },
};
