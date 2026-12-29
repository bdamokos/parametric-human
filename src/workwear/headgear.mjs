// Protective headgear: an industrial safety helmet and a bicycle helmet. Both
// are moulded round the measured head, and press the hair under them.
import {
  BufferGeometry, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  NoColorSpace, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import { part, tau } from '../accessories/kit.mjs';
import { registerCover } from '../hair/cover.mjs';
import { scalp } from '../hair/kit.mjs';

const { abs, atan2, cos, hypot, max, min, sign, sin, sqrt, PI } = Math, { clamp, lerp, smoothstep, euclideanModulo } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const turnOf = (x, z) => atan2(x, z);
const mix = (a, b, t) => a.clone().lerp(b, t);

// --- Shapes -------------------------------------------------------------

// A closed skin over a grid of points: `at(i, k)` runs `columns` round and
// `rows` along. Rows that shrink to a point close the ends. The faces are
// turned outwards by the volume they enclose. `uv(i, k)` places the cloth.
export function shell(columns, rows, at, { uv, ring = false } = {}) {
  const points = [], uvs = [], indices = [], width = columns + 1;
  for (let k = 0; k < rows; k++) for (let i = 0; i <= columns; i++) {
    points.push(at(i % columns, k));
    if (uv) uvs.push(...uv(i, k));
  }
  for (let k = 0; k < (ring ? rows : rows - 1); k++) for (let i = 0; i < columns; i++) {
    const a = k * width + i, c = (k + 1) % rows * width + i;
    // Next to an end, one of the two triangles has no area.
    const shut = [a, c].map(at => points[at].distanceToSquared(points[at + 1]) < 1e-10);
    if (!shut[0]) indices.push(a, a + 1, c);
    if (!shut[1]) indices.push(a + 1, c + 1, c);
  }
  const e = v(), f = v();
  let volume = 0;
  for (let t = 0; t < indices.length; t += 3) volume += e.crossVectors(points[indices[t]], points[indices[t + 1]]).dot(points[indices[t + 2]]);
  if (volume < 0) indices.reverse();
  // Points in one place share a normal, across the seam and at the ends.
  const shared = new Map(), key = p => Math.round(p.x * 500) + ',' + Math.round(p.y * 500) + ',' + Math.round(p.z * 500);
  const sums = points.map(p => shared.get(key(p)) ?? shared.set(key(p), v()).get(key(p)));
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map(n => indices[t + n]);
    e.subVectors(points[b], points[a]).cross(f.subVectors(points[c], points[a]));
    for (const n of new Set([sums[a], sums[b], sums[c]])) n.add(e);
  }
  return geometry(points, sums.map(n => n.clone().normalize()), indices, uv && uvs);
}

function geometry(points, normals, indices, uvs) {
  const g = new BufferGeometry().setIndex(indices);
  g.setAttribute('position', new Float32BufferAttribute(points.flatMap(p => [p.x, p.y, p.z]), 3));
  g.setAttribute('normal', new Float32BufferAttribute(normals.flatMap(p => [p.x, p.y, p.z]), 3));
  if (uvs) g.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  return g;
}

// A flat strip with rounded edges along frames of { p, across, out }.
export function strip(frames, width, thickness, pitch = 9) {
  const w = i => typeof width === 'function' ? width(i / (frames.length - 1)) : width, r = thickness / 2;
  const section = [];
  for (const [side, from] of [[1, -PI / 2], [-1, PI / 2]]) {
    for (let a = 0; a <= 2; a++) section.push([side, r * cos(from + PI * a / 2), r * sin(from + PI * a / 2)]);
  }
  const along = [0];
  frames.forEach((f, i) => { if (i) along.push(along[i - 1] + f.p.distanceTo(frames[i - 1].p)); });
  const rows = [0, ...frames.keys(), frames.length - 1];
  return shell(section.length, rows.length, (i, k) => {
    const f = frames[rows[k]], [side, x, z] = section[i], end = k && k < rows.length - 1 ? 1 : 0;
    return f.p.clone().addScaledVector(f.across, end * (side * (w(rows[k]) / 2 - r) + x)).addScaledVector(f.out, end * z);
  }, { uv: (i, k) => {
    const [side, x, z] = section[i % section.length];
    return [.5 + side * .5 * (1 - (abs(x) < .01 ? 0 : .04)) + (z < 0 ? .01 : 0), along[rows[k]] / pitch];
  } });
}

// A block with rounded edges: an outline raised to `depth` over its base.
// `place(x, y, z)` puts it on the part it belongs to. Without a radius `r` its
// edges stay sharp, for the dark of a slot and for clips out of sight.
export function slab(corners, depth, r, place, base = 0) {
  // Long edges are divided, to follow a curved part.
  const outline = corners.flatMap(([x, y], i) => {
    const [nx, ny] = corners[(i + 1) % corners.length], steps = Math.ceil(hypot(nx - x, ny - y) / 6) || 1;
    return Array.from({ length: steps }, (_, k) => [lerp(x, nx, k / steps), lerp(y, ny, k / steps)]);
  });
  const n = outline.length, area = outline.reduce((sum, [x, y], i) => sum + x * outline[(i + 1) % n][1] - y * outline[(i + 1) % n][0], 0);
  const normals = outline.map((_, i) => {
    const [ax, ay] = outline.at(i - 1), [bx, by] = outline[(i + 1) % n], d = hypot(bx - ax, by - ay) * sign(area);
    return [(by - ay) / d, (ax - bx) / d];
  });
  const [cx, cy] = outline.reduce(([x, y], p) => [x + p[0] / n, y + p[1] / n], [0, 0]);
  const rows = !r ? [[Infinity, base], [0, base], [0, depth], [Infinity, depth]] : [[Infinity, base], [.3 * r, base], [0, base + .7 * r], [0, depth - r],
    [.3 * r, depth - .3 * r], [r, depth], [r + .3, depth], [Infinity, depth]];
  // A wide block needs a ring half way in, to bend with the part under it.
  if (r && max(...outline.map(([x, y]) => hypot(x - cx, y - cy))) > 20) {
    rows.splice(1, 0, [null, base]);
    rows.splice(-1, 0, [null, depth]);
  }
  return shell(n, rows.length, (i, k) => {
    const [inset, z] = rows[k];
    if (inset === null) return place(lerp(cx, outline[i][0], .55), lerp(cy, outline[i][1], .55), z);
    return inset === Infinity ? place(cx, cy, z) : place(outline[i][0] - normals[i][0] * inset, outline[i][1] - normals[i][1] * inset, z);
  });
}

