// Music services the way Sonos speakers use them. The speaker has the list of services, and each has its own address on the
// internet that answers the same questions. Someone signs in on the service's own page, which gives a token for this home.
import { UserError } from '../core/errors.js';
import { escapeXml, isPrivate, xmlValue } from './net.js';

const NS = 'http://www.sonos.com/Services/1.1';
const LINK_FOR = 7 * 60_000; // how long a sign-in page works
const MOST = 4_000_000;
// These only accept Sonos's own app, or need a name and password that the speakers no longer pass on.
const CLOSED = new Set(['9', '12', '201', '203', '204']);
const NAMES = { artists: 'Artists', albums: 'Albums', tracks: 'Songs', playlists: 'Playlists', stations: 'Stations', genres: 'Genres', podcasts: 'Podcasts', shows: 'Shows', hosts: 'Hosts', tags: 'Tags', people: 'People', composers: 'Composers' };
const TUNEIN = [['search:station', 'Stations'], ['search:show', 'Shows'], ['search:host', 'Hosts']].map(([id, name]) => ({ id, name }));
const FILES = { 'audio/mp4': '.mp4', 'audio/aac': '.mp4', 'audio/flac': '.flac', 'audio/x-flac': '.flac', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3' };

const loose = () => process.env.PORCHLIGHT_ALLOW_LOOPBACK === '1';
/** Services are on the internet, over a safe connection. Anything else isn't asked. */
function safe(address) {
  const u = URL.parse(address ?? '');
  if (!u || (u.protocol !== 'https:' && !loose()) || (isPrivate(u.hostname) && !loose())) return null;
  return u.href;
}
async function get(url, options = {}) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(12_000), ...options });
  const text = await res.text();
  if (text.length > MOST) throw new Error('Response too large');
  return { ok: res.ok, text };
}
const plain = (xml) => xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, t) => escapeXml(t)).replace(/<(\/?)[\w-]+:/g, '<$1');
const attr = (tag, name) => xmlValue(`<v>${new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? ''}</v>`, 'v') ?? '';

/** The services in the speaker's list that can be used from here. */
export function readServices(xml) {
  return [...xml.matchAll(/<Service\s[^>]*>[\s\S]*?<\/Service>/g)].map(([s]) => {
    const tag = /^<Service\s[^>]*>/.exec(s)[0];
    const uriOf = (name) => attr(new RegExp(`<${name}\\s[^>]*>`).exec(s)?.[0] ?? '', 'Uri');
    return { id: attr(tag, 'Id'), name: attr(tag, 'Name'), url: safe(attr(tag, 'SecureUri')), auth: attr(/<Policy\s[^>]*>/.exec(s)?.[0] ?? '', 'Auth'), map: safe(uriOf('PresentationMap')), manifest: safe(uriOf('Manifest')) };
  }).filter((s) => /^\d+$/.test(s.id) && s.name && s.url && ['Anonymous', 'AppLink', 'DeviceLink'].includes(s.auth) && !CLOSED.has(s.id));
}

/** @param home.id and home.device tell the service which home and speaker this is
 *  @param home.token gives { token, key } for a service, and home.save remembers or forgets one */
