import { MathUtils, Vector3 } from 'three';
import { worldPoint } from '../math.mjs';
import { neckline } from './shirt-collars.mjs';

const { sin, cos, hypot, PI } = Math;
const { clamp, smoothstep } = MathUtils;

// From the seam up along the neck, round the fold and down again outside. Each
// course: metres out from the ring round the neck, how far it follows that ring
// and not the seam, its height, and how far it goes along when the edge of the
// outer leaf comes to lie on the sweater.
const courses = [
  [-.004, .15, -.004, 0], [-.004, .62, .000, 0], [-.004, .92, .012, 0], [-.004, .96, .028, 0], [-.002, .96, .040, 0],
  [.002, .95, .0455, 0], [.007, .94, .046, 0], [.0105, .95, .042, .05], [.0125, .97, .034, .24], [.0135, 1, .022, .56],
  [.0135, 1, .010, .85], [.0135, 1, .001, 1], [.0105, 1, .002, 1],
];

// Knit up from the shoulder seam and turn the fabric over itself.
// The front dips under the jaw. Wide ribs run around the turn too.
export function foldedNeck(ctx) {
  const { grid, level, neck, main, trim } = ctx;
  const at = neckline(ctx), ribs = level ? 40 : 64, last = courses.length - 1;
  const room = worldPoint(ctx.figure.bones.head).y - neck.y, drop = clamp(.132 - room, .009, .042);
  const base = trim.clone().multiplyScalar(.69), hem = main.clone().multiplyScalar(.8);
  const angle = i => (i / ribs - 1) * PI, away = p => hypot(p.x, p.z - neck.z);
  function course(a, row) {
    const [out, share, h] = courses[row], q = at(a, .004, .001), front = cos(a);
    const r = clamp(hypot(q.x, q.z - neck.z - .018), .067, .079) + out;
    return q.lerp(new Vector3(r * sin(a), neck.y + h + .013 - front * .014 - drop * smoothstep(front, .05, .91) * (.93 + h * 2),
      neck.z + .022 + h * .21 + (r + .004) * front), share);
  }
  // Walk down the sweater from below the seam of its neckline until it passes
  // under the edge. On a deep chest that is further out than the ring.
  const rests = Array.from({ length: 2 * ribs }, (_, i) => {
    const a = angle(i), edge = course(a, last - 1), r = away(edge);
    const miss = p => Math.min(r - away(p), p.y - edge.y);
    let p = at(a, .034, .005), short = miss(p);
    for (let d = .038; short > 0 && d < .075; d += .004) {
      const next = at(a, d, .005), left = miss(next);
      p = left < 0 ? p.lerp(next, short / (short - left)) : next;
      short = left;
    }
    return { out: Math.max(-.006, away(p) - r), up: p.y - edge.y };
  });
  const rest = (i, key) => [-2, -1, 0, 1, 2].reduce((sum, k) => sum + rests.at((i + k) % rests.length)[key] / 5, 0);
  const edges = Array.from({ length: 2 * ribs + 1 }, (_, i) => ({ out: rest(i, 'out'), up: rest(i, 'up') }));
  // The inside of the fold is the side one sees next to the neck.
  for (const [from, to, under] of [[0, 4, true], [4, last, false]]) grid(2 * ribs, to - from, (u, v) => {
    const i = Math.round(u * 2 * ribs), row = from + Math.round(v * (to - from)), a = angle(i), p = course(a, row), share = courses[row][3];
    const out = edges[i].out * share + (i % 2 ? -.0007 : .0007);
    return p.set(p.x + out * sin(a), p.y + edges[i].up * share, p.z + out * cos(a));
  }, (u, v) => {
    const row = from + Math.round(v * (to - from));
    if (row < 2) return base;
    return (row === last ? hem : main).clone().multiplyScalar(1 + .055 * cos(2 * PI * ribs * u));
  }, { under });
}
