// Earbuds and over-ear headphones, keyed by library id, and their catalog
// entries. A bud is lowered into the measured concha of its ear until it
// rests there. Headphones are built on the measured sides of the head, with
// cushions that take the shape of what they press on, and a band stretched
// over the crown and the hair. All shapes are original and carry no marks.
import {
  BufferGeometry, DataTexture, DoubleSide, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  Matrix4, NoColorSpace, RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { registerCover } from '../hair/cover.mjs';
import { worldPoint } from '../math.mjs';
import { generator } from '../strands.mjs';
import { part, tau } from './kit.mjs';

const { sin, cos, abs, sqrt, PI, max, min, hypot, sign, floor, ceil, round } = Math, { clamp, lerp, smoothstep } = MathUtils;
const v = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const skinOnly = (socket, material) => material === contract.asset.materials.skin;
// Segment counts follow the level of the figure; the smallest features are
// left to the `fine` step.
const tiers = { simple: .55, fitted: 1, fine: 2.1 };
const light = hex => parseInt(hex.slice(1, 3), 16) * .3 + parseInt(hex.slice(3, 5), 16) * .59 + parseInt(hex.slice(5, 7), 16) * .11 > 140;

const white = '#f2f2ef', graphite = '#1b1c1f', jet = '#0b0b0d', chrome = '#dcdfe3', brass = '#c8a35c', contact = '#d9b56a';

// Triangles over rows of points. A row of one point is a pole. `loop` joins
// the end of each row to its start, with a second column there when `seam`
// keeps a map from running backwards. Faces turn away from `inside`.
function mesh(rows, { loop = true, seam = false, tile = [1, 1], inside } = {}) {
  const n = max(...rows.map(row => row.length)), width = n + (loop && seam ? 1 : 0), cells = loop ? n : n - 1;
  const positions = [], uvs = [], starts = [], indices = [], centre = v();
  // A map runs round a seamed loop by length, measured on its middle row.
  const girth = rows[floor(rows.length / 2)], share = [0];
  for (let i = 1; i <= cells; i++) share.push(seam && girth.length > 1 ? share[i - 1] + girth[i % n].distanceTo(girth[i - 1]) : i);
  rows.forEach((row, k) => {
    starts.push(positions.length / 3);
    for (let i = 0; i < (row.length === 1 ? 1 : width); i++) {
      const p = row[i % row.length];
      positions.push(p.x, p.y, p.z);
      uvs.push(tile[0] * (row.length === 1 ? .5 : share[i] / share[cells]), tile[1] * k / (rows.length - 1));
      centre.add(p);
    }
  });
  const at = (k, i) => starts[k] + (rows[k].length === 1 ? 0 : i % width);
  for (let k = 0; k + 1 < rows.length; k++) for (let i = 0; i < cells; i++) {
    const a = at(k, i), b = at(k, i + 1), c = at(k + 1, i), d = at(k + 1, i + 1);
    if (rows[k].length > 1) indices.push(a, b, c);
    if (rows[k + 1].length > 1) indices.push(b, d, c);
  }
  const inner = inside ?? centre.divideScalar(positions.length / 3), a = v(), b = v(), c = v();
  let facing = 0;
  for (let t = 0; t < indices.length; t += 3) {
    a.fromArray(positions, 3 * indices[t]);
    b.fromArray(positions, 3 * indices[t + 1]).sub(a);
    c.fromArray(positions, 3 * indices[t + 2]).sub(a);
    facing += b.cross(c).dot(a.sub(inner));
  }
  if (facing < 0) for (let t = 0; t < indices.length; t += 3) [indices[t + 1], indices[t + 2]] = [indices[t + 2], indices[t + 1]];
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  if (loop && seam) {
    const { normal } = geometry.attributes;
    rows.forEach((row, k) => {
      if (row.length === 1) return;
      a.fromBufferAttribute(normal, starts[k]).add(b.fromBufferAttribute(normal, starts[k] + n)).normalize();
      normal.setXYZ(starts[k], a.x, a.y, a.z);
      normal.setXYZ(starts[k] + n, a.x, a.y, a.z);
    });
  }
  return geometry;
}

// A surface is a function of a share `s` and a turn. Sample it into a mesh;
// a row that closes to a point becomes a pole.
const sampled = (surface, rows, columns, options) => mesh(range(rows + 1, k => {
  const row = range(columns, i => surface(k / rows, tau * i / columns));
  return row.every(p => p.distanceToSquared(row[0]) < 1e-8) ? [row[0]] : row;
}), options);

// A smooth curve through rows of numbers, for s from 0 to 1.
function spline(rows) {
  const last = rows.length - 1;
  return s => {
    const at = clamp(s, 0, 1) * last, k = min(floor(at), last - 1), t = at - k;
    const [a, b, c, d] = [k - 1, k, k + 1, k + 2].map(i => rows[clamp(i, 0, last)]);
    return b.map((_, j) => .5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t * t +
      (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t * t * t));
  };
}

// Lay a flat map over a small patch, `pitch` millimetres to a tile.
function charted(geometry, pitch) {
  const { position, normal, uv } = geometry.attributes, o = v().fromBufferAttribute(position, 0), n = v().fromBufferAttribute(normal, 0);
  const e1 = (abs(n.y) < .9 ? v(0, 1, 0) : v(1, 0, 0)).cross(n).normalize(), e2 = n.clone().cross(e1), p = v();
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(o);
    uv.setXY(i, p.dot(e1) / pitch, p.dot(e2) / pitch);
  }
  return geometry;
}

// The point of a surface at (s, turn) and the normal there, away from `inside`.
function perch(surface, s, turn, inside) {
  const origin = surface(s, turn), a = surface(s + .004, turn).sub(origin), b = surface(s, turn + .004).sub(origin);
  const normal = a.cross(b).normalize();
  if (normal.dot(origin.clone().sub(inside)) < 0) normal.negate();
  return { origin, normal };
}

// A small oval patch lying just over a surface: a mesh, a window or a hole.
function decal(surface, [s, turn], [ds, dturn], inside, { lift = .05, sides = 16, pitch = 3.2 } = {}) {
  const at = (a, b) => {
    const { origin, normal } = perch(surface, a, b, inside);
    return origin.addScaledVector(normal, lift);
  };
  const rows = [[at(s, turn)], ...[.55, 1].map(r => range(sides, i => at(s + r * ds * cos(tau * i / sides), turn + r * dturn * sin(tau * i / sides))))];
  return charted(mesh(rows, { inside }), pitch);
}

// A section swept along a smooth path through `points`. `radius` is a number,
// [across, out] or a function of (share along, turn) giving either. `side`
// fixes the across direction. Ends are rounded, flat or open.
function pipe(points, radius, { sides = 12, steps = 4 * points.length, side, ends = 'round', tile } = {}) {
  const path = spline(points.map(p => p.toArray())), size = typeof radius === 'function' ? radius : () => radius;
  const at = s => v(...path(s)), rows = [], rims = [];
  let across;
  for (let k = 0; k <= steps; k++) {
    const s = k / steps, p = at(s), forward = at(min(1, s + .01)).sub(at(max(0, s - .01))).normalize();
    across = (side ?? across ?? (abs(forward.y) < .9 ? v(0, 1, 0) : v(1, 0, 0))).clone();
    across.addScaledVector(forward, -across.dot(forward)).normalize();
    const out = forward.clone().cross(across);
    rows.push(range(sides, i => {
      const turn = tau * i / sides, r = size(s, turn), [ra, rb] = Array.isArray(r) ? r : [r, r];
      return p.clone().addScaledVector(across, ra * cos(turn)).addScaledVector(out, rb * sin(turn));
    }));
    if (k === 0 || k === steps) rims.push({ p, away: forward.multiplyScalar(k ? 1 : -1), row: rows.at(-1) });
  }
  if (ends === 'open') return [mesh(rows, { tile })];
  if (ends === 'flat') return [mesh(rows, { tile }), ...rims.map(({ p, away, row }) => mesh([row, [p]], { inside: p.clone().sub(away) }))];
  const cap = ({ p, away, row }) => {
    const reach = min(...row.map(q => q.distanceTo(p)));
    return [[.8, .45], [.45, .8]].map(([scale, shift]) => row.map(q => q.clone().lerp(p, 1 - scale).addScaledVector(away, reach * shift)))
      .concat([[p.clone().addScaledVector(away, reach)]]);
  };
  return [mesh([...cap(rims[0]).reverse(), ...rows, ...cap(rims[1])], { tile })];
}

