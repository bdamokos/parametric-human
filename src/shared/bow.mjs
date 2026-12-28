import { MathUtils, Vector3 } from 'three';

const { abs, cos, max, PI, sin } = Math;
const { clamp } = MathUtils;

// Tie two folded lengths of cloth. The loop of one lies in front of the
// loose end, the other behind. Their tips lean in slightly different
// directions and the two pinches run out before the rounded turns.
export function bow({ grid, level, simple }, { face, stand, lip, belt, sy, sx }, shade) {
  const fine = !level && !simple, across = fine ? 16 : 9, rows = fine ? 14 : 9;
  const base = stand(0, .42), scale = clamp(sx, .94, 1.05);
  const y = (base.y - belt - .007) / sy;
  const slope = clamp((face(0, y - .035, .003).z - base.z) / .04, .16, .64);
  const origin = face(0, y, .002);
  origin.z = max(base.z, origin.z, face(0, lip - .026, .004).z - .022 * slope) + .015;
  const point = (x, y, z) => new Vector3(x, y + .028 * x, z - slope * y).multiplyScalar(scale).add(origin);
  // Bring the band out from beneath the collar points into the knot.
  grid(16, 5, (u, v) => {
    const t = 2 * u - 1;
    return stand(.35 * t, .075 + .58 * v, .0016)
      .lerp(point(.024 * t, .017 * (v - .5), -.004), 1 - MathUtils.smoothstep(abs(t), .17, .87));
  }, shade?.(.69));
  for (const s of [-1, 1]) {
    function wing(u, v, layer, loose = false) {
      const a = 2 * v - 1;
      const pinch = sin(PI * (a + .14 * s) + (.44 - .52 * s) * u) * (1 - .65 * u);
      const spread = .0105 + (.016 + .0016 * s) * sin(1.63 * u) ** (1.21 - .19 * s);
      const half = spread * (loose ? .93 : 1);
      const lean = (loose ? -.0039 : .0021) * s;
      const length = (loose ? .049 - .0032 * s : .048 + .0018 * s)
        + (.0018 * s + .001) * a - .0023 * a ** 8;
      const x = s * (.006 + length * u);
      const y = half * a + u * lean - .0021 * sin(PI * u + s) + .0016 * s * u ** 3 * a;
      const z = .0042 * pinch + .0019 * cos(2 * PI * a + s * u) * (1 - u)
        + .0021 * (1 - a * a) - .0032 * s * u * a - (.0026 + .0015 * s) * u ** 3;
      return point(x, y, z + layer);
    }
    // Both sides of the loop are one continuous strip. The return
    // wraps half a circle before running back underneath the knot.
    const count = 2 * across + 6;
    grid(count, rows, (u, v) => {
      const i = Math.round(u * count), angle = PI * clamp((i - across) / 6, 0, 1);
      const t = Math.min(i, count - i, across) / across;
      const puff = .0049 + .0023 * sin(PI * t) - .0011 * (2 * v - 1) ** 4;
      const p = wing(t, v, .0033 * s + puff * cos(angle));
      p.x += s * puff * sin(angle);
      return p;
    }, (u, v) => shade?.((u > .55 ? .76 : 1.07) * (.9 + .18 * sin(PI * v))));
    grid(across + 2, rows, (u, v) => {
      const i = Math.round(u * (across + 2));
      const t = Math.min(i, across) / across, turn = max(0, i - across);
      const p = wing(t, v, -s * (.0037 + .0036 * t - .0008 * turn), true);
      p.x += s * .0007 * sin(.5 * PI * turn);
      return p;
    }, u => shade?.(u === 1 ? .57 : .98 - .14 * s));
  }
  // The narrow end winds vertically around the pinch. Roll the two
  // selvedges into the knot and leave a slight bias across its face.
  grid(fine ? 14 : 8, fine ? 26 : 16, (u, v) => {
    const w = 2 * u - 1, a = 2 * PI * v - PI;
    const y = .0141 * sin(a) * (1 + .081 * w);
    const x = (.0106 + .0019 * cos(a) ** 2) * w - .17 * y + .0012 * cos(a);
    const fold = .00135 * sin(PI * (1.32 * w + .58 * sin(a))) - .0024 * w ** 8;
    return point(x, y, .001 + (.0126 + fold) * cos(a));
  }, u => shade?.(.72 + .52 * sin(PI * u) ** .34));
}
