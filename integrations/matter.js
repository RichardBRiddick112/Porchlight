/*
Matter
Version 1.0.0

For anything with the Matter logo that’s on your Wi-Fi or a network cable, whatever the brand: lights, plugs, switches, fans, blinds, locks, thermostats, robot vacuums, buttons and sensors. Bridges with Matter, such as those of Hue, Aqara and SwitchBot, bring everything behind them along. The app talks to them directly, inside your home.

## How to connect
1. Set the device up in another app first, so it’s on your Wi-Fi: the brand’s own, Apple Home, Google Home, Alexa or SmartThings. It stays in that app too, because a Matter device can be in several at once.
2. Make a new code for it in that app. The next part says where. For a device with a network cable that isn’t in any app yet, use the code on the device itself.
3. Type the 11 digits here and choose Connect. The app looks for the device by itself, which takes up to half a minute.
4. If it isn’t found, type its address too. It’s in the brand’s app, or in your router’s list of devices.

## Where to make a code
- Apple Home: open the settings of the accessory, scroll down and choose “Turn On Pairing Mode”.
- Google Home: open the device, then its settings, and choose “Linked Matter apps & services”, then “Link apps & services”.
- Alexa: open the device, then its settings, and choose “Other Assistants and Apps”, then “Add Another”.
- SmartThings: open the device, then its menu, and choose “Share with other services”.
- The names can differ a little per version. In a brand’s own app, look for Matter, pairing mode or sharing. The code works for 5 to 15 minutes.

## Good to know
- The code on the device only works while it isn’t in any app, and this app can’t put a new device on your Wi-Fi. That’s why it goes in another app first.
- Devices that use Thread, which are mostly small ones with a battery, need more: an Apple, Google or other hub with Thread at home, and Porchlight on a Linux computer that uses the home network directly (“network_mode: host” in docker-compose.yml) with IPv6 on. They can’t be reached from Docker on Windows or a Mac.
- Unlocking asks first. Automations and scenes can only lock, unless you allow it for one of them.
- TVs, speakers, cameras, kitchen appliances and Matter’s newer kind of garage door aren’t part of this yet.
- Reserve the device’s address in your router if you can. If the address changes, the app looks for it by itself.
- Removing the device here also makes it forget this app, if it’s switched on at that moment.
- This was tested against simulated devices, not real ones. The Matter part comes from the open-source project matter.js.

## Version history
- 1.0.0 (2026-12-30): First version.
*/
import { AsyncLocalStorage } from 'node:async_hooks';
import { isIP } from 'node:net';
import { UserError } from '../server/core/errors.js';
import { fromByte, hsToXy, kelvinToMired, miredToKelvin, toByte, xyToHs } from '../server/lib/color.js';
import { keepLink } from '../server/lib/link.js';
import { addDevice, lookFor, removeDevice, useHome } from '../server/lib/matter.js';
import { homeHost } from '../server/lib/net.js';

const HELLO = 25_000;
const LOST = 5000; // a line that's back sooner than this was never gone
const MOVED = 10 * 60_000; // how often to look whether it has another address
const PRESS = 1000;
const ANSWER = 10_000;
/** Ends a command nobody answered. Without it, the lights or a lock would still do it a minute later, when the device is back. */
const giveUp = new AsyncLocalStorage();

// Matter's numbers for kinds of devices.
const LAMPS = [0x100, 0x101, 0x10c, 0x10d, 0x10b, 0x110]; // the last two are dimmable plugs, which are for lamps
const SWITCHES = [0x10a, 0x10f, 0x303]; // plugs, wall switches, pumps
const LEAK = 0x43;
const CONTACT = 0x15;
const AIR = [['carbonDioxideConcentrationMeasurement', 'CO₂', 'ppm'], ['pm25ConcentrationMeasurement', 'PM2.5', 'µg/m³']];
const CLEANING = 0x4001; // the tag of a way to clean
const MODES = { off: 0, auto: 1, cool: 3, heat: 4 };
const MODE = { 0: 'off', 1: 'auto', 3: 'cool', 4: 'heat', 5: 'heat' };

