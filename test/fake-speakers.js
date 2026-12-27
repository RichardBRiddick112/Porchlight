// Simulated speakers and media players, one per brand.
import { safeSite } from './fake-tvs.js';
import { site } from './fake-lights.js';

export async function linkplay({ secure = true } = {}) {
  const s = { vol: 30, mute: '0', mode: '10', status: 'play', got: [] };
  const hex = (t) => Buffer.from(t).toString('hex').toUpperCase();
  const device = await (secure ? safeSite : site)(({ path }) => {
    const command = path.replace('/httpapi.asp?command=', '');
    if (command === 'getStatusEx') return [200, { uuid: 'FF31F09E1A2B', DeviceName: 'Kitchen', project: 'WiiM_Amp', plm_support: String(2 | 4 | 1024) }];
    if (command === 'getPlayerStatusEx') return [200, { status: s.status, mode: s.mode, vol: String(s.vol), mute: s.mute, Title: hex('Blå &amp; gul'), Artist: hex('Unknown') }];
    if (command === 'getMetaInfo') return [200, 'unknown command'];
    s.got.push(command);
    const [, what, v] = command.split(':');
    if (what === 'vol') s.vol = Number(v);
    if (what === 'mute') s.mute = v;
    if (what === 'switchmode') s.mode = { HDMI: '49', wifi: '10' }[v];
    return [200, 'OK'];
  });
  return { ...device, state: s };
}

export async function soundtouch() {
  const s = { on: false, volume: 25, mute: false, source: 'AUX', keys: [], selected: '' };
  const device = await site(({ method, path, body }) => {
    if (path === '/info') return [200, '<?xml version="1.0"?><info deviceID="0C8A11"><name>Den &amp; bar</name><type>SoundTouch 20</type></info>'];
    if (path === '/sources') return [200, '<sources deviceID="0C8A11"><sourceItem source="AUX" sourceAccount="AUX" status="READY" isLocal="true">AUX IN</sourceItem><sourceItem source="BLUETOOTH" status="UNAVAILABLE">x</sourceItem><sourceItem source="SPOTIFY" status="READY">me</sourceItem></sources>'];
    if (path === '/now_playing') return [200, s.on ? `<nowPlaying deviceID="0C8A11" source="${s.source}" sourceAccount="AUX"><ContentItem source="AUX" sourceAccount="AUX"/><track>Song</track><artist>Band</artist><playStatus>PLAY_STATE</playStatus></nowPlaying>` : '<nowPlaying deviceID="0C8A11" source="STANDBY"><ContentItem source="STANDBY"/></nowPlaying>'];
    if (path === '/volume' && method === 'GET') return [200, `<volume><targetvolume>${s.volume}</targetvolume><actualvolume>${s.volume}</actualvolume><muteenabled>${s.mute}</muteenabled></volume>`];
    if (path === '/volume') s.volume = Number(/>(\d+)</.exec(body)[1]);
    if (path === '/key') { const [, how, key] = /state="(\w+)" sender="Gabbo">(\w+)</.exec(body); if (how === 'press') { s.keys.push(key); if (key === 'POWER') s.on = !s.on; if (key === 'MUTE') s.mute = !s.mute; } }
    if (path === '/select') s.selected = body;
    return [200, '<status>ok</status>'];
  });
  return { ...device, state: s };
}

export async function bluesound() {
  const s = { volume: 40, mute: 0, state: 'stream', url: '', got: [] };
  const device = await site(({ path }) => {
    if (path === '/SyncStatus') return [200, '<SyncStatus icon="/x.png" volume="40" modelName="NODE" name="Living &amp; dining" brand="Bluesound" mac="90:56:82:00:00:01" id="192.168.1.9:11000"></SyncStatus>'];
    if (path === '/Presets') return [200, '<presets><preset url="x" id="3" name="Jazz FM" image="/a.png"/></presets>'];
    if (path.startsWith('/RadioBrowse')) return [200, '<radiotime service="Capture"><item typeIndex="bluetooth-1" text="Bluetooth" URL="Capture:bluez:bluetooth" type="audio"/><item text="Optical Input" URL="Capture:hw:1,0/1" type="audio"/></radiotime>'];
    if (path === '/Status') return [200, `<status etag="1"><artist>Miles</artist><name>So What</name><title1>So What</title1><mute>${s.mute}</mute><state>${s.state}</state><streamUrl>${s.url}</streamUrl><volume>${s.volume}</volume><db>-30</db></status>`];
    s.got.push(path);
    const level = /level=(\d+)/.exec(path); if (level) s.volume = Number(level[1]);
    if (path.startsWith('/Play?url=')) s.url = path.slice(10);
    return [200, '<ok/>'];
  });
  return { ...device, state: s };
}

