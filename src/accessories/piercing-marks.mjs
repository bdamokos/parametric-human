// What a piercing leaves on the skin: a small press, redness round the hole and
// the shade at the foot of a ball. It goes into the picture of marks. The skin is
// painted when it is first drawn, so the piece tells the exact place later.
import { smooth } from '../skin/chart.mjs';

const { hypot, max } = Math;
// How far from its hole a mark can reach, with room for the finer skin that the
// piece is placed on, in metres.
const REACH = .0075;

/**
 * An item of paint for the holes near `points`. Set `holes` on it, as
 * { point, normal, foot }: the place on the skin in metres, and the radius of what lies
 * on it in millimetres, or 0 for a bare hole.
 */
export function markOf(points, { melanin }, reach = REACH) {
  // The same shade needs more pigment on dark skin.
  const shade = 1 + .5 * melanin;
  const item = {
    small: true, holes: [], spots: points.map(p => [p.x, p.y, p.z, reach]),
    paint(p, n, out) {
      for (const { point, normal, foot } of item.holes) {
        const x = p[0] - point.x, y = p[1] - point.y, z = p[2] - point.z, high = x * n[0] + y * n[1] + z * n[2];
        if (normal.x * n[0] + normal.y * n[1] + normal.z * n[2] < .1) continue;
        const r = 1000 * hypot(x - high * n[0], y - high * n[1], z - high * n[2]);
        if (r > foot + 2.4) continue;
        const near = foot ? smooth(foot + .75, foot * .7, r) : smooth(.95, .3, r);
        out[0] += (foot ? .42 : .75) * shade * near;
        out[1] += (foot ? .26 : .34) * smooth(max(1.3, foot + 1.2), max(.5, foot * .8), r);
        // Pressed in under the foot, with a low rim round it.
        out[3] += .001 * (.05 * smooth(foot + 2.2, foot + 1.2, r) - (foot ? .2 : .26) * smooth(foot + 1.1, foot * .6 + .2, r));
      }
    },
  };
  return item;
}
