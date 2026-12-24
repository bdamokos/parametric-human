// Wristwatches modelled to the detail of their cases, dials and bracelets,
// keyed by library id, and their catalog entries. A watch is drawn in the
// frame of its case: X is 3 o'clock, Y is 12 o'clock and Z leaves the dial.
// Bracelets and straps are drawn flat (along, across, out) and bent onto a
// taut path around the measured wrist.
import {
  BufferGeometry, CatmullRomCurve3, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter,
  MathUtils, Matrix4, Path, RepeatWrapping, Shape, ShapeGeometry, Vector2, Vector3,
} from 'three';
import { generator } from '../strands.mjs';
import { clock, count, part, point, tau, turning } from './kit.mjs';

const { abs, acos, atan, atan2, ceil, cos, floor, hypot, max, min, round, sin, sqrt } = Math;
const { clamp, euclideanModulo, lerp, smoothstep } = MathUtils;
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const degrees = tau / 360;
const shade = (color, lightness, saturation = 0) => new Color(color).offsetHSL(0, saturation, lightness);

// ------------------------------------------------------------------ solids

// Triangles over shared corners. A corner is split wherever its faces meet at
// more than `crease` degrees, so that bevels stay crisp under any light and
// curves stay smooth. Closed shapes are turned to face outwards.
function solid(points, faces, { crease = 30, open = false, uv } = {}) {
  faces = faces.filter(([p, q, r]) => p !== q && q !== r && r !== p);
  const normals = [], around = points.map(() => []), a = new Vector3(), b = new Vector3();
  let volume = 0;
  faces.forEach(([p, q, r], i) => {
    a.subVectors(points[q], points[p]).cross(b.subVectors(points[r], points[p]));
    volume += a.dot(points[p]);
    normals.push(a.clone().normalize());
    for (const id of faces[i]) around[id].push(i);
  });
  const positions = [], uvs = [], index = faces.map(() => []), limit = cos(crease * degrees);
  around.forEach((touching, id) => {
    const left = new Set(touching);
    while (left.size) {
      const group = [left.values().next().value];
      left.delete(group[0]);
      for (const i of group) for (const j of left) if (normals[i].dot(normals[j]) > limit) {
        group.push(j);
        left.delete(j);
      }
      for (const i of group) index[i][faces[i].indexOf(id)] = positions.length / 3;
      positions.push(...points[id].toArray());
      if (uv) uvs.push(...uv[id]);
    }
  });
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  if (uv) geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index.flatMap(([p, q, r]) => !open && volume < 0 ? [p, r, q] : [p, q, r]));
  geometry.computeVertexNormals();
  return geometry;
}

// Join rings of equal length. An open run of rings ends in flat caps.
function sweep(rings, { closed = false, caps = !closed, ...options } = {}) {
  const n = rings[0].length, m = rings.length, faces = [];
  for (let i = 0; i < m - (closed ? 0 : 1); i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n, c = (i + 1) % m * n + (j + 1) % n, d = (i + 1) % m * n + j;
    faces.push([a, b, c], [a, c, d]);
  }
  if (caps) for (let j = 1; j < n - 1; j++) faces.push([0, j + 1, j], [(m - 1) * n, (m - 1) * n + j, (m - 1) * n + j + 1]);
  return solid(rings.flat(), faces, options);
}

// A lathe about Z. `profile` lists [radius, z] around a closed section;
// points on the axis are shared. `mod(i, k)` adds to the radius of profile
// point k in column i, for teeth and flutes. `arc` turns part of the way.
function turn(profile, segments = 64, { mod, from = 0, arc = tau, ...options } = {}) {
  const whole = arc > tau - 1e-9, points = [], ids = [], faces = [], m = profile.length;
  for (let i = 0; i < (whole ? segments : segments + 1); i++) {
    const a = from + arc * i / segments;
    ids.push(profile.map(([r, z], k) => {
      if (r < 1e-6 && i) return ids[0][k];
      const radius = r + (mod ? mod(i, k) : 0);
      return points.push(point(radius * cos(a), radius * sin(a), z)) - 1;
    }));
  }
  for (let i = 0; i < segments; i++) for (let k = 0; k < m; k++) {
    const next = ids[(i + 1) % ids.length], l = (k + 1) % m;
    faces.push([ids[i][k], ids[i][l], next[l]], [ids[i][k], next[l], next[k]]);
  }
  if (!whole) for (let k = 1; k < m - 1; k++) faces.push([ids[0][0], ids[0][k + 1], ids[0][k]], [ids[segments][0], ids[segments][k], ids[segments][k + 1]]);
  return solid(points, faces, options);
}

// Flat outlines, counter-clockwise.
const rect = (w, l, c = 0) => c
  ? [[-w / 2 + c, -l / 2], [w / 2 - c, -l / 2], [w / 2, -l / 2 + c], [w / 2, l / 2 - c], [w / 2 - c, l / 2], [-w / 2 + c, l / 2], [-w / 2, l / 2 - c], [-w / 2, -l / 2 + c]]
  : [[-w / 2, -l / 2], [w / 2, -l / 2], [w / 2, l / 2], [-w / 2, l / 2]];
const circle = (r, n = 24, x = 0, y = 0) => range(n, i => [x + r * cos(tau * i / n), y + r * sin(tau * i / n)]);
const ring = (outline, z) => outline.map(([x, y]) => point(x, y, z));
// Move every edge of an outline inwards by `d`.
function inset(outline, d) {
  const n = outline.length;
  return outline.map(([x, y], i) => {
    const [ax, ay] = outline[(i + n - 1) % n], [bx, by] = outline[(i + 1) % n];
    const la = hypot(x - ax, y - ay) || 1, lb = hypot(bx - x, by - y) || 1;
    const ux = (y - ay) / la, uy = -(x - ax) / la, vx = (by - y) / lb, vy = -(bx - x) / lb;
    const l = hypot(ux + vx, uy + vy) || 1, nx = (ux + vx) / l, ny = (uy + vy) / l;
    const k = d / max(.45, nx * ux + ny * uy);
    return [x - nx * k, y - ny * k];
  });
}
// An outline raised from `z` by `h`, its top edge cut back by `bevel` over
// the last `rise` of the height.
const pad = (outline, z, h, bevel = 0, rise = bevel) => sweep(bevel
  ? [ring(outline, z), ring(outline, z + h - rise), ring(inset(outline, bevel), z + h)] : [ring(outline, z), ring(outline, z + h)]);
// A profile in (along, out) carried across from `from` to `to` with bevelled
// ends. When `apart`, the two cut ends come back as shapes of their own, to
// be polished apart from the body.
function prism(profile, from, to, bevel = 0, apart = false) {
  const at = (outline, v) => outline.map(([x, z]) => point(x, v, z)), cut = bevel && inset(profile, bevel);
  if (!bevel) return { body: sweep([at(profile, from), at(profile, to)]), ends: [] };
  if (!apart) return { body: sweep([at(cut, from), at(profile, from + bevel), at(profile, to - bevel), at(cut, to)]), ends: [] };
  return { body: sweep([at(profile, from + bevel), at(profile, to - bevel)]),
    ends: [[from, from + bevel], [to, to - bevel]].map(([edge, full]) => sweep([at(cut, edge), at(profile, full)])) };
}
// An eight-sided plate section in (across, out).
const bar = (half, low, high, c) => [[-half + c, low], [half - c, low], [half, low + c], [half, high - c], [half - c, high], [-half + c, high], [-half, high - c], [-half, low + c]];
// A flat printed mark, and the wall of an opening cut through a dial.
const print = (outline, z = 0) => solid(ring(outline, z), range(outline.length - 2, i => [0, i + 1, i + 2]), { open: true });
const wall = (outline, low, high) => sweep([ring(outline.toReversed(), low), ring(outline.toReversed(), high)], { caps: false, open: true });
// Turn a shape clockwise from twelve at a radius.
const spin = (shape, angle, radius = 0, z = 0) => shape.translate(0, radius, z).rotateZ(-angle);
function lay(shape, uv) {
  const { position } = shape.attributes;
  shape.setAttribute('uv', new Float32BufferAttribute(range(position.count, i => uv(position.getX(i), position.getY(i), position.getZ(i))).flat(), 2));
  return shape;
}

// A hand from stations [y, half width] along its length. `section` shapes
// the top between the edges: a ridge, a flat with bevels, or a plain slab.
const roof = [[-1, 0], [0, 1], [1, 0]], table = [[-1, 0], [-.42, 1], [.42, 1], [1, 0]], slab = [[-1, 1], [1, 1]];
const hand = (stations, z, h, section = roof, edge = .4) => sweep(stations.map(([y, w]) => [point(-w, y, z),
  ...section.map(([u, v]) => point(u * w, y, z + h * (edge + (1 - edge) * v))), point(w, y, z)]), { crease: 7 });
const lobe = (y, r, n = 8, span = 64) => range(n + 1, i => {
  const a = span * degrees * (2 * i / n - 1);
  return [y + r * sin(a), r * cos(a)];
});

