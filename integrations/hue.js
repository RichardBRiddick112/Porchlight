/*
Philips Hue
Version 1.2.0

For bulbs, light strips, plugs, motion sensors and door sensors on a Hue Bridge, with your Hue scenes. Works with the Hue Bridge Pro, the square bridge and the old round one.

## How to connect
1. Add your lights in the Hue app first.
2. Choose the bridge if it was found, or type its address. It’s in the brand’s own app, or in your router’s list of devices, and looks like 192.168.1.20.
3. Press the round button in the middle of the bridge once.
4. Choose Connect within 30 seconds.

## Good to know
- The app talks to the bridge directly, inside your home. It doesn’t need a Hue account or the internet.
- A change made in the Hue app or with a Hue dimmer shows up here right away.
- New lights and sensors you add in the Hue app show up here by themselves. They go into the room with the same name, if you have one here.
- The Hue scenes of a room are together in one device, such as “Kitchen scenes”, with a button for each. It’s under Lighting. Activities, scenes and automations here can use those buttons too.
- If you use MotionAware, where lights notice movement, each area shows up as a motion sensor.
- Dimmers, wall switches and cameras aren’t shown. They keep working as you set them up in the Hue app.
- Everything here needs a bridge with up-to-date software. In the Hue app, open Settings, Software update. A bridge with old software, and the old round bridge, still work for lights and motion sensors, but without scenes, rooms and door sensors, and changes made elsewhere take a few seconds to show.
- Bulbs that are connected by Bluetooth, without a bridge, aren’t supported.
- This was tested against a simulated bridge, not a real one.

## Version history
- 1.2.0 (2026-12-28): Hue scenes are listed with the lights instead of the plugs.
- 1.1.0 (2026-12-24): Uses Hue’s newer way of connecting (API v2). Changes show up right away. Added Hue scenes, rooms, door and window sensors, and MotionAware areas. You don’t have to connect again.
- 1.0.0 (2026-12-23): First version.
*/
import https from 'node:https';
import { UserError } from '../server/core/errors.js';
import { fromByte, hsToXy, kelvinToMired, miredToKelvin, toByte, xyToHs } from '../server/lib/color.js';
import { keepLink } from '../server/lib/link.js';
import { getJson, homeHost } from '../server/lib/net.js';
import { poller } from '../server/lib/poll.js';

const V2_SOFTWARE = 1948086000; // the first bridge software with API v2
const CHECK_EVERY = 30_000; // a bridge that loses power can't say goodbye, so ask now and then
const AT_ONCE = 3; // a bridge refuses more questions than this at the same time
const WARM = 500; // the warmest and coolest white in mireds, for bulbs that don't say
const COOL = 153;

const FORGOTTEN = 'The Hue Bridge forgot this app. Remove it here, then add it again.';
const origin = (c, scheme) => `${scheme}://${c.host}${c.port ? `:${c.port}` : ''}`;
const pause = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Newer bridges only answer on HTTPS and older ones only on HTTP, so try both, starting with what worked before. */
async function readConfig(config) {
  for (const scheme of config.scheme === 'http' ? ['http', 'https'] : ['https', 'http']) {
    try {
      const info = await getJson(`${origin(config, scheme)}/api/config`, { timeout: 3000 });
      if (info.bridgeid) return { info, scheme };
    } catch { /* try the other way */ }
  }
  return null;
}

// ---------- API v2 ----------

/** Adds what changed to what we knew. Lists are replaced as a whole. */
function merge(old, news) {
  const next = { ...old };
  for (const [k, v] of Object.entries(news)) next[k] = v && old?.[k] && typeof v === 'object' && !Array.isArray(v) ? merge(old[k], v) : v;
  return next;
}

/** The numbers from API v1 where there is one, so lights that were added before keep their room and name. */
const idOf = (r, sort) => `${sort}-${/^\/(?:lights|sensors)\/(\d+)$/.exec(r.id_v1 ?? '')?.[1] ?? r.id}`;

