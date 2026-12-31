// Spectacles, sunglasses and a chain to hang them from. Each frame is drawn
// flat around its lens outline, then bent and seated on the measured face.
import {
  BufferGeometry, CatmullRomCurve3, Color, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute,
  LatheGeometry, MathUtils, Matrix4, MeshStandardMaterial, Quaternion, Shape, SkinnedMesh, SphereGeometry, SRGBColorSpace,
  TorusGeometry, Uint16BufferAttribute, Vector2, Vector3,
} from 'three';
import { repeating } from '../shared/repeating.mjs';
import { skinBlender } from '../garment.mjs';
import { generator } from '../strands.mjs';
import { made } from '../shared/pose-grid.mjs';
import { hangs } from './hang.mjs';
import { ink, part, point, silver, sorted, tau, tube } from './kit.mjs';

const { clamp, degToRad, lerp, smoothstep } = MathUtils;
const { abs, ceil, cos, hypot, max, min, sign, sin } = Math;
const power = (t, e) => sign(t) * abs(t) ** e;

// --- Measuring the face -------------------------------------------------

const faceSurfaces = (socket, material) => /^Human_(skin|brows|lashes|brow_fibres|lash_fibres)$/.test(material);

// Heights are measured from the line between the eyes.
function* measureFace({ local, surfaces }) {
  const eye = local('eye_l').lerp(local('eye_r'), .5);
  const near = p => p.y > eye.y - 62 && p.y < eye.y + 42;
  const ahead = yield* sorted(surfaces, ['x', 'y', 'z'], p => near(p) && p.z > eye.z - 45);
  yield;
  const across = yield* sorted(surfaces.filter(s => s.material === 'Human_skin'), ['z', 'y', 'x'], near);
  yield;
  // The foremost surface on either side of the midline.
  const front = (x, y) => max(...ahead(x, eye.y + y), ...ahead(-x, eye.y + y));
  // The detailed skin comes first. The coarse one lies up to 2 mm further out
  // beside a narrow nose, so pads on wire touch the detailed one alone.
  const skin = surfaces.filter(s => s.material === 'Human_skin').slice(0, 1), detailed = yield* sorted(skin, ['x', 'y', 'z'], p => near(p) && p.z > eye.z - 45);
  const nose = (x, y) => max(...detailed(x, eye.y + y), ...detailed(-x, eye.y + y));
  yield;
  // The side of the skull, from the inside out, so that the ear is left out.
  function side(y, z) {
    const found = across(z, eye.y + y);
    return max(...[1, -1].map(s => min(...found.map(x => s * x).filter(x => x > 40)))
      .map(x => Number.isFinite(x) ? x : 0));
  }
  const ear = [];
  for (const { vertices, material } of surfaces) if (material === 'Human_skin') for (const p of vertices) {
    const y = p.y - eye.y;
    if (p.z > -35 && p.z < 22 && y > -50 && y < 14 && abs(p.x) > side(16, p.z) + 3) ear.push({ y, z: p.z });
  }
  // The rim of a small ear hardly stands out from a wide head. There the skin
  // steps outwards, or a line from the side meets skin behind it.
  yield;
  const layers = yield* sorted(skin, ['z', 'y', 'x'], p => near(p) && p.z < 30);
  const covers = (y, z) => [1, -1].some(s => {
    const [here, above] = [y, y + 1].map(h => layers(z, eye.y + h).map(x => s * x).filter(x => x > 40));
    return here.length && above.length && max(...here) - min(...here, max(...above)) > 1.5;
  });
  let top = ear.reduce((y, p) => max(y, p.y), ear.length ? -Infinity : 3);
  yield;
  for (let y = ceil(top); y < 18; y += .5) for (let z = -34; z < 24; z += 2) if (covers(y, z)) top = y;
  const half = side(6, eye.z - 30) || 68;
  return { eye, front, nose, side, ear, top, scale: clamp((half + 2.6) / 71, .82, 1.12) };
}

// --- Flat outlines ------------------------------------------------------

// A lens, as a squared ellipse. `taper` narrows the bottom, `lift` raises the
// outer corner and `shear` carries the bottom away from the nose.
function outline({ width, height, corner = 2, taper = 0, lift = 0, shear = 0, bridge, drop = 2 }, scale, count = 120) {
  const raw = Array.from({ length: 720 }, (_, i) => {
    const u = power(cos(tau * i / 720), 2 / corner), v = power(sin(tau * i / 720), 2 / corner);
    return [scale * (bridge / 2 + width / 2 * (1 + u * (1 + taper * v)) - shear * v), scale * (height / 2 * v + lift * u * (.6 + .4 * v) - drop)];
  });
  // Even spacing keeps the bevels regular around tight corners.
  const along = [0];
  raw.forEach(([x, y], i) => {
    const [nx, ny] = raw[(i + 1) % raw.length];
    along.push(along[i] + hypot(nx - x, ny - y));
  });
  const points = [];
  for (let i = 0, k = 0; i < count; i++) {
    const at = along[raw.length] * i / count;
    while (along[k + 1] < at) k++;
    const t = (at - along[k]) / (along[k + 1] - along[k]), [x, y] = raw[k], [nx, ny] = raw[(k + 1) % raw.length];
    points.push([lerp(x, nx, t), lerp(y, ny, t)]);
  }
  return points;
}

// Outward normals of a counterclockwise loop.
const loopNormals = loop => loop.map((_, i) => {
  const [ax, ay] = loop.at(i - 1), [bx, by] = loop[(i + 1) % loop.length], d = hypot(bx - ax, by - ay);
  return [(by - ay) / d, (ax - bx) / d];
});

// The nearest point of a convex loop, with the distance and the direction
// from it. Neighbouring points outside project to neighbouring points on it.
function nearest(loop, x, y) {
  let best = Infinity, atX, atY, inside = true, a = loop[0];
  for (let i = loop.length; i--;) {
    const b = a;
    a = loop[i];
    const ax = a[0], ay = a[1], ex = b[0] - ax, ey = b[1] - ay;
    if (ex * (y - ay) - ey * (x - ax) < 0) inside = false;
    const t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
    const px = ax + t * ex, py = ay + t * ey;
    if ((x - px) ** 2 + (y - py) ** 2 > 1.001 * best ** 2) continue;
    const d = hypot(x - px, y - py);
    // The first of equally near sides counts.
    if (d <= best) {
      best = d;
      atX = px;
      atY = py;
    }
  }
  const s = inside ? -1 : 1;
  return { at: [atX, atY], distance: s * best, away: best > 1e-6 ? [s * (x - atX) / best, s * (y - atY) / best] : [0, 1] };
}

const blend = (a, b, k) => {
  const h = max(k - abs(a - b), 0) / k;
  return min(a, b) - h * h * k / 4;
};

// A tapering bar between two points.
function taperedBar([ax, ay, ar], [bx, by, br]) {
  return (x, y) => {
    const ex = bx - ax, ey = by - ay, t = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey), 0, 1);
    return hypot(x - ax - t * ex, y - ay - t * ey) - lerp(ar, br, t);
  };
}

// Walk clockwise along the zero line of a distance field.
function* walk(field, start, done) {
  const slope = (x, y) => {
    const e = .02, dx = field(x + e, y) - field(x - e, y), dy = field(x, y + e) - field(x, y - e), d = hypot(dx, dy);
    return [dx / d, dy / d, d / (2 * e)];
  };
  const step = 1.35, edge = [start];
  let [x, y] = start.at, [nx, ny] = start.normal;
  for (let i = 0; i < 400; i++) {
    if (i % 24 === 23) yield;
    x += ny * step;
    y -= nx * step;
    for (let k = 0; k < 3; k++) {
      const [gx, gy, d] = slope(x, y), f = field(x, y) / d;
      x -= f * gx;
      y -= f * gy;
    }
    if (i > 20 && done(x, y)) break;
    [nx, ny] = slope(x, y);
    edge.push({ at: [x, y], normal: [nx, ny] });
  }
  return edge;
}

// Where rows cross the face of a plate, from its outer to its inner edge.
const stations = [.25, .5, .75];