export const roundedBox = (w, h, r, steps = 2) => [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([x, y], q) =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const a = PI / 2 * (q + i / steps);
    return [x * (w / 2 - r) + r * cos(a), y * (h / 2 - r) + r * sin(a)];
  }));

// A frame to place blocks in: x along `along`, z out of the surface.
export function mount(p, along, out) {
  const z = out.clone().normalize(), x = along.clone().addScaledVector(z, -along.dot(z)).normalize(), y = z.clone().cross(x);
  return (a, b, c) => p.clone().addScaledVector(x, a).addScaledVector(y, b).addScaledVector(z, c);
}

// A knurled knob with a dished face.
function knob(place, radius, height, flutes) {
  const profile = [[0, 0], [.96, 0], [1, .1], [1, .8], [.95, .95], [.86, 1], [.74, 1], [.68, .9], [.3, .86], [0, .86]];
  return shell(flutes * 4, profile.length, (i, k) => {
    const [r, z] = profile[k], a = tau * i / (flutes * 4), grip = k > 0 && k < 5 ? 1 - .055 * (.5 + .5 * cos(flutes * a)) ** 2 : 1;
    return place(radius * r * grip * cos(a), radius * r * grip * sin(a), height * z);
  });
}

// --- Cloth --------------------------------------------------------------

// Woven polyester tape, with its ribs and bound edges, and brushed padding.
const weaves = {
  webbing: (x, y) => {
    const lean = abs(8 * x % 2 - 1), rib = .5 + .5 * cos(tau * (4 * y + lean)), edge = smoothstep(min(x, 1 - x), .02, .09);
    return .56 + .34 * rib * lerp(.5, 1, edge) + .08 * edge;
  },
  padding: (x, y) => .74 + .12 * cos(tau * 8 * x) * cos(tau * 8 * y) + .1 * abs(sin(911 * x + 477 * y * y * 13)),
};
const pixels = {};
function cloth(name, bumpScale) {
  const size = 64;
  pixels[name] ??= Uint8Array.from({ length: size * size * 4 }, (_, i) => i % 4 === 3 ? 255 : 255 * weaves[name]((i >> 2) % size / size, Math.floor((i >> 2) / size) / size));
  const map = colorSpace => Object.assign(new DataTexture(pixels[name], size, size), {
    name, colorSpace, wrapS: RepeatWrapping, wrapT: RepeatWrapping, magFilter: LinearFilter, minFilter: LinearMipmapLinearFilter,
    anisotropy: 4, generateMipmaps: true, needsUpdate: true,
  });
  return { kind: 'fabric', uv: true, map: map(SRGBColorSpace), bumpMap: map(NoColorSpace), bumpScale };
}

// --- The head -----------------------------------------------------------

const wearing = (socket, material) => /^(Human_(skin|brows)|Hair_.*)$/.test(material);

// Beards grow after the accessories go on. A strap flattens them this far off
// the skin, in millimetres.
const beards = { full_beard: 6, trim: 3.2, goatee: 3, stubble: .6 };

function measureHead({ figure, surfaces, local, recipe }) {
  const fit = scalp(figure), { centre } = fit, skin = surfaces.filter(s => s.material === 'Human_skin').flatMap(s => s.vertices);
  const hair = surfaces.filter(s => s.material.startsWith('Hair_')).flatMap(s => s.vertices);
  const beard = beards[recipe.facialHair?.id ?? recipe.facialHair] ?? 0;
  const arms = (recipe.accessories ?? []).some(entry => /glasses/.test(entry?.id ?? entry)) ? 12.5 : 0;
  const eye = local('eye_l'), front = fit.offset(v(0, .3, 1), 0).z, back = fit.offset(v(0, .1, -1), 0).z;
  const top = fit.offset(v(0, 1, 0), 0).y, side = fit.radii.x;
  const brow = surfaces.filter(s => s.material === 'Human_brows').flatMap(s => s.vertices).reduce((y, p) => max(y, p.y), eye.y + 15);
  // The ears stand clear of the side of the skull.
  const ears = skin.filter(p => abs(p.x) > side - 3 && p.z < 26 && p.z > -45 && p.y < eye.y + 32 && p.y > eye.y - 70);
  const ear = ears.reduce((e, p) => ({ top: max(e.top, p.y), low: min(e.low, p.y), front: max(e.front, p.z), back: min(e.back, p.z) }),
    { top: eye.y + 12, low: eye.y - 40, front: 12, back: -18 });
  ear.top = min(ear.top, eye.y + 24);
  return { fit, centre, skin, hair, beard, arms, eye, front, back, top, side, brow, ear };
}

