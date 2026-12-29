// Settings, Notifications: this phone or browser, what someone made for themselves in their own words, and what the home says by itself.
// How they're sent is in server/core/notifications.js. The app does its part itself (native.js), a browser through Porchlight Cloud's website.
import { useEffect, useRef, useState } from 'preact/hooks';
import { Bell, BellRing, ChevronRight, DoorOpen, Monitor, Plus, Send, Smartphone, Trash2, TriangleAlert, Wrench } from 'lucide-preact';
import { happened } from '../../server/core/mail.js';
import { BLANKS, factsOf, fill } from '../../server/core/notifications.js';
import { triggersOf } from '../../server/core/triggers.js';
import { pack, unpack } from './address.js';
import { attempt, leaveFor, rpc, toast } from './client.js';
import { notify, phone } from './native.js';
import { Button, Confirm, Field, Mark, Sheet, Switch } from './ui.jsx';
import { OnlyWhen, Select, When } from './when.jsx';
import { ago, triggerWords } from './words.js';

// ---- this phone or browser -------------------------------------------------------

const HERE = 'porchlight-notify'; // the id of this browser, once it's on
const ASKED = 'porchlight-notify-asked'; // what the answer has to come back with
const kept = (store, key, value) => { try { if (value === undefined) return store.getItem(key) ?? ''; if (value) store.setItem(key, value); else store.removeItem(key); } catch { /* private window */ } return ''; };
/** Under which id this phone or browser is on the list, or ''. */
const hereId = () => (phone ? notify?.id() ?? '' : kept(localStorage, HERE));
const capital = (t) => t.replace(/^./, (c) => c.toUpperCase());
const random = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