// The outline of half an acetate front. `edge` runs clockwise around the rim,
// with the lug that carries the hinge, and closes along a seam near the
// midline. Between the seams of both halves lies `bar`, the bridge. Each entry
// is { at, normal, inner, away }: a point of the outer edge, one of the inner
// edge and the directions out of the first and into the solid at the second.
function* frontOutline(loop, { rim: widths, bridge, lug, fillet = 5, bevel = .8 }, scale) {
  const [side, above, below] = widths.map(w => w * scale), nasal = min(...loop.map(p => p[0]));
  const arm = taperedBar(...lug.map(p => p.map(v => v * scale)));
  const [high, low, archTop, archLow] = bridge.map(v => v * scale);
  const round = fillet * scale, widest = max(side, above, below), off = (x, y) => {
    const { distance, away } = nearest(loop, x, y);
    return distance - lerp(side, away[1] > 0 ? above : below, away[1] ** 2);
  };
  const field = (x, y) => {
    // Count both rims, so that the edges run level across the midline. From
    // farther out the other one does not count.
    const near = off(x, y), both = x + nasal - widest > near + round ? near : blend(near, x ? off(-x, y) : near, round);
    const u = (x / nasal) ** 2;
    const band = max(y - high + archTop * u, low - archLow * u - y, x - nasal - 2);
    return blend(blend(both, band, round), arm(x, y), round);
  };
  // Go on by small steps, many at once while the edge is far away.
  function cross(y, step) {
    for (let d; (d = field(0, y)) > 0;) for (let n = max(d / .08, 1) | 0; n--;) y += step;
    return y;
  }
  const top = cross(high + 12, -.02), bottom = cross(low - 12, .02);
  yield;
  const path = yield* walk(field, { at: [0, top], normal: [0, 1] }, x => x < .6);
  path.push({ at: [0, bottom], normal: [0, -1] });
  // The upper or lower edge of the bridge at a distance from the midline.
  const cut = (points, x) => {
    const i = points.findIndex(p => p.at[0] >= abs(x)), b = points[max(i, 1)], a = points[max(i, 1) - 1];
    const t = (abs(x) - a.at[0]) / (b.at[0] - a.at[0]), mix = key => [0, 1].map(j => lerp(a[key][j], b[key][j], t));
    const normal = mix('normal'), d = hypot(...normal);
    return { at: [x, mix('at')[1]], normal: [(x < 0 ? -1 : 1) * normal[0] / d, normal[1] / d] };
  };
  yield;
  const under = path.toReversed(), seam = nasal / 2, upper = cut(path, seam), lower = cut(under, seam);
  const rim = path.slice(path.findIndex(p => p.at[0] > seam + .4), path.findLastIndex(p => p.at[0] > seam + .4) + 1);
  const bar = Array.from({ length: 13 }, (_, i) => {
    const x = seam * (1 - i / 6), low = cut(under, x), high = cut(path, x);
    return { ...low, inner: high.at, away: high.normal.map(n => -n) };
  });
  // Close the rim along the points that cross the end of the bar.
  const [from, to] = [lower, upper].map(({ at, normal }) => at.map((v, j) => v - (bevel + .5) * normal[j]));
  const end = stations.map(t => ({ at: [lerp(from[0], to[0], t), lerp(from[1], to[1], t)], normal: [0, 0], seam: true }));
  return { edge: paired(loop, [{ ...upper, seam: true }, ...rim, { ...lower, seam: true }, ...end]), bar };
}

const paired = (loop, edge) => edge.map(p => {
  const { at, away } = nearest(loop, ...p.at);
  return { ...p, inner: at, away };
});

// The upper half of a browline: a bar over the lens that thins towards both
// ends, with the lug at its outer corner.
function* browOutline(loop, { rim, lug, fillet = 5, ends = [1, -3] }, scale) {
  const [side, upper] = rim.map(w => w * scale), arm = taperedBar(...lug.map(p => p.map(v => v * scale)));
  const middle = (min(...loop.map(p => p[0])) + max(...loop.map(p => p[0]))) / 2;
  const [inner, outer] = ends.map(y => y * scale);
  const field = (x, y) => {
    const { at, distance, away } = nearest(loop, x, y), end = at[0] < middle ? inner : outer;
    const width = lerp(side, upper, max(away[1], 0) ** 2) * lerp(.22, 1, smoothstep(at[1], end, end + 9 * scale));
    return blend(distance - width, arm(x, y), fillet * scale);
  };
  const root = loop.findLast(([x, y]) => x < middle && y > inner), normal = nearest(loop, root[0] - 1, root[1]).away;
  return paired(loop, yield* walk(field, { at: [root[0] + normal[0] * side * .3, root[1] + normal[1] * side * .3], normal }, (x, y) => x > middle && y < outer));
}

// --- Solids -------------------------------------------------------------

const grain = 1 / 58;

// A closed surface, with its faces turned outwards.
function closedGeometry(points, indices, attributes) {
  let volume = 0;
  const normal = new Vector3();
  for (let k = 0; k < indices.length; k += 3) {
    volume += normal.crossVectors(points[indices[k]], points[indices[k + 1]]).dot(points[indices[k + 2]]);
  }
  if (volume < 0) for (let k = 0; k < indices.length; k += 3) [indices[k], indices[k + 1]] = [indices[k + 1], indices[k]];
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(points.flatMap(p => p.toArray()), 3));
  for (const [name, [values, size]] of Object.entries(attributes)) g.setAttribute(name, new Float32BufferAttribute(values, size));
  g.computeVertexNormals();
  return g;
}

// Collect points and faces. Points that coincide become one, so fans at a
// corner and the two halves of a front share smooth normals.
function solid(uv) {
  const points = [], indices = [], seen = new Map();
  return {
    add(p) {
      const key = [p.x, p.y, p.z].map(v => Math.round(v * 2000)).join();
      if (!seen.has(key)) seen.set(key, points.push(p) - 1);
      return seen.get(key);
    },
    face(a, b, c, flip) {
      if (a === b || b === c || c === a) return;
      indices.push(a, flip ? c : b, flip ? b : c);
    },
    geometry: () => closedGeometry(points, indices, { uv: [points.flatMap(uv), 2] }),
  };
}

// Cut a flat section with bevelled edges along pairs of inner and outer
// points. `place(x, y, depth)` bends it, with depth 0 at the front. Rows across
// the front, and for a `lined` plate the back, let a wide face curve. The rim
// stays open between its `seam` points, where the bridge continues it.
function plate(target, edge, place, { depth, bevel = .8, side = 1, closed = true, caps = !closed, lined = false }) {
  const profile = [[bevel + .5, 0]];
  for (const a of [0, .33, .67, 1]) profile.push([bevel * (1 - sin(a * tau / 4)), -bevel * (1 - cos(a * tau / 4))]);
  profile.push([0, .4 - depth], [.4, -depth]);
  const ids = edge.map(({ at, inner, away, normal }) => {
    const fit = min(1, .46 * hypot(at[0] - inner[0], at[1] - inner[1]) / (bevel + .5));
    const near = d => inner.map((v, j) => v + away[j] * d * fit), far = d => at.map((v, j) => v - normal[j] * d * fit);
    const add = ([x, y], d) => target.add(place(side * x, y, d));
    const from = far(bevel + .5), to = near(bevel + .5);
    const across = d => stations.map(t => add([lerp(from[0], to[0], t), lerp(from[1], to[1], t)], d));
    return [...profile.map(([d, z]) => add(near(d), z)), ...lined ? across(-depth).reverse() : [],
      ...profile.toReversed().map(([d, z]) => add(far(d), z)), ...across(0)];
  });
  const n = ids.length, m = ids[0].length, flip = side < 0, last = m - stations.length - 1;
  for (let i = 0; i < (closed ? n : n - 1); i++) for (let j = 0; j < m; j++) {
    const next = (i + 1) % n;
    if (edge[i].seam && edge[next].seam && j > last - profile.length && j < last) continue;
    const a = ids[i][j], b = ids[next][j], c = ids[next][(j + 1) % m], d = ids[i][(j + 1) % m];
    target.face(a, b, c, flip);
    target.face(a, c, d, flip);
  }
  if (caps) for (const [i, turn] of [[0, flip], [n - 1, !flip]]) for (let j = 1; j < m - 1; j++) target.face(ids[i][0], ids[i][j], ids[i][j + 1], turn);
}