export async function kodi() {
  const s = { volume: 70, muted: false, speed: 1, playing: true, got: [] };
  const device = await site(({ body, headers }) => {
    if (headers.authorization !== `Basic ${Buffer.from('kodi:secret').toString('base64')}`) return [401, ''];
    const { method, params } = body;
    const say = (result) => [200, { id: 1, jsonrpc: '2.0', result }];
    switch (method) {
      case 'Application.GetProperties': return say({ name: 'Kodi', version: { major: 21 }, volume: s.volume, muted: s.muted });
      case 'XBMC.GetInfoLabels': return say({ 'System.FriendlyName': 'Kodi (den)', 'Network.MacAddress': 'b8:27:eb:00:00:01' });
      case 'Favourites.GetFavourites': return say({ favourites: [{ title: 'Home video', type: 'media', path: '/v/1.mkv' }, { title: 'Movies', type: 'window', window: 'videos', windowparameter: 'videodb://movies' }] });
      case 'Player.GetActivePlayers': return say(s.playing ? [{ playerid: 1, type: 'video' }] : []);
      case 'Player.GetProperties': return say({ speed: s.speed });
      case 'Player.GetItem': return say({ item: { title: 'Pilot', showtitle: 'Lost', season: 1, episode: 1, artist: [] } });
      case 'Player.PlayPause': s.speed = params.play ? 1 : 0; break;
      case 'Application.SetVolume': s.volume = params.volume; break;
      default:
    }
    s.got.push([method, params]);
    return say('OK');
  });
  return { ...device, state: s };
}

export async function radio() {
  const s = { 'sys.power': 0, 'sys.audio.volume': 8, 'sys.audio.mute': 0, 'sys.mode': 0, 'play.status': 2, got: [] };
  const wrap = (kind, v) => `<fsapiResponse><status>FS_OK</status><value><${kind}>${v}</${kind}></value></fsapiResponse>`;
  const fields = (o) => Object.entries(o).map(([k, v]) => `<field name="${k}"><c8_array>${v}</c8_array></field>`).join('');
  const device = await site(({ path, headers }) => {
    if (path === '/device') return [200, `<netRemote><friendlyName>Kitchen radio</friendlyName><webfsapi>http://${headers.host}/fsapi</webfsapi></netRemote>`];
    const u = new URL(path, 'http://x');
    if (u.searchParams.get('pin') !== '1234') return [403, ''];
    const [, , what, full, from] = u.pathname.split('/');
    const name = full.replace('netRemote.', '');
    if (what === 'LIST_GET_NEXT') {
      const items = name === 'sys.caps.validModes' ? [{ id: 'IR', selectable: 1, label: 'Internet radio' }, { id: 'DAB', selectable: 1, label: 'DAB' }] : s['nav.state'] ? [{ name: 'Radio One' }] : null;
      return [200, items && from === '-1' ? `<fsapiResponse><status>FS_OK</status>${items.map((o, i) => `<item key="${i}">${fields(o)}</item>`).join('')}<listend/></fsapiResponse>` : '<fsapiResponse><status>FS_NODE_BLOCKED</status></fsapiResponse>'];
    }
    if (what === 'SET') { s[name] = Number(u.searchParams.get('value')); s.got.push([name, s[name]]); return [200, '<fsapiResponse><status>FS_OK</status></fsapiResponse>']; }
    const texts = { 'sys.info.friendlyName': 'Kitchen radio', 'sys.info.radioId': '002261AA', 'play.info.name': 'BBC &amp; more', 'play.info.text': 'News' };
    if (texts[name]) return [200, wrap('c8_array', texts[name])];
    return [200, wrap('u8', name === 'sys.caps.volumeSteps' ? 33 : s[name])];
  });
  return { ...device, state: s };
}
