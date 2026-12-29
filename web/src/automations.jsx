import { useState } from 'preact/hooks';
import { Bot, Moon, PersonStanding, Play, Plus, Sunset, Trash2 } from 'lucide-preact';
import { doorNames } from '../../server/core/doors.js';
import { isGarage } from '../../server/core/garage.js';
import { app, attempt } from './client.js';
import { AllowDoors, doorsIn, OpensDoors } from './doors.jsx';
import { emailReady, EmailStep, newEmail } from './email.jsx';
import { SleepChoice, SleepOptions } from './natural-light.jsx';
import { newNotice, NotifyStep, notifyReady } from './notifications.jsx';
import { Button, Confirm, Empty, Field, PageHead, Sheet, Switch } from './ui.jsx';
import { byRoom, OnlyWhen, When } from './when.jsx';
import { ago, fromUnit, ruleWords, speedSteps } from './words.js';

/** The handful of things people actually want a rule to do with each kind of device. */
function choicesFor(d, units) {
  const out = [];
  const has = (c) => d.caps.includes(c);
  if (has('on')) { out.push(['On', { on: true }]); out.push(['Off', { on: false }]); }
  if (has('brightness')) for (const b of [10, 25, 50, 75, 100]) out.push([`On at ${b}%`, { on: true, brightness: b }]);
  if (has('speed')) for (const s of speedSteps(d.meta.speeds)) out.push([`On, ${s.name.toLowerCase()}`, { on: true, speed: s.value }]);
  if (has('color')) for (const [n, h] of [['red', 0], ['green', 120], ['blue', 232], ['purple', 275]]) out.push([`On, ${n}`, { on: true, color: { h, s: 90 } }]);
  if (has('coverMove')) out.push(['Open', { move: 'open' }]);
  if (has('coverMove')) out.push(['Close', { move: 'close' }]);
  if (has('position') && !isGarage(d)) out.push(['Half open', { position: 50 }]);
  if (has('locked')) out.push(['Lock', { locked: true }], ['Unlock', { locked: false }]);
  if (isGarage(d) && !has('coverMove')) for (const k of d.meta.extraKeys ?? []) out.push([k.name, { key: k.id }]);
  if (has('clean')) out.push(['Clean', { clean: 'start' }], ['Pause', { clean: 'pause' }], ['Go back to the dock', { clean: 'dock' }]);
  if (has('playback')) out.push(['Play', { playback: 'play' }], ['Pause', { playback: 'pause' }]);
  if (has('volume')) for (const v of [10, 25, 40]) out.push([`Volume ${v}%`, { volume: v }]);
  if (has('source')) for (const s of (d.meta.sources ?? []).slice(0, 30)) out.push([`${d.meta.music ? 'Play' : 'Switch to'} ${s.name}`, { source: s.id }]);
  if (has('group') && d.meta.partners?.length) {
    out.push(['Play by itself', { with: [] }]);
    for (const p of d.meta.partners) out.push([`Play together with ${p.name}`, { with: [p.id] }]);
    if (d.meta.partners.length > 1) out.push(['Play together with all speakers', { with: d.meta.partners.map((p) => p.id) }]);
  }
  if (has('target')) for (let c = units === 'F' ? 60 : 15; c <= (units === 'F' ? 80 : 27); c += units === 'F' ? 2 : 1) out.push([`Set to ${c}°`, { target: Math.round(fromUnit(c, units) * 10) / 10 }]);
  if (d.kind === 'camera') for (const k of d.meta.extraKeys ?? []) if (k.id.startsWith('preset:')) out.push([k.name, { key: k.id }]);
  if (['climate', 'vacuum'].includes(d.kind)) for (const k of d.meta.extraKeys ?? []) out.push([k.group ? `${k.group}: ${k.name}` : k.name, { key: k.id }]);
  if (has('mode')) for (const m of d.meta.modes ?? []) out.push([`Mode: ${m}`, { mode: m }]);
  return out;
}
const canonical = (set) => JSON.stringify(Object.keys(set).sort().map((k) => [k, set[k]]));