// Sweep a rounded section along frames of { p, a, b, w, h }: half of its
// width w lies along a, half of its height h along b.
function sweep(frames, { sides = 14, square = .6, closed = false } = {}) {
  const target = solid(p => [p.z * grain, (p.y + .3 * p.x) * grain]);
  const rows = [...frames];
  if (!closed) for (const end of [0, -1]) {
    const f = frames.at(end), out = f.p.clone().sub(frames.at(end ? -2 : 1).p).normalize(), r = min(f.w, f.h);
    const caps = [.35, .7, .92, 1].map(t => ({
      ...f, p: f.p.clone().addScaledVector(out, r * t), w: f.w - r * (1 - Math.sqrt(1 - t * t)), h: f.h - r * (1 - Math.sqrt(1 - t * t)),
    }));
    caps.push({ ...f, p: caps[3].p, w: 0, h: 0 });
    if (end) rows.push(...caps);
    else rows.unshift(...caps.reverse());
  }
  const ids = rows.map(({ p, a, b, w, h }) => Array.from({ length: sides }, (_, j) => target.add(p.clone()
    .addScaledVector(a, w * power(cos(tau * j / sides), square)).addScaledVector(b, h * power(sin(tau * j / sides), square)))));
  for (let i = 0; i < (closed ? ids.length : ids.length - 1); i++) for (let j = 0; j < sides; j++) {
    const next = ids[(i + 1) % ids.length], k = (j + 1) % sides;
    target.face(ids[i][j], ids[i][k], next[k]);
    target.face(ids[i][j], next[k], next[j]);
  }
  return target.geometry();
}

// A metal rim around a lens. `grow` sets its centre line outside the edge.
function eyewire(loop, side, place, { width, depth, grow = width / 2 }) {
  const normals = loopNormals(loop);
  return sweep(loop.map(([x, y], i) => ({
    p: place(side * (x + normals[i][0] * grow), y + normals[i][1] * grow, -depth / 2),
    a: point(side * normals[i][0], normals[i][1], 0), b: point(0, 0, 1), w: width / 2, h: depth / 2,
  })), { sides: 10, square: .72, closed: true });
}

// A domed, solid lens. `tints` shade it from the bottom to the top.
function lensShape(edge, side, place, { depth, thickness = 1.5, grow = .4, dome = 1.4, tints, every = 2, rings = 9 }) {
  const normals = loopNormals(edge).filter((_, i) => i % every === 0), loop = edge.filter((_, i) => i % every === 0);
  const n = loop.length, centre = loop.reduce(([x, y], p) => [x + p[0] / n, y + p[1] / n], [0, 0]);
  const low = min(...loop.map(p => p[1])), high = max(...loop.map(p => p[1]));
  const points = [], colors = [], indices = [];
  const add = (x, y, d) => {
    if (tints) colors.push(...tints[0].clone().lerp(tints[1], smoothstep(y, lerp(low, high, .12), lerp(low, high, .85))).toArray());
    return points.push(place(side * x, y, d)) - 1;
  };
  const quad = (a, b, c, d, back) => indices.push(...back ? [a, c, b, b, c, d] : [a, b, c, b, d, c]);
  const rims = [];
  for (const back of [false, true]) {
    const middle = add(...centre, depth + dome - (back ? thickness : 0)), skin = [];
    for (let r = 1; r <= rings; r++) skin.push(loop.map(([x, y], i) => {
      const t = r / rings, ex = x + normals[i][0] * grow, ey = y + normals[i][1] * grow;
      return add(lerp(centre[0], ex, t), lerp(centre[1], ey, t), depth + dome * (1 - t * t) - (back ? thickness : 0));
    }));
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      indices.push(middle, ...back ? [skin[0][j], skin[0][i]] : [skin[0][i], skin[0][j]]);
      for (let r = 1; r < rings; r++) quad(skin[r - 1][i], skin[r][i], skin[r - 1][j], skin[r][j], back);
    }
    // The edge has its own points, for a crisp polished corner.
    rims.push(loop.map(([x, y], i) => add(x + normals[i][0] * grow, y + normals[i][1] * grow, depth - (back ? thickness : 0))));
  }
  for (let i = 0; i < n; i++) quad(rims[0][i], rims[1][i], rims[0][(i + 1) % n], rims[1][(i + 1) % n]);
  return closedGeometry(points, indices, tints ? { color: [colors, 3] } : {});
}

// Sweep a section along a curve with its height kept upright. `size(t)` gives
// half the width and half the height.
function ribbon(points, size, { steps = 24, ...options } = {}) {
  const curve = new CatmullRomCurve3(points);
  return sweep(Array.from({ length: steps + 1 }, (_, i) => {
    const t = i / steps, tangent = curve.getTangentAt(t);
    const b = point(0, 1, 0).addScaledVector(tangent, -tangent.y).normalize();
    const [w, h] = size(t);
    return { p: curve.getPointAt(t), a: tangent.cross(b), b, w, h };
  }), options);
}

// --- Seating the parts on the face --------------------------------------

// Bend the flat drawing onto the face: a tilt towards the cheeks, the wrap of
// the base curve and an arch over the nose. Move it forward until every
// [x, y, depth] sample clears the brows, lashes, nose and cheeks.
function seat(face, samples, { tilt = 6, base = 300, nasal, clearance = 1.1 }) {
  const slope = Math.tan(degToRad(tilt)), reach = 1.25 * nasal;
  const arch = x => abs(x) < reach ? .5 + .5 * cos(Math.PI * x / reach) : 0;
  const shape = (x, y, d) => y * slope - x * x / (2 * base) + d;
  const needs = samples.map(([x, y, d]) => [face.front(x, y) - face.eye.z + clearance - shape(x, y, d), arch(x)]);
  let best = [Infinity];
  for (let rise = 0; rise <= 5; rise += .25) {
    const forward = needs.reduce((z, [need, share]) => max(z, need - rise * share), 14);
    const cost = forward + .45 * rise;
    if (cost < best[0]) best = [cost, forward, rise];
  }
  const [, forward, rise] = best;
  return (x, y, d) => point(x, face.eye.y + y, face.eye.z + forward + rise * arch(x) + shape(x, y, d));
}

// The centre line of a temple: straight from the hinge to just above the ear,
// then down behind it along the skull. `half` is half its width, its height
// over the ear and its height at the tip, where a chain may also need room.
function templePath(face, hinge, half = [1.25, 2.3, 3.2], taper = () => half) {
  const [, , end] = half, angle = degToRad(50), down = point(0, -sin(angle), -cos(angle)), gap = .9, tail = 34, round = 11;
  // A temple is still tall and thick where it passes the front of a small ear.
  const ahead = hinge.z - face.ear.reduce((z, p) => max(z, p.z), -35), level = face.top + max(half[1], taper(ahead / (ahead + 60))[1]) + gap;
  // The steepest line that still passes behind the whole ear.
  const reach = face.ear.reduce((r, p) => max(r, p.y * cos(angle) - p.z * sin(angle)), face.ear.length ? -Infinity : 6);
  const bend = (level * cos(angle) - reach - end - gap - 2.2) / sin(angle);
  // How far out the middle must lie to clear the skin over the whole height of the temple, which leans as the path turns down.
  const need = (y, z, [w, h], lean = 0) => max(...[-1, -.5, 0, .5, 1].map(t => face.side(y + t * h * cos(lean), z - t * h * sin(lean)))) + w + gap;
  const start = point(hinge.x, hinge.y - face.eye.y, hinge.z);
  // Splay just enough to clear the side of the head on the way back.
  let splay = start.x;
  for (let z = start.z - 8; z >= bend; z -= 4) {
    const t = (start.z - z) / (start.z - bend);
    const y = lerp(start.y, level, min(1, (start.z - z) / (start.z - bend - round)));
    splay = max(splay, start.x + (need(y, z, taper((start.z - z) / (start.z - bend + tail))) - start.x) / t);
  }
  const corner = point(0, level, bend);
  const points = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    points.push(point(lerp(start.x, splay, t * (1 - round / (start.z - bend))), lerp(start.y, level, t), lerp(start.z, bend + round, t)));
  }
  const back = [], leans = [];
  for (let i = 1; i <= 5; i++) {
    const t = i / 5;
    leans.push(Math.atan2(t * sin(angle), 1 - t + t * cos(angle)));
    back.push(corner.clone().add(point(0, 0, round * (1 - t) ** 2)).addScaledVector(down, round * t * t));
  }
  for (let i = 1; i <= 5; i++) back.push(corner.clone().addScaledVector(down, round + (tail - round) * i / 5));
  // Follow the skull without copying its every bump.
  const limits = back.map((p, i) => need(p.y, p.z, [half[0], end + .8], leans[i] ?? angle));
  let x = splay;
  for (const [i, p] of back.entries()) {
    p.x = x = max(max(limits[i], limits[i + 1] ?? 0), x - .75);
    points.push(p);
  }
  return points.map(p => p.setY(p.y + face.eye.y));
}

