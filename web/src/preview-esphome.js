// A pretend ESPHome builder, which answers the same questions as the real one. The preview and the tests use it.
import { UserError } from '../../server/core/errors.js';

const pin = (gpio, features = '', available = true) => ({ gpio, label: `GPIO${gpio}`, features: features.split(' ').filter(Boolean), available });
const flash = [6, 7, 8, 9, 10, 11].map((n) => pin(n, '', false));
const ESP32 = [pin(0, 'pwm strapping'), pin(1, 'pwm uart_tx'), pin(2, 'pwm strapping'), pin(3, 'pwm uart_rx'), pin(4, 'pwm'), pin(5, 'pwm strapping'), ...flash, pin(12, 'pwm strapping'), pin(13, 'pwm'), pin(14, 'pwm'), pin(15, 'pwm strapping'),
  ...[16, 17, 18, 19, 21, 22, 23, 25, 26, 27, 32, 33].map((n) => pin(n, 'pwm')), ...[34, 35, 36, 39].map((n) => pin(n, 'adc input_only'))];
const D1 = { 16: 'D0', 5: 'D1', 4: 'D2', 0: 'D3', 2: 'D4', 14: 'D5', 12: 'D6', 13: 'D7', 15: 'D8', 3: 'RX', 1: 'TX' };
const ESP8266 = [pin(0, 'pwm strapping'), pin(1, 'pwm uart_tx'), pin(2, 'pwm strapping'), pin(3, 'pwm uart_rx'), pin(4, 'pwm'), pin(5, 'pwm'), ...flash, pin(12, 'pwm'), pin(13, 'pwm'), pin(14, 'pwm'), pin(15, 'pwm strapping'), pin(16), pin(17, 'adc')];
const board = (id, name, manufacturer, platform, extra) => ({ id, name, manufacturer, esphome: { platform, variant: platform }, docs_url: '', pins: platform === 'esp32' ? ESP32 : ESP8266, featured_components: [], ...extra });
const relay = (gpio) => ({ pins: ESP8266.map((p) => ({ ...p, available: p.available && ![gpio, 0].includes(p.gpio) })), featured_components: [{ id: 'relay', component_id: 'switch.gpio', name: 'Relay', fields: { name: { value: 'Relay' }, pin: { value: gpio } } }] });
const BOARDS = [
  board('generic-esp32', 'Generic ESP32 board', 'Espressif', 'esp32'), board('generic-esp32c3', 'Generic ESP32-C3 board', 'Espressif', 'esp32', { esphome: { platform: 'esp32', variant: 'esp32c3' } }), board('generic-esp32s3', 'Generic ESP32-S3 board', 'Espressif', 'esp32', { esphome: { platform: 'esp32', variant: 'esp32s3' } }),
  board('d1_mini', 'Wemos D1 Mini', 'Wemos', 'esp8266', { pins: ESP8266.map((p) => ({ ...p, label: D1[p.gpio] ?? p.label })) }), board('nodemcuv2', 'NodeMCU v2', 'NodeMCU', 'esp8266', { pins: ESP8266.map((p) => ({ ...p, label: D1[p.gpio] ?? p.label })) }),
  board('m5stack-atom-lite', 'M5Stack ATOM Lite', 'M5Stack', 'esp32'), board('sonoff-basic', 'Sonoff Basic', 'Sonoff', 'esp8266', relay(12)), board('shelly_1', 'Shelly 1', 'Shelly', 'esp8266', relay(4)),
];