function Action({ a, set, remove, home, only, trigger }) {
  const { units } = home.home;
  const usable = home.devices.filter((d) => choicesFor(d, units).length);
  const value = a.type === 'device' ? `d:${a.deviceId}` : a.type === 'scene' ? `s:${a.sceneId}` : a.type === 'group' ? `g:${a.target}:${a.roomId ?? ''}` : a.type === 'activity' ? (a.activityId ? `a:${a.activityId}` : `e:${a.roomId}`) : a.type === 'sleep' ? `n:${a.groupId}` : ['wait', 'email', 'notify'].includes(a.type) ? a.type : '';
  const pick = (v) => {
    const [k, ...rest] = v.split(':');
    if (k === 'wait') set({ type: 'wait', minutes: 5 });
    if (k === 'email') set(newEmail(home));
    if (k === 'notify') set(newNotice(home));
    if (k === 'a') set({ type: 'activity', activityId: rest[0] });
    if (k === 'e') set({ type: 'activity', activityId: null, roomId: rest[0] });
    if (k === 's') set({ type: 'scene', sceneId: rest[0] });
    if (k === 'n') set({ type: 'sleep', groupId: rest[0], on: true });
    if (k === 'g') set({ type: 'group', target: rest[0], roomId: rest[1] || null, on: false });
    if (k === 'd') { const id = rest.join(':'); set({ type: 'device', deviceId: id, set: choicesFor(home.devices.find((d) => d.id === id), units)[0][1] }); }
  };
  const device = a.type === 'device' && home.devices.find((d) => d.id === a.deviceId);
  const options = device ? choicesFor(device, units) : [];
  const known = options.some(([, s]) => canonical(s) === canonical(a.set ?? {}));
  return (
    <li class="sentence action">
      <select aria-label="What to control" value={value} onChange={(e) => pick(e.currentTarget.value)}>
        <option value="" disabled>Choose what to control</option>
        {a.type === 'device' && !device && <option value={value}>Removed device</option>}
        <optgroup label="Devices">{byRoom(home, usable).map(([id, name]) => <option key={id} value={`d:${id}`}>{name}</option>)}</optgroup>
        {home.scenes.length > 0 && <optgroup label="Scenes">{home.scenes.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}</optgroup>}
        {home.activities.length > 0 && <optgroup label="Activities">{home.activities.map((x) => <option key={x.id} value={`a:${x.id}`}>Start {x.name}</option>)}{home.rooms.filter((r) => home.activities.some((x) => x.roomId === r.id)).map((r) => <option key={r.id} value={`e:${r.id}`}>End what’s on in {r.name}</option>)}</optgroup>}
        <optgroup label="Lots at once"><option value="g:lights:">All the lights</option><option value="g:everything:">Everything</option>{home.rooms.map((r) => <option key={r.id} value={`g:lights:${r.id}`}>All lights in {r.name}</option>)}</optgroup>
        <SleepOptions home={home} />
        <optgroup label="Messages"><option value="notify">Send a notification</option><option value="email">Send an email</option></optgroup>
        <optgroup label="Timing"><option value="wait">Wait a while</option></optgroup>
      </select>
      {device && <select aria-label="What to do" value={canonical(a.set)} onChange={(e) => set({ ...a, set: options.find(([, s]) => canonical(s) === e.currentTarget.value)[1] })}>
        {!known && <option value={canonical(a.set)}>As set before</option>}{options.map(([n, s]) => <option key={n} value={canonical(s)}>{n}</option>)}</select>}
      {a.type === 'group' && <select aria-label="On or off" value={a.on ? 'on' : 'off'} onChange={(e) => set({ ...a, on: e.currentTarget.value === 'on' })}><option value="off">Off</option><option value="on">On</option></select>}
      {a.type === 'sleep' && <SleepChoice step={a} set={set} />}
      {a.type === 'wait' && <span class="number"><input type="number" min="1" max="720" aria-label="Minutes" value={a.minutes} onInput={(e) => set({ ...a, minutes: Number(e.currentTarget.value) })} />minutes</span>}
      {!only && <button type="button" class="round" aria-label="Remove this step" onClick={remove}><Trash2 size={18} aria-hidden="true" /></button>}
      {a.type === 'notify' && <div class="email-step"><NotifyStep a={a} set={set} home={home} trigger={trigger} /></div>}
      {a.type === 'email' && <EmailStep a={a} set={set} home={home} trigger={trigger} />}
    </li>
  );
}

const ready = (r, home) => (r.trigger.type !== 'device' || r.trigger.prop) && r.actions.every((a) => a.type && (a.type !== 'notify' || notifyReady(a)) && (a.type !== 'email' || (home.mail && emailReady(a, home))));