function mireds(ct) {
  const { mirek_minimum: low, mirek_maximum: high } = ct.mirek_schema ?? {};
  return [low > 0 ? low : COOL, high > 0 && high <= 1000 ? Math.min(high, WARM) : WARM];
}

function lightState(l) {
  const { on, dimming, color, color_temperature: ct } = l;
  return {
    on: on?.on,
    brightness: dimming?.brightness === undefined ? undefined : Math.max(1, Math.round(dimming.brightness)),
    color: color?.xy ? xyToHs(color.xy.x, color.xy.y) : undefined,
    ct: ct?.mirek ? miredToKelvin(ct.mirek) : undefined,
    colorMode: ct && (ct.mirek || !color) ? 'white' : color ? 'color' : undefined,
  };
}

const SENSORS = {
  motion: (r) => ({ motion: r.motion?.motion_report?.motion ?? r.motion?.motion }),
  convenience_area_motion: (r) => ({ motion: r.motion?.motion_report?.motion ?? r.motion?.motion }),
  temperature: (r) => { const t = r.temperature?.temperature_report?.temperature ?? r.temperature?.temperature; return { temperature: t === undefined ? undefined : Math.round(t * 10) / 10 }; },
  contact: (r) => { const state = r.contact_report?.state; return { contact: state && state === 'contact' }; },
};
const SCENES = { scene: 'active', smart_scene: 'activate' };

/**
 * Turns everything on the bridge into our devices. `from` lists the parts of the bridge that a device's state comes from.
 * @param {Map<string, any>} things
 */
function understand(things) {
  const all = [...things.values()];
  const of = (type) => all.filter((r) => r.type === type);
  const parts = (type) => new Map(of(type).map((r) => [r.owner?.rid, r]));
  const batteries = parts('device_power');
  const links = parts('zigbee_connectivity');
  const roomOf = new Map(of('room').flatMap((r) => [r, ...(r.children ?? []).map((c) => things.get(c.rid))].filter(Boolean).map((x) => [x.id, r.metadata?.name])));
  const found = [];
  const add = (r, about, state) => {
    const owner = r.owner?.rid;
    const [battery, link] = [batteries.get(owner), links.get(owner)];
    found.push({ target: r, from: [r.id, battery?.id, link?.id], online: !['connectivity_issue', 'disconnected'].includes(link?.status),
      state: { ...state, battery: battery?.power_state?.battery_level }, device: { meta: {}, ...about } });
  };

  const lights = of('light');
  for (const l of lights) {
    const device = things.get(l.owner?.rid);
    const alone = lights.filter((x) => x.owner?.rid === l.owner?.rid).length === 1;
    const plug = !l.dimming || device?.product_data?.product_archetype === 'plug';
    const ct = l.color_temperature;
    add(l, {
      nativeId: idOf(l, 'light'), name: (alone && device?.metadata?.name) || l.metadata?.name || 'Hue light', kind: plug ? 'switch' : 'light',
      model: device?.product_data?.product_name ?? device?.product_data?.model_id, roomHint: roomOf.get(device?.id),
      caps: ['on', ...(l.dimming ? ['brightness'] : []), ...(l.color ? ['color'] : []), ...(ct ? ['ct'] : [])],
      meta: ct ? { ctRange: mireds(ct).reverse().map(miredToKelvin) } : {},
    }, lightState(l));
  }
  for (const [type, read] of Object.entries(SENSORS)) {
    for (const r of of(type)) {
      const owner = things.get(r.owner?.rid);
      const name = owner?.metadata?.name ?? owner?.name ?? 'Hue sensor';
      add(r, {
        nativeId: idOf(r, 'sensor'), name: type === 'temperature' ? `${name} temperature` : name, kind: 'sensor', caps: [],
        model: owner?.product_data?.product_name ?? (type === 'convenience_area_motion' ? 'MotionAware area' : undefined),
        roomHint: roomOf.get(owner?.id) ?? roomOf.get(owner?.group?.rid),
      }, read(r));
    }
  }
  const scenes = Map.groupBy(all.filter((r) => SCENES[r.type] && r.metadata?.name), (r) => r.group?.rid);
  for (const [id, list] of scenes) {
    const group = things.get(id);
    found.push({ from: [], online: true, state: {}, device: {
      nativeId: `scenes-${id}`, name: `${group?.metadata?.name ?? 'Hue'} scenes`, kind: 'switch', caps: [], model: 'Hue scenes', roomHint: roomOf.get(id),
      meta: { scenes: true, extraKeys: list.map((s) => ({ id: s.id, name: s.metadata.name })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) },
    } });
  }
  return found;
}

