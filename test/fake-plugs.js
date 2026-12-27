// Simulated plugs and relays, one per brand.
import { createHash } from 'node:crypto';
import { site } from './fake-lights.js';

export async function sonoff({ outlets = 0, dimmer = false } = {}) {
  const s = { on: Array(outlets || 1).fill('off'), brightness: 60, got: [] };
  const device = await site(({ path, body }) => {
    const say = (data) => [200, { seq: 1, error: 0, data }];
    const { data } = body;
    if (path === '/zeroconf/info') return say({ deviceid: '10000abcde', ...(outlets ? { switches: s.on.map((o, i) => ({ outlet: i, switch: o })) } : { switch: s.on[0], ...(dimmer ? { brightness: s.brightness } : {}) }) });
    s.got.push([path.split('/').at(-1), data]);
    if (data.switches) for (const o of data.switches) s.on[o.outlet] = o.switch; else s.on[0] = data.switch;
    if (data.brightness) s.brightness = data.brightness;
    return say({});
  });
  return { ...device, state: s };
}

export async function wemo({ dimmer = false } = {}) {
  const s = { on: '8', brightness: 45, got: [] };
  const device = await site(({ path, body, headers }) => {
    if (path === '/setup.xml') return [200, `<?xml version="1.0"?><root xmlns="urn:Belkin:device-1-0"><device><deviceType>urn:Belkin:device:${dimmer ? 'dimmer' : 'controllee'}:1</deviceType><friendlyName>Hall &amp; stairs</friendlyName><manufacturer>Belkin International Inc.</manufacturer><modelName>${dimmer ? 'Dimmer' : 'Socket'}</modelName><serialNumber>22A1</serialNumber></device></root>`];
    if (/#SetBinaryState/.test(headers.soapaction)) { s.on = /<BinaryState>(\d)/.exec(body)[1]; s.brightness = Number(/<brightness>(\d+)/.exec(body)?.[1] ?? s.brightness); s.got.push(s.on); }
    return [200, `<s:Envelope><s:Body><u:GetBinaryStateResponse><BinaryState>${s.on}</BinaryState>${dimmer ? `<brightness>${s.brightness}</brightness>` : ''}</u:GetBinaryStateResponse></s:Body></s:Envelope>`];
  });
  return { ...device, state: s };
}

export async function mystrom({ token = '' } = {}) {
  const s = { relay: false };
  const device = await site(({ path, headers }) => {
    if (token && headers.token !== token) return [401, ''];
    if (path === '/report') return [200, { power: 12.34, relay: s.relay, temperature: 21.17 }];
    if (path === '/api/v1/info') return [200, { mac: '64002D000001', name: 'Lamp', type: 'WS2' }];
    s.relay = path.endsWith('state=1');
    return [200, ''];
  });
  return { ...device, state: s };
}

const md5 = (t) => createHash('md5').update(t).digest('hex');
export async function meross({ key = 'k3y', type = 'mss425f' } = {}) {
  const s = { toggles: { mss425f: [0, 1, 2, 3], msl120: [0], msg100: [0] }[type].map((channel) => ({ channel, onoff: 0 })), light: { channel: 0, capacity: 6, luminance: 50, temperature: 100, rgb: 255 }, open: 0, got: [] };
  const device = await site(({ body }) => {
    const { header, payload } = body;
    const say = (more, method = `${header.method}ACK`) => [200, { header: { ...header, method }, payload: more }];
    if (header.sign !== md5(`${header.messageId}${key}${header.timestamp}`)) return say({ error: { code: 5001 } }, 'ERROR');
    if (header.namespace === 'Appliance.System.All') return say({ all: { system: { hardware: { type, uuid: 'u-1' } }, digest: { ...(type === 'msg100' ? { garageDoor: [{ channel: 0, open: s.open }] } : {}), togglex: s.toggles, ...(type === 'msl120' ? { light: s.light } : {}) } } });
    if (header.namespace === 'Appliance.System.Ability') return say({ ability: type === 'msl120' ? { 'Appliance.Control.Light': { capacity: 7 } } : {} });
    s.got.push(payload);
    if (payload.togglex) s.toggles.find((t) => t.channel === payload.togglex.channel).onoff = payload.togglex.onoff;
    if (payload.light) Object.assign(s.light, payload.light);
    if (payload.state) s.open = payload.state.open;
    return say({});
  });
  return { ...device, state: s };
}
/** Meross's own computers: gives the key, after sending someone to the right part of the world. */
export function merossAccount(url, json) {
  const params = JSON.parse(Buffer.from(json.params, 'base64').toString());
  if (json.sign !== md5(`23x17ahWarFH6w29${json.timestamp}${json.nonce}${json.params}`)) return { apiStatus: 5000 };
  if (url.includes('logout')) return { apiStatus: 0, data: {} };
  if (url.includes('-us.')) return { apiStatus: 1030, data: { domain: 'https://iotx-eu.meross.com' } };
  if (params.password !== md5('right')) return { apiStatus: 1004, data: {} };
  return params.mfaCode ? { apiStatus: 0, data: { key: 'k3y', token: 't' } } : { apiStatus: 1033 };
}