// A fine closed line on a surface at share `s`: a parting line or a piping.
const hoop = (surface, s, radius, count, sides = 5) =>
  pipe(range(count + 1, i => surface(s, tau * i / count)), radius, { sides, steps: count, ends: 'open' });

// Turned shapes around +Z from [radius, height] pairs. `null` breaks the
// profile so that the edge there stays crisp. `teeth` cuts a knurl into the
// rows whose third entry is true.
function lathe(profile, sides = 32, teeth = 0) {
  const shapes = [], heights = profile.filter(Boolean).map(([, h]) => h);
  const inside = v(0, 0, heights.reduce((sum, h) => sum + h, 0) / heights.length);
  let run = [];
  for (const entry of [...profile, null]) {
    if (entry) {
      run.push(entry);
      continue;
    }
    if (run.length > 1) shapes.push(mesh(run.map(([r, h, cut]) => r ? range(sides, i =>
      v(cos(tau * i / sides), sin(tau * i / sides), 0).multiplyScalar(r - (cut && i % 2 ? teeth : 0)).setZ(h)) : [v(0, 0, h)]), { inside }));
    run = [];
  }
  return shapes;
}

// Stand shapes made around +Z at `origin`, with +Z along `axis` and +X near `hint`.
function stand(shapes, origin, axis, hint = v(0, 1, 0)) {
  const z = axis.clone().normalize(), x = hint.clone().addScaledVector(z, -hint.dot(z)).normalize(), y = z.clone().cross(x);
  const m = new Matrix4().makeBasis(x, y, z).setPosition(origin);
  return shapes.map(shape => shape.applyMatrix4(m));
}

// A knob with a knurled grip, a chamfered top and a turned face.
const knob = (r, h, teeth, depth) => lathe([
  [r - .5, 0], [r, .5, true], [r, h - .7, true], null, [r, h - .7], [r - .45, h], null,
  [r - .45, h], [r - .9, h], [r - 1.1, h - .25], [r * .3, h - .25], [0, h - .15],
], 2 * teeth, depth);

function mirrored(geometry) {
  const { position, normal } = geometry.attributes, { array } = geometry.index;
  for (let i = 0; i < position.count; i++) {
    position.setX(i, -position.getX(i));
    normal.setX(i, -normal.getX(i));
  }
  for (let t = 0; t < array.length; t += 3) [array[t + 1], array[t + 2]] = [array[t + 2], array[t + 1]];
  return geometry;
}

// Tiling swatches: shade by (x, y) in a unit tile. The colour map multiplies
// the colour of the finish and, for cloth and leather, also raises its bump.
const lattice = (cells, seed) => {
  const random = generator(seed), values = range(cells * cells, random);
  return (x, y) => {
    const fx = x * cells, fy = y * cells, i = floor(fx), j = floor(fy), s = smoothstep(fx - i, 0, 1), t = smoothstep(fy - j, 0, 1);
    const at = (a, b) => values[(a % cells) * cells + b % cells];
    return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t);
  };
};
const coarse = lattice(14, 71), finer = lattice(31, 113);
const patterns = {
  // Round holes in a staggered grid.
  perforated: (x, y) => {
    const row = floor(y * 8), fx = (x * 8 + (row % 2) / 2) % 1 - .5, fy = y * 8 % 1 - .5;
    return hypot(fx, fy) < .31 ? .42 : 1;
  },
  // An open knit: bright yarns around darker eyes.
  knit: (x, y) => {
    const row = floor(y * 10);
    return 1 - .62 * (abs(sin(PI * (x * 10 + (row % 2) / 2))) * abs(sin(PI * y * 10))) ** 1.3;
  },
  // A tight woven cover for cushions.
  weave: (x, y) => .8 + .2 * sin(PI * 16 * x) * sin(PI * 16 * y) * (floor(x * 16) + floor(y * 16) & 1 ? 1 : -1),
  pebbled: (x, y) => .78 + .22 * smoothstep(.6 * coarse(x, y) + .4 * finer(x, y), .3, .7),
  grain: (x, y) => .86 + .14 * finer(x, y),
};
const swatches = {};
function cloth(textures, name, bumpScale) {
  if (!textures) return {};
  const size = 128, shade = patterns[name];
  swatches[name] ??= Uint8Array.from({ length: 4 * size * size }, (_, k) =>
    k % 4 === 3 ? 255 : round(255 * shade((k >> 2) % size / size, floor((k >> 2) / size) / size)));
  const map = space => {
    const texture = new DataTexture(swatches[name], size, size);
    texture.name = name;
    texture.colorSpace = space;
    texture.wrapS = texture.wrapT = RepeatWrapping;
    texture.magFilter = LinearFilter;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.anisotropy = 4;
    texture.generateMipmaps = texture.needsUpdate = true;
    return texture;
  };
  // The finish disposes of each texture once, so the bump needs its own.
  return bumpScale ? { uv: true, map: map(SRGBColorSpace), bumpMap: map(NoColorSpace), bumpScale } : { uv: true, map: map(SRGBColorSpace) };
}

// The outermost surface on one side of the head: its heights along +X (after
// mirroring by `side`) over a grid in Y and Z. Each node also takes the
// heights around it, so that a part resting on the relief clears the surface.
function relief(meshes, side, [y0, y1], [z0, z1], cell, least) {
  const rows = ceil((y1 - y0) / cell) + 1, columns = ceil((z1 - z0) / cell) + 1;
  const raw = new Float32Array(rows * columns).fill(-Infinity);
  const raise = (i, j, x) => {
    if (i >= 0 && i < rows && j >= 0 && j < columns && x > raw[i * columns + j]) raw[i * columns + j] = x;
  };
  for (const { vertices, index } of meshes) for (let k = 0; k < index.length; k += 3) {
    const a = vertices[index[k]], b = vertices[index[k + 1]], c = vertices[index[k + 2]];
    const top = max(a.y, b.y, c.y), bottom = min(a.y, b.y, c.y), front = max(a.z, b.z, c.z), back = min(a.z, b.z, c.z);
    if (top < y0 || bottom > y1 || front < z0 || back > z1 || side * a.x < least) continue;
    for (const p of [a, b, c]) {
      const i = floor((p.y - y0) / cell), j = floor((p.z - z0) / cell);
      for (const [di, dj] of [[0, 0], [0, 1], [1, 0], [1, 1]]) raise(i + di, j + dj, side * p.x);
    }
    const by = b.y - a.y, bz = b.z - a.z, cy = c.y - a.y, cz = c.z - a.z, det = by * cz - cy * bz;
    if (abs(det) < 1e-9) continue;
    for (let i = max(0, ceil((bottom - y0) / cell)); i <= min(rows - 1, floor((top - y0) / cell)); i++) {
      for (let j = max(0, ceil((back - z0) / cell)); j <= min(columns - 1, floor((front - z0) / cell)); j++) {
        const y = y0 + i * cell - a.y, z = z0 + j * cell - a.z, s = (y * cz - cy * z) / det, t = (by * z - y * bz) / det;
        if (s >= -.001 && t >= -.001 && s + t <= 1.001) raise(i, j, side * (a.x + s * (b.x - a.x) + t * (c.x - a.x)));
      }
    }
  }
  const heights = raw.map((_, k) => {
    const i = floor(k / columns), j = k % columns;
    let h = -Infinity;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      if (i + di >= 0 && i + di < rows && j + dj >= 0 && j + dj < columns) h = max(h, raw[k + di * columns + dj]);
    }
    return h;
  });
  const node = (y, z) => [clamp((y - y0) / cell, 0, rows - 1.001), clamp((z - z0) / cell, 0, columns - 1.001)];
  return {
    // The highest node around a point, for clearing the surface.
    over(y, z) {
      const [fi, fj] = node(y, z), k = floor(fi) * columns + floor(fj);
      return max(heights[k], heights[k + 1], heights[k + columns], heights[k + columns + 1]);
    },
    // The height between the nodes, for lying on the surface.
    at(y, z) {
      const [fi, fj] = node(y, z), i = floor(fi), j = floor(fj), k = i * columns + j, s = fi - i, t = fj - j;
      const [a, b, c, d] = [heights[k], heights[k + 1], heights[k + columns], heights[k + columns + 1]];
      return min(a, b, c, d) === -Infinity ? max(a, b, c, d) : lerp(lerp(a, b, t), lerp(c, d, t), s);
    },
  };
}