/** The bridge keeps this answer open and adds a line each time something changes. */
function listen(url, headers, heard, ended) {
  let over = false;
  const end = () => { if (!over) { over = true; req.destroy(); ended(); } };
  // Like in net.js, home bridges sign their own certificate.
  const req = https.get(url, { headers: { ...headers, Accept: 'text/event-stream' }, agent: false, rejectUnauthorized: false }, (res) => {
    if (res.statusCode !== 200) return end();
    let rest = '';
    res.setEncoding('utf8');
    res.on('data', (text) => {
      const lines = (rest + text).split('\n');
      rest = lines.pop();
      for (const line of lines) {
        if (over || !line.startsWith('data:')) continue;
        try { heard(JSON.parse(line.slice(5))); } catch { end(); }
      }
    });
    res.on('close', end);
  });
  req.on('socket', (s) => s.setKeepAlive(true, CHECK_EVERY));
  req.on('error', end);
  return end;
}

/** Resolves to a link for keepLink, or null if the bridge doesn't know API v2. */
async function openV2(ctx) {
  const { config } = ctx;
  const root = origin(config, 'https');
  const headers = { 'hue-application-key': config.username };
  const things = new Map();
  const asked = new Map(); // colors chosen here, by light
  let devices = [];
  let waiting = []; // news that came in before we had the whole list
  let closed = false;
  let relist;
  let check;
  let finish;
  const done = new Promise((r) => { finish = r; });

  let busy = 0;
  const line = [];
  /** Asks one thing, waiting for its turn, and again a little later if the bridge says it's too busy. */
  async function ask(path, options = {}) {
    if (busy >= AT_ONCE) await new Promise((r) => { line.push(r); }); else busy += 1;
    try {
      for (let wait = 250; ; wait *= 2) {
        try {
          return await getJson(`${root}/clip/v2/resource${path}`, { ...options, headers, timeout: 8000 });
        } catch (e) {
          if (e.status === 403) throw new UserError(FORGOTTEN);
          if (![429, 503].includes(e.status) || wait > 2000 || closed) throw e;
          await pause(wait);
        }
      }
    } finally {
      const next = line.shift();
      if (next) next(); else busy -= 1;
    }
  }

  /**
   * A bulb that can't make a color shows the nearest one, and the bridge reports that one.
   * Keep showing what was chosen until the light really changes to something else.
   */
  function chosen(light, color) {
    const mine = asked.get(light?.id);
    if (!mine || !color) return color;
    const now = JSON.stringify(light.color.xy);
    if (!mine.became && now !== mine.before) mine.became = now;
    if (now === (mine.became ?? mine.before)) return mine.color;
    asked.delete(light.id);
    return color;
  }
  /** @param {Set<string>} [changed] only devices that these parts of the bridge belong to */
  function report(changed) {
    for (const d of devices) {
      if (changed && !d.from.some((id) => changed.has(id))) continue;
      ctx.setState(d.device.nativeId, { ...d.state, color: chosen(d.target, d.state.color) });
      ctx.setOnline(d.device.nativeId, d.online);
    }
  }
  function list() {
    if (closed) return;
    devices = understand(things);
    ctx.setDevices(devices.map((d) => d.device));
    report();
  }
  function hear(events) {
    if (waiting) { waiting.push(events); return; }
    const changed = new Set();
    let different = false;
    for (const { type, data } of events) {
      for (const r of data ?? []) {
        if (type === 'delete') things.delete(r.id);
        else if (type === 'add' || things.has(r.id)) things.set(r.id, merge(things.get(r.id), r));
        else continue;
        changed.add(r.id);
        if (type !== 'update' || r.metadata || r.children || r.services || r.product_data) different = true;
      }
    }
    // Adding or renaming something comes as a handful of messages.
    if (different) { clearTimeout(relist); relist = setTimeout(list, 500); }
    devices = understand(things);
    report(changed);
  }

  const started = Date.now();
  let retry;
  // If the bridge ends it right away, don't keep knocking.
  const hangUp = listen(`${root}/eventstream/clip/v2`, headers, hear, () => { retry = setTimeout(finish, Date.now() - started < 4000 ? 4000 : 0); });
  function close() {
    closed = true;
    hangUp();
    clearTimeout(retry);
    clearTimeout(relist);
    clearTimeout(check);
    finish();
  }

  try {
    const { data } = await ask('');
    // A bridge that is still starting up may not know its lights yet. Without this they'd be removed here.
    if (!data?.some((r) => r.type === 'bridge')) throw new Error('The Hue Bridge is still starting');
    for (const r of data) things.set(r.id, r);
  } catch (e) {
    close();
    if (e.status === 404) return null;
    throw e;
  }
  list();
  const early = waiting;
  waiting = null;
  early.forEach(hear);

  const alive = async () => {
    try { await ask('/bridge').catch(() => ask('/bridge')); } catch { close(); return; }
    if (!closed) check = setTimeout(alive, CHECK_EVERY);
  };
  check = setTimeout(alive, CHECK_EVERY);

  return {
    done, close,
    async command(nativeId, set) {
      const put = (r, body) => ask(`/${r.type}/${r.id}`, { method: 'PUT', body });
      if (set.key) {
        const scene = things.get(set.key);
        if (!SCENES[scene?.type]) throw new UserError('That Hue scene isn’t on the bridge any more.');
        await put(scene, { recall: { action: SCENES[scene.type] } });
        return;
      }
      const light = devices.find((d) => d.device.nativeId === nativeId)?.target;
      if (!light) throw new Error('The Hue Bridge no longer has this light');
      const body = {};
      if ('on' in set) body.on = { on: set.on };
      if (set.brightness) body.dimming = { brightness: set.brightness };
      if (set.color) {
        body.color = { xy: hsToXy(set.color) };
        asked.set(light.id, { color: set.color, before: JSON.stringify(light.color.xy) });
      }
      if (set.ct) { const [low, high] = mireds(light.color_temperature); body.color_temperature = { mirek: Math.min(high, Math.max(low, kelvinToMired(set.ct))) }; }
      try { await put(light, body); } catch (e) { asked.delete(light.id); throw e; }
    },
  };
}