// The outline of a stiff band drawn round the head at `level(turn)`: the
// convex hull of the skin, and of the hair lying on it, from `below` that
// height to `above` it.
function girth({ skin, hair, fit, centre, front, back, ear }, level, [below, above] = [5, 5], room = 6) {
  const count = 96, middle = (front + back) / 2;
  const near = points => points.filter(p => {
    if (p.z < back - 40 || abs(p.x) > 120) return false;
    const turn = turnOf(p.x, p.z - middle), rise = p.y - level(turn);
    return rise > -below && rise < (typeof above === 'function' ? above(turn) : above);
  });
  const hull = points => {
    const reach = Array(count).fill(0);
    for (let i = 0; i < count; i++) {
      const a = tau * i / count;
      for (const p of points) reach[i] = max(reach[i], p.x * sin(a) + (p.z - middle) * cos(a));
    }
    // The nearest of the support lines in each direction.
    return Array.from({ length: count }, (_, i) => {
      let r = Infinity;
      for (let k = -20; k <= 20; k++) r = min(r, reach[(i + k + count) % count] / cos(tau * k / count));
      return r;
    });
  };
  const u = v();
  // Leave the ears out: they stand off the envelope of the skull.
  const bare = hull(near(skin).filter(p => {
    if (abs(p.x) < 50 || p.z > 45 || p.y > ear.top + 1.5) return true;
    u.copy(p).sub(centre).divide(fit.radii);
    return p.distanceTo(centre) < fit.offset(u, 0).distanceTo(centre) + 3;
  }));
  const at = (table, turn) => {
    const s = euclideanModulo(turn / tau, 1) * count, i = Math.floor(s) % count;
    return lerp(table[i], table[(i + 1) % count], s - Math.floor(s));
  };
  let full = hull(near(hair).map(p => {
    const x = p.x, z = p.z - middle, r = hypot(x, z), least = at(bare, turnOf(x, z));
    return r > least + room ? v(x, p.y, z).multiplyScalar((least + room) / r).add(v(0, 0, middle)) : p;
  })).map((r, i) => max(bare[i] + .6, min(r, bare[i] + room)));
  for (let pass = 0; pass < 3; pass++) full = full.map((r, i) => (full.at(i - 1) + 2 * r + full[(i + 1) % count]) / 4);
  return (turn, out = 0) => {
    const r = at(full, turn) + out;
    return v(r * sin(turn), level(turn), middle + r * cos(turn));
  };
}

// The two edges of a band `tall(turn)` high. Each clears its half of the
// height and more, so that the band between them clears all of it.
const edges = (head, low, tall) => ({
  lowLine: girth(head, low, [9, turn => .6 * tall(turn) + 2]),
  highLine: girth(head, turn => low(turn) + tall(turn), [18, 8]),
});

// A band between two such outlines, from `from` to `to` round the head.
function bandShape(low, high, thickness, { from = -PI, to = PI, steps = 72, bulge = 0, pitch = 12, inner = 0 } = {}) {
  const whole = to - from > tau - 1e-6, section = [], r = thickness / 2;
  for (let i = 0; i <= 2; i++) section.push([1, r * sin(PI / 2 + PI * i / 2) + r, r * cos(PI / 2 + PI * i / 2)]);
  section.reverse();
  const loop = [...section.map(([, x, y]) => [1, x, -y]), [.75, thickness], [.5, thickness], [.25, thickness],
    ...section.map(([, x, y]) => [0, x, y]).reverse(), [.25, 0], [.5, 0], [.75, 0]];
  const rows = whole ? steps : steps + 3;
  return shell(loop.length, rows, (i, k) => {
    const s = whole ? k / steps : clamp((k - 1) / steps, 0, 1), turn = lerp(from, to, s), [t, x, y = 0] = loop[i];
    const end = !whole && (k === 0 || k === rows - 1), out = inner + (end ? r : x) + bulge * sin(PI * t) * (x > r ? 1 : 0);
    const p = low(turn, out).lerp(high(turn, out), end ? .5 : t);
    p.y += end ? 0 : y;
    return p;
  }, { ring: whole, uv: (i, k) => [i / loop.length * 4, k * 85 * (to - from) / steps / pitch] });
}

// --- Moulded shells -----------------------------------------------------