// The body of a bud: a dome on the outside that narrows to a nozzle along
// `axis`, the way into the ear. `tall` and `wide` are its radii up and
// across, `taper` the narrowing and `bend` the drop of the nozzle.
function pod({ axis, out, back, tall, wide, taper, bend = 0 }) {
  const up = v(0, 1, 0).addScaledVector(axis, -axis.y).normalize(), across = axis.clone().cross(up), narrow = spline(taper.map(k => [k]));
  return (s, turn) => {
    const dome = s < .45, a = dome ? s / .45 * PI / 2 : 0, u = dome ? 0 : (s - .45) / .55;
    const along = dome ? -out * cos(a) : back * u, k = dome ? sin(a) : narrow(u)[0];
    return axis.clone().multiplyScalar(along).addScaledVector(up, tall * k * cos(turn) + bend * u * u).addScaledVector(across, wide * k * sin(turn));
  };
}

// A dark grille closing the end of a surface at share `s`, domed by `rise`.
function grille(surface, s, axis, rise, sides) {
  const rim = range(sides, i => surface(s, tau * i / sides)), centre = rim.reduce((sum, p) => sum.add(p), v()).divideScalar(sides);
  return charted(mesh([[centre.clone().addScaledVector(axis, rise)], rim.map(p => p.clone().lerp(centre, .5).addScaledVector(axis, .75 * rise)), rim],
    { inside: centre.clone().addScaledVector(axis, -1) }), 3.2);
}

// A silicone ear tip around +Z: a soft dome with its sound bore.
const tip = sides => lathe([[4.3, 0], [5.4, 1.1], [5.85, 2.7], [5.3, 4.7], [4, 6.4], [2.7, 7.4], [2, 7.55], [1.6, 7.2], [1.45, 5.6]], sides);

// The floor of the bowl behind the tragus, shared with hearing aid receivers.
export function concha(field) {
  let low = Infinity;
  const floorAt = [];
  for (let y = 13; y <= 31; y += .5) for (let z = -13; z <= 3; z += .5) {
    const x = field.over(y, z);
    if (x === -Infinity) continue;
    floorAt.push([x, y, z]);
    low = min(low, x);
  }
  const pit = floorAt.filter(([x]) => x < low + 1.5), seat = pit.length
    ? pit.reduce((sum, [, y, z]) => sum.add(v(0, y / pit.length, z / pit.length)), v()) : v(0, 21, -4);
  return seat;
}

// An earbud for either ear. `build` returns its finishes in the frame of the
// left ear: +X out of the head, +Y up, +Z forward, the origin in the middle
// of the body. The bud is then lowered along X into the concha, at the place
// near its floor where it comes to rest deepest.
function bud(id, build) {
  return part(id, ['ear_l', 'ear_r'], ({ surfaces, side, figure, finish, color }) => {
    const fine = tiers[figure.detail.trim] ?? 1;
    const layers = build({ color, textures: figure.atLeast('trim', 'fitted'), studio: fine > 1, count: n => max(6, 2 * round(n * fine / 2)) });
    const field = relief(surfaces, side, [-14, 52], [-36, 28], .5, -40);
    const seat = concha(field);
    const probe = [], p = v();
    for (const { shapes, loose } of layers) for (const shape of loose ? [] : shapes) {
      const { position } = shape.attributes;
      for (let i = 0; i < position.count; i++) probe.push(p.fromBufferAttribute(position, i).clone());
    }
    let best = { score: Infinity, shift: 6, y: seat.y, z: seat.z };
    // Settle within a few millimetres of the floor of the bowl: further
    // off, a bud would slide out through the notch onto the cheek.
    for (let dy = -1; dy <= 5; dy += .5) for (let dz = -1.5; dz <= 3.5; dz += .5) {
      let shift = -Infinity;
      for (const q of probe) shift = max(shift, field.over(q.y + seat.y + dy, q.z + seat.z + dz) - q.x);
      const score = shift + .25 * hypot(dy, dz);
      if (shift > -Infinity && score < best.score) best = { score, shift: shift + .3, y: seat.y + dy, z: seat.z + dz };
    }
    for (const { name, tint, shapes, metalness, roughness, look } of layers) {
      for (const shape of shapes) {
        shape.translate(best.shift, best.y, best.z);
        if (side < 0) mirrored(shape);
      }
      finish(name, tint, shapes, metalness, roughness, look);
    }
  }, { measure: skinOnly });
}

// A `loose` layer is soft and goes where the ear lets it: it does not hold the bud off.
const layer = (name, tint, shapes, metalness, roughness, look, loose = false) =>
  ({ name, tint, shapes: shapes.flat(), metalness, roughness, look, loose });
// The way into the ear from over the concha. A sealed bud reaches inwards and
// back, into the pit behind the tragus; an open bud speaks forwards past it.
const inward = v(-.94, 0, -.34).normalize(), aslant = v(-.92, 0, .39).normalize();

// A glossy open-fit bud with a long stem. `pro` shortens the stem, flattens
// a grip into it and adds a silicone tip.
function stemBud(pro) {
  return ({ color = white, textures, studio, count }) => {
    const body = pod(pro
      ? { axis: inward, out: 6.3, back: 10, tall: 8.3, wide: 8.2, taper: [1, .95, .8, .6, .44, .36, .33, .32, .32] }
      : { axis: aslant, out: 6.3, back: 8.6, tall: 8.5, wide: 8, taper: [1, .985, .9, .76, .6, .48, .42] });
    const axis = pro ? inward : aslant;
    const centre = v(), drop = pro ? -21.5 : -31, lean = pro ? .16 : .22;
    // The stem leaves the bowl through the notch in front of the lobe.
    const stem = y => v(4.9, y, lean * -y + 2.4), line = [v(2.3, 1, 1.4), stem(-6.5).setX(4.5), stem(-13), stem((drop - 13) / 2), stem(drop)];
    const end = line.at(-1), down = end.clone().sub(line.at(-2)).normalize();
    // The grip is a flat pressed into the front of the stem.
    const girth = (s, turn) => (s < .3 ? lerp(4, 3.35, smoothstep(s, 0, .3)) : 3.35) -
      (pro ? .24 * smoothstep(cos(turn), .6, .95) * smoothstep(s, .44, .58) * (1 - smoothstep(s, .76, .9)) : 0);
    const shell = [sampled(body, count(30), count(40)), pipe(line, girth, { sides: count(20), steps: count(26), side: v(0, 0, 1), ends: 'flat' })];
    const dark = [grille(body, 1, axis, .35, count(20))], windows = [], metal = [], soft = [];
    const mesh2 = { lift: .04, sides: count(14) };
    if (pro) {
      // The outer vent, a sensor on the skin side and the silver foot.
      dark.push(decal(body, [.2, 5.3], [.07, .62], centre, mesh2));
      windows.push(decal(body, [.7, 1.9], [.05, .34], centre, mesh2));
      metal.push(stand(lathe([[2.95, -.05], [2.75, .28], [0, .34]], count(20)), end, down, v(0, 0, 1)));
      soft.push(stand(tip(count(28)), inward.clone().multiplyScalar(9), inward));
    } else {
      // Two speaker meshes on the skin side, a vent above, the sensor
      // windows and the ring round the microphone at the foot.
      dark.push(decal(body, [.74, 2.3], [.055, .3], centre, mesh2), decal(body, [.23, .15], [.03, .42], centre, mesh2));
      windows.push(decal(body, [.63, 1.2], [.05, .22], centre, mesh2), decal(body, [.58, 3.6], [.03, .12], centre, mesh2));
      metal.push(stand(lathe([[3.35, -.3], [3.42, .25], [3.2, .62], [2.5, .7], [2.35, .45]], count(24)), end, down));
      dark.push(stand(lathe([[2.4, .42], [0, .5]], count(12)), end, down).map(shape => charted(shape, 3.2)));
    }
    const layers = [
      layer('shell', color, shell, .02, .16, { kind: 'enamel' }),
      layer('mesh', '#26272a', dark, .15, .8, cloth(textures, 'perforated')),
      layer('windows', jet, windows, .05, .08, { kind: 'enamel' }),
      layer('metal', chrome, metal, 1, .14),
    ];
    // The line where the two halves of the shell meet.
    if (studio) layers.push(layer('seam', '#c9c9c4', hoop(body, .47, .07, count(40)), .02, .4));
    if (pro) layers.push(layer('tip', '#e9e8e3', soft, 0, .62, {}, true));
    return layers;
  };
}