const hundredths = (n) => (typeof n === 'number' ? Math.round(n / 10) / 10 : undefined);
const quiet = { optionsMask: {}, optionsOverride: {} };
const evenOff = { optionsMask: { executeIfOff: true }, optionsOverride: { executeIfOff: true } }; // the color can be chosen before the light is on
const says = (e, name) => (e.behaviors.has(name) ? e.maybeStateOf(name) : undefined);
const typesOf = (e) => (says(e, 'descriptor')?.deviceTypeList ?? []).map((t) => t.deviceType);
const labelOf = (e) => [...(says(e, 'userLabel')?.labelList ?? []), ...(says(e, 'fixedLabel')?.labelList ?? [])].find((l) => /^(name|label|button|orientation|position)$/i.test(l.label))?.value;

/** What one part of a device can do: { kind, caps, meta, state, send }. `state` reads what it's doing now, and `send` changes it. */
function partOf(e) {
  const types = typesOf(e);
  const is = (...t) => t.some((x) => types.includes(x));
  const run = (cluster, command, args) => e.commandsOf(cluster)[command](args, { abort: giveUp.getStore() });
  const power = (on) => run('onOff', on ? 'on' : 'off');
  const onOff = () => says(e, 'onOff')?.onOff;

  if (says(e, 'doorLock')) return {
    kind: 'lock', caps: ['locked'],
    state() { const s = says(e, 'doorLock'); return { locked: { 1: true, 2: false, 3: false }[s.lockState], text: s.doorState === 0 ? 'The door is open' : s.lockState === 0 ? 'Not fully locked' : '' }; },
    async send({ locked }) {
      if (!locked && says(e, 'doorLock').requirePinForRemoteOperation) throw new UserError('This lock wants a PIN code from apps before it unlocks. Turn that off in the lock’s own app, or unlock it there.');
      await run('doorLock', locked ? 'lockDoor' : 'unlockDoor', {});
    },
  };
  if (says(e, 'windowCovering')) {
    const f = says(e, 'windowCovering').featureMap;
    const [now, go, value] = f.lift ? ['currentPositionLiftPercent100ths', 'goToLiftPercentage', 'liftPercent100thsValue'] : ['currentPositionTiltPercent100ths', 'goToTiltPercentage', 'tiltPercent100thsValue'];
    const aware = f.lift ? f.positionAwareLift : f.positionAwareTilt;
    return {
      kind: 'cover', caps: [...(aware ? ['position'] : []), 'coverMove'],
      state() { const p = says(e, 'windowCovering')[now]; return { position: aware && typeof p === 'number' ? 100 - Math.round(p / 100) : undefined }; }, // Matter counts how far it's closed
      async send(set) {
        if (set.position !== undefined) await run('windowCovering', go, { [value]: (100 - set.position) * 100 });
        else await run('windowCovering', { open: 'upOrOpen', close: 'downOrClose', stop: 'stopMotion' }[set.move]);
      },
    };
  }
  if (says(e, 'thermostat')) {
    const s0 = says(e, 'thermostat');
    const { heating, cooling, autoMode } = s0.featureMap;
    const limits = [...(heating ? [s0.minHeatSetpointLimit ?? s0.absMinHeatSetpointLimit ?? 700, s0.maxHeatSetpointLimit ?? s0.absMaxHeatSetpointLimit ?? 3000] : []), ...(cooling ? [s0.minCoolSetpointLimit ?? s0.absMinCoolSetpointLimit ?? 1600, s0.maxCoolSetpointLimit ?? s0.absMaxCoolSetpointLimit ?? 3200] : [])];
    const modes = ['off', ...(heating ? ['heat'] : []), ...(cooling ? ['cool'] : []), ...(autoMode ? ['auto'] : [])];
    const modeOf = (s) => (onOff() === false ? 'off' : MODE[s.systemMode]);
    return {
      kind: 'climate', caps: ['target', ...(autoMode ? ['range'] : []), 'mode'], meta: { min: Math.min(...limits) / 100, max: Math.max(...limits) / 100, modes },
      state() {
        const s = says(e, 'thermostat');
        const mode = modeOf(s);
        const heat = hundredths(s.occupiedHeatingSetpoint);
        const cool = hundredths(s.occupiedCoolingSetpoint);
        return { mode, temperature: hundredths(s.localTemperature), target: mode === 'heat' ? heat : mode === 'cool' ? cool : null, heatTo: mode === 'auto' ? heat : null, coolTo: mode === 'auto' ? cool : null };
      },
      async send(set) {
        const s = says(e, 'thermostat');
        const mode = set.mode ?? modeOf(s);
        const put = {};
        if (set.mode && !(set.mode === 'off' && onOff() !== undefined)) put.systemMode = MODES[set.mode];
        if (set.heatTo !== undefined) put.occupiedHeatingSetpoint = Math.round(set.heatTo * 100);
        if (set.coolTo !== undefined) put.occupiedCoolingSetpoint = Math.round(set.coolTo * 100);
        if (set.target !== undefined) {
          if (mode === 'auto') throw new UserError('In this mode it has two temperatures: one to heat to and one to cool to. Change one of those.');
          put[mode === 'cool' || !heating ? 'occupiedCoolingSetpoint' : 'occupiedHeatingSetpoint'] = Math.round(set.target * 100);
        }
        // An air conditioner has a switch of its own next to its mode.
        if (set.mode && onOff() !== undefined) await power(set.mode !== 'off');
        if (Object.keys(put).length) await e.setStateOf('thermostat', put);
      },
    };
  }
  if (says(e, 'rvcRunMode')) {
    const ways = () => says(e, 'rvcRunMode').supportedModes ?? [];
    const cleaning = ways().find((m) => m.modeTags?.some((t) => t.value === CLEANING));
    const operate = (command) => run('rvcOperationalState', command);
    const has = (command) => Boolean(says(e, 'rvcOperationalState')?.acceptedCommandList?.includes(command));
    const doing = () => says(e, 'rvcOperationalState')?.operationalState;
    const suction = says(e, 'rvcCleanMode')?.supportedModes ?? [];
    const rooms = (says(e, 'serviceArea')?.supportedAreas ?? []).map((a) => ({ id: a.areaId, name: a.areaInfo?.locationInfo?.locationName || a.areaInfo?.landmarkInfo?.landmarkTag }));
    const go = async () => { if (!cleaning) throw new UserError('This vacuum doesn’t let other apps start it.'); await run('rvcRunMode', 'changeToMode', { newMode: cleaning.mode }); };
    return {
      kind: 'vacuum', caps: ['clean'], meta: { extraKeys: [...rooms.filter((r) => r.name).map((r) => ({ id: `room:${r.id}`, name: r.name, group: 'Clean one room' })), ...suction.map((m) => ({ id: `way:${m.mode}`, name: m.label, group: 'Way of cleaning' }))] },
      state() {
        const mode = says(e, 'rvcCleanMode')?.currentMode;
        const now = says(e, 'rvcRunMode').currentMode === cleaning?.mode ? 'cleaning' : 'stopped';
        return { cleaning: { 0: now, 1: 'cleaning', 2: 'paused', 3: 'stuck', 0x40: 'returning', 0x41: 'docked', 0x42: 'docked' }[doing()] ?? now, text: says(e, 'rvcOperationalState')?.operationalError?.errorStateLabel ?? '', active: mode === undefined ? [] : [`way:${mode}`] };
      },
      async send({ clean, key }) {
        const [what, id] = key?.split(':') ?? [];
        if (what === 'way') await run('rvcCleanMode', 'changeToMode', { newMode: Number(id) });
        if (what === 'room') { await run('serviceArea', 'selectAreas', { newAreas: [Number(id)] }); await go(); }
        if (clean === 'start') await (doing() === 2 ? operate('resume') : go());
        if (clean === 'pause') await operate('pause');
        if (clean === 'dock') {
          if (!has(0x80)) throw new UserError('This vacuum doesn’t let other apps send it back. Use its own app or its button.');
          await operate('goHome');
        }
      },
    };
  }
  if (says(e, 'fanControl')) {
    const steps = says(e, 'fanControl').speedMax;
    let last = 0;
    return {
      kind: 'fan', caps: ['on', 'speed'], meta: steps > 1 && steps < 100 ? { speeds: steps } : {},
      state() { const s = says(e, 'fanControl'); const speed = s.percentSetting ?? s.percentCurrent; if (speed) last = speed; return { on: onOff() !== false && (speed > 0 || s.fanMode > 0), speed: speed || undefined }; },
      async send(set) {
        const on = set.on ?? set.speed > 0;
        if (onOff() !== undefined) await power(on);
        if (set.speed || onOff() === undefined) await e.setStateOf('fanControl', { percentSetting: on ? set.speed ?? (last || 50) : 0 });
      },
    };
  }
  if (says(e, 'valveConfigurationAndControl')) return {
    kind: 'switch', caps: ['on'], meta: { icon: 'sprinkler' },
    state: () => ({ on: { 0: false, 1: true, 2: true }[says(e, 'valveConfigurationAndControl').currentState] }),
    send: ({ on }) => run('valveConfigurationAndControl', on ? 'open' : 'close', on ? {} : undefined),
  };
  if (onOff() !== undefined && is(...LAMPS)) {
    const level = says(e, 'levelControl');
    const top = level?.maxLevel || 254;
    const f = says(e, 'colorControl')?.featureMap ?? {};
    const { colorTempPhysicalMinMireds: cool, colorTempPhysicalMaxMireds: warm } = says(e, 'colorControl') ?? {};
    return {
      kind: 'light', caps: ['on', ...(level ? ['brightness'] : []), ...(f.hueSaturation || f.xy ? ['color'] : []), ...(f.colorTemperature ? ['ct'] : [])], meta: f.colorTemperature && cool > 0 && warm > cool ? { ctRange: [miredToKelvin(warm), miredToKelvin(cool)] } : {},
      state() {
        const c = says(e, 'colorControl');
        const now = says(e, 'levelControl')?.currentLevel;
        const color = f.hueSaturation ? { h: Math.round((c.currentHue ?? 0) / 254 * 360) % 360, s: Math.round((c.currentSaturation ?? 0) / 254 * 100) } : f.xy ? xyToHs((c.currentX ?? 0) / 65536, (c.currentY ?? 0) / 65536) : undefined;
        return {
          on: onOff(), ...(level && { brightness: now ? fromByte(now, top) : undefined }), ...(color && { color }),
          ...(f.colorTemperature && { ct: c.colorTemperatureMireds ? miredToKelvin(c.colorTemperatureMireds) : undefined }), ...(color && f.colorTemperature && { colorMode: c.colorMode === 2 ? 'white' : 'color' }),
        };
      },
      async send(set) {
        if (set.on === false) { await power(false); return; }
        if (set.color && f.hueSaturation) await run('colorControl', 'moveToHueAndSaturation', { hue: Math.round(set.color.h / 360 * 254), saturation: Math.round(set.color.s / 100 * 254), transitionTime: 0, ...evenOff });
        else if (set.color) { const { x, y } = hsToXy(set.color); await run('colorControl', 'moveToColor', { colorX: Math.round(x * 65536), colorY: Math.round(y * 65536), transitionTime: 0, ...evenOff }); }
        if (set.ct) await run('colorControl', 'moveToColorTemperature', { colorTemperatureMireds: Math.min(warm || 500, Math.max(cool || 153, kelvinToMired(set.ct))), transitionTime: 0, ...evenOff });
        if (set.brightness) await run('levelControl', 'moveToLevelWithOnOff', { level: toByte(set.brightness, top), transitionTime: null, ...quiet });
        else if (set.on) await power(true);
      },
    };
  }
  if (onOff() !== undefined && is(...SWITCHES)) return { kind: 'switch', caps: ['on'], state: () => ({ on: onOff() }), send: ({ on }) => power(on) };
  return null;
}

