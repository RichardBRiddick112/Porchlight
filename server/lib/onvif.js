// Speaks ONVIF, the language most brands of network cameras have in common: SOAP messages, signed with a name and password.
import { createHash, randomBytes } from 'node:crypto';
import { digestAnswer } from './digest.js';
import { escapeXml, request, unescapeXml } from './net.js';

const problem = (code, message) => Object.assign(new Error(message), { code });

/** Every element with this name, whatever its prefix: [{ attrs, inner }]. Enough for the documents cameras send. */
export function elements(xml, name) {
  return [...String(xml ?? '').matchAll(new RegExp(`<(?:[\\w.-]+:)?${name}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</(?:[\\w.-]+:)?${name}\\s*>)`, 'g'))].map((m) => ({ attrs: m[1] ?? '', inner: m[2] ?? '' }));
}
export const element = (xml, name) => elements(xml, name)[0]?.inner;
export const value = (xml, name) => { const v = element(xml, name); return v === undefined ? undefined : unescapeXml(v.trim()); };
export const attr = (attrs, name) => { const m = new RegExp(`(?:^|\\s)${name}=(?:"([^"]*)"|'([^']*)')`).exec(attrs); return m ? unescapeXml(m[1] ?? m[2]) : undefined; };

/** @param {{ host: string, port: number, user?: string, password?: string }} camera */
export function onvif({ host, port, user = '', password = '' }) {
  let skew = 0; // the camera only takes messages that are signed with about its own time

  /** Cameras may name themselves by an address that can't be reached from here, so only the rest of it is used. */
  const near = (address) => {
    const u = new URL(unescapeXml(address.trim()));
    return `http://${host}:${u.hostname === host ? u.port || 80 : port}${u.pathname}${u.search}`;
  };
  const signature = () => {
    const nonce = randomBytes(16);
    const created = new Date(Date.now() + skew).toISOString().replace(/\.\d+/, '');
    const digest = createHash('sha1').update(nonce).update(created).update(password).digest('base64');
    const ns = 'http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss';
    return `<wsse:Security s:mustUnderstand="1" xmlns:wsse="${ns}-wssecurity-secext-1.0.xsd" xmlns:wsu="${ns}-wssecurity-utility-1.0.xsd"><wsse:UsernameToken><wsse:Username>${escapeXml(user)}</wsse:Username><wsse:Password Type="${ns}-username-token-profile-1.0#PasswordDigest">${digest}</wsse:Password><wsse:Nonce EncodingType="${ns}-soap-message-security-1.0#Base64Binary">${nonce.toString('base64')}</wsse:Nonce><wsu:Created>${created}</wsu:Created></wsse:UsernameToken></wsse:Security>`;
  };

  async function call(url, body, { signed = true, header = '', action = '', timeout = 6000 } = {}) {
    const text = `<?xml version="1.0" encoding="UTF-8"?><s:Envelope xmlns:s="http://www.w3.org/2003/05/soap-envelope" xmlns:wsa="http://www.w3.org/2005/08/addressing"><s:Header>${signed ? signature() : ''}${action && `<wsa:Action s:mustUnderstand="1">${action}</wsa:Action>`}${header}</s:Header><s:Body>${body}</s:Body></s:Envelope>`;
    const send = (auth) => request(url, { method: 'POST', body: text, timeout, raw: true, headers: { 'Content-Type': `application/soap+xml; charset=utf-8${action && `; action="${action}"`}`, ...(auth && { Authorization: auth }) } });
    let r = await send();
    if (r.status === 401 && signed) {
      const { pathname, search } = new URL(url);
      const auth = digestAnswer(r.headers['www-authenticate'], { method: 'POST', uri: pathname + search, user, password });
      if (auth) r = await send(auth);
    }
    const answer = r.body.toString('utf8');
    const fault = element(answer, 'Fault');
    if (r.status === 401 || /NotAuthorized|not authorized|FailedAuthentication|InvalidSecurity/i.test(fault ?? '')) throw problem('password', 'The camera refused the name or password');
    if (fault !== undefined || r.status < 200 || r.status >= 300) throw Object.assign(problem('fault', `The camera answered with ${r.status}: ${value(fault, 'Text') ?? value(fault, 'faultstring') ?? ''}`), { status: r.status });
    return element(answer, 'Body') ?? '';
  }

  const device = `http://${host}:${port}/onvif/device_service`;
  return {
    call, near,
    device: (body, options) => call(device, body, options),
    /** Anyone may ask for the time, so this also tells whether it's an ONVIF camera at all. */
    async time() {
      const answer = await call(device, '<GetSystemDateAndTime xmlns="http://www.onvif.org/ver10/device/wsdl"/>', { signed: false, timeout: 2500 });
      const when = element(answer, 'SystemDateAndTime');
      if (when === undefined) throw problem('fault', 'That isn’t an ONVIF camera');
      const utc = element(when, 'UTCDateTime');
      const n = (name) => Number(value(utc, name));
      const at = utc ? Date.UTC(n('Year'), n('Month') - 1, n('Day'), n('Hour'), n('Minute'), n('Second')) : NaN;
      skew = Number.isFinite(at) ? at - Date.now() : 0;
    },
    /** A photo, which is ordinary web traffic. */
    async photo(address) {
      const url = near(address);
      const { pathname, search } = new URL(url);
      let r = await request(url, { raw: true, timeout: 8000 });
      if (r.status === 401) {
        const auth = digestAnswer(r.headers['www-authenticate'], { method: 'GET', uri: pathname + search, user, password });
        if (auth) r = await request(url, { raw: true, timeout: 8000, headers: { Authorization: auth } });
      }
      if (r.status === 401) throw problem('password', 'The camera refused the name or password');
      if (r.status !== 200 || r.body[0] !== 0xff) throw problem('offline', `No photo, the camera answered with ${r.status}`);
      return r.body;
    },
  };
}