const mirrored = (points, side) => points.map(p => point(side * p.x, p.y, p.z));

// A nose pad, turned to the side of the nose and resting on it. Returns its
// centre, the direction away from the skin and the solid.
function* nosePad(face, side, x, y, [long, wide, thick], front = face.front, gap = .25) {
  const z = (u, v) => front(u, v) - face.eye.z, e = 2.5;
  const out = point((z(x - e, y) - z(x + e, y)) / (2 * e), (z(x, y - e) - z(x, y + e)) / (2 * e), 1);
  if (!Number.isFinite(out.x + out.y)) out.set(1, .2, 1);
  out.normalize();
  const b = point(0, 1, 0).addScaledVector(out, -out.y).normalize(), a = b.clone().cross(out);
  const centre = point(x, y, max(z(x, y), 0)).addScaledVector(out, thick);
  // Each move slides the pad over the curve of the nose, so measure again.
  for (let pass = 0; pass < 10; pass++) {
    if (pass % 3 === 0) yield;
    let sink = -Infinity;
    for (let i = 0; i < 24; i++) for (const r of [0, .3, .6, .8, .93, 1]) {
      const q = centre.clone().addScaledVector(a, r * wide * cos(tau * i / 24)).addScaledVector(b, r * long * sin(tau * i / 24))
        .addScaledVector(out, -thick * Math.sqrt(1 - r * r));
      sink = max(sink, (z(q.x, q.y) - q.z) * out.z);
    }
    if (!Number.isFinite(sink)) break;
    // Beside a flat bridge there is no room to slide aside, only forwards.
    if (pass < 4) centre.addScaledVector(out, sink + gap);
    else centre.z += (sink + gap) / out.z;
  }
  const shape = new SphereGeometry(1, 20, 12).scale(wide, long, thick)
    .applyMatrix4(new Matrix4().makeBasis(a, b, out).setPosition(centre.x, centre.y + face.eye.y, centre.z + face.eye.z));
  if (side < 0) shape.applyMatrix4(new Matrix4().makeScale(-1, 1, 1)).index.array.reverse();
  return { shape, a, b, at: point(centre.x, centre.y + face.eye.y, centre.z + face.eye.z), out };
}

// An acetate pad, moulded in one piece with the back of the rim. `root` is
// the middle of the rim beside it.
function* mouldedPad(face, side, x, y, size, root, reach) {
  const { shape, at, out, a, b } = yield* nosePad(face, side, x, y, size), [long, wide, thick] = size;
  shape.dispose();
  const target = solid(p => [p.x * grain, (p.y + .6 * p.z) * grain]), sides = 28, rows = [];
  const ring = make => rows.push(Array.from({ length: sides }, (_, i) => {
    const p = make(cos(tau * i / sides), sin(tau * i / sides));
    return target.add(point(side * p.x, p.y, p.z));
  }));
  // Both outlines have to start on the same side of the nose.
  const turn = sign(a.x);
  const foot = (c, s) => point(root.x + reach * c, root.y + long * 1.15 * s, root.z + .5);
  const rest = (c, s, r = 1) => at.clone().addScaledVector(a, r * wide * turn * c).addScaledVector(b, r * long * s);
  for (const t of [0, .2, .4, .6, .8, 1]) ring((c, s) => {
    // A slight waist lets the rim flow into the pad.
    const p = foot(c, s).lerp(rest(c, s), t), middle = lerp(root.y, at.y, t);
    p.y = middle + (p.y - middle) * (1 - .2 * sin(Math.PI * t));
    if (t > 0) p.z = max(p.z, face.front(p.x, p.y - face.eye.y) + .6);
    return p;
  });
  for (const q of [.25, .5, .75, .93]) ring((c, s) => rest(c, s, cos(q * tau / 4)).addScaledVector(out, -thick * sin(q * tau / 4)));
  const pole = target.add(at.clone().addScaledVector(out, -thick).multiply(point(side, 1, 1)));
  const heel = target.add(point(side * root.x, root.y, root.z + .5));
  for (let j = 0; j < sides; j++) {
    const k = (j + 1) % sides;
    for (let i = 0; i < rows.length - 1; i++) {
      target.face(rows[i][j], rows[i][k], rows[i + 1][k]);
      target.face(rows[i][j], rows[i + 1][k], rows[i + 1][j]);
    }
    target.face(rows.at(-1)[j], rows.at(-1)[k], pole);
    target.face(rows[0][k], rows[0][j], heel);
  }
  return target.geometry();
}

// --- Materials ----------------------------------------------------------

const brushed = '#c8a26a', metal = [.92, .29];

// Mottled acetate, as a pattern that the frame colour tints.
function* tortoise() {
  const size = 256, random = generator(419), field = new Float32Array(size * size);
  // Large soft clouds with smaller flecks between them.
  for (let k = 0; k < 130; k++) {
    if (k === 23 || k === 46) yield;
    const cloud = k < 46, r = cloud ? 17 + 20 * random() : 4 + 8 * random(), squash = .45 + .4 * random();
    const x = Math.floor(random() * size), y = Math.floor(random() * size), angle = random() * tau;
    const c = cos(angle), s = sin(angle), weight = cloud ? .75 : .4, reach = Math.ceil(1.7 * r);
    for (let j = -reach; j <= reach; j++) for (let i = -reach; i <= reach; i++) {
      const u = (i * c + j * s) / r, v = (j * c - i * s) / (r * squash);
      field[((y + j + size) % size) * size + (x + i + size) % size] += weight * Math.exp(-1.8 * (u * u + v * v));
    }
  }
  yield;
  const pixels = new Uint8Array(size * size * 4);
  field.forEach((v, i) => {
    // Honey turns to chestnut at the edge of a patch and to espresso inside.
    const warm = smoothstep(v, .02, .38), dark = smoothstep(v, .3, .8);
    pixels.set([[255, 168, 60], [244, 122, 42], [222, 98, 36]].map(([a, b, c]) => lerp(lerp(a, b, warm), c, dark)).concat(255), 4 * i);
  });
  return repeating('Tortoise', pixels, size, { colorSpace: SRGBColorSpace });
}

// `pattern` is the cut of the acetate: polished and solid, mottled like
// tortoiseshell, crystal clear or matte.
function* acetateFinish(finish, color, shapes, pattern) {
  const cuts = {
    solid: () => [.2, { kind: 'enamel' }],
    * tortoise() { return [.2, { kind: 'enamel', uv: true, map: yield* tortoise() }]; },
    crystal: () => [.06, { kind: 'lens', transparent: true, opacity: .4 }],
    matte: () => [.46, {}],
  };
  if (!Object.hasOwn(cuts, pattern)) throw new RangeError('Expected an acetate pattern from ' + Object.keys(cuts).join(', '));
  const [roughness, look] = yield* made(cuts[pattern]());
  finish('frame', color, shapes, 0, roughness, look);
}

// Clear lenses only catch the light. Sunglasses fade towards the cheeks.
function lensFinish(finish, shapes, { tint, opacity }) {
  const mesh = finish('lenses', tint ? '#ffffff' : '#f3f8f8', shapes, 0, .04,
    { kind: 'lens', colors: Boolean(tint), transparent: true, opacity, depthWrite: false });
  mesh.castShadow = false;
}
const shades = (tint, fade) => [new Color(tint).lerp(new Color('#ffffff'), fade), new Color(tint)];
function lensLook(options, { tint, fade = .3, opacity = .1 } = {}) {
  const color = options.lens ?? tint;
  return { tint: color, tints: color && shades(color, fade), opacity: color ? (tint ? opacity : .45) : .1 };
}

