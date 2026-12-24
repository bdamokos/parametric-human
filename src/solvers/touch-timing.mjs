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

// How far along a stroke each key lies, from 0 to 1, so that the hand moves
// evenly. Keys on the same spot count once.
export function evenly(keys) {
  const out = { keys: [keys[0]], marks: [0] };
  for (const key of keys.slice(1)) {
    const gone = Math.hypot(...key.position.map((x, k) => x - out.keys.at(-1).position[k]));
    if (gone < 1e-4) continue;
    out.marks.push(out.marks.at(-1) + gone);
    out.keys.push(key);
  }
  const whole = out.marks.at(-1);
  return whole ? { ...out, marks: out.marks.map(x => x / whole) } : out;
}

// A way round the body: offsets at even steps between setting out and arriving,
// zero at both ends and slow to begin with, with a smooth line through them.
export const STEPS = 7;
export function detourAt(nodes, u) {
  const x = u * (STEPS + 1), i = Math.min(STEPS, Math.floor(x)), t = x - i, at = k => nodes[(k < 0 ? -k : k > STEPS + 1 ? 2 * STEPS + 2 - k : k) - 1] ?? [0, 0, 0];
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
  return b.map((_, k) => {
    const m = .5 * (c[k] - a[k]), n = .5 * (d[k] - b[k]), s = c[k] - b[k];
    return b[k] + t * (m + t * (3 * s - 2 * m - n + t * (m + n - 2 * s)));
  });
}

const part = (u, from, to) => jerk((u - from) / (to - from));
// A reach is fastest before halfway and slows down for the contact.
const HASTE = .3;
const haste = u => { u = Math.max(0, Math.min(1, u)); return u * (1 + HASTE - HASTE * u); };
const unhaste = share => (1 + HASTE - Math.sqrt((1 + HASTE) ** 2 - 4 * HASTE * share)) / (2 * HASTE);
// Seconds that the head arrives before the hand and the trunk before it, and
// that both come back later than the hand.
const LEAD = { head: .13, trunk: .1 };
export const LINGER = .15;

// Nobody strokes like a machine: after the first stroke the hand turns a little
// early and takes a little more or less time. Seconds and shares of the path at
// each turn, for strokes of half a cycle.
function strokes(cycles, period) {
  const count = Math.ceil(2 * cycles), vary = (k, step) => (k * step) % 1, paces = Array.from({ length: count }, (_, k) => k ? .85 + .3 * vary(k, .618) : 1);
  const pace = cycles * period / paces.reduce((sum, x, k) => sum + x * Math.min(1, 2 * cycles - k), 0), turns = [{ at: 0, x: 0 }];
  paces.forEach((x, i) => {
    const k = i + 1, short = k > 1 && k < 2 * cycles ? .25 * vary(k, .414) : 0;
    turns.push({ at: turns.at(-1).at + pace * x, x: k % 2 ? 1 - short : short });
  });
  return turns;
}