/** What one part of a device notices, by the names the app uses. */
function sensesOf(e) {
  const is = (t) => typesOf(e).includes(t);
  const senses = {};
  const temperature = says(e, 'temperatureMeasurement')?.measuredValue;
  if (temperature !== undefined) senses.temperature = () => hundredths(says(e, 'temperatureMeasurement').measuredValue);
  if (says(e, 'relativeHumidityMeasurement')) senses.humidity = () => { const h = says(e, 'relativeHumidityMeasurement').measuredValue; return typeof h === 'number' ? Math.round(h / 100) : undefined; };
  if (says(e, 'occupancySensing')) senses.motion = () => Boolean(says(e, 'occupancySensing').occupancy?.occupied);
  if (says(e, 'booleanState') && is(CONTACT)) senses.contact = () => says(e, 'booleanState').stateValue;
  if (says(e, 'booleanState') && is(LEAK)) senses.leak = () => says(e, 'booleanState').stateValue;
  if (says(e, 'smokeCoAlarm')) {
    senses.smoke = () => { const s = says(e, 'smokeCoAlarm'); return s.smokeState > 0 || s.coState > 0; };
    senses.text = () => (says(e, 'smokeCoAlarm').coState > 0 ? 'Carbon monoxide' : '');
  }
  return senses;
}

