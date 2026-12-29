// The list of steps inside an activity. Every command a device has can be picked here, plus custom codes, waits and web requests.
import { ArrowDown, ArrowUp, Play, Plus, Trash2 } from 'lucide-preact';
import { isGarage } from '../../server/core/garage.js';
import { ANYWHERE, offeredIn } from '../../server/core/pages.js';
import { attempt } from './client.js';
import { SleepChoice, SleepOptions } from './natural-light.jsx';
import { Button } from './ui.jsx';
import { canPress, colorName, fromUnit, KEY_NAMES, speedSteps, toUnit } from './words.js';

export const roomName = (home, d) => { const room = home.rooms.find((r) => r.id === d.roomId)?.name; return room && !d.name.toLowerCase().includes(room.toLowerCase()) ? `${d.name} (${room})` : d.name; };

/** Everything a device can be told to do, in groups. `edit` means the step also asks for a value. */
export function commandsFor(d) {
  const has = (c) => d.caps.includes(c);
  const groups = [];
  const add = (name, list) => { const real = list.filter(Boolean); if (real.length) groups.push([name, real]); };
  const cmd = (key, name, set, edit) => ({ key, name, set, edit });
  add('Power', has('on') ? [cmd('on:true', 'Turn on', { on: true }), cmd('on:false', 'Turn off', { on: false })] : []);
  add(d.meta.music ? 'Music' : d.kind === 'light' ? 'Scenes and effects' : d.kind === 'tv' || d.kind === 'receiver' ? 'Inputs and apps' : 'Apps', has('source') ? (d.meta.sources ?? []).map((s) => cmd(`source:${s.id}`, `${d.meta.music ? 'Play' : 'Switch to'} ${s.name}`, { source: s.id })) : []);
  add('Sound', [has('volume') && cmd('volume', 'Set the volume to…', { volume: 20 }, { min: 0, max: d.meta.maxVolume ?? 100, unit: d.meta.maxVolume ? '' : '%' }), has('mute') && cmd('muted:true', 'Mute', { muted: true }), has('mute') && cmd('muted:false', 'Turn sound back on', { muted: false })]);
  add('Playing', [has('playback') && cmd('playback:play', 'Play', { playback: 'play' }), has('playback') && cmd('playback:pause', 'Pause', { playback: 'pause' }), has('skip') && cmd('playback:next', 'Next', { playback: 'next' }), has('skip') && cmd('playback:previous', 'Previous', { playback: 'previous' })]);
  const partners = has('group') ? d.meta.partners ?? [] : [];
  add('Playing together', partners.length ? [cmd('with:', 'Play by itself', { with: [] }), ...partners.map((p) => cmd(`with:${p.id}`, `Play together with ${p.name}`, { with: [p.id] })), partners.length > 1 && cmd(`with:${partners.map((p) => p.id)}`, 'Play together with all speakers', { with: partners.map((p) => p.id) })] : []);
  add('Light', [has('brightness') && cmd('brightness', 'Set the brightness to…', { brightness: 30 }, { min: 1, max: 100, unit: '%' }), ...(has('color') ? [0, 30, 120, 200, 232, 275].map((h) => cmd(`color:${h}`, `Turn ${colorName({ h, s: 90 })}`, { color: { h, s: 90 } })) : []), has('ct') && cmd('ct:2700', 'Cozy white', { ct: 2700 }), has('ct') && cmd('ct:4000', 'Neutral white', { ct: 4000 })]);
  add('Fan', has('speed') ? speedSteps(d.meta.speeds).map((s) => cmd(`speed:${s.value}`, `Speed: ${s.name}`, { speed: s.value })) : []);
  const garage = isGarage(d); // opens by hand only
  add(garage ? 'Garage door' : 'Blinds', [has('coverMove') && !garage && cmd('move:open', 'Open', { move: 'open' }), has('coverMove') && cmd('move:close', 'Close', { move: 'close' }), has('coverMove') && cmd('move:stop', 'Stop', { move: 'stop' }), has('position') && !garage && cmd('position', 'Open to…', { position: 50 }, { min: 0, max: 100, unit: '%' })]);
  add('Lock', [has('locked') && cmd('locked:true', 'Lock', { locked: true })]);
  add('Vacuum', has('clean') ? [cmd('clean:start', 'Start cleaning', { clean: 'start' }), cmd('clean:pause', 'Pause', { clean: 'pause' }), cmd('clean:dock', 'Go back to the dock', { clean: 'dock' })] : []);
  add('Climate', [has('target') && cmd('target', 'Set the temperature to…', { target: 21 }, { temp: true }), ...(has('mode') ? (d.meta.modes ?? []).map((m) => cmd(`mode:${m}`, `Mode: ${m}`, { mode: m })) : [])]);
  add('Remote buttons', has('keys') ? Object.entries(KEY_NAMES).filter(([k]) => canPress(d, k)).map(([k, name]) => cmd(`key:${k}`, `Press ${name}`, { key: k })) : []);
  add('More buttons', garage ? [] : (d.meta.extraKeys ?? []).map((k) => cmd(`key:${k.id}`, k.group ? `${k.group}: ${k.name}` : k.name, { key: k.id })));
  add('Anything else', [has('raw') && cmd('raw', 'Send a custom code…', { raw: '' })]);
  return groups;
}
export const canDo = (d) => commandsFor(d).length > 0;

