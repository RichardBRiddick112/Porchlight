// Runs a Zigbee network of our own on a USB stick. The radio work is done by zigbee-herdsman, and what each brand's
// devices can do comes from zigbee-herdsman-converters. Both are large, so they're only loaded when there is a stick.
import { randomBytes, randomInt } from 'node:crypto';
import { access, constants, mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { UserError } from '../core/errors.js';
import { describe } from './zigbee.js';

const SILICON_LABS = '10c4:ea60'; // the USB chip in the SLZB-07, and in many other sticks
const QUIET_ROUTER = 10 * 60_000; // a mains-powered device that said nothing for this long gets asked if it's there
const QUIET_BATTERY = 25 * 3600_000; // battery devices only wake up now and then
const SAVE_STATES = 5 * 60_000;
const STOPPING = 3000;
export const CHANNELS = [11, 15, 20, 25];

let loading;
function libraries(log) {
  loading ??= Promise.all([
    import('zigbee-herdsman'), import('zigbee-herdsman-converters'),
    import('zigbee-herdsman/dist/adapter/ember/ezsp/ezsp.js'), import('zigbee-herdsman/dist/adapter/ember/enums.js'), import('zigbee-herdsman/dist/adapter/ember/utils/initters.js'), import('zigbee-herdsman/dist/adapter/ember/ezsp/consts.js'), import('zigbee-herdsman/dist/adapter/transport.js'),
    import('zigbee-herdsman/dist/controller/model/device.js'), import('zigbee-herdsman/dist/controller/model/group.js'),
  ]).then(([herdsman, converters, ezsp, enums, start, consts, link, device, group]) => ({
    herdsman: herdsman.default ?? herdsman, converters: converters.default ?? converters, Ezsp: (ezsp.default ?? ezsp).Ezsp, enums: enums.default ?? enums, blankKey: (start.default ?? start).initSecurityManagerContext, protocol: consts.default ?? consts, Transport: (link.default ?? link).AdapterTransport,
    // The library forgets this by itself only when it could say goodbye to the stick.
    forget() { for (const m of [device, group]) { const Model = m.default?.default ?? m.default; Model.resetCache(); } },
  }));
  return loading.then((l) => {
    const say = (level) => (text, from) => { if (level) log(level, from, typeof text === 'function' ? text() : text); };
    const logger = { debug: say(''), info: say(''), warning: say('warning'), error: say('error') };
    l.herdsman.setLogger(logger);
    l.converters.setLogger(logger);
    return l;
  });
}

// ---------- the stick ----------

const read = (path) => readFile(path, 'utf8').then((t) => t.trim(), () => '');

/** Linux describes each USB device in small files, which are also there inside Docker. */
async function sticksOnLinux() {
  const names = (await readdir('/dev').catch(() => [])).filter((n) => /^tty(USB|ACM)\d+$/.test(n));
  return Promise.all(names.map(async (name) => {
    let at = await realpath(`/sys/class/tty/${name}/device`).catch(() => '');
    while (at.length > 5 && !await read(join(at, 'idVendor'))) at = dirname(at);
    const about = at.length > 5 ? await Promise.all(['idVendor', 'idProduct', 'manufacturer', 'product'].map((f) => read(join(at, f)))) : [];
    return { path: `/dev/${name}`, usb: about.slice(0, 2).join(':'), about: about.slice(2).join(' ').trim() };
  }));
}
async function sticksElsewhere() {
  const { autoDetect } = await import('@serialport/bindings-cpp');
  return (await autoDetect().list()).filter((p) => p.vendorId).map((p) => ({ path: p.path, usb: `${p.vendorId}:${p.productId}`.toLowerCase(), about: p.friendlyName ?? p.manufacturer ?? '' }));
}
/** The USB sticks that may be ours, best first. Something that says it's another brand or kind is left out. */
export async function findSticks() {
  const all = await (process.platform === 'linux' ? sticksOnLinux() : sticksElsewhere()).catch(() => []);
  const ours = all.filter((s) => /slzb-07/i.test(s.about));
  return (ours.length ? ours : all.filter((s) => !s.usb || s.usb === ':' || s.usb === SILICON_LABS)).sort((a, b) => a.path.localeCompare(b.path));
}

const NOT_THERE = 'The Zigbee stick isn’t there. Check that it’s plugged in, and if you use Docker, that it’s passed on to the app.';
const SILENT = 'The stick is there, but it doesn’t answer as a Zigbee stick. Unplug it, plug it in again and wait a few seconds. If that doesn’t help, install SMLIGHT’s Zigbee coordinator software on it.';
const IN_USE = 'Another program is using this stick, such as Zigbee2MQTT or Home Assistant. Close that program first.';

/** Problems with the stick itself, in plain words, before the radio library gives up without saying why. */
async function checkPath(path) {
  if (path.startsWith('tcp://') || process.platform === 'win32') return;
  try { await access(path, constants.R_OK | constants.W_OK); } catch (e) {
    throw new UserError(e.code === 'EACCES' ? `The app isn’t allowed to use ${path}. The step-by-step instructions say how to allow it.` : NOT_THERE);
  }
}
/** `complaints` are the errors that the library only writes to its log. */
function explain(error, complaints) {
  if (error instanceof UserError) return error;
  const all = [error?.message, ...complaints].join('\n');
  if (/cannot lock|temporarily unavailable|EBUSY|access denied/i.test(all)) return new UserError(IN_USE);
  if (/ENOENT|no such file|file not found|ENXIO|ECONNREFUSED|EHOSTUNREACH/i.test(all)) return new UserError(NOT_THERE);
  if (/protocol version .* not supported/i.test(all)) return new UserError('The software on this stick is too old or too new for this app. Update it with SMLIGHT’s own tool, then try again.');
  if (/HOST_FATAL_ERROR|start EZSP|reset|timed? ?out|timeout/i.test(all)) return new UserError(SILENT);
  return error;
}
const transport = (path) => ({ path, baudRate: 115_200, rtscts: true, adapter: 'ember' });

// The radio library keeps its devices in one place for the whole program, so there can only be one stick at a time.
let queue = Promise.resolve();
let owner = null;
/** Waits until the stick is let go, then keeps it until `release` is called. */
async function claim(who) {
  if (owner && owner !== who) throw new UserError('The app is already using a Zigbee stick, and it can use one at a time. To add devices to it, go to Settings, Devices.');
  owner = who;
  let release;
  const before = queue;
  queue = new Promise((r) => { release = r; });
  await before;
  return release;
}
/** Resolves when the stick is free again. */
export const settled = () => queue;
const letGo = (who) => { if (owner === who) owner = null; };

/**
 * Asks the stick which network is on it, without changing anything.
 * Resolves to { id, network }, where `network` is null if there's none.
 */
export async function inspect(path, log = () => {}) {
  await checkPath(path);
  const me = Symbol('look');
  const release = await claim(me);
  const complaints = [];
  let ezsp;
  let wire;
  try {
    const { Ezsp, enums, blankKey, protocol, Transport } = await libraries((level, from, text) => { complaints.push(text); log(level, from, text); });
    const { SLStatus } = enums;
    const must = (status, what) => { if (status !== SLStatus.OK) throw new Error(`${what}: ${SLStatus[status] ?? status}`); };
    wire = new Transport(transport(path));
    ezsp = new Ezsp(wire);
    const started = await ezsp.start();
    if (started !== enums.EzspStatus.SUCCESS) throw new Error(`Failed to start EZSP layer with status=${enums.EzspStatus[started]}`);
    let [version] = await ezsp.ezspVersion(protocol.EZSP_PROTOCOL_VERSION);
    if (version < protocol.EZSP_MIN_PROTOCOL_VERSION || version > protocol.EZSP_PROTOCOL_VERSION) throw new Error(`protocol version ${version} is not supported`);
    if (version !== protocol.EZSP_PROTOCOL_VERSION) [version] = await ezsp.ezspVersion(version);
    ezsp.setProtocolVersion(version);
    const id = await ezsp.ezspGetEui64();
    const up = new Promise((resolve) => { ezsp.on('stackStatus', (s) => { if (s === SLStatus.NETWORK_UP) resolve(true); }); setTimeout(resolve, 5000).unref(); });
    const init = await ezsp.ezspNetworkInit({ bitmask: enums.EmberNetworkInitBitmask.PARENT_INFO_IN_TOKEN | enums.EmberNetworkInitBitmask.END_DEVICE_REJOIN_ON_REBOOT });
    if (init === SLStatus.NOT_JOINED) return { id, network: null };
    must(init, 'network');
    await up;
    const [status, type, about] = await ezsp.ezspGetNetworkParameters();
    must(status, 'parameters');
    // A stick that was used to extend someone's network belongs to that network, and can't lead it.
    if (type !== enums.EmberNodeType.COORDINATOR) return { id, network: null };
    const [keyStatus, key] = await ezsp.ezspExportKey({ ...blankKey(), coreKeyType: enums.SecManKeyType.NETWORK });
    must(keyStatus, 'key');
    return { id, network: { panID: about.panId, extendedPanID: [...about.extendedPanId], channel: about.radioChannel, networkKey: [...key.contents] } };
  } catch (e) {
    throw explain(e, complaints);
  } finally {
    await ezsp?.stop().catch(() => {});
    await wire?.close().catch(() => {});
    letGo(me);
    release();
  }
}

/** A network that nobody else has: its number and secret key are drawn at random. */
export const newNetwork = (channel) => ({ panID: randomInt(1, 0xfff0), extendedPanID: [...randomBytes(8)], channel, networkKey: [...randomBytes(16)] });
export const sameNetwork = (a, b) => Boolean(a && b) && ['panID', 'extendedPanID', 'networkKey'].every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));