export function timing({ path, start = 0, reach = .8, hold, leave = .9, cycles = 2, period = .5, loop = false }) {
  // A stroke sets in as the hand comes down, and the hand leaves out of it.
  const lap = path ? Math.min(.12, .2 * reach, .2 * leave) : 0, stroke = path ? cycles * period : 0;
  const still = hold ?? (path ? 0 : .4), contact = start + reach, release = contact + Math.max(0, stroke - 2 * lap) + still, end = release + leave;
  // Back and forth ends where it began, a loop runs round.
  const turns = path && !loop ? strokes(cycles, period) : null;
  const along = t => {
    const s = Math.max(0, Math.min(stroke, t - contact + lap));
    if (loop) return cycles * jerk(s / stroke) % 1;
    const k = Math.max(1, turns.findIndex(({ at }) => at >= s - 1e-9)), [from, to] = [turns[k - 1], turns[k]];
    return from.x + (to.x - from.x) * (.5 - .5 * Math.cos(Math.PI * Math.min(1, (s - from.at) / (to.at - from.at))));
  };
  // From 0 to 1 while something goes on.
  const over = (t, from, seconds) => seconds > 0 ? Math.max(0, Math.min(1, (t - from) / seconds)) : +(t >= from);
  // The body sets out with the hand or earlier, gets there first and comes back last.
  const ahead = early => {
    const from = Math.min(start, Math.max(0, start - early));
    return t => part(haste(over(t, from, contact - Math.min(early, reach / 2) - from)), 0, 1) - part(haste(over(t, release + LINGER, leave)), 0, 1);
  };
  const head = ahead(LEAD.head), trunk = ahead(LEAD.trunk);
  return {
    start, reach, contact, release, hold: still, end,
    // The moment when the hand has gone this share of the way there, or of the way back.
    moment: (leaving, share) => leaving ? release + leave * unhaste(1 - share) : start + reach * unhaste(share),
    // How far head and trunk come to meet the hand, how much weight they then
    // put on it, and how far the eyes glance at it.
    body(t) {
      if (t <= Math.min(0, start) || t >= end + LINGER) return null;
      const glance = over(t, Math.min(start, Math.max(0, start - .2)), .16), back = over(t, contact + .15, .3);
      return { head: head(t), trunk: trunk(t), rest: jerk(over(t, contact + .02, .3)) - jerk(over(t, release - .1, .3)), eyes: jerk(glance) * (1 - .7 * jerk(back)) * (1 - jerk(over(t, release, .3))) };
    },
    sample({ keys, marks, up, lift, detour }, t) {
      if (t < start || t === start && reach || t >= end) return null;
      const there = haste(over(t, start, reach)), back = t > release ? haste(over(t, release, leave)) : 0, share = back ? 1 - back : there;
      const x = path ? along(t) : 0, i = Math.max(0, marks.findLastIndex(mark => mark <= x)), k = Math.min(keys.length - 1, i + 1), key = keys[i], next = keys[k], u = k > i ? (x - marks[i]) / (marks[k] - marks[i]) : 0;
      let position = mix(key.position, next.position, u);
      // The last third of the way also comes down on the place, in one movement.
      const weight = back ? 1 - jerk(back) : jerk(there), near = Math.max(0, 1 - (1 - weight) / .35), height = 1 - near * near;
      position = position.map((p, k) => p + height * lift * up[k]);
      const spec = { ...key, position, quaternion: turn(key.quaternion, next.quaternion, u), digits: mix(key.digits, next.digits, u), weight };
      // Shoulder and elbow lead, the wrist follows. The fingers hang loose until
      // the hand is near, and curl again as it leaves. As shares of the weight.
      if (weight > 0 && weight < 1) {
        const parts = back ? [1 - part(back, 0, .88), 1 - part(back, .08, 1), 1 - part(back, .04, .7)] : [part(there, 0, .92), part(there, .06, 1), part(there, .4, 1)];
        const [shoulder, wrist, fingers] = parts.map(x => x / weight);
        spec.shares = { shoulder, wrist, fingers };
      }
      const way = share < 1 && detour?.[back ? 1 : 0];
      if (way) spec.swing = detourAt(way, share);
      // Skin and cloth spring back as the hand lifts off. Hair stands higher, and
      // glasses slip back slowly.
      const pressed = Math.max(0, 1 - height * lift / .004), combed = Math.max(0, 1 - height * lift / .03);
      const kinds = [[part => part.push, combed], [part => part.front, 1 - jerk(back)], [part => !part.push && !part.front, pressed]];
      const dent = [[key.dent, 1 - u], [next.dent, u]].flatMap(([parts = [], share]) => kinds.map(([kind, much]) => [parts.filter(kind), share * much]))
        .filter(([parts, share]) => parts.length && share).map(([parts, share]) => ({ parts, share }));
      if (dent.length) spec.dent = dent;
      else delete spec.dent;
      return spec;
    },
  };
}
