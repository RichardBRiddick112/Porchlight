// Simulated blinds and garage door openers.
import { createCipheriv } from 'node:crypto';
import { lock, secrets, unlock } from '../integrations/gogogate.js';
import { site, udp } from './fake-lights.js';
import { safeSite } from './fake-tvs.js';

export async function motionblinds() {
  const s = { a: { currentPosition: 30 }, b: { currentPosition_T: 0, currentPosition_B: 100 }, got: [] };
  const token = 'ABCDEF1234567890';
  const c = createCipheriv('aes-128-ecb', '12ab345c-d67e-8f', null).setAutoPadding(false);
  const pass = Buffer.concat([c.update(token), c.final()]).toString('hex').toUpperCase();
  const device = await udp((raw) => {
    const m = JSON.parse(raw);
    if (m.msgType === 'GetDeviceList') return JSON.stringify({ msgType: 'GetDeviceListAck', mac: 'bridge', token, data: [{ mac: 'bridge', deviceType: '02000001' }, { mac: 'a', deviceType: '10000000' }, { mac: 'b', deviceType: '10000001' }] });
    if (m.msgType === 'ReadDevice') return JSON.stringify({ msgType: 'ReadDeviceAck', mac: m.mac, data: s[m.mac] });
    if (m.AccessToken !== pass) return JSON.stringify({ msgType: 'WriteDeviceAck', mac: m.mac, actionResult: 'AccessToken error' });
    s.got.push([m.mac, m.data]);
    return JSON.stringify({ msgType: 'WriteDeviceAck', mac: m.mac, data: s[m.mac] });
  });
  return { ...device, state: s };
}

const b64 = (t) => Buffer.from(t).toString('base64');
export async function powerview({ generation = 2 } = {}) {
  const s = { got: [] };
  const shades = [[11, 6, 'Kitchen', { primary: 50 }], [12, 8, 'Study', { primary: 20, secondary: 30 }], [13, 23, 'Den', { tilt: 100 }]];
  const device = await site(({ method, path, body }) => {
    if (method === 'PUT') { s.got.push([path, body]); return [200, {}]; }
    if (generation === 3) {
      if (path === '/gateway') return [200, { config: { serialNumber: 'G3' } }];
      if (path === '/home/rooms') return [200, [{ id: 1, ptName: 'Upstairs' }]];
      if (path === '/home/shades') return [200, shades.map(([id, type, ptName, at]) => ({ id, type, ptName, roomId: 1, positions: { primary: (at.primary ?? 0) / 100, secondary: (at.secondary ?? 0) / 100, tilt: (at.tilt ?? 0) / 100 } }))];
      return [404, ''];
    }
    if (path === '/api/userdata') return [200, { userData: { serialNumber: 'G2', hubName: b64('Our hub') } }];
    if (path === '/api/rooms') return [200, { roomData: [{ id: 1, name: b64('Upstairs') }] }];
    if (path === '/api/shades') return [200, { shadeData: shades.map(([id, type, name, at]) => ({ id, type, name: b64(name), roomId: 1, positions: Object.fromEntries(Object.entries(at).flatMap(([k, v], i) => [[`posKind${i + 1}`, { primary: 1, secondary: 2, tilt: 3 }[k]], [`position${i + 1}`, Math.floor(v * 655.35)]])) })) }];
    return [404, ''];
  });
  return { ...device, state: s };
}