const TRIPLE = { 1: 'single', 2: 'double' };
/** A button without wires: what it can do, and `listen`, which tells when it's pressed. */
function buttonOf(e) {
  const f = says(e, 'switch')?.featureMap;
  if (!f?.momentarySwitch) return null;
  const counts = f.momentarySwitchMultiPress;
  return {
    presses: ['single', ...(counts ? ['double'] : []), ...(f.momentarySwitchLongPress ? ['long'] : [])],
    listen(tell) {
      const events = e.eventsOf('switch');
      const on = {
        ...(counts ? { multiPressComplete: (x) => { const what = TRIPLE[x.totalNumberOfPressesCounted]; if (what) tell(what); } } : f.momentarySwitchRelease ? { shortRelease: () => tell('single') } : { initialPress: () => tell('single') }),
        ...(f.momentarySwitchLongPress && { longPress: () => tell('long') }),
      };
      for (const [name, fn] of Object.entries(on)) events[name]?.on(fn);
      return () => { for (const [name, fn] of Object.entries(on)) events[name]?.off(fn); };
    },
  };
}

/** Everything in a device that the app can use. What's behind a bridge has a name of its own, and so do the parts of one thing with several. */
export function describe(peer, fallback) {
  const things = new Map(); // the endpoint that says what something is -> its parts
  const ends = [...peer.endpoints].sort((a, b) => a.number - b.number);
  for (const e of ends) {
    let top = e;
    while (top !== peer && !says(top, 'bridgedDeviceBasicInformation')) top = top.owner;
    things.set(top, [...(things.get(top) ?? []), e]);
  }
  const items = [];
  for (const [top, parts] of things) {
    const about = says(top, 'bridgedDeviceBasicInformation') ?? says(top, 'basicInformation') ?? {};
    const name = about.nodeLabel || about.productLabel || about.productName || fallback;
    const model = [about.vendorName, about.productName].filter(Boolean).join(' ') || 'Matter device';
    const online = () => says(top, 'bridgedDeviceBasicInformation')?.reachable !== false;
    const cell = parts.find((e) => typeof says(e, 'powerSource')?.batPercentRemaining === 'number');
    const battery = () => (cell ? { battery: Math.round(says(cell, 'powerSource').batPercentRemaining / 2) } : {});
    const add = (nativeId, device, more) => items.push({ online, ...more, device: { nativeId, model, caps: [], meta: {}, ...device } });

    const useful = parts.map((e) => ({ e, part: partOf(e) })).filter((x) => x.part);
    const senses = {};
    for (const e of parts) for (const [k, read] of Object.entries(sensesOf(e))) senses[k] ??= read;
    const watts = parts.filter((e) => says(e, 'electricalPowerMeasurement'));
    useful.forEach(({ e, part }, i) => {
      const own = useful.length > 1 ? labelOf(e) || String(i + 1) : '';
      const meter = says(e, 'electricalPowerMeasurement') ? e : useful.length === 1 ? watts[0] : null;
      const damp = part.kind === 'climate' && senses.humidity;
      if (damp) delete senses.humidity;
      if (part.kind === 'climate') delete senses.temperature;
      const usage = () => { const p = meter && says(meter, 'electricalPowerMeasurement').activePower; return typeof p === 'number' || typeof p === 'bigint' ? { power: Math.round(Number(p) / 100) / 10 } : {}; };
      add(String(e.number), { name: own ? `${name} ${own}` : name, kind: part.kind, caps: part.caps, meta: part.meta ?? {} }, { state: () => ({ ...part.state(), ...(damp && { humidity: damp() }), ...usage(), ...battery() }), send: part.send });
    });
    if (Object.keys(senses).some((k) => k !== 'text')) add(`${top.number}.sensor`, { name: useful.length ? `${name} sensor` : name, kind: 'sensor' }, { state: () => ({ ...Object.fromEntries(Object.entries(senses).map(([k, read]) => [k, read()])), ...battery() }) });
    for (const [cluster, what, unit] of AIR) {
      const e = parts.find((x) => typeof says(x, cluster)?.measuredValue === 'number');
      if (e) add(`${e.number}.${what}`, { name: `${name} ${what}`, kind: 'sensor', meta: { unit } }, { state: () => { const v = says(e, cluster).measuredValue; return { value: typeof v === 'number' ? Math.round(v * 10) / 10 : undefined }; } });
    }
    const buttons = parts.map((e) => ({ e, button: buttonOf(e) })).filter((x) => x.button);
    buttons.forEach(({ e, button }, i) => {
      const own = labelOf(e) || (buttons.length > 1 ? `button ${i + 1}` : useful.length ? 'button' : '');
      add(`${e.number}.button`, { name: own ? `${name} ${own}` : name, kind: 'sensor', meta: { presses: button.presses } }, { state: battery, listen: button.listen });
    });
  }
  return items;
}