// --- Frames -------------------------------------------------------------

// Give every face its own corners, so that milled edges stay crisp.
function crisp(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  if (g !== geometry) geometry.dispose();
  g.computeVertexNormals();
  return g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i));
}

// A milled block centred on the origin, with a fine chamfer on every edge.
function block(width, height, depth, chamfer = .15) {
  const x = width / 2 - chamfer, y = height / 2 - chamfer;
  const outline = new Shape([[-x, -y], [x, -y], [x, y], [-x, y]].map(p => new Vector2(...p)));
  return crisp(new ExtrudeGeometry(outline, { depth: depth - 2 * chamfer, bevelEnabled: true, bevelThickness: chamfer, bevelSize: chamfer, bevelSegments: 1 })
    .translate(0, 0, chamfer - depth / 2));
}

// A turned part: [radius, height] pairs from one end to the other.
const turned = (profile, sides = 24) => crisp(new LatheGeometry(profile.map(p => new Vector2(...p)), sides));
const knuckle = (r, h) => turned([[0, -h / 2], [r - .12, -h / 2], [r, .12 - h / 2], [r, h / 2 - .12], [r - .12, h / 2], [0, h / 2]]);

// A slotted screw head facing +Y: two half discs either side of the slot.
function screw(r, h = .45) {
  const halves = [0, 1].map(i => {
    const arc = new Shape().absarc(0, 0, r - .06, .17, Math.PI - .17, false);
    return crisp(new ExtrudeGeometry(arc, { depth: h - .12, bevelEnabled: true, bevelThickness: .06, bevelSize: .06, bevelSegments: 1, curveSegments: 14 })
      .rotateX(-tau / 4).rotateY(i * tau / 2));
  });
  return [...halves, turned([[0, -.1], [r * .8, -.1], [r * .8, h * .35], [0, h * .35]], 16)];
}

// Mirror parts to the other side. That turns their faces inside out, so wind
// them the other way.
function facing(shapes, side) {
  if (side < 0) for (const g of shapes) {
    g.scale(-1, 1, 1);
    g.index.array.reverse();
    g.computeVertexNormals();
  }
  return shapes;
}

// A five-barrel hinge inside the corner of the front and the temple: the
// knuckles, the screw through them and a leaf along each part. `at` is the
// front end of the temple, `next` a point further along it and `thick` half
// its width.
function hinge([at, next], side, { thick, leaf = [5.5, 4], barrel = 1.05, tall = 5 }) {
  const pitch = tall / 5, x = at.x - thick - barrel - .1, z = at.z - barrel - .35;
  const shapes = [-2, -1, 0, 1, 2].map(i => knuckle(barrel, pitch - .08).translate(x, at.y + i * pitch, z));
  shapes.push(...screw(barrel * .78).map(g => g.translate(x, at.y + tall / 2, z)));
  // The temple splays outwards, and its leaf lies flat against it.
  shapes.push(block(.7, tall - .6, leaf[0]).translate(-thick - .25, 0, z - at.z - leaf[0] / 2)
    .rotateY(Math.atan2(at.x - next.x, at.z - next.z)).translate(at.x, at.y, at.z));
  if (leaf[1]) shapes.push(block(leaf[1], tall - .6, .7).translate(x - leaf[1] / 2, at.y, at.z - .5));
  return facing(shapes, side);
}

// The closing block behind the lug: the two ends of the eye-wire, drawn
// together around the lens by a screw.
function closingBlock(at, side) {
  const shapes = [-1, 1].map(end => block(2, 1.35, 1.7).translate(0, .74 * end, 0)).concat(screw(.6).map(g => g.translate(0, 1.42, 0)));
  return facing(shapes.map(g => g.translate(at.x, at.y, at.z)), side);
}

// A small domed pin, set into the face of the front or of a temple.
const pin = (r, turn, at) => new SphereGeometry(r, 14, 8).scale(1, 1, .4).rotateY(turn).translate(at.x, at.y, at.z);

function acetate(spec) {
  return function* (context) {
    const { options, finish } = context, face = yield* measureFace(context), k = face.scale;
    const { depth = 3.6, metalColor = silver, pattern = 'solid', pins = 2, temple = [1.7, 3.6], pad = [5, 2.9, 1.5] } = spec;
    const loop = outline(spec.lens, k), { edge, bar } = yield* frontOutline(outline(spec.lens, k, 480), spec, k), nasal = min(...loop.map(p => p[0]));
    const place = seat(face, [...[...edge, ...bar].flatMap(p => [[...p.at, -depth], [...p.inner, -depth]]),
      ...loop.map(([x, y]) => [lerp(nasal + 25 * k, x, .7), y * .7, -depth / 2 - 1])], { nasal, ...spec.fit });
    yield;
    const front = solid(p => [p.x * grain, (p.y + .6 * p.z) * grain]);
    for (const side of [-1, 1]) plate(front, edge, place, { depth, side, bevel: spec.bevel });
    plate(front, bar, place, { depth, bevel: spec.bevel, closed: false, caps: false, lined: true });
    yield;
    const frame = [front.geometry()], lenses = [], hardware = [];
    const look = lensLook(options, spec.shade);
    const nose = nearest(loop, 0, spec.padAt[1] * k + 1.5), middle = spec.rim[0] * k / 2;
    const heel = place(nose.at[0] + nose.away[0] * middle, nose.at[1] + nose.away[1] * middle, -depth);
    // The hinge sits behind the tip of the lug, which the temple continues.
    const [lx, ly] = spec.lug[1].map(v => v * k);
    const corner = place(lx, ly, -depth);
    const wide = max(...edge.filter(p => abs(p.at[1] - ly) < 2).map(p => p.at[0]));
    const taper = t => [lerp(temple[0], 1.25, smoothstep(t, 0, .6)), lerp(temple[1], 2.3, smoothstep(t, .05, .62)) + .9 * smoothstep(t, .8, .95)];
    const path = templePath(face, point(wide - temple[0] - .5, corner.y, corner.z + .5), undefined, taper);
    const curve = new CatmullRomCurve3(path), core = Array.from({ length: 15 }, (_, i) => curve.getPointAt(.02 + .93 * i / 14));
    for (const side of [-1, 1]) {
      yield;
      lenses.push(lensShape(loop, side, place, { depth: -depth * .45, tints: look.tints, grow: .6 }));
      yield;
      frame.push(ribbon(mirrored(path, side), taper, { steps: 44 }));
      frame.push(yield* mouldedPad(face, side, spec.padAt[0] * k, spec.padAt[1] * k, pad, heel, spec.rim[0] * k * .4));
      // The core wire inside the temple shows through clear acetate.
      if ((options.pattern ?? pattern) === 'crystal') hardware.push(ribbon(mirrored(core, side), t => [.45, lerp(1.1, .6, t)], { steps: 30, sides: 8 }));
      hardware.push(...hinge(path, side, { thick: temple[0], tall: min(5.4, 1.5 * temple[1]) }));
      for (let i = 0; i < pins; i++) {
        const dy = pins > 1 ? (i - .5) * 3.6 : 0;
        hardware.push(pin(.85, side * Math.atan2(lx, 300), place(side * (lx - 1.4), ly + dy, .1)));
        hardware.push(pin(.85, side * tau / 4, path[0].clone().lerp(path[1], .5 + .5 * i).add(point(temple[0] - .02, 0, 0)).multiply(point(side, 1, 1))));
      }
    }
    yield;
    yield* acetateFinish(finish, options.color ?? spec.tint, frame, options.pattern ?? pattern);
    yield;
    finish('hardware', metalColor, hardware, ...metal);
    lensFinish(finish, lenses, look);
  };
}