// Numerals drawn as strokes on a 1 x 1.6 grid.
const oval = (x, y, rx, ry, from, to, n) => range(n + 1, i => {
  const a = lerp(from, to, i / n) * degrees;
  return [x + rx * cos(a), y + ry * sin(a)];
});
const glyphs = [
  [oval(.5, .8, .46, .8, 90, 450, 18)],
  [[[.14, 1.2], [.56, 1.6], [.56, 0]]],
  [[...oval(.5, 1.14, .46, .46, 165, -40, 9), [0, 0], [1, 0]]],
  [[...oval(.48, 1.2, .42, .4, 150, -90, 8), ...oval(.48, .42, .5, .42, 90, -150, 9).slice(1)]],
  [[[.76, 0], [.76, 1.6], [0, .48], [1, .48]]],
  [[[.9, 1.6], [.16, 1.6], [.08, .92], ...oval(.46, .5, .52, .5, 110, -145, 10)]],
  [[[.84, 1.6], [.42, 1.36], [.14, 1], [0, .5], ...oval(.5, .48, .5, .48, 180, 540, 14).slice(1)]],
  [[[0, 1.6], [1, 1.6], [.36, 0]]],
  [[...oval(.5, 1.2, .4, .4, -90, 270, 12), ...oval(.5, .42, .5, .42, 90, 450, 14).slice(1)]],
];
glyphs.push(glyphs[6].map(line => line.map(([x, y]) => [1 - x, 1.6 - y])));
function numeral(value, size, weight = .16) {
  const text = String(value), points = [], faces = [], scale = size / 1.6;
  [...text].forEach((digit, i) => {
    for (const line of glyphs[digit]) {
      const base = points.length;
      line.forEach(([x, y], k) => {
        const [ax, ay] = line[max(0, k - 1)], [bx, by] = line[min(line.length - 1, k + 1)], l = hypot(bx - ax, by - ay) || 1;
        const tx = (bx - ax) / l * weight / 2, ty = (by - ay) / l * weight / 2;
        const px = (x + (i - (text.length - 1) / 2) * 1.36 - .5) * scale, py = (y - .8) * scale;
        points.push(point(px + ty, py - tx, 0), point(px - ty, py + tx, 0));
        if (k) faces.push([base + 2 * k - 2, base + 2 * k, base + 2 * k + 1], [base + 2 * k - 2, base + 2 * k + 1, base + 2 * k - 1]);
      });
    }
  });
  return solid(points, faces, { open: true });
}

// ---------------------------------------------------------------- textures

// Pixels are baked once; every draw wraps them in textures of its own.
const baked = new Map();
function image(name, size, data) {
  return Object.assign(new DataTexture(data, size, size), { name, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter,
    minFilter: LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 4, needsUpdate: true });
}
// A tileable height field as a tint and a normal map. `field()` returns the
// height at (u, v) from 0 to 1; `depth` scales its slopes, `tone` its shading.
function relief(name, size, field, { depth = 1, tone = .15 } = {}) {
  const key = name + size;
  if (!baked.has(key)) {
    const height = field(size), heights = new Float32Array(size * size), tint = new Uint8Array(4 * size * size), normal = new Uint8Array(4 * size * size);
    for (let i = 0; i < size * size; i++) heights[i] = height((i % size) / size, floor(i / size) / size);
    const at = (x, y) => heights[(y + size) % size * size + (x + size) % size];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const dx = depth * (at(x - 1, y) - at(x + 1, y)), dy = depth * (at(x, y - 1) - at(x, y + 1)), l = hypot(dx, dy, 1), i = 4 * (y * size + x);
      const v = 255 * clamp(1 - tone + tone * heights[i / 4], 0, 1);
      tint.set([v, v, v, 255], i);
      normal.set([127.5 + 127.5 * dx / l, 127.5 + 127.5 * dy / l, 127.5 + 127.5 / l, 255], i);
    }
    baked.set(key, [tint, normal]);
  }
  const [tint, normal] = baked.get(key);
  return { map: image(name, size, tint), normalMap: image(name + ' relief', size, normal) };
}
// Smooth noise that repeats every unit, on a lattice of nx by ny cells.
function lattice(nx, ny, seed) {
  const random = generator(seed), values = range(nx * ny, random), fade = t => t * t * (3 - 2 * t);
  const at = (i, j) => values[euclideanModulo(j, ny) * nx + euclideanModulo(i, nx)];
  return (u, v) => {
    const x = u * nx, y = v * ny, i = floor(x), j = floor(y), a = fade(x - i), b = fade(y - j);
    return lerp(lerp(at(i, j), at(i + 1, j), a), lerp(at(i, j + 1), at(i + 1, j + 1), a), b);
  };
}
// Hairline brushing: fine scratches along u that break and restart.
const brushing = size => {
  const random = generator(88), lines = range(size, random), shift = range(size, random);
  return (u, v) => {
    const row = round(v * size) % size;
    return .6 * lines[row] + .4 * lines[(row * 7 + 31 * floor(u * 3 + shift[row] * 3)) % size];
  };
};
// Wind-packed snow: drifts running across the dial, crusted with fine ridges.
const snow = () => {
  const drift = lattice(5, 9, 3), a = lattice(9, 26, 5), b = lattice(21, 60, 6), c = lattice(46, 128, 7), d = lattice(120, 250, 8);
  const ridge = n => 1 - abs(2 * n - 1);
  return (u, v) => {
    const w = v + .05 * drift(u, v) + .1 * u;
    return clamp(.34 * ridge(a(u, w)) + .3 * ridge(b(u, w)) + .22 * ridge(c(u, w)) + .14 * d(u, w), 0, 1);
  };
};
// The frosted grain of a silvered dial.
const frost = () => {
  const a = lattice(128, 128, 14), b = lattice(61, 61, 15);
  return (u, v) => .6 * a(u, v) + .4 * b(u, v);
};
// Reptile scales: broad tiles down the middle of the strap, small round ones
// towards its edges, with creases between. v runs across the strap.
const scales = () => {
  const random = generator(52), seeds = [];
  for (const [v, n, spread] of [[.5, 14, .04], [.33, 16, .035], [.67, 16, .035], [.19, 22, .03], [.81, 22, .03], [.07, 30, .02], [.93, 30, .02]]) {
    const phase = random();
    for (let i = 0; i < n; i++) seeds.push([(i + phase + .3 * (random() - .5)) / n, v + spread * (random() - .5)]);
  }
  const pebbles = lattice(90, 90, 53);
  return (u, v) => {
    let first = 9, second = 9;
    for (const [x, y] of seeds) {
      const du = abs(u - x), d = hypot(min(du, 1 - du) * 2, min(abs(v - y), 1 - abs(v - y)));
      if (d < first) [first, second] = [d, first];
      else if (d < second) second = d;
    }
    return clamp(.3 + .6 * smoothstep(second - first, 0, .022) - .6 * first + .12 * pebbles(u, v), 0, 1);
  };
};

// ------------------------------------------------------------------- wrist

const dirs = range(count, i => [cos(tau * i / count), sin(tau * i / count)]);
// The reach of the skin around a place `y0` along the forearm, in every
// direction of the plane across it (counted from 12 o'clock over the back of
// the wrist) and for every few millimetres towards 3 o'clock.
function fitWrist(surfaces, side, y0) {
  const step = 3, half = 9, rows = range(2 * half + 1, () => new Float64Array(count).fill(-Infinity));
  for (const { vertices, index } of surfaces) for (let k = 0; k < index.length; k += 3) {
    const corners = [vertices[index[k]], vertices[index[k + 1]], vertices[index[k + 2]]];
    const low = min(corners[0].y, corners[1].y, corners[2].y), high = max(corners[0].y, corners[1].y, corners[2].y);
    if (high < y0 - half * step || low > y0 + half * step || corners.some(p => hypot(p.x, p.z) > 75)) continue;
    const reach = (row, py, pz) => {
      for (let i = 0; i < count; i++) row[i] = max(row[i], py * dirs[i][0] + pz * dirs[i][1]);
    };
    // Where the skin crosses each row, and its corners for the rows on either side.
    for (let r = max(-half, ceil((low - y0) / step)); r <= min(half, floor((high - y0) / step)); r++) {
      const y = y0 + r * step;
      for (let e = 0; e < 3; e++) {
        const a = corners[e], b = corners[(e + 1) % 3];
        if (a.y !== b.y && (a.y - y) * (b.y - y) <= 0) reach(rows[half + side * r], -lerp(a.z, b.z, (y - a.y) / (b.y - a.y)), -side * lerp(a.x, b.x, (y - a.y) / (b.y - a.y)));
      }
    }
    for (const p of corners) for (const r of [floor((p.y - y0) / step), ceil((p.y - y0) / step)]) if (abs(r) <= half) reach(rows[half + side * r], -p.z, -side * p.x);
  }
  const found = rows.filter(row => row[0] > -Infinity);
  if (!found.length) throw new RangeError('Expected skin around the accessory socket');
  rows.forEach((row, i) => {
    if (row[0] === -Infinity) rows[i] = found.reduce((a, b) => abs(rows.indexOf(a) - i) <= abs(rows.indexOf(b) - i) ? a : b);
  });
  const support = (i, x) => {
    const k = clamp(x / step + half, 0, 2 * half - .001), row = floor(k);
    return lerp(rows[row][i], rows[row + 1][i], k - row);
  };
  return { support, step };
}

// Rest a case back of radius `r` on the back of the wrist, leaning with the
// taper of the forearm.
function seatCase(wrist, r, clearance = .5) {
  const top = x => wrist.support(count / 4, x), slope = clamp((top(r) - top(-r)) / (2 * r), -.14, .14);
  const base = max(...range(13, i => top(r * (i / 6 - 1)) - slope * r * (i / 6 - 1))) + clearance;
  const x = point(1, 0, slope).normalize(), y = point(0, 1, 0);
  return { base, slope, matrix: new Matrix4().makeBasis(x, y, x.clone().cross(y)).setPosition(0, 0, base) };
}

// The corners of a convex outline around points [y, z], counter-clockwise.
function hull(points) {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const turnOf = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const chain = list => list.reduce((kept, p) => {
    while (kept.length > 1 && turnOf(kept.at(-2), kept.at(-1), p) <= 0) kept.pop();
    return [...kept, p];
  }, []);
  return [...chain(sorted).slice(0, -1), ...chain(sorted.toReversed()).slice(0, -1)];
}

