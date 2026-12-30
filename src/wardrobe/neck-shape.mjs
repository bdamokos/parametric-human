// The neck of this wearer, read off the fitted skin: how wide it is in each
// direction at each height, where its middle runs and where the jaw begins.
import { MathUtils, Vector3 } from 'three';
import { fittedPositions, nearestSkin } from '../garment.mjs';
import { worldPoint } from '../math.mjs';

const { PI, abs, atan2, ceil, cos, exp, floor, hypot, max, min, sin } = Math;
const { clamp, lerp, smoothstep } = MathUtils;
const cache = new WeakMap(), step = .006, turns = 48;
const wrap = i => (i + turns) % turns;

// A table of radii, row by row up the neck, without the cords and the noise of
// single triangles. It comes out no closer than the skin anywhere.
function even(rows) {
  const across = [-3, -2, -1, 0, 1, 2, 3], along = [-2, -1, 0, 1, 2];
  const weigh = (list, width) => list.map(d => exp(-.5 * (d / width) ** 2));
  const blur = table => {
    const [a, b] = [weigh(across, 1.5), weigh(along, 1)], [wide, tall] = [a, b].map(list => list.reduce((sum, w) => sum + w));
    const turned = table.map(row => row.map((_, i) => across.reduce((sum, d, k) => sum + a[k] * row[wrap(i + d)], 0) / wide));
    return turned.map((row, j) => row.map((_, i) => along.reduce((sum, d, k) => sum + b[k] * turned[clamp(j + d, 0, turned.length - 1)][i], 0) / tall));
  };
  const mean = blur(rows), short = rows.map((row, j) => row.map((r, i) => max(0, r - mean[j][i])));
  const most = short.map((row, j) => row.map((_, i) => max(...[-1, 0, 1].flatMap(up => [-2, -1, 0, 1, 2].map(d => short[clamp(j + up, 0, short.length - 1)][wrap(i + d)])))));
  const rise = blur(most);
  return mean.map((row, j) => row.map((r, i) => r + rise[j][i]));
}

export function neckShape(figure, body) {
  if (cache.has(body)) return cache.get(body);
  const points = fittedPositions(body), index = (body.geometry.userData.fullIndex ?? body.geometry.index).array;
  const neck = worldPoint(figure.bones.neck_01), head = worldPoint(figure.bones.head);
  const low = neck.y - .06, count = ceil((head.y + .05 - low) / step), faces = [];
  // The corners of the faces round the neck, the lowest first.
  for (let k = 0; k < index.length; k += 3) {
    let a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    if (abs(points[a]) > .2) continue;
    if (points[a + 1] > points[b + 1]) [a, b] = [b, a];
    if (points[b + 1] > points[c + 1]) [b, c] = [c, b];
    if (points[a + 1] > points[b + 1]) [a, b] = [b, a];
    if (points[c + 1] >= low && points[a + 1] <= low + count * step) faces.push([a, b, c]);
  }
  // Each section is read from the bones outwards.
  function cut(forward) {
    const rings = Array.from({ length: count + 1 }, (_, j) => ({
      centre: lerp(neck.z, head.z, (low + j * step - neck.y) / (head.y - neck.y)) + forward, hits: Array.from({ length: turns }, () => []),
    }));
    for (const [a, b, c] of faces) {
      const top = points[c + 1], bottom = points[a + 1];
      for (let j = max(0, ceil((bottom - low) / step)); j <= count && low + j * step < top; j++) {
        const y = low + j * step, { centre, hits } = rings[j], under = y < points[b + 1];
        const cross = (p, q) => {
          const t = (y - points[p + 1]) / (points[q + 1] - points[p + 1]);
          return [lerp(points[p], points[q], t), lerp(points[p + 2], points[q + 2], t) - centre];
        };
        const [px, pz] = cross(a, c), [qx, qz] = under ? cross(a, b) : cross(b, c);
        let from = atan2(px, pz), to = atan2(qx, qz);
        if (abs(to - from) > PI) { if (to < from) to += 2 * PI; else from += 2 * PI; }
        if (to < from) [from, to] = [to, from];
        const spacing = 2 * PI / turns, area = px * qz - pz * qx;
        for (let i = ceil((from + PI) / spacing); i <= (to + PI) / spacing; i++) {
          const angle = i * spacing - PI, r = area / (sin(angle) * (qz - pz) - cos(angle) * (qx - px));
          if (r > .01) hits[wrap(i)].push(r);
        }
      }
    }
    // Follow the outside of the neck up: past the hollow of the mouth and the
    // throat, and behind a chin that hangs in front of it.
    for (const [j, ring] of rings.entries()) ring.radius = ring.hits.map((hits, i) => {
      const below = rings[j - 1]?.radius[i];
      if (!below) return hits.length ? max(...hits) : .07;
      return hits.reduce((best, r) => abs(r - below) < abs(best - below) ? r : best, hits[0] ?? below);
    });
    // Cloth bridges the tendons and the hollow of the throat.
    for (const ring of rings) for (let pass = 0; pass < 2; pass++) {
      ring.radius = ring.radius.map((r, i, all) => max(r, (all[wrap(i - 1)] + all[wrap(i + 1)]) / 2));
    }
    return rings;
  }
  // The bones run behind the middle of the neck. Measure it at the pit of the
  // neck, which no chin reaches.
  const depth = cut(.012)[8].radius, sections = cut(.012 + (depth[turns / 2] - depth[0]) / 2);
  // Where the head starts to hang over the neck, by direction. The neck runs on
  // straight up from there, so that no jaw widens the smoothed neck below it.
  const heads = sections[0].radius.map((_, i) => {
    let least = Infinity;
    for (let j = 10; j < sections.length; j++) {
      const r = sections[j].radius[i];
      if (r > least + .007) return j;
      least = min(least, r);
    }
    return sections.length - 1;
  });
  even(sections.map((_, j) => heads.map((head, i) => j < head - 1 ? sections[j].radius[i] : min(...sections.slice(10, head).map(({ radius }) => radius[i])))))
    .forEach((row, j) => { sections[j].smooth = row; });
  const between = (row, angle) => {
    const u = (angle + PI) / (2 * PI) * turns, i = floor(u);
    return lerp(row[wrap(i)], row[wrap(i + 1)], u - i);
  };
  const read = ({ centre, smooth }, angle) => ({ centre, r: between(smooth, angle) });
  // A point `lift` metres off the skin.
  function at(angle, y, lift = 0, target = new Vector3()) {
    const v = clamp((y - low) / step, 0, sections.length - 1.001), j = floor(v);
    const a = read(sections[j], angle), b = read(sections[j + 1], angle), r = lerp(a.r, b.r, v - j) + lift;
    return target.set(r * sin(angle), y, lerp(a.centre, b.centre, v - j) + r * cos(angle));
  }
  const middle = y => at(PI / 2, y).z;
  // How far a point stands off the skin, level with the ground. `out` becomes
  // the way there from the middle of the neck.
  function off(p, out = new Vector3()) {
    const z = middle(p.y);
    const skin = at(atan2(p.x, p.z - z), p.y, 0, out), r = hypot(skin.x, skin.z - z);
    out.set(p.x, 0, p.z - z);
    const far = out.length();
    out.divideScalar(far || 1);
    return far - r;
  }
  // The height at which the head starts to hang over the neck.
  const ceiling = angle => low + step * between(heads, angle);
  const shape = { at, off, middle, ceiling, low, high: low + count * step };
  cache.set(body, shape);
  return shape;
}