/** The list of devices from Zigbee2MQTT, one JSON object on each line. Returns only its devices and groups. */
export function checkDatabase(text) {
  let lines;
  try { lines = String(text).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)); } catch { lines = []; }
  if (!lines.some((l) => l.type === 'Coordinator' && l.ieeeAddr)) throw new UserError('That isn’t the right file. It’s called database.db, and is in the data folder of Zigbee2MQTT.');
  return `${lines.map((l) => JSON.stringify(l)).join('\n')}\n`;
}

// ---------- the network ----------

const WORDS = { motion: 'motion sensor', contact: 'door sensor', leak: 'leak sensor', smoke: 'smoke alarm', temperature: 'thermometer', humidity: 'humidity sensor', power: 'power meter' };
const KINDS = { switch: 'plug', cover: 'shade', climate: 'thermostat' };
const features = (def, device) => {
  const list = typeof def.exposes === 'function' ? def.exposes(device, {}) : def.exposes;
  return JSON.parse(JSON.stringify(list));
};
const quietly = (p) => Promise.resolve(p).catch(() => {});

/**
 * Starts the network. What has to be remembered comes in with `saved` and goes out through `save`: `database`, `backup`,
 * `states`, `names` and `gone`. That way it's all in the app's own backup.
 * @param {{ path: string, network: any, saved: any, save: (patch: any) => void, setDevices: Function, setState: Function, setOnline: Function, log?: Function }} options
 */
