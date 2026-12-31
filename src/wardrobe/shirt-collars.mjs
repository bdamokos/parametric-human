// Follow the neck opening around the back, including the drop at the
// front of a V. Each contour is a fixed distance inside the pattern.
import { MathUtils, Vector3 } from 'three';
import { edgeLine, neckShape } from './neck-shape.mjs';

const { PI, abs, sin, atan2, max, min } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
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
  const rings = Array.from({ length: 12 }, () => []);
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
    let i = 0, j = ring.length - 1;
    while (i < j) {
      const mid = i + j >> 1;
      if (ring[mid].angle > angle) j = mid; else i = mid + 1;
    }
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

// Contours of the pattern lie almost twice as far apart along the crest of the
// shoulder as in front of it. Here a distance is the actual one to the nearest
// point of the cut edge.
const tables = new WeakMap();
function measured(at) {
  if (!tables.has(at)) {
    const angle = i => (i / 72 - 1) * PI, seam = Array.from({ length: 144 }, (_, i) => at(angle(i), 0, 0));
    // How far each contour, 10 mm apart in the pattern, is from the cut edge.
    tables.set(at, seam.map((_, i) => {
      const far = [0];
      for (let k = 1; k < 11; k++) {
        const p = at(angle(i), k * step, 0);
        far.push(max(far[k - 1] + .001, Math.sqrt(min(...seam.map(q => p.distanceToSquared(q))))));
      }
      return far;
    }));
  }
  const table = tables.get(at);
  const inset = (far, distance) => {
    const found = far.findIndex(d => d >= distance), k = found < 0 ? 10 : max(1, found);
    return min(.1, step * (k - 1 + (distance - far[k - 1]) / (far[k] - far[k - 1])));
  };
  // The lip of the cut edge faces any way. Which way is up shows further in.
  return (angle, distance) => {
    const a = MathUtils.euclideanModulo(angle + PI, 2 * PI) - PI, x = (a / PI + 1) * 72, i = Math.floor(x);
    const [d, e] = [distance, max(distance, .008)].map(far => lerp(inset(table[i % 144], far), inset(table[(i + 1) % 144], far), x - i));
    return { p: at(a, d, 0), up: at(a, e, .01).sub(at(a, e, 0)).normalize() };
  };
}

// The neckline by actual distances. Along the sides of a V the contours of the
// pattern crowd together: a band of 20 mm would shrink to 3 there and sink into the cloth.
export function trueNeckline(ctx) {
  const lay = measured(neckline(ctx));
  return (angle, distance, lift = .002) => {
    const { p, up } = lay(angle, distance);
    return p.addScaledVector(up, lift);
  };
}

// A layer that lies over the garment without following every ridge of it: the
// middle of a stretch along the seam, raised over its highest ridge.
function draped(at, angle, distance, lift, span = .08) {
  const spots = [-1, -.5, 0, .5, 1].map(d => ({ share: (1 - .5 * abs(d)) / 3.5, ...measured(at)(angle + d * span, distance) }));
  const p = new Vector3(), up = new Vector3();
  for (const spot of spots) { p.addScaledVector(spot.p, spot.share); up.addScaledVector(spot.up, spot.share); }
  up.normalize();
  return p.addScaledVector(up, lift + max(...spots.map(spot => up.dot(spot.p) - up.dot(p))));
}

// A rolled binding sewn to the cut edge. The centre of the rib stands
// proud of the two lines of stitching.
export function binding({ grid, level, trim }, at, width, stripe) {
  grid(level ? 36 : 64, 6, (u, v) => at((2 * u - 1) * PI, v * width, .0014 + .002 * sin(PI * v)),
    (_, v) => v === 2 / 3 && stripe ? stripe : trim);
}

