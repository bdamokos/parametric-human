// What a piercing leaves on the skin: a small dark hole round a wire, the shadow
// round a ball with the skin that it presses in, and hardly any redness. It goes into the picture of marks. The skin is
// painted when it is first drawn, so the piece tells the exact place later.
import { smooth } from '../skin/chart.mjs';

const { exp, hypot, max, min } = Math;
// How far from its hole a mark can reach, with room for the finer skin that the
// piece is placed on, in metres.
const REACH = .009;

/**
 * An item of paint for the holes near `points`. Set `holes` on it, as
 * { point, normal, foot, wire, dark, wide, fold }: the place on the skin in metres, the radius of what
 * lies on it in millimetres, or 0 for a hole with a `wire` of that thickness in it. A `dark`
 * one is inside a nostril, where the end of the wire is lost in the shade. A `wide` one is in
 * gristle, which stands open a little round the wire. One with `fold` is on the edge of a fold.
 */
export function markOf(points, { melanin }, reach = REACH) {
  // The same shade needs more pigment on dark skin.
  const shade = 1 + .5 * melanin;
  const press = (holes, p, n, out) => {
    for (const { point, normal, foot, wire = 1, dark = false, wide = false, fold = false } of holes) {
      const x = p[0] - point.x, y = p[1] - point.y, z = p[2] - point.z;
      if (foot) {
        // What light a ball keeps off: darkest where it touches the skin, and more of it below,
        // since most light comes from above. Nothing on the far side of a thin fold.
        const r = 1000 * hypot(x, y, z), here = fold ? 1 : smooth(-1.3 * foot, -.6 * foot, 1000 * (x * normal.x + y * normal.y + z * normal.z));
        if (r > 2 * foot || !here) continue;
        const far = r + .15 * max(-foot, min(foot, 1000 * y)), shadow = here * max(0, 1 - max(0, far - .6 * foot) / (1.1 * foot)) ** 1.3;
        // Pigment and blood alone would leave it orange. The tint of veins takes the red out.
        out[0] += 1.1 * shade * shadow;
        out[1] += .35 * shadow;
        out[2] += 1.6 * shadow;
        // It presses the skin in, which rises a little round it. A sharp fold gives way as a whole.
        if (fold) continue;
        out[3] += here * (.00003 * exp(-(((r - 1.35 * foot) / (.4 * foot)) ** 2)) - .00013 * smooth(1.3 * foot, .5 * foot, r));
        continue;
      }
      const high = x * n[0] + y * n[1] + z * n[2], faces = normal.x * n[0] + normal.y * n[1] + normal.z * n[2];
      if (faces < .1) continue;
      // Where a thin fold bends sharply, the way straight to the hole counts.
      const r = 1000 * (wide ? hypot(x, y, z) : hypot(x - high * n[0], y - high * n[1], z - high * n[2]));
      if (r > 2.4) continue;
      const hole = smooth(.65 * wire + .05, (wide ? .55 : .4) * wire, r);
      out[0] += 2.3 * shade * hole;
      out[1] += .5 * hole + .06 * smooth(.65 * wire + (wide ? 1 : .25), .5 * wire, r);
      out[3] -= .0001 * hole;
      if (dark) out[0] += 1.1 * shade * smooth(1.35, .5 * wire, r) * smooth(.5, .85, faces);
    }
  };
  // The skin over a bar between two holes stands up a little.
  const lift = ([a, b], p, out) => {
    const long = a.distanceTo(b), t = ((p[0] - a.x) * (b.x - a.x) + (p[1] - a.y) * (b.y - a.y) + (p[2] - a.z) * (b.z - a.z)) / long ** 2, on = max(0, min(1, t));
    const off = 1000 * hypot(p[0] - a.x - on * (b.x - a.x), p[1] - a.y - on * (b.y - a.y), p[2] - a.z - on * (b.z - a.z));
    out[3] += .0004 * exp(-((off / 1.5) ** 2)) * smooth(0, .3, on) * smooth(1, .7, on);
  };
  const item = {
    small: true, holes: [], close: [], raised: [], spots: points.map(p => [p.x, p.y, p.z, reach]),
    paint(p, n, out) { press(item.holes, p, n, out); },
    /**
     * The same `holes` on the finished skin, whose faces `near(point, reach)` finds and `uv` lays
     * flat. With a `bar` just under the skin between two holes, it stands up there.
     */
    settle(holes, near, uv, bar = false) {
      // In a deep navel two layers of skin share a place of the flat map. The first to be painted
      // counts there, so the nearest faces go first.
      const far = ({ corners }, point) => min(...corners.map(corner => corner.distanceTo(point)));
      const close = (point, reach, paint) => ({ point, reach, paint, faces: near(point, reach + .004).sort((a, b) => far(a, point) - far(b, point)).map(face => ({ ...face, flat: face.ids.map(id => [uv.getX(id), uv.getY(id)]) })) });
      item.close = holes.map(hole => {
        const { point, foot, wire, dark, wide } = hole;
        return close(point, .001 * (foot ? 2 * foot : max(.65 * wire + (wide ? 1 : .3), dark ? 1.4 : 0)), (p, n, out) => press([hole], p, n, out));
      });
      const ends = holes.map(hole => hole.point);
      item.raised = bar && ends.length === 2 ? [close(ends[0].clone().lerp(ends[1], .5), .6 * ends[0].distanceTo(ends[1]), (p, n, out) => lift(ends, p, out))] : [];
    },
  };
  return item;
}