// The line of a band pulled taut from the 6 o'clock bar, around the inside
// of the wrist, to the 12 o'clock bar. `reach` and `height` place the bars in
// the frame of the case. Flat shapes are bent onto it: x runs along the path,
// y across it towards 3 o'clock and z away from the skin. Where the forearm
// tapers the band leans with the skin; at the bars it leans with the case.
function wristPath(wrist, seat, { reach, height, width, clearance = .5 }) {
  const half = width / 2, across = range(2 * ceil(half / wrist.step) + 1, i => clamp((i - ceil(half / wrist.step)) * wrist.step, -half, half));
  const fits = range(count, i => {
    const slope = (wrist.support(i, half) - wrist.support(i, -half)) / width;
    return { slope, reach: max(...across.map(x => wrist.support(i, x) - slope * x)) + clearance };
  });
  const corners = fits.map((fit, i) => {
    const j = (i + 1) % count, [ca, sa] = dirs[i], [cb, sb] = dirs[j], det = ca * sb - sa * cb;
    return [(fit.reach * sb - fits[j].reach * sa) / det, (fits[j].reach * ca - fit.reach * cb) / det];
  });
  const start = [-reach, seat.base + height], end = [reach, seat.base + height], around = hull([start, end, ...corners]);
  const nearest = p => around.reduce((best, q, i) => hypot(q[0] - p[0], q[1] - p[1]) < hypot(around[best][0] - p[0], around[best][1] - p[1]) ? i : best, 0);
  const line = [start], last = nearest(end);
  for (let i = (nearest(start) + 1) % around.length; i !== last; i = (i + 1) % around.length) line.push(around[i]);
  line.push(end);
  const dense = line.flatMap((p, i) => {
    if (!i) return [p];
    const q = line[i - 1], n = ceil(hypot(p[0] - q[0], p[1] - q[1]) / 4);
    return range(n, k => [lerp(q[0], p[0], (k + 1) / n), lerp(q[1], p[1], (k + 1) / n)]);
  });
  const curve = new CatmullRomCurve3(dense.map(([y, z]) => point(0, y, z)), false, 'centripetal');
  curve.arcLengthDivisions = 800;
  const length = curve.getLength(), steps = 360;
  const stations = range(steps + 1, i => {
    const p = curve.getPointAt(i / steps), t = curve.getTangentAt(i / steps), n = point(0, t.z, -t.y), s = length * i / steps;
    const k = euclideanModulo(atan2(n.z, n.y) / tau, 1) * count, free = smoothstep(min(s, length - s), 2, 16);
    const lean = lerp(fits[floor(k) % count].slope, fits[ceil(k) % count].slope, k % 1) * free;
    return { p, t, n, d: n.clone().multiplyScalar(lean).add(point(0, 0, seat.slope * (1 - free))) };
  });
  function at(s) {
    const k = clamp(s / length, 0, 1) * steps, i = min(floor(k), steps - 1), a = stations[i], b = stations[i + 1];
    const mix = key => a[key].clone().lerp(b[key], k - i), t = mix('t').normalize();
    return { p: mix('p').addScaledVector(t, s - clamp(s, 0, length)), t, n: mix('n').normalize(), d: mix('d') };
  }
  const map = (s, v, z) => {
    const f = at(s);
    return f.p.addScaledVector(f.d.add(point(1, 0, 0)), v).addScaledVector(f.n, z);
  };
  return {
    length, map,
    // Curve a flat shape with the path.
    bend(shape) {
      const { position } = shape.attributes;
      for (let i = 0; i < position.count; i++) position.setXYZ(i, ...map(position.getX(i), position.getY(i), position.getZ(i)).toArray());
      shape.computeVertexNormals();
      return shape;
    },
    // Set a rigid link down at one place.
    seat(shape, s, z = 0) {
      const f = at(s), u = f.d.add(point(1, 0, 0));
      u.addScaledVector(f.t, -u.dot(f.t)).normalize();
      const n = f.t.clone().cross(u);
      return shape.applyMatrix4(new Matrix4().makeBasis(f.t, u, n).setPosition(f.p.addScaledVector(n, z)));
    },
    // A band with the cross-section `profile(s)`, as [across, out] points.
    ribbon(profile, from, to, pitch = 1.5, { uv, ...options } = {}) {
      const n = max(2, ceil(abs(to - from) / pitch)), flat = range(n + 1, i => {
        const s = lerp(from, to, i / n);
        return profile(s).map(([v, z]) => [s, v, z]);
      });
      return sweep(flat.map(row => row.map(p => map(...p))), { uv: uv && flat.flat().map(p => uv(...p)), ...options });
    },
  };
}

// -------------------------------------------------------------------- case

// The plan of a case with horns: a round barrel whose flanks run out into
// four lugs, with crown guards at 3 o'clock if asked for. Points carry the
// angle at which they meet the round seat of the bezel.
function horned({ radius, gap, tip, length, flare = .9, corner = .9, guard = 0, fine = 1 }) {
  const n = k => max(2, round(k * fine)), from = acos((tip + flare) / radius), until = atan2(sqrt(radius * radius - gap * gap), gap);
  const quadrant = guarded => {
    const bulge = a => {
      const d = a / degrees;
      return guarded ? guard * (d < 8.8 ? .2 : d < 10.2 ? lerp(.2, 1, (d - 8.8) / 1.4) : 1 - smoothstep(d, 15, 23)) : 0;
    };
    const stops = guard ? [0, 3, 6, 8.8, 10.2, 12.5, 15, 17, 19, 21, 23].map(d => d * degrees) : [];
    const first = guard ? 26 * degrees : 0, arc = [...stops, ...range(n(9), i => lerp(first, from, i / (n(9) - 1)))];
    const points = arc.map(a => [(radius + bulge(a)) * cos(a), (radius + bulge(a)) * sin(a), a]);
    const p0 = points.at(-1), p1 = [tip, length - corner], control = [lerp(p0[0], tip, .3), lerp(p0[1], p1[1], .45)], horn = [];
    for (let i = 1; i < n(4); i++) {
      const t = i / n(4);
      horn.push([0, 1].map(k => (1 - t) ** 2 * p0[k] + 2 * t * (1 - t) * control[k] + t * t * p1[k]));
    }
    const inner = min(corner, .45);
    for (let i = 0; i <= n(4); i++) horn.push([tip - corner + corner * cos(tau / 4 * i / n(4)), length - corner + corner * sin(tau / 4 * i / n(4))]);
    for (let i = 0; i <= n(3); i++) horn.push([gap + inner - inner * sin(tau / 4 * i / n(3)), length - inner + inner * cos(tau / 4 * i / n(3))]);
    horn.push([gap, lerp(length - inner, radius * sin(until), .5)]);
    horn.forEach((p, i) => points.push([...p, lerp(from, until, (i + 1) / (horn.length + 1))]));
    for (let i = 0; i < n(5); i++) {
      const a = lerp(until, tau / 4, i / (n(5) - 1));
      points.push([radius * cos(a), radius * sin(a), a]);
    }
    return points;
  };
  const a = quadrant(true), b = quadrant(false);
  return [...a, ...b.toReversed().slice(1).map(([x, y, at]) => [-x, y, tau / 2 - at]), ...b.slice(1).map(([x, y, at]) => [-x, -y, tau / 2 + at]),
    ...a.toReversed().slice(1, -1).map(([x, y, at]) => [x, -y, tau - at])];
}

// Raise a plan into a case middle. `levels` are [inset, z] from the bottom
// edge to the top edge; the bottom closes onto a circle of radius `back` and
// the top runs in to the bezel seat of radius `seat`. `droop(x, y)` lowers
// the horns towards the wrist, the underside by the share `under`.
// Returns the flank and the top as separate shapes, for different finishes.
function caseMiddle(plan, { levels, back, seat, droop = () => 0, under = .3, steps = 5 }) {
  const z0 = levels[0][1], z1 = levels.at(-1)[1], flat = plan.map(([x, y]) => [x, y]);
  const sag = (x, y, z) => point(x, y, z - droop(x, y) * lerp(under, 1, (z - z0) / (z1 - z0)));
  const round = (r, z) => plan.map(([, , a]) => sag(r * cos(a), r * sin(a), z));
  const edge = inset(flat, levels.at(-1)[0]), top = range(steps + 1, i => edge.map(([x, y], j) =>
    sag(lerp(x, seat * cos(plan[j][2]), i / steps), lerp(y, seat * sin(plan[j][2]), i / steps), z1)));
  const flank = [round(back, z0), ...levels.map(([d, z]) => inset(flat, d).map(([x, y]) => sag(x, y, z)))];
  return { flank: sweep(flank, { caps: false, open: true, crease: 24 }), top: sweep(top, { caps: false, open: true, crease: 24 }) };
}

// A crown along X from the case flank: a stem, a fluted grip and a domed end.
function crownOf(radius, length, teeth, detail, onion = 0) {
  const per = detail > 1 ? 4 : 2, r = radius, grip = onion
    ? range(7, i => [r * (1 - onion * (2 * i / 6 - 1) ** 2), lerp(.35, length - .3, i / 6)]) : [[r, .4], [r, length - .4]];
  const profile = [[0, -2], [r * .45, -2], [r * .45, 0], [grip[0][0] - .4, 0], ...grip, [grip.at(-1)[0] - .45, length], [r * .5, length], [r * .42, length + .16], [0, length + .16]];
  return turn(profile, detail ? teeth * per : 16, { mod: detail ? (i, k) => k > 3 && k < 4 + grip.length && i % per >= per / 2 ? -.06 * r : 0 : undefined })
    .rotateY(tau / 4);
}

// A sapphire crystal: a flat underside, a polished edge and a domed top.
function crystalOf(radius, low, edge, dome, segments) {
  const profile = [[0, low], [radius, low], [radius, edge - .25], [radius - .25, edge], ...range(8, i => {
    const a = tau / 4 * (i + 1) / 8;
    return [(radius - .25) * cos(a), edge + dome * sin(a)];
  })];
  profile.at(-1)[0] = 0;
  return turn(profile, segments);
}

// A cut-out dial: a disc with openings, each lined with a wall.
function dialPlate(radius, z, openings, segments, depth = .3) {
  const face = new Shape(circle(radius, segments).map(([x, y]) => new Vector2(x, y)));
  for (const opening of openings) face.holes.push(new Path(opening.map(([x, y]) => new Vector2(x, y))));
  return [new ShapeGeometry(face).translate(0, 0, z), ...openings.map(opening => wall(opening, z - depth, z))];
}