// A dome is seen from a point low inside the head, by an angle to the side
// and one from the back over the top to the front, so that no lines of the
// grid meet on it. `radius(p)` is 1 on the inner face.
function dome({ centre, radius, columns, rows }) {
  const d = v(), a = v(), b = v(), c = v();
  function base(side, along) {
    d.set(sin(side), cos(side) * cos(along), cos(side) * sin(along));
    let near = 30, far = 230;
    for (let i = 0; i < 26; i++) {
      const s = (near + far) / 2;
      if (radius(a.copy(centre).addScaledVector(d, s)) < 1) near = s;
      else far = s;
    }
    const p = centre.clone().addScaledVector(d, near), e = .5;
    const n = v(radius(a.set(p.x + e, p.y, p.z)) - radius(b.set(p.x - e, p.y, p.z)), radius(a.set(p.x, p.y + e, p.z)) - radius(b.set(p.x, p.y - e, p.z)),
      radius(a.set(p.x, p.y, p.z + e)) - radius(b.set(p.x, p.y, p.z - e))).normalize();
    return { p, n, side, along };
  }
  // The part of the dome inside every edge. Each has a distance `d(p)`,
  // positive on the material, and the radius `r` that rounds it, or is `open`
  // where another piece carries on. `height` is the relief over the inner
  // face. Returns the surface, and the pieces of the edges that need a wall
  // down to the inner face.
  function cut(edges, height, { inward = false, thin = 1 } = {}) {
    const sides = columns.filter((_, i) => i % thin === 0 || i === columns.length - 1), alongs = rows.filter((_, i) => i % thin === 0 || i === rows.length - 1);
    const room = (edge, p) => edge.d(p) - (inward || edge.open ? 0 : edge.r), least = q => edges.reduce((m, edge) => min(m, room(edge, q.p)), Infinity);
    const nodes = sides.map(side => alongs.map(along => {
      const q = base(side, along);
      q.f = least(q);
      return q;
    }));
    // A point of the grid that lies almost on an edge moves onto it, so that
    // the edges run evenly and leave no slivers beside them.
    const cell = nodes[sides.length >> 1][alongs.length >> 1].p.distanceTo(nodes[(sides.length >> 1) + 1][alongs.length >> 1].p);
    for (const column of nodes) column.forEach((q, j) => {
      if (abs(q.f) > .4 * cell) return;
      let m = q;
      for (let i = 0; i < 4 && abs(m.f) > .02; i++) {
        const step = (side, along) => (least(base(m.side + side, m.along + along)) - m.f) / .004;
        const [s, t] = [step(.004, 0), step(0, .004)], by = m.f / (s * s + t * t);
        m = base(m.side - by * s, m.along - by * t);
        m.f = least(m);
      }
      if (abs(m.f) < .05 && m.p.distanceTo(q.p) < .6 * cell) column[j] = Object.assign(m, { cut: true });
    });
    const inside = q => q.cut ? 0 : sign(q.f);
    const points = [], normals = [], indices = [], walls = new Map(), e = .006;
    const surface = q => q.p.clone().addScaledVector(q.n, height(q));
    function add(q) {
      if (q.id !== undefined) return q.id;
      const at = surface(q), s = surface(base(q.side + e, q.along)).sub(surface(base(q.side - e, q.along)));
      const t = surface(base(q.side, q.along + e)).sub(surface(base(q.side, q.along - e))), n = t.cross(s).normalize();
      if (n.dot(q.n) < 0) n.negate();
      const edge = q.cut && edges.find(edge => abs(room(edge, q.p) - q.f) < 1e-6);
      if (edge && !edge.open) {
        // The way out of the material, for the rounding and the wall.
        const g = v(...['x', 'y', 'z'].map(axis => {
          const [near, far] = [-1, 1].map(s => edge.d(q.p.clone().setComponent('xyz'.indexOf(axis), q.p[axis] + s)));
          return near - far;
        }));
        q.aside = g.addScaledVector(n, -g.dot(n)).normalize();
        q.r = edge.r;
      }
      points.push(at);
      normals.push(inward ? n.negate() : n);
      return q.id = points.length - 1;
    }
    const crossings = new Map();
    function crossing(p, q) {
      const key = [p.side, p.along, q.side, q.along].join();
      if (crossings.has(key)) return crossings.get(key);
      let [a, b] = [p, q], m;
      for (let i = 0; i < 4; i++) {
        const t = clamp(a.f / (a.f - b.f), .02, .98);
        m = base(lerp(a.side, b.side, t), lerp(a.along, b.along, t));
        m.f = least(m);
        if (abs(m.f) < .02) break;
        if (m.f > 0) a = m;
        else b = m;
      }
      m.cut = true;
      crossings.set(key, m);
      crossings.set([q.side, q.along, p.side, p.along].join(), m);
      return m;
    }
    for (let i = 0; i < sides.length - 1; i++) for (let j = 0; j < alongs.length - 1; j++) {
      const [a, b, c, d] = [nodes[i][j], nodes[i + 1][j], nodes[i + 1][j + 1], nodes[i][j + 1]];
      for (const face of (i + j) % 2 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
        if (!face.some(q => inside(q) > 0)) {
          // All on an edge: the material fills it when its middle does.
          if (!face.every(q => q.cut) || least(base(...['side', 'along'].map(key => face.reduce((sum, q) => sum + q[key] / 3, 0)))) <= 0) continue;
        }
        const kept = face.flatMap((p, k) => {
          const q = face[(k + 1) % 3];
          return [...inside(p) >= 0 ? [p] : [], ...inside(p) * inside(q) < 0 ? [crossing(p, q)] : []];
        });
        const ids = kept.map(add);
        for (let k = 1; k < ids.length - 1; k++) indices.push(ids[0], ...inward ? [ids[k], ids[k + 1]] : [ids[k + 1], ids[k]]);
        kept.forEach((p, k) => {
          const q = kept[(k + 1) % kept.length], back = q.id + ' ' + p.id;
          if (!walls.delete(back)) walls.set(p.id + ' ' + q.id, [p, q]);
        });
      }
    }
    // What borders on one face only is an edge, open where nothing rounds it.
    const border = inward ? [] : [...walls.values()].filter(pair => pair.every(q => q.aside));
    return { shape: geometry(points, normals, indices), walls: border.map(pair => pair.map(q => ({ p: points[q.id], n: normals[q.id], inner: q.p, aside: q.aside, r: q.r }))) };
  }
  return { base, cut };
}

// The edges of a cut: rounded over at the top, then down between two shares
// of the way to the inner face, `step` proud of the opening.
function wallShape(walls, from, to, { rounded = false, step = 0 } = {}) {
  const points = [], normals = [], indices = [], turns = [0, .38, .72, 1].map(t => PI / 2 * t);
  for (const pair of walls) {
    const at = points.length, rows = (rounded ? turns.length : 0) + 2;
    for (const { p, n, inner, aside, r } of pair) {
      if (rounded) for (const a of turns) {
        points.push(p.clone().addScaledVector(aside, r * sin(a)).addScaledVector(n, r * (cos(a) - 1)));
        normals.push(aside.clone().multiplyScalar(sin(a)).addScaledVector(n, cos(a)));
      }
      const top = p.clone().addScaledVector(n, -r);
      for (const t of [from, to]) {
        points.push(mix(top, inner, t).addScaledVector(aside, r + step));
        normals.push(aside);
      }
    }
    const [a, b] = [points[at + rows - 1], points[at + rows - 2]], c = points[at + 2 * rows - 1];
    const out = c.clone().sub(a).cross(b.clone().sub(a)).dot(pair[0].aside) > 0;
    for (let k = 0; k < rows - 1; k++) {
      const i = at + k, j = i + rows;
      indices.push(...out ? [i, i + 1, j + 1, i, j + 1, j] : [i, j + 1, i + 1, i, j, j + 1]);
    }
  }
  return geometry(points, normals, indices);
}

// --- Straps -------------------------------------------------------------