export async function somfy() {
  const s = { got: [], closure: 40 };
  const commands = (...names) => names.map((commandName) => ({ commandName, nparams: 0 }));
  const device = await safeSite(({ path, body, headers }) => {
    if (headers.authorization !== 'Bearer good') return [401, {}];
    const at = path.replace('/enduser-mobile-web/1/enduserAPI/', '');
    if (at === 'setup/gateways') return [200, [{ gatewayId: '1234-5678' }]];
    if (at === 'exec/apply') { const [a] = body.actions; s.got.push([a.deviceURL, a.commands[0].name, a.commands[0].parameters]); return [200, { execId: 'x' }]; }
    return [200, [
      { deviceURL: 'io://1/1', label: 'Bedroom shutter', available: true, definition: { uiClass: 'RollerShutter', commands: commands('open', 'close', 'stop', 'setClosure') }, states: [{ name: 'core:ClosureState', value: s.closure }] },
      { deviceURL: 'rts://1/2', label: 'Old blind', available: true, definition: { uiClass: 'VenetianBlind', commands: commands('open', 'close', 'stop') }, states: [] },
      { deviceURL: 'io://1/3', label: 'Garage', available: true, definition: { uiClass: 'GarageDoor', commands: commands('open', 'close', 'stop') }, states: [{ name: 'core:OpenClosedUnknownState', value: 'closed' }] },
      { deviceURL: 'io://1/4', label: 'Awning', available: true, definition: { uiClass: 'Awning', commands: commands('deploy', 'undeploy', 'stop', 'setDeployment') }, states: [{ name: 'core:DeploymentState', value: 75 }] },
      { deviceURL: 'internal://1/5', label: 'Box', definition: { uiClass: 'ProtocolGateway' } },
    ]];
  });
  return { ...device, state: s };
}

export async function opengarage() {
  const s = { door: 0, light: 0, got: [] };
  const device = await site(({ path }) => {
    if (path === '/jc') return [200, { mac: 'AA', name: 'Main garage', door: s.door, light: s.light }];
    const q = new URLSearchParams(path.split('?')[1]);
    if (q.get('dkey') !== 'open sesame') return [200, { result: 2 }];
    const what = [...q.keys()].find((k) => !['dkey', 'check'].includes(k));
    if (what) s.got.push(what);
    if (what === 'open') s.door = 1;
    if (what === 'close') s.door = 0;
    if (what === 'light') s.light = 1 - s.light;
    return [200, { result: 1 }];
  });
  return { ...device, state: s };
}

export async function tailwind() {
  const s = { got: [], door1: { index: 0, status: 'close', lockup: false, disabled: false }, door2: { index: 1, status: 'open', lockup: true, disabled: false }, door3: { index: 2, status: 'close', lockup: false, disabled: true } };
  const device = await site(({ body, headers }) => {
    if (headers.token !== '123456') return [200, { result: 'Fail', info: 'token fail' }];
    if (body.data.name === 'dev_st') { const { got, ...data } = s; return [200, { result: 'OK', dev_id: '_3c_e9', data }]; }
    s.got.push(body.data.value);
    return [200, { result: 'OK' }];
  });
  return { ...device, state: s };
}

export async function gogogate({ model = 'ismartgate' } = {}) {
  const s = { open: false, got: [] };
  const { key } = secrets({ model, user: 'admin', password: 'pw' });
  const device = await site(({ path }) => {
    const q = new URLSearchParams(path.slice(path.indexOf('?')).replaceAll('+', '%2B'));
    let said;
    try { said = JSON.parse(unlock(key, q.get('data'))); } catch { return [200, '<response><error><errorcode>11</errorcode><errormsg>wrong</errormsg></error></response>']; }
    if (said[2] === 'activate') { s.got.push(said.slice(3)); s.open = !s.open; return [200, lock(key, '<response><result>OK</result></response>')]; }
    const door = (n, more) => `<door${n}><enabled>yes</enabled><apicode>c${n}</apicode><permission>yes</permission>${more}</door${n}>`;
    return [200, lock(key, `<response><user>admin</user><ismartgatename>Home</ismartgatename><remoteaccess>abc.my-gate</remoteaccess>${door(1, `<name>Left</name><gate>no</gate><status>${s.open ? 'opened' : 'closed'}</status><sensor>yes</sensor>`)}${door(2, '<name>Gate</name><gate>yes</gate><status>closed</status><sensor>no</sensor>')}<door3><enabled>no</enabled></door3></response>`)];
  });
  return { ...device, state: s };
}