function browserName() {
  const ua = navigator.userAgent;
  const [, name] = [[/Edg\//, 'Edge'], [/OPR\//, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/Firefox\//, 'Firefox'], [/Chrome\//, 'Chrome'], [/Safari\//, 'Safari']].find(([r]) => r.test(ua)) ?? [null, 'Browser'];
  const [, on] = [[/Android/, 'Android'], [/Windows/, 'Windows'], [/CrOS/, 'Chromebook'], [/Mac/, 'Mac'], [/Linux/, 'Linux']].find(([r]) => r.test(ua)) ?? [];
  return on ? `${name} on ${on}` : name;
}
/** iPhones and iPads only give notifications to websites on the home screen. An iPad says it's a Mac. */
const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** A browser only allows it on a website it trusts, which a home's own address isn't. So Porchlight Cloud's page asks, and comes back here. */
async function askBrowser(home) {
  const key = await attempt('push.key');
  if (!key) return;
  const nonce = random();
  kept(sessionStorage, ASKED, nonce);
  leaveFor(`https://${home.cloud.site}/#/notify/${pack({ ...key, back: location.origin, nonce })}`);
}

/** Back from there. Only an answer to what this browser just asked counts, never a link that someone sent. */
async function finishBrowser(value) {
  history.replaceState(null, '', '#/settings/notifications');
  const answer = unpack(value);
  const asked = kept(sessionStorage, ASKED);
  kept(sessionStorage, ASKED, '');
  if (!asked || answer?.nonce !== asked) { toast('That took too long, or it was started in another window. Turn it on again here.', 'bad'); return; }
  const id = kept(localStorage, HERE) || random();
  const { endpoint, p256dh, auth } = answer;
  if (!await attempt('push.add', { id, name: browserName(), kind: 'browser', endpoint, p256dh, auth, url: location.origin })) return;
  kept(localStorage, HERE, id);
  await attempt('push.test', { id }, 'Notifications are on. The first one is on its way.');
}

/** Signing out here also ends the notifications here. */
export async function forgetHere() {
  const id = hereId();
  if (!id) return;
  await rpc('push.remove', { id }).catch(() => {});
  if (phone) notify?.off(); else kept(localStorage, HERE, '');
}

function ThisDevice({ home }) {
  const { devices } = home.notifications;
  const [busy, setBusy] = useState(false);
  const here = devices.find((d) => d.id === hereId());
  const it = phone ? 'phone' : 'browser';
  const cannot = phone ? !notify && 'Get the newest version of the Porchlight app first.'
    : isApple() ? 'iPhones and iPads don’t allow it in the browser yet. A computer or an Android phone does.' : '';
  const change = async (on) => {
    setBusy(true);
    if (!on) { await forgetHere(); toast(`Notifications are off on this ${it}`); } else if (phone) {
      const { problem } = await notify.on();
      if (problem) toast(problem, 'bad'); else await attempt('push.test', { id: hereId() }, 'Notifications are on. The first one is on its way.');
    } else await askBrowser(home);
    setBusy(false);
  };
  const I = phone ? Smartphone : Monitor;
  const text = cannot || here?.problem || (here ? 'Also when Porchlight is closed' : phone ? 'Get them here, also when the app is closed' : 'Get them here, also when Porchlight is closed');
  return <div class="card notify-here"><span class={`disc ${here ? 'disc-on' : ''}`}><I size={22} aria-hidden="true" /></span>
    <div><strong>{phone ? 'On this phone' : 'In this browser'}</strong><p class="muted">{text}</p></div>
    {here && <Button icon={Send} onClick={() => attempt('push.test', { id: here.id }, 'A test is on its way')}>Test</Button>}
    {!cannot && <Switch on={Boolean(here)} disabled={busy} label={`Notifications on this ${it}`} onChange={change} />}</div>;
}

function DevicesSheet({ home, onClose }) {
  const { devices } = home.notifications;
  return <Sheet title="Your phones and computers" sub="Each of them gets your notifications." onClose={onClose}>
    {devices.length ? <ul class="list">{devices.map((d) => { const I = d.kind === 'app' ? Smartphone : Monitor; return <li key={d.id}><span class="list-main"><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{d.name}</strong><span class="muted">{d.problem || (d.id === hereId() ? 'The one you’re using now' : `Turned on: ${ago(d.at, home.home)}`)}</span></span></span>
      <Button aria-label={`Test ${d.name}`} onClick={() => attempt('push.test', { id: d.id }, `A test is on its way to ${d.name}`)}>Test</Button>
      <button type="button" class="round" aria-label={`Remove ${d.name}`} onClick={() => (d.id === hereId() ? forgetHere() : attempt('push.remove', { id: d.id }, `${d.name} gets no more notifications`))}><Trash2 size={18} aria-hidden="true" /></button></li>; })}</ul>
      : <p>None yet. Open Porchlight on a phone or computer, and turn on notifications there.</p>}
    <p class="help">Your home encrypts every notification. It travels through Google, Apple, Mozilla or Microsoft, whoever made the phone or browser, and they can’t read it.</p>
  </Sheet>;
}

// ---- the words ---------------------------------------------------------------------

/** The home as the server has it, for the parts of it that write sentences. */
const asData = (home) => ({ ...home, devices: Object.fromEntries(home.devices.map((d) => [d.id, d])) });

/** What it will say, with an example of what the device reports. */
function example(step, trigger, home) {
  const data = asData(home);
  const now = new Date();
  const device = data.devices[trigger.deviceId];
  const value = trigger.op && trigger.op !== 'changes' ? trigger.value : trigger.prop === 'online' ? device?.online : device?.state[trigger.prop];
  const facts = factsOf(data, trigger, now, value);
  return { title: fill(step.title, facts) || home.home.name, body: fill(step.message, facts) || `${happened(data, { name: '', trigger }, now, { about: { value } })}.` };
}

/** @param home the one that's open; whoever makes it gets it, until they choose others */
export const newNotice = (home) => ({ type: 'notify', people: home.user.local ? [] : [home.user.id], title: '', message: '', quiet: false });
export const notifyReady = (a) => a.people.length > 0;

/** Title, message and who gets it: the only step of a notification, and one of the steps of an automation. */
export function NotifyStep({ a, set, home, trigger }) {
  const box = useRef();
  const { reached } = home.notifications;
  const patch = (p) => set({ ...a, ...p });
  const owner = home.user.role === 'owner';
  const people = home.people.filter((p) => !p.local);
  const silent = people.filter((p) => a.people.includes(p.id) && !reached.includes(p.id) && p.id !== home.user.id).map((p) => p.name);
  const chosen = trigger.type !== 'device' || trigger.prop;
  const shown = chosen && example(a, trigger, home);
  const blanks = Object.entries(BLANKS).filter(([k]) => trigger.type === 'device' || ['time', 'home'].includes(k));
  const put = (k) => {
    const el = box.current;
    const text = `{${k}}`;
    const [from, to] = [el.selectionStart, el.selectionEnd];
    const before = a.message.slice(0, from);
    const gap = before && !/[\s(“"]$/.test(before) ? ' ' : '';
    patch({ message: `${before}${gap}${text}${a.message.slice(to)}`.slice(0, 500) });
    requestAnimationFrame(() => { el.focus(); const at = from + gap.length + text.length; el.setSelectionRange(at, at); });
  };
  return <>
    <Field label="Title (optional)" value={a.title} maxLength={80} placeholder={home.home.name} onInput={(e) => patch({ title: e.currentTarget.value })} />
    <Field label="Message">{(id) => <><textarea id={id} ref={box} rows="2" maxLength={500} value={a.message} placeholder="Leave it empty, and Porchlight says what happened" onInput={(e) => patch({ message: e.currentTarget.value })} />
      <div class="chips blanks" role="group" aria-label="Add to your message">{blanks.map(([k, name]) => <button type="button" key={k} onClick={() => put(k)}><Plus size={15} aria-hidden="true" />{name}</button>)}</div></>}</Field>
    {shown && <div class="notify-look" role="status" aria-label="How it looks"><Mark /><div><strong>{shown.title}</strong><p>{shown.body}</p></div></div>}
    {owner && people.length > 1 && <div class="notify-who"><p class="label">Who gets it?</p><div class="chips" role="group" aria-label="Who gets it?">{people.map((p) => <button type="button" key={p.id} aria-pressed={a.people.includes(p.id)} onClick={() => patch({ people: a.people.includes(p.id) ? a.people.filter((x) => x !== p.id) : [...a.people, p.id] })}>{p.id === home.user.id ? 'You' : p.name}</button>)}</div>
      {silent.length > 0 && <p class="help">{`${new Intl.ListFormat('en').format(silent)} ${silent.length === 1 ? 'hasn’t' : 'haven’t'} turned on notifications yet. That’s in Settings, on their own phone.`}</p>}</div>}
    <div class="row-line"><div><strong>Without a sound</strong><p class="help">It waits quietly until someone looks.</p></div><Switch on={a.quiet} label="Without a sound" onChange={(quiet) => patch({ quiet })} /></div>
  </>;
}

const OFTEN = [[0, 'Every time'], [5, 'Once every 5 minutes at most'], [15, 'Once every 15 minutes at most'], [60, 'Once an hour at most'], [360, 'Once every 6 hours at most'], [1440, 'Once a day at most']];

function Editor({ notice, home, onClose }) {
  const [n, setN] = useState({ condition: { type: 'always' }, every: 0, enabled: true, step: newNotice(home), ...notice });
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const patch = (p) => setN((old) => ({ ...old, ...p }));
  const good = (n.trigger.type !== 'device' || n.trigger.prop) && notifyReady(n.step);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const { id, trigger, condition, step, every, enabled } = n;
    const ok = await attempt('notice.save', { id, trigger, condition, step, every, enabled }, 'Notification saved');
    setBusy(false);
    if (ok) onClose();
  };
  return <Sheet wide title={n.id ? 'Change notification' : 'New notification'} onClose={onClose}>
    <form onSubmit={save} class="rule">
      <section><h3>When this happens</h3><When t={n.trigger} set={(trigger) => patch({ trigger })} home={home} deviceFirst /></section>
      <section class="notify-step"><h3>Send this</h3><NotifyStep a={n.step} set={(step) => patch({ step })} home={home} trigger={n.trigger} /></section>
      <details class="more" open={n.condition.type !== 'always' || n.every > 0}><summary>Only at some times, or not too often</summary><div class="stack">
        <OnlyWhen c={n.condition} set={(condition) => patch({ condition })} home={home} />
        <div class="sentence"><Select label="How often" value={String(n.every)} options={[...OFTEN, ...(OFTEN.some(([v]) => v === n.every) ? [] : [[n.every, `Once every ${n.every} minutes at most`]])].map(([v, name]) => [String(v), name])} onChange={(v) => patch({ every: Number(v) })} /></div></div></details>
      <div class="form-end">{n.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!good}>Save notification</Button></div>
    </form>
    {deleting && <Confirm title="Delete this notification?" text="It won’t be sent any more." yes="Delete" onYes={async () => { if (await attempt('notice.delete', { id: n.id }, 'Notification deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
  </Sheet>;
}

// ---- the page ------------------------------------------------------------------------

/** What most homes want first, from the devices that are here. */
function ideasFor(home) {
  const seen = home.devices.filter((d) => !d.hidden);
  const about = (d, test, words) => { const c = d && triggersOf(d).find(test); return c && { name: words, trigger: { type: 'device', deviceId: d.id, minutes: 0, ...c.t } }; };
  const garage = seen.find((d) => d.kind === 'cover' && triggersOf(d).some((c) => c.key === 'position:open') && /garage/i.test(d.name));
  const lock = seen.find((d) => d.caps.includes('locked'));
  const open = seen.find((d) => d.state.contact !== undefined);
  const cold = seen.find((d) => typeof d.state.temperature === 'number');
  const left = about(garage, (c) => c.key === 'position:open', `${garage?.name} left open`);
  return [left && { ...left, trigger: { ...left.trigger, minutes: 15 }, message: 'The {device} has been open for 15 minutes.' }, about(lock, (c) => c.key === 'locked:false', `${lock?.name} is unlocked`), about(open, (c) => c.key === 'contact:false', `${open?.name} opens`), about(cold, (c) => c.key === 'temperature:below', `${cold?.name} gets cold`)].filter(Boolean).slice(0, 3);
}

const TELLS = {
  alerts: ['Water, smoke and power', 'As soon as a sensor finds something', TriangleAlert],
  door: ['Someone at the door', 'When a doorbell rings', DoorOpen],
  upkeep: ['Batteries and reminders', 'At 9 in the morning', Wrench],
};

export function NotificationsSection({ home, answer }) {
  const { works, devices, mine, others, tells } = home.notifications;
  const [editing, setEditing] = useState(null);
  const [listing, setListing] = useState(false);
  useEffect(() => { if (answer && works) finishBrowser(answer); }, [answer]);
  if (!works) return <p class="notice">This account is for a screen in the home. Sign in with your own account on your phone to get notifications there.</p>;
  const row = (n, by) => {
    const title = fill(n.step.title, factsOf(asData(home), n.trigger, new Date(), n.trigger.value));
    const when = triggerWords(n.trigger, home);
    const line = n.problem || [by ? `From ${n.by}` : '', title ? when : '', n.enabled ? n.lastRun ? `Last: ${ago(n.lastRun, home.home)}` : '' : by ? 'Off for you' : 'Off'].filter(Boolean).join(', ');
    const inside = <><span class={`disc ${n.enabled ? '' : 'is-off'}`}><Bell size={22} aria-hidden="true" /></span><span><strong>{title || when}</strong>{line && <span class="muted">{line}</span>}</span></>;
    return <li key={n.id}>{by ? <span class="list-main">{inside}</span> : <button type="button" class="list-main" onClick={() => setEditing(n)}>{inside}</button>}<Switch on={n.enabled} label={`${title || when} on or off`} onChange={(enabled) => attempt('notice.toggle', { id: n.id, enabled })} /></li>;
  };
  const ideas = mine.length ? [] : ideasFor(home);
  return <><ThisDevice home={home} />
    <div class="reminders notify-page">
      <section class="reminders-part"><h2>Your own</h2>
        {mine.length || others.length ? <ul class="list">{mine.map((n) => row(n))}{others.map((n) => row(n, true))}</ul> : <p class="muted">Pick anything a device does or reports, and write what you want to read.</p>}
        <Button tone="primary" icon={Plus} onClick={() => setEditing({ trigger: { type: 'device', deviceId: '', minutes: 0 } })}>New notification</Button>
        {ideas.length > 0 && <div class="chips" role="group" aria-label="Ideas to start from">{ideas.map((i) => <button type="button" key={i.name} onClick={() => setEditing({ trigger: i.trigger, step: { ...newNotice(home), message: i.message ?? '' } })}><BellRing size={16} aria-hidden="true" />{capital(i.name)}</button>)}</div>}</section>
      <div><section class="reminders-part notify-tells"><h2>From your home</h2>
        <ul class="list">{Object.entries(TELLS).map(([k, [name, text, I]]) => <li key={k}><span class="list-main"><span class="disc"><I size={22} aria-hidden="true" /></span><span><strong>{name}</strong><span class="muted">{text}</span></span></span><Switch on={tells[k]} label={name} onChange={(on) => attempt('notice.tells', { what: k, on })} /></li>)}
          <li><button type="button" class="list-main" onClick={() => setListing(true)}><span class="disc"><Smartphone size={22} aria-hidden="true" /></span><span><strong>Your phones and computers</strong><span class="muted">{devices.length ? devices.map((d) => d.name).join(', ') : 'None yet'}</span></span><ChevronRight size={20} aria-hidden="true" /></button></li></ul></section></div>
    </div>
    {editing && <Editor notice={editing} home={home} onClose={() => setEditing(null)} />}
    {listing && <DevicesSheet home={home} onClose={() => setListing(false)} />}
  </>;
}