// A matte pebble without a stem: a low dome with a touch face, a nozzle that
// drops towards the canal, a silicone tip and a stabiliser arc that tucks
// under the fold above the concha.
function pebbleBud({ color = '#3b3d41', textures, studio, count }) {
  const body = pod({ axis: inward, out: 5, back: 10.4, tall: 8.9, wide: 8.4, taper: [1, .92, .76, .58, .44, .36, .32, .31, .31], bend: -1.6 });
  const centre = v(), mouth = body(1, 0).add(body(1, PI)).multiplyScalar(.5);
  const root = body(.5, .3), soft = light(color) ? '#e7e5de' : '#2a2b2e';
  const wing = pipe([root.clone().lerp(centre, .3), root.clone().add(v(-.2, 2, -.9)), root.clone().add(v(-1, 3.7, -2.4)), root.clone().add(v(-2.2, 4.9, -4.4)),
    root.clone().add(v(-3.4, 5.4, -6.6))], s => lerp(1.9, 1.15, s), { sides: count(10), steps: count(18) });
  const mesh2 = { lift: .04, sides: count(10) };
  const layers = [
    layer('shell', color, [sampled(body, count(32), count(40))], .02, .72),
    layer('wing', soft, [wing], 0, .66, {}, true),
    layer('tip', soft, [stand(tip(count(28)), mouth.clone().addScaledVector(inward, -.9), inward)], 0, .66, {}, true),
    layer('mesh', '#2c2d30', [
      decal(body, [.37, .5], [.012, .055], centre, mesh2), decal(body, [.37, 3.5], [.012, .055], centre, mesh2),
    ], .15, .8, cloth(textures, 'perforated')),
    layer('windows', jet, [decal(body, [.68, 1.7], [.04, .2], centre, mesh2)], .05, .08, { kind: 'enamel' }),
    layer('contacts', contact, [decal(body, [.66, 2.75], [.02, .07], centre, mesh2), decal(body, [.66, 3.15], [.02, .07], centre, mesh2)], 1, .25),
  ];
  // The ring where the touch face is let into the body.
  if (studio) layers.push(layer('seam', light(color) ? '#b9b6ac' : '#1d1e20', hoop(body, .3, .08, count(40)), .02, .6));
  return layers;
}

// Hair under the band and the cups lies within `room` millimetres of the
// scalp and rises again beside them in a soft furrow, steeper the further it
// is from the edge. Between the crown and the cups the band stands off the
// head and leaves the hair more room. Directions come from the scalp fit,
// whose radius is close to 95 mm.
const cupMiddle = -.12, room = 5, furrow = away => away + away * away / 12;
const pressed = {
  room({ x, y, z }) {
    const aside = 95 * abs(z + .05), high = 95 * (y - cupMiddle);
    const band = y < cupMiddle ? Infinity
      : room + 20 * smoothstep(y, .2, .45) * (1 - smoothstep(y, .74, .95)) + furrow(max(0, aside - 13));
    // Below the cup the hair hangs straight down instead of round the jaw, and
    // spreads again before it lies down on the shoulder.
    const hang = y < cupMiddle ? 95 * max(0, sqrt(max(0, .985 - z * z)) / max(.2, abs(x)) - 1) + max(0, 95 * -y / max(.2, abs(x)) - 57) ** 2 / 14 : 0;
    const cup = abs(x) < .3 ? Infinity : room + hang + furrow(max(0, hypot(aside / 40, high / 46) - 1) * 43);
    return min(band, cup);
  },
};

// A rounded slab as [across, out] pairs, for a band section.
function slab(width, low, high, radius, corner = 3) {
  const r = min(radius, width / 2, (high - low) / 2), points = [];
  for (const [i, [sx, sy]] of [[1, 1], [-1, 1], [-1, -1], [1, -1]].entries()) for (let j = 0; j <= corner; j++) {
    const angle = tau / 4 * (i + j / corner);
    points.push([sx * (width / 2 - r) + r * cos(angle), (sy > 0 ? high - r : low + r) + r * sin(angle)]);
  }
  return points;
}

// A closed outline carried along stations { p, n } of the band. `outline(k)`
// gives the [across, out] pairs at station k.
function ribbon(stations, fwd, outline, tile) {
  if (stations.length < 2) return [];
  const rows = stations.map(({ p, n }, k) => outline(k).map(([a, o]) => p.clone().addScaledVector(fwd, a).addScaledVector(n, o)));
  const lid = (row, inside) => mesh([row, [row.reduce((sum, q) => sum.add(q), v()).divideScalar(row.length)]], { inside });
  return [mesh(rows, tile ? { tile, seam: true } : {}), lid(rows[0], stations[1].p), lid(rows.at(-1), stations.at(-2).p)];
}

const oval = (a, b, power) => turn => {
  const c = cos(turn), s = sin(turn);
  return [a * sign(c) * abs(c) ** (2 / power), b * sign(s) * abs(s) ** (2 / power)];
};

// The upper convex hull of [x, height] points, from left to right: the line
// of a band stretched over them.
function arch(points) {
  const hull = [];
  for (const p of points.sort((a, b) => a[0] - b[0])) {
    while (hull.length > 1) {
      const a = hull.at(-2), b = hull.at(-1);
      if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0) break;
      hull.pop();
    }
    hull.push(p);
  }
  return hull;
}

