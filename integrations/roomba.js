/*
iRobot Roomba
Version 1.0.0

For Roomba vacuums and Braava jet m6 mops with Wi-Fi. The app talks to the robot directly.

## How to connect
1. Set the robot up in the iRobot Home app first, then close that app on every phone. The robot only talks to one app at a time.
2. Put the robot on its dock.
3. Type its address here. It’s in your router’s list of devices, often as “Roomba” or “iRobot”.
4. Hold the Home button on the robot for about 2 seconds, until it plays a few tones and its light blinks. On robots with one button, hold that one, and on some it’s Home and Spot together.
5. Choose Connect within a minute.

## Good to know
- While this app is connected, the iRobot app goes through the internet instead, so both keep working.
- Newer models, such as the Combo j9+ and those from 2025, only give their password through iRobot’s own computers. Those can’t be connected this way.
- Cleaning one room isn’t possible from here. Use the iRobot app for that.
- This was tested against a simulated robot, not a real one.

## Version history
- 1.0.0 (2026-12-27): First version.
*/
import { constants } from 'node:crypto';
import tls from 'node:tls';
import mqtt from 'mqtt';
import { UserError } from '../server/core/errors.js';
import { homeHost } from '../server/lib/net.js';
import { askUdp } from '../server/lib/udp.js';

const PORT = 8883;
const FIND = 5678;
// These robots have certificates of their own, and an older way to greet.
const SAFETY = { rejectUnauthorized: false, ciphers: 'DEFAULT:!DH', secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT };
const PHASE = {
  charge: 'docked', recharge: 'docked', evac: 'docked', refill: 'docked', new: 'cleaning', run: 'cleaning', resume: 'cleaning', spot: 'cleaning', stuck: 'stuck', chargingerror: 'stuck',
  hmUsrDock: 'returning', hmPostMsn: 'returning', hmMidMsn: 'returning', dock: 'returning', dockend: 'returning', pause: 'paused', stop: 'stopped', cancelled: 'stopped', completed: 'stopped',
};
const WRONG = {
  1: 'A wheel is off the floor', 2: 'The brushes are stuck', 3: 'A wheel is off the floor', 4: 'A wheel is stuck', 5: 'A wheel is stuck', 6: 'Stuck near an edge', 7: 'A wheel needs a look', 8: 'The bin needs a look', 9: 'The bumper is stuck', 10: 'A wheel needs a look', 11: 'The bin needs a look', 12: 'Clean the edge sensors',
  13: 'Both wheels are off the floor', 14: 'The bin is missing', 16: 'Someone bumped it', 17: 'The way is blocked', 18: 'It can’t get onto the dock', 19: 'It can’t leave the dock', 20: 'It can’t get onto the dock', 23: 'The battery needs a look', 33: 'The way is blocked', 35: 'It can’t mop', 36: 'The bin is full', 37: 'The tank is empty', 45: 'The lid is open', 46: 'The battery is almost empty', 48: 'The way is blocked', 52: 'The mop pad needs a look',
  85: 'The way to the dock is blocked', 86: 'The way to the dock is blocked', 106: 'The battery is too warm', 121: 'Clean the charging contacts',
};

/** The robot tells its name and number to whoever asks. */
async function hello({ host, findPort = FIND }, options) {
  return askUdp(host, findPort, 'irobotmcs', (m) => { let a; try { a = JSON.parse(String(m)); } catch { return undefined; } const id = /^(?:Roomba|iRobot)-(.+)$/.exec(a.hostname ?? '')?.[1]; return id ? { id, name: a.robotname || 'Roomba', model: a.sku ?? '' } : undefined; }, options);
}

/** Only answers for a short while after someone held the Home button. */
function password({ host, port = PORT }) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, ...SAFETY });
    let got = Buffer.alloc(0);
    const end = (fn, v) => { clearTimeout(timer); socket.destroy(); fn(v); };
    const timer = setTimeout(() => end(resolve, null), 10_000);
    socket.on('secureConnect', () => socket.write(Buffer.from('f005efcc3b2900', 'hex')));
    socket.on('error', (e) => end(reject, e));
    socket.on('close', () => end(resolve, null));
    socket.on('data', (d) => {
      got = Buffer.concat([got, d]);
      if (got.equals(Buffer.from('f005efcc3b2903', 'hex'))) { end(reject, new UserError('This model only gives its password through iRobot’s own computers, so it can’t be connected this way.')); return; }
      if (got.length > 7 && got.length >= got[1] + 2) end(resolve, got.subarray(7).toString().replace(/\0+$/, '') || null);
    });
  });
}
const open = (c, options = {}) => mqtt.connect(`mqtts://${c.host}:${c.port ?? PORT}`, { ...SAFETY, username: c.id, password: c.password, clientId: c.id, clean: false, keepalive: 60, reconnectPeriod: 15_000, connectTimeout: 15_000, ...options });