export function serviceClient(s, home) {
  const fault = (xml) => {
    const code = `${xmlValue(xml, 'faultcode') ?? ''} ${xmlValue(xml, 'faultstring') ?? ''}`;
    return Object.assign(new Error(`${s.name}: ${code.trim().slice(0, 200) || 'no answer'}`), { service: true, code, xml });
  };
  const call = async (action, args, again = true) => {
    const has = home.token(s.id);
    const login = s.auth === 'Anonymous' || !has ? '' : `<loginToken><token>${escapeXml(has.token)}</token><key>${escapeXml(has.key)}</key><householdId>${escapeXml(home.id)}</householdId></loginToken>`;
    const body = `<?xml version="1.0" encoding="utf-8"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Header><credentials xmlns="${NS}"><deviceId>${escapeXml(home.device)}</deviceId><deviceProvider>Sonos</deviceProvider>${login}</credentials></s:Header><s:Body><${action} xmlns="${NS}">${Object.entries(args).map(([k, v]) => `<${k}>${escapeXml(v)}</${k}>`).join('')}</${action}></s:Body></s:Envelope>`;
    const { ok, text } = await get(s.url, { method: 'POST', body, headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"${NS}#${action}"`, 'User-Agent': 'Linux UPnP/1.0 Sonos/80.1 (Porchlight)', 'Accept-Language': 'en-US' } });
    const xml = plain(text);
    if (ok && !/<Fault[\s>]/.test(xml)) return xml;
    const e = fault(xml);
    if (/tokenRefreshRequired/i.test(e.code) && again) {
      const [token, key] = [xmlValue(xml, 'authToken'), xmlValue(xml, 'privateKey')];
      if (token) { home.save(s, { token, key: key ?? '' }); return call(action, args, false); }
    }
    if (/AuthTokenExpired|LoginInvalid|LoginUnauthorized|LoginUnsupported|SessionIdInvalid|tokenRefreshRequired/i.test(e.code)) e.signIn = true;
    throw e;
  };
  let link = null;
  let kinds = null;
  return {
    call,
    ready: () => s.auth === 'Anonymous' || Boolean(home.token(s.id)),
    /** The page to sign in on. Once someone has, it gives null and the service can be used. */
    async signIn() {
      if (link && Date.now() - link.at < LINK_FOR) {
        try {
          const xml = await call('getDeviceAuthToken', { householdId: home.id, linkCode: link.code, linkDeviceId: link.device });
          const token = xmlValue(xml, 'authToken');
          if (!token) throw new Error('No token');
          home.save(s, { token, key: xmlValue(xml, 'privateKey') ?? '' });
          link = null;
          return null;
        } catch (e) {
          if (/NOT_LINKED_RETRY/i.test(e.code ?? '')) return link.page;
          link = null;
          if (e.service) throw new UserError(`${s.name} didn’t accept the sign-in. Go back and try once more.`);
          throw e;
        }
      }
      const xml = await call(s.auth === 'AppLink' ? 'getAppLink' : 'getDeviceLinkCode', { householdId: home.id }).catch((e) => { if (e.service) return ''; throw e; });
      const [url, code] = [safe(xmlValue(xml, 'regUrl')), xmlValue(xml, 'linkCode')];
      if (!url || !code) throw new UserError(`${s.name} doesn’t let other apps sign in. Add its stations and playlists to your Favorites in the Sonos app instead.`);
      link = { at: Date.now(), code, device: xmlValue(xml, 'linkDeviceId') || home.device, page: { url, code: xmlValue(xml, 'showLinkCode') === 'true' ? code : '' } };
      return link.page;
    },
    async searchBy() {
      if (kinds) return kinds;
      if (s.id === '254') return TUNEIN;
      try {
        const map = s.map ?? (s.manifest && safe(JSON.parse((await get(s.manifest)).text).presentationMap?.uri));
        const { text } = map ? await get(map) : { text: '' };
        const found = [...text.matchAll(/<(Category|CustomCategory)\s[^>]*>/g)].map(([tag, type]) => {
          const id = attr(tag, 'id') || attr(tag, 'stringId');
          return { id: attr(tag, 'mappedId') || id, name: NAMES[id.toLowerCase()] ?? (type === 'CustomCategory' && /^[A-Z][\w ]{2,20}$/.test(id) ? id : '') };
        }).filter((k) => k.id && k.name);
        kinds = found.filter((k, i) => found.findIndex((x) => x.name === k.name) === i);
      } catch { return []; } // then there's nothing to search by this time
      return kinds;
    },
  };
}

const KINDS = { track: 'song', stream: 'station', program: 'station', album: 'album', artist: 'artist', playlist: 'playlist', trackList: 'playlist', artistTrackList: 'playlist' };
/** What a service listed, in its own order. */
export function readMedia(xml) {
  const total = Number(xmlValue(xml.replace(/<(mediaCollection|mediaMetadata)[\s>][\s\S]*<\/\1>/g, ''), 'total'));
  const items = [...xml.matchAll(/<(mediaCollection|mediaMetadata)[\s>][\s\S]*?<\/\1>/g)].map(([x, tag]) => {
    const type = xmlValue(x, 'itemType') ?? '';
    const kind = KINDS[type] ?? 'folder';
    const single = kind === 'song' || kind === 'station';
    const can = xmlValue(x, 'canPlay');
    const open = tag === 'mediaCollection' && !single && xmlValue(x, 'canEnumerate') !== 'false';
    return { id: xmlValue(x, 'id') ?? '', type, kind, name: xmlValue(x, 'title') ?? '', about: xmlValue(x, 'artist') ?? '', mime: xmlValue(x, 'mimeType') ?? '', open, play: single ? can !== 'false' : can === 'true' };
  }).filter((x) => x.id && x.name);
  return { items, total: Number.isFinite(total) ? total : items.length };
}

/** What a speaker needs to play something from a service.
 *  @param account the number the speaker gave the service, if it's known */
export function playable({ id, type, name, mime }, { id: sid, auth }, account) {
  const about = Number(sid) * 256 + 7;
  const enc = encodeURIComponent(id).toLowerCase() === id.toLowerCase() ? id : encodeURIComponent(id).replace(/%[0-9A-F]{2}/g, (c) => c.toLowerCase());
  const tail = (flags) => `?sid=${sid}&flags=${flags}${account ? `&sn=${account}` : ''}`;
  const [uri, item, kind] = {
    track: [`x-sonos-http:${enc}${FILES[mime] ?? '.mp4'}${tail(8224)}`, `10032020${enc}`, 'item.audioItem.musicTrack'],
    stream: [`x-sonosapi-stream:${enc}${tail(8224)}`, `10092020${enc}`, 'item.audioItem.audioBroadcast'],
    program: [`x-sonosapi-radio:${enc}${tail(8300)}`, `100c206c${enc}`, 'item.audioItem.audioBroadcast.#station'],
    album: [`x-rincon-cpcontainer:1004206c${enc}${tail(8300)}`, `1004206c${enc}`, 'container.album.musicAlbum'],
  }[type] ?? [`x-rincon-cpcontainer:1006206c${enc}${tail(8300)}`, `1006206c${enc}`, 'container.playlistContainer'];
  const data = `<DIDL-Lite xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/" xmlns:r="urn:schemas-rinconnetworks-com:metadata-1-0/" xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/"><item id="${escapeXml(item)}" parentID="-1" restricted="true"><dc:title>${escapeXml(name)}</dc:title><upnp:class>object.${kind}</upnp:class><desc id="cdudn" nameSpace="urn:schemas-rinconnetworks-com:metadata-1-0/">SA_RINCON${about}_${auth === 'Anonymous' ? '' : `X_#Svc${about}-0-Token`}</desc></item></DIDL-Lite>`;
  return { uri, about: data };
}
