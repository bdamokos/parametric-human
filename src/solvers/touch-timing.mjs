// The course of one touch in time: reach out, meet the surface, hold or stroke,
// leave. A pure function of time over solved contacts.
import { Quaternion } from 'three';

const jerk = u => { u = Math.max(0, Math.min(1, u)); return u * u * u * (10 - 15 * u + 6 * u * u); };
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
const turn = (a, b, t) => new Quaternion().fromArray(a).slerp(new Quaternion().fromArray(b), t).toArray();

// Points along a path of [across, up] offsets, a few millimetres apart.
export function spread(path, loop = false, step = .006) {
  const line = loop ? [...path, path[0]] : path, points = [line[0]];
  for (let i = 1; i < line.length; i++) {
    const n = Math.max(1, Math.ceil(Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]) / step));
    for (let k = 1; k <= n; k++) points.push(mix(line[i - 1], line[i], k / n));
  }
  return points;
}

// A way round the body: offsets at even steps between setting out and arriving,
// zero at both ends, with a smooth line through them.
export const STEPS = 7;
export function detourAt(nodes, u) {
  const x = u * (STEPS + 1), i = Math.min(STEPS, Math.floor(x)), t = x - i, at = k => nodes[k - 1] ?? [0, 0, 0];
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return b.map((_, k) => {
    const m = .5 * (c[k] - a[k]), n = .5 * (d[k] - b[k]), s = c[k] - b[k];
    return b[k] + t * (m + t * (3 * s - 2 * m - n + t * (m + n - 2 * s)));
  });
}

export function timing({ path, start = 0, reach = 1.1, hold, leave = 1, cycles = 2, period = .5, loop = false }) {
  const stroke = path ? cycles * period : 0, still = hold ?? (path ? 0 : 1), contact = start + reach, release = contact + stroke + still;
  // Back and forth ends where it began, a loop runs round.
  const along = t => {
    const u = Math.max(0, Math.min(stroke, t - contact)) / period;
    return loop ? cycles * jerk(u / cycles) % 1 : .5 - .5 * Math.cos(2 * Math.PI * u);
  };
  return {
    start, reach, contact, release, hold: still, end: release + leave,
    sample({ keys, up, open, lift, detour }, t) {
      if (t < start || t === start && reach || t >= release + leave) return null;
      const out = t < contact ? (t - start) / reach : t > release ? 1 - (t - release) / leave : 1;
      const x = path ? along(t) * (keys.length - 1) : 0, i = Math.min(keys.length - 1, Math.floor(x)), next = keys[Math.min(keys.length - 1, i + 1)], u = x - i;
      const key = keys[i];
      let position = mix(key.position, next.position, u), digits = mix(key.digits, next.digits, u);
      // The arm arrives over the place first, then the hand comes down.
      const weight = out < 1 ? jerk(out / .86) : 1, height = out < 1 ? 1 - jerk((out - .4) / .6) : 0;
      position = position.map((p, k) => p + height * lift * up[k]);
      if (height) digits = mix(digits, open, height);
      const spec = { ...key, position, quaternion: turn(key.quaternion, next.quaternion, u), digits, weight };
      const way = out < 1 && detour?.[t < contact ? 0 : 1];
      if (way) spec.swing = detourAt(way, out);
      // At rest the hand follows the place itself.
      if (out === 1) delete spec.still;
      else if (x > i) spec.still = { position: mix(key.still.position, next.still.position, u), quaternion: turn(key.still.quaternion, next.still.quaternion, u) };
      // Skin and cloth spring back as the hand lifts off. Hair stands higher.
      const pressed = Math.max(0, 1 - height * lift / .004), combed = Math.max(0, 1 - height * lift / .03);
      const dent = [[key.dent, 1 - u], [next.dent, u]].flatMap(([parts = [], share]) => [[parts.filter(part => !part.push), share * pressed], [parts.filter(part => part.push), share * combed]])
        .filter(([parts, share]) => parts.length && share).map(([parts, share]) => ({ parts, share }));
      if (dent.length) spec.dent = dent;
      else delete spec.dent;
      return spec;
    },
  };
}
