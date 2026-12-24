import { Color, MathUtils, Vector3 } from 'three';
import { frontTurn, overlapSide, shade } from './coat-details.mjs';
import { collarEdge, waistTurn } from './coat-lapel.mjs';
import { standPattern } from './coat-lapel-shirt.mjs';
import { facedPanel } from './notions.mjs';
import { opening } from './shirt-collars.mjs';

const { sin, cos, PI, max } = Math;
const { lerp, smoothstep } = MathUtils;
export const black = new Color('#0c0d11');

// Draft the roll line once. Its lower end is the leading edge of the
// forepart, its crossing is the point of the bib, and the top turns into
// the collar. The amount of overlap is a physical button allowance.
export function draft(ctx, face) {
  const { shoulder, neck, belt } = ctx;
  const sx = shoulder.x / .18, sy = (neck.y - belt) / .47;
  const start = .104, turn = .389, at = collarEdge(ctx);
  const roll = y => {
    if (y <= start) return lerp(-.032, -.0105, smoothstep(y, .064, start)) / sx;
    const t = (y - start) / (turn - start);
    return .066 * t + .008 * sin(PI * t) - .0105 * (1 - t) ** 2 / sx;
  };
  let low = start, high = turn;
  for (let i = 0; i < 14; i++) {
    const y = (low + high) / 2;
    if (roll(y) < 0) low = y;
    else high = y;
  }
  return { face, sx, sy, belt, start, turn, at, roll, cross: high, hand: overlapSide(ctx),
    rolls: new Map(), lip: (opening(ctx) - belt) / sy, stand: standPattern(ctx, at) };
}

// At the waist the two halves of the facing meet on the very same
// stitches. Above the button the leading edge disappears into the roll.
export function forepart(ctx, { face, sx, hand, start, cross, roll }) {
  const seam = waistTurn(ctx), cols = frontTurn.length - 1;
  ctx.grid(cols, ctx.level || ctx.simple ? 16 : 28, (u, v) => {
    const [x, h] = frontTurn[Math.round(cols * u)];
    const y = v * cross;
    const p = face(hand * (roll(y) + x / sx), y, lerp(h, -.0004, smoothstep(y, start, cross)));
    const stitch = seam.get(Math.fround(p.x)), d = p.y - ctx.belt;
    if (stitch && d < .023) p.z = lerp(stitch.z + d * stitch.slope, p.z, smoothstep(d, .004, .023));
    return p;
  }, u => shade(ctx.main, !u ? .61 : u < .16 ? .87 : 1.015));
}

const radial = a => new Vector3(sin(a), 0, cos(a));

// Each side is one piece of silk, with a centre back seam and no gorge.
// u crosses the roll, v goes from the waist to the nape. The facing
// grows to its fullest width over the chest, then narrows over the stand.
export function shawl({ grid, level, simple }, cut, s) {
  const { face, sx, sy, belt, start, turn, roll, at, hand, lip } = cut;
  const fine = !level && !simple;
  const cols = fine ? 16 : 10, chest = fine ? 36 : 20, bend = fine ? 12 : 7, nape = fine ? 20 : 12;
  const rows = chest + bend + nape;
  const angle = (u, v) => s * lerp(1.28 + .07 * u, PI, v);
  function front(u, t) {
    const y = lerp(start, turn, t), edge = roll(y);
    const width = .002 + .0735 * (1 - Math.exp(-7 * t)) * (1 - .41 * t ** 1.5 - .12 * t ** 4);
    const x = edge + width * u;
    // Keep the underlap pressed until it emerges beyond the outer edge.
    const free = s === hand ? 1 : smoothstep(x + edge, -.004, .012);
    const ridge = .0105 * sin(PI * u ** .57) * (1 - u) ** 1.4;
    const height = .0038 + smoothstep(t, .02, .38) *
      (.0062 * (1 - u) ** 2 + ridge + .0013 * sin(PI * u ** 2));
    return face(s * x, y, lerp(-.0006, height, free));
  }
  function back(u, t) {
    const a = angle(u, t);
    const p = at(a, .003 + .036 * u ** 1.16, .004);
    // At the shoulder the seam already rises over the trapezius. Keep
    // the roll low and close there, building the stand up at the nape.
    const rise = smoothstep(t, .32, .78);
    p.y += (.0035 + .0075 * rise) * (1 - smoothstep(u, 0, .94));
    const stand = (.0044 + .0046 * rise) * (1 - u);
    return p.addScaledVector(radial(a), stand + .0036 * sin(PI * u));
  }
  // Carry both end tangents through the hollow beside the clavicle. On
  // a fuller figure a straight chord here would dive through the shoulder.
  function shoulder(u, t) {
    const p = front(u, 1), q = back(u, 0);
    const a = p.clone().lerp(front(u, .94), -1.74);
    const b = q.clone().lerp(back(u, .075), -1.62);
    const r = 1 - t;
    p.multiplyScalar(r ** 3).addScaledVector(a, 3 * t * r * r)
      .addScaledVector(b, 3 * r * t * t).addScaledVector(q, t ** 3);
    const y = (p.y - belt) / sy;
    if (y < lip) {
      const z = face(p.x / sx, y, .004 + .009 * (1 - u)).z;
      p.z += max(0, z - p.z) * smoothstep(t, 0, .35) * smoothstep(lip - y, 0, .015);
    }
    return p;
  }
  function leaf(u, v) {
    const j = Math.round(rows * v);
    if (j <= chest) return front(u, j / chest);
    if (j < chest + bend) return shoulder(u, (j - chest) / bend);
    return back(u, (j - chest - bend) / nape);
  }
  const facing = facedPanel(cut, s, cols, bend, shoulder);
  grid(cols, rows, (u, v) => {
    const j = Math.round(rows * v) - chest;
    return j >= 0 && j <= bend ? facing(u, j / bend) : leaf(u, v);
  }, u => shade(black, .96 + .17 * sin(PI * u ** .66)));
  // Turn in both edges. At the nape the inner return becomes the stand.
  for (const edge of [0, 1]) {
    const ends = Array.from({ length: rows + 1 }, (_, j) => {
      const p = leaf(edge, j / rows);
      if (j <= chest) {
        const q = face(p.x / sx, (p.y - belt) / sy, .0003);
        return { p, q, out: new Vector3(s * (edge ? 1 : -1), 0, 0) };
      }
      const t = max(0, (j - chest - bend) / nape), a = angle(edge, t);
      const around = smoothstep(j, chest, chest + bend);
      const normal = radial(a * around);
      const q = edge ? p.clone().addScaledVector(normal, -.0035) :
        p.clone().addScaledVector(normal, -.009).lerp(at(a, .013, .004), around);
      const out = new Vector3(s * (edge ? 1 : -1), 0, 0).lerp(new Vector3(0, edge ? -1 : 1, 0), around);
      return { p, q, out };
    });
    grid(edge ? 2 : 4, rows, (u, v) => {
      const { p, q, out } = ends[Math.round(v * rows)];
      return p.clone().lerp(q, u).addScaledVector(out, .0009 * sin(PI * u));
    }, u => shade(black, .95 - .56 * u), { under: !edge });
  }
}
