import { MathUtils, Vector3 } from 'three';
import { overlapSide, pressStud, shade } from './coat-details.mjs';
import { collarEdge } from './coat-lapel.mjs';
import { buttonhole, cuff } from './coat-lapel-buttons.mjs';
import { opening } from './shirt-collars.mjs';
import { stayed } from '../shared/stays.mjs';
import { styling } from './styling-hooks.mjs';

const { atan2, cos, sin, PI } = Math;
const { lerp, smoothstep } = MathUtils;

// Keep front fasteners clear of the cut edge. Rays above it would find
// the back of the jacket, especially on the smaller patterns.
export const throat = ctx => .47 * (opening(ctx) - ctx.belt - .003) / (ctx.neck.y - ctx.belt);

// Wrap the vent around the cut sleeve before attaching the strap. The
// denim button works through a stitched slit, the canvas strap snaps.
export function strap(ctx, side, stud, thread, denim = false) {
  const { grid, main, level, simple } = ctx;
  const wrist = cuff(ctx, side, ctx.spec.sleeve);
  const surface = (x, y, h = 0) => wrist(.74 + x / .05, .016 + y, h);
  const width = denim ? .034 : .062;
  const edge = (u, v, h) => {
    const corner = (2 * v - 1) ** 6 * (denim ? .001 : .006);
    const x = lerp(.013 - width, .013 - corner, u);
    const y = (v - .5) * (denim ? .027 : .021);
    return surface(x, y, h + .0013 * sin(PI * v) + .0007 * sin(PI * u));
  };
  grid(10, 6, (u, v) => edge(u, v, .0008), (u, v) =>
    shade(main, !v || v === 1 || u === 1 ? .75 : 1.08));
  if (!level && !simple) {
    for (const y of [.105, .865]) grid(12, 1, (u, v) => edge(.955 * u, y + .028 * v, .00115), thread);
    grid(1, 8, (u, v) => edge(.941 + .014 * u, .105 + .76 * v, .00115), thread);
    if (denim) {
      for (const d of [.0035, .026]) grid(52, 1, (u, v) =>
        wrist(1.02 + (2 * PI - .75) * u, d + .00065 * v, .00045), thread);
    }
  }
  if (denim) buttonhole(ctx, (x, y, h) => surface(x - .005, y, .0028 + h), main, .016, .002);
  pressStud(ctx, (x, y, h) => surface(x, y, .0045 + h), .0066, stud);
}

// The narrow band around the neck of an open front, in one piece for each side. Both
// run on to the edge of their front, past the middle, and end there in a seam: cut
// through with the coat they would be left with ragged ends.
export function openStand(ctx, stand, cloth, cols, depth = .003) {
  const { grid, on, neck, shoulder, spec } = ctx, hand = overlapSide(ctx), lap = spec.fastening.line(.4, hand) * shoulder.x / .18, middle = stand(0, 1).z - neck.z;
  for (const s of [-1, 1]) on(s, () => stayed(grid, .04, () => {
    const from = atan2(s === hand ? lap : -lap, middle) + s * .012, at = (u, v, inside) => stand(lerp(from, s * PI, u ** 1.4), v, inside);
    grid(cols, 5, at, (_, v) => shade(cloth, !v ? .68 : .91));
    // One looks at its inner side where it ends in front. At the nape the collar of a shirt lies there.
    grid(cols >> 1, 5, (u, v) => at(.35 * u, v, depth), shade(cloth, .7), { under: true });
    grid(cols, 2, (u, v) => at(u, 1, depth * v), (_, v) => shade(cloth, .91 - .2 * v));
    grid(2, 5, (u, v) => at(0, v, depth * u), u => shade(cloth, .91 - .2 * u));
  }));
}