const EVENTS = 'http://www.onvif.org/ver10/events/wsdl';
const WSN = 'http://docs.oasis-open.org/wsn/b-2';
const MANAGER = 'http://docs.oasis-open.org/wsn/bw-2/SubscriptionManager';
const RENEW_EVERY = 120_000;

/**
 * Follows what a camera reports. `onEvent` gets { topic, source: { name: value }, data: { name: value } }.
 * Works with questions the camera answers as soon as something happens, so nothing has to reach this app from outside.
 */
export async function followEvents(camera, service, onEvent) {
  const url = camera.near(service);
  const made = await camera.call(url, `<CreatePullPointSubscription xmlns="${EVENTS}"><InitialTerminationTime>PT5M</InitialTerminationTime></CreatePullPointSubscription>`, { action: `${EVENTS}/EventPortType/CreatePullPointSubscriptionRequest` });
  const where = element(made, 'SubscriptionReference') ?? made;
  const address = value(where, 'Address');
  if (!address) throw problem('fault', 'The camera didn’t say where its events are');
  // Some cameras tell subscriptions apart by something they want to hear back.
  const header = `<wsa:To>${escapeXml(address)}</wsa:To>${element(where, 'ReferenceParameters') ?? ''}`;
  const at = camera.near(address);
  let closed = false;
  const leave = () => camera.call(at, `<Unsubscribe xmlns="${WSN}"/>`, { header, action: `${MANAGER}/UnsubscribeRequest`, timeout: 2000 }).catch(() => {});
  const done = (async () => {
    let renewed = Date.now();
    try {
      while (!closed) {
        const began = Date.now();
        const answer = await camera.call(at, `<PullMessages xmlns="${EVENTS}"><Timeout>PT20S</Timeout><MessageLimit>50</MessageLimit></PullMessages>`, { header, action: `${EVENTS}/PullPointSubscription/PullMessagesRequest`, timeout: 30_000 });
        if (closed) break;
        const news = elements(answer, 'NotificationMessage');
        for (const { inner } of news) {
          const items = (part) => Object.fromEntries(elements(element(inner, part), 'SimpleItem').map(({ attrs }) => [attr(attrs, 'Name'), attr(attrs, 'Value')]));
          onEvent({ topic: value(inner, 'Topic') ?? '', source: items('Source'), data: items('Data') });
        }
        if (Date.now() - renewed > RENEW_EVERY) {
          renewed = Date.now();
          // Many cameras renew by themselves with every question, and don't know this one.
          await camera.call(at, `<Renew xmlns="${WSN}"><TerminationTime>PT5M</TerminationTime></Renew>`, { header, action: `${MANAGER}/RenewRequest` }).catch((e) => { if (e.code === 'password') throw e; });
        }
        if (!news.length && Date.now() - began < 1000) await new Promise((r) => { setTimeout(r, 1000); }); // some answer at once instead of waiting
      }
    } finally { if (!closed) leave(); }
  })();
  done.catch(() => {});
  return { done, close() { if (closed) return; closed = true; leave(); } }; // cameras only have room for a few followers
}
