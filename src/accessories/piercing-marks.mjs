// What a piercing leaves on the skin: a small dark hole round a wire, the shade right
// at the foot of a ball, and hardly any redness. It goes into the picture of marks. The skin is
// painted when it is first drawn, so the piece tells the exact place later.
import { smooth } from '../skin/chart.mjs';

const { hypot } = Math;
// How far from its hole a mark can reach, with room for the finer skin that the
// piece is placed on, in metres.
const REACH = .009;

/**
 * An item of paint for the holes near `points`. Set `holes` on it, as
 * { point, normal, foot, wire, dark, wide }: the place on the skin in metres, the radius of what
 * lies on it in millimetres, or 0 for a hole with a `wire` of that thickness in it. A `dark`
 * one is inside a nostril, where the end of the wire is lost in the shade. A `wide` one is in
 * gristle, which stands open a little round the wire.
 */
export function markOf(points, { melanin }, reach = REACH) {
  // The same shade needs more pigment on dark skin.
  const shade = 1 + .5 * melanin;
  const item = {
    small: true, holes: [], spots: points.map(p => [p.x, p.y, p.z, reach]),
    paint(p, n, out, near, texel = 0) {
      for (const { point, normal, foot, wire = 1, dark = false, wide = false } of item.holes) {
        const x = p[0] - point.x, y = p[1] - point.y, z = p[2] - point.z, high = x * n[0] + y * n[1] + z * n[2];
        const faces = normal.x * n[0] + normal.y * n[1] + normal.z * n[2];
        if (faces < .1) continue;
        // Where a thin fold bends sharply, the way straight to the hole counts.
        const r = 1000 * (wide ? hypot(x, y, z) : hypot(x - high * n[0], y - high * n[1], z - high * n[2]));
        if (r > foot + 2.4) continue;
        if (foot) {
          const under = smooth(foot + .2, foot * .4, r);
          out[0] += .55 * shade * under;
          out[1] += .16 * under;
          out[3] -= .00006 * under;
          continue;
        }
        // At least a texel wide, or it would fall between two of them.
        const open = wide ? .25 : 0, hole = smooth(Math.max(.65 * wire + .05 + 1.6 * open, wide ? texel : 0), .4 * wire + open, r);
        out[0] += 2.3 * shade * hole;
        out[1] += .5 * hole + .06 * smooth(.65 * wire + .25, .5 * wire, r);
        out[3] -= .0001 * hole;
        if (dark) out[0] += 1.1 * shade * smooth(1.35, .5 * wire, r) * smooth(.5, .85, faces);
      }
    },
  };
  return item;
}