/** What the robot says about itself, in the app's own words. */
export function stateOf(s) {
  const m = s.cleanMissionStatus;
  const out = { battery: s.batPct };
  if (!m) return out;
  let cleaning = PHASE[m.phase] ?? 'stopped';
  if (cleaning === 'stopped' && m.cycle && m.cycle !== 'none') cleaning = 'paused'; // halfway a job
  if (m.error && cleaning !== 'docked') cleaning = 'stuck';
  const text = m.error ? WRONG[m.error] ?? `Something’s wrong (error ${m.error})` : m.phase === 'evac' ? 'Emptying the bin' : s.bin?.present === false ? 'The bin is missing' : s.bin?.full ? 'The bin is full' : m.phase === 'recharge' || m.phase === 'hmMidMsn' ? 'Recharging, then it goes on' : '';
  return { ...out, cleaning, text };
}

export default {
  type: 'roomba', name: 'iRobot Roomba', category: 'other', ports: [PORT],
  blurb: 'Roomba robot vacuums and Braava jet m6 mops, directly over your Wi-Fi.',
  note: 'Close the iRobot app on every phone first. The robot only talks to one app at a time.',
  fields: [{ key: 'host', label: 'Robot address', type: 'address', required: true }],
  pairing: { title: 'Hold the Home button on the robot', text: 'Put it on its dock, and hold Home for about 2 seconds, until it plays a few tones and its light blinks. Then choose Connect.' },

  async probe({ host, findPort }) { const { id, name } = await hello({ host, findPort }, { tries: 2, wait: 800 }); return { uid: id, name, config: { host } }; },

  async setup(input) {
    const c = { host: await homeHost(input.host), port: input.port, findPort: input.findPort };
    const about = await hello(c).catch(() => null);
    if (!about) throw new UserError('No Roomba answered there. Check the address, and that the robot is on its dock.');
    let key;
    try { key = await password(c); } catch (e) { if (e instanceof UserError) throw e; }
    key ||= input.password && input.id === about.id ? input.password : null; // the one from before may still be right
    if (!key) throw new UserError('The robot didn’t give its password. Hold Home until it plays a few tones and its light blinks, then choose Connect within a minute.');
    return { uid: about.id, name: about.name, config: { ...c, id: about.id, name: about.name, model: about.model, password: key } };
  },

  connect(ctx) {
    const { config } = ctx;
    const said = {};
    ctx.setDevices([{ nativeId: 'main', name: config.name || 'Roomba', kind: 'vacuum', model: `iRobot ${config.model ?? ''}`.trim(), caps: ['clean'], meta: { extraKeys: [{ id: 'find', name: 'Find it' }] } }]);
    const client = open(config);
    client.on('connect', () => ctx.ok());
    client.on('error', (e) => ctx.fail(/not auth|bad user/i.test(e.message) || [4, 5].includes(e.code) ? new UserError('The robot no longer accepts the password. Open Configuration and choose Pair again.') : e));
    client.on('close', () => ctx.fail(new UserError('The robot isn’t answering. If the iRobot app is open on a phone at home, close it. The robot only talks to one app at a time.')));
    client.on('message', (_topic, raw) => {
      let m;
      try { m = JSON.parse(String(raw)); } catch { return; }
      const news = m.state?.reported;
      if (!news) return;
      for (const [k, v] of Object.entries(news)) said[k] = v && typeof v === 'object' && !Array.isArray(v) ? { ...said[k], ...v } : v;
      ctx.setState('main', stateOf(said));
    });
    return {
      async command(_id, set) {
        if (!client.connected) throw new Error('Not connected');
        const halfway = stateOf(said).cleaning === 'paused';
        const command = set.key === 'find' ? 'find' : set.clean === 'start' ? (halfway ? 'resume' : 'start') : set.clean;
        const tell = (c) => client.publishAsync('cmd', JSON.stringify({ command: c, time: Math.floor(Date.now() / 1000), initiator: 'localApp' }));
        // It only goes home once it stands still.
        if (command === 'dock' && stateOf(said).cleaning === 'cleaning') { await tell('pause'); await new Promise((r) => { setTimeout(r, 1500); }); }
        await tell(command);
      },
      close() { client.end(true); },
    };
  },
};
