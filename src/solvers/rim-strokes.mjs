// Strokes on the handrims of a wheelchair that already has its way through a
// scene. A hand on the rim turns with its wheel. When the wheels have gone as
// far as the arms reach, both hands let go and swing back for the next stroke.
import { clamp } from './footstep-plan.mjs';
import { handPoint } from './push-cycle.mjs';
import { blur } from './push-plan.mjs';
import { smoothstep as smooth } from './vectors.mjs';

const HZ = 50;
// Seconds for the way back, and how far out the hands go on it.
const BACK = .5, OUT = .045;
// Only at some speed do the hands drop below the rim on the way back, with the
// wheels in radians per second. Slower, they go back along the rim, a little
// off it from the first moment to the last.
const DROPS = [4, 6], ALONG = { lift: .014, out: .022 };
// Seconds in which a hand gets from the rim to the lap, and soon keeps pace
// with the rim no more.
const AWAY = .65, SLOW = .12;
const bump = x => Math.sin(Math.PI * clamp(x)) ** 2;

// From one angle to another with the speed of the rim at both ends.
function hermite(a, va, b, vb, x, span) {
  const y = 1 - x;
  return y * y * ((1 + 2 * x) * a + x * span * va) + x * x * ((1 + 2 * y) * b - y * span * vb);
}

/**
 * `spin(t)` gives the turn of both wheels in radians, { left, right }, from
 * second `from` to `until`. `reach` is { back, front, drop } of the arms.
 * During `glides`, [[from, until], …] at least twice `AWAY` long, the chair
 * rolls on by itself and the hands are in the lap.
 */
export function planStrokes({ spin, from, until, reach, glides = [], chair: { rims, wheels: { fixed } } }) {
  const n = Math.max(1, Math.ceil((until - from) * HZ)), turned = Array.from({ length: n + 1 }, (_, i) => spin(Math.min(until, from + i / HZ)));
  const arc = reach.front - reach.back, middle = (reach.front + reach.back) / 2, holds = [];
  const gone = (a, b) => Math.max(...['left', 'right'].map(side => Math.abs(turned[b][side] - turned[a][side])));
  const pauses = glides.map(times => times.map(t => clamp(Math.round((t - from) * HZ), 0, n)));
  for (let a = 0; a <= n;) {
    const pause = pauses.find(([, end]) => end > a), stop = pause ? pause[0] : n;
    let b = a;
    while (b < stop && gone(a, b + 1) < .96 * arc) b++;
    const start = {};
    // Whatever the wheel does, the hand stays about the middle of its reach.
    for (const side of ['left', 'right']) start[side] = middle - (turned[b][side] - turned[a][side]) / 2;
    // A last stroke before a glide has to be worth it.
    const glide = Boolean(pause) && b + 2 * BACK * HZ > stop;
    holds.push({ a, b, start, glide });
    if (b >= n) break;
    a = glide ? pause[1] : Math.min(n, b + Math.round(BACK * HZ));
  }
  const rolls = i => holds.some(({ b, glide }, k) => glide && i > b && i < (holds[k + 1]?.a ?? n));
  const rate = (side, i) => (turned[Math.min(n, i + 1)][side] - turned[Math.max(0, i - 1)][side]) * HZ / 2, speeds = turned.map((_, i) => Math.max(...['left', 'right'].map(side => Math.abs(rate(side, i)))));
  const busy = blur(speeds.map((v, i) => rolls(i) ? 0 : clamp(v / 1.2)), 14), swing = blur(speeds.map((v, i) => holds.some(({ a, b }) => i > a && i < b) ? clamp(v / 2) : 0), 6);
  const geometry = { rimX: rims.x, rimRadius: rims.r, hubY: fixed.r, hubZ: fixed.z };
  const read = (list, x) => {
    const i = Math.min(n - 1, Math.floor(x)), u = x - i;
    return n ? list[i] + (list[i + 1] - list[i]) * u : list[0];
  };
  const resting = x => {
    let k = holds.length - 1;
    while (k && holds[k].a > x) k--;
    const { b, glide } = holds[k], end = holds[k + 1]?.a ?? Infinity;
    return glide ? Math.min(smooth((x - b) / HZ / AWAY), smooth((end - x) / HZ / AWAY)) : 0;
  };
  return {
    // Seconds at which the hands take hold.
    beats: holds.map(({ a }) => from + a / HZ),
    // How much the rider is at work, and pushes just now, from 0 to 1.
    effort(t) { const x = clamp((t - from) * HZ, 0, n); return { busy: read(busy, x), push: read(swing, x) }; },
    // How far the hands are in the lap, from 0 to 1.
    lap(t) { return resting(clamp((t - from) * HZ, 0, n)); },
    sample(t) {
      const x = clamp((t - from) * HZ, 0, n), now = spin(clamp(t, from, until)), state = {};
      let k = holds.length - 1;
      while (k && holds[k].a > x) k--;
      const hold = holds[k], next = holds[k + 1];
      for (const [side, S] of [['left', 'L'], ['right', 'R']]) {
        const on = ({ a, start }, wheel) => start[side] + wheel - turned[a][side];
        let angle = on(hold, now[side]), lift = 0, out = 0, grip = .8;
        if (hold.glide && x > hold.b) {
          // Let go and slow down, or come up to the speed of the rim.
          const gone = (x - hold.b) / HZ, left = next ? (next.a - x) / HZ : Infinity, run = s => SLOW * (1 - Math.exp(-s / SLOW));
          angle = gone < left ? on(hold, turned[hold.b][side]) + rate(side, hold.b) * run(gone) : next.start[side] - rate(side, next.a) * run(left);
          grip = .8 * clamp(1 - Math.min(gone, left) / .12);
        } else if (next && x > hold.b) {
          const span = (next.a - hold.b) / HZ, u = (x - hold.b) / HZ / span;
          angle = hermite(on(hold, turned[hold.b][side]), rate(side, hold.b), next.start[side], rate(side, next.a), u, span);
          const quick = clamp((speeds[hold.b] - DROPS[0]) / (DROPS[1] - DROPS[0]));
          lift = (ALONG.lift - quick * (ALONG.lift + reach.drop)) * bump(u);
          out = (1 - quick) * ALONG.out * smooth(Math.min(u, 1 - u) / .25) + quick * OUT * bump(u);
          grip = .8 * Math.max(clamp(1 - u / .2), clamp((u - .82) / .18));
        }
        state[S] = { angle, lift, out, grip, point: handPoint(geometry, S, angle, lift, out) };
      }
      return state;
    },
  };
}