// ---------------------------------------------------------- bracelet, strap

// The side of a link: flat underneath, rounded over the top at both ends.
function linkSide(length, thick, detail, top = .95) {
  const n = [1, 2, 4][detail], points = [];
  for (const [x, z, r, start] of [[-length / 2 + .3, .3, .3, 180], [length / 2 - .3, .3, .3, 270], [length / 2 - top, thick - top, top, 0], [-length / 2 + top, thick - top, top, 90]]) {
    for (let k = 0; k <= n; k++) points.push([x + r * cos((start + 90 * k / n) * degrees), z + r * sin((start + 90 * k / n) * degrees)]);
  }
  return points;
}

// A bracelet of separate links between two places on the path. `rows` are
// [from, to, polished, stagger] across the half width; staggered rows sit
// half a link along, as the centre links of a three-row bracelet do. The
// links make way for a clasp of `claspLength` in the middle of the path.
function braceletOf(path, { rows, width, taper, thick, pitch, from, claspLength, detail }) {
  const { length } = path, n = round((length - 2 * from) / pitch), p = (length - 2 * from) / n, brushed = [], polished = [];
  const half = s => lerp(width, taper, smoothstep(min(s, length - s), 4, length * .36)) / 2, bevel = detail ? .32 : 0;
  const side = linkSide(p - .24, thick, detail);
  for (const [a, b, shiny, stagger] of rows) for (let i = 0; i < n - (stagger ? 1 : 0); i++) {
    const s = from + (i + .5 + (stagger ? .5 : 0)) * p, h = half(s);
    if (abs(s - length / 2) < claspLength / 2 - (stagger ? .2 : .6) * p) continue;
    const { body, ends } = prism(side, a * h + .07, b * h - .07, bevel, detail > 1), raise = shape => path.seat(shape.translate(0, 0, shiny ? .1 : 0), s);
    (shiny ? polished : brushed).push(raise(lay(body, (x, y) => [x / 7 + .37 * i, y / 7 + a])));
    polished.push(...ends.map(raise));
    // The heads of the pins that join the links show along both edges.
    if (detail > 1) for (const [edge, out] of [[a, -1], [b, 1]]) if (abs(edge) === 1) {
      polished.push(path.seat(turn([[0, 0], [.55, 0], [.55, .05], [.42, .1], [0, .1]], 12).rotateX(-out * tau / 4).translate(0, edge * h - out * .08, thick * .47), s));
    }
  }
  return { brushed, polished, half };
}

// A folding clasp in the middle of the path: a brushed cover over two
// polished blades, a hinged safety catch and a raised boss.
function claspOf(path, width, long, thick) {
  const at = path.length / 2, half = width / 2, grain = (s, v, z) => [s / 7, (v + z) / 7];
  return {
    brushed: [path.ribbon(() => bar(half, thick - 1.9, thick, .32), at - long / 2, at + long / 2, 1.4, { uv: grain })],
    polished: [
      path.ribbon(() => bar(half - 1.4, .12, thick - 2.05, .2), at - long / 2 + 1.5, at + long / 2 - 1.5, 2.2, { uv: grain }),
      path.ribbon(() => bar(half - 2.3, thick - .1, thick + .55, .22), at + long / 2 - 9, at + long / 2 - .4, 1.2, { uv: grain }),
      path.ribbon(() => bar(half - 2.3, thick - .1, thick + 1.15, .22), at + long / 2 - .4, at + long / 2 + .7, 1.2, { uv: grain }),
      lay(path.seat(pad(circle(1.7, 24), thick - .05, .3, .12), at - long / 5), (x, y) => [x / 7, y / 7]),
    ],
  };
}

// Solid end links between the horns, their inner faces following the barrel.
function endLinks({ radius, gap, reach, top, low, rows }) {
  const one = (from, to) => sweep(range(7, i => {
    const x = lerp(from, to, i / 6), inner = sqrt((radius + .12) ** 2 - x * x), outer = reach + 1.5;
    return [[inner, low + .4], [outer - .6, low], [outer, low + .6], [outer, top(outer) - .45], [outer - .45, top(outer - .45)],
      [lerp(inner, outer, .6), top(lerp(inner, outer, .6))], [lerp(inner, outer, .3), top(lerp(inner, outer, .3))], [inner, top(inner)]]
      .map(([y, z]) => point(x, y, z));
  }), { crease: 28 });
  const brushed = [], polished = [];
  for (const [a, b, shiny] of rows) for (const turned of [0, tau / 2]) {
    const link = lay(one(a * gap + .08, b * gap - .08).translate(0, 0, shiny ? .08 : 0).rotateZ(turned), (x, y) => [y / 7, x / 7]);
    (shiny ? polished : brushed).push(link);
  }
  return { brushed, polished };
}

// A padded strap section: flat on the skin, round at the edges, full on top.
function padded(half, thick, crown) {
  const r = min(thick * .45, half), points = [];
  for (const [side, start] of [[-1, 180], [1, 270]]) for (let k = 0; k <= 3; k++) {
    const a = (start + 90 * k / 3) * degrees;
    points.push([side * (half - r) + r * cos(a), r + r * sin(a)]);
  }
  for (const [side, start] of [[1, 0], [-1, 90]]) for (let k = 0; k <= 3; k++) {
    const a = (start + 90 * k / 3) * degrees, v = side * (half - r) + r * cos(a);
    points.push([v, thick - r + r * sin(a) + crown * (1 - (v / half) ** 2)]);
  }
  points.splice(12, 0, ...[.55, .2, -.2, -.55].map(k => [k * half, thick + crown * (1 - k * k)]));
  return points;
}

// A two-piece leather strap. The 6 o'clock piece passes under the far side
// of a pin buckle, over its bar and on through two keepers; with `folding`
// the two pieces end at a folding clasp instead. Returns shapes by finish.
function strapOf(path, { width, end, thick, thin, crown = .35, folding = 0, detail }) {
  const { length } = path, centre = length / 2, cut = folding / 2, pin = centre + 3, tip = pin + 27;
  const half = s => lerp(width, end, smoothstep(min(s, length - s), 4, length * .32)) / 2;
  const depth = s => lerp(thick, thin, smoothstep(min(s, length - s), 4, length * .3));
  const lift = s => folding ? 0 : (thin + .3) * smoothstep(s, pin - 7.5, pin + .5);
  const nose = (s, to) => sqrt(clamp(1 - ((s - to + 7) / 7) ** 2, .03, 1));
  const pieces = folding
    ? [[0, centre - cut + 2, s => padded(half(s), depth(s), crown)], [centre + cut - 2, length, s => padded(half(s), depth(s), crown)]]
    : [[0, tip, s => padded(half(min(s, centre)) * (s > tip - 7 ? nose(s, tip) : 1), depth(min(s, centre)), crown).map(([v, z]) => [v, z + lift(s)])],
      [pin - .8, length, s => padded(half(s), depth(s), crown)]];
  const top = s => (folding || s < pin - 8 || s > tip ? depth(s) : depth(centre) + lift(s)) + crown * .75;
  const grain = (s, v) => [s / 40, v / width + .5], pitch = [4.5, 1.6, 1][detail];
  const leather = pieces.map(([from, to, profile]) => path.ribbon(profile, from, to, pitch, { uv: grain, crease: 50 }));
  // Edge paint: a glossy coat that stands a hair proud of both cut edges.
  const paint = pieces.flatMap(([from, to, profile]) => [-1, 1].map(side => path.ribbon(s => {
    const section = profile(s), reach = max(...section.map(([v]) => v)), low = min(...section.map(([, z]) => z)), high = max(...section.filter(([v]) => abs(v) > reach - .1).map(([, z]) => z));
    return [[reach - .25, low - .03], [reach + .04, low + .3], [reach + .04, high - .25], [reach - .25, high + .03]].map(([v, z]) => [side * v, z]);
  }, from, to, pitch, { caps: false, open: true, crease: 50 })));
  // Saddle stitches along both edges, each thread sunk into its two holes.
  const thread = sweep([[-1.05, .05], [-.7, .19], [.7, .19], [1.05, .05]].map(([x, r]) => range(6, j => point(x, r * 1.15 * cos(tau * j / 6), r * sin(tau * j / 6)))), { crease: 70 });
  const stitches = [], holes = [], metal = [], loops = [];
  const sew = (s, v, across) => {
    const z = top(s) - crown * .45 * (v / half(min(s, length - s))) ** 2 - .02, lie = shape => across ? shape.rotateZ(tau / 4) : shape;
    stitches.push(path.bend(lie(thread.clone()).translate(s, v, z)));
    if (detail > 1) for (const d of [-1.05, 1.05]) holes.push(path.bend(print(circle(.24, 8), 0).translate(s + (across ? 0 : d), v + (across ? d : 0), z + .032)));
  };
  if (detail) for (const [from, to] of folding ? [[2.6, centre - cut - 1], [centre + cut + 1, length - 2.6]] : [[2.6, tip - 8], [tip + 3, length - 2.6]]) {
    const n = round((to - from) / [5, 3.6, 2.6][detail]);
    for (let i = 0; i < n; i++) for (const side of [-1, 1]) {
      const s = from + (to - from) * (i + .5) / n, edge = s > centre && !folding && s < tip ? half(centre) * (s > tip - 7 ? nose(s, tip) : 1) : half(s);
      sew(s, side * (edge - 1.7));
    }
  }
  // A row across each piece below its bar closes the fold around it.
  if (detail) for (const s of [6.2, length - 6.2]) for (let v = -half(s) + 3.2; v < half(s) - 2.2; v += 2.7) sew(s, v + .5, true);
  if (folding) {
    // Blades under a cover, and a bar through the end of each piece.
    const clasp = claspOf(path, end + 1.6, folding, 3.4);
    metal.push(...clasp.brushed, ...clasp.polished, ...[-1, 1].map(k => path.bend(turn([[0, -end / 2 - 1.1], [.8, -end / 2 - 1.1], [.8, end / 2 + 1.1], [0, end / 2 + 1.1]], 12)
      .rotateX(tau / 4).translate(centre + k * (cut - 1.2), 0, thin / 2 + .3))));
  } else {
    // Adjustment holes, two keepers, and the buckle: a frame, its bar and a tongue.
    for (let i = -2; i <= 3; i++) if (i) holes.push(path.bend(print(circle(.8, 14), 0).translate(pin + i * 6.5, 0, top(pin + i * 6.5) + crown * .25 + .012)));
    const hoop = s => {
      const w = half(centre) + .3, low = .05, high = 2 * thin + crown + .75, loop = range(28, i => {
        const a = tau * i / 28, x = Math.sign(cos(a)) * abs(cos(a)) ** .3, z = Math.sign(sin(a)) * abs(sin(a)) ** .4;
        return [w * x, (low + high) / 2 + (high - low) / 2 * z, x, z];
      });
      return path.bend(sweep(loop.map(([v, z, nv, nz]) => [[-2.1, .1], [-1.8, .85], [1.8, .85], [2.1, .1]].map(([x, out]) => point(s + x, v + nv * out, max(.12, z + nz * out)))),
        { closed: true, crease: 50, uv: loop.flatMap((_, i) => [0, 1, 2, 3].map(k => [k / 8, i / 28])) }));
    };
    loops.push(hoop(pin + 9), hoop(pin + 19));
    const far = pin - 8.4, reach = half(centre) + 1.6, level = s => lerp(depth(centre) + crown + .75, thin * .5, (s - far) / (pin - far));
    const frame = range(44, i => {
      const a = tau * i / 44, x = Math.sign(cos(a)) * abs(cos(a)) ** .28, y = Math.sign(sin(a)) * abs(sin(a)) ** .28;
      return point((far + pin) / 2 + (pin - far) / 2 * x, reach * y, 0);
    });
    metal.push(path.bend(sweep(frame.map((p, i) => {
      const t = frame[(i + 1) % 44].clone().sub(frame[(i + 43) % 44]).normalize(), wide = p.x < far + 1.2 ? 1.1 : .78;
      return range(8, j => point(p.x + t.y * wide * cos(tau * j / 8 + tau / 16), p.y - t.x * wide * cos(tau * j / 8 + tau / 16), level(p.x) + .72 * sin(tau * j / 8 + tau / 16)));
    }), { closed: true, crease: 34 })));
    metal.push(path.bend(sweep(range(9, i => {
      const t = i / 8, s = lerp(pin + .2, far - 1.2, t), z = lerp(level(pin) + .5, level(far) + 1.05, t) + .9 * sin(tau / 2 * t) * (1 - t);
      return range(8, j => point(s, .68 * cos(tau * j / 8), z + .45 * sin(tau * j / 8)));
    }), { crease: 50 })));
  }
  return { leather, paint, stitches, holes, metal, loops, top };
}