// Webbing drawn tight from `a` to `b` over whatever stands out between them
// towards `out`, and `over` something that thick on the first part of the way.
// Returns frames for a strip.
function taut({ skin }, a, b, out, { half = 8, clearance = 1.6, over = 0, limit = 60, step = 5 } = {}) {
  const e = b.clone().sub(a), length = e.length();
  e.normalize();
  const o = out.clone().addScaledVector(e, -out.dot(e)).normalize(), across = e.clone().cross(o), n = Math.ceil(length / step);
  const bare = Array(n + 1).fill(-Infinity), q = v(), hull = [];
  for (const p of skin) {
    q.copy(p).sub(a);
    const h = q.dot(o);
    if (abs(q.dot(across)) > half + 1 || h > limit || h < -60) continue;
    const s = q.dot(e) / length * n;
    for (let k = max(0, Math.floor(s) - 1); k <= min(n, Math.ceil(s) + 1); k++) bare[k] = max(bare[k], h);
  }
  const need = bare.map((h, i) => i && i < n ? max(0, h + clearance + (i < .7 * n ? over : 0)) : 0);
  need.forEach((h, i) => {
    while (hull.length > 1) {
      const [[x, y], [z, w]] = hull.slice(-2);
      if ((w - y) * (i - x) > (h - y) * (z - x)) break;
      hull.pop();
    }
    hull.push([i, h]);
  });
  let line = need.map((_, i) => {
    const k = max(1, hull.findIndex(([x]) => x >= i)), [[x, y], [z, w]] = [hull[k - 1], hull[k]];
    return lerp(y, w, (i - x) / (z - x));
  });
  for (let pass = 0; pass < 6; pass++) line = line.map((h, i) => i && i < n ? max(need[i], (line[i - 1] + 2 * h + line[i + 1]) / 4) : h);
  const points = line.map((h, i) => a.clone().addScaledVector(e, length * i / n).addScaledVector(o, h));
  return points.map((p, i) => {
    const tangent = points[min(n, i + 1)].clone().sub(points[max(0, i - 1)]).normalize();
    return { p, across: across.clone(), out: tangent.cross(across).normalize() };
  }).map(f => f.out.dot(o) < 0 ? { ...f, out: f.out.negate() } : f);
}

const lifted = (frames, by) => frames.map(f => ({ ...f, p: f.p.clone().addScaledVector(f.out, by) }));

// Two straps on each side that meet under the ear, and one below the chin
// with a side-release buckle. The upper ones lie over the arms of glasses. `anchors(side)` are where they leave the
// helmet, in front of the ear and behind it.
function harness(head, anchors, width) {
  const { skin, eye, ear, beard, arms } = head, tape = [], fittings = [], gaps = [], pads = [];
  const chin = skin.filter(p => abs(p.x) < 12 && p.y < eye.y - 75 && p.y > eye.y - 135 && p.z > eye.z - 30), tip = chin.reduce((z, p) => max(z, p.z), -Infinity);
  const under = chin.filter(p => p.z > tip - 16).reduce((y, p) => min(y, p.y), Infinity);
  const joints = [1, -1].map(side => {
    const y = ear.low - 20, z = ear.front - 11;
    // As far out as the skin under the slider and, on a full face, the jaw
    // that the strap goes round next.
    const x = skin.filter(p => p.x * side > 0 && p.x * side < 90 && p.y < ear.low - 1 && ((abs(p.y - y) < 13 && abs(p.z - z) < 13) || abs(p.y - y + .8 * (p.z - z)) < 9 && p.z > z && p.z < z + 45))
      .reduce((m, p) => max(m, p.x * side), 40);
    return v(side * (x + 4.4 + .7 * beard), y, z);
  });
  joints.forEach((joint, i) => {
    const side = i ? -1 : 1, up = v(0, 1, -.1);
    for (const [k, anchor] of anchors(side).entries()) {
      const foot = joint.clone().add(v(0, 5, k ? -5 : 3.5));
      tape.push(strip(taut(head, anchor, foot, v(side, 0, k ? -.25 : .12), { half: width / 2, limit: 40, clearance: 2.4 + .3 * beard, over: arms }), width, 1.3));
    }
    const place = mount(joint, up, v(side, -.1, .12));
    fittings.push(slab(roundedBox(21, width + 9, 4), 4.2, 1.2, place, -1.4));
    for (const x of [-5.5, 4.5]) gaps.push(slab(roundedBox(2.4, width - 1, 1), 4.45, 0, (a, b, c) => place(a + x, b, c), 3));
  });
  const [left, right] = joints.map(p => p.clone().add(v(0, -7, 1)));
  const middle = mix(left, right, .5), goal = v(0, under - 3, tip - 54), depth = goal.distanceTo(middle);
  const line = taut(head, right, left, goal.sub(middle), { half: 11, limit: depth + 30, clearance: 3.4 + beard }), n = line.length - 1;
  tape.push(strip(line, width, 1.3));
  // The free end doubles back along the strap, held by a rubber ring.
  const free = lifted(line.slice(Math.round(.57 * n), Math.round(.83 * n)), 1.7);
  tape.push(strip(free, width, 1.3));
  const ring = line[Math.round(.76 * n)], hold = mount(ring.p, ring.across, ring.out);
  pads.push(slab(roundedBox(width + 3.4, 5, 1.2), 3.6, 1, hold, -1.4));
  const mid = line[Math.round(.5 * n)], next = line[Math.round(.5 * n) + 1], buckle = mount(mid.p, next.p.clone().sub(mid.p), mid.out);
  const w = width / 2 + 3.5, notch = [[-20, -w + 2], [-18, -w], [-5, -w], [-3, -w + 1], [-1, -w + 4], [6, -w + 4.4], [10, -w + 2], [13, -w + .5], [20, -w + 1.5], [22, -w + 4]];
  fittings.push(slab([...notch, ...notch.map(([x, y]) => [x, -y]).reverse()], 7, 1.8, buckle, -1.4));
  // The prongs of the catch show at both sides of its body.
  for (const s of [-1, 1]) fittings.push(slab(roundedBox(11, 6, 2.4), 5.4, 1.4, (x, y, z) => buckle(x + 3, y + s * (w - 4.2), z), -1));
  for (const x of [-15.5, 17]) gaps.push(slab(roundedBox(2.6, width - 1, 1), 7.25, 0, (a, b, c) => buckle(a + x, b, c), 6));
  gaps.push(slab(roundedBox(.8, 2 * w - 3, .3), 7.15, 0, (a, b, c) => buckle(a - 7.5, b, c), 6));
  return { tape, fittings, gaps, pads };
}

