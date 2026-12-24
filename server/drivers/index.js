import appletv from './appletv.js';
import bond from './bond.js';
import cast from './cast.js';
import demo from './demo.js';
import denon from './denon.js';
import hue from './hue.js';
import lg from './lg.js';
import onkyo from './onkyo.js';
import roku from './roku.js';
import samsung from './samsung.js';
import shelly from './shelly.js';
import sonos from './sonos.js';
import tasmota from './tasmota.js';
import tplink from './tplink.js';
import wled from './wled.js';
import yamaha from './yamaha.js';
import zigbee from './zigbee.js';

export const drivers = Object.fromEntries([hue, wled, tplink, shelly, tasmota, bond, roku, lg, samsung, appletv, denon, yamaha, onkyo, sonos, cast, zigbee, demo].map((d) => [d.type, d]));
