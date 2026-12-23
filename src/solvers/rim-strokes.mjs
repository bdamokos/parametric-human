// Strokes on the handrims of a wheelchair that already has its way through a
// scene. A hand on the rim turns with its wheel. When the wheels have gone as
// far as the arms reach, both hands let go and swing back for the next stroke.
import { clamp } from './footstep-plan.mjs';
import { handPoint } from './push-cycle.mjs';
import { blur } from './push-plan.mjs';

const HZ = 50;
// Seconds for the way back, and how far out the hands go on it.
const BACK = .5, OUT = .045;
const bump = x => Math.sin(Math.PI * clamp(x)) ** 2;

// From one angle to another with the speed of the rim at both ends.
function hermite(a, va, b, vb, x, span) {
  const y = 1 - x;
  return y * y * ((1 + 2 * x) * a + x * span * va) + x * x * ((1 + 2 * y) * b - y * span * vb);
}

/**
 * `spin(t)` gives the turn of both wheels in radians, { left, right }, from
 * second `from` to `until`. `reach` is { back, front, drop } of the arms.
 */
export function planStrokes({ spin, from, until, reach, chair: { rims, wheels: { fixed } } }) {
  const n = Math.max(1, Math.ceil((until - from) * HZ)), turned = Array.from({ length: n + 1 }, (_, i) => spin(Math.min(until, from + i / HZ)));
  const arc = reach.front - reach.back, middle = (reach.front + reach.back) / 2, holds = [];
  const gone = (a, b) => Math.max(...['left', 'right'].map(side => Math.abs(turned[b][side] - turned[a][side])));
  for (let a = 0; a <= n;) {
    let b = a;
    while (b < n && gone(a, b + 1) < .96 * arc) b++;
    const start = {};
    // Whatever the wheel does, the hand stays about the middle of its reach.
    for (const side of ['left', 'right']) start[side] = middle - (turned[b][side] - turned[a][side]) / 2;
    holds.push({ a, b, start });
    if (b >= n) break;
    a = Math.min(n, b + Math.round(BACK * HZ));
  }
  const rate = (side, i) => (turned[Math.min(n, i + 1)][side] - turned[Math.max(0, i - 1)][side]) * HZ / 2, speeds = turned.map((_, i) => Math.max(...['left', 'right'].map(side => Math.abs(rate(side, i)))));
  const busy = blur(speeds.map(v => clamp(v / 1.2)), 14), swing = blur(speeds.map((v, i) => holds.some(({ a, b }) => i > a && i < b) ? clamp(v / 2) : 0), 6);
  const geometry = { rimX: rims.x, rimRadius: rims.r, hubY: fixed.r, hubZ: fixed.z };
  const read = (list, x) => {
    const i = Math.min(n - 1, Math.floor(x)), u = x - i;
    return n ? list[i] + (list[i + 1] - list[i]) * u : list[0];
  };
  return {
    // Seconds at which the hands take hold.
    beats: holds.map(({ a }) => from + a / HZ),
    // How much the rider is at work, and pushes just now, from 0 to 1.
    effort(t) { const x = clamp((t - from) * HZ, 0, n); return { busy: read(busy, x), push: read(swing, x) }; },
    sample(t) {
      const x = clamp((t - from) * HZ, 0, n), now = spin(clamp(t, from, until)), state = {};
      let k = holds.length - 1;
      while (k && holds[k].a > x) k--;
      const hold = holds[k], next = holds[k + 1];
      for (const [side, S] of [['left', 'L'], ['right', 'R']]) {
        const on = ({ a, start }, wheel) => start[side] + wheel - turned[a][side];
        let angle = on(hold, now[side]), lift = 0, out = 0, grip = .8;
        if (next && x > hold.b) {
          const span = (next.a - hold.b) / HZ, u = (x - hold.b) / HZ / span;
          angle = hermite(on(hold, turned[hold.b][side]), rate(side, hold.b), next.start[side], rate(side, next.a), u, span);
          lift = -reach.drop * bump(u);
          out = OUT * bump(u);
          grip = .8 * Math.max(clamp(1 - u / .2), clamp((u - .82) / .18));
        }
        state[S] = { angle, lift, out, grip, point: handPoint(geometry, S, angle, lift, out) };
      }
      return state;
    },
  };
}