function finishHarness(finish, { tape, fittings, gaps, pads }, color = '#17191c') {
  finish('webbing', color, tape, 0, .86, cloth('webbing', .0009));
  finish('fittings', '#1b1d20', [...fittings, ...pads], 0, .42);
  finish('slots', '#050506', gaps, 0, .9);
}

// A smooth line through values at turns from the front (0) to the back (π).
const around = (...stations) => turn => {
  const a = abs(euclideanModulo(turn + PI, tau) - PI), k = clamp(stations.findIndex(([at]) => at >= a), 1, stations.length - 1);
  const [from, to] = [stations[k - 1], stations[k]], before = stations[k - 2] ?? [-to[0], to[1]], after = stations[k + 1] ?? [2 * PI - from[0], from[1]];
  const span = to[0] - from[0], t = clamp((a - from[0]) / span, 0, 1), t2 = t * t, t3 = t2 * t;
  const m = (to[1] - before[1]) / (to[0] - before[0]) * span, l = (after[1] - from[1]) / (after[0] - from[0]) * span;
  return (2 * t3 - 3 * t2 + 1) * from[1] + (t3 - 2 * t2 + t) * m + (3 * t2 - 2 * t3) * to[1] + (t3 - t2) * l;
};
const range = (from, to, steps) => Array.from({ length: steps + 1 }, (_, i) => lerp(from, to, i / steps));

// --- Safety helmet ------------------------------------------------------

registerCover('hard_hat', { rim: around([0, .1], [1, .06], [1.6, .015], [2.2, -.08], [PI, -.32]), room: 5, blend: .05 });

const hardHat = part('hard_hat', ['head'], function* (context) {
  const { options, finish } = context, color = options.color ?? '#eceded', head = measureHead(context);
  yield;
  const { front, back, top, side, brow, ear } = head;
  const level = max(ear.top + 8, brow + 6), wide = side + 25, long = (front - back) / 2 + 23, middle = (front + back) / 2 + 1;
  const rimAt = turn => level + 3 + 4.5 * cos(turn), low = level - 6, tall = top + 31 - low, gauge = 3;
  const plan = (turn, y, out = 0) => v(wide * sin(turn), y, middle + long * cos(turn)).add(v(sin(turn) / wide, 0, cos(turn) / long).normalize().multiplyScalar(out));
  const turnAt = p => atan2(p.x / wide, (p.z - middle) / long);
  // A flat-topped dome on an oval, with upright walls near its rim.
  const shellForm = dome({
    centre: v(0, low - 35, middle),
    radius: p => (hypot(p.x / wide, (p.z - middle) / long) ** 2.3 + (max(0, p.y - low) / tall) ** 2.3) ** (1 / 2.3),
    columns: [...range(-1.25, -.44, 15), ...range(-.4, -.23, 10), ...range(-.2, -.1, 7), ...range(-.07, .07, 3), ...range(.1, .2, 7), ...range(.23, .4, 10), ...range(.44, 1.25, 15)],
    rows: range(-1.5, 1.5, 72),
  });
  // A broad rib over the middle between two narrow ones.
  const rib = (at, from, to, soft) => smoothstep(at, from - soft, from + soft) * (1 - smoothstep(at, to - soft, to + soft));
  const relief = ({ side, along }) => {
    const s = abs(side), inner = 1 - smoothstep(s, .125, .16), outer = rib(s, .265, .365, .016);
    return 5.2 * inner * rib(along, -1.0, .93, .09) + 3.6 * outer * rib(along, -.86, .8, .08);
  };
  const edge = { d: p => p.y - rimAt(turnAt(p)) - 5, open: true };
  const outer = shellForm.cut([edge], q => gauge + relief(q)).shape;
  yield;
  const inner = shellForm.cut([edge], () => 0, { inward: true, thin: 3 }).shape;
  yield;
  // The peak and the gutter, moulded in one piece with the wall.
  const reach = turn => 9 + 41 * smoothstep(cos(turn), .3, .93), peak = turn => smoothstep(cos(turn), .3, .9);
  const rows = [[gauge - .8, 14], [gauge + .2, 11.5], [gauge + .35, 9.5], [gauge + .7, 7], [gauge + 2, 4.9]];
  const over = 8, columns = 120;
  const brimAt = (turn, k) => {
    const w = reach(turn), fall = peak(turn), y = rimAt(turn);
    const surface = out => {
      const t = clamp((out - 5) / (w - 5), 0, 1);
      return 4 - fall * (.17 * (out - 5) + 5.5 * t * t) - (1 - fall) * .8 * sin(PI * min(1, t * 1.6)) + 1.6 * smoothstep(out, w - 4.5, w - 1.2);
    };
    if (k < rows.length) return plan(turn, y + rows[k][1] - (k > 2 ? .2 * fall : 0), rows[k][0]);
    k -= rows.length;
    if (k < over) {
      const out = lerp(5.6, w - 1.2, k / (over - 1));
      return plan(turn, y + surface(out), out + gauge * .5);
    }
    k -= over;
    const lip = [[.9, -.35], [1.55, -1.2], [1.55, -2.4], [.9, -3.3]];
    if (k < lip.length) return plan(turn, y + surface(w - 1.2) + lip[k][1], w - 1.2 + lip[k][0] + gauge * .5);
    k -= lip.length;
    if (k < 4) {
      const out = lerp(w - 2, 2.5, k / 3);
      return plan(turn, y + surface(out) - 3.4 - 1.2 * smoothstep(out, w - 4.5, w - 1.2), out + gauge * .5);
    }
    return plan(turn, y + [1.5, 5, 15][k - 4], [.5, -.1, .1][k - 4]);
  };
  const brim = shell(columns, rows.length + over + 11, (i, k) => brimAt(tau * i / columns, k), { ring: true });
  yield;
  // Slots for ear defenders and a visor on both sides.
  const bosses = [], sockets = [];
  for (const s of [-1, 1]) {
    const place = (x, y, z) => {
      const turn = s * (PI / 2 - .1) - x / long;
      return plan(turn, rimAt(turn) + 18 + y, gauge + z - .12 * max(0, y));
    };
    bosses.push(slab([[-21, -11], [21, -11], [20, 5], [16, 9.5], [-16, 9.5], [-20, 5]], 5.2, 1.6, place, -1));
    sockets.push(slab(roundedBox(31, 4.2, 1.2), 5.5, 0, (x, y, z) => place(x, y - 6, z), 4));
  }
  finish('shell', color, [outer, inner, brim, ...bosses], 0, .3);
  finish('slots', '#0b0c0d', sockets, 0, .9);
  yield;

  // The cradle: a headband on the brow and nape, and webbing over the crown.
  const nape = head.centre.y - 26, lowEdge = around([0, brow + 11], [1, level + 1], [1.7, level - 1], [2.35, lerp(level, nape, .55)], [PI, nape]);
  const tallAt = around([0, 32], [1.5, 28], [2.4, 22], [PI, 22]);
  const { lowLine, highLine } = edges(head, lowEdge, tallAt);
  yield;
  const band = bandShape(lowLine, highLine, 1.8, { inner: .8 });
  finish('headband', '#24272b', [band], 0, .55);
  finish('sweatband', '#33373c', [bandShape(turn => lowLine(turn).add(v(0, -1.5, 0)), highLine, 3.4, { from: -1.15, to: 1.15, steps: 48, bulge: .8, inner: 1 })], 0, .95, cloth('padding', .0006));
  const straps = [], clips = [], crown = top + 6.5;
  for (const turn of [.52, PI / 2, PI - .52]) {
    const frames = [];
    for (let k = -14; k <= 14; k++) {
      const t = abs(k) / 14, way = k < 0 ? turn + PI : turn, wall = plan(way, 0, -6.5), foot = rimAt(way) + 14, bend = sin(PI / 2 * t);
      const p = v(lerp(0, wall.x, bend), 0, lerp(middle - 3, wall.z, bend));
      p.y = lerp(foot, crown + 2 * abs(turn - PI / 2), max(0, 1 - bend ** 2.5) ** (1 / 2.1));
      frames.push({ p });
    }
    const across = v(cos(turn) * long, 0, -sin(turn) * wide).normalize();
    frames.forEach((f, i) => {
      const tangent = frames[min(28, i + 1)].p.clone().sub(frames[max(0, i - 1)].p).normalize();
      f.across = across;
      f.out = across.clone().cross(tangent).normalize();
    });
    straps.push(strip(frames, 19, 1.2));
    for (const f of [frames[0], frames[28]]) clips.push(slab(roundedBox(17, 27, 3, 1), 3, 0, mount(f.p, v(0, 1, 0), v(-f.p.x, 0, middle - f.p.z)), -2));
  }
  finish('cradle', '#d5d7d8', straps, 0, .85, cloth('webbing', .0008));
  // The ratchet that tightens the band at the nape.
  const seat = lowLine(PI, 2.4).lerp(highLine(PI, 2.4), .5), housing = (x, y, z) => {
    const turn = PI - x / 78;
    return lowLine(turn, 2 + z).lerp(highLine(turn, 2 + z), .5 + y / tallAt(PI));
  };
  clips.push(slab(roundedBox(74, 25, 9, 8), 6, 2, housing, -.4));
  clips.push(knob(mount(seat.clone().add(v(0, 0, -1)), v(1, 0, 0), v(0, .06, -1)), 15.5, 10, 16));
  finish('ratchet', '#17191b', clips, 0, .45);
  yield;
  if (options.strap) finishHarness(finish, harness(head, s => [plan(s * .98, rimAt(s * .98) + 7, -2.5), plan(s * 2.3, rimAt(s * 2.3) + 7, -2.5)], 15));
}, { measure: wearing, options: ['strap'] });

