// How bright and how white a group of lights is through the day. The screen draws the same curve the lights follow.
//
// A group has max and min (percent), cool and warm (kelvin), `rise` and `set` (minutes from sunrise and sunset, so they move with the
// seasons) and `earliest`, the minute of the day before which the evening never starts, or null.
// Between two of sunrise, noon, sunset and midnight the sun goes along a parabola, the way Home Assistant's Adaptive Lighting counts it:
// 1 at noon, 0 at sunrise and sunset, -1 in the middle of the night.
export const DAY = 1440;
export const LIMITS = { brightness: [1, 100], white: [1800, 6500], rise: [60, 660], set: [780, 1410] };
export const DEFAULTS = { max: 100, min: 1, cool: 5500, warm: 2000, rise: 0, set: 0, earliest: null, hold: 10 };
/** For a home without a town, or where the sun doesn't come up or go down today. The same hours count as light in time.js. */
export const PLAIN_DAY = { rise: 7 * 60, set: 19 * 60 };

const clamp = (x, [min, max]) => Math.min(max, Math.max(min, x));

/** When this group's day starts and ends, in minutes. `held` says that `earliest` decided the end. */
export function dayOf(group, sun) {
  const from = clamp(sun.rise + group.rise, LIMITS.rise);
  const set = clamp(sun.set + group.set, LIMITS.set);
  const held = group.earliest !== null && group.earliest > set;
  return { from, to: held ? group.earliest : set, held };
}

/** Where the sun is, from -1 to 1. */
export function sunAt(minute, { from, to }) {
  const half = (to - from) / 2;
  const noon = from + half;
  if (minute >= from && minute <= to) return 1 - ((minute - noon) / half) ** 2;
  const night = DAY / 2 - half;
  const away = Math.abs(minute - noon); // from noon, going either way
  const toMidnight = DAY / 2 - Math.min(away, DAY - away);
  return (toMidnight / night) ** 2 - 1;
}

/** What the lights do at a minute of the day: { brightness, ct }, not rounded. */
export function lightAt(group, sun, minute) {
  const p = sunAt(minute, dayOf(group, sun));
  return {
    brightness: p >= 0 ? group.max : group.min + (group.max - group.min) * (1 + p),
    ct: group.warm + (group.cool - group.warm) * Math.max(0, p),
  };
}
