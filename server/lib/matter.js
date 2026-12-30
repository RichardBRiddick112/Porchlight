// Speaks Matter, through the open-source matter.js. It's large, so it's only loaded once a Matter device is added.
// The home has one identity of its own (in Matter's words a fabric: a key that all its devices trust), next to those of
// Apple, Google and others. All connections share it, and one controller that holds the lines to the devices.
import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { UserError } from '../core/errors.js';
import { networks } from '../discovery.js';
import { everyAddress, findAdded, findWaiting } from './matter-find.js';

const PORT = 5540; // what nearly every Matter device listens on
const LOOKING = 12_000;
const HELLO = 20_000;
// Docker forgets who a device is talking to after a silence, and then its news no longer arrives. So every device says something this often.
const SIGN_OF_LIFE = 30;
const KEPT = ['certificates', 'fabrics', 'sessions']; // what makes up the identity. The rest is read from the devices again

const stores = new Map(); // identity -> everything the library remembers while it runs

async function load() {
  const { config } = await import('@matter/nodejs/config');
  // It's a guest here: no settings, files or ways to stop of its own.
  Object.assign(config, { trapProcessSignals: false, trapUnhandledErrors: false, setProcessExitCodeOnError: false, loadProcessArgv: false, loadProcessEnv: false, loadConfigFile: false, installFilesystem: false, initializeStorage: false, installNetwork: false });
  const [general, nodejs, main, node, protocol, types] = await Promise.all(['@matter/general', '@matter/nodejs', '@matter/main', '@matter/node', '@matter/protocol', '@matter/types'].map((m) => import(m)));
  const { ChannelType, Environment, Logger, MemoryStorageDriver, Network, NetworkUnreachableError, StorageService } = general;
  /** Matter wants IPv6, which Docker often doesn't have. Devices on Wi-Fi or a cable can be reached without, so then it does without. */
  class HomeNetwork extends nodejs.NodeJsNetwork {
    async createUdpSocket(options) {
      try { return await super.createUdpSocket(options); } catch (e) {
        if (options.type !== 'udp6' || general.causedBy(e, general.AddressInUseError)) throw e;
        const port = options.listeningPort || 49152 + (randomBytes(2).readUInt16BE() % 16000);
        return { port, maxPayloadSize: 1280, addMembership() {}, dropMembership() {}, onData: () => ({ async close() {} }), async send() { throw new NetworkUnreachableError('This computer has no IPv6'); }, async close() {}, supports: (type, address) => type === ChannelType.UDP && (!address || address.includes(':')) };
      }
    }
  }
  const env = Environment.default;
  env.set(Network, new HomeNetwork());
  env.get(StorageService).registerDriver({ id: 'wal', async create({ namespace }) {
    if (!stores.has(namespace)) stores.set(namespace, {});
    const driver = new MemoryStorageDriver(stores.get(namespace));
    await driver.initialize();
    return driver;
  } });
  Logger.level = process.env.PORCHLIGHT_DEBUG === '1' ? 'notice' : 'fatal';
  return { general, main, node, protocol, types, env };
}
let loading;
/** The library, for whoever needs it, such as the pretend devices in the tests. */
export const library = () => { loading ??= load().catch((e) => { loading = null; throw e; }); return loading; };

/** Reads an 11-digit code, one with 21 digits, or the text of a QR code. Resolves to null if it isn't one. */
export async function readCode(text) {
  const { types: { ManualPairingCodeCodec, QrPairingCodeCodec } } = await library();
  const code = String(text ?? '').trim();
  try {
    if (/^MT:/i.test(code)) {
      const [{ passcode, discriminator }] = QrPairingCodeCodec.decode(code.toUpperCase());
      return { passcode, fits: (d) => d === discriminator, look: { longDiscriminator: discriminator } };
    }
    const digits = code.replace(/[\s-]/g, '');
    if (!/^(\d{11}|\d{21})$/.test(digits)) return null;
    const { passcode, shortDiscriminator } = ManualPairingCodeCodec.decode(digits);
    return { passcode, fits: (d) => d >> 8 === shortDiscriminator, look: { shortDiscriminator } };
  } catch { return null; }
}