// The head under a pair of headphones. Each cup gets a frame on the side of
// the head: `at(u, t, w)` is a point `u` forward, `t` up and `w` out from the
// middle of the cup's back, and `skin(u, t)` the `w` of the head or the hair
// below it. The band is a line of stations { p, n, d } from the mount of the
// right cup over the crown to the left one, `gap` clear of skin and hair.
function fitHead({ surfaces, figure, frame }, { cup: [a, b], thickness, mount, reach = 20, gap = 1.5 }) {
  const all = [...surfaces];
  for (const hair of new Set(figure.lod.flat())) {
    if (!hair.material.name.startsWith('Hair_')) continue;
    const { array } = hair.geometry.attributes.position;
    all.push({ index: hair.geometry.index.array, vertices: range(array.length / 3, i => {
      const p = v().fromArray(array, 3 * i);
      return (hair.isSkinnedMesh ? p.applyMatrix4(frame) : p).multiplyScalar(1000);
    }) });
  }
  // The ear leans back, and so do the cups and the band.
  const lean = .12, up = v(0, cos(lean), -sin(lean)), fwd = v(0, sin(lean), cos(lean));
  const cups = [1, -1].map(side => {
    const ear = worldPoint(figure.socket(side > 0 ? 'ear_l' : 'ear_r')).applyMatrix4(frame).multiplyScalar(1000);
    const centre = v(0, ear.y + 26, ear.z - 6);
    const field = relief(all, side, [centre.y - b - 16, centre.y + b + 16], [centre.z - a - 16, centre.z + a + 16], 1, 25);
    const level = (u, t) => field.at(centre.y + u * fwd.y + t * up.y, centre.z + u * fwd.z + t * up.z);
    // A plane through the head under the middle of the cushion.
    const ring = range(48, i => [(a - 9) * cos(tau * i / 48), (b - 9) * sin(tau * i / 48)]).map(([u, t]) => [u, t, level(u, t)])
      .filter(([, , x]) => x > -Infinity);
    const x0 = ring.length ? ring.reduce((sum, [, , x]) => sum + x, 0) / ring.length : abs(ear.x) - 4;
    let gu = 0, gt = 0, su = 1e-9, st = 1e-9;
    for (const [u, t, x] of ring) {
      gu += (x - x0) * u;
      su += u * u;
      gt += (x - x0) * t;
      st += t * t;
    }
    const out = v(1, 0, 0).addScaledVector(fwd, -clamp(gu / su, -.3, .3)).addScaledVector(up, -clamp(gt / st, -.3, .3)).normalize();
    const cupUp = up.clone().addScaledVector(out, -up.dot(out)).normalize(), cupFwd = out.clone().cross(cupUp);
    const point = (u, t, w) => v(x0, centre.y, centre.z).addScaledVector(cupFwd, u).addScaledVector(cupUp, t).addScaledVector(out, w);
    const rest = (u, t) => {
      let w = 0;
      for (let pass = 0; pass < 5; pass++) {
        const p = point(u, t, w), x = field.at(p.y, p.z);
        if (x === -Infinity) return -Infinity;
        w += (x - p.x) / out.x;
      }
      return w;
    };
    // The cushion gives by a few millimetres at most, and keeps ten at its
    // thinnest where the head or the hair stands proud.
    let proud = -Infinity, ears = -Infinity;
    for (let i = 0; i < 48; i++) for (const k of [.62, .8, .98]) proud = max(proud, rest(k * a * cos(tau * i / 48), k * b * sin(tau * i / 48)));
    const depth = max(thickness - 3, proud + 10);
    for (let u = -.5; u <= .5; u += .1) for (let t = -.6; t <= .6; t += .1) ears = max(ears, rest(u * a, t * b) - depth);
    const flat = p => {
      const d = p.clone().sub(point(0, 0, depth));
      return [d.dot(cupFwd), d.dot(cupUp), d.dot(out)];
    };
    return { side, centre, ears, flat, at: (u, t, w) => point(u, t, w + depth), skin: (u, t) => rest(u, t) - depth };
  });
  const middle = cups[0].centre.clone().add(cups[1].centre).multiplyScalar(.5), X = v(1, 0, 0);
  const flatten = p => [p.x, p.clone().sub(middle).dot(up)];
  const [left, right] = cups.map(cup => {
    const p = cup.at(0, b + mount[0], mount[1]);
    p.x *= cup.side;
    return flatten(p);
  });
  // Every corner of a face that passes under the band counts, as the skin of
  // the crown has few vertices; of the hair, what lies under its middle.
  const cloud = [], q = v(), across = p => q.copy(p).sub(middle).dot(fwd), half = .7 * reach + 2;
  const take = p => {
    const height = q.copy(p).sub(middle).dot(up);
    if (height > 0 && p.x > right[0] + 1 && p.x < left[0] - 1) cloud.push([p.x, height]);
  };
  for (const [k, { vertices, index }] of all.entries()) {
    if (k >= surfaces.length) vertices.filter(p => abs(across(p)) < half).forEach(take);
    else for (let t = 0; t < index.length; t += 3) {
      const face = [vertices[index[t]], vertices[index[t + 1]], vertices[index[t + 2]]], spread = face.map(across);
      if (min(...spread) < half && max(...spread) > -half) face.forEach(take);
    }
  }
  const hull = arch([right, ...cloud, left]);
  let line = hull.map((p, i) => {
    if (i === 0 || i === hull.length - 1) return p;
    const nx = hull[i - 1][1] - hull[i + 1][1], ny = hull[i + 1][0] - hull[i - 1][0], length = hypot(nx, ny);
    return [p[0] + gap * nx / length, p[1] + gap * ny / length];
  });
  // A sprung band is an arc, upright where it meets the cups. The band keeps
  // to that arc wherever the arc clears the stretched line.
  const top = max(...hull.map(p => p[1])) + gap, stretched = line, bow = 1.15;
  line = range(121, i => {
    const t = i / 120, turn = PI * (1 - t), base = lerp(right[1], left[1], t);
    const dx = (t < .5 ? -right[0] : left[0]) * sign(cos(turn)) * abs(cos(turn)) ** bow, dy = (top - base) * sin(turn) ** .95;
    let scale = 1;
    for (let k = 1; k < stretched.length; k++) {
      const [px, py] = stretched[k - 1], ex = stretched[k][0] - px, ey = stretched[k][1] - py, det = dx * ey - dy * ex;
      if (abs(det) < 1e-9) continue;
      const r = (px * ey - (py - base) * ex) / det, along = (dy * px - dx * (py - base)) / det;
      if (along >= 0 && along <= 1 && r > scale) scale = r;
    }
    return [scale * dx, base + scale * dy];
  });
  // The band is too stiff for corners: ease them, outwards only.
  for (let pass = 0; pass < 60; pass++) {
    line = line.map(([x, y], i) => {
      if (i === 0 || i === line.length - 1) return [x, y];
      const mx = (line[i - 1][0] + line[i + 1][0]) / 2, my = (line[i - 1][1] + line[i + 1][1]) / 2, px = x - (right[0] + left[0]) / 2, py = y - right[1] + 40;
      return (mx - x) * px + (my - y) * py > 0 ? [mx, my] : [lerp(x, mx, .02), lerp(y, my, .02)];
    });
  }
  // Eased or not, it stays clear of the head and the hair.
  line = line.map(([x, y]) => {
    const k = stretched.findIndex((b, i) => i > 0 && stretched[i - 1][0] <= x && x < b[0]);
    if (k < 0) return [x, y];
    const [a, b] = [stretched[k - 1], stretched[k]];
    return [x, max(y, lerp(a[1], b[1], (x - a[0]) / (b[0] - a[0])))];
  });
  const lengths = [0];
  for (let i = 1; i < line.length; i++) lengths.push(lengths[i - 1] + hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
  const total = lengths.at(-1), count = ceil(total / 2.5);
  let points = range(count + 1, i => {
    const d = i * total / count;
    let k = 1;
    while (k < line.length - 1 && lengths[k] < d) k++;
    const t = (d - lengths[k - 1]) / max(1e-6, lengths[k] - lengths[k - 1]);
    return [lerp(line[k - 1][0], line[k][0], t), lerp(line[k - 1][1], line[k][1], t)];
  });
  for (let pass = 0; pass < 3; pass++) {
    points = points.map((p, i) => i === 0 || i === count ? p
      : [(points[i - 1][0] + 2 * p[0] + points[i + 1][0]) / 4, (points[i - 1][1] + 2 * p[1] + points[i + 1][1]) / 4]);
  }
  const stations = points.map((p, i) => {
    const before = points[max(0, i - 1)], after = points[min(count, i + 1)], length = hypot(after[0] - before[0], after[1] - before[1]);
    return {
      d: i * total / count, p: middle.clone().setX(0).addScaledVector(X, p[0]).addScaledVector(up, p[1]),
      n: X.clone().multiplyScalar((before[1] - after[1]) / length).addScaledVector(up, (after[0] - before[0]) / length),
    };
  });
  // Stations between two distances from the nearer end of the band.
  const span = (from, to = total / 2) => stations.filter(({ d }) => min(d, total - d) >= from && min(d, total - d) <= to);
  // The run of stations up from one cup: side 1 is the left.
  const arm = (side, from, to) => {
    const run = stations.filter(({ d }) => (side > 0 ? total - d : d) >= from && (side > 0 ? total - d : d) <= to);
    return side > 0 ? run.reverse() : run;
  };
  return { cups, stations, total, fwd, span, arm };
}

// A cup on one side: its shell from the back edge out to the middle of the
// face, the cushion sewn round the opening and pressed on the head, the dished
// cover over the driver and the ring that holds the cushion.
function cupParts(cup, { outline, profile, opening, thickness, plush = 1 }, count, pitch) {
  const form = spline(profile), lip = oval(...opening);
  const shell = (s, turn) => {
    const [w, k] = form(s), [x, y] = outline(turn);
    return cup.at(k * x, k * y, w);
  };
  const section = spline([[1, 0], [1 + .035 * plush, .2], [1 + .045 * plush, .5], [1, .82], [.9, .97], [.7, 1], [.45, 1], [.25, 1],
    [.09, .97], [-.02, .82], [-.05 * plush, .5], [-.04 * plush, .2], [0, 0]]);
  const pad = (s, turn) => {
    const [share, deep] = section(s), [xo, yo] = outline(turn), [xi, yi] = lip(turn);
    const x = lerp(xi, .965 * xo, share), y = lerp(yi, .965 * yo, share);
    return cup.at(x, y, deep * max(cup.skin(x, y) + .6, -thickness - 4));
  };
  const columns = count(64), floor = max(cup.ears + 2.5, -3);
  const dish = mesh([...[[1, -.8], [.88, .6 * floor], [.6, floor], [.3, floor]].map(([k, w]) => range(columns, i => {
    const [x, y] = lip(tau * i / columns);
    return cup.at(k * x, k * y, w);
  })), [cup.at(0, 0, floor)]], { tile: [1, 1] });
  const rim = mesh([1, .93].map((k, j) => range(columns, i => {
    const [x, y] = outline(tau * i / columns);
    return cup.at(k * x, k * y, -.7 * j);
  })), { inside: cup.at(0, 0, 4) });
  // Unfold the shell about the middle of its face for a map without a pole.
  const body = sampled(shell, count(2.6 * profile.length), columns), { position, uv } = body.attributes, p = v();
  for (let i = 0; i < position.count; i++) {
    const [u, t, w] = cup.flat(p.fromBufferAttribute(position, i)), r = hypot(u, t) || 1, k = (r + profile.at(-1)[0] - w) / r / 9;
    uv.setXY(i, u * k, t * k);
  }
  return {
    shell, pad, inside: cup.at(0, 0, 6), body,
    cushion: sampled(pad, count(22), columns, { seam: true, tile: [round(260 / pitch), round(46 / pitch)] }),
    dish: charted(dish, pitch), rim,
  };
}

const micro = ['gaps', 'seams', 'ports', 'stitching'];
// Headphones: `build` receives the fitted head and adds the finishes. Shapes
// of a cup are made for the left side and mirrored for the right.
function headphones(id, spec, build) {
  registerCover(id, pressed);
  return part(id, ['head'], context => {
    const { figure, finish, color } = context, fine = tiers[figure.detail.trim] ?? 1, shapes = new Map();
    const count = n => max(6, 2 * round(n * fine / 2));
    const head = fitHead(context, spec);
    // Collect shapes by finish, mirroring those of the right cup. The `low`
    // tier leaves out the finest lines and holes.
    const plain = fine < 1, add = (name, list, side = 1) => {
      if (plain && micro.includes(name)) return;
      if (!shapes.has(name)) shapes.set(name, []);
      shapes.get(name).push(...list.flat(3).map(shape => side < 0 ? mirrored(shape) : shape));
    };
    const looks = build({ ...head, add, count, color, studio: fine > 1, textures: figure.atLeast('trim', 'fitted') });
    for (const [name, [tint, metalness, roughness, look]] of Object.entries(looks)) {
      if (shapes.get(name)?.length) finish(name, tint, shapes.get(name), metalness, roughness, look);
    }
  }, { measure: skinOnly });
}

// A cup point for either side in the frame of the head.
const world = (cup, p) => p.setX(p.x * cup.side);
// Rows of stitches along a ribbon at `across`, `out` above its stations.
function stitches(stations, fwd, across, out, radius = .32) {
  const sewn = [];
  for (let k = 1; k + 2 < stations.length; k += 2) {
    const [a, b] = [stations[k], stations[k + 1]].map(({ p, n }) => p.clone().addScaledVector(fwd, across).addScaledVector(n, out));
    sewn.push(pipe([a.clone().lerp(b, .12), a.clone().lerp(b, .88)], radius, { sides: 4, steps: 1, ends: 'open' }));
  }
  return sewn;
}

// A fork that holds a cup at its front and back and swivels under the band.
function fork(cup, [a, b], w, low, [width, thick], count) {
  const points = range(13, i => {
    const turn = PI * i / 12;
    return cup.at((a + thick + 1.6) * cos(turn), low + (b + thick + 3 - low) * sin(turn), w);
  });
  const outward = cup.at(0, 0, 1).sub(cup.at(0, 0, 0));
  const pins = [1, -1].map(s => stand(lathe([[2.6, 0], [2.6, thick + 2.4], null, [2.6, thick + 2.4], [0, thick + 2.4]], count(16)),
    cup.at(s * (a - .6), low, w), cup.at(s, 0, 0).sub(cup.at(0, 0, 0)), outward));
  return { yoke: pipe(points, [width / 2, thick / 2], { sides: count(12), steps: count(40), side: outward }), pins };
}

// Sculpted aluminium cups on polished telescoping arms under a knit canopy.
function aluminium({ cups, total, fwd, span, arm, add, count, color = '#d3d5d8', studio, textures }) {
  const spec = { outline: oval(40, 48, 3.4), opening: [23, 32, 2.6], thickness: 21,
    profile: [[0, 1], [5, 1.012], [11, 1.01], [17, .985], [22, .93], [25.5, .84], [28, .7], [29.6, .52], [30.5, .3], [30.8, .12], [30.9, 0]] };
  const pale = light(color), fabric = pale ? '#c9cbc9' : '#2a2c30', frame = pale ? '#e4e4e1' : '#35373b';
  for (const cup of cups) {
    const { shell, pad, inside, body, cushion, dish, rim } = cupParts(cup, spec, count, 5), { side } = cup;
    add('cups', [body, rim], side);
    add('cushions', [cushion], side);
    add('covers', [dish], side);
    // The cushion is held on a ring by magnets: a fine gap runs round it.
    add('gaps', [hoop(pad, .015, .28, count(72))], side);
    const top = perch(shell, .36, PI / 2, inside);
    // The arm enters the top of the cup through a polished collar.
    add('steel', stand(lathe([[4.3, -.5], [4.3, 1.1], null, [4.3, 1.1], [3.6, 1.5], [0, 1.5]], count(24)), top.origin, top.normal), side);
    const hole = { lift: .05, sides: count(12) };
    // Microphone ports round the rim, and the charging port under the right cup.
    add('ports', [[.3, 1.15], [.3, 1.95], [.3, 4.45], [.3, 5.0]].map(([s, turn]) => decal(shell, [s, turn], [.012, .11], inside, hole)), side);
    if (side < 0) {
      // The right cup carries the knurled dial and the long flush button.
      const dial = perch(shell, .4, PI / 2 + .42, inside), press = perch(shell, .4, PI / 2 - .44, inside);
      add('steel', stand(knob(5.1, 4.4, studio ? 44 : 22, .22), dial.origin.addScaledVector(dial.normal, -.3), dial.normal), side);
      add('cups', stand(lathe([[2.3, -.3], [2.3, .45], [1.9, .7], [0, .72]], count(20)).map(shape => shape.scale(1, 3, 1)), press.origin, press.normal,
        cup.at(0, 0, 1).sub(cup.at(0, 0, 0))), side);
      add('ports', [decal(shell, [.36, 3 * PI / 2], [.02, .085], inside, { lift: .05, sides: count(12) })], side);
    }
  }
  // Each arm is a polished oval rod that slides into the end of the frame.
  for (const side of [1, -1]) {
    const rod = arm(side, 0, 44).map(({ p }) => p);
    if (rod.length > 1) add('steel', pipe(rod, [3.1, 1.9], { sides: count(14), steps: count(12), side: fwd, ends: 'open' }));
  }
  // The frame forks from a sleeve on each arm into two rails, which carry
  // the canopy between them. The canopy alone rests on the head.
  const spread = d => 17.5 * smoothstep(min(d, total - d), 44, 96), sag = 3.4;
  const rails = span(36), deck = span(52);
  for (const s of [1, -1]) {
    const run = rails.map(({ p, n, d }) => p.clone().addScaledVector(fwd, s * max(spread(d), .01)).addScaledVector(n, 2.6 + sag * smoothstep(spread(d), 0, 12)));
    add('frame', pipe(run, (t, turn) => 2.35 + 1.5 * (1 - smoothstep(min(t, 1 - t), 0, .07)), { sides: count(10), steps: count(72), ends: 'round' }));
  }
  const across = count(10);
  add('canopy', [mesh(deck.map(({ p, n, d }) => range(across + 1, i => {
    const t = 2 * i / across - 1, half = max(spread(d) - 1.2, .2);
    return p.clone().addScaledVector(fwd, t * half).addScaledVector(n, .5 + sag * t * t * smoothstep(spread(d), 0, 12));
  })), { loop: false, tile: [2, round(total / 17)] })]);
  return {
    cups: [color, .92, .36], steel: [chrome, 1, .12], frame: [frame, .05, .5], gaps: [jet, .1, .6], ports: ['#3a3c40', .5, .5, cloth(textures, 'perforated')],
    cushions: [fabric, 0, .9, { kind: 'knit', ...cloth(textures, 'weave', .0004) }], covers: [fabric, 0, .92, { kind: 'knit', side: DoubleSide, ...cloth(textures, 'knit', .0005) }],
    canopy: [fabric, 0, .9, { kind: 'knit', side: DoubleSide, ...cloth(textures, 'knit', .0007) }],
  };
}

// A padded band over the crown: a firm outer strap on a soft pad.
function strap({ span, fwd, add }, { from, width, pad, shell, sewn }) {
  const run = span(from), ease = k => smoothstep(min(k, run.length - 1 - k), 0, 5);
  add('band', ribbon(run, fwd, k => slab(lerp(width - 6, width, ease(k)), pad - 1.2, pad + shell, 1.6), [round(width / 4), round(run.length / 3.6)]));
  add('pad', ribbon(run.slice(3, -3), fwd, k => slab(width - 3.5, .2, pad + .4, pad / 2, 4), [round(width / 4), round(run.length / 3.6)]));
  if (sewn) for (const s of [1, -1]) add('stitching', stitches(run.slice(2, -2), fwd, s * (width / 2 - 2.6), pad + shell + .12));
}

// Squared cups in pebbled leather on brass, with a knurled brass knob.
function vintage(head) {
  const { cups, fwd, arm, add, count, color = '#7a4f31', studio, textures } = head;
  const spec = { outline: oval(37, 44, 4.6), opening: [22, 30, 3], thickness: 19, plush: .7,
    profile: [[0, 1], [3, 1.01], [12, 1.01], [17, .995], [20, .96], [21.8, .9], [22.6, .8], [22.9, .5], [23, .2], [23, 0]] };
  for (const cup of cups) {
    const { shell, pad, inside, body, cushion, dish, rim } = cupParts(cup, spec, count, 9), { side } = cup;
    add('leather', [body], side);
    add('trim', [rim], side);
    add('cushions', [cushion], side);
    add('covers', [dish], side);
    // A brass bead round the face and a sewn seam round the cushion.
    add('brass', [hoop(shell, .62, .55, count(72), 8)], side);
    add('stitching', range(count(60), i => {
      const turn = tau * (i + .2) / count(60), next = tau * (i + .8) / count(60);
      return pipe([pad(.16, turn), pad(.16, next)], .3, { sides: 4, steps: 1, ends: 'open' });
    }), side);
    // The hinge barrel on top of the cup, wound like a spring.
    const outward = cup.at(0, 0, 1).sub(cup.at(0, 0, 0)), forward = cup.at(1, 0, 0).sub(cup.at(0, 0, 0));
    const coil = range(studio ? 15 : 9, i => [[3.5, i], [3.5 + .55, i + .5]]).flat().map(([r, h]) => [r, -7 + 14 * h / (studio ? 15 : 9)]);
    add('brass', stand(lathe([[0, -7.6], [3.2, -7.6], [3.5, -7], ...coil, [3.5, 7], [3.2, 7.6], [0, 7.6]], count(20)), cup.at(0, 47, 12), forward, outward), side);
    if (side > 0) {
      // The control knob stands on the lower corner of the left face.
      const corner = perch(shell, .8, 4.05, inside);
      add('brass', stand(knob(4.2, 5.2, studio ? 40 : 20, .2), corner.origin.addScaledVector(corner.normal, -.4), corner.normal), side);
    }
  }
  // Twin brass rods slide in the ends of the band.
  for (const side of [1, -1]) for (const s of [1, -1]) {
    const rod = arm(side, 2, 50).map(({ p, n }) => p.clone().addScaledVector(fwd, 5 * s).addScaledVector(n, 3.4));
    if (rod.length > 1) add('brass', pipe(rod, 1.15, { sides: count(8), steps: count(12) }));
  }
  for (const side of [1, -1]) {
    // A brass ferrule closes each end of the band.
    const end = arm(side, 34, 44);
    if (end.length > 1) add('brass', ribbon(end, fwd, () => slab(24, 0, 7.6, 2)));
  }
  strap(head, { from: 40, width: 27, pad: 3.6, shell: 3.2, sewn: true });
    return {
    leather: [color, 0, .72, { kind: 'leather', ...cloth(textures, 'pebbled', .0003) }], band: [color, 0, .72, { kind: 'leather', ...cloth(textures, 'pebbled', .0003) }],
    trim: ['#1a1a1c', .1, .5], brass: [brass, 1, .26], stitching: ['#d9c9a4', 0, .8],
    cushions: ['#1c1a19', 0, .5, { kind: 'leather', ...cloth(textures, 'grain', .0002) }],
    pad: ['#1c1a19', 0, .55, { kind: 'leather', ...cloth(textures, 'grain', .0002) }],
    covers: ['#232120', 0, .9, { kind: 'knit', side: DoubleSide, ...cloth(textures, 'knit', .0005) }],
  };
}

// Plastic cups on a fork: oval travel cups with plush cushions, or plain
// round commuter cups on a notched slider.
function plastic(travel) {
  return head => {
    const { cups, fwd, arm, add, count, color = travel ? '#1d1e21' : '#3c3e43', textures } = head;
    const size = travel ? [35, 45] : [40, 40];
    const spec = travel
      ? { outline: oval(...size, 2.35), opening: [21, 31, 2.2], thickness: 24, plush: 1.5,
        profile: [[0, .97], [3, 1], [10, 1.01], [17, .99], [22, .93], [26, .82], [29, .64], [30.6, .42], [31.3, .2], [31.5, 0]] }
      : { outline: oval(...size, 2), opening: [22, 27, 2], thickness: 18, plush: 1,
        profile: [[0, .98], [2, 1], [13, 1], [16.5, .97], [18.3, .9], [19, .8], [19.2, .5], [19.2, .2], [19.2, 0]] };
    const pale = light(color), soft = pale ? '#d6d3ca' : '#151517', swing = travel ? [6.4, 2.6] : [9, 3.2], low = travel ? 6 : 0;
    for (const cup of cups) {
      const { shell, pad, inside, body, cushion, dish, rim } = cupParts(cup, spec, count, 8), { side } = cup;
      add('cups', [body, rim], side);
      add('cushions', [cushion], side);
      add('covers', [dish], side);
      const { yoke, pins } = fork(cup, size, travel ? 9 : 7, low, swing, count);
      add('yokes', [yoke, pins], side);
      // The line where the cap of the cup is let into its body.
      add('seams', [hoop(shell, travel ? .34 : .5, .2, count(72))], side);
      const hole = { lift: .05, sides: count(12) };
      if (travel) {
        // Microphone slots, a power slide and the charging port on the right.
        add('ports', [[.42, .9], [.42, 2.3], [.42, 5.2]].map(([s, turn]) => decal(shell, [s, turn], [.012, .12], inside, hole)), side);
        if (side < 0) {
          const slide = perch(shell, .3, 3.5, inside);
          add('yokes', stand(lathe([[1.5, -.3], [1.5, .7], [1.1, .95], [0, 1]], count(16)).map(shape => shape.scale(1, 2.6, 1)), slide.origin, slide.normal,
            cup.at(0, 0, 1).sub(cup.at(0, 0, 0))), side);
          add('ports', [decal(shell, [.3, 3 * PI / 2 - .2], [.02, .09], inside, { lift: .05, sides: count(12) })], side);
        }
      } else if (side < 0) {
        // Three buttons in a row on the rim of the right cup.
        for (const turn of [3.6, 3.9, 4.2]) {
          const button = perch(shell, .3, turn, inside);
          add('yokes', stand(lathe([[1.9, -.3], [1.9, .6], [1.5, .85], [0, .9]], count(16)), button.origin, button.normal), side);
        }
        add('ports', [decal(shell, [.3, 3 * PI / 2 + .3], [.03, .06], inside, { lift: .05, sides: count(12) })], side);
      }
    }
    // The slider leaves each end of the band and carries the fork. On the
    // commuter pair its notches show.
    for (const side of [1, -1]) {
      const run = arm(side, 0, 50), block = arm(side, 0, 11);
      if (run.length < 2) continue;
      add('yokes', ribbon(block, fwd, () => slab(travel ? 13 : 15, -1, travel ? 5.4 : 6, 2)));
      // The steel pin on which the travel cup folds in.
      if (travel) add('slider', stand(lathe([[0, -6.9], [1.3, -6.9], [1.6, -6.6], null, [1.6, -6.6], [1.6, 6.6], null, [1.6, 6.6], [1.3, 6.9], [0, 6.9]], count(14)),
        block[1].p.clone().addScaledVector(block[1].n, 2.2), fwd, block[1].n));
      add(travel ? 'slider' : 'yokes', ribbon(run, fwd, () => slab(travel ? 9 : 12, 1.6, 3.9, .9, 2)));
      // The notches that the band clicks over, cut across the slider.
      if (!travel) for (let k = 5; k + 1 < run.length && run[k].p.distanceTo(run[0].p) < 30; k++) {
        const cut = [0, .38].map(t => ({ p: run[k].p.clone().lerp(run[k + 1].p, t), n: run[k].n }));
        add('seams', ribbon(cut, fwd, () => slab(7.5, 3.8, 3.97, .05, 1)));
      }
    }
    if (travel) {
      strap(head, { from: 34, width: 30, pad: 5.2, shell: 2.6 });
    } else {
      strap(head, { from: 30, width: 26, pad: 2.6, shell: 3.4 });
    }
    return {
      cups: [color, .02, travel ? .7 : .62], yokes: [color, .02, travel ? .55 : .62], band: [color, .02, travel ? .7 : .62],
      slider: [chrome, 1, .3], seams: [pale ? '#9c9a93' : '#0c0c0e', .05, .6], ports: ['#34363a', .4, .5, cloth(textures, 'perforated')],
      cushions: [soft, 0, .48, { kind: 'leather', ...cloth(textures, 'grain', .00025) }],
      pad: [soft, 0, .5, { kind: 'leather', ...cloth(textures, 'grain', .00025) }],
      covers: [pale ? '#bdbab2' : '#222225', 0, .9, { kind: 'knit', side: DoubleSide, ...cloth(textures, 'knit', .0005) }],
    };
  };
}

// Shared with the ear-mounted hearing devices, in millimetres before mirroring.
export { cloth, decal, hoop, lathe, mirrored, pipe, relief, sampled, skinOnly, spline, stand, tiers };

export const parts = {
  earbuds_stem: bud('earbuds_stem', stemBud(false)),
  earbuds_pro: bud('earbuds_pro', stemBud(true)),
  earbuds_pebble: bud('earbuds_pebble', pebbleBud),
  headphones_aluminum: headphones('headphones_aluminum', { cup: [40, 48], thickness: 21, mount: [-12, 15], reach: 20 }, aluminium),
  headphones_vintage: headphones('headphones_vintage', { cup: [37, 44], thickness: 19, mount: [3, 12], reach: 14, gap: 1.8 }, vintage),
  headphones_travel: headphones('headphones_travel', { cup: [35, 45], thickness: 24, mount: [6, 9], reach: 15, gap: 1.9 }, plastic(true)),
  headphones_everyday: headphones('headphones_everyday', { cup: [40, 40], thickness: 18, mount: [6.5, 7], reach: 13 }, plastic(false)),
};

// An ear macro from in front and from behind, then both buds on the sitter.
const listed = (id, label, family, shots) => ({ id, label, group: 'audio', family, shot: shots[0], shots });
const buds = (id, label, family, hair, options) => listed(id, label, family, [
  { at: 'ear_l', offset: [0, .02, -.004], az: 62, el: 4, height: .085, hair, options },
  { at: 'ear_l', offset: [0, .02, -.004], az: 122, el: 6, height: .085, hair, options },
  { at: 'eyes', offset: [0, -.035, -.04], az: 48, el: 2, height: .36, hair, options, wear: [{ id, socket: 'ear_r', ...options }] },
]);
// Three-quarter front, the cup and its arm from the side, the band on the hair.
const pair = (id, label, family, hair, options, cup = { at: 'ear_l', offset: [0, .05, 0], az: 92, el: 2, height: .3 }) => listed(id, label, family, [
  { at: 'eyes', offset: [0, -.01, -.05], az: 38, el: 3, height: .4, hair, options },
  { ...cup, hair, options },
  { at: 'eyes', offset: [0, 0, -.08], az: 160, el: 8, height: .4, hair, options },
]);
export const catalog = [
  buds('earbuds_stem', 'Open-fit stem earbuds', 'male', { id: 'short', color: '#2c211c' }),
  buds('earbuds_pro', 'Silicone-tip stem earbuds', 'female', { id: 'bun', color: '#4a3024' }),
  buds('earbuds_pebble', 'Pebble earbuds', 'male', { id: 'short', color: '#3a2a20' }, { color: '#a9b5a0' }),
  // The dial and the button sit on top of the right cup.
  pair('headphones_aluminum', 'Aluminium over-ear headphones', 'female', { id: 'bob', color: '#3a2620' }, undefined,
    { at: 'ear_r', offset: [0, .055, 0], az: -68, el: 24, height: .24 }),
  pair('headphones_vintage', 'Leather and brass headphones', 'male', { id: 'short', color: '#2a1d18' }),
  pair('headphones_travel', 'Noise-cancelling travel headphones', 'female', { id: 'bob', color: '#6a4a30' }),
  pair('headphones_everyday', 'Everyday over-ear headphones', 'male', { id: 'short', color: '#40302a' }),
];