const VALUE_KEYS = ['volume', 'brightness', 'position', 'target', 'raw'];
function keyOf(set = {}) {
  const k = ['raw', 'key', 'source', 'with', 'brightness', 'color', 'ct', 'speed', 'volume', 'muted', 'playback', 'move', 'position', 'locked', 'clean', 'target', 'mode', 'on'].find((x) => x in set);
  return VALUE_KEYS.includes(k) ? k : k === 'color' ? `color:${set.color.h}` : `${k}:${set[k]}`;
}

function StepRow({ step, home, roomId, set, remove, move, first, last, n }) {
  // A step that already uses something from another room keeps it.
  const usable = home.devices.filter((d) => canDo(d) && (offeredIn(home, roomId, d) || d.id === step.deviceId));
  const what = step.type === 'device' ? `d:${step.deviceId}` : step.type === 'scene' ? `s:${step.sceneId}` : step.type === 'group' ? `g:${step.target}:${step.roomId ?? ''}` : step.type === 'sleep' ? `n:${step.groupId}` : step.type ?? '';
  const pick = (v) => {
    const [k, ...rest] = v.split(':');
    if (k === 'wait') set({ type: 'wait', seconds: 5 });
    if (k === 'web') set({ type: 'web', method: 'GET', url: '', body: '' });
    if (k === 's') set({ type: 'scene', sceneId: rest[0] });
    if (k === 'n') set({ type: 'sleep', groupId: rest[0], on: true });
    if (k === 'g') set({ type: 'group', target: rest[0], roomId: rest[1] || null, on: false });
    if (k === 'd') { const id = rest.join(':'); set({ type: 'device', deviceId: id, set: commandsFor(home.devices.find((d) => d.id === id))[0][1][0].set }); }
  };
  const device = step.type === 'device' && home.devices.find((d) => d.id === step.deviceId);
  const groups = device ? commandsFor(device) : [];
  const key = device ? keyOf(step.set) : '';
  const command = groups.flatMap(([, l]) => l).find((c) => c.key === key);
  const { units } = home.home;
  const edit = command?.edit;
  const change = (value) => set({ ...step, set: { ...command.set, [key]: value } });
  return (
    <li class="step">
      <span class="step-n" aria-hidden="true">{n}</span>
      <div class="sentence">
        <select aria-label={`Step ${n}: what to control`} value={what} onChange={(e) => pick(e.currentTarget.value)}>
          <option value="" disabled>Choose what to control</option>
          <optgroup label="Devices">{usable.map((d) => <option key={d.id} value={`d:${d.id}`}>{roomName(home, d)}</option>)}</optgroup>
          {home.scenes.length > 0 && <optgroup label="Scenes">{home.scenes.map((s) => <option key={s.id} value={`s:${s.id}`}>{s.name}</option>)}</optgroup>}
          <optgroup label="Lots at once"><option value="g:lights:">All the lights</option>{home.rooms.filter((r) => roomId === ANYWHERE || r.id === roomId || r.id === step.roomId).map((r) => <option key={r.id} value={`g:lights:${r.id}`}>All lights in {r.name}</option>)}</optgroup>
          <SleepOptions home={home} />
          <optgroup label="Other"><option value="wait">Wait a moment</option>{home.user.role === 'owner' && <option value="web">Send a web request</option>}</optgroup>
        </select>
        {device && <select aria-label={`Step ${n}: command`} value={key} onChange={(e) => { const c = groups.flatMap(([, l]) => l).find((x) => x.key === e.currentTarget.value); set({ type: 'device', deviceId: step.deviceId, set: c.set }); }}>
          {!command && <option value={key}>As set before</option>}
          {groups.map(([name, list]) => <optgroup key={name} label={name}>{list.map((c) => <option key={c.key} value={c.key}>{c.name}</option>)}</optgroup>)}</select>}
        {edit && !edit.temp && <span class="number"><input type="number" aria-label="Value" min={edit.min} max={edit.max} value={step.set[key]} onInput={(e) => change(e.currentTarget.value === '' ? '' : Number(e.currentTarget.value))} required />{edit.unit}</span>}
        {edit?.temp && <span class="number"><input type="number" aria-label="Temperature" step="any" value={Math.round(toUnit(step.set.target, units) * 2) / 2} onChange={(e) => change(fromUnit(Number(e.currentTarget.value), units))} required />°{units}</span>}
        {device && 'key' in step.set && <span class="number"><input type="number" aria-label="How many times" min="1" max="30" value={step.times ?? 1} onInput={(e) => set({ ...step, times: Number(e.currentTarget.value) || 1 })} />{(step.times ?? 1) === 1 ? 'time' : 'times'}</span>}
        {device && 'raw' in step.set && <label class="wide-input"><input aria-label="Custom code" value={step.set.raw} onInput={(e) => set({ ...step, set: { raw: e.currentTarget.value } })} maxLength={200} spellcheck={false} autoComplete="off" autoCapitalize="off" required /><span class="help">{device.meta.rawHelp}</span></label>}
        {step.retries > 0 && <span class="help">Tries again up to {step.retries} {step.retries === 1 ? 'time' : 'times'} if it doesn’t work</span>}
        {step.type === 'group' && <select aria-label="On or off" value={step.on ? 'on' : 'off'} onChange={(e) => set({ ...step, on: e.currentTarget.value === 'on' })}><option value="off">Off</option><option value="on">On</option></select>}
        {step.type === 'sleep' && <SleepChoice step={step} set={set} />}
        {step.type === 'wait' && <span class="number"><input type="number" min="0.5" max="600" step="0.5" aria-label="Seconds" value={step.seconds} onInput={(e) => set({ ...step, seconds: Number(e.currentTarget.value) })} required />seconds</span>}
        {step.type === 'web' && <div class="web-step"><select aria-label="Kind of request" value={step.method} onChange={(e) => set({ ...step, method: e.currentTarget.value })}><option>GET</option><option>POST</option><option>PUT</option></select>
          <input type="url" aria-label="Web address" placeholder="http://192.168.1.20/on" value={step.url} onInput={(e) => set({ ...step, url: e.currentTarget.value })} required />
          {step.method !== 'GET' && <input aria-label="What to send" placeholder="What to send (optional)" value={step.body} onInput={(e) => set({ ...step, body: e.currentTarget.value })} />}
          <span class="help">For anything in your home that listens for web requests, even if Porchlight doesn’t know the brand.</span></div>}
      </div>
      <div class="step-tools">
        {home.user.role === 'owner' && step.type && step.type !== 'wait' && <button type="button" class="round" aria-label={`Try step ${n} now`} title="Try it now" onClick={() => attempt('activity.try', { step }, 'Sent')}><Play size={18} aria-hidden="true" /></button>}
        <button type="button" class="round" aria-label={`Move step ${n} up`} disabled={first} onClick={() => move(-1)}><ArrowUp size={18} aria-hidden="true" /></button>
        <button type="button" class="round" aria-label={`Move step ${n} down`} disabled={last} onClick={() => move(1)}><ArrowDown size={18} aria-hidden="true" /></button>
        <button type="button" class="round" aria-label={`Remove step ${n}`} onClick={remove}><Trash2 size={18} aria-hidden="true" /></button>
      </div>
    </li>
  );
}

export function StepList({ steps, home, roomId, onChange, empty }) {
  const move = (i, by) => { const next = [...steps]; [next[i], next[i + by]] = [next[i + by], next[i]]; onChange(next); };
  return <>
    {steps.length ? <ol class="steps">{steps.map((s, i) => <StepRow key={i} n={i + 1} step={s} home={home} roomId={roomId} first={i === 0} last={i === steps.length - 1} move={(by) => move(i, by)}
      set={(x) => onChange(steps.map((y, j) => (j === i ? x : y)))} remove={() => onChange(steps.filter((_, j) => j !== i))} />)}</ol> : <p class="muted">{empty}</p>}
    <Button tone="quiet" icon={Plus} onClick={() => onChange([...steps, {}])}>Add a step</Button>
  </>;
}