/** The controller for one identity, or for a new one. */
async function start(id, saved) {
  const { general, main, node: { ControllerBehavior, NetworkClient }, protocol, types, env } = await library();
  stores.set(id, saved ? general.fromJson(saved.keys) : {});
  const { ServerNode } = main;
  const controller = await ServerNode.create(ServerNode.RootEndpoint.with(ControllerBehavior), {
    id, environment: env, commissioning: { enabled: false }, controller: { adminFabricLabel: 'Porchlight', ble: false }, subscriptions: { persistenceEnabled: false },
    basicInformation: { vendorName: 'Porchlight', productName: 'Porchlight', nodeLabel: 'Porchlight', hardwareVersion: 1, softwareVersion: 1, vendorId: types.VendorId(0xfff1), productId: 0x8000 },
  });
  await controller.start();
  const authority = await controller.env.load(protocol.FabricAuthority);
  const fabric = authority.fabrics[0] ?? await authority.createFabric({ adminFabricLabel: 'Porchlight' });
  const peers = controller.env.get(protocol.PeerSet);
  const places = new Map(); // node -> where it was last, for when it can't be found by asking everyone
  const place = (nodeId, at) => { if (!at) return; places.set(nodeId, at); const peer = peers.get(fabric.addressOf(nodeId)); if (peer) peer.descriptor.operationalAddress = { type: 'udp', ip: at.host, port: at.port }; };
  peers.added.on((peer) => { const at = places.get(peer.address.nodeId); if (at) peer.descriptor.operationalAddress ??= { type: 'udp', ip: at.host, port: at.port }; });
  const hex = (n) => BigInt(n).toString(16).padStart(16, '0').toUpperCase();
  const nodeIdOf = (text) => types.NodeId(BigInt(text));

  const at = (list) => controller.peers.forDescriptor({ addresses: list.map((a) => ({ type: 'udp', ip: a.host, port: a.port })) });
  /** The device that's waiting and goes with this code. */
  async function find({ fits, look }, { host, port = PORT, findPort, hosts }) {
    if (host) {
      const known = await findWaiting([host], fits, { timeout: 2000, port: findPort });
      return at(known.length ? known : [{ host, port }]); // it may not answer questions about itself, but still be there
    }
    // Asks everyone at once, and also every address by itself. The first to find something wins.
    const search = controller.peers.locate({ ...look, timeout: general.Millis(LOOKING) });
    const some = (what) => what ?? Promise.reject(new Error('Nothing found'));
    try {
      return await Promise.any([search.then(some), hosts().then((list) => findWaiting(list, fits, { timeout: LOOKING - 2000 })).then((l) => (l.length ? at(l) : some(null)))]);
    } catch { return null; } finally { search.stop(); }
  }

  return {
    id,
    /** What to keep, so the devices still know us after a restart. */
    save: () => ({ id, keys: general.toJson(Object.fromEntries(KEPT.map((k) => [k, stores.get(id)[k] ?? {}]))) }),
    nameOf: (node) => `${hex(fabric.globalId)}-${hex(node)}`,

    /** Adds a device that's waiting, and says which it is. */
    async add(code, where) {
      const found = await find(code, where);
      if (!found) return null;
      const nodeId = types.NodeId.randomOperationalNodeId(controller.env.get(general.Crypto));
      const [near] = found.state.commissioning.addresses?.filter((a) => a.type === 'udp' && isIP(a.ip) === 4) ?? [];
      if (near) places.set(nodeId, { host: near.ip, port: near.port });
      try { await found.commission({ passcode: code.passcode, nodeId, fabric, autoSubscribe: false }); } catch (e) { places.delete(nodeId); await found.delete().catch(() => {}); throw e; }
      const now = peers.get(fabric.addressOf(nodeId))?.descriptor.operationalAddress;
      return { node: String(nodeId), about: { ...found.stateOf('basicInformation') }, at: now ? { host: now.ip, port: now.port } : near && { host: near.ip, port: near.port } };
    },

    /** Opens the line to a device. `onNews` runs after everything it says, and `onLine` when the line comes and goes. */
    async open(node, at, { onNews, onLine }) {
      const nodeId = nodeIdOf(node);
      place(nodeId, at);
      const peer = await controller.peers.forAddress(fabric.addressOf(nodeId));
      place(nodeId, at);
      const { Seconds } = general;
      await peer.setStateOf(NetworkClient, { autoSubscribe: true, defaultSubscription: { minIntervalFloor: Seconds(0), maxIntervalCeiling: Seconds(SIGN_OF_LIFE) } });
      const events = peer.eventsOf(NetworkClient);
      const news = () => onNews();
      const line = (up) => onLine(up);
      events.subscriptionAlive.on(news);
      events.subscriptionStatusChanged.on(line);
      // It keeps trying by itself for as long as it isn't closed.
      Promise.resolve(peer.start()).catch(() => {});
      return {
        peer,
        get at() { const a = peers.get(fabric.addressOf(nodeId))?.descriptor.operationalAddress; return a && { host: a.ip, port: a.port }; },
        moved: (to) => place(nodeId, to),
        async close() { events.subscriptionAlive.off(news); events.subscriptionStatusChanged.off(line); await peer.stop(); },
      };
    },

    /** Tells a device to forget us, so it can be added again. */
    async remove(node, at) {
      const nodeId = nodeIdOf(node);
      place(nodeId, at);
      const peer = await controller.peers.forAddress(fabric.addressOf(nodeId));
      await peer.setStateOf(NetworkClient, { autoSubscribe: false });
      await peer.start();
      let timer;
      try { await Promise.race([peer.decommission(), new Promise((_, no) => { timer = setTimeout(() => no(new Error('Timed out')), HELLO); })]); } finally { clearTimeout(timer); }
    },
    close: () => controller.close(),
  };
}