// Even out a row of points round the neck. A mean cuts a bend short; the mean
// of what it misses brings it back. The row runs on straight past its two ends.
function evened(row, width) {
  const last = row.length - 1, reach = 3 * width, share = Array.from({ length: 2 * reach + 1 }, (_, k) => Math.exp(-.5 * ((k - reach) / width) ** 2));
  const total = share.reduce((sum, w) => sum + w);
  const mean = points => points.map((_, i) => share.reduce((sum, w, k) => {
    const j = i + k - reach, end = clamp(j, 0, last);
    return j === end ? sum.addScaledVector(points[j], w) : sum.addScaledVector(points[end], 2 * w).addScaledVector(points[2 * end - j], -w);
  }, new Vector3()).divideScalar(total));
  const rough = mean(row), missed = mean(row.map((p, i) => p.clone().sub(rough[i])));
  return rough.map((p, i) => p.add(missed[i]));
}

// A shirt collar in one piece: a stand up the neck, the turn, and a leaf that
// falls over the neck seam to the shoulders and ends in a point on either side
// of the opening. `stand` is its height at the opening and at the back.
export function collar(ctx, at, { dye, start, spread, length, tipping, camp, stand = [.016, .031] }) {
  const { grid, level, main, trim } = ctx, shape = neckShape(ctx.figure, ctx.body);
  const edge = dye.clone().multiplyScalar(.69), inside = dye.clone().multiplyScalar(.86);
  const half = level ? 20 : 40, rise = level ? 3 : 5, turn = 4, fall = level ? 7 : 14, spare = new Vector3();
  const top = edgeLine(shape, { front: at(0, 0, 0).y + .06, back: at(PI, 0, 0).y + stand[1], room: .010, floor: a => at(a, 0, 0).y + (abs(a) > 1 ? .016 : 0) });
  const clear = (p, gap) => {
    const short = gap - shape.off(p, spare);
    return short > 0 ? p.addScaledVector(spare, short) : p;
  };
  const stations = Array.from({ length: 2 * half + 1 }, (_, i) => {
    // Concentrate the subdivisions where the points turn back up.
    const side = i < half ? -1 : 1, t = 1 - abs(i - half) / half, u = t * (.45 + .55 * t);
    return { side, u, a: side * lerp(start, PI, u), front: (1 - u) ** 3 };
  });
  // The two ends of an open collar have no stand and are pressed flat, so nobody looks into the roll.
  const loft = stations.map(({ u }) => camp ? lerp(.4, 1, smoothstep(u, 0, .08)) : 1);
  // The seam of an open collar runs over the collarbones, which come up with the arms.
  const ease = camp ? level ? .009 : .006 : 0, close = camp ? .004 : .003;
  const seams = evened(stations.map(({ a, u, front }) => at(a, camp ? .009 * front : 0, .001 + ease * front * smoothstep(u, -.08, .03))), level ? 1 : 2);
  // The fold stands beside the neck. At a deep opening the seam runs far from
  // it, and the fold goes with the seam.
  const folds = evened(stations.map(({ u }, i) => {
    const seam = seams[i], free = shape.off(seam, spare), y = min(seam.y + lerp(stand[0] * loft[i], stand[1], smoothstep(u, 0, .7)), max(seam.y + .004 * loft[i], top(atan2(seam.x, seam.z - shape.middle(seam.y)))));
    const open = seam.clone().setY(y).addScaledVector(spare, .002);
    return shape.at(atan2(seam.x, seam.z - shape.middle(y)), y, .0036).lerp(open, smoothstep(free, .016, .034));
  }), level ? 2 : 4).map(p => clear(p, close + .0002));
  const away = folds.map(p => new Vector3(p.x, 0, p.z - shape.middle(p.y)).normalize());
  const last = rise + turn + fall;
  // Down beside the stand, round the corner of the shoulder and along it.
  const leaves = stations.map(({ side, a, u, front }, i) => {
    const seam = seams[i], from = folds[i].clone().addScaledVector(away[i], .0064 * loft[i]), bend = seam.clone().addScaledVector(away[i], .0095 * loft[i]);
    const long = lerp(camp ? .030 : .020, length, (1 - u) ** (camp ? 4 : 7)), whole = from.distanceTo(bend) + long;
    bend.y += .004 * loft[i];
    const reach = 1 - long / whole, soft = min(.5 * reach + .1, reach);
    const spot = (v, w = max(0, (v - reach) / (1 - reach))) => [a + side * spread * front * w, long * w];
    const column = Array.from({ length: fall + 1 }, (_, k) => {
      const v = k / fall, w = max(0, (v - reach) / (1 - reach));
      return v < reach ? from.clone().lerp(bend, v / reach) : draped(at, ...spot(v), .0032 * loft[i] ** .5 + (camp ? .004 : .003) * loft[i] ** 2 * sin(PI * w) + (camp ? .002 * front * loft[i] ** 2 : 0)).lerp(bend, (1 - w) ** 6);
    });
    for (let pass = 0; pass < (level ? 2 : 8); pass++) {
      const before = column.map(p => p.clone());
      for (let k = 1; k < fall; k++) {
        const near = 1 - smoothstep(abs(k / fall - reach), soft, soft + .2);
        column[k].lerp(before[k - 1].clone().add(before[k + 1]).multiplyScalar(.5), .5 * near);
      }
    }
    return { column, spot, reach };
  });
  const lies = leaves[0].column.map((_, k) => evened(leaves.map(({ column }) => column[k]), level ? 1 : 2));
  // A ridge that `at` leaves out, such as the seam on the shoulder, lifts the leaf around it.
  const cloth = measured(neckline(ctx)), around = (list, i) => [-2, -1, 0, 1, 2].map(d => list[clamp(i + d, 0, 2 * half)]);
  lies.forEach((row, k) => {
    const under = row.map((p, i) => {
      const spot = leaves[i].spot(k / fall), { up } = cloth(...spot);
      return { up, short: k / fall < leaves[i].reach ? 0 : max(0, ...[-.04, -.02, 0, .02, .04].map(d => cloth(spot[0] + d, spot[1]).p.sub(p).dot(up) + .0024 * loft[i] ** .5)) };
    });
    const most = under.map((_, i) => max(...around(under, i).map(({ short }) => short)));
    row.forEach((p, i) => p.addScaledVector(under[i].up, around(most, i).reduce((sum, h) => sum + h) / 5));
  });
  function leaf(i, row) {
    // Up from under the cut edge, against the neck.
    if (!row) return at(stations[i].a, .005, -.001);
    if (row <= rise) return clear(seams[i].clone().lerp(folds[i], row / rise), close);
    if (row >= rise + turn) return lies[row - rise - turn][i].clone();
    const round = PI * (row - rise) / turn, p = folds[i].clone().addScaledVector(away[i], .0032 * loft[i] * (1 - Math.cos(round)));
    return p.setY(p.y + .0032 * loft[i] * sin(round));
  }
  // Both parts of a camp collar start inside the cut edge, so no slit opens between them.
  const tuck = v => .006 * max(0, 1 - v);
  // Revere below the notch, with the upper leaf turned over it.
  if (camp) for (const side of [-1, 1]) grid(8, 5, (u, v) => at(side * (.014 + .372 * u + (.057 + .268 * u) * v),
    (.017 + .047 * u) * v, max(-.0025, (.003 + .003 * sin(PI * v)) * smoothstep(u, -.1, .2) * (1 - .8 * smoothstep(u, .45, .75)) - tuck(5 * v))),
  (u, v) => v === 1 || u === 1 ? trim : main);
  const station = u => Math.round(2 * half * u);
  // The last course turns the edge under.
  grid(2 * half, last + 1, (u, v) => {
    const i = station(u), row = Math.round(v * (last + 1));
    return row > last ? leaf(i, last).lerp(leaf(i, last - 1), .1).setY(leaf(i, last).y - .0018) : leaf(i, row);
  }, (u, v) => {
    const row = Math.round(v * (last + 1));
    return row >= last || !(u % 1) && row > rise ? edge : row < rise + 2 ? inside : dye;
  }, { shown: rise + turn });
  // Between two courses of the leaf, so that it lies flat on them.
  if (tipping) grid(2 * half, 1, (u, v) => {
    const i = station(u), above = leaf(i, last - 2), down = leaf(i, last - 1).sub(above);
    const along = leaf(min(2 * half, i + 1), last - 2).sub(leaf(max(0, i - 1), last - 2)), n = along.cross(down).normalize();
    return above.addScaledVector(down, .2 + .6 * v).addScaledVector(n, .0008);
  }, tipping);
}
