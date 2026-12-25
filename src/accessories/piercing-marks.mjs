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
 * { point, normal, foot, wire, dark }: the place on the skin in metres, the radius of what
 * lies on it in millimetres, or 0 for a hole with a `wire` of that thickness in it. A `dark`
 * one is inside a nostril, where the end of the wire is lost in the shade.
 */
export function markOf(points, { melanin }, reach = REACH) {
  // The same shade needs more pigment on dark skin.
  const shade = 1 + .5 * melanin;
  const item = {
    small: true, holes: [], spots: points.map(p => [p.x, p.y, p.z, reach]),
    paint(p, n, out) {
      for (const { point, normal, foot, wire = 1, dark = false } of item.holes) {
        const x = p[0] - point.x, y = p[1] - point.y, z = p[2] - point.z, high = x * n[0] + y * n[1] + z * n[2];
        if (normal.x * n[0] + normal.y * n[1] + normal.z * n[2] < .1) continue;
        const r = 1000 * hypot(x - high * n[0], y - high * n[1], z - high * n[2]);
        if (r > foot + 2.4) continue;
        if (foot) {
          const under = smooth(foot + .2, foot * .4, r);
          out[0] += .55 * shade * under;
          out[1] += .16 * under;
          out[3] -= .00006 * under;
          continue;
        }
        const hole = smooth(.65 * wire + .15, .45 * wire, r);
        out[0] += 1.7 * shade * hole;
        out[1] += .3 * hole + .1 * smooth(.65 * wire + .6, .5 * wire, r);
        out[3] -= .0001 * hole;
        if (dark) out[0] += 1.8 * shade * smooth(2.4, .5 * wire, r);
      }
    },
  };
  return item;
}