// ----------------------------------------------------------------- watches

const steel = '#c6cacd', whiteGold = '#e4e5e2', lume = '#e8ecd9', ink = '#16181b', blued = '#1c3a8a';
const polish = [1, .1], satin = [1, .3];

// Every watch is built in its case frame and worn on either wrist. The build
// receives `set` to place case shapes, `draw` to add a finish, the `path` maker
// for its band and `hands` to add the hands that tell the time.
const worn = (id, y0, backRadius, make, lift = 0) => part(id, ['wrist_l', 'wrist_r'], ({ surfaces, side, color, options, finish, figure }) => {
  const detail = { simple: 0, fine: 2 }[figure.detail.trim] ?? 1, wrist = fitWrist(surfaces, side, y0), seat = seatCase(wrist, backRadius, .5 + lift);
  const toSocket = new Matrix4().makeBasis(point(0, side, 0), point(0, 0, -1), point(-side, 0, 0)).setPosition(0, y0, 0);
  const draw = (name, tint, shapes, ...rest) => finish(name, tint, shapes.map(shape => shape.applyMatrix4(toSocket)), ...rest);
  const set = shapes => shapes.map(shape => shape.applyMatrix4(seat.matrix));
  const whole = toSocket.clone().multiply(seat.matrix), axis = point(0, 0, 1).transformDirection(whole);
  const time = clock(options.time);
  // Hands are [name, angle, colour, shapes pointing to twelve, metalness, roughness, look],
  // turning about [x, y] on the dial. `angle` names an angle of the clock, or
  // works one out from the clock and the watch's other readings.
  const readings = { ...options.readings };
  const hands = (list, [x, y] = [0, 0]) => list.forEach(([name, key, tint, shapes, ...rest]) => {
    const angleOf = typeof key === 'function' ? key : now => now[key], angle = angleOf(time, readings);
    const mesh = turning(draw(name, tint, set(shapes.map(shape => shape.rotateZ(-angle).translate(x, y, 0))), ...rest), 'angle',
      point(x, y, 0).applyMatrix4(whole).multiplyScalar(.001), axis, angle), turn = mesh.userData.setTime;
    mesh.userData.setTime = (now, given) => turn({ angle: angleOf(now, Object.assign(readings, given)) });
  });
  // Brushed steel: hairlines along u, in relief and in tone.
  const brushed = () => detail ? { uv: true, ...relief('Brushed', detail > 1 ? 256 : 128, brushing, { depth: .34, tone: .1 }) } : {};
  make({ side, color, options, detail, time, seat, set, draw, hands, brushed, toSocket, path: fit => wristPath(wrist, seat, fit) });
}, { options: ['time', 'readings'] });

// The date in its window: `numerals(day)` are the shapes of its figures,
// redrawn when the watch is given a new time.
function dateOf({ draw, time, toSocket }, name, tint, numerals) {
  const mesh = draw(name, tint, numerals(time.day), 0, .6);
  let shown = time.day;
  mesh.userData.setTime = ({ day }) => {
    if (day === shown) return;
    const shapes = numerals(shown = day).map(shape => shape.applyMatrix4(toSocket).scale(.001, .001, .001)), offsets = [0];
    for (const shape of shapes) offsets.push(offsets.at(-1) + shape.attributes.position.count);
    for (const key of ['position', 'normal']) mesh.geometry.setAttribute(key, new Float32BufferAttribute(shapes.flatMap(shape => [...shape.attributes[key].array]), 3));
    mesh.geometry.setIndex(shapes.flatMap((shape, i) => [...shape.index.array].map(v => v + offsets[i])));
  };
}

// Applied hour markers with luminous filling: [outline, lume outline] pairs set at an hour.
const filled = (outline, z, margin = .3) => ({ frame: pad(outline, z, .44, .1), fill: pad(inset(outline, margin), z + .3, .2, .04) });

