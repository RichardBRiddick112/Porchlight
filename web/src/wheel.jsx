// The color wheel of a light, and the one for lights that only go from warm to cool white.
import { useEffect, useRef, useState } from 'preact/hooks';
import { colorName } from './words.js';

const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const tone = (ct) => (ct < 3000 ? 'Cozy' : ct < 4300 ? 'Neutral' : 'Daylight');
const WARM = [255, 180, 94];
const PLAIN = [255, 241, 220];
const COOL = [190, 217, 255];
const mix = (a, b, t) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(' ')})`;
/** About what a white looks like on a screen. */
export const whiteLook = (ct) => (ct < 4300 ? mix(WARM, PLAIN, clamp((ct - 2200) / 2100, 0, 1)) : mix(PLAIN, COOL, clamp((ct - 4300) / 2200, 0, 1)));
/** The same mix as the wheel: white in the middle, the full color at the edge. */
const colorLook = ({ h, s }) => `hsl(${h} 100% ${100 - s / 2}%)`;

/** The color a light has now, or undefined for one that can't change it. */
export function lightLook(d) {
  const { color, colorMode, ct } = d.state;
  if (d.caps.includes('color') && color && (colorMode !== 'white' || !d.caps.includes('ct'))) return colorLook(color);
  return d.caps.includes('ct') || d.caps.includes('color') ? whiteLook(ct ?? 2700) : undefined;
}

/** A round field to drag a dot in. It follows the finger straight away, and sends at a pace small devices can keep up with. */
function Wheel({ kind, label, value, look, name, spot, at, step, limits, onChange }) {
  const [held, setHeld] = useState(null);
  const box = useRef();
  const sent = useRef(0);
  const timer = useRef();
  const rest = useRef();
  useEffect(() => () => { clearTimeout(timer.current); clearTimeout(rest.current); }, []);
  const shown = held ?? value;
  const send = (v) => { sent.current = Date.now(); onChange(v); };
  const move = (v) => {
    setHeld(v);
    clearTimeout(rest.current);
    clearTimeout(timer.current);
    if (Date.now() - sent.current > 300) send(v); else timer.current = setTimeout(() => send(v), 300);
  };
  const letGo = () => { clearTimeout(rest.current); rest.current = setTimeout(() => setHeld(null), 900); };
  const point = (e) => {
    const r = box.current.getBoundingClientRect();
    const [x, y] = [(e.clientX - r.left) / r.width * 2 - 1, (e.clientY - r.top) / r.height * 2 - 1];
    const far = Math.max(1, Math.hypot(x, y));
    move(at(x / far, y / far, shown));
  };
  const [x, y] = spot(shown);
  return <div class="wheel-box">
    <p class="slider-top"><span>{label}</span><output>{name(shown)}</output></p>
    <div ref={box} class={`wheel wheel-${kind}`} role="slider" tabIndex={0} aria-label={label} aria-valuemin={limits[0]} aria-valuemax={limits[1]} aria-valuenow={Math.round(limits[2](shown))} aria-valuetext={name(shown)}
      onPointerDown={(e) => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); point(e); }}
      onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) point(e); }}
      onPointerUp={letGo} onPointerCancel={letGo}
      onKeyDown={(e) => { const next = step(e.key, shown); if (next) { e.preventDefault(); move(next); letGo(); } }}>
      <i aria-hidden="true" style={{ left: `${50 + x * 50}%`, top: `${50 + y * 50}%`, background: look(shown) }} />
    </div>
  </div>;
}

/** Every color: around for the color itself, and from the middle outwards for how strong it is. */
export const ColorWheel = ({ color, onChange }) => <Wheel kind="color" label="Color" value={color} look={colorLook} limits={[0, 359, (c) => c.h]}
  name={(c) => { const n = colorName(c); return n.replace(/^./, (x) => x.toUpperCase()); }}
  spot={({ h, s }) => [Math.sin(h * Math.PI / 180) * s / 100, -Math.cos(h * Math.PI / 180) * s / 100]}
  at={(x, y, was) => { const s = Math.round(Math.hypot(x, y) * 100); return { h: s ? Math.round(Math.atan2(x, -y) * 180 / Math.PI + 360) % 360 : was.h, s }; }}
  step={(key, { h, s }) => ({ ArrowRight: { h: (h + 5) % 360, s }, ArrowLeft: { h: (h + 355) % 360, s }, ArrowUp: { h, s: clamp(s + 5, 0, 100) }, ArrowDown: { h, s: clamp(s - 5, 0, 100) } })[key]}
  onChange={onChange} />;

/** Whites from warm on the left to cool on the right, as far as this light goes. */
export const WhiteWheel = ({ ct, min, max, onChange }) => <Wheel kind="white" label="White" value={clamp(ct, min, max)} look={whiteLook} limits={[min, max, (v) => v]}
  name={tone} spot={(v) => [(v - min) / (max - min) * 2 - 1, 0]}
  at={(x) => Math.round((min + (x + 1) / 2 * (max - min)) / 10) * 10}
  step={(key, v) => { const by = { ArrowRight: 100, ArrowUp: 100, ArrowLeft: -100, ArrowDown: -100 }[key]; return by && clamp(v + by, min, max); }}
  onChange={(v) => onChange(clamp(v, min, max))} />;