const homes = new Map(); // identity -> { users, ready }
const closing = new Map();

/** Borrows the controller of a home, which stops when nobody uses it any more. Without `saved` it makes a new identity. */
export async function useHome(saved) {
  const id = saved?.id ?? `home${randomBytes(6).toString('hex')}`;
  await closing.get(id);
  let h = homes.get(id);
  if (!h) {
    h = { users: 0, ready: start(id, saved) };
    homes.set(id, h);
  }
  h.users += 1;
  let back = false;
  const release = async () => {
    if (back) return;
    back = true;
    h.users -= 1;
    if (h.users || homes.get(id) !== h) { await closing.get(id); return; }
    homes.delete(id);
    const work = h.ready.then((home) => home.close()).catch(() => {}).finally(() => { stores.delete(id); closing.delete(id); });
    closing.set(id, work);
    await work;
  };
  try { return { home: await h.ready, release }; } catch (e) { homes.delete(id); throw e; }
}

const homeNetworks = (home, near) => networks({ home, addresses: [], connections: near.map((host) => ({ config: { host } })) }, []);

const NOT_FOUND = 'No device with that code is waiting to be added. Codes from an app usually work for 5 to 15 minutes, so make a new one there, keep the device switched on, and try again.';
const REASONS = [
  ['PasscodeMismatchError', 'The device didn’t accept that code. Check the digits, or make a new code in the app where the device is now.'],
  ['DeviceAlreadyCommissionedToThisFabricError', 'This device is already connected to Porchlight, or still remembers it from before. In the other app, look at which services it’s connected to and remove Porchlight there, or reset the device the way its manual says. Then try again.'],
  ['MaximumCommissionedFabricsReachedError', 'This device is connected to as many apps as it can remember. Remove one of those in the app of the device, then try again.'],
];

/**
 * Adds a device with its code.
 * @param {{ code: string, host?: string, home?: any, port?: number, findPort?: number }} input `home` is the identity from last time
 * @param {{ home: any, near?: string[] }} about where the home is, and addresses that are known to be in it
 */
export async function addDevice({ code, host, port, findPort, home: saved }, { home: place, near = [] }) {
  const read = await readCode(code);
  if (!read) throw new UserError('That isn’t a Matter code. It has 11 digits, such as 3497-011-2332. Check that you typed all of them.');
  const { home, release } = await useHome(saved);
  try {
    let added;
    try { added = await home.add(read, { host, port, findPort, hosts: async () => everyAddress(await homeNetworks(place, near)) }); } catch (e) {
      const { general, protocol } = await library();
      for (const [name, text] of REASONS) if (general.causedBy(e, protocol[name])) throw new UserError(text);
      if (general.causedBy(e, protocol.PeerCommunicationError)) throw new UserError(host ? 'No Matter device answered at that address. Check that it’s on and waiting to be added: a code from another app only works for a few minutes. Then try again.' : `${NOT_FOUND} If you know the device’s address, type that too.`);
      throw e;
    }
    if (!added) throw new UserError(`${NOT_FOUND} If you know the device’s address, type that too.`);
    return { ...added, home: home.save() };
  } finally { await release(); }
}

export async function removeDevice({ home: saved, node, at }) {
  const { home, release } = await useHome(saved);
  try { await home.remove(node, at); } finally { await release(); }
}

/** Where a device we added is now, looked for among the addresses near its old one. */
export async function lookFor({ home, node }, host, { only = false } = {}) {
  if (isIP(host ?? '') !== 4) return null;
  const { home: h, release } = await useHome(home);
  try { return await findAdded(only ? [host] : everyAddress([host.split('.').slice(0, 3).join('.')]), h.nameOf(node)); } finally { await release(); }
}