function gmt({ color = steel, detail, time, set, draw, hands, brushed, toSocket, path: fit }) {
  const R = 19.7, gap = 10, reach = 21.4, low = 1.5, high = 6.5, dial = 7.25, glass = 9.8, fine = [.5, .7, 1.8][detail], around = [48, 96, 192][detail];
  // The horns fall away from the bezel towards the wrist; the crown guards slope a little.
  const droop = (x, y) => 4.5 * clamp((abs(y) - sqrt(max(0, 19.2 ** 2 - x * x))) / 8.4, 0, 1.2) ** 1.6 * smoothstep(abs(y), 9, 13)
    + 1.1 * smoothstep(hypot(x, y) - R, .3, 2.6) * (1 - smoothstep(abs(y), 7, 10));
  const plan = horned({ radius: R, gap, tip: 13.5, length: 24, flare: .9, corner: 1, guard: 2.5, fine });
  const middle = caseMiddle(plan, { levels: [[.55, low], [0, low + .55], [0, high - .6], [.6, high]], back: 17, seat: 18.8, droop, steps: [2, 4, 8][detail] });
  const top = y => high - droop(gap + 1.6, y) - .05;
  const band = fit({ reach, height: -.45, width: 20, clearance: .5 }), ends = endLinks({ radius: R, gap, reach, top, low: -.3, rows: [[-1, -.43, false], [-.43, .43, true], [.43, 1, false]] });
  const links = braceletOf(band, { rows: [[-1, -.43, false], [-.43, .43, true, true], [.43, 1, false]], width: 20, taper: 16, thick: 3.2, pitch: 6.4, from: 1.9, claspLength: 27, detail });
  const clasp = claspOf(band, 17, 27, 3.5);

  // Knurled bezel: a toothed grip edge around a two-colour 24-hour insert.
  const per = detail > 1 ? 4 : 2, teeth = [0, 60, 90][detail];
  const rim = turn([[15.3, 6.5], [19.4, 6.5], [20.05, 6.9], [20.05, 8.05], [19.55, 8.62], [19.2, 8.62], [19.2, 8.3], [15.6, 8.3], [15.6, 9.15], [15.45, 9.25], [15.3, 9.15]],
    teeth ? teeth * per : 48, { mod: teeth ? (i, k) => (k === 2 || k === 3) && i % per >= per / 2 ? -.3 : 0 : undefined });
  const slope = .14, lie = r => 9.12 - (r - 15.62) * slope;
  const insert = from => turn([[15.62, 8.3], [19.18, 8.3], [19.18, lie(19.18)], [15.62, lie(15.62)]], around / 2, { from, arc: tau / 2 });
  const onInsert = (shape, hour, r) => spin(shape.rotateX(-atan(slope)), tau * hour / 24, r, lie(r) + .02);
  const scale = range(24, h => h === 0 ? onInsert(print([[-1.5, 1.2], [0, -1.3], [1.5, 1.2]]), 0, 17.4)
    : h % 2 ? onInsert(print(rect(.5, 1.5)), h, 17.4) : onInsert(numeral(h, 2.15, .34), h, 17.4));

  const crown = crownOf(3.4, 3.7, 30, detail).translate(R + .55, 0, 4);
  const back = turn([[0, 0], [14.6, 0], [16.6, .45], [17.5, 1.3], [17.5, 2], [0, 2]], around);
  const rehaut = turn([[14.3, dial], [15.15, 8.55], [15.3, 8.55], [15.3, dial - .3], [14.3, dial - .3]], around);
  const pinion = turn([[0, dial], [1.1, dial], [1.1, 7.82], [.85, 7.82], [.85, 8.24], [.6, 8.24], [.6, 8.36], [.45, 8.46], [0, 8.46]], 24);
  const bars = [-1, 1].map(k => turn([[0, -gap], [.75, -gap], [.75, gap], [0, gap]], 12).rotateY(tau / 4).translate(0, k * reach, 1.15));
  const grain = (x, y) => [y / 7, x / 7];
  draw('brushed', color, [...set([lay(middle.top, grain), lay(back, grain), ...ends.brushed]), ...links.brushed, ...clasp.brushed], ...satin, brushed());
  draw('polish', shade(color, .02), [...set([middle.flank, rim, crown, rehaut, pinion, ...bars, ...ends.polished]), ...links.polished, ...clasp.polished], ...polish);
  draw('night', '#14264d', set([insert(0)]), .1, .16, { kind: 'enamel' });
  draw('day', '#8f1d26', set([insert(tau / 2)]), .1, .16, { kind: 'enamel' });
  draw('scale', '#d7d9d6', set(scale), .7, .32);

  // A gloss black dial with a date window, luminous markers in polished
  // surrounds and a printed minute track.
  const window = rect(2.7, 2.3).map(([x, y]) => [x + 11.55, y]);
  draw('dial', '#0a0b0d', set(dialPlate(14.35, dial, [window], around)), .1, .22, { kind: 'enamel' });
  const frames = [], fills = [];
  for (let h = 0; h < 12; h++) {
    if (h === 3) continue;
    const { frame, fill } = h === 0 ? filled([[-1.9, 12.95], [0, 9.55], [1.9, 12.95]], dial, .42)
      : h % 3 ? filled(circle(1.32, detail ? 28 : 12, 0, 11.75), dial) : filled(rect(1.75, 3.9, .12).map(([x, y]) => [x, y + 11.1]), dial);
    frames.push(spin(frame, tau * h / 12));
    fills.push(spin(fill, tau * h / 12));
  }
  draw('markers', whiteGold, set(frames), ...polish);
  draw('lume', lume, set(fills), 0, .55);
  draw('track', '#e9eae6', set(range(60, i => spin(print(rect(i % 5 ? .13 : .26, i % 5 ? .85 : 1.1)), tau * i / 60, 13.7, dial + .02))), 0, .6);
  draw('date', '#f0eee7', set([print(rect(3.3, 2.9).map(([x, y]) => [x + 11.55, y]), dial - .28)]), 0, .5);
  dateOf({ draw, time, toSocket }, 'numerals', ink, day => set([numeral(day, 1.75, .27).translate(11.55, 0, dial - .26)]));

  // The fourth hand shows a second time zone, `gmtOffset` hours from the first.
  const away = (now, { gmtOffset = 0 }) => now.day24 + tau * gmtOffset / 24;
  hands([
    ['day_hand', away, '#b0202b', [hand([[-1.7, .34], [9.9, .22], [9.95, 1.8], [13.5, .05]], dial + .38, .13, slab)], .3, .3],
    ['day_lume', away, lume, [hand([[10.4, 1.2], [12.55, .1]], dial + .5, .05, slab)], 0, .55],
    ['hour_hand', 'hour', whiteGold, [hand([[-2.2, .45], [-1.7, .72], [4.45, .62], ...lobe(5.9, 1.56), [7.35, .64], [9.35, .05]], dial + .6, .17, table)], ...polish],
    ['hour_lume', 'hour', lume, [hand([[.9, .3], [4.5, .3], ...lobe(5.9, 1.14), [7.45, .34], [8.7, .06]], dial + .76, .05, slab)], 0, .55],
    ['minute_hand', 'minute', whiteGold, [hand([[-2.6, .45], [-2, .7], [10.7, .62], [11.2, .62], [13.3, .05]], dial + .8, .17, table)], ...polish],
    ['minute_lume', 'minute', lume, [hand([[2.6, .34], [10.8, .34], [12.4, .08]], dial + .96, .05, slab)], 0, .55],
    ['second_hand', 'second', whiteGold, [hand([[-3.8, .34], [-2.6, .44], [-1.4, .16], [8.1, .12], ...lobe(9.1, .8), [10.1, .1], [13.7, .05]], dial + 1, .1, slab)], ...polish],
  ]);

  // A flat crystal stands proud of the bezel, a magnifier set over the date.
  const cyclops = turn([[0, 0], [3.3, 0], [3.3, .1], ...range(7, i => [3.3 * cos(tau / 4 * (i + 1) / 7), .1 + .72 * sin(tau / 4 * (i + 1) / 7)])].map(([r, z], i) => [i === 9 ? 0 : r, z]), [24, 40, 64][detail])
    .translate(11.55, 0, glass + .05);
  draw('crystal', '#ffffff', set([crystalOf(15.25, 8.6, glass, .05, around), cyclops]), 0, .03, { kind: 'lens', transparent: true, opacity: .1, depthWrite: false });
}

// A printed ring between two radii.
const annulus = (outer, inner, z, n = 96) => sweep([ring(circle(outer, n), z), ring(circle(inner, n), z)], { caps: false, open: true, crease: 60 });
// Four bars framing an opening of w by l around (x, y).
const framed = (w, l, x, y, z, wide = .42, h = .38) => [[w + 2 * wide, wide, 0, (l + wide) / 2], [w + 2 * wide, wide, 0, -(l + wide) / 2], [wide, l, (w + wide) / 2, 0], [wide, l, -(w + wide) / 2, 0]]
  .map(([a, b, dx, dy]) => pad(rect(a, b).map(([u, v]) => [u + x + dx, v + y + dy]), z, h, .12));

function saxon({ color = '#3a2317', detail, time, set, draw, hands, toSocket, path: fit }) {
  const R = 19.5, gap = 10, reach = 21.3, dial = 5.35, around = [48, 96, 192][detail], gold = '#e7e3dc';
  // A slim round case: a barrelled band under a stepped bezel.
  const body = turn([[0, 0], [15, 0], [17.4, .5], [18.9, 1.4], [19.4, 2.1], [19.5, 3.2], [19.4, 4.4], [19.15, 5], [19.15, 5.5], [18.9, 5.75], [18.35, 5.75],
    [18.35, 6.3], [17.65, 6.95], [17.25, 6.95], [17.25, dial - .3], [0, dial - .3]], around);
  // Slender horns, as if soldered to the band, curving down to the bars.
  const spine = new CatmullRomCurve3([[14.6, 4.7, 1.7], [17.5, 4.4, 1.3], [20, 3.5, .6], [22.2, 2.1, -.1], [23.7, .8, -.3]].map(p => point(...p)));
  const horn = sweep(range([5, 9, 15][detail], i => {
    const t = i / ([5, 9, 15][detail] - 1), { x: y, y: high, z: low } = spine.getPoint(t);
    return bar(lerp(1.2, .92, t), low, high, .32).map(([x, z]) => point(x, y, z));
  }), { crease: 28 });
  const horns = [-1, 1].flatMap(u => [0, tau / 2].map(turned => horn.clone().translate(u * (gap + 1.15), 0, 0).rotateZ(turned)));
  const bars = [-1, 1].map(k => turn([[0, -gap], [.7, -gap], [.7, gap], [0, gap]], 12).rotateY(tau / 4).translate(0, k * reach, .95));
  const crown = crownOf(3, 3.4, 36, detail, .1).translate(R + .5, 0, 3.3);
  const rehaut = turn([[16.55, dial], [17.25, 6.35], [17.4, 6.35], [17.4, dial - .2], [16.55, dial - .2]], around);

  // The strap: alligator grain, padded and stitched, on a pin buckle.
  const band = fit({ reach, height: -.85, width: 20, clearance: .55 });
  const strap = strapOf(band, { width: 19.8, end: 16, thick: 3.6, thin: 2.2, detail });
  const hide = draw('strap', color, [...strap.leather, ...strap.loops], 0, .5, detail ? { kind: 'leather', uv: true, map: relief('Scales', detail > 1 ? 512 : 256, scales, { tone: .32 }).map, bumpScale: .00011 } : { kind: 'leather' });
  // One texture serves both slots, so only `map` is handed over for disposal.
  if (detail) hide.material.bumpMap = hide.material.map;
  draw('edges', shade(color, -.06), strap.paint, 0, .28, { kind: 'leather' });
  if (detail) draw('stitching', shade(color, .22, -.1), strap.stitches, 0, .8, { kind: 'fabric' });
  draw('holes', '#120c09', strap.holes, 0, .9, { kind: 'leather' });
  draw('case', gold, [...set([body, ...horns, ...bars, crown, rehaut]), ...strap.metal], ...polish);

  // A silvered, grained dial with a sunk seconds register and a large date in
  // two framed windows.
  const sub = [0, -7.5], windows = [-1.6, 1.6].map(x => rect(2.7, 3.5).map(([u, v]) => [u + x, v + 7.4]));
  const grain = detail ? { uv: true, ...relief('Frost', detail > 1 ? 256 : 128, frost, { depth: .5, tone: .06 }) } : {};
  draw('dial', '#eceae4', set([...dialPlate(16.6, dial, [circle(4.4, 48, ...sub), ...windows], around),
    turn([[0, dial - .24], ...range(15, i => [.3 + i * .29, dial - .24 + (i % 2 ? .035 : 0)]), [4.5, dial - .26], [0, dial - .4]], [20, 48, 64][detail]).translate(...sub, 0)]
    .map(shape => lay(shape, (x, y) => [x / 9, y / 9]))), .35, .42, grain);
  draw('date', '#f3f1ea', set([print(rect(7, 4.3).map(([x, y]) => [x, y + 7.4]), dial - .28)]), 0, .5);
  dateOf({ draw, time, toSocket }, 'numerals', ink, day => set([day > 9 && numeral(floor(day / 10), 2.5, .36).translate(-1.6, 7.4, dial - .26),
    numeral(day % 10, 2.5, .36).translate(1.6, 7.4, dial - .26)].filter(Boolean)));
  const track = [annulus(15.95, 15.88, dial + .02, around), annulus(15.12, 15.05, dial + .02, around),
    ...range(60, i => spin(print(rect(i % 5 ? .07 : .16, .78)), tau * i / 60, 15.5, dial + .02)),
    annulus(4.02, 3.96, dial - .2, 64).translate(...sub, 0),
    ...range(60, i => spin(print(rect(i % 5 ? .05 : .1, i % 5 ? .34 : .62)), tau * i / 60, i % 5 ? 3.78 : 3.64, dial - .2).translate(...sub, 0))];
  draw('track', '#22252b', set(track), 0, .6);
  const batons = range(12, h => spin(hand(h === 6 ? [[13.4, .36], [14.4, .36]] : [[11.4, .36], [14.4, .36]], dial, .42), tau * h / 12));
  draw('markers', gold, set([...batons, ...framed(2.7, 3.5, -1.6, 7.4, dial), ...framed(2.7, 3.5, 1.6, 7.4, dial),
    turn([[0, dial], [.95, dial], [.95, 5.95], [.7, 5.95], [.7, 6.25], [.5, 6.38], [0, 6.38]], 24),
    turn([[0, dial - .22], [.5, dial - .22], [.5, dial + .2], [.35, dial + .28], [0, dial + .28]], 16).translate(...sub, 0)]), ...polish);
  const blue = [1, .16];
  hands([
    ['hour_hand', 'hour', blued, [hand([[-2.6, .2], [-1.6, .5], [1, .56], [4.6, .98], [6.4, .78], [9.4, .05]], dial + .62, .2)], ...blue],
    ['minute_hand', 'minute', blued, [hand([[-3, .2], [-1.8, .42], [2, .5], [8, .86], [10.6, .6], [14.5, .04]], dial + .86, .2)], ...blue],
  ]);
  hands([['second_hand', 'second', blued, [hand([[-1.3, .26], [-.7, .12], [3.7, .05]], dial + .02, .12, slab)], ...blue]], sub);
  draw('crystal', '#ffffff', set([crystalOf(17.2, 6.3, 7.05, .95, around)]), 0, .03, { kind: 'lens', transparent: true, opacity: .1, depthWrite: false });
}