// ---------- API v1, for the old round bridge and for old software ----------

const lightKind = (type) => (/plug|on\/off/i.test(type) ? 'switch' : 'light');

async function openV1(ctx, scheme) {
  const root = `${origin(ctx.config, scheme)}/api/${ctx.config.username}`;
  let finish;
  const done = new Promise((r) => { finish = r; });

  async function read() {
    const [lights, sensors] = await Promise.all([getJson(`${root}/lights`), getJson(`${root}/sensors`)]);
    if (Array.isArray(lights)) throw new UserError(FORGOTTEN);
    const devices = [];
    const states = [];
    for (const [id, l] of Object.entries(lights)) {
      const s = l.state;
      const caps = ['on'];
      if (s.bri !== undefined) caps.push('brightness');
      if (s.hue !== undefined || s.xy) caps.push('color');
      const range = l.capabilities?.control?.ct;
      if (s.ct !== undefined) caps.push('ct');
      devices.push({ nativeId: `light-${id}`, name: l.name, kind: lightKind(l.type), model: l.productname ?? l.modelid, caps, meta: range?.max ? { ctRange: [miredToKelvin(Math.min(range.max, WARM)), miredToKelvin(range.min)] } : {} });
      states.push([`light-${id}`, {
        on: s.on, brightness: s.bri === undefined ? undefined : fromByte(s.bri, 254),
        ct: s.ct ? miredToKelvin(s.ct) : undefined,
        color: s.hue !== undefined ? { h: Math.round(s.hue / 65535 * 360) % 360, s: Math.round(s.sat / 254 * 100) } : s.xy ? xyToHs(...s.xy) : undefined,
        colorMode: s.colormode ? (s.colormode === 'ct' ? 'white' : 'color') : undefined,
      }, s.reachable !== false]);
    }
    for (const [id, s] of Object.entries(sensors)) {
      const reading = s.type === 'ZLLPresence' ? { motion: s.state.presence } : s.type === 'ZLLTemperature' ? { temperature: s.state.temperature / 100 } : null;
      if (!reading) continue;
      devices.push({ nativeId: `sensor-${id}`, name: s.name, kind: 'sensor', model: s.productname ?? s.modelid, caps: [] });
      states.push([`sensor-${id}`, { ...reading, battery: s.config?.battery ?? undefined }, s.config?.reachable !== false]);
    }
    ctx.setDevices(devices);
    for (const [id, state, online] of states) { ctx.setState(id, state); ctx.setOnline(id, online); }
  }

  await read();
  // When it stops answering, start over: it may come back with newer software.
  const poll = poller({ ok() {}, fail: () => finish() }, read, { every: 3000 });
  done.then(poll.close);
  return {
    done, close: finish,
    async command(nativeId, set) {
      const body = {};
      if ('on' in set) body.on = set.on;
      if (set.brightness) body.bri = toByte(set.brightness, 254);
      if (set.color) { body.hue = Math.round(set.color.h / 360 * 65535); body.sat = Math.round(set.color.s / 100 * 254); }
      if (set.ct) body.ct = kelvinToMired(set.ct);
      const reply = await getJson(`${root}/lights/${nativeId.slice(6)}/state`, { method: 'PUT', body });
      const error = reply.find?.((r) => r.error)?.error;
      if (error) throw new Error(error.description);
      poll.soon();
    },
  };
}

