// MIT code · CC0 1.0 procedural geometry. Light models of a cabin case on two
// wheels, with its handle pulled out, and of a backpack. Metres.
import { spinnerCase, travelPack, trolleyCase } from '../shared/luggage.mjs';
import { builder, DETAIL, dress, outline, v } from './parts.mjs';

export { spinnerCase, travelPack, trolleyCase };
export { moveAid } from './aid-model.mjs';

/**
 * The origin is on the floor under the wheels, +Y along the handle and +Z the
 * side of whoever pulls it, as it stands upright. With `spinnerCase` as the
 * `record` it stands on four casters, with +Z ahead and the origin under its
 * middle. `moveAid` puts it where a solver says and turns the wheels.
 */
export function createTrolleyCase({ record = trolleyCase, level = 'live', colors = {} } = {}) {
  const detail = DETAIL[level];
  if (!detail) throw RangeError('Unknown level ' + level);
  const { size: [w, h, d], wheels: { fixed, casters }, pull } = record, b = builder(detail), low = fixed ? fixed.r * 1.3 : 2 * casters.r + .014, high = low + h, round = 2 * detail.round;
  // The shell, rounded at every edge, behind the wheels.
  const middle = fixed ? fixed.z - d / 2 : 0, ring = (y, a, c) => outline(round, a, c, 5, (x, z) => v(x, y, middle + z)), edge = .035;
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
  if (fixed) for (const k of [-1, 1]) b.rod('plastic', [k * fixed.x, fixed.r * 1.9, fixed.z + .02], [k * fixed.x, fixed.r, fixed.z], .016);
  if (fixed) for (const k of [-1, 1]) b.rod('plastic', [k * fixed.x, 0, middle - d / 2 + .035], [k * fixed.x, low + .01, middle - d / 2 + .035], .011, .015);
  const materials = dress(colors, { shell: { color: '#2f4858', roughness: .45 } }), root = b.group(materials, 'case');
  const roll = (name, r, t) => {
    const wheel = builder(detail);
    wheel.lathe('tyre', [[-t, .4 * r], [-t, .86 * r], [-.6 * t, r], [.6 * t, r], [t, .86 * r], [t, .4 * r]]);
    wheel.lathe('mark', [[-t * 1.1, 0], [-t * 1.1, .42 * r], [t * 1.1, .42 * r], [t * 1.1, 0]]);
    return wheel.group(materials, name);
  };
  // Each caster turns in its fork about an upright pin, and its wheel in the fork.
  if (casters) for (const [name, ahead] of [['caster', 1], ['rear', -1]]) for (const [side, k] of [['left', 1], ['right', -1]]) {
    const { x, z, r, trail } = casters, arm = builder(detail);
    arm.rod('plastic', [0, 2 * r + .003, 0], [0, low + .012, 0], .017);
    for (const s of [-1, 1]) arm.rod('plastic', [s * .0125, 2 * r + .004, -.1 * trail], [s * .0125, r, -trail], .0045, .009);
    const fork = arm.group(materials, `${name}_${side}_fork`), wheel = roll(`${name}_${side}`, r, .008);
    fork.position.set(k * x, 0, ahead * z);
    wheel.position.set(0, r, -trail);
    fork.add(wheel);
    root.add(fork);
  }
  if (fixed) for (const [name, k] of [['fixed_left', 1], ['fixed_right', -1]]) {
    const group = roll(name, fixed.r, .011);
    group.position.set(k * (fixed.x + .02), fixed.r, fixed.z);
    root.add(group);
  }
  return finish(root, materials);
}

/**
 * A backpack that stands on the floor. The origin is on the floor under its
 * middle, with the straps towards -Z, where whoever pushes it on stands.
 */
export function createTravelPack({ record = travelPack, level = 'live', colors = {} } = {}) {
  const detail = DETAIL[level];
  if (!detail) throw RangeError('Unknown level ' + level);
  const { size: [w, h, d], loop } = record, b = builder(detail), round = 2 * detail.round;
  // Rows from the floor up: height, and shares of the width and depth.
  const sack = (material, rows, z, deep, wide = w) => {
    const rings = rows.map(([y, a, c]) => outline(round, a * wide / 2, c * deep / 2, 3.2, (x, p) => v(x, y * h, z + p))), cap = (ring, up) => { const dot = ring.map(() => v(0, up ? rows.at(-1)[0] * h : 0, z)); return up ? [dot] : [dot]; };
    b.loft(material, [...cap(rings[0], false), ...rings, ...cap(rings.at(-1), true)]);
  };
  sack('shell', [[0, .8, .8], [.015, .93, .92], [.06, 1, 1], [.3, 1, 1], [.6, .97, .96], [.8, .91, .85], [.92, .78, .66], [.98, .55, .42], [1, .3, .2]], 0, .8 * d);
  // The pocket on the front, and its zip.
  sack('pocket', [[.03, .7, .5], [.06, .8, .9], [.2, .82, 1], [.38, .8, .9], [.47, .7, .5]], .37 * d, .26 * d);
  const front = .5 * d + .001;
  b.tube('plastic', [[-.26 * w, .4 * h, front - .012], [0, .43 * h, front - .006], [.26 * w, .4 * h, front - .012]], .003, { fillet: .03 });
  const dome = [-.47, -.42, -.3, 0, .3, .42, .47].map((x, i) => [x * w, h * [.45, .68, .86, .95, .86, .68, .45][i], .03 * d]);
  b.tube('plastic', dome, .0035, { fillet: .06 });
  // Two straps down the back, and the loop to carry it by.
  for (const k of [-1, 1]) {
    const line = [[.13, .93, -.2], [.2, .8, -.44], [.26, .55, -.5], [.29, .3, -.47], [.33, .08, -.4]].map(([x, y, z]) => v(k * x * w, y * h, z * d));
    b.strap('strap', line, v(.024, 0, 0));
  }
  const { height: y, half, radius } = loop;
  b.tube('strap', [[-half - .008, .94 * h, 0], [-half, y, 0], [half, y, 0], [half + .008, .94 * h, 0]], radius, { fillet: .025 });
  const materials = dress(colors, { shell: { color: '#3c4a3f', roughness: .85 }, pocket: { color: '#344138', roughness: .85 }, strap: { color: '#23282a', roughness: .9 } });
  return finish(b.group(materials, 'pack'), materials);
}

function finish(root, materials) {
  root.userData.materials = materials;
  root.userData.dispose = () => {
    root.traverse(o => o.geometry?.dispose());
    Object.values(materials).forEach(m => m.dispose());
  };
  return root;
}