export default {
  type: 'matter', name: 'Matter', category: 'hubs',
  blurb: 'Lights, plugs, fans, blinds, locks, thermostats, vacuums and sensors of any brand with the Matter logo.',
  note: 'Set the device up in another app first, such as Apple Home, Google Home, Alexa or its brand’s own. Then make a new Matter code for it there, which works for 5 to 15 minutes. It stays in that app too.',
  fields: [
    { key: 'code', label: 'Matter code', type: 'text', required: true, secret: true, placeholder: '3497-011-2332', help: 'The 11 digits that the other app shows. The step-by-step instructions say where.' },
    { key: 'host', label: 'Device address', type: 'address', help: 'Only if the device isn’t found without it. It looks like 192.168.1.20.' },
  ],
  share: ['home'], // all Matter devices know this home by the same key

  async setup(input, about) {
    const host = input.host ? await homeHost(input.host) : '';
    const added = await addDevice({ ...input, host }, about);
    const { vendorId, productId, serialNumber, uniqueId, nodeLabel, productName, vendorName } = added.about;
    const uid = serialNumber || uniqueId ? [vendorId, productId, serialNumber || uniqueId].join('-') : added.node;
    // The code has done its work, so only that there was one is kept.
    return { uid, name: nodeLabel || productName || vendorName || 'Matter device', config: { code: 'used', host: input.host ? host : '', home: added.home, node: added.node, at: added.at } };
  },

  /** Only used when someone typed another address for a device that's already here. */
  async probe({ host, home, node }) {
    if (!home || !node) return null;
    const found = await lookFor({ home, node }, host, { only: true });
    return found && { uid: '', name: '', config: { host } };
  },

  forget: (config) => removeDevice(config),

  connect(ctx) {
    const { config } = ctx;
    let items = [];
    let line = null; // the line to the device, which also tries again by itself
    let release = null;
    let opening = null;
    let closed = false;
    let shape = '';
    let stops = [];
    let up = false;
    let tell = () => {}; // whoever waits for the line, or for it to drop
    let lost;
    let looked = 0;
    const timers = new Map();

    const press = (id) => (what) => {
      ctx.setState(id, { press: what });
      clearTimeout(timers.get(id));
      timers.set(id, setTimeout(() => ctx.setState(id, { press: '' }), PRESS));
    };
    const show = () => {
      const now = describe(line.peer, 'Matter device');
      // A bridge can get more devices at any time.
      const looks = JSON.stringify(now.map((i) => i.device));
      if (looks !== shape) {
        for (const stop of stops) stop();
        shape = looks;
        items = now;
        ctx.setDevices(items.map((i) => i.device));
        stops = items.filter((i) => i.listen).map((i) => i.listen(press(i.device.nativeId)));
        for (const i of items) if (i.listen) ctx.setState(i.device.nativeId, { press: '' });
      }
      for (const i of items) { ctx.setState(i.device.nativeId, i.state()); ctx.setOnline(i.device.nativeId, i.online()); }
    };
    const onNews = () => {
      if (closed || !line) return;
      try { show(); } catch (e) { ctx.log(e); }
    };
    const onLine = (is) => {
      clearTimeout(lost);
      if (is) { up = true; tell(); } else lost = setTimeout(() => { up = false; tell(); }, LOST);
    };
    const start = async () => {
      const used = await useHome(config.home);
      try {
        // An address someone typed is newer than the last one that worked.
        const at = config.host && config.host !== config.at?.host ? { host: config.host, port: config.at?.port ?? 5540 } : config.at;
        const opened = await used.home.open(config.node, at, { onNews, onLine });
        if (closed) { await opened.close(); throw new Error('Closed'); }
        line = opened;
        ({ release } = used);
      } catch (e) { await used.release(); throw e; }
    };
    /** After a router handed out new addresses, the device can be somewhere else. */
    const search = async () => {
      const { host } = config.at ?? {};
      if (Date.now() - looked < MOVED) return;
      looked = Date.now();
      const found = await lookFor(config, host);
      if (found && !closed && (found.host !== host || found.port !== config.at.port)) line.moved({ host: found.host, port: found.port });
    };
    const wait = (test, ms) => new Promise((resolve) => {
      const timer = ms && setTimeout(() => resolve(false), ms);
      const check = () => { if (closed || test()) { clearTimeout(timer); resolve(true); } };
      tell = check;
      check();
    });
    const link = keepLink(ctx, async () => {
      if (!line) { opening ??= start().finally(() => { opening = null; }); await opening; }
      if (!await wait(() => up, HELLO)) {
        search().catch((e) => ctx.log(e.message));
        throw new UserError('This Matter device isn’t answering. Check that it’s switched on and on your Wi-Fi. If its address changed, open Configuration and type the new one.');
      }
      if (closed) throw new Error('Closed');
      show();
      if (!items.length) throw new UserError('This Matter device has nothing this app can use yet. The instructions say what works.');
      const { at } = line;
      if (at && (at.host !== config.at?.host || at.port !== config.at?.port)) ctx.saveConfig({ at, ...(config.host && isIP(at.host) === 4 && { host: at.host }) });
      return { close() {}, done: wait(() => !up) };
    });

    return {
      async command(nativeId, set) {
        await link.need();
        const item = items.find((i) => i.device.nativeId === nativeId);
        const stop = new AbortController();
        let timer;
        const late = new Promise((_, no) => { timer = setTimeout(() => { no(new UserError('The device didn’t answer. Check that it’s switched on and on your Wi-Fi, then try again.', 'offline')); stop.abort(); }, ANSWER); });
        try { await Promise.race([giveUp.run(stop.signal, () => item.send(set)), late]); } catch (e) {
          if (e instanceof UserError) throw e;
          ctx.log(e);
          throw new UserError('The device didn’t accept that. Check that it isn’t blocked or switched off, then try again.');
        } finally { clearTimeout(timer); }
      },
      async close() {
        closed = true;
        link.close();
        tell();
        clearTimeout(lost);
        for (const t of timers.values()) clearTimeout(t);
        for (const stop of stops) stop();
        await opening?.catch(() => {});
        await line?.close().catch((e) => ctx.log(e.message));
        await release?.();
      },
    };
  },
};
