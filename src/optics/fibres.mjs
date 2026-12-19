import { Box3, BufferGeometry, Float32BufferAttribute, MathUtils, Triangle, Vector3 } from 'three';

const { lerp, smoothstep, clamp } = MathUtils;
const { PI, sin, cos } = Math;

export function randomSource(seed) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}

// Sweep short sections along each path. Transport the previous frame to
// avoid a sudden twist where the hair curls over. All strands of a kind
// share one draw, including both sides of the face.
export function sweep(add, material, paths, steps, sides) {
  const count = paths.length * (steps + 1) * sides;
  const geometry = new BufferGeometry(), index = [];
  const position = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const normal = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const color = new Float32BufferAttribute(new Float32Array(count * 3), 3);
  const ring = Array.from({ length: sides }, (_, j) => [cos(2 * PI * j / sides), sin(2 * PI * j / sides)]);
  let id = 0;
  for (const path of paths) for (let k = 0; k <= steps; k++) {
    const tone = (path.tone ?? 1) * (path.tone ? .78 + .48 * k / steps : 1);
    for (let j = 0; j < sides; j++) {
      const a = id + j, b = id + (j + 1) % sides;
      color.setXYZ(a, tone, tone, tone);
      if (k) index.push(a - sides, b - sides, a, b - sides, b, a);
    }
    id += sides;
  }
  geometry.setIndex(index);
  geometry.setAttribute('position', position);
  geometry.setAttribute('normal', normal);
  geometry.setAttribute('color', color);
  add(geometry, material, 'head');
  const points = Array.from({ length: steps + 1 }, () => new Vector3());
  const tangent = new Vector3(), x = new Vector3(), y = new Vector3(), n = new Vector3();
  return () => {
    id = 0;
    for (const path of paths) {
      path.prepare?.();
      for (let k = 0; k <= steps; k++) path.point(k / steps, points[k]);
      for (let k = 0; k <= steps; k++) {
        tangent.subVectors(points[Math.min(k + 1, steps)], points[Math.max(0, k - 1)]).normalize();
        if (!k) x.set(0, Math.abs(tangent.y) < .85 ? 1 : 0, Math.abs(tangent.y) < .85 ? 0 : 1);
        y.crossVectors(tangent, x).normalize();
        x.crossVectors(y, tangent);
        const p = points[k], r = path.radius(k / steps);
        for (const [a, b] of ring) {
          n.copy(x).multiplyScalar(a).addScaledVector(y, b);
          normal.setXYZ(id, n.x, n.y, n.z);
          position.setXYZ(id++, p.x + r * n.x, p.y + r * n.y, p.z + r * n.z);
        }
      }
    }
    position.needsUpdate = normal.needsUpdate = true;
    geometry.boundingBox = geometry.boundingSphere = null;
  };
}

function tapered(root, tone) {
  return { tone, radius: t => root * (1 - .93 * t ** 1.65) };
}

// Short, sparse lower lashes. The upper row fans laterally, growing in
// small irregular groups. The fan rolls down as the upper lid closes.
export function lashes(lid, random) {
  const { upper, sign, curve } = lid, count = upper ? 108 : 54;
  return Array.from({ length: count }, (_, i) => {
    const u = .035 + .955 * (i + random()) / count, group = sin(133 * u);
    const length = (.68 + .37 * random()) * (.42 + .58 * sin(PI * u * .84)) * (upper ? .0073 : .0046);
    const sweep = sign * (.86 * u - .24 + .11 * group + .14 * (random() - .5));
    const bend = .25 + .33 * random(), inclination = .22 * random() - .11;
    const spread = random() * .00029, root = new Vector3();
    return {
      ...tapered((upper ? .000055 : .000036) * (.7 + .55 * random()), .55 + .87 * random()),
      prepare() {
        curve.getPoint(u, root);
        root.y += (upper ? 1 : -1) * spread;
        root.z -= .00009;
      },
      point(t, p) {
        const rise = upper ? -.06 + bend * t - .95 * lid.closed : -.48 - .46 * t;
        const d = length * t;
        p.set(root.x + d * sweep * (1 + .21 * t), root.y + d * (rise + inclination), root.z + d * (1 - .24 * t));
      },
    };
  });
}