// Two watches cut in flat polished facets that meet brushed tops along crisp
// edges, with diamond-cut indices and dauphine hands. `reserve` adds a
// power-reserve fan to a dial of packed snow on a five-row bracelet;
// otherwise the dial is ridged like a mountain side, on a leather strap.
const faceted = ({ radius: R, gap, tip, length, tone, reserve }) => ({ color = reserve ? '#bcbfc0' : '#1a1512', detail, time, set, draw, hands, brushed, toSocket, path: fit }) => {
  const k = R / 20.5, low = 1.3, high = 6.6, dial = 7.05, face = R - 5.3, reach = length - 2.8, fine = [.5, .7, 1.8][detail], around = [48, 96, 192][detail];
  const metal = reserve ? color : steel;
  const droop = (x, y) => 4.8 * clamp((abs(y) - sqrt(max(0, (R - .9) ** 2 - x * x))) / (length - .75 * R), 0, 1.2) ** 1.5 * smoothstep(abs(y), 8, 12);
  const plan = horned({ radius: R, gap, tip, length, flare: 1.6, corner: .5, fine });
  const middle = caseMiddle(plan, { levels: [[1.6, low], [0, 3.7], [1.1, high]], back: R - 2.4, seat: R - 1.7, droop, steps: [2, 4, 8][detail] });
  const bezel = turn([[R - 4.55, high], [R - 1.5, high], [R - 1.5, high + .4], [R - 3.1, 8.55], [R - 4.2, 8.72], [R - 4.55, 8.72]], around);
  const back = turn([[0, 0], [R - 5.5, 0], [R - 3.1, .5], [R - 2.1, 1.3], [R - 2.1, 2], [0, 2]], around);
  const rehaut = turn([[face, dial], [R - 4.6, 8.3], [R - 4.5, 8.3], [R - 4.5, dial - .3], [face, dial - .3]], around);
  const crown = crownOf(3.4 * k, 3.3, 28, detail).translate(R + .15, 0, 3.9);
  const pinion = turn([[0, dial], [1.15, dial], [1.15, 7.75], [.85, 7.75], [.85, 8.02], [.55, 8.02], [.55, 8.16], [.4, 8.24], [0, 8.24]], 24);
  const bars = [-1, 1].map(u => turn([[0, -gap], [.75, -gap], [.75, gap], [0, gap]], 12).rotateY(tau / 4).translate(0, u * reach, 1.05));
  const grain = (x, y) => [y / 7, x / 7], brushedShapes = set([lay(middle.top, grain), lay(back, grain)]), polished = set([middle.flank, bezel, rehaut, crown, pinion, ...bars]);
  const top = y => high - droop(gap + 1.6, y) - .05;

  if (reserve) {
    const rows = [[-1, -.64, false], [-.64, -.36, true, true], [-.36, .36, false], [.36, .64, true, true], [.64, 1, false]];
    const band = fit({ reach, height: -.45, width: 2 * gap, clearance: .5 }), ends = endLinks({ radius: R - 1.3, gap, reach, top, low: -.3, rows });
    const links = braceletOf(band, { rows, width: 2 * gap, taper: 18, thick: 3, pitch: 5.7, from: 1.9, claspLength: 26, detail });
    const clasp = claspOf(band, 18.5, 26, 3.3);
    brushedShapes.push(...set(ends.brushed), ...links.brushed, ...clasp.brushed);
    polished.push(...set(ends.polished), ...links.polished, ...clasp.polished);
  } else {
    const band = fit({ reach, height: -.75, width: 2 * gap, clearance: .55 });
    const strap = strapOf(band, { width: 2 * gap - .2, end: 16, thick: 3.5, thin: 2.3, folding: 34, detail });
    const hide = draw('strap', color, strap.leather, 0, .48, detail ? { kind: 'leather', uv: true, map: relief('Scales', detail > 1 ? 512 : 256, scales, { tone: .32 }).map, bumpScale: .00011 } : { kind: 'leather' });
    // One texture serves both slots, so only `map` is handed over for disposal.
    if (detail) hide.material.bumpMap = hide.material.map;
    draw('edges', shade(color, -.04), strap.paint, 0, .28, { kind: 'leather' });
    if (detail) draw('stitching', shade(color, .2, -.05), strap.stitches, 0, .8, { kind: 'fabric' });
    polished.push(...strap.metal.map(shape => shape.attributes.uv ? shape : lay(shape, grain)));
  }
  draw('brushed', metal, brushedShapes, ...satin, brushed());
  draw('polish', shade(metal, .02), polished.map(shape => { shape.deleteAttribute('uv'); return shape; }), ...polish);

  const window = [face - 4.1, 0], openings = [rect(2.9, 2.3).map(([x, y]) => [x + window[0], y])];
  const pivot = [-3 * k, -2.9 * k], fan = a => [pivot[0] + cos(a * degrees), pivot[1] + sin(a * degrees)];
  if (reserve) {
    // A sunk fan between seven and eight shows the power in reserve.
    openings.push([...range(15, i => fan(194 + 74 * i / 14).map((v, j) => pivot[j] + (v - pivot[j]) * 5.3 * k)),
      ...range(7, i => fan(268 - 74 * i / 6).map((v, j) => pivot[j] + (v - pivot[j]) * 1.3 * k))]);
    const surface = detail ? { uv: true, ...relief('Snow', detail > 1 ? 1024 : 256, snow, { depth: detail > 1 ? 9 : 3, tone: .22 }) } : {};
    draw('dial', tone, set(dialPlate(face + .05, dial, openings, around).map(shape => lay(shape, (x, y) => [x / 31 + .5, y / 31 + .5]))), 0, .5, surface);
    draw('register', '#b9bec4', set([print(circle(6 * k, 32, ...pivot), dial - .26)]), .8, .34);
  } else {
    // Fine ridges cross the dial like the strata of a mountain face: straight,
    // even and shallow, so they read as a pattern pressed into the dial.
    const ridges = 58, rows = ridges * [1, 4, 8][detail], rim = face + .05, reach = rim * .9995;
    const points = range(rows + 1, i => {
      const y = reach * (2 * i / rows - 1), half = sqrt(rim * rim - y * y), z = dial + (detail ? .01 * (1 - cos(tau * ridges * i / rows)) : 0);
      return [point(-half, y, z), point(half, y, z)];
    }).flat();
    const faces = range(rows, i => [[2 * i, 2 * i + 1, 2 * i + 3], [2 * i, 2 * i + 3, 2 * i + 2]]).flat();
    draw('dial', tone, set([solid(points, faces, { open: true, crease: 80 })]), .5, .36);
  }
  draw('date', '#f1f0ea', set([print(rect(3.3, 2.7).map(([x, y]) => [x + window[0], y]), dial + (reserve ? -.28 : .2))]), 0, .5);
  dateOf({ draw, time, toSocket }, 'numerals', ink, day => set([numeral(day, 1.7, .26).translate(...window, dial + (reserve ? -.26 : .22))]));
  draw('track', reserve ? '#30343a' : '#d9dcd6', set([...range(60, i => spin(print(rect(i % 5 ? .1 : .18, .62)), tau * i / 60, face - .5, dial + (reserve ? .03 : .2))),
    ...(reserve ? [0, 1, 2, 3, 4].map(i => print(rect(.16, i % 2 ? .6 : 1)).translate(0, 4.55 * k, dial - .24).rotateZ((104 + 74 * i / 4) * degrees).translate(...pivot, 0)) : [])]), 0, .6);

  // Diamond-cut indices: tall blocks cut back to a narrow table, doubled at twelve.
  const index = (w, l) => pad(rect(w, l), dial - .05, .9, w * .3, .5).translate(0, face - 1 - l / 2, 0);
  const indices = range(12, h => h === 3 ? [] : h ? [spin(index(h % 3 ? 1.35 * k : 1.8 * k, 4.1 * k), tau * h / 12)]
    : [-1, 1].map(u => index(1.3 * k, 4.1 * k).translate(u * .82 * k, 0, 0))).flat();
  const still = [...indices, ...framed(2.9, 2.3, ...window, dial - .05, .4, .5)];
  if (reserve) still.push(turn([[0, dial - .2], [.55, dial - .2], [.55, dial + .12], [.4, dial + .2], [0, dial + .2]], 16).translate(...pivot, 0));
  draw('indices', whiteGold, set(still), ...polish);
  // The reserve hand sweeps its fan from empty (0) to full (1).
  if (reserve) hands([['reserve_hand', (now, { reserve: left = .7 }) => (clamp(left, 0, 1) * 62 - 172) * degrees, whiteGold,
    [hand([[-.9, .2], [0, .4], [4.4 * k, .05]], dial - .1, .16)], ...polish]], pivot);
  const dauphine = (reachOf, tail, half) => hand([[-tail, .3 * half], [-.5, .96 * half], [.5, half], [reachOf, .05]], 0, .3, roof, .3);
  hands([
    ['hour_hand', 'hour', whiteGold, [dauphine(9.4 * k, 2.6, 1.3 * k).translate(0, 0, dial + .52)], ...polish],
    ['minute_hand', 'minute', whiteGold, [dauphine(face - 1.3, 3, 1.05 * k).translate(0, 0, dial + .8)], ...polish],
    ['second_hand', 'second', reserve ? blued : whiteGold, [hand([[-4.2, .3], [-3, .38], [-1.6, .14], [face - .9, .06]], dial + 1.02, .1, slab)], 1, .16],
  ]);
  draw('crystal', '#ffffff', set([crystalOf(R - 4.62, 8.3, 9.05, .5, around)]), 0, .03, { kind: 'lens', transparent: true, opacity: .1, depthWrite: false });
};