// Metal frames: a wire around each lens, or none, with a bridge, nose pads on
// arms, a hinge and slim temples that end in acetate tips.
function wire(spec) {
  return function* (context) {
    const { options, finish } = context, face = yield* measureFace(context), k = face.scale;
    const { gauge = [1.1, 1.9], bridges, color = silver, tipColor = ink, padAt = [10.5, -9], brow, rimless } = spec;
    const loop = outline(spec.lens, k), [width, depth] = rimless ? [0, spec.thickness] : gauge;
    const nasal = min(...loop.map(p => p[0])), normals = loopNormals(loop);
    const rim = loop.map(([x, y], i) => [x + normals[i][0] * width, y + normals[i][1] * width]);
    // A bridge ends where it is soldered to the rim, or lies on a bare lens.
    const solder = p => {
      const { at, away } = nearest(loop, ...p);
      return [at[0] + away[0] * width / 2, at[1] + away[1] * width / 2];
    };
    const spans = bridges.map(b => ({ ...b, at: b.at.map(([x, y], i) =>
      i === b.at.length - 1 && !rimless ? solder([x * k, y * k]) : [x * k, y * k]) }));
    yield;
    const edge = brow && (yield* browOutline(outline(spec.lens, k, 480), brow, k)), back = -(brow?.depth ?? depth);
    const place = seat(face, [...rim.map(p => [...p, -depth - .3]), ...edge ? edge.map(p => [...p.at, back]) : [],
      ...loop.map(([x, y]) => [lerp(nasal + 25 * k, x, .7), y * .7, -depth - .6]),
      ...spans.flatMap(b => b.at.map(([x, y]) => [x, y, -depth / 2 - 1.2]))], { nasal, ...spec.fit });
    yield;
    const look = lensLook(options, spec.shade), lenses = [], frame = [], tips = [], pads = [], bar = [], edges = [];
    // Follow the rim at a given height on one side of the lens.
    const onRim = (y, outer) => rim.reduce((best, p) =>
      (outer ? p[0] > nasal + 20 : p[0] < nasal + 20) && abs(p[1] - y) < abs(best[1] - y) ? p : best, [0, Infinity]);
    for (const { at, size = [.75, 1] } of spans) {
      const half = at.map(([x, y]) => place(x, y, -depth / 2));
      frame.push(ribbon([...mirrored(half, -1).reverse(), ...half.slice(half[0].x < .01 ? 1 : 0)], () => size, { steps: 28, sides: 12, square: .8 }));
    }
    const [lx, ly] = spec.lug.map(v => v * k), root = onRim(ly, true);
    const corner = place(lx, ly, back), path = templePath(face, point(corner.x - .2, corner.y, corner.z - (brow ? -.4 : 2.6)), [1.45, 1.8, 2.5]);
    const curve = new CatmullRomCurve3(path), tail = Array.from({ length: 15 }, (_, i) => curve.getPointAt(.64 + .36 * i / 14));
    for (const side of [-1, 1]) {
      yield;
      lenses.push(lensShape(loop, side, place, rimless ? { depth: 0, thickness: depth, grow: 0, dome: 1.8, every: 1, rings: 5, tints: look.tints }
        : { depth: -depth / 2 + .6, thickness: 1.2, grow: .3, tints: look.tints }));
      if (!rimless) frame.push(eyewire(loop, side, place, { width, depth }));
      if (edge) {
        const target = solid(p => [p.x * grain, (p.y + .6 * p.z) * grain]);
        plate(target, edge, (x, y, d) => place(x, y, d + .5), { depth: brow.depth, side, closed: false });
        bar.push(target.geometry());
      } else {
        // The lug leaves the rim and turns back into the hinge.
        const inside = rimless ? root[0] - 5.5 * k : root[0] - .3, lift = rimless ? .55 : -depth / 2;
        const lug = [place(inside, ly, lift), place(lerp(inside, lx, .5), ly, lift), place(lx - 1.8, ly, lerp(lift, -depth / 2, .6)),
          place(lx - .35, ly, -depth / 2 - 1), path[0].clone()];
        frame.push(ribbon(mirrored(lug, side), () => [.6, 1.5], { steps: 18, sides: 12 }));
        if (!rimless) frame.push(...closingBlock(place(root[0] + 1.4, ly, -depth - .4), side));
      }
      frame.push(...hinge(path, side, { thick: .7, leaf: [3.2, 0], barrel: .85, tall: 3.4 }));
      frame.push(ribbon(mirrored(path, side), t => [lerp(.8, .6, t), lerp(1.6, 1, smoothstep(t, 0, .6))], { steps: 30, sides: 10 }));
      tips.push(ribbon(mirrored(tail, side), t => [lerp(1.05, 1.45, smoothstep(t, 0, .3)), lerp(1.5, 2.5, smoothstep(t, 0, .75))], { steps: 16 }));
      yield;
      const pad = yield* nosePad(face, side, padAt[0] * k, padAt[1] * k, [6.2, 3.4, 1], face.nose);
      pads.push(pad.shape);
      // A fine arm loops back from the rim to a box on the pad.
      const box = pad.at.clone().addScaledVector(pad.out, 1.1), [rx, ry] = rimless ? [spans[0].at.at(-1)[0] - 1, spans[0].at.at(-1)[1] - .5] : onRim(padAt[1] * k + 7, false);
      const from = place(rx, ry, -depth * .8), away = point(box.x + 2.2, lerp(from.y, box.y, .35), lerp(from.z, box.z, .75) - .6);
      frame.push(tube(mirrored([from, point(lerp(from.x, away.x, .6), from.y - .4, lerp(from.z, away.z, .55)), away,
        box.clone().addScaledVector(pad.out, .9), box], side), .42));
      frame.push(new SphereGeometry(1, 14, 8).scale(1.3, 1.7, .8).translate(side * box.x, box.y, box.z));
      if (rimless) {
        for (const [x, y] of [[root[0] - 3.6 * k, ly], [spans[0].at.at(-1)[0] - .4, spans[0].at.at(-1)[1]]]) {
          for (const d of [1.1, -depth - .2]) frame.push(pin(1.15, 0, place(side * x, y, d)));
        }
        edges.push(eyewire(loop, side, place, { width: .24, depth: depth - .3, grow: .05 }));
      }
      if (edge) for (const dy of [-1.5, 1.5]) frame.push(pin(.8, side * Math.atan2(lx, 300), place(side * (lx - 2.6), ly + dy, .6)));
    }
    yield;
    finish(brow ? 'rims' : 'frame', brow ? spec.metalColor : options.color ?? color, frame, ...metal);
    if (edge) yield* acetateFinish(finish, options.color ?? spec.tint, [...bar, ...tips], options.pattern ?? spec.pattern);
    else finish('tips', tipColor, tips, 0, .22, { kind: 'enamel' });
    finish('pads', '#eadfd2', pads, 0, .28, { transparent: true, opacity: .62 }).castShadow = false;
    if (rimless) finish('edges', '#dfeeea', edges, 0, .12, { transparent: true, opacity: .5, depthWrite: false }).castShadow = false;
    lensFinish(finish, lenses, look);
  };
}

// The refined form of the classic `glasses`: a panto front in polished acetate
// with clear lenses, on the same socket and with the same `color` option.
export const glasses = part('glasses', ['head'], acetate({
  tint: ink, metalColor: brushed,
  lens: { width: 47, height: 42.5, corner: 2.25, taper: .1, lift: .7, bridge: 21, drop: 3 },
  rim: [3.1, 3.6, 2.8], bridge: [8.2, 2, .3, 4], lug: [[54, 9.5, 3.9], [67.5, 10.5, 3.3]], padAt: [10.5, -8],
}), { measure: faceSurfaces, options: ['lens', 'pattern'] });

// Refined forms of the original parts, by the id each one replaces.
export const classics = { glasses };