// --- Bicycle helmet -----------------------------------------------------

registerCover('bike_helmet', { rim: around([0, .2], [.9, .14], [1.57, .055], [2.2, -.09], [PI, -.34]), room: 5, blend: .05 });

// The vents by row, from the middle out: the start and end of each as an
// angle to the side and one along the head, with the half widths there.
const vents = [
  [[0, .8, 7], [0, .55, 10]], [[0, .36, 9.5], [0, -.02, 8]], [[0, -.3, 8.5], [0, -.68, 7]],
  ...[1, -1].flatMap(s => [
    [[s * .245, .8, 6.5], [s * .25, .46, 10]], [[s * .25, .2, 10], [s * .235, -.34, 8]], [[s * .225, -.62, 8.5], [s * .185, -1.05, 5]],
    [[s * .49, .67, 5.5], [s * .515, .33, 9.5]], [[s * .52, .02, 9.5], [s * .46, -.66, 6]],
  ]),
];

const bikeHelmet = part('bike_helmet', ['head'], function* (context) {
  const { options, finish } = context, color = options.color ?? '#2f6f73', trim = options.trim ?? '#1d2023', head = measureHead(context);
  yield;
  const { fit, front, back, top, brow, ear } = head, middle = v(0, head.centre.y, (front + back) / 2), axes = v(head.side, top - middle.y, (front - back) / 2);
  // The smallest liner of this form that holds the skull and the hair on it.
  let scale = 1;
  for (let a = 0; a < 32; a++) for (const y of [.12, .3, .5, .7, .85, 1]) {
    const h = sqrt(1 - y * y), q = fit.offset(v(h * sin(tau * a / 32), y, h * cos(tau * a / 32)), 0).sub(middle);
    scale = max(scale, hypot(q.x / axes.x, q.y / axes.y, q.z / axes.z));
  }
  axes.multiplyScalar(scale).addScalar(6.5);
  const rimAt = around([0, brow + 25], [.85, brow + 19], [1.5, max(ear.top + 10, brow + 9)], [2.15, ear.top - 2], [2.7, ear.top - 13], [PI, ear.top - 16]);
  const turnAt = p => atan2(p.x / axes.x, (p.z - middle.z) / axes.z);
  const seam = 14, rimGap = p => (p.y - rimAt(turnAt(p))) * .97;
  const form = dome({
    centre: v(0, middle.y - 38, middle.z), radius: p => hypot(p.x / axes.x, (p.y - middle.y) / axes.y, (p.z - middle.z) / axes.z),
    columns: range(-1.22, 1.22, 70), rows: range(-1.62, 1.5, 82),
  });
  // Each vent is a teardrop along the surface between two points, which stay
  // clear of the lower edge however high the brow is.
  const end = ([side, along, r]) => {
    let q = form.base(side, along);
    for (let i = 0; i < 40 && rimGap(q.p) < seam + 9 + r; i++) q = form.base(side, along -= .02 * sign(along));
    return { ...q, r };
  };
  const holes = vents.map(ends => {
    const [a, b] = ends.map(end), way = b.p.clone().sub(a.p), square = way.lengthSq(), q = v(), m = form.base((a.side + b.side) / 2, (a.along + b.along) / 2).p;
    const sag = m.clone().sub(mix(a.p, b.p, .5));
    return { at: m, reach: sqrt(square) / 2 + 16, d: p => {
      const t = clamp(q.copy(p).sub(a.p).dot(way) / square, 0, 1);
      return q.copy(a.p).addScaledVector(way, t).addScaledVector(sag, 4 * t * (1 - t)).distanceTo(p) - lerp(a.r, b.r, t);
    } };
  });
  const open = p => {
    let least = 40;
    for (const hole of holes) if (p.distanceTo(hole.at) < hole.reach + least) least = min(least, hole.d(p));
    return least;
  };
  yield;
  // The liner thins towards the rim. The rows of vents lie in shallow
  // channels between ribs, and a crease runs over the lower edge.
  const height = ({ p, side, along }) => {
    const rise = rimGap(p), s = abs(side) / (1 - .1 * along * along), channel = max(...[0, .25, .51].map(x => 1 - smoothstep(abs(s - x), .025, .105)));
    const ends = smoothstep(rise, 22, 52);
    return lerp(14, 23.5, smoothstep(rise, 0, 46)) - 4.2 * channel * ends + 2.6 * smoothstep(rise, 9, 24) - 1.4;
  };
  const rim = { d: rimGap, r: 4 }, hole = { d: open, r: 3.2 };
  const main = form.cut([hole, { d: p => rimGap(p) - seam, open: true }], height);
  yield;
  const lower = form.cut([rim, hole, { d: p => seam - rimGap(p), open: true }], height);
  yield;
  const lining = form.cut([rim, hole], () => 0, { inward: true, thin: 2 }).shape;
  yield;
  finish('shell', color, [main.shape, wallShape(main.walls, 0, .12, { rounded: true })], 0, .27);
  finish('trim', trim, [lower.shape, wallShape(lower.walls, 0, .12, { rounded: true })], 0, .38);
  const walls = [...main.walls, ...lower.walls];
  finish('liner', '#34373b', [wallShape(walls, .1, 1, { step: -.9 }), lining], 0, .93);
  yield;

  // Pads round the brow and along the crown.
  const brim = turn => rimAt(turn) + 2.5, cushion = edges(head, brim, () => 15), pads = [bandShape(cushion.lowLine, cushion.highLine, 6.5, { from: -1.25, to: 1.25, steps: 42, bulge: 1, inner: .5 })];
  for (const [side, along, w, l] of [[.12, .1, 11, 60], [-.12, .1, 11, 60], [.38, -.1, 11, 60], [-.38, -.1, 11, 60]]) {
    pads.push(slab(roundedBox(w, l, 5), 5, 1.2, (x, y, z) => {
      const q = form.base(side + x / 145, along + y / 140);
      return q.p.addScaledVector(q.n, -z);
    }, -1));
  }
  finish('pads', '#22252a', pads, 0, .96);
  // The cage that holds the back of the head, tightened by a dial.
  const nape = ear.top - 45, level = around([0, brow + 26], [1.2, ear.top + 12], [1.75, ear.top + 7], [2.3, nape + 24], [PI, nape]), tall = around([0, 9], [2.2, 10], [PI, 17]);
  const { lowLine, highLine } = edges(head, level, tall);
  yield;
  const cage = [bandShape(lowLine, highLine, 2.2, { from: 1.1, to: tau - 1.1, steps: 80, inner: .7 })];
  const seat = lowLine(PI, 2.6).lerp(highLine(PI, 2.6), .5);
  for (const s of [-1, 1]) {
    const from = lowLine(PI + s * .32, 2.6).lerp(highLine(PI + s * .32, 2.6), .5), up = form.base(s * .16, -1.02).p, frames = range(0, 1, 10).map(t => ({ p: mix(from, up, t).add(v(0, 0, -7 * sin(PI * t))) }));
    for (const f of frames) Object.assign(f, { across: v(1, 0, 0), out: up.clone().sub(from).cross(v(1, 0, 0)).normalize() });
    cage.push(strip(frames, 9, 2));
  }
  const place = mount(seat, v(1, 0, 0), v(0, -.1, -1));
  cage.push(slab(roundedBox(44, 24, 9, 6), 5.5, 1.8, (x, y, z) => place(x, y, z - .004 * x * x), -.4));
  finish('cage', '#1a1c1f', cage, 0, .5);
  finish('dial', trim, [knob(mount(seat.clone().add(v(0, 0, -4.6)), v(1, 0, 0), v(0, -.1, -1)), 14.5, 9, 14)], 0, .5);
  yield;
  const anchor = turn => {
    const y = rimAt(turn) + 5, h = sqrt(max(0, 1 - ((y - middle.y) / axes.y) ** 2));
    return v((axes.x + 3) * h * sin(turn), y, middle.z + (axes.z + 3) * h * cos(turn));
  };
  finishHarness(finish, harness(head, s => [anchor(s * .98), anchor(s * 2.28)], 15));
}, { measure: wearing, options: ['trim'] });

export const headgear = { hard_hat: hardHat, bike_helmet: bikeHelmet };