export default {
  type: 'hue', name: 'Philips Hue', category: 'lights', ports: [443, 80],
  blurb: 'Bulbs, light strips, plugs, sensors and scenes on a Hue Bridge.',
  fields: [{ key: 'host', label: 'Bridge address', type: 'address', required: true }],
  pairing: { title: 'Press the round button on your Hue Bridge', text: 'It’s the big button in the middle of the bridge. Press it once, then choose Connect within 30 seconds.' },

  async probe({ host, port }) {
    const found = await readConfig({ host, port: [80, 443].includes(port) ? undefined : port });
    return found && { uid: found.info.bridgeid, name: found.info.name || 'Hue Bridge', config: { host } };
  },

  async setup(input) {
    const config = { host: await homeHost(input.host), port: input.port };
    const found = await readConfig(config);
    if (!found) throw new UserError('There is no Hue Bridge at that address.');
    config.scheme = found.scheme;
    // API v2 has no way to ask for a key, so both kinds of bridge hand it out here.
    const [reply] = await getJson(`${origin(config, found.scheme)}/api`, { method: 'POST', body: { devicetype: 'porchlight#home' } });
    if (reply?.error?.type === 101) throw new UserError('Press the round button on the bridge first, then choose Connect again.', 'press-button');
    if (!reply?.success?.username) throw new UserError("The Hue Bridge wouldn't connect. Please try again.");
    config.username = reply.success.username;
    return { uid: found.info.bridgeid, name: found.info.name || 'Hue Bridge', config };
  },

  connect(ctx) {
    const link = keepLink(ctx, async () => {
      const found = await readConfig(ctx.config);
      if (!found) throw new Error('The Hue Bridge doesn’t answer');
      const old = Number(found.info.swversion) < V2_SOFTWARE;
      return (!old && await openV2(ctx)) || openV1(ctx, found.scheme);
    });
    return {
      async command(nativeId, set) { await (await link.need()).command(nativeId, set); },
      close: link.close,
    };
  },
};