// The highest level line round the neck that keeps `room` under the jaw and
// the back of the head everywhere, as height over the angle. A plane tilts from
// the nape to the throat, so an edge along it never dips below a single corner.
// Over high shoulders it rises evenly at both sides, to stay above `floor`.
export function edgeLine(shape, { front, back, room = .014, floor }) {
  const angles = Array.from({ length: 48 }, (_, i) => (i / 24 - 1) * PI), tops = angles.map(a => shape.ceiling(a) - room);
  const share = a => (1 + cos(a)) / 2, line = (f, b) => a => lerp(b, f, share(a));
  const above = (f, b) => max(0, ...angles.map((a, i) => line(f, b)(a) - tops[i]));
  // Give way where the head is low: at the throat or at the nape first.
  let f = front, b = back;
  for (let pass = 0; pass < 60 && above(f, b) > 1e-4; pass++) {
    const worst = angles.reduce((a, c, i) => line(f, b)(c) - tops[i] > line(f, b)(angles[a]) - tops[a] ? i : a, 0);
    const over = line(f, b)(angles[worst]) - tops[worst], s = share(angles[worst]);
    f -= over * s;
    b -= over * (1 - s);
  }
  const height = line(f, b), sides = angles.map((a, i) => [sin(a) ** 2, floor(a) - height(a), tops[i] - height(a)]).filter(([s]) => s > .2);
  const most = min(...sides.map(([s, , free]) => max(0, free) / s)), lift = clamp(max(...sides.map(([s, short]) => short / s)), 0, most);
  return a => height(a) + lift * sin(a) ** 2;
}

// What stands up along the neck turns with it. What falls over the shoulders
// stays with the garment it is sewn to, all of it from `far` metres off the skin.
export function* followNeck({ geometry }, { figure, body }, near = .012, far = .024) {
  const { position, skinIndex, skinWeight } = geometry.attributes, shape = neckShape(figure, body);
  const skin = nearestSkin(body, .04), p = new Vector3(), way = new Vector3();
  for (let i = 0; i < position.count; i++) {
    if (!(i % 512)) yield;
    p.fromBufferAttribute(position, i);
    const share = p.y < shape.low || p.y > shape.high ? 0 : 1 - smoothstep(shape.off(p, way), near, far);
    const own = share && skin(p);
    if (!own) continue;
    const all = new Map(own.map(([joint, w]) => [joint, share * w]));
    for (let k = 0; k < 4; k++) {
      const joint = skinIndex.getComponent(i, k);
      all.set(joint, (all.get(joint) ?? 0) + (1 - share) * skinWeight.getComponent(i, k));
    }
    const most = [...all].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = most.reduce((total, [, w]) => total + w, 0);
    for (let k = 0; k < 4; k++) {
      skinIndex.setComponent(i, k, most[k]?.[0] ?? 0);
      skinWeight.setComponent(i, k, (most[k]?.[1] ?? 0) / sum);
    }
  }
}