export async function openNetwork({ path, network, saved, save, setDevices, setState, setOnline, log = () => {} }) {
  await checkPath(path);
  const me = Symbol('network');
  const release = await claim(me);
  const complaints = [];
  const folder = await mkdtemp(join(tmpdir(), 'zigbee-')); // the library wants files, so it gets temporary ones
  const files = { database: join(folder, 'database.db'), backup: join(folder, 'coordinator_backup.json') };
  let controller;
  let running = false;
  let finish;
  const done = new Promise((r) => { finish = r; });
  const tidy = async () => { await rm(folder, { recursive: true, force: true }); letGo(me); release(); finish(); };

  let zhc;
  let forget = () => {};
  try {
    const { herdsman, converters, forget: clear } = await libraries((level, from, text) => { complaints.push(text); complaints.splice(0, complaints.length - 20); log(level, from, text); });
    zhc = converters;
    forget = clear;
    forget();
    if (saved.database) await writeFile(files.database, saved.database, { mode: 0o600 });
    if (saved.backup) await writeFile(files.backup, saved.backup, { mode: 0o600 });
    controller = new herdsman.Controller({
      network: { panID: network.panID, extendedPanID: network.extendedPanID, networkKey: network.networkKey, channelList: [network.channel] },
      transport: transport(path), databasePath: files.database, databaseBackupPath: `${files.database}.old`, backupPath: files.backup, adapter: { disableLED: false },
    });
    await controller.start();
    running = true;
  } catch (e) {
    // Without this the stick stays claimed when it stops halfway.
    await quietly(controller?.adapter?.stop());
    await tidy();
    throw explain(e, complaints);
  }

  const known = new Map(); // address -> { device, def, parts, state }
  const joining = new Map(); // address -> 'joining' or 'failed', for what's new
  const alive = new Map();
  const names = { ...saved.names };
  const gone = { ...saved.gone }; // devices that left by themselves, so their rooms and activities aren't lost
  const states = { ...saved.states };
  const configuring = new Map(); // address -> tries
  const started = new Set();
  const usable = () => [...controller.getDevicesIterator((d) => d.type !== 'Coordinator')];
  const extra = (k) => ({ device: k.device, state: k.state, options: {}, deviceExposesChanged: () => { quietly(learn(k.device).then(list)); } });
  const event = async (k, type, more = {}) => {
    if (type !== 'stop' && !started.has(k.device.ieeeAddr)) { started.add(k.device.ieeeAddr); if (type !== 'start') await quietly(k.def.onEvent?.({ type: 'start', data: extra(k) })); }
    const e = { type, data: type === 'stop' ? { ieeeAddr: k.device.ieeeAddr } : { ...extra(k), ...more } };
    if (type === 'stop') started.delete(k.device.ieeeAddr);
    await quietly(zhc.onEvent(e));
    await quietly(k.def.onEvent?.(e));
  };

  let later;
  async function remember() {
    clearTimeout(later);
    later = null;
    const [database, backup] = await Promise.all([files.database, files.backup].map((f) => readFile(f, 'utf8').catch(() => undefined)));
    save({ ...(database && { database }), ...(backup && { backup }), states: structuredClone(states), names: { ...names }, gone: structuredClone(gone) });
  }
  /** For big changes: writes the list of devices first. */
  async function keep() { controller.databaseSave(); await remember(); }
  const keepSoon = () => { later ??= setTimeout(() => { quietly(keep()); }, SAVE_STATES); };

  /** Works out what a device is and can do. */
  async function learn(device) {
    const id = device.ieeeAddr;
    const def = await zhc.findByDevice(device, true).catch(() => undefined);
    if (!def) return null;
    const parts = describe({ ieee_address: id, friendly_name: '', definition: { vendor: def.vendor, model: def.model, exposes: features(def, device) } });
    if (!names[id]) {
      const main = parts[0]?.device;
      const says = parts[0]?.readings ?? [];
      const sort = !main ? 'remote' : main.kind === 'sensor' ? WORDS[Object.keys(WORDS).find((w) => says.includes(w))] ?? 'sensor' : KINDS[main.kind] ?? main.kind;
      const base = `${def.generated ? device.manufacturerName ?? 'Zigbee' : def.vendor} ${sort}`.trim();
      const taken = Object.values(names);
      let n = 1;
      while (taken.includes(n === 1 ? base : `${base} ${n}`)) n += 1;
      names[id] = n === 1 ? base : `${base} ${n}`;
    }
    for (const p of parts) { p.device.name = `${names[id]}${p.device.name}`; }
    const k = { device, def, parts, state: known.get(id)?.state ?? states[id] ?? {} };
    known.set(id, k);
    return k;
  }

  function list() {
    if (!running) return;
    setDevices([...[...known.values()].flatMap((k) => k.parts.map((p) => p.device)), ...Object.values(gone).flatMap((g) => g.devices)]);
    for (const k of known.values()) tell(k);
    for (const g of Object.values(gone)) for (const d of g.devices) setOnline(d.nativeId, false);
  }
  function tell(k) {
    const on = alive.get(k.device.ieeeAddr) ?? true;
    for (const p of k.parts) { setState(p.device.nativeId, p.read(k.state)); setOnline(p.device.nativeId, on); }
  }
  function seen(id, on) {
    if (alive.get(id) === on) return;
    alive.set(id, on);
    const k = known.get(id);
    if (k) tell(k);
  }
  function update(k, news) {
    const { action, ...rest } = news; // a button that was pressed, not something that stays
    if (!Object.keys(rest).length) return;
    Object.assign(k.state, rest);
    states[k.device.ieeeAddr] = k.state;
    if (running) tell(k);
    keepSoon();
  }

  /** Tells the device to report by itself when something changes. Battery devices only listen just after they spoke. */
  async function configure(k) {
    const { device, def } = k;
    const id = device.ieeeAddr;
    const tries = configuring.get(id) ?? 0;
    if (!def.configure || tries >= 3) return;
    if (device.meta.configured !== undefined && (def.version === '0.0.0' || device.meta.configured === def.version)) return;
    configuring.set(id, 3); // not twice at once
    try {
      await def.configure(device, controller.getDevicesByType('Coordinator')[0].endpoints[0], def);
      device.meta.configured = def.version;
      device.save();
      configuring.delete(id);
      await keep();
    } catch (e) {
      log('warning', 'configure', `${id}: ${e.message}`);
      configuring.set(id, tries + 1);
    }
  }

  const pick = (k, key) => {
    const ends = k.def.endpoint?.(k.device) ?? {};
    const end = Object.keys(ends).find((n) => key.endsWith(`_${n}`));
    const name = end ? key.slice(0, -end.length - 1) : key;
    return { end, name, target: (end && k.device.getEndpoint(ends[end])) || (ends.default && k.device.getEndpoint(ends.default)) || k.device.endpoints[0],
      tool: k.def.toZigbee.find((c) => (!c.key || c.key.includes(name)) && (!c.endpoints || (end && c.endpoints.includes(end)))) };
  };
  const about = (k, end, message) => ({ endpoint_name: end, options: {}, message, device: k.device, state: k.state, mapped: k.def, deviceExposesChanged: () => {}, publish: (news) => update(k, news) });

  async function send(k, message) {
    // A bulb that's off may refuse a color, so switching on goes first. Switching off goes last.
    const first = String(message.state).toLowerCase() === 'off' ? 1 : -1;
    const isPower = ([key]) => (/^(state|brightness)(_|$)/.test(key) ? first : -first);
    const used = new Set();
    for (const [key, value] of Object.entries(message).sort((a, b) => isPower(a) - isPower(b))) {
      const { end, name, target, tool } = pick(k, key);
      if (!tool?.convertSet) throw new Error(`Nothing can send ${key}`);
      const mark = `${target.ID}-${k.def.toZigbee.indexOf(tool)}`;
      if (used.has(mark)) continue; // one tool may send several things at once
      used.add(mark);
      const plain = Object.fromEntries(Object.entries(message).map(([x, v]) => [end && x.endsWith(`_${end}`) ? x.slice(0, -end.length - 1) : x, v]));
      const result = await tool.convertSet(target, name, value, about(k, end, plain));
      if (result?.state) update(k, Object.fromEntries(Object.entries(result.state).map(([x, v]) => [end ? `${x}_${end}` : x, v])));
    }
  }
  /** Asks a mains-powered device how it is now. */
  async function ask(k) {
    const wanted = features(k.def, k.device).flatMap((e) => (e.features && e.type !== 'composite' ? e.features : [])).filter((f) => ((f.access ?? f.features?.[0]?.access ?? 0) & 4) && f.property);
    const used = new Set();
    for (const { property } of wanted) {
      const { end, name, target, tool } = pick(k, property);
      const mark = `${target?.ID}-${k.def.toZigbee.indexOf(tool)}`;
      if (!tool?.convertGet || used.has(mark)) continue;
      used.add(mark);
      await tool.convertGet(target, name, about(k, end, {}));
    }
  }
  const plugged = (d) => d.type === 'Router' || (d.powerSource && !/battery|unknown/i.test(d.powerSource) && d.type !== 'GreenPower');
  async function check(k) {
    const { device } = k;
    if (!plugged(device)) { seen(device.ieeeAddr, device.type === 'GreenPower' || Date.now() - (device.lastSeen ?? 0) < QUIET_BATTERY); return; }
    try { await device.ping(); seen(device.ieeeAddr, true); } catch { if (running) seen(device.ieeeAddr, false); }
  }

  controller.on('message', async (m) => {
    const id = m.device.ieeeAddr;
    seen(id, true);
    const k = known.get(id);
    if (!k) return;
    const publish = (news) => { zhc.postProcessConvertedFromZigbeeMessage(k.def, news, {}, m.device); update(k, news); };
    let news = {};
    for (const c of k.def.fromZigbee) {
      if (c.cluster !== m.cluster || ![c.type].flat().includes(m.type)) continue;
      try { news = { ...news, ...await c.convert(k.def, m, publish, {}, { state: k.state, device: m.device, deviceExposesChanged: () => {} }) }; } catch (e) { log('warning', 'convert', `${id}: ${e.message}`); }
    }
    if (Object.keys(news).length) publish(news);
    quietly(configure(k));
  });
  controller.on('lastSeenChanged', ({ device }) => seen(device.ieeeAddr, true));
  controller.on('deviceJoined', ({ device }) => { joining.set(device.ieeeAddr, 'joining'); });
  controller.on('deviceAnnounce', async ({ device }) => {
    const k = known.get(device.ieeeAddr);
    if (!k) return;
    await event(k, 'deviceAnnounce');
    if (plugged(device)) quietly(ask(k)); // it had no power, and may have come back differently
  });
  controller.on('deviceInterview', async ({ device, status }) => {
    const id = device.ieeeAddr;
    if (status !== 'successful') { joining.set(id, status === 'started' ? 'joining' : 'failed'); return; }
    await welcome(device);
  });
  controller.on('deviceLeave', ({ ieeeAddr: id }) => {
    joining.delete(id);
    const k = known.get(id);
    if (!k) return;
    quietly(event(k, 'stop'));
    known.delete(id);
    if (k.parts.length) gone[id] = { name: names[id], devices: k.parts.map((p) => p.device) };
    list();
    quietly(keep());
  });
  controller.on('adapterDisconnected', () => { quietly(close()); });

  async function welcome(device) {
    const id = device.ieeeAddr;
    const k = await learn(device);
    joining.delete(id);
    if (!k) { joining.set(id, 'failed'); return; }
    delete gone[id];
    configuring.delete(id);
    alive.set(id, true);
    list();
    await keep();
    await event(k, 'deviceInterview', { status: 'successful' });
    await configure(k);
    if (plugged(device)) await quietly(ask(k));
  }
  const find = (id) => { const d = usable().find((x) => x.ieeeAddr === id); if (!d) throw new UserError('That device isn’t on the network any more.', 'missing'); return d; };

  let ticking;
  let closing;
  function close() {
    closing ??= (async () => {
      running = false;
      clearInterval(ticking);
      for (const k of known.values()) await event(k, 'stop');
      controller.databaseSave();
      await quietly(remember());
      // A stick that was pulled out doesn't answer any more, so don't wait long for it.
      await Promise.race([quietly(controller.stop()), new Promise((r) => { setTimeout(r, STOPPING); })]);
      await quietly(controller.adapter.stop());
      await quietly(remember());
      forget();
      await tidy();
    })();
    return closing;
  }

  try {
    for (const device of usable()) {
      delete gone[device.ieeeAddr];
      if (device.interviewState === 'SUCCESSFUL' || states[device.ieeeAddr] || names[device.ieeeAddr]) await learn(device);
      if (!known.has(device.ieeeAddr)) joining.set(device.ieeeAddr, 'failed');
    }
    for (const id of Object.keys(names)) if (!known.has(id) && !gone[id]) delete names[id];
    for (const [id, k] of known) if (!plugged(k.device)) alive.set(id, k.device.type === 'GreenPower' || Date.now() - (k.device.lastSeen ?? 0) < QUIET_BATTERY);
    list();
    await keep();
  } catch (e) { await close(); throw e; }
  // One at a time, so a large network isn't flooded.
  quietly((async () => {
    for (const k of [...known.values()]) {
      if (!running) return;
      await event(k, 'start');
      if (!plugged(k.device)) continue;
      await check(k);
      if (alive.get(k.device.ieeeAddr)) { await quietly(configure(k)); await quietly(ask(k)); }
    }
  })());
  let checking = false;
  ticking = setInterval(async () => {
    if (checking) return;
    checking = true;
    for (const k of [...known.values()]) if (running && (!plugged(k.device) || Date.now() - (k.device.lastSeen ?? 0) > QUIET_ROUTER)) await quietly(check(k));
    checking = false;
  }, 60_000);

  return {
    done, close,
    async command(nativeId, set) {
      for (const k of known.values()) {
        const part = k.parts.find((p) => p.device.nativeId === nativeId);
        if (part) { await send(k, part.write(set)); return; }
      }
      throw new Error('Unknown Zigbee device');
    },
    /** What's on the network, for the page where devices are added. */
    about() {
      const end = controller.getPermitJoinEnd();
      return {
        channel: network.channel, seconds: end ? Math.max(0, Math.round((end - Date.now()) / 1000)) : 0,
        devices: [
          ...[...joining].map(([id, state]) => ({ id, name: names[id] ?? 'New device', model: '', state, parts: [] })),
          ...[...known].filter(([id]) => !joining.has(id)).map(([id, k]) => ({ id, name: names[id], model: [k.def.vendor, k.def.model].join(' '), state: k.parts.length ? 'ready' : 'unused', parts: k.parts.map((p) => p.device.nativeId) })),
          ...Object.entries(gone).filter(([id]) => !joining.has(id)).map(([id, g]) => ({ id, name: g.name, model: '', state: 'gone', parts: g.devices.map((d) => d.nativeId) })),
        ],
      };
    },
    /** Lets new devices in for a while, or stops doing that with 0. */
    async open(seconds) { await controller.permitJoin(Math.min(254, Math.max(0, Math.round(seconds)))); },
    async remove(id) {
      if (gone[id]) { delete gone[id]; delete names[id]; delete states[id]; list(); await keep(); return; }
      const device = find(id);
      const k = known.get(id);
      if (k) await event(k, 'stop');
      known.delete(id); // first, so that it isn't kept as one that left by itself
      joining.delete(id);
      // It may be broken or out of reach, and then it can only be forgotten.
      try { await device.removeFromNetwork(); } catch { device.removeFromDatabase(); }
      joining.delete(id);
      delete names[id];
      delete states[id];
      alive.delete(id);
      list();
      await keep();
    },
    /** Gets to know a device again, if that went wrong the first time. */
    async retry(id) {
      const device = find(id);
      joining.set(id, 'joining');
      try { await device.interview(true); } catch {
        joining.set(id, 'failed');
        throw new UserError('It didn’t answer. Bring it closer to the stick, wake it by pressing its button, then try again.', 'offline');
      }
      await welcome(device);
    },
  };
}
