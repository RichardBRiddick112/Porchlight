export function rgbToHs(r, g, b) {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (!max || !d) return { h: 0, s: 0 };
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = Math.round(h * 60);
  return { h: (h + 360) % 360, s: Math.round((d / max) * 100) };
}

export function hsToRgb({ h, s }) {
  const f = (n) => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * (1 - (s / 100) * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

export function xyToHs(x, y) {
  if (!y) return { h: 0, s: 0 };
  const X = x / y;
  const Z = (1 - x - y) / y;
  const lin = [X * 1.656492 - 0.354851 - Z * 0.255038, -X * 0.707196 + 1.655397 + Z * 0.036152, X * 0.051713 - 0.121364 + Z * 1.01153];
  const top = Math.max(...lin);
  const [r, g, b] = lin.map((v) => Math.max(0, v / top)).map((v) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return rgbToHs(r, g, b);
}

/** The other way round. A lamp that can't make the exact color picks the nearest one itself. */
export function hsToXy(color) {
  const [r, g, b] = hsToRgb(color).map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const X = r * 0.664511 + g * 0.154324 + b * 0.162028;
  const Y = r * 0.283881 + g * 0.668433 + b * 0.047685;
  const Z = r * 0.000088 + g * 0.07231 + b * 0.986039;
  const four = (v) => Math.round(v / (X + Y + Z) * 10_000) / 10_000;
  return { x: four(X), y: four(Y) };
}

export const miredToKelvin = (m) => Math.round(1e6 / m);
export const kelvinToMired = (k) => Math.round(1e6 / k);
export const fromByte = (v, max = 255) => Math.max(1, Math.round((v / max) * 100));
export const toByte = (pct, max = 255) => Math.max(1, Math.round((pct / 100) * max));