// The brow card stands off the skin to avoid z-fighting. Project just the
// roots back to the face, then let the card guide the arch and the tips.
export function rootOnSkin(card, body, anchor) {
  const { index, attributes: { position } } = body.geometry;
  const patch = new Box3().setFromBufferAttribute(card.geometry.attributes.position).expandByScalar(.008);
  const point = new Vector3(), closest = new Vector3(), share = new Vector3(), faces = [];
  for (let k = 0; k < index.count; k += 3) {
    if (!patch.containsPoint(point.fromBufferAttribute(position, index.getX(k)))) continue;
    const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
    const face = new Triangle(...ids.map(i => new Vector3().fromBufferAttribute(position, i)));
    if (face.getArea() > 1e-12) faces.push({ ids, face });
  }
  return p => {
    let best, distance = Infinity;
    for (const candidate of faces) {
      if (candidate.face.a.distanceToSquared(p) > .015 ** 2) continue;
      const d = candidate.face.closestPointToPoint(p, closest).distanceToSquared(p);
      if (d >= distance) continue;
      distance = d;
      best = candidate;
      point.copy(closest);
    }
    if (!best) return;
    best.face.getBarycoord(point, share);
    return anchor(best.ids.map((id, i) => [id, share.getComponent(i)]), best.face.getNormal(new Vector3()).multiplyScalar(-.00004));
  };
}

// Interpolate on the fitted brow surface in the direction of growth.
// The chart is built from the card itself, independent of atlas layout.
function browChart(mesh, sign, anchor, root) {
  const { index, attributes: { position, normal } } = mesh.geometry;
  const edges = [], xs = [], v = new Vector3();
  for (let k = 0; k < index.count; k += 3) for (let j = 0; j < 3; j++) {
    const i = index.getX(k + j), b = index.getX(k + (j + 1) % 3);
    const x = sign * position.getX(i), end = sign * position.getX(b);
    if (x > 0 && end > 0 && x !== end) {
      xs.push(x);
      edges.push({ i, b, x, end });
    }
  }
  const start = Math.min(...xs), end = Math.max(...xs);
  return (u, height, lift) => {
    const x = lerp(start, end, u), hits = [];
    for (const e of edges) {
      const t = (x - e.x) / (e.end - e.x);
      if (t >= 0 && t <= 1) hits.push({ ...e, t, y: lerp(position.getY(e.i), position.getY(e.b), t) });
    }
    hits.sort((a, b) => a.y - b.y);
    const y = lerp(hits[0].y, hits.at(-1).y, height);
    const j = hits.findIndex(hit => hit.y >= y), a = hits[j - 1] ?? hits[0], b = hits[j];
    const t = b.y === a.y ? 0 : (y - a.y) / (b.y - a.y);
    const weights = [[a.i, (1 - a.t) * (1 - t)], [a.b, a.t * (1 - t)], [b.i, (1 - b.t) * t], [b.b, b.t * t]];
    const result = new Vector3();
    for (const [i, weight] of weights) result.addScaledVector(v.fromBufferAttribute(lift ? normal : position, i), weight);
    return lift ? anchor(weights, result.setLength(lift)) : root(result) ?? anchor(weights);
  };
}

export function brows(mesh, sign, anchor, root, random) {
  const sample = browChart(mesh, sign, anchor, root);
  return Array.from({ length: 240 }, (_, i) => {
    const u = .04 + .87 * (i + random()) / 240, arch = smoothstep(u, .12, .53);
    const width = .56 - .24 * smoothstep(u, .5, .96);
    const v = .54 + width * (random() - .5);
    const end = Math.min(.98, u + (.035 + .098 * arch) * (.65 + .52 * random()));
    const height = clamp(v + .24 * (1 - arch) + .21 * (random() - .5) + (.5 - v) * .52 * arch, .12, .94);
    const a = sample(u, v, 0);
    const b = sample((u + end) / 2, (v + height) / 2 + .052, .0009 + .00082 * random());
    const c = sample(end, height, .00028 + .00033 * random());
    return {
      ...tapered(.000028 + .000028 * random(), .48 + random()),
      point(t, p) {
        p.copy(a).multiplyScalar((1 - t) ** 2).addScaledVector(b, 2 * t * (1 - t)).addScaledVector(c, t * t);
      },
    };
  });
}