// Fine pebbles of calf leather.
const calf = () => {
  const a = lattice(84, 84, 61), b = lattice(27, 27, 62);
  return (u, v) => .65 * a(u, v) + .35 * b(u, v);
};

// The field watch: a blasted steel case on a one-piece leather strap that
// passes under the spring bars and the case back.
function field({ color = '#713e31', detail, time, set, draw, hands, path: fit }) {
  const R = 19, gap = 9, reach = 20.6, dial = 5.9, under = 1.62, around = [48, 96, 192][detail], cream = '#e9e3cc';
  const body = turn([[0, 0], [14.5, 0], [17, .5], [18.5, 1.4], [19, 2.2], [19, 5.2], [18.7, 5.6], [18.25, 5.6], [18.25, 6.3], [17.35, 7.2], [16.65, 7.2],
    [16.65, dial - .3], [0, dial - .3]], around);
  const spine = new CatmullRomCurve3([[14, 5.1, 1.8], [17.5, 4.8, 1.4], [20, 3.9, .8], [22, 2.6, .2], [23.2, 1.5, 0]].map(p => point(...p)));
  const horn = sweep(range([5, 9, 15][detail], i => {
    const t = i / ([5, 9, 15][detail] - 1), { x: y, y: high, z: low } = spine.getPoint(t);
    return bar(lerp(1.5, 1.25, t), low, high, .4).map(([x, z]) => point(x, y, z));
  }), { crease: 28 });
  const horns = [-1, 1].flatMap(u => [0, tau / 2].map(turned => horn.clone().translate(u * (gap + 1.45), 0, 0).rotateZ(turned)));
  const bars = [-1, 1].map(k => turn([[0, -gap], [.75, -gap], [.75, gap], [0, gap]], 12).rotateY(tau / 4).translate(0, k * reach, 1));
  const crown = crownOf(3.3, 3.6, 24, detail).translate(R + .4, 0, 3.6);
  const rehaut = turn([[16, dial], [16.65, 6.75], [16.8, 6.75], [16.8, dial - .2], [16, dial - .2]], around);
  const pinion = turn([[0, dial], [1.05, dial], [1.05, 6.52], [.8, 6.52], [.8, 6.78], [.55, 6.78], [.55, 6.92], [.4, 7], [0, 7]], 24);

  const band = fit({ reach: reach + 1.4, height: -under, width: 18, clearance: .95 });
  const strap = strapOf(band, { width: 18, end: 17, thick: 1.5, thin: 1.5, crown: .1, detail });
  const through = sweep([-1, 1].map(k => padded(9, 1.5, .1).map(([x, z]) => point(x, k * (reach + 1.5), z - under))));
  const leather = [...strap.leather, ...strap.loops, ...set([lay(through, (x, y) => [y / 40, x / 18 + .5])])];
  const hide = draw('strap', color, leather, 0, .56, detail ? { kind: 'leather', uv: true, map: relief('Calf', 256, calf, { tone: .3 }).map, bumpScale: .00012 } : { kind: 'leather' });
  // One texture serves both slots, so only `map` is handed over for disposal.
  if (detail) hide.material.bumpMap = hide.material.map;
  draw('edges', shade(color, -.08), strap.paint, 0, .3, { kind: 'leather' });
  if (detail) draw('stitching', shade(color, .3, -.15), strap.stitches, 0, .8, { kind: 'fabric' });
  draw('holes', '#150d0a', strap.holes, 0, .9, { kind: 'leather' });
  draw('case', steel, [...set([body, ...horns, ...bars, crown, rehaut, pinion]), ...strap.metal], 1, .36);

  // A deep blue dial with luminous numerals and a railway track.
  draw('dial', '#10283a', set(dialPlate(16.05, dial, [], around)), .1, .5);
  const hours = range(12, i => i + 1).map(h => numeral(h, 2.7, .42).translate(11.3 * sin(tau * h / 12), 11.3 * cos(tau * h / 12), dial + .03));
  draw('lume', cream, set([...hours, ...range(60, i => spin(print(rect(i % 5 ? .14 : .5, i % 5 ? .8 : 1)), tau * i / 60, 14.6, dial + .03)),
    annulus(15.4, 15.28, dial + .03, around)]), 0, .6);
  hands([
    ['hour_hand', 'hour', whiteGold, [hand([[-2.2, .4], [-1.4, .7], [5.2, 1.08], [6.4, .9], [8.6, .05]], dial + .32, .16, table)], ...satin],
    ['hour_lume', 'hour', cream, [hand([[1.2, .42], [5.2, .74], [7.7, .08]], dial + .47, .05, slab)], 0, .6],
    ['minute_hand', 'minute', whiteGold, [hand([[-2.6, .4], [-1.8, .6], [9.8, .86], [11, .7], [13.7, .05]], dial + .56, .16, table)], ...satin],
    ['minute_lume', 'minute', cream, [hand([[1.6, .34], [9.8, .56], [12.7, .07]], dial + .71, .05, slab)], 0, .6],
    ['seconds', 'second', '#d9553c', [hand([[-3.6, .3], [-2.4, .4], [-1.2, .14], [14.1, .06]], dial + .8, .1, slab)], .2, .4],
  ]);
  draw('crystal', '#ffffff', set([crystalOf(16.6, 6.6, 7.3, .85, around)]), 0, .03, { kind: 'lens', transparent: true, opacity: .1, depthWrite: false });
}

export const parts = {
  gmt_watch: worn('gmt_watch', -15, 17, gmt),
  saxon_watch: worn('saxon_watch', -15, 17, saxon),
  snow_dial_watch: worn('snow_dial_watch', -15, 17.5, faceted({ radius: 20.5, gap: 10, tip: 13.7, length: 24.4, tone: '#f3f5f7', reserve: true })),
  mountain_dial_watch: worn('mountain_dial_watch', -15, 16, faceted({ radius: 18.8, gap: 9.5, tip: 13, length: 22.6, tone: '#0b3122' })),
};
// The left arm held forward with the dial upright, as its wearer reads it.
const reading = { surfaceY: 0, joints: { shoulder_l: { raise: 110, abduct: 0, twist: -135 }, elbow_l: { flex: 30 }, shoulder_r: { abduct: 12 }, elbow_r: { flex: 7 } } };
const face = { at: 'wrist_l', pose: reading, offset: [-.018, .011, -.023], az: -110, el: 31, height: .062, outfit: 'tee' };
// The second view looks along the flank from the crown, where the crystal
// mirrors the dark of the studio rather than its lights.
const flank = { at: 'wrist_l', pose: reading, offset: [-.016, .008, -.021], az: -48, el: 27, height: .068, outfit: 'tee' };
// The two close-ups of every watch here, for the original `watch` as well.
export const shots = { dial: face, side: flank };
const views = { shot: face, shots: [face, flank] };
// The rebuilt original watch, under its v0.1.0 id.
export const classics = { watch: worn('watch', -13.5, 16, field, 1.92) };
export const catalog = [
  { id: 'watch', label: 'Field watch', group: 'wrist', family: 'female', ...views },
  { id: 'gmt_watch', label: 'GMT travel watch', group: 'wrist', family: 'male', ...views },
  { id: 'saxon_watch', label: 'Saxon dress watch', group: 'wrist', family: 'male', ...views },
  { id: 'snow_dial_watch', label: 'Snow dial watch', group: 'wrist', family: 'male', ...views },
  { id: 'mountain_dial_watch', label: 'Mountain dial watch', group: 'wrist', family: 'female', ...views },
];
