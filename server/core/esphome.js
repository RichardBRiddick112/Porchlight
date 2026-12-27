// Making and changing devices that run ESPHome. ESPHome itself does the building: its "Device Builder" runs next to this
// app, and this asks it for everything. Nothing here depends on Node, so the preview uses it with a pretend builder.
import { UserError } from './errors.js';
import { nodeName, piecesOf } from './esphome-parts.js';

const FILE = /^[a-z0-9_][\w-]{0,40}\.ya?ml$/i;
const EXPECT = 30 * 60_000; // building can take a while on a small computer
const LINES = 400; // how much of what the builder says is worth sending to a screen
const text = (value, what, max = 60) => {
  const t = String(value ?? '').trim();
  if (!t) throw new UserError(`Please give it a ${what}.`);
  return t.slice(0, max);
};
const file = (configuration) => { if (!FILE.test(configuration ?? '') || /^secrets\./i.test(configuration)) throw new UserError('That device isn’t here any more.', 'missing'); return configuration; };
const plainLine = (l) => String(l).replace(/(?:\x1b|\\033)\[[\d;]*m/g, '').replace(/[\r\n]+$/, '');
const later = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Turns what ESPHome found wrong into lines people can act on. */
const problemsIn = (r) => [
  ...(r?.yaml_errors ?? []).map((e) => { const line = /line (\d+), column/.exec(e.message)?.[1]; return { line: line ? Number(line) : null, text: plainLine(e.message).split('\n')[0].replace(/^./, (c) => c.toUpperCase()) }; }),
  ...(r?.validation_errors ?? []).map((e) => ({ line: Number.isInteger(e.range?.start_line) ? e.range.start_line + 1 : null, text: plainLine(e.message) })),
];

/**
 * @param hub the home
 * @param tools.builder { call(command, args), log(jobId), about(), download(token) } talks to the Device Builder
 * @param tools.find looks for ESPHome devices in the home, as { config: { host, node } }[]
 * @param tools.pause how long to wait between looks, which tests make shorter
 */
export function createEsphome(hub, { builder, find, pause = 400 }) {
  const { call } = builder;
  const settings = () => { hub.data.esphome ??= {}; hub.data.esphome.rooms ??= {}; return hub.data.esphome; };
  const connOf = (name) => hub.data.connections.find((c) => c.type === 'esphome' && c.config.node === name);
  const devicesOf = (conn) => (conn ? hub.devices().filter((d) => d.connId === conn.id) : []);
  const statusOf = (conn) => (conn ? hub.runtime.get(conn.id)?.status : null);

  const all = async () => (await call('devices/list')).configured;
  const one = async (configuration) => (await all()).find((d) => d.configuration === file(configuration)) ?? (() => { throw new UserError('That device isn’t here any more.', 'missing'); })();

  /** What the builder is doing for a device. Installing is two jobs there: building it, and then sending it. */
  function jobIn(jobs) {
    const mine = [...jobs].sort((a, b) => a.created_at.localeCompare(b.created_at));
    const build = mine.findLast((j) => ['compile', 'install'].includes(j.job_type));
    if (!build) return null;
    const send = mine.find((j) => j.job_type === 'upload' && j.depends_on === build.job_id);
    const now = send && build.status === 'completed' ? send : build;
    const state = { queued: 'busy', running: 'busy', completed: 'done', failed: 'failed', cancelled: 'stopped' }[now.status] ?? 'failed';
    return { id: now.job_id, state, sending: now === send, sends: Boolean(send), waiting: now.status === 'queued', percent: now.progress ?? null, at: build.created_at };
  }

  function show(d, job = null) {
    const conn = connOf(d.name);
    const devices = devicesOf(conn);
    const online = statusOf(conn) === 'ok' || d.runtime_state?.state === 'online';
    return {
      configuration: d.configuration, name: d.name, title: d.friendly_name || d.name, platform: d.target_platform, board: d.board_id, online,
      connected: Boolean(conn), roomId: devices.find((x) => x.roomId)?.roomId ?? settings().rooms[d.configuration] ?? null, deviceIds: devices.map((x) => x.id),
      installed: Boolean(d.runtime_state?.deployed_version || conn), version: d.runtime_state?.deployed_version || '', newest: d.current_version,
      update: Boolean(d.update_available), changed: Boolean(d.has_pending_changes), problem: d.load_error || '', job,
    };
  }

  const pinsOf = (b) => (b.pins ?? []).map((p) => ({
    gpio: p.gpio, label: p.label || `GPIO${p.gpio}`, free: p.available !== false, pwm: (p.features ?? []).includes('pwm'),
    inputOnly: (p.features ?? []).includes('input_only') || (p.features ?? []).join() === 'adc',
    careful: (p.features ?? []).some((f) => ['strapping', 'uart_tx', 'uart_rx', 'usb_dm', 'usb_dp'].includes(f)),
  }));
  /** What's soldered onto a product already, such as the relay in a smart plug. What another piece needs goes before it. */
  function builtInto(b) {
    const list = b.featured_components ?? [];
    const order = [];
    const add = (f) => { if (!f || order.includes(f)) return; for (const need of f.requires ?? []) add(list.find((x) => x.id === need)); order.push(f); };
    for (const f of list.filter((x) => x.component_id.startsWith('output.'))) add(f);
    list.forEach(add);
    return order;
  }
  async function board(id) {
    const b = await call('boards/get_board', { board_id: String(id) });
    if (!b) throw new UserError('That board isn’t in the list any more. Please choose another one.', 'missing');
    return b;
  }

  async function check(configuration, content) {
    return problemsIn(await call('editor/validate_yaml', { configuration, content }));
  }
  const read = (configuration) => call('devices/get_config', { configuration });
  /** Adds parts and gives the new configuration back, without saving it. */
  async function withPieces(configuration, content, pieces) {
    let yaml = content;
    for (const [component_id, fields] of pieces) ({ yaml } = await call('devices/add_component', { configuration, component_id, fields, yaml }));
    return yaml;
  }
  /** The pins a configuration names already. */
  const usedIn = (content) => new Set([...content.matchAll(/\b(?:pin|number|sda|scl|[a-z]+_pin): *["']?(?:GPIO)?(\d+)\b/gi)].map((m) => Number(m[1])));

  /** Where to send new software: straight to the address this app knows, because names like "lamp.local" don't work everywhere. */
  const wayTo = (d) => connOf(d.name)?.config.host || d.ip || 'OTA';

  /** A part that was added shows up once the device starts again. It goes where the device's other things are. */
  function expectNew(conn) {
    const devices = devicesOf(conn);
    const rooms = [...new Set(devices.map((d) => d.roomId))];
    if (rooms.length !== 1 || !rooms[0]) return;
    const known = new Set(devices.map((d) => d.id));
    const stop = hub.on((e) => {
      const fresh = e.type === 'data' ? devicesOf(conn).filter((d) => !known.has(d.id)) : [];
      if (!fresh.length) return;
      for (const d of fresh) { known.add(d.id); if (!d.roomId) hub.data.devices[d.id].roomId = rooms[0]; }
      hub.store.save();
    });
    setTimeout(stop, EXPECT).unref?.();
  }

  async function build(configuration, { how, port } = {}) {
    const d = await one(configuration);
    if (how === 'file') await call('firmware/compile', { configuration });
    else if (how === 'usb') {
      const ports = await call('config/serial_ports');
      if (!ports.some((p) => p.port === port)) throw new UserError('That USB port isn’t there any more. Plug the board in again, then try once more.');
      await call('firmware/install', { configuration, port });
    } else {
      if (!show(d).online) throw new UserError(`${d.friendly_name || d.name} isn’t on your Wi-Fi right now. Check that it has power, or install with a USB cable.`);
      await call('firmware/install', { configuration, port: wayTo(d) });
      if (connOf(d.name)) expectNew(connOf(d.name));
    }
  }

  /** New things on a device go where its other things are. */
  function settle(conn, configuration) {
    const s = settings();
    const devices = devicesOf(conn);
    const rooms = [...new Set(devices.map((d) => d.roomId).filter(Boolean))];
    const chosen = s.rooms[configuration] ?? (rooms.length === 1 ? rooms[0] : null);
    const roomId = hub.data.rooms.some((r) => r.id === chosen) ? chosen : null;
    for (const d of devices) if (roomId && !d.roomId && !d.shared) hub.data.devices[d.id].roomId = roomId;
    if (devices.length) delete s.rooms[configuration];
    hub.changed();
  }

  return {
    /** Everything for the page with all devices. */
    async list() {
      const s = settings();
      const about = await builder.about();
      const place = { url: s.url ?? '', user: s.user ?? '', given: about.given };
      if (about.state !== 'ready') return { ...place, state: about.state, devices: [], others: [] };
      const [devices, jobs, secrets] = await Promise.all([all(), call('firmware/get_jobs'), call('config/get_secrets')]);
      const names = new Set(devices.map((d) => d.name));
      return {
        ...place, state: 'ready', version: about.version, wifi: secrets.includes('wifi_ssid'),
        devices: devices.map((d) => show(d, jobIn(jobs.filter((j) => j.configuration === d.configuration)))).sort((a, b) => a.title.localeCompare(b.title)),
        others: hub.data.connections.filter((c) => c.type === 'esphome' && !names.has(c.config.node)).map((c) => ({ id: c.id, name: c.name, online: statusOf(c) === 'ok', deviceIds: devicesOf(c).map((d) => d.id) })),
      };
    },

    /** Uses an ESPHome that's running somewhere else in the home. An empty address goes back to the one next to this app. */
    async where({ url, user, password }) {
      const s = settings();
      const t = String(url ?? '').trim();
      let clean = '';
      if (t) {
        try { clean = new URL(/^https?:\/\//i.test(t) ? t : `http://${t}`).origin; } catch { throw new UserError('That address doesn’t look right. It’s something like 192.168.1.20:6052.'); }
        if (!/:\d+$/.test(clean) && !/^https?:/i.test(t)) clean += ':6052';
      }
      const next = { ...s, url: clean, user: String(user ?? '').trim(), password: String(password ?? '') || (clean === s.url ? s.password ?? '' : '') };
      const about = await builder.about(next);
      if (clean && about.state !== 'ready') throw new UserError(about.state === 'password' ? 'That name and password don’t work for this ESPHome.' : 'ESPHome didn’t answer there. Check the address, and that its Device Builder is running.', about.state);
      hub.data.esphome = next;
      builder.reset();
      hub.changed();
    },

    boards: async ({ query, platform }) => {
      const r = await call('boards/get_boards', { query: String(query ?? '').trim() || undefined, platform: platform || undefined, limit: 40 });
      return { total: r.total, boards: r.boards.map((b) => ({ id: b.id, name: b.name, maker: b.manufacturer ?? '', platform: b.esphome.platform, chip: b.esphome.variant ?? b.esphome.platform })) };
    },
    async board({ id }) {
      const b = await board(id);
      return { id: b.id, name: b.name, platform: b.esphome.platform, pins: pinsOf(b), builtIn: (b.featured_components ?? []).filter((f) => !f.component_id.startsWith('output.')).map((f) => f.name || f.fields?.name?.value || f.id), docs: /^https:\/\//.test(b.docs_url ?? '') ? b.docs_url : '' };
    },

    async create({ title, boardId, roomId, wifi, parts = [], builtIn = true }) {
      const friendly = text(title, 'name', 40);
      const base = nodeName(friendly);
      if (!base) throw new UserError('Use at least one letter or number in the name.');
      const b = await board(boardId);
      const pieces = parts.slice(0, 30).flatMap((p) => piecesOf(p, b.esphome.platform));
      const pins = parts.map((p) => String(p.pin));
      const twice = pins.find((p, i) => pins.indexOf(p) !== i);
      if (twice !== undefined) throw new UserError(`Two parts use pin ${twice}. Give each one its own pin.`);
      if (new Set(parts.map((p) => p.name.trim().toLowerCase())).size < parts.length) throw new UserError('Give each part a different name.');
      const secrets = await call('config/get_secrets');
      const ssid = String(wifi?.ssid ?? '').trim();
      if (!secrets.includes('wifi_ssid') && !ssid) throw new UserError('Type the name of your Wi-Fi, so the device can connect to it.');
      if (ssid && wifi.password && String(wifi.password).length < 8) throw new UserError('A Wi-Fi password has at least 8 characters.');
      const taken = new Set((await all()).map((d) => d.name));
      let name = base;
      for (let n = 2; taken.has(name); n += 1) name = `${base}-${n}`;
      const { configuration } = await call('devices/create', { name, friendly_name: friendly, board_id: b.id, ssid, psk: ssid ? String(wifi.password ?? '') : '' });
      if (hub.data.rooms.some((r) => r.id === roomId)) { settings().rooms[configuration] = roomId; hub.changed(); }
      // From here on the device exists. If a part doesn't fit, it's kept, and its page says what's wrong.
      let problem = '';
      try {
        const before = await read(configuration);
        const content = await withPieces(configuration, before, [...(builtIn ? builtInto(b).map((f) => [`featured.${b.id}.${f.id}`, {}]) : []), ...pieces]);
        if (content !== before) await call('devices/update_config', { configuration, content, expected: before });
        problem = (await check(configuration, content))[0]?.text ?? '';
      } catch (e) { problem = e.message; }
      return { configuration, problem };
    },

    async device({ configuration }) {
      const d = await one(configuration);
      const [jobs, ports, content] = await Promise.all([call('firmware/get_jobs', { configuration }), call('config/serial_ports'), read(configuration)]);
      const used = usedIn(content);
      const b = d.board_id ? await call('boards/get_board', { board_id: d.board_id }).catch(() => null) : null;
      return { ...show(d, jobIn(jobs)), boardName: b?.name ?? '', pins: b ? pinsOf(b).map((p) => ({ ...p, free: p.free && !used.has(p.gpio) })) : [], ports: ports.map((p) => ({ port: p.port, name: p.desc || p.port })), content };
    },
    async addPart({ configuration, part }) {
      const d = await one(configuration);
      const before = await read(configuration);
      const content = await withPieces(configuration, before, piecesOf(part, d.target_platform));
      const [problem] = await check(configuration, content);
      if (problem) throw new UserError(`That doesn’t fit. ESPHome says: ${problem.text}`);
      await call('devices/update_config', { configuration, content, expected: before });
    },
    check: async ({ configuration, content }) => ({ problems: await check(file(configuration), String(content ?? '')) }),
    /** @param args.before what it was when someone started, so nobody overwrites another person's change */
    async save({ configuration, content, before }) {
      const problems = await check(file(configuration), text(content, 'configuration', 500_000));
      if (problems.length) return { problems };
      await call('devices/update_config', { configuration, content: String(content), ...(typeof before === 'string' && { expected: before }) });
      return { problems: [] };
    },
    async rename({ configuration, title, roomId }) {
      const d = await one(configuration);
      const name = text(title, 'name', 40);
      if (name !== (d.friendly_name || d.name)) await call('devices/edit_friendly_name', { configuration, new_friendly_name: name });
      if (roomId !== undefined && !connOf(d.name)) { if (roomId) settings().rooms[configuration] = roomId; else delete settings().rooms[configuration]; hub.changed(); }
    },
    async wifi({ ssid, password }) {
      const name = text(ssid, 'Wi-Fi name', 32);
      if (password && String(password).length < 8) throw new UserError('A Wi-Fi password has at least 8 characters.');
      await call('config/set_wifi_credentials', { ssid: name, password: String(password ?? '') });
    },

    build: ({ configuration, how, port }) => build(file(configuration), { how, port }),
    /** Brings every connected device up to date, one after another. */
    async updateAll() {
      const due = (await all()).filter((d) => d.update_available && show(d).online);
      for (const d of due) await call('firmware/install', { configuration: d.configuration, port: wayTo(d) });
      return { count: due.length };
    },
    async job({ configuration }) {
      const job = jobIn(await call('firmware/get_jobs', { configuration: file(configuration) }));
      if (!job) return null;
      const full = await call('firmware/get_job', { job_id: job.id });
      const said = full?.output?.length || job.state === 'busy' ? full?.output ?? [] : await builder.log(job.id).catch(() => []);
      const lines = said.slice(-LINES).map(plainLine).filter(Boolean);
      // The tools count what they've done, such as "[40/78]", also when the builder doesn't make a percentage of it.
      const [, done, of] = /^\[(\d+)\/(\d+)\]/.exec(lines.findLast((l) => /^\[\d+\/\d+\]/.test(l)) ?? '') ?? [];
      return { ...job, percent: job.percent ?? (of > 0 && !job.sending ? Math.round(done / of * 100) : null), lines, problem: plainLine(full?.error ?? '') };
    },
    async stop({ configuration }) {
      for (const j of await call('firmware/get_jobs', { configuration: file(configuration) })) if (['queued', 'running'].includes(j.status)) await call('firmware/cancel', { job_id: j.job_id });
    },
    /** The file to put on a board with a cable, for whoever has the board in hand and not next to the server. */
    async firmware(configuration) {
      const files = await call('firmware/get_binaries', { configuration: file(configuration) });
      const best = ['factory', 'uf2', 'bin'].map((t) => files.find((f) => f.type === t)).find(Boolean);
      if (!best) throw new UserError('There’s nothing to download yet. Choose “Make the file” first.', 'missing');
      const { token } = await call('firmware/download_token', { configuration, file: best.file });
      return { name: `${configuration.replace(/\.ya?ml$/, '')}.${best.type === 'uf2' ? 'uf2' : 'bin'}`, bytes: await builder.download(token) };
    },

    /** After installing: finds the device on the network and adds it to the home. Ask again while `joined` is false. */
    async join({ configuration, host }) {
      const d = await one(configuration);
      let conn = connOf(d.name);
      const { key } = await call('devices/get_encryption_key', { configuration });
      if (!conn || (host && host !== conn.config.host)) {
        const at = host ? { host } : (await find()).find((f) => f.config.node === d.name)?.config;
        if (!at) return { joined: false };
        conn = await hub.addConnection('esphome', { ...at, key });
        if (conn.config.node !== d.name) { await hub.removeConnection(conn.id); throw new UserError(`There’s another device at that address: ${conn.name}.`); }
      } else if ((conn.config.key ?? '') !== (key ?? '') && statusOf(conn) !== 'ok') { conn.config.key = key ?? ''; await hub.reopen(conn.id); }
      for (let i = 0; i < 12 && !(statusOf(conn) === 'ok' && devicesOf(conn).length); i += 1) await later(pause);
      if (statusOf(conn) !== 'ok') return { joined: false };
      settle(conn, configuration);
      return { joined: true, id: conn.id, devices: devicesOf(conn).map((x) => ({ id: x.id, name: x.name })) };
    },

    /** Forgets how it was made. If it's connected, it keeps working with what's on it now. */
    async remove({ configuration, disconnect }) {
      const d = await one(configuration);
      await call('devices/delete', { configuration });
      delete settings().rooms[configuration];
      const conn = connOf(d.name);
      if (disconnect && conn) await hub.removeConnection(conn.id); else hub.changed();
    },
  };
}
