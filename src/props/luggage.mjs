// MIT code · CC0 1.0 procedural geometry. A light model of a cabin case on two
// wheels, with its handle pulled out. Metres.
import { trolleyCase } from '../shared/luggage.mjs';
import { builder, DETAIL, dress, outline, v } from './parts.mjs';

export { trolleyCase };
export { moveAid } from './aids.mjs';

/**
 * The origin is on the floor under the wheels, +Y along the handle and +Z the
 * side of whoever pulls it, as it stands upright. `moveAid` puts it where a solver says and turns
 * the wheels.
 */
export function createTrolleyCase({ record = trolleyCase, level = 'live', colors = {} } = {}) {
  const detail = DETAIL[level];
  if (!detail) throw RangeError('Unknown level ' + level);
  const { size: [w, h, d], wheels: { fixed }, pull } = record, b = builder(detail), low = fixed.r * 1.3, high = low + h, round = 2 * detail.round;
  // The shell, rounded at every edge, behind the wheels.
  const middle = fixed.z - d / 2, ring = (y, a, c) => outline(round, a, c, 5, (x, z) => v(x, y, middle + z)), edge = .035;
  const steps = detail.bend, end = up => Array.from({ length: steps + 1 }, (_, i) => {
    const t = Math.PI / 2 * i / steps, inset = edge * (1 - (up ? Math.cos(t) : Math.sin(t))), y = up ? high - edge + edge * Math.sin(t) : low + edge - edge * Math.cos(t);
    return ring(y, w / 2 - inset, d / 2 - inset);
  });
  const shell = [...end(false), ...end(true)], cap = (y, up) => { const r = ring(y, w / 2 - edge, d / 2 - edge), dot = r.map(() => v(0, y, middle)); return up ? [r, dot] : [dot, r]; };
  b.loft('shell', [cap(low, false)[0], ...shell, cap(high, true)[1]]);
  // The zip and the ribs of the front.
  const seam = middle - .012;
  b.tube('plastic', [[-w / 2 - .001, low + .04, seam], [-w / 2 - .001, high - .03, seam], [-w / 2 + .04, high + .001, seam], [w / 2 - .04, high + .001, seam], [w / 2 + .001, high - .03, seam], [w / 2 + .001, low + .04, seam]], .0045, { fillet: .04 });
  for (const x of [-.27, -.09, .09, .27]) b.tube('shell', [[x * w, low + .06, middle - d / 2 + .001], [x * w, high - .06, middle - d / 2 + .001]], .006, { fillet: .01 });
  // The handle comes out of the back.
  const back = pull.z, side = pull.half;
  for (const k of [-1, 1]) {
    b.rod('metal', [k * side, high - .02, back], [k * side, high + .55 * (pull.length - high), back], .0085);
    b.rod('metal', [k * side, high + .5 * (pull.length - high), back], [k * side, pull.length - .015, back], .0065);
  }
  b.tube('grip', [[-side, pull.length - .03, back], [-side, pull.length, back], [side, pull.length, back], [side, pull.length - .03, back]], pull.radius, { fillet: .02 });
  b.tube('plastic', [[-.07, high, middle], [-.06, high + .025, middle], [.06, high + .025, middle], [.07, high, middle]], .007, { fillet: .02 });
  for (const k of [-1, 1]) b.rod('plastic', [k * fixed.x, fixed.r * 1.9, fixed.z + .02], [k * fixed.x, fixed.r, fixed.z], .016);
  for (const k of [-1, 1]) b.rod('plastic', [k * fixed.x, 0, middle - d / 2 + .035], [k * fixed.x, low + .01, middle - d / 2 + .035], .011, .015);
  const materials = dress(colors, { shell: { color: '#2f4858', roughness: .45 } }), root = b.group(materials, 'case');
  for (const [name, k] of [['fixed_left', 1], ['fixed_right', -1]]) {
    const wheel = builder(detail), t = .011;
    wheel.lathe('tyre', [[-t, .4 * fixed.r], [-t, .86 * fixed.r], [-.6 * t, fixed.r], [.6 * t, fixed.r], [t, .86 * fixed.r], [t, .4 * fixed.r]]);
    wheel.lathe('mark', [[-t * 1.1, 0], [-t * 1.1, .42 * fixed.r], [t * 1.1, .42 * fixed.r], [t * 1.1, 0]]);
    const group = wheel.group(materials, name);
    group.position.set(k * (fixed.x + .02), fixed.r, fixed.z);
    root.add(group);
  }
  root.userData.materials = materials;
  root.userData.dispose = () => {
    root.traverse(o => o.geometry?.dispose());
    Object.values(materials).forEach(m => m.dispose());
  };
  return root;
}