const frames = {
  round_wire: wire({
    color: brushed, tipColor: '#5b3420',
    lens: { width: 47, height: 45.5, bridge: 21, drop: 3 }, gauge: [1.1, 1.8],
    bridges: [{ at: [[0, 7.2], [4, 6.6], [8, 4.2], [11, 1.6]], size: [.7, 1] }], lug: [69, 7],
  }),
  rectangle_acetate: acetate({
    tint: '#9a6a3c', pattern: 'tortoise', metalColor: brushed,
    lens: { width: 51, height: 34, corner: 4.2, taper: .03, bridge: 18.5 },
    rim: [3.2, 3.8, 2.8], bridge: [8.5, 2.5, .5, 3.5], lug: [[58, 8.5, 4.2], [67, 9, 3.6]], padAt: [10, -8],
  }),
  cat_eye: acetate({
    tint: '#e4cdb4', pattern: 'crystal', metalColor: brushed, pins: 1, depth: 3.8, temple: [1.6, 3],
    lens: { width: 52, height: 36, corner: 2.5, taper: .13, lift: 4.6, bridge: 18, drop: 3 },
    rim: [2.6, 4.6, 2.3], bridge: [6.6, 1.2, .2, 4], lug: [[54, 13, 5], [70, 21.5, 2.6]], fillet: 9, padAt: [10, -9],
  }),
  aviator: wire({
    color: brushed, tipColor: '#2a1c16', gauge: [1.1, 1.8], fit: { base: 230, tilt: 4 },
    lens: { width: 56, height: 48, corner: 2.3, taper: .17, shear: 4.2, lift: -1.2, bridge: 15, drop: 5 },
    bridges: [{ at: [[0, 15.2], [5, 15], [9, 14.2]], size: [.75, 1] }, { at: [[0, 6.4], [3.6, 5.9], [7, 4.6]], size: [.75, 1] }],
    lug: [70, 9], padAt: [10.5, -8], shade: { tint: '#57533c', fade: .62, opacity: .62 },
  }),
  browline: wire({
    tint: '#1a1918', pattern: 'matte', metalColor: brushed, gauge: [1, 1.8],
    lens: { width: 49, height: 38, corner: 2.7, taper: .08, bridge: 20, drop: 3 },
    bridges: [{ at: [[0, 6.4], [4, 5.8], [8, 4], [10.6, 2.4]], size: [.8, 1.3] }],
    brow: { rim: [4, 5], lug: [[57, 10, 4], [68, 10.5, 3.4]], depth: 4 }, lug: [68, 10.5],
  }),
  bold_acetate: acetate({
    tint: '#101114', depth: 4.2, bevel: 1, temple: [1.9, 4.8], fit: { tilt: 3, base: 260 },
    lens: { width: 51, height: 40, corner: 3.2, taper: .15, lift: 1.6, bridge: 19, drop: 4 },
    rim: [4.2, 5.6, 3.4], bridge: [10, 1.5, .5, 4], lug: [[58, 12, 5.8], [69.5, 14, 4.6]], fillet: 6, padAt: [10, -8],
    shade: { tint: '#474b45', fade: .45, opacity: .8 },
  }),
  rimless: wire({
    rimless: true, thickness: 1.9, color: silver, tipColor: '#30343a',
    lens: { width: 52, height: 33, corner: 3, taper: .04, bridge: 18, drop: 2 },
    bridges: [{ at: [[0, 6], [5, 5.6], [9, 4], [13.5, 3.4]], size: [.7, 1.1] }], lug: [69, 7],
  }),
};

// --- Chain --------------------------------------------------------------

const chainSurfaces = (socket, material) => material === 'Human_skin' || material.startsWith('Garment_');

// The place on each temple tip that a loop grips: its centre, the direction
// of the tip and half its size. Measure the frame that is already on, or work
// out where the tips of the frames above would be.
function templeGrips(figure, face) {
  const path = templePath(face, point(69 * face.scale, face.eye.y + 8, face.eye.z + 20), [1.45, 1.8, 2.5]);
  const end = path.at(-1), along = end.clone().sub(path.at(-3)).setX(0).normalize(), worn = [];
  for (const mesh of new Set(figure.lod.flat())) {
    if (mesh.parent !== figure.socket('head') || !mesh.material.name.startsWith('Accessory_')) continue;
    const { position } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      const p = new Vector3().fromBufferAttribute(position, i).multiplyScalar(1000);
      if (p.clone().setX(abs(p.x)).distanceTo(end) < 26) worn.push(p);
    }
  }
  return [1, -1].map(side => {
    const tip = worn.filter(p => side * p.x > 0), reach = max(...tip.map(p => p.dot(along)));
    const ring = tip.filter(p => abs(p.dot(along) - reach + 8) < 2.5);
    if (ring.length < 8) return { at: point(side * path.at(-3).x, end.y, end.z).addScaledVector(along, -8), along, half: [1.45, 2.5] };
    const across = point(0, along.z, -along.y), spread = axis => {
      const values = ring.map(p => p.dot(axis));
      return [(min(...values) + max(...values)) / 2, (max(...values) - min(...values)) / 2];
    };
    const [x, w] = spread(point(1, 0, 0)), [v, h] = spread(across);
    return { at: point(x, 0, 0).addScaledVector(across, v).addScaledVector(along, reach - 8), along, half: [w, h] };
  });
}

// Let a thread fall from both ends and settle on the neck and clothes. `free`
// is the share of its length at either end that hangs in the air.
function hang(ends, length, surfaces, clearance, axis) {
  const count = 81, rest = length / (count - 1), from = ends[0], to = ends[1];
  const bodies = surfaces.map(({ vertices, index }) => {
    const normals = vertices.map(() => new Vector3()), ab = new Vector3(), ac = new Vector3();
    for (let k = 0; k < index.length; k += 3) {
      const [a, b, c] = [index[k], index[k + 1], index[k + 2]];
      ab.subVectors(vertices[b], vertices[a]).cross(ac.subVectors(vertices[c], vertices[a]));
      for (const i of [a, b, c]) normals[i].add(ab);
    }
    return vertices.map((p, i) => ({ p, n: normals[i].normalize() }))
      .filter(({ p }) => p.y < from.y + 20 && p.y > from.y - 260 && p.z < 40 && abs(p.x) < 170)
      // A standing collar also has an inner face. Only the outside counts.
      .filter(({ p, n }) => n.x * p.x + n.z * (p.z - axis) + .6 * n.y * hypot(p.x, p.z - axis) > 0);
  });
  const points = Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1), bow = sin(Math.PI * t);
    return from.clone().lerp(to, t).add(point(0, -.25 * length * bow, -95 * bow ** .6));
  });
  const before = points.map(p => p.clone()), step = new Vector3();
  let contacts = [];
  for (let pass = 0; pass < 420; pass++) {
    points.forEach((p, i) => {
      if (i === 0 || i === count - 1) return;
      step.subVectors(p, before[i]).multiplyScalar(.93);
      before[i].copy(p);
      p.add(step);
      p.y -= .12;
    });
    for (let k = 0; k < 14; k++) for (let i = 0; i < count - 1; i++) {
      const j = k % 2 ? count - 2 - i : i, a = points[j], b = points[j + 1];
      step.subVectors(b, a).multiplyScalar(1 - rest / a.distanceTo(b));
      const wa = j === 0 ? 0 : 1, wb = j === count - 2 ? 0 : 1;
      a.addScaledVector(step, wa / (wa + wb));
      b.addScaledVector(step, -wb / (wa + wb));
    }
    if (pass % 6 === 0) contacts = points.map(p => bodies.map(body => {
      let best = Infinity, at = null;
      for (const v of body) {
        const d = v.p.distanceToSquared(p);
        if (d < best) [best, at] = [d, v];
      }
      return at;
    }));
    points.forEach((p, i) => {
      if (i === 0 || i === count - 1) return;
      for (const at of contacts[i]) if (at) {
        const d = clearance - step.subVectors(p, at.p).dot(at.n);
        if (d > 0 && d < 40) p.addScaledVector(at.n, d);
      }
    });
  }
  const touching = points.map((p, i) => contacts[i].some(at => at && step.subVectors(p, at.p).dot(at.n) < clearance + 1));
  const first = touching.indexOf(true, 1), last = touching.lastIndexOf(true, count - 2);
  return { points, free: first < 0 ? [.5, .5] : [first / (count - 1), 1 - last / (count - 1)] };
}

// The joints that move the nearest skin or cloth, for each of the points.
function carriers(figure, surfaces, points) {
  const meshes = figure.lod.flat().filter(({ material }) => chainSurfaces('head', material.name));
  const worn = surfaces.slice(0, figure.lod[0].filter(mesh => meshes.includes(mesh)).length)
    .map(({ vertices }, i) => ({ vertices, weights: skinBlender(meshes[i].geometry.attributes) }));
  return points.map(p => {
    let best = Infinity, found;
    for (const { vertices, weights } of worn) vertices.forEach((v, i) => {
      const d = v.distanceToSquared(p);
      if (d < best) [best, found] = [d, [weights, i]];
    });
    return found[0]([[found[1], 1]]);
  });
}

