// Follow the neck opening around the back, including the drop at the
// front of a V. Each contour is a fixed distance inside the pattern.
import { MathUtils, Vector3 } from 'three';

const { PI, sin, atan2 } = Math;
const step = .010;

// On a coarse cut the lowest vertex of the V can sit between two
// samples of the front panel. Start below the entire lip so no ray can
// pass through the opening and pick up the back of the shirt.
export function opening({ geometry, inset, neck }) {
  const { position } = geometry.attributes;
  let low = Infinity;
  for (let i = 0; i < position.count; i++) {
    if (inset[i] > .0001 || Math.abs(position.getX(i)) > .060 || position.getZ(i) < neck.z + .025) continue;
    const y = position.getY(i);
    if (y > neck.y - .19) low = Math.min(low, y);
  }
  return Number.isFinite(low) ? low : neck.y - .14;
}

// With `even`, small folds of the shirt at the cut edge are averaged out, for
// a turned collar that would repeat each of them in its roll.
export function neckline({ geometry, inset, neck }, even) {
  const { position, normal } = geometry.attributes, index = geometry.index.array;
  const rings = Array.from({ length: 9 }, () => []);
  const point = (attr, i) => new Vector3().fromBufferAttribute(attr, i);
  for (let k = 0; k < index.length; k++) {
    // Only the ascending half-edge contributes a sample at each crossing.
    const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1];
    if (inset[a] >= inset[b] || position.getY(a) < neck.y - .19 || Math.abs(position.getX(a)) > .155) continue;
    for (let i = Math.ceil(inset[a] / step); i < rings.length && i * step < inset[b]; i++) {
      const t = (i * step - inset[a]) / (inset[b] - inset[a]);
      const p = point(position, a).lerp(point(position, b), t);
      const n = point(normal, a).lerp(point(normal, b), t);
      rings[i].push({ p, n, angle: atan2(p.x, p.z - neck.z) });
    }
  }
  for (const ring of rings) {
    ring.sort((a, b) => a.angle - b.angle);
  }
  if (even) smooth(rings);
  for (const ring of rings) {
    const first = ring[0], last = ring.at(-1);
    ring.unshift({ ...last, angle: last.angle - 2 * PI });
    ring.push({ ...first, angle: first.angle + 2 * PI });
  }
  function sample(ring, angle, lift) {
    const j = ring.findIndex(p => p.angle > angle);
    const a = ring[j - 1], b = ring[j], t = (angle - a.angle) / (b.angle - a.angle);
    return a.p.clone().lerp(b.p, t).addScaledVector(a.n.clone().lerp(b.n, t).normalize(), lift);
  }
  return (angle, distance, lift = .002) => {
    if (angle === PI) angle = -PI;
    const i = Math.floor(distance / step);
    return sample(rings[i], angle, lift).lerp(sample(rings[i + 1], angle, lift), distance / step - i);
  };
}

// Average each ring over a few degrees. The edge itself can turn under where
// the neck meets the shoulder, so its normals come from the cloth farther out.
function smooth(rings) {
  const count = 96, reach = .16, flat = 3;
  const even = rings.map(ring => Array.from({ length: count }, (_, k) => {
    const angle = (2 * k / count - 1) * PI, p = new Vector3(), n = new Vector3();
    let total = 0;
    for (const s of ring) {
      const d = Math.abs(MathUtils.euclideanModulo(s.angle - angle + PI, 2 * PI) - PI) / reach;
      if (d >= 1) continue;
      const w = (1 - d * d) ** 2;
      p.addScaledVector(s.p, w);
      n.addScaledVector(s.n, w);
      total += w;
    }
    return total && { angle, p: p.divideScalar(total), n };
  }).filter(Boolean));
  even.forEach((ring, i) => {
    if (i < flat) for (const s of ring) s.n = even[flat].reduce((a, b) => Math.abs(a.angle - s.angle) < Math.abs(b.angle - s.angle) ? a : b).n;
    rings[i] = ring;
  });
}

// A rolled binding sewn to the cut edge. The centre of the rib stands
// proud of the two lines of stitching.
export function binding({ grid, level, trim }, at, width, stripe) {
  grid(level ? 36 : 64, 6, (u, v) => at((2 * u - 1) * PI, v * width, .0014 + .002 * sin(PI * v)),
    (_, v) => v === 2 / 3 && stripe ? stripe : trim);
}

// The two leaves meet at the back. The turn of the cloth rounds over
// the neck seam, then lies flat at the points and along the outer edge.
export function collar(ctx, at, { dye, start, spread, length, tipping, buttonDown, camp }) {
  const { grid, level, main, trim, button } = ctx;
  const edge = dye.clone().multiplyScalar(.69);
  const rows = level ? 6 : 10, cols = level ? 16 : 28;
  // Both parts of a camp collar start inside the cut edge, so no slit opens between them.
  const tuck = v => .006 * Math.max(0, 1 - v);
  for (const side of [-1, 1]) {
    const leaf = (t, v, lift = 0) => {
      // Concentrate the subdivisions where the point turns back up.
      const u = t * (.45 + .55 * t);
      const angle = MathUtils.lerp(start, PI, u) + spread * v * (1 - u) ** 3;
      // A camp collar lies flat and wide, and its roll starts low at the notch.
      const drop = MathUtils.lerp(camp ? .040 : .033, length, (1 - u) ** (camp ? 5 : 8));
      const turn = camp ? MathUtils.lerp(.35, 1, MathUtils.smoothstep(u, 0, .12)) : 1;
      const roll = .003 + .009 * turn * sin(PI * v ** .7) + (camp ? .002 * v - tuck(8 * v) : 0);
      return at(side * angle, drop * v, roll + lift);
    };
    if (camp) {
      // Revere below the notch, with the upper leaf turned over it.
      grid(8, 5, (u, v) => at(side * (.036 + .35 * u + (.035 + .29 * u) * v),
        (.017 + .047 * u) * v, .003 + .003 * sin(PI * v) - tuck(5 * v)),
      (u, v) => v === 1 || u === 1 ? trim : main);
    }
    grid(cols, rows, leaf, (u, v) => v === 1 || u === 0 ? edge : dye);
    if (tipping) grid(cols, 1, (u, v) => leaf(u, .80 + .075 * v, .0013), tipping);
    if (buttonDown) {
      const tip = leaf(.05, .715);
      tip.z += .0028;
      button(tip, .0043, buttonDown);
    }
  }
}