const write = (fields, room) => Object.entries(fields).map(([k, v]) => (v && typeof v === 'object' ? `${room}${k}:\n${write(v, `${room}  `)}` : `${room}${k}: ${typeof v === 'string' && /[^\w .-]/.test(v) ? JSON.stringify(v) : v}\n`)).join('');
/** Puts one more thing in a configuration, below the others of its kind. */
function insert(yaml, component, fields) {
  const [kind, platform] = component.split('.');
  const item = `  - ${write({ platform, ...fields }, '    ').slice(4)}`;
  const lines = `${yaml.trimEnd()}\n`.split('\n');
  const at = lines.indexOf(`${kind}:`);
  if (at < 0) return `${yaml.trimEnd()}\n\n${kind}:\n${item}`;
  let end = lines.findIndex((l, i) => i > at && /^\S/.test(l));
  if (end < 0) end = lines.length;
  while (!lines[end - 1].trim()) end -= 1;
  lines.splice(end, 0, item.trimEnd());
  return `${lines.join('\n').trimEnd()}\n`;
}
/** What a configuration makes, as [kind, name, class][]. */
export const thingsIn = (yaml) => yaml.split(/^(?=\S)/m).flatMap((block) => {
  const kind = /^(\w+):/.exec(block)?.[1];
  return !['switch', 'light', 'fan', 'button', 'sensor', 'binary_sensor'].includes(kind) ? [] : block.split(/^(?=  - )/m).slice(1).flatMap((item) => [...item.matchAll(/^ +(?:- )?name: "?([^"\n]*)"?$/gm)].map((m) => [kind, m[1], /device_class: (\w+)/.exec(item)?.[1] ?? '']));
});
function mistakes(yaml) {
  const odd = yaml.split('\n').findIndex((l) => /\t/.test(l) || !/^\s*(#.*|-.*|[\w."-]+:.*|\S.*)?$/.test(l) || /^\s*[^\s#-][^:]*$/.test(l));
  if (odd >= 0) return { yaml_errors: [{ message: `mapping values are not allowed here\n in "x.yaml", line ${odd + 1}, column 1` }], validation_errors: [] };
  const pins = [...yaml.matchAll(/^ +(?:pin|number): (\d+)$/gm)].map((m) => [m[1], yaml.slice(0, m.index).split('\n').length]);
  const twice = pins.find(([p], i) => pins.findIndex(([q]) => q === p) < i);
  return { yaml_errors: [], validation_errors: twice ? [{ message: `Pin GPIO${twice[0]} is used in multiple places`, range: { start_line: twice[1] } }] : [] };
}

/** @param options.devices { name, title, boardId, parts, runtime }[] that are there already, @param options.speed how fast building goes */
export function pretendBuilder({ devices = [], wifi = true, speed = 1, ports = [], version = '2026.12.2', installed = () => {} } = {}) {
  const kept = new Map();
  let secrets = wifi ? ['wifi_ssid', 'wifi_password'] : [];
  let jobs = [];
  let count = 0;
  const missing = () => { throw new UserError('That isn’t in ESPHome any more. Go back and look again.'); };
  const get = (configuration) => kept.get(configuration) ?? missing();
  const begin = (name, title, b) => `esphome:\n  name: ${name}\n  friendly_name: ${title}\n\n${b.esphome.platform}:\n  board: ${b.id}\n\nlogger:\n\napi:\n  encryption:\n    key: "cHJldGVuZCBrZXkgZm9yIHRoZSBwcmV2aWV3IG9ubHk="\n\nota:\n  - platform: esphome\n\nwifi:\n  ssid: !secret wifi_ssid\n  password: !secret wifi_password\n  ap:\n    ssid: "${title} Fallback Hotspot"\n`;
  for (const d of devices) {
    const b = BOARDS.find((x) => x.id === d.boardId);
    const yaml = (d.parts ?? []).reduce((y, [c, f]) => insert(y, c, f), begin(d.name, d.title, b));
    kept.set(`${d.name}.yaml`, { name: d.name, title: d.title, boardId: b.id, yaml, on: d.runtime ? yaml : null, version: d.runtime ?? '' });
  }
  const view = ([configuration, d]) => ({
    name: d.name, friendly_name: d.title, configuration, load_error: '', board_id: d.boardId, target_platform: BOARDS.find((x) => x.id === d.boardId).esphome.platform, ip: d.version ? '192.168.1.90' : '', current_version: version,
    runtime_state: { state: d.version ? 'online' : 'unknown', deployed_version: d.version }, has_pending_changes: Boolean(d.version) && d.on !== d.yaml, update_available: Boolean(d.version) && d.version !== version,
  });
  const job = (configuration, job_type, depends_on = null) => { const j = { job_id: `job-${++count}`, configuration, job_type, depends_on, created_at: new Date(Date.now() + count).toISOString(), status: 'queued', progress: null, output: [], error: '', left: job_type === 'upload' ? 3000 : 8000 }; jobs.push(j); return j; };
  /** One job at a time, a bit further every time somebody looks. */
  let seen = Date.now();
  function goOn() {
    let time = (Date.now() - seen) * speed;
    seen = Date.now();
    for (const j of jobs) {
      if (!['queued', 'running'].includes(j.status) || time <= 0) continue;
      if (j.depends_on && jobs.find((x) => x.job_id === j.depends_on).status !== 'completed') { j.status = 'cancelled'; continue; }
      j.status = 'running';
      const whole = j.job_type === 'upload' ? 3000 : 8000;
      const used = Math.min(time, j.left);
      j.left -= used;
      time -= used;
      const n = Math.round((1 - j.left / whole) * 78);
      j.output = j.job_type === 'upload' ? ['INFO Connecting to 192.168.1.90 port 3232...', 'INFO Uploading firmware.bin'] : [`INFO ESPHome ${version}`, 'INFO Reading configuration...', 'INFO Generating C++ source...', `[${n}/78] Building src/main.cpp.o`];
      j.progress = j.job_type === 'upload' ? Math.round(n / 0.78) : null;
      if (j.left > 0) continue;
      j.status = 'completed';
      const d = kept.get(j.configuration);
      if (d && j.job_type === 'upload') { d.on = d.yaml; d.version = version; installed(d); }
      if (d) d.built = d.yaml;
    }
  }
  const over = (j) => !['queued', 'running'].includes(j.status);
  // Like the real one, it only gives the output of a job that's over when you ask for its log.
  const clean = (j) => ({ ...j, left: undefined, output: over(j) ? [] : j.output });
  const answers = {
    'devices/list': () => ({ configured: [...kept].map(view), importable: [] }),
    'devices/get_config': ({ configuration }) => get(configuration).yaml,
    'devices/create': ({ name, friendly_name: title, board_id, ssid }) => {
      const configuration = `${name}.yaml`;
      if (kept.has(configuration)) throw new UserError('ESPHome already has a device with that name.');
      if (ssid) secrets = ['wifi_ssid', 'wifi_password'];
      kept.set(configuration, { name, title, boardId: board_id, yaml: begin(name, title, BOARDS.find((b) => b.id === board_id)), on: null, version: '' });
      return { configuration };
    },
    'devices/update_config': ({ configuration, content, expected }) => {
      const d = get(configuration);
      if (expected !== undefined && expected !== d.yaml) throw new UserError('Someone else changed this in the meantime. Open it again to see the newest version.');
      d.yaml = content;
      d.title = /friendly_name: (.+)/.exec(content)?.[1] ?? d.title;
      return null;
    },
    'devices/add_component': ({ component_id: id, fields, yaml }) => {
      if (!id.startsWith('featured.')) return { yaml: insert(yaml, id, fields) };
      const [, b, part] = id.split('.');
      const f = BOARDS.find((x) => x.id === b).featured_components.find((x) => x.id === part);
      return { yaml: insert(yaml, f.component_id, Object.fromEntries(Object.entries(f.fields).map(([k, v]) => [k, v.value]))) };
    },
    'devices/edit_friendly_name': ({ configuration, new_friendly_name: title }) => { const d = get(configuration); d.yaml = d.yaml.replace(/friendly_name: .+/, `friendly_name: ${title}`); d.title = title; return null; },
    'devices/get_encryption_key': ({ configuration }) => ({ key: /key: "([^"]+)"/.exec(get(configuration).yaml)?.[1] ?? '' }),
    'devices/delete': ({ configuration }) => { get(configuration); kept.delete(configuration); jobs = jobs.filter((j) => j.configuration !== configuration); return null; },
    'boards/get_board': ({ board_id }) => BOARDS.find((b) => b.id === board_id) ?? null,
    'boards/get_boards': ({ query = '' }) => { const boards = BOARDS.filter((b) => query.toLowerCase().split(/\s+/).every((w) => `${b.name} ${b.manufacturer} ${b.id}`.toLowerCase().includes(w))); return { boards, total: boards.length }; },
    'editor/validate_yaml': ({ content }) => mistakes(content),
    'config/get_secrets': () => secrets,
    'config/set_wifi_credentials': () => { secrets = ['wifi_ssid', 'wifi_password']; return null; },
    'config/serial_ports': () => ports,
    'firmware/get_jobs': ({ configuration }) => { goOn(); return jobs.filter((j) => !configuration || j.configuration === configuration).map(clean); },
    'firmware/get_job': ({ job_id }) => { goOn(); return clean(jobs.find((j) => j.job_id === job_id) ?? missing()); },
    'firmware/compile': ({ configuration }) => { goOn(); get(configuration); return clean(job(configuration, 'compile')); },
    'firmware/install': ({ configuration }) => { goOn(); get(configuration); const j = job(configuration, 'compile'); job(configuration, 'upload', j.job_id); return clean(j); },
    'firmware/cancel': ({ job_id }) => { for (const j of jobs) if (j.job_id === job_id || j.depends_on === job_id) j.status = 'cancelled'; return null; },
    'firmware/get_binaries': ({ configuration }) => (get(configuration).built ? [{ type: 'factory', file: 'firmware.factory.bin' }, { type: 'ota', file: 'firmware.ota.bin' }] : []),
    'firmware/download_token': () => ({ token: 'pretend' }),
  };
  return {
    kept,
    call: async (command, args = {}) => { if (!answers[command]) throw new Error(`The pretend builder doesn't know ${command}`); return structuredClone(answers[command](args)); },
    log: async (id) => jobs.find((j) => j.job_id === id)?.output ?? [],
    about: async () => ({ given: true, url: '', state: 'ready', version }),
    download: async () => new Uint8Array([0xe9, 1, 2, 3]),
    reset() {},
  };
}