function Editor({ rule, onClose }) {
  const { home } = app;
  const [r, setR] = useState({ condition: { type: 'always' }, actions: [{}], ...rule });
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const patch = (p) => setR({ ...r, ...p });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const ok = await attempt('automation.save', r, 'Automation saved');
    setBusy(false);
    if (ok) onClose();
  };
  const c = r.condition;
  return (
    <Sheet wide title={rule.id ? `Change ${rule.name}` : 'New automation'} onClose={onClose}>
      <form onSubmit={save} class="rule">
        <section><h3>When this happens</h3><When t={r.trigger} set={(trigger) => patch({ trigger })} home={home} /></section>
        <section><h3>But only</h3><OnlyWhen c={c} set={(condition) => patch({ condition })} home={home} /></section>
        <section><h3>Do this</h3><ol class="actions">{r.actions.map((a, i) => <Action key={i} a={a} home={home} trigger={r.trigger} only={r.actions.length === 1} set={(x) => patch({ actions: r.actions.map((y, j) => (j === i ? x : y)) })} remove={() => patch({ actions: r.actions.filter((_, j) => j !== i) })} />)}</ol>
          <Button tone="quiet" icon={Plus} onClick={() => patch({ actions: [...r.actions, {}] })}>Add another step</Button></section>
        <AllowDoors kind="automation" steps={r.actions} home={home} on={Boolean(r.opensDoors)} onChange={(opensDoors) => patch({ opensDoors })} />
        <Field label="Name" value={r.name ?? ''} maxLength={60} onInput={(e) => patch({ name: e.currentTarget.value })} placeholder="Lamp on at sunset" required />
        {ready(r, home) && <p class="readback"><strong>In plain words</strong>{ruleWords(r, home)}</p>}
        <div class="form-end">{rule.id && <Button tone="danger-quiet" onClick={() => setDeleting(true)}>Delete</Button>}<Button type="submit" tone="primary" busy={busy} disabled={!ready(r, home)}>Save automation</Button></div>
      </form>
      {deleting && <Confirm title={`Delete ${rule.name}?`} text="It will stop running straight away." yes="Delete" onYes={async () => { if (await attempt('automation.delete', { id: rule.id }, 'Automation deleted')) onClose(); }} onClose={() => setDeleting(false)} />}
    </Sheet>
  );
}

function ideas(home) {
  const light = home.devices.find((d) => d.kind === 'light');
  const motion = home.devices.find((d) => d.state.motion !== undefined);
  const lightOn = light ? [{ type: 'device', deviceId: light.id, set: { on: true } }] : [{}];
  return [
    { icon: Sunset, title: 'Lights on at sunset', rule: { name: 'Lights on at sunset', trigger: { type: 'sunset', offset: 0, days: [] }, actions: lightOn } },
    { icon: Moon, title: 'Everything off at bedtime', rule: { name: 'Everything off at bedtime', trigger: { type: 'time', at: '23:00', days: [] }, actions: [{ type: 'group', target: 'everything', roomId: null, on: false }] } },
    motion && { icon: PersonStanding, title: 'Light on when someone walks by', rule: { name: 'Light on when someone walks by', trigger: { type: 'device', deviceId: motion.id, prop: 'motion', op: 'is', value: true, minutes: 0 }, condition: { type: 'dark' }, actions: lightOn } },
  ].filter(Boolean);
}

export function AutomationsPage() {
  const { home } = app;
  const [editing, setEditing] = useState(null);
  const [asking, setAsking] = useState(null);
  const tryIt = (a) => attempt('automation.run', { id: a.id }, `Trying “${a.name}”`);
  const owner = home.user.role === 'owner';
  const blank = { trigger: { type: 'time', at: '18:00', days: [] } };
  return <>
    <PageHead title="Automations" text="Things your home does by itself.">{owner && home.devices.length > 0 && <Button tone="primary" icon={Plus} onClick={() => setEditing(blank)}>New automation</Button>}</PageHead>
    {!home.devices.length ? <Empty icon={Bot} title="Add a device first" text="Automations need something to control. Once you’ve added a light or a plug, come back here.">{owner && <a class="btn btn-primary" href="#/add">Add a device</a>}</Empty>
      : !home.automations.length && <Empty icon={Bot} title="No automations yet" text="Start with one of these, then change anything you like." />}
    <ul class="cards cards-one">{home.automations.map((a) => (
      <li key={a.id} class={`card automation ${a.enabled ? '' : 'is-paused'}`}>
        <div><h2>{a.name}</h2><p>{ruleWords(a, home)}</p><OpensDoors item={a} steps={a.actions} home={home} /></div>
        <div class="card-actions"><p class="fine">{a.enabled ? (a.lastRun ? `Last ran: ${ago(a.lastRun, home.home)}` : 'Hasn’t run yet') : 'Switched off'}</p>{owner && <><Switch on={a.enabled} label={`${a.name} on or off`} onChange={(enabled) => attempt('automation.toggle', { id: a.id, enabled })} /><Button icon={Play} onClick={() => (a.opensDoors ? setAsking(a) : tryIt(a))}>Try it</Button><Button aria-label={`Change ${a.name}`} onClick={() => setEditing(a)}>Change</Button></>}</div>
      </li>))}</ul>
    {owner && home.devices.length > 0 && home.automations.length < 3 && <section class="ideas-block"><h2>Ideas to start from</h2><div class="ideas">{ideas(home).map((i) => <Button key={i.title} icon={i.icon} onClick={() => setEditing(i.rule)}>{i.title}</Button>)}</div></section>}
    {asking && <Confirm title={`Try ${asking.name}?`} text={`This really opens ${doorNames(doorsIn(home, asking.actions))}.`} yes="Try it" danger={false} onYes={() => tryIt(asking)} onClose={() => setAsking(null)} />}
    {editing && <Editor rule={editing} onClose={() => setEditing(null)} />}
  </>;
}
