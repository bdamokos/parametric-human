// Finer skin for bare feet. The base has edges of 15 mm on the heel and up to 30 mm on
// the sole, against 5 mm on the toes, so that heel and arch would show their corners.
import { plain } from '../geometry.mjs';

const { abs, max, min, hypot } = Math;
// In metres: the skin below this height over the floor is that of the foot, edges on the
// sole get no longer than the first number, higher up they may be longer by so much per
// metre, and an edge as short as the second stays whole however it bends.
const HIGH = .13, SOLE = .035, LONG = .0085, MORE = .11, SHORT = .005;
// An edge stays whole when its middle lies this near to the round surface.
const FLAT = 1.5e-4;
// How far a middle may come out, and how near to the floor skin lies on it.
const MOST = .0025, ON = .003;

/** How far the middle of an edge comes out of it, for skin that is as round as its two normals say. */
const outOf = (p, q, n, m) => ((q[0] - p[0]) * (m[0] - n[0]) + (q[1] - p[1]) * (m[1] - n[1]) + (q[2] - p[2]) * (m[2] - n[2])) / 8;
const at = (a, i) => [a.getX(i), a.getY(i), a.getZ(i)];

/** What ../detail.mjs asks to draw the bare feet of the resting base round. */
export function roundFeet({ geometry }) {
  const points = plain(geometry.userData.fullPosition ?? geometry.attributes.position);
  let floor = Infinity;
  for (let i = 1; i < points.length; i += 3) floor = min(floor, points[i]);
  const low = (body, i, j) => max(body.getY(i), body.getY(j)) - floor < HIGH;
  // Skin on the floor stays on it.
  const middle = (p, q, n, m) => {
    const way = [0, 1, 2].map(k => n[k] + m[k]), size = hypot(...way) || 1, out = max(-MOST, min(MOST, outOf(p, q, n, m))) / size;
    const centre = [0, 1, 2].map(k => (p[k] + q[k]) / 2 + out * way[k]), least = min(p[1], q[1]);
    if (least - floor < ON) centre[1] = max(centre[1], least);
    return centre;
  };
  return {
    low,
    // The resting base alone decides, so that all bare feet have the same points.
    edges: ({ position, normal }) => (i, j) => {
      if (!low(position, i, j)) return false;
      const p = at(position, i), q = at(position, j), long = hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      return long > SHORT && (long > LONG + MORE * max(0, (p[1] + q[1]) / 2 - floor - SOLE) || abs(outOf(p, q, at(normal, i), at(normal, j))) > FLAT);
    },
    middle: (body, normal, i, j) => middle(at(body, i), at(body, j), at(normal, i), at(normal, j)),
  };
}
