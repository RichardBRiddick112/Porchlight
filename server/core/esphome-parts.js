// What people can connect to a board, in their words, and which pieces of ESPHome that takes.
import { UserError } from './errors.js';

/** `pins` are the wires it needs. `pwm` needs a pin that can dim, and `out` one that can switch something. */
export const PARTS = [
  { id: 'relay', name: 'A relay', does: 'Switches something on and off', called: 'Relay', pins: ['out'], reversible: true },
  { id: 'press', name: 'A relay that acts like a button', does: 'Closes for half a second, for a garage door or a gate', called: 'Door button', pins: ['out'], reversible: true },
  { id: 'dimmer', name: 'A light that can dim', does: 'An LED strip of one color, on a dimmer or a transistor', called: 'Light', pins: ['pwm'] },
  { id: 'strip', name: 'A color LED strip', does: 'Lights with a data wire, such as WS2812B', called: 'LED strip', pins: ['out'], count: true, only: ['esp32', 'esp8266'] },
  { id: 'fan', name: 'A fan with speeds', does: 'Such as a 4-wire computer fan', called: 'Fan', pins: ['pwm'] },
  { id: 'door', name: 'A door or window contact', does: 'Between the pin and G (ground)', called: 'Door', pins: ['in'], reversible: true },
  { id: 'motion', name: 'A motion sensor', does: 'Such as an HC-SR501', called: 'Movement', pins: ['in'] },
  { id: 'leak', name: 'A water sensor', does: 'Two contacts that touch when it’s wet', called: 'Water', pins: ['in'], reversible: true },
  { id: 'climate', name: 'Temperature and humidity', does: 'A DHT22 or AM2302 sensor', called: 'Temperature', pins: ['out'] },
  { id: 'probe', name: 'A temperature probe', does: 'A DS18B20 sensor', called: 'Temperature', pins: ['out'] },
];
const PWM = { esp8266: 'esp8266_pwm', esp32: 'ledc', rp2: 'rp2040_pwm', rp2040: 'rp2040_pwm' };
const slug = (t) => t.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');

/** The name a device has on the network: letters, numbers and dashes. */
export const nodeName = (title) => slug(title).replace(/_/g, '-').slice(0, 24).replace(/-+$/, '');

/** Whether a pin can be used for this. Pins that matter while a board starts are possible, but only as a last choice. */
export const fits = (pin, need) => pin.free && (need !== 'pwm' || pin.pwm) && (need === 'in' || !pin.inputOnly);

/** @returns [component, fields][] in the order to add them */
export function piecesOf(part, platform) {
  const spec = PARTS.find((p) => p.id === part?.kind);
  if (!spec || (spec.only && !spec.only.includes(platform))) throw new UserError('Please choose what’s connected to the board.');
  const name = String(part.name ?? '').trim().slice(0, 40);
  if (!name) throw new UserError('Please give every part a name.');
  const number = Number(part.pin);
  if (part.pin === '' || part.pin == null || !Number.isInteger(number) || number < 0 || number > 60) throw new UserError(`Choose which pin “${name}” is connected to.`);
  const id = slug(name) || `pin_${number}`;
  const out = `${/^\d/.test(id) ? 'p_' : ''}${id}_out`;
  const reversed = spec.reversible && Boolean(part.reversed);
  const pin = reversed ? { number, inverted: true } : number;
  const pulled = (inverted) => ({ number, ...(inverted && { inverted: true }), mode: { input: true, pullup: true } });
  const pwm = [`output.${PWM[platform] ?? 'libretiny_pwm'}`, { id: out, pin: number }];
  switch (spec.id) {
    case 'relay': return [['switch.gpio', { name, pin }]];
    case 'press': return [['output.gpio', { id: out, pin }], ['button.output', { name, output: out, duration: '500ms' }]];
    case 'dimmer': return [pwm, ['light.monochromatic', { name, output: out }]];
    case 'fan': return [pwm, ['fan.speed', { name, output: out }]];
    case 'strip': {
      const count = Number(part.count);
      if (!Number.isInteger(count) || count < 1 || count > 1000) throw new UserError(`How many lights does “${name}” have? Type a number from 1 to 1000.`);
      return [platform === 'esp32' ? ['light.esp32_rmt_led_strip', { name, pin: number, num_leds: count, chipset: 'WS2812', rgb_order: 'GRB' }] : ['light.neopixelbus', { name, pin: number, num_leds: count, type: 'GRB', variant: 'WS2812' }]];
    }
    // Closed, it connects the pin to ground, and ESPHome calls that off: nothing is open.
    case 'door': return [['binary_sensor.gpio', { name, device_class: 'door', pin: pulled(reversed) }]];
    case 'motion': return [['binary_sensor.gpio', { name, device_class: 'motion', pin: number }]];
    case 'leak': return [['binary_sensor.gpio', { name, device_class: 'moisture', pin: pulled(!reversed) }]];
    case 'climate': return [['sensor.dht', { pin: number, model: 'DHT22', temperature: { name }, humidity: { name: `${name} humidity` } }]];
    case 'probe': return [['one_wire.gpio', { id: out.replace(/_out$/, '_wire'), pin: number }], ['sensor.dallas_temp', { one_wire_id: out.replace(/_out$/, '_wire'), name }]];
    default: return [];
  }
}