function* glassesChain(context) {
  const { surfaces, figure, frame, finish, options, addMesh, own, socket } = context;
  const face = yield* measureFace(context), color = options.color ?? brushed;
  const grips = templeGrips(figure, face);
  // A soft loop slides over each tip. A crimp and a ring join it to the chain.
  const loops = [], caps = [], starts = [];
  for (const { at, along, half: [w, h] } of grips) {
    const x = point(1, 0, 0), up = along.clone().cross(x).normalize();
    loops.push(tube(Array.from({ length: 20 }, (_, i) => at.clone()
      .addScaledVector(x, (w + .22) * cos(tau * i / 20)).addScaledVector(up, (h + .22) * sin(tau * i / 20))), .36, true));
    const foot = at.clone().addScaledVector(up, (up.y < 0 ? 1 : -1) * (h + 1.2)), fall = point(0, -1, 0);
    caps.push(new CylinderGeometry(.85, .85, 3.4, 16).translate(foot.x, foot.y - 1.4, foot.z));
    for (const d of [.2, 3]) caps.push(new TorusGeometry(.85, .22, 8, 18).rotateX(tau / 4).translate(foot.x, foot.y - d, foot.z));
    starts.push(foot.addScaledVector(fall, 4));
  }
  finish('loops', '#26221f', loops, 0, .5);
  finish('crimps', color, caps, ...metal);

  yield;
  // Fine cable links, alternately turned, each carried by one mix of joints.
  const { points, free } = hang(starts, 400 * face.scale, surfaces, 2.6, context.local('neck_01').z);
  const thread = new CatmullRomCurve3(points);
  thread.arcLengthDivisions = 600;
  const length = thread.getLength(), count = Math.round(length / 2.75), world = frame.clone().invert();
  const link = new TorusGeometry(1, .27, 5, 12).scale(1.05, 1.85, 1);
  const positions = [], normals = [], indices = [], centres = [], n = link.attributes.position.count;
  const p = new Vector3(), x = new Vector3(), z = new Vector3();
  for (let i = 0; i < count; i++) {
    const t = (i + .5) / count, tangent = thread.getTangentAt(t), centre = thread.getPointAt(t);
    x.set(0, 0, 1).addScaledVector(tangent, -tangent.z).normalize();
    z.crossVectors(x, tangent);
    const turn = new Matrix4().makeBasis(x.clone(), tangent, z.clone()).multiply(new Matrix4().makeRotationY(tau / 8 + i * tau / 4));
    for (let j = 0; j < n; j++) {
      p.fromBufferAttribute(link.attributes.position, j).applyMatrix4(turn).add(centre).multiplyScalar(.001).applyMatrix4(world);
      positions.push(p.x, p.y, p.z);
      p.fromBufferAttribute(link.attributes.normal, j).applyMatrix4(turn).transformDirection(world);
      normals.push(p.x, p.y, p.z);
    }
    for (const k of link.index.array) indices.push(i * n + k);
    centres.push(centre);
  }
  link.dispose();
  yield;
  const carried = carriers(figure, surfaces, centres), head = figure.skeleton.bones.indexOf(figure.bones.head);
  const joints = [], weights = [], mixes = [];
  yield;
  for (let i = 0; i < count; i++) {
    // The ends follow the glasses. From the first contact on, the chain lies
    // on the neck or the clothes and moves with them.
    const t = (i + .5) / count, hold = max(1 - smoothstep(t, .01, free[0]), 1 - smoothstep(1 - t, .01, free[1]));
    const mix = new Map([[head, hold]]);
    // Average over a few links, so that the thread bends evenly.
    for (let k = -3; k <= 3; k++) for (const [joint, w] of carried[clamp(i + k, 0, count - 1)]) {
      mix.set(joint, (mix.get(joint) ?? 0) + (1 - hold) * w / 7);
    }
    const top = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4), total = top.reduce((sum, [, w]) => sum + w, 0);
    mixes.push(new Map(top.map(([joint, w]) => [joint, w / total])));
    for (let j = 0; j < n; j++) for (let k = 0; k < 4; k++) {
      joints.push(top[k]?.[0] ?? 0);
      weights.push((top[k]?.[1] ?? 0) / total);
    }
  }
  const geometry = own(new BufferGeometry().setIndex(indices));
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
  geometry.setAttribute('skinWeight', new Float32BufferAttribute(weights, 4));
  const label = 'Accessory_glasses_chain_links';
  const mesh = new SkinnedMesh(geometry, own(new MeshStandardMaterial({ name: label, color, metalness: metal[0], roughness: metal[1] })));
  mesh.name = label + '_' + socket;
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.userData.contact = false;
  addMesh(mesh);
  yield;
  if (figure.meta.stage !== 'adult') return;
  // Both ends stay on the temples. The rest falls on the shoulders again when
  // the trunk leans or the head turns away from them.
  const chest = figure.socket('chest'), into = chest.matrixWorld.clone().invert().multiply(world), steps = Math.round(length / 7), nodes = [];
  for (let i = 0; i <= steps; i++) {
    const at = thread.getPointAt(i / steps).multiplyScalar(.001);
    nodes.push({ s: length * i / steps, at: at.clone().applyMatrix4(into), weights: mixes[Math.min(count - 1, Math.floor(i / steps * count))], end: at });
  }
  const { bones } = figure, facing = bone => bone.getWorldQuaternion(new Quaternion()), against = () => facing(bones.spine_03).invert().multiply(facing(bones.head)), rest = against();
  const loose = hangs(figure, { socket: 'chest', contact: 'trunk', pieces: [{ mesh, places: Float32Array.from({ length: count * n }, (_, i) => (Math.floor(i / n) + .5) / count * length) }],
    strands: [{ nodes, length, held: [0, steps].map(node => ({ node, object: figure.socket(socket), at: nodes[node].end })), room: .0021 }],
    turning: () => smoothstep(against().angleTo(rest), degToRad(15), degToRad(30)) });
  return { hook: { dispose: () => loose.remove() } };
}

const eyes = { at: 'eyes', offset: [0, -.012, -.03], az: 38, height: .22 }, profile = { ...eyes, az: 88, offset: [0, -.012, -.065] };
const joint = { ...eyes, offset: [.05, 0, 0], az: 40, el: 8, height: .075 };
const macro = { ...eyes, offset: [.012, -.004, .02], az: 24, height: .085 };
// Only acetate takes a pattern.
const acetates = ['rectangle_acetate', 'cat_eye', 'browline', 'bold_acetate'];
export const parts = Object.fromEntries(Object.entries(frames).map(([id, make]) => [id, part(id, ['head'], make, { measure: faceSurfaces, options: acetates.includes(id) ? ['lens', 'pattern'] : ['lens'] })]));
parts.glasses_chain = part('glasses_chain', ['head'], glassesChain, { measure: chainSurfaces });
export const catalog = [
  ['glasses', 'Panto frames', 'female', [eyes, macro]],
  ['round_wire', 'Round wire frames', 'female', [eyes, profile, macro]],
  ['rectangle_acetate', 'Tortoise rectangle frames', 'female', [eyes, profile, macro]],
  ['cat_eye', 'Cat-eye frames', 'female', [eyes]],
  ['aviator', 'Aviator sunglasses', 'male', [{ ...eyes, hair: { id: 'short', color: '#382321' } }, { ...joint, hair: { id: 'short', color: '#382321' } }]],
  ['browline', 'Browline frames', 'male', [{ ...eyes, hair: { id: 'short', color: '#382321' } }]],
  ['bold_acetate', 'Bold acetate sunglasses', 'female', [eyes]],
  ['rimless', 'Rimless frames', 'male', [{ ...eyes, hair: { id: 'short', color: '#382321' } }]],
  ['glasses_chain', 'Glasses chain', 'female', [
    { at: 'neck_01', offset: [0, .05, -.02], az: 122, el: 8, height: .34, wear: ['round_wire'] },
    { at: 'neck_01', offset: [0, .05, -.02], az: 62, el: 4, height: .34, wear: ['cat_eye'], outfit: 'long', pose: 'turned' }]],
].map(([id, label, family, shots]) => ({ id, label, group: 'eyewear', family, shot: shots[0], shots }));