// A two-piece collar. The points are pressed down, the roll is free and
// a second seam holds the narrow band to the back neck.
export function turnDown(ctx, face, { start, tip, cloth, thread, snap }) {
  if (ctx.options.collar === 'up') return styling.poppedCasualCollar(ctx, { start, tip, cloth, thread, snap });
  const { grid, level, simple, button, shoulder, belt, neck } = ctx;
  const fine = !level && !simple, cols = fine ? 32 : 18, rows = fine ? 12 : 7;
  const at = collarEdge(ctx), low = throat(ctx);
  const radial = a => new Vector3(sin(a), 0, cos(a));
  function stand(a, v, inside = 0) {
    const p = at(a, .018 * (1 - v), .0038);
    p.y += .007 * v;
    return p.addScaledVector(radial(a), .002 * v - inside);
  }
  if (ctx.open) openStand(ctx, stand, cloth, cols);
  else grid(2 * cols, 5, (u, v) => stand(PI * (2 * u - 1), v), (_, v) => shade(cloth, !v ? .68 : .91));
  function fall(s, u, v, lift = 0) {
    const t = u * (.51 + .49 * u), a = s * lerp(start, PI, t);
    const front = 1 - smoothstep(Math.abs(a), .69, 1.49);
    const bend = at(a + s * .23 * front, .012, .012);
    const edge = at(a + s * .43 * front, .045, .0036);
    if (front) {
      const x = lerp(tip[0], .103, 1 - (1 - t) ** 9);
      const y = lerp(tip[1], low - .021, 1 - (1 - t) ** 8);
      edge.lerp(face(s * x, y, .0045), front);
    }
    const p = stand(a, 1).lerp(bend, v).lerp(bend.lerp(edge, v), v);
    const y = .47 * (p.y - belt) / (neck.y - belt);
    if (front && y < low) {
      const z = face(.18 * p.x / shoulder.x, y, .0045 + .005 * sin(PI * v)).z;
      p.z += Math.max(0, z - p.z) * front * smoothstep(low - y, 0, .018);
    }
    return p.addScaledVector(radial(a), lift + .0021 * sin(PI * v));
  }
  // One continuous fall across the nape, so a highlight on the
  // leather can cross the centre back without a break in the normal.
  const whole = ctx.spec.weave === 'leather' && !ctx.parts && !ctx.open;
  const dye = (u, v) => shade(cloth, !u || v === 1 ? .84 : 1 + .091 * sin(PI * v));
  if (whole) grid(2 * cols, rows,
    (u, v) => fall(u < .5 ? -1 : 1, 1 - Math.abs(2 * u - 1), v),
    (u, v) => dye(1 - Math.abs(2 * u - 1), v));
  for (const s of [-1, 1]) {
    const leaf = (u, v, lift) => fall(s, u, v, lift);
    if (!whole) grid(cols, rows, leaf, dye);
    grid(2, rows, (u, v) => leaf(0, v, -.0032 * u), u => shade(cloth, 1 - .51 * u), { under: true });
    grid(cols, 2, (u, v) => leaf(u, 1, -.0032 * v), (_, v) => shade(cloth, 1 - .51 * v), { under: true });
    if (fine) {
      grid(cols, 1, (u, v) => leaf(.02 + .98 * u, .927 + .016 * v, .0007), thread);
      grid(1, rows, (u, v) => leaf(.016 + .005 * u, .94 * v, .0007), thread);
    }
    if (snap) button(leaf(.046, .845, .003), .0063, snap, .88);
  }
}

// The flight jacket rib tapers to zero height beside the zipper. On the
// down jacket the padded binding swells towards the back of the neck. The hem
// of the rib is sewn down into the coat, so that it stays closed over a raised
// shoulder. It stands up beside the neck as it does behind it, where the coat
// itself lies almost level.
export function neckBand(ctx, padded = false) {
  const { grid, level, simple, trim } = ctx;
  const at = collarEdge(ctx), ribs = level || simple ? 38 : 68;
  const profile = [...padded ? [[.031, .002], [.028, .003]] : [[.034, -.007], [.031, .003]], [.024, .004], [.014, .006],
    [.005, .006], [.001, .005], [0, .004], [0, .002]];
  grid(ribs * 2, profile.length - 1, (u, v) => {
    const a = (2 * u - 1) * PI, turn = smoothstep(Math.abs(a), .045, 1);
    const [d, h] = profile[Math.round(v * (profile.length - 1))];
    const loft = padded ? .0055 * sin(PI * v) : v && .003 * sin(a) ** 2 * (1 - smoothstep(v, .2, .6)) - .00055 * cos(2 * PI * ribs * u);
    const p = at(a, d, h + loft * turn);
    if (!padded) {
      const rise = turn * smoothstep(v, .1, .88), side = sin(a) ** 2;
      p.y += (.0055 + .009 * side + .004 * smoothstep(Math.abs(a), 1.6, 2.6)) * rise;
      p.x += (.005 - .004 * side) * sin(a) * rise;
      p.z += .005 * cos(a) * rise;
    }
    return p;
  }, (u, v) => shade(trim, !v || v === 1 ? .63 : padded ? 1 : .98 - .092 * cos(2 * PI * ribs * u)));
}
