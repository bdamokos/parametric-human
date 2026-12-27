// An arm sling: a cloth envelope from behind the elbow to the knuckles, on a
// strap over the opposite shoulder. The cloth is a flat pattern that settles
// round the posed arm, held up by its two rings, so the folds come from the
// weight and the shape of whoever wears it. Everything is in metres in the space
// of the figure's root, apart from hardware, which is in millimetres.
import {
  BufferAttribute, BufferGeometry, CylinderGeometry, DataTexture, LinearFilter, LinearMipmapLinearFilter, Color, Matrix4, MeshStandardMaterial,
  Quaternion, RepeatWrapping, Uint16BufferAttribute, Vector3,
} from 'three';
import { bindGarment } from '../garment.mjs';
import { worldPoint } from '../math.mjs';
import { generator } from '../strands.mjs';
import { columns, contour, cord, crestOf, frameAt, layer, lay, outline, ribbon, seat, surface, trace, wearer } from './carry.mjs';
import { point, tau } from './kit.mjs';

const { abs, ceil, exp, floor, hypot, max, min, round, sin, sqrt, PI } = Math;
const clamp = (x, low, high) => min(high, max(low, x)), mix = (a, b, t) => a + t * (b - a), smooth = x => { const t = clamp(x, 0, 1); return t * t * (3 - 2 * t); };
const colors = { navy: '#25345a', black: '#1b1c1f', white: '#e9e8e3', grey: '#83878c' };
const cloth = .0013, webbing = { half: .015, thick: .0017 }, padding = { half: .0245, thick: .0075 };
// The cloth keeps this far from the sleeve and from the clothes on the trunk.
const off = { arm: .0044, trunk: .0036 };

// ---- Cloth ------------------------------------------------------------------

const texels = 256, painted = {};
const swatches = {
  // Fine twill: slanted ribs of uneven yarns.
  twill: { tile: 14, bump: .8, roughness: .95, paint(random) {
    const yarns = 28, warp = Array.from({ length: yarns }, random), weft = Array.from({ length: yarns }, random);
    return (x, y) => {
      const u = x / texels * yarns, v = y / texels * yarns, i = floor(u), j = floor(v), over = (i + j) % 3 > 0;
      const across = sin(PI * (over ? u - i : v - j)), along = over ? warp[i] : weft[j];
      return (over ? .76 : .5) + .2 * across + .07 * along + .04 * random();
    };
  } },
  // A woven band: ribs across it. The binding has a line of stitches near its inner edge.
  webbing: { tile: 30, bump: .5, roughness: .85, paint(random) {
    return (x, y) => {
      const u = x / texels * 24, v = y / texels * 20, rib = abs(sin(PI * v)), warp = abs(sin(PI * (u + .5 * (floor(v) % 2))));
      return .66 + .2 * rib * (.55 + .45 * warp) + .06 * random();
    };
  } },
  binding: { tile: 9, bump: .4, roughness: .9, paint(random) {
    return (x, y) => {
      const u = x / texels * 9, v = y / texels, rib = abs(sin(PI * v * 14)), stitch = abs(u - 7.6) < .32 && (3 * v) % 1 < .72;
      const dip = max(0, 1 - abs(u - 7.6) / 1.1);
      return stitch ? .98 : .78 + .1 * rib - .22 * dip + .05 * random();
    };
  } },
};
function swatch(name) {
  if (!painted[name]) {
    const pixels = painted[name] = new Uint8Array(texels * texels * 4), shade = swatches[name].paint(generator('sling ' + name));
    for (let y = 0; y < texels; y++) for (let x = 0; x < texels; x++) {
      const k = 4 * (x + y * texels);
      pixels.fill(round(255 * clamp(shade(x, y), 0, 1)), k, k + 3);
      pixels[k + 3] = 255;
    }
  }
  const map = new DataTexture(painted[name], texels, texels);
  map.name = 'Sling_' + name;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.anisotropy = 8;
  map.generateMipmaps = map.needsUpdate = true;
  return map;
}

// ---- What the cloth lies on -------------------------------------------------

const limb = /^(upperarm|lowerarm|hand|thumb|index|middle|ring|pinky)/;

// Points on the skin and sleeve of one arm, with the points between the
// corners of large triangles, and on whatever else is worn there, such as a cast.
function armPoints(figure, body, s, own) {
  const names = figure.skeleton.bones.map(({ name }) => limb.test(name) && name.endsWith('_' + s)), list = [];
  for (const { points, joints, weights, triangles, corners } of body.layers) {
    const on = i => [0, 1, 2, 3].reduce((sum, j) => sum + (names[joints[4 * i + j]] ? weights[4 * i + j] : 0), 0) > .5;
    const flags = new Map(), mine = i => flags.get(i) ?? flags.set(i, on(i)).get(i);
    for (let k = 0; k < corners; k += 3) {
      const ids = [triangles[k], triangles[k + 1], triangles[k + 2]];
      // The seam to the trunk counts for the arm too. The chart of the trunk leaves it out.
      if (!ids.some(mine)) continue;
      const [a, b, c] = ids.map(i => [points[3 * i], points[3 * i + 1], points[3 * i + 2]]);
      list.push(...a, ...[0, 1, 2].map(i => (a[i] + b[i]) / 2), ...[0, 1, 2].map(i => (b[i] + c[i]) / 2), ...[0, 1, 2].map(i => (a[i] + c[i]) / 2));
    }
  }
  const p = point(), inverse = figure.root.matrixWorld.clone().invert(), at = (mesh, i) => mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse).toArray();
  // A coarse sleeve stands out further in places, and the cloth stays as it is
  // when the level changes.
  for (const mesh of figure.lod[1] ?? []) {
    if (figure.lod[0].includes(mesh) || !mesh.isSkinnedMesh || !mesh.material.name?.startsWith('Garment_')) continue;
    const { index, attributes: { skinIndex, skinWeight } } = mesh.geometry, spots = new Map();
    const mine = i => [0, 1, 2, 3].reduce((sum, j) => sum + (names[skinIndex.getComponent(i, j)] ? skinWeight.getComponent(i, j) : 0), 0) > .5;
    const spot = i => spots.get(i) ?? spots.set(i, at(mesh, i)).get(i);
    mesh.updateWorldMatrix(true, false);
    for (let k = 0; k < index.count; k += 3) {
      const ids = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (!ids.some(mine)) continue;
      const [a, b, c] = ids.map(spot);
      list.push(...a, ...[0, 1, 2].map(i => (a[i] + b[i]) / 2), ...[0, 1, 2].map(i => (b[i] + c[i]) / 2), ...[0, 1, 2].map(i => (a[i] + c[i]) / 2));
    }
  }
  for (const mesh of figure.lod[0]) {
    if (own.has(mesh) || !mesh.material.name?.startsWith('Accessory_')) continue;
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    if (mesh.isSkinnedMesh) {
      if (![0, 1, 2, 3].some(j => skinWeight.getComponent(0, j) > .4 && names[skinIndex.getComponent(0, j)])) continue;
    } else {
      let bone = mesh.parent;
      while (bone && !bone.isBone) bone = bone.parent;
      if (!bone || !names[figure.skeleton.bones.indexOf(bone)]) continue;
    }
    mesh.updateWorldMatrix(true, false);
    for (let i = 0; i < position.count; i++) list.push(...at(mesh, i));
  }
  return list;
}

// A limb as a tube with a table of radii along its axis and around it.
// `reach(p)` is the distance of a point from its surface, more or less.
const turns = 36, slice = .008;
function tube(points, origin, axis, x, y) {
  const spots = points.map(p => {
    const dx = p[0] - origin[0], dy = p[1] - origin[1], dz = p[2] - origin[2], q = [dx, dy, dz];
    const s = q[0] * axis[0] + q[1] * axis[1] + q[2] * axis[2], u = q[0] * x[0] + q[1] * x[1] + q[2] * x[2], w = q[0] * y[0] + q[1] * y[1] + q[2] * y[2];
    return [s, (Math.atan2(w, u) / tau + 1) % 1 * turns, hypot(u, w)];
  });
  if (!spots.length) spots.push([0, 0, .02], [.1, 0, .02]);
  const first = spots.reduce((a, [s]) => min(a, s), Infinity), rows = max(2, ceil((spots.reduce((a, [s]) => max(a, s), -Infinity) - first) / slice) + 1);
  let table = new Float64Array(rows * turns);
  for (const [s, a, r] of spots) {
    const k = round((s - first) / slice) * turns + round(a) % turns;
    table[k] = max(table[k], r);
  }
  const at = (list, i, j) => list[clamp(i, 0, rows - 1) * turns + (j + turns) % turns];
  const each = value => { table = Float64Array.from(table, (_, k) => value(floor(k / turns), k % turns)); };
  // Close the gaps between the points, then round off what is left.
  for (let pass = 0; pass < 30 && table.includes(0); pass++) {
    const old = table;
    each((i, j) => {
      const here = at(old, i, j);
      if (here) return here;
      const near = [at(old, i, j - 1), at(old, i, j + 1), at(old, i - 1, j), at(old, i + 1, j)].filter(Boolean);
      return near.length ? near.reduce((a, b) => a + b, 0) / near.length : 0;
    });
  }
  let old = table;
  each((i, j) => max(at(old, i, j), .5 * (at(old, i, j - 1) + at(old, i, j + 1)), i && i < rows - 1 ? .5 * (at(old, i - 1, j) + at(old, i + 1, j)) : 0));
  const most = table;
  old = table;
  each((i, j) => max(at(most, i, j), .25 * at(old, i, j) * 2 + .125 * (at(old, i, j - 1) + at(old, i, j + 1) + at(old, i - 1, j) + at(old, i + 1, j))));
  return {
    first, last: first + (rows - 1) * slice, radius: (i, j) => at(table, i, j), rows,
    reach(px, py, pz) {
      const dx = px - origin[0], dy = py - origin[1], dz = pz - origin[2];
      const s = dx * axis[0] + dy * axis[1] + dz * axis[2], u = dx * x[0] + dy * x[1] + dz * x[2], w = dx * y[0] + dy * y[1] + dz * y[2];
      const row = (s - first) / slice, past = max(0, -row, row - rows + 1) * slice, v = clamp(row, 0, rows - 1.001), i = floor(v), t = v - i;
      const a = (Math.atan2(w, u) / tau + 1) % 1 * turns, j = floor(a), c = a - j, k = i * turns, l = j % turns, m = (j + 1) % turns;
      return hypot(u, w) - (table[k + l] * (1 - c) + table[k + m] * c) * (1 - t) - (table[k + turns + l] * (1 - c) + table[k + turns + m] * c) * t + past;
    },
  };
}

// The neck, with a collar if there is one, as a tube in the space of the root. It
// goes down to the top of the back, which lies too close to the pole of the
// chart of the trunk. In front and at the sides the chart does it alone.
function neckOf(body) {
  const base = body.joint('neck_01'), axis = body.joint('head').sub(base).normalize(), x = body.left.clone().addScaledVector(axis, -body.left.dot(axis)).normalize(), back = axis.clone().cross(x), list = [], p = point();
  for (const { points, parts, count } of body.layers) for (let k = 0; k < count; k++) if (parts[k] !== 1) {
    const s = p.fromArray(points, 3 * k).sub(base).dot(axis), r = sqrt(max(0, p.lengthSq() - s * s));
    if (s > -.08 && s < .16 && r < .13 && (s > 0 ? r < .11 : p.dot(back) > 1.1 * abs(p.dot(x)))) list.push([points[3 * k], points[3 * k + 1], points[3 * k + 2]]);
  }
  for (let s = -.08; s < 0; s += slice / 2) for (let j = 0; j < turns; j++) if (sin(tau * j / turns) < .72) {
    list.push(base.clone().addScaledVector(axis, s).addScaledVector(x, .002 * Math.cos(tau * j / turns)).addScaledVector(back, .002 * sin(tau * j / turns)).toArray());
  }
  return tube(list, base.toArray(), axis.toArray(), x.toArray(), back.toArray()).reach;
}

// A distance kept on a grid, in the frame of the arm, for quick look-ups.
const cell = .008;
function* grid(low, high, value) {
  const size = [0, 1, 2].map(k => ceil((high[k] - low[k]) / cell) + 1), [nx, ny, nz] = size, raw = new Float32Array(nx * ny * nz), data = new Float32Array(raw.length);
  for (let i = 0, k = 0; i < nx; i++) {
    if (i % 12 === 11) yield;
    for (let j = 0; j < ny; j++) for (let l = 0; l < nz; l++) raw[k++] = value(low[0] + i * cell, low[1] + j * cell, low[2] + l * cell);
  }
  // Where the value climbs faster than the distance, as at the tip of an elbow, scale it back.
  const step = [ny * nz, nz, 1];
  for (let i = 0, k = 0; i < nx; i++) for (let j = 0; j < ny; j++) for (let l = 0; l < nz; l++, k++) {
    let sum = 0;
    [i, j, l].forEach((x, a) => {
      const up = x < size[a] - 1 ? step[a] : 0, down = x ? step[a] : 0;
      sum += ((raw[k + up] - raw[k - down]) / cell / (up && down ? 2 : 1)) ** 2;
    });
    data[k] = raw[k] / max(1, sqrt(sum));
  }
  const g = [0, 0, 0];
  // The value at a point and its slope in `g`. Far outside there is nothing.
  return { slope: g, at(x, y, z) {
    const u = (x - low[0]) / cell, v = (y - low[1]) / cell, w = (z - low[2]) / cell, i = floor(u), j = floor(v), l = floor(w);
    if (i < 0 || j < 0 || l < 0 || i >= nx - 1 || j >= ny - 1 || l >= nz - 1) return 1;
    const a = u - i, b = v - j, c = w - l, k = (i * ny + j) * nz + l, n = ny * nz;
    const p = data[k] * (1 - c) + data[k + 1] * c, q = data[k + nz] * (1 - c) + data[k + nz + 1] * c;
    const r = data[k + n] * (1 - c) + data[k + n + 1] * c, s = data[k + n + nz] * (1 - c) + data[k + n + nz + 1] * c;
    const e = p * (1 - b) + q * b, f = r * (1 - b) + s * b;
    g[0] = f - e;
    g[1] = (q - p) * (1 - a) + (s - r) * a;
    g[2] = ((data[k + 1] - data[k]) * (1 - b) + (data[k + nz + 1] - data[k + nz]) * b) * (1 - a) + ((data[k + n + 1] - data[k + n]) * (1 - b) + (data[k + n + nz + 1] - data[k + n + nz]) * b) * a;
    return e * (1 - a) + f * a;
  } };
}

// ---- The envelope -----------------------------------------------------------

// The envelope is cut flat: `length` from the elbow to the hand, as deep as
// `depth` says at each share of it, folded at the bottom and sewn behind the
// elbow with a rounded corner. A row of the grid runs from the top of the
// front panel under the arm to the top of the back panel. `slant` lets the seam
// follow an upper arm that leans back from the elbow.
const corner = .07;
function pattern({ length, depth, slant }, n, m) {
  const spots = [];
  for (let i = 0; i <= n; i++) for (let j = 0; j <= 2 * m; j++) {
    const share = i / n, y = depth(share) * abs(j - m) / m, cut = slant * (1 - y / depth(0)) + (y < corner ? corner - sqrt(corner ** 2 - (corner - y) ** 2) : 0);
    spots.push([cut + (length - cut) * share, y]);
  }
  return spots;
}

// Let the cloth settle. `x` holds the points of an n by 2m grid, in the frame of
// the arm. Both panels share the seam behind the elbow.
function* settle(x, spots, n, m, { arm, trunk, pulls, down, rounds, seed, crisp = 0 }) {
  const w = 2 * m + 1, id = (i, j) => (i || j <= m ? i * w + j : 2 * m - j), links = [], rests = [], gives = [];
  const link = (a, b, p, q, give, share = 1) => {
    if (a === b) return;
    links.push(a, b);
    rests.push(share * hypot(spots[p][0] - spots[q][0], spots[p][1] - spots[q][1]));
    gives.push(give);
  };
  for (let i = 0; i <= n; i++) for (let j = 0; j < w; j++) {
    const k = i * w + j, a = id(i, j);
    if (j < 2 * m) link(a, id(i, j + 1), k, k + 1, 1);
    if (i < n) link(a, id(i + 1, j), k, k + w, 1);
    if (i < n && j < 2 * m) { link(a, id(i + 1, j + 1), k, k + w + 1, .35); link(id(i, j + 1), id(i + 1, j), k + 1, k + w, .35); }
    // Cloth resists a sharp bend a little.
    // Seams and bound edges resist it more.
    if (j < 2 * m - 1 && (j + 1 !== m)) link(a, id(i, j + 2), k, k + 2, i % n ? .06 : .6);
    if (i < n - 1) link(a, id(i + 2, j), k, k + 2 * w, j % (2 * m) ? .06 : .6);
  }
  const push = (solid, k, room, share) => {
    const d = room - solid.at(x[k], x[k + 1], x[k + 2]);
    if (d <= 0) return;
    const [a, b, c] = solid.slope, long = hypot(a, b, c) || 1, by = share * min(d, .02) / long;
    x[k] += a * by; x[k + 1] += b * by; x[k + 2] += c * by;
  };
  const count = links.length / 2, weave = generator('sling ' + seed);
  // The weave is never quite even, which is where folds begin.
  for (let k = 0; k < x.length; k++) x[k] += (weave() - .5) * .0016;
  for (let pass = 0; pass < rounds; pass++) {
    if (pass % 24 === 23) yield;
    const last = pass > rounds - 12;
    for (let k = 0; k < x.length; k += 3) { x[k] += down[0]; x[k + 1] += down[1]; x[k + 2] += down[2]; }
    for (const { spots: held, by } of pulls) for (const [a, share] of held) for (let c = 0; c < 3; c++) x[3 * a + c] += share * by[c];
    for (let e = pass % 2 ? count - 1 : 0, by = pass % 2 ? -1 : 1; e >= 0 && e < count; e += by) {
      const a = 3 * links[2 * e], b = 3 * links[2 * e + 1], dx = x[b] - x[a], dy = x[b + 1] - x[a + 1], dz = x[b + 2] - x[a + 2], far = sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
      const give = gives[e], t = .5 * give * (far - rests[e]) / far;
      x[a] += t * dx; x[a + 1] += t * dy; x[a + 2] += t * dz;
      x[b] -= t * dx; x[b + 1] -= t * dy; x[b + 2] -= t * dz;
    }
    for (const { together } of pulls) for (const [a, b] of together ?? []) for (let c = 0; c < 3; c++) {
      const middle = (x[3 * a + c] + x[3 * b + c]) / 2;
      x[3 * a + c] = mix(x[3 * a + c], middle, .5);
      x[3 * b + c] = mix(x[3 * b + c], middle, .5);
    }
    for (let i = 1; i <= n; i++) for (let j = 0; j < m; j++) {
      const a = 3 * (i * w + j) + 2, b = 3 * (i * w + 2 * m - j) + 2, d = .0026 * min(1, (m - j) / 2) - x[a] + x[b];
      if (d > 0) { x[a] += d / 2; x[b] -= d / 2; }
    }
    if (pass % 2 && !last) continue;
    for (let k = 0; k < x.length; k += 3) {
      push(trunk, k, off.trunk, 1);
      push(arm, k, off.arm, 1);
    }
  }
  if (crisp) {
    // A grid this coarse rounds the folds off. Give them back their height.
    let even = x.slice();
    for (let turn = 0; turn < 10; turn++) {
      const old = even;
      even = old.slice();
      for (let i = 1; i < n; i++) for (let j = 1; j < 2 * m; j++) for (let c = 0; c < 3; c++) {
        const k = 3 * (i * w + j) + c, before = i > 1 ? k - 3 * w : 3 * id(0, j) + c;
        even[k] = (old[before] + old[k + 3 * w] + old[k - 3] + old[k + 3]) / 4;
      }
    }
    for (let i = 1; i < n; i++) for (let j = 1; j < 2 * m; j++) {
      const share = crisp * min(1, min(i, n - i, j, 2 * m - j) / 6), k = 3 * (i * w + j);
      for (let c = 0; c < 3; c++) x[k + c] += share * (x[k + c] - even[k + c]);
      push(trunk, k, off.trunk, 1);
      push(arm, k, off.arm, 1);
    }
  }
  // Two layers and a seam allowance make the seam too stiff to crumple. It bridges
  // hollows and goes round the elbow in one curve, and takes the cloth beside it along.
  const was = x.slice(0, 3 * (m + 1));
  const ease = turns => { for (let turn = 0; turn < turns; turn++) for (let j = 1 + turn % 2; j < m; j += 2) for (let c = 0; c < 3; c++) x[3 * j + c] = mix(x[3 * j + c], (x[3 * j - 3 + c] + x[3 * j + 3 + c]) / 2, .6); };
  ease(3 * m);
  const span = m / 3;
  for (let round = 0; round < 4; round++) {
    // The point of the elbow lifts the seam on both sides of it too.
    const eased = x.slice(0, 3 * (m + 1));
    for (let j = 0; j <= m; j++) push(arm, 3 * j, off.arm, 1);
    const moved = eased.map((v, k) => x[k] - v);
    for (let j = 1; j < m; j++) {
      let best = 0;
      for (let k = 1; k < m; k++) {
        const share = max(0, 1 - ((j - k) / span) ** 2) ** 2, far = share * hypot(moved[3 * k], moved[3 * k + 1], moved[3 * k + 2]);
        if (far > best) { best = far; for (let c = 0; c < 3; c++) x[3 * j + c] = eased[3 * j + c] + share * moved[3 * k + c]; }
      }
    }
    ease(6);
  }
  for (let j = 0; j <= m; j++) push(arm, 3 * j, off.arm / 2, 1);
  const reach = n >> 3;
  for (let i = 1; i < reach; i++) for (let j = 0; j < w; j++) for (let c = 0; c < 3; c++) x[3 * (i * w + j) + c] += (1 - i / reach) ** 2 * (x[3 * min(j, 2 * m - j) + c] - was[3 * min(j, 2 * m - j) + c]);
  // The forearm and the upper arm end in edges behind the elbow. Cloth rounds them off.
  for (let turn = 0; turn < 16; turn++) for (let i = 1; i < reach; i++) for (let j = 1; j < 2 * m; j++) {
    const k = 3 * (i * w + j), back = i > 1 ? k - 3 * w : 3 * id(0, j), share = .6 * (1 - i / reach) * min(1, min(j, 2 * m - j) / 4, abs(j - m) / 12);
    for (let c = 0; c < 3; c++) x[k + c] = mix(x[k + c], (x[back + c] + x[k + 3 * w + c] + x[k - 3 + c] + x[k + 3 + c]) / 4, share);
    if (turn % 4 === 3) { push(trunk, k, off.trunk, 1); push(arm, k, off.arm, .5); }
  }
  for (let i = 1; i < reach; i++) for (let j = 0; j < w; j++) push(arm, 3 * (i * w + j), off.arm / 2, 1);
  if (crisp) tauten(x, spots, n, m, push, { arm, trunk, weave });
  for (let j = m + 1; j < w; j++) for (let c = 0; c < 3; c++) x[3 * j + c] = x[3 * (2 * m - j) + c];
}

// The weight of the arm draws the bottom of the envelope tight: the seam behind
// the elbow and the fold under the arm hang as one curve, and the folds of the
// panels die out on their way down to it and round the elbow.
function tauten(x, spots, n, m, push, { arm, trunk, weave }) {
  const w = 2 * m + 1, fade = (d, from, to) => 1 - smooth((d - from) / (to - from));
  const calm = spots.map(([along, y]) => max(fade(y, .012, .06), fade(hypot(along, y - .04), .08, .15)));
  const patch = n >> 3;
  // Long waves stay and short ones go.
  const even = (list, step, count, turns) => {
    for (let turn = 0; turn < turns; turn++) for (let k = 1 + turn % 2; k < count - 1; k += 2) for (let c = 0; c < 3; c++) {
      const i = list(k) + c;
      step[i] = (step[list(k - 1) + c] + step[i] * 2 + step[list(k + 1) + c]) / 4;
    }
  };
  const row = j => i => 3 * (i ? i * w + j : j <= m ? j : 2 * m - j), column = i => j => 3 * (i * w + j);
  const hem = k => k < m ? 3 * k : 3 * ((k - m) * w + m), long = m + n + 1;
  // Under tension the bottom edge never bends inwards. Bridge its hollows, and
  // let the cloth above follow.
  const bridge = () => {
    const old = x.slice(), kept = [];
    const turn = (a, b, c) => (x[hem(b)] - x[hem(a)]) * (x[hem(c) + 1] - x[hem(b) + 1]) - (x[hem(b) + 1] - x[hem(a) + 1]) * (x[hem(c)] - x[hem(b)]);
    for (let k = m >> 2; k < long; k++) {
      while (kept.length > 1 && turn(kept.at(-2), kept.at(-1), k) <= 0) kept.pop();
      kept.push(k);
    }
    for (let q = 1; q < kept.length; q++) for (let a = kept[q - 1], b = kept[q], k = a + 1; k < b; k++) for (let c = 0; c < 3; c++) x[hem(k) + c] = mix(old[hem(a) + c], old[hem(b) + c], (k - a) / (b - a));
    even(hem, x, long, 60);
    for (let i = 1; i <= n; i++) for (let j = 0; j < w; j++) if (j !== m) {
      const under = fade(spots[i * w + j][1], 0, .06), edge = 3 * min(j, 2 * m - j), beside = max(0, 1 - i / patch) ** 2 * (1 - under), p = 3 * (i * w + j), fold = 3 * (i * w + m);
      for (let c = 0; c < 3; c++) x[p + c] += under * (x[fold + c] - old[fold + c]) + beside * (x[edge + c] - old[edge + c]);
    }
  };
  for (let round = 0; round < 9; round++) {
    // The last rounds only make room.
    const flat = x.slice();
    if (round < 6) {
      even(hem, flat, long, round ? 40 : 160);
      for (let j = 1; j < 2 * m; j++) if (j !== m) even(row(j), flat, n + 1, round ? 40 : 160);
      for (let i = 1; i <= n; i++) {
        even(column(i), flat, m + 1, 6);
        even(j => 3 * (i * w + m + j), flat, m + 1, 6);
      }
      for (let k = 0; k < spots.length; k++) if (k >= w || k <= m) for (let c = 0; c < 3; c++) x[3 * k + c] = mix(x[3 * k + c], flat[3 * k + c], round ? calm[k] : max(calm[k], .75 * min(1, min(k % w, 2 * m - k % w) / 8)));
    }
    if (round === 6) bridge();
    // Where the arm needs the room, the cloth gives way over a wide patch.
    const held = x.slice(), most = new Float64Array(spots.length);
    for (let k = 0; k < spots.length; k++) if (k >= w || k <= m) { push(trunk, 3 * k, off.trunk, 1); push(arm, 3 * k, off.arm, 1); }
    const moved = x.map((v, k) => v - held[k]);
    x.set(held);
    for (let k = 0; k < spots.length; k++) {
      const far = hypot(moved[3 * k], moved[3 * k + 1], moved[3 * k + 2]), i = floor(k / w), j = k % w;
      if (far < .0001) continue;
      for (let p = -patch; p <= patch; p++) for (let q = -patch; q <= patch; q++) {
        const share = max(0, 1 - (p * p + q * q) / (patch * patch)) ** 2, r = abs(i + p), t = i + p < 0 || (!r && j + q > m) ? 2 * m - j - q : j + q, at = r * w + t;
        if (r > n || t < 0 || t > 2 * m || (!r && t > m) || share * far <= most[at]) continue;
        most[at] = share * far;
        for (let c = 0; c < 3; c++) x[3 * at + c] = held[3 * at + c] + share * moved[3 * k + c];
      }
    }
    // Neighbouring patches may pull in different ways, so even them out.
    const given = x.map((v, k) => v - held[k]);
    even(hem, given, long, 24);
    for (let j = 1; j < 2 * m; j++) if (j !== m) even(row(j), given, n + 1, 24);
    for (let i = 1; i <= n; i++) {
      even(column(i), given, m + 1, 12);
      even(j => 3 * (i * w + m + j), given, m + 1, 12);
    }
    for (let k = 0; k < x.length; k++) x[k] = held[k] + 1.1 * given[k];
  }
  // A few long folds run from the rings across the front panel, where it is pulled.
  const [reach, tall] = spots[n * w], back = spots[0], folds = [
    [[reach, tall], [.05, .62 * tall], .0034], [[reach, tall], [.03, .42 * tall], .0042], [[reach, tall], [.3 * reach, .3 * tall], .0032],
    [back, [.62 * reach, .5 * tall], .003], [back, [.42 * reach, .34 * tall], .0036],
  ].map(([[a, b], [c, d], high]) => ({ a, b, c: c + (weave() - .5) * .02, d: d + (weave() - .5) * .012, high: high * (.8 + .4 * weave()), bend: (weave() - .5) * .016 }));
  const lift = new Float64Array(x.length);
  for (let i = 1; i < n; i++) for (let j = 1; j < m; j++) {
    const k = i * w + j, [along, y] = spots[k], p = 3 * k;
    let up = 0;
    for (const { a, b, c, d, high, bend } of folds) {
      const long = hypot(c - a, d - b), u = [(c - a) / long, (d - b) / long], t = ((along - a) * u[0] + (y - b) * u[1]) / long;
      if (t <= 0 || t >= 1) continue;
      const wide = .005 + .007 * t, side = ((y - b) * u[0] - (along - a) * u[1] - bend * sin(PI * t)) / wide;
      up += high * smooth(t / .25) * smooth((1 - t) / .5) * (exp(-side * side) - .35 * exp(-(((side - 1.7) / 1.2) ** 2)));
    }
    up *= (1 - calm[k]) * min(1, j / 5);
    const e = [0, 1, 2].map(c => x[p + 3 * w + c] - x[p - (i > 1 ? 3 * w : 0) + c]), f = [0, 1, 2].map(c => x[p + 3 + c] - x[p - 3 + c]);
    const nx = e[1] * f[2] - e[2] * f[1], ny = e[2] * f[0] - e[0] * f[2], nz = e[0] * f[1] - e[1] * f[0], size = (nz < 0 ? -1 : 1) * (hypot(nx, ny, nz) || 1);
    lift[p] = up * nx / size; lift[p + 1] = up * ny / size; lift[p + 2] = up * nz / size;
  }
  for (let k = 0; k < x.length; k++) x[k] += lift[k];
  for (let k = 0; k < spots.length; k++) if (k >= w || k <= m) { push(trunk, 3 * k, off.trunk * (1 - calm[k] / 2), 1); push(arm, 3 * k, off.arm * (1 - calm[k] / 2), 1); }
}

// Twice as many points along and across.
function finer(x, n, m) {
  const w = 2 * m + 1, wide = 4 * m + 1, out = new Float64Array((2 * n + 1) * wide * 3);
  for (let i = 0; i <= 2 * n; i++) for (let j = 0; j < wide; j++) for (let c = 0; c < 3; c++) {
    const a = i >> 1, b = j >> 1, s = i & 1, t = j & 1, at = (p, q) => x[3 * (p * w + q) + c];
    out[3 * (i * wide + j) + c] = (at(a, b) + at(a + s, b) + at(a, b + t) + at(a + s, b + t)) / 4;
  }
  return out;
}

function* envelope(figure, body, map, side, own) {
  const s = side > 0 ? 'l' : 'r', [shoulder, elbow, wrist, knuckle] = ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_'].map(name => body.joint(name + s));
  // The frame of the arm: along the forearm, up, and out from the body.
  const a = knuckle.clone().sub(elbow).normalize(), u = body.up.clone().setY(body.up.y + 1).addScaledVector(body.front, .5);
  u.addScaledVector(a, -u.dot(a)).normalize();
  const n = u.clone().cross(a).multiplyScalar(side), b = shoulder.clone().sub(elbow).normalize();
  const local = v => [v.dot(a), v.dot(u), v.dot(n)], world = (x, y, z) => elbow.clone().addScaledVector(a, x).addScaledVector(u, y).addScaledVector(n, z);
  const upper = local(b), palm = wrist.distanceTo(knuckle), end = wrist.clone().sub(elbow).dot(a) + .8 * palm, flat = armPoints(figure, body, s, own), fore = [], high = [], d = point();
  for (let k = 0; k < flat.length; k += 3) {
    const p = local(d.fromArray(flat, k).sub(elbow)), up = p[0] * upper[0] + p[1] * upper[1] + p[2] * upper[2];
    if (p[0] > end + .03) continue;
    if (p[0] >= up || max(p[0], up) < .015) fore.push(p);
    if (up > p[0] || max(p[0], up) < .015) high.push(p);
  }
  yield;
  const side1 = abs(upper[2]) < .8 ? [0, 0, 1] : [0, 1, 0], x1 = d.fromArray(side1).addScaledVector(point(...upper), -side1[1] * upper[1] - side1[2] * upper[2]).normalize().toArray(), y1 = point(...upper).cross(point(...x1)).toArray();
  const lower = tube(fore, [0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]), above = tube(high, [0, 0, 0], upper, x1, y1);
  // Measure the cloth: from under the arm it goes round to the top and a hand's width more.
  const around = row => { let sum = 0; for (let j = 0; j < turns; j++) sum += lower.radius(row, j); return PI * sum / turns; };
  const rowAt = x => clamp(round((x - lower.first) / slice), 0, lower.rows - 1), most = (from, to) => { let r = 0; for (let i = rowAt(from); i <= rowAt(to); i++) r = max(r, around(i)); return r; };
  const size = wrist.distanceTo(elbow) / .25, elbowDepth = most(.01, .5 * end) + .04 * size, handDepth = max(.8 * elbowDepth, most(.6 * end, end) + .03 * size);
  const low = (from, to) => { let y = 0; for (const p of fore) if (p[0] > from && p[0] < to) y = min(y, p[1]); return y; };
  let start = min(lower.first, 0) - .006;
  const heel = start;
  for (const p of high) if (p[1] > 0 && p[1] < .9 * elbowDepth) start = min(start, p[0] - .006);
  start = max(start, heel - .09);
  const slant = heel - start, length = end - start + .008, depth = t => mix(elbowDepth, handDepth, t);
  let wide = 0;
  for (const p of fore) wide = max(wide, abs(p[2]));
  for (const p of high) if (p[1] < elbowDepth) wide = max(wide, abs(p[2]));
  wide = min(.2, wide + .005);
  const bottom = [low(-.05, .1), low(end - .1, end)];
  const box = [[start - .05, min(...bottom) - .06, -wide - .05], [end + .06, elbowDepth + .06, wide + .05]];
  const arm = yield* grid(...box, (x, y, z) => min(lower.reach(x, y, z), above.reach(x, y, z)));
  yield;
  const spot = [0, 0, 0], q = point(), trunk = yield* grid(...box, (x, y, z) => {
    q.copy(elbow).addScaledVector(a, x).addScaledVector(u, y).addScaledVector(n, z);
    map.locate(q, spot);
    return spot[2] - map.read(spot[0], spot[1]);
  });
  yield;
  // Where the strap pulls: over the chest to the far shoulder, and up behind the arm.
  const top = crestOf(body, side > 0 ? 'r' : 'l', .3), shoulderSpot = map.locate(top), crest = map.point(shoulderSpot[0], shoulderSpot[1]);
  const guide = (from, angle, share) => { const [, row] = map.locate(from); return map.point(angle, mix(row, shoulderSpot[1], share)); };
  const front = world(end - .01, depth(1) + bottom[1], 0), behind = world(start, elbowDepth + bottom[0], 0);
  const chest = crest.clone().addScaledVector(body.up, -.06).addScaledVector(body.front, .06);
  const pull = [chest.clone().sub(front).normalize(), shoulder.clone().lerp(elbow, .25).addScaledVector(body.front, -.09).sub(behind).normalize().addScaledVector(body.up, .35).normalize()];
  const down = local(point(0, -.00003, 0));
  // From a coarse cloth to a fine one.
  const cut = { length, depth, slant };
  let nn = 24, mm = 11, x = null;
  for (const rounds of [260, 130, 50]) {
    const spots = pattern(cut, nn, mm), w = 2 * mm + 1;
    if (!x) {
      x = new Float64Array(spots.length * 3);
      const bow = t => sqrt(1 - (1 - clamp(t, 0, 1)) ** 2);
      spots.forEach(([along, y], k) => {
        const sign = k % w < mm ? 1 : k % w > mm ? -1 : 0;
        x[3 * k] = start + along;
        x[3 * k + 1] = mix(...bottom, along / length) - .008 + y;
        x[3 * k + 2] = sign * wide * bow(y / wide) * bow(along / .05);
      });
    }
    // Webbing is sewn over the corners, so more than one point pulls.
    const near = (i, reach) => spots.flatMap(([along, y], k) => {
      if (floor(k / w) === 0 && k % w > mm) return [];
      const d = hypot(along - spots[i][0], y - spots[i][1]);
      return d < reach ? [[k, 1 - d / reach]] : [];
    });
    const share = .0011 * 24 / nn, tip = nn * w;
    const hold = (held, dir) => { const all = held.reduce((sum, [, t]) => sum + t, 0); return { spots: held.map(([k, t]) => [k, t / all * 6]), by: local(dir).map(c => c * share) }; };
    const upperEdge = near(tip, .03).filter(([k]) => k % w < mm);
    const pulls = [{ ...hold([...upperEdge, ...near(tip + 2 * mm, .03).filter(([k]) => k % w > mm)], pull[0]), together: upperEdge.map(([k]) => [k, floor(k / w) * w + 2 * mm - k % w]) },
      hold(near(0, .03), pull[1])];
    yield* settle(x, spots, nn, mm, { arm, trunk, pulls, down, rounds, seed: nn, crisp: rounds > 50 ? 0 : .5 });
    yield;
    if (rounds > 50) { x = finer(x, nn, mm); nn *= 2; mm *= 2; }
  }
  return { x, n: nn, m: mm, spots: pattern(cut, nn, mm), cut, world, axes: { a, u, n }, pull, crest, guide, above, lower, local, elbow };
}

// ---- Sewing -----------------------------------------------------------------

function mesh(positions, normals, uvs, index) {
  const g = new BufferGeometry();
  for (const [name, list, k] of [['position', positions, 3], ['normal', normals, 3], ['uv', uvs, 2]]) g.setAttribute(name, new BufferAttribute(Float32Array.from(list), k));
  return g.setIndex(index);
}

// Rows of { p, n, uv } as a sheet.
function sheet(rows, flip) {
  const w = rows[0].length, all = rows.flat(), index = [];
  for (let i = 1; i < rows.length; i++) for (let j = 1; j < w; j++) {
    const d = i * w + j, quad = [d - w - 1, d - w, d - 1, d - w, d, d - 1];
    index.push(...flip ? quad.toReversed() : quad);
  }
  return mesh(all.flatMap(({ p }) => p.toArray()), all.flatMap(({ n }) => n.toArray()), all.flatMap(({ uv }) => uv), index);
}

function sew(pouch, side) {
  const { x, n, m, spots, world, axes } = pouch, w = 2 * m + 1, zero = point();
  const P = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: w }, (_, j) => world(...x.subarray(3 * (i * w + j), 3 * (i * w + j) + 3))));
  // Each side of the seam keeps its own direction. The fold at the bottom is round.
  const N = P.map((row, i) => row.map((_, j) => {
    const along = P[min(n, i + 1)][j].clone().sub(P[max(0, i - 1)][j]), across = row[min(w - 1, j + 1)].clone().sub(row[max(0, j - 1)]);
    return along.cross(across).multiplyScalar(side).normalize();
  }));
  const middle = N[n >> 1][m >> 1], sign = middle.dot(axes.n) < 0 ? -1 : 1;
  if (sign < 0) for (const v of N.flat()) v.negate();
  const uv = (i, j) => { const [along, y] = spots[i * w + j]; return [along * 1000, (j < m ? y : -y) * 1000]; };
  const face = k => P.map((row, i) => row.map((p, j) => ({ p: p.clone().addScaledVector(N[i][j], k * cloth / 2), n: N[i][j].clone().multiplyScalar(k), uv: uv(i, j) })));
  const flip = (side > 0) === (sign > 0);
  const panels = [sheet(face(1), flip), sheet(face(-1), !flip)];
  // Tape folded over the three open edges.
  const rim = [];
  for (let i = 0; i <= n; i++) rim.push([i, 0, 0, 1]);
  for (let j = 1; j < 2 * m; j++) rim.push([n, j, -1, 0]);
  for (let i = n; i >= 0; i--) rim.push([i, 2 * m, 0, -1]);
  let run = 0;
  const pitch = [hypot(spots[w + m][0] - spots[m][0], 0), 0], stops = [0, 1, 2], tape = rim.map(([i, j, di, dj], k) => {
    if (k) run += P[i][j].distanceTo(P[rim[k - 1][0]][rim[k - 1][1]]);
    // Mitre the corners: both tapes end on the diagonal.
    const turn = !di ? min(1, (n - i) / 3) : min(1, min(j, 2 * m - j) / 3), step = !di ? P[i][j].distanceTo(P[i][j + 2 * dj]) / 2 : P[i][j].distanceTo(P[i + 2 * di][j]) / 2;
    const inner = t => {
      const far = t * .0085 / max(.002, step), other = (1 - turn) * far, fi = clamp(i + (di ? di * far : -other), 0, n), fj = clamp(j + (dj ? dj * far : (j < m ? 1 : -1) * other), 0, 2 * m);
      const i0 = min(n - 1, floor(fi)), j0 = min(2 * m - 1, floor(fj)), a = fi - i0, b = fj - j0, blend = grid => zero.clone().addScaledVector(grid[i0][j0], (1 - a) * (1 - b)).addScaledVector(grid[i0 + 1][j0], a * (1 - b)).addScaledVector(grid[i0][j0 + 1], (1 - a) * b).addScaledVector(grid[i0 + 1][j0 + 1], a * b);
      return [blend(P), blend(N).normalize()];
    };
    const rows = stops.map(t => inner(1 - t / 2)), [edge, up] = rows[2], out = edge.clone().sub(rows[0][0]);
    out.addScaledVector(up, -out.dot(up)).normalize();
    const lift = cloth / 2 + .0007, v = run * 1000, list = [];
    const add = (p, nn, across) => list.push({ p, n: nn.clone().normalize(), uv: [across, v] });
    add(rows[0][0].clone().addScaledVector(rows[0][1], cloth / 2 - .0002), up.clone().sub(out), 9);
    rows.forEach(([p, nn], r) => add(p.clone().addScaledVector(nn, lift), nn, 8.6 - 4 * r));
    add(edge.clone().addScaledVector(up, .7 * lift).addScaledVector(out, .0009), up.clone().add(out), .4);
    add(edge.clone().addScaledVector(out, .0013), out, 0);
    add(edge.clone().addScaledVector(up, -.7 * lift).addScaledVector(out, .0009), out.clone().sub(up), .4);
    rows.toReversed().forEach(([p, nn], r) => add(p.clone().addScaledVector(nn, -lift), nn.clone().negate(), .6 + 4 * r));
    add(rows[0][0].clone().addScaledVector(rows[0][1], .0002 - cloth / 2), up.clone().add(out).negate(), 9);
    return list;
  });
  const binding = sheet(tape, flip);
  // The seam behind the elbow stands up as a thin ridge.
  const ridge = cord(P[0].slice(0, m + 1).map(p => p.clone()), .0011, { sides: 6 });
  return { P, N, panels, binding, ridge, pitch };
}

// A point of a panel, `along` and `y` in the pattern. `face` is 1 in front.
function onPanel({ n, m, spots, cut }, { P, N }, along, y, face) {
  const w = 2 * m + 1, share = clamp(along / cut.length, 0, 1), fi = share * n, i = min(n - 1, floor(fi)), t = fi - i;
  const fj = clamp(m - face * y / cut.depth(share) * m, 0, w - 1), j = min(w - 2, floor(fj)), r = fj - j;
  const blend = grid => point(0, 0, 0).addScaledVector(grid[i][j], (1 - t) * (1 - r)).addScaledVector(grid[i + 1][j], t * (1 - r)).addScaledVector(grid[i][j + 1], (1 - t) * r).addScaledVector(grid[i + 1][j + 1], t * r);
  return { p: blend(P), n: blend(N).normalize() };
}

const ringShape = () => cord(outline(35, 19, 8.5, 2.5, 0, 6, 1).map(p => p.add(point(0, 19, 0))), 1.75, { closed: true, sides: 10 });

// Everything of the sling in the current pose, by material.
function* build(figure, body, side, own) {
  const map = contour(body);
  yield;
  const pouch = yield* envelope(figure, body, map, side, own);
  yield;
  const sewn = sew(pouch, side), { cut, axes, crest, guide, above, lower, local, elbow } = pouch;
  yield;
  const shapes = { cloth: [...sewn.panels, sewn.ridge], binding: [sewn.binding], strap: [], pad: [], metal: [], tip: [] };
  // Loops of webbing sewn over the two corners hold the rings.
  const inset = .012, ends = [[cut.length - inset, cut.depth(1) - inset], [inset, cut.depth(0) - inset]];
  const holds = ends.map(([along, y], k) => {
    const faces = [1, -1].map(f => onPanel(pouch, sewn, along, y, f)), base = faces[0].p.clone().lerp(faces[1].p, .5);
    return { along, y, faces, base, pull: pouch.pull[k].clone() };
  });
  // Lift a point off the clothes of the trunk.
  const at = [0, 0, 0], ray = point(), lift = (q, room) => {
    map.locate(q, at);
    const sink = map.read(at[0], at[1]) + room - at[2];
    return sink > 0 ? q.addScaledVector(map.ray(at[0], at[1], ray), sink) : q;
  };
  // And off the arm, which the strap runs up behind, and off the neck.
  const p = point(), step = .003, aside = (q, reach, room) => {
    const here = reach(q.x, q.y, q.z), sink = room - here;
    if (sink <= 0 || sink > .1) return q;
    p.set(reach(q.x + step, q.y, q.z) - here, reach(q.x, q.y + step, q.z) - here, reach(q.x, q.y, q.z + step) - here).divideScalar(step);
    return q.addScaledVector(p, sink / max(1, p.lengthSq()));
  };
  const nearArm = (x, y, z) => { const l = local(p.set(x, y, z).sub(elbow)); return min(above.reach(...l), lower.reach(...l)); }, neck = neckOf(body);
  const arm = (q, room = .0065) => aside(q, nearArm, room), clearOf = (q, room) => aside(arm(q, room), neck, room);
  const free = (q, room) => { for (let i = 0; i < 3; i++) lift(arm(q, room), room); return q; };
  const over = lift(clearOf(crest.clone(), .014), .003);
  // Behind, the strap is a taut string. Seen from the back it runs straight from
  // the shoulder to the ring; over the back it lies on the clothes, and where
  // they fall away it goes on along the tangent.
  const onTrunk = q => { map.locate(q, at); return at[2] < map.read(at[0], at[1]) + .0025 || neck(q.x, q.y, q.z) < .006; };
  const onArm = q => { const l = local(p.subVectors(q, elbow)); return min(above.reach(...l), lower.reach(...l)) < .0065; };
  // Heights over places in order, pulled tight over the highest of them.
  const tighten = (places, heights) => {
    const kept = [], line = [];
    heights.forEach((h, i) => {
      while (kept.length > 1) {
        const [a, b] = kept.slice(-2);
        if ((heights[b] - heights[a]) * (places[i] - places[a]) > (h - heights[a]) * (places[b] - places[a])) break;
        kept.pop();
      }
      kept.push(i);
    });
    for (let k = 1; k < kept.length; k++) for (let a = kept[k - 1], b = kept[k], i = a; i < b; i++) line.push(mix(heights[a], heights[b], (places[i] - places[a]) / (places[b] - places[a])));
    return [...line, heights.at(-1)];
  };
  let leaves = 0;
  const taut = (from, to, count = 90) => {
    const chord = to.clone().sub(from), long = chord.length(), beside = chord.divideScalar(long).clone().cross(body.front).normalize(), high = chord.clone().cross(beside).normalize(), q = point();
    if (high.dot(body.front) > 0) high.negate();
    const top = (inside, i, across) => {
      const set = h => q.copy(from).addScaledVector(chord, i / count * long).addScaledVector(beside, across * webbing.half).addScaledVector(high, h);
      let h = .24;
      while (h > -.02 && !inside(set(h))) h -= .006;
      if (h <= -.02) return -1;
      let clear = h + .006;
      for (let k = 0; k < 4; k++) { const half = (h + clear) / 2; if (inside(set(half))) h = half; else clear = half; }
      return clear;
    };
    const every = Array.from({ length: count + 1 }, (_, i) => i), inner = f => every.map(i => (i % count ? f(i) : 0));
    const trunk = inner(i => max(top(onTrunk, i, 0), (top(onTrunk, i, 1) + top(onTrunk, i, -1)) / 2)), sleeve = inner(i => (i < count / 2 ? -1 : max(...[-1, 0, 1].map(k => top(onArm, i, k)))));
    const line = tighten(every, every.map(i => max(trunk[i], sleeve[i])));
    // Webbing gives a little and settles into the shallow hollows of the back.
    leaves = max(1, ...every.filter(i => i < count && trunk[i] >= sleeve[i] && line[i] - trunk[i] < .001));
    for (let i = 1; i < leaves; i++) line[i] = min(line[i], max(trunk[i], 0));
    for (let turn = 0; turn < 30; turn++) for (let i = 1 + turn % 2; i < leaves; i += 2) line[i] = max((line[i - 1] + line[i + 1]) / 2, trunk[i] - .0008);
    return line.map((h, i) => from.clone().addScaledVector(chord, i / count * long).addScaledVector(high, h));
  };
  const ringOf = ({ base, pull }) => free(base.clone().addScaledVector(pull, .024), .009), startOf = hold => free(ringOf(hold).addScaledVector(hold.pull, .017), .008);
  let backPath;
  // The webbing on the corner points the way the strap pulls.
  for (let turn = 0; turn < 3; turn++) {
    backPath = taut(over, startOf(holds[1]));
    if (turn < 2) holds[1].pull.copy(backPath.at(-9)).sub(backPath.at(-1)).normalize();
  }
  yield;
  const starts = [startOf(holds[0]), backPath.at(-1)];
  const spot = map.locate(crest), far = (x, y) => abs((x - y + 1.5 * columns) % columns - columns / 2), [turned] = map.locate(starts[0]);
  const ahead = guide(starts[0], 0, far(turned, 0) / (far(turned, 0) + far(spot[0], 0) + 1e-6)), open = { ...map, ceiling: () => 9 };
  const chestPath = trace(map, [starts[0], ahead, over], { count: 40, guides: [1], fence: q => clearOf(q, .009), pull: 260 });
  const path = [...chestPath, ...backPath.slice(1)], bend = chestPath.length - 1;
  // One round bend over the shoulder.
  for (let pass = 0; pass < 14; pass++) {
    const old = path.map(q => q.clone());
    for (let i = bend - 9; i <= bend + 9; i++) lift(clearOf(path[i].lerp(old[i - 1].clone().add(old[i + 1]).multiplyScalar(.5), .6), .009), .0025);
  }
  yield;
  const strap = lay(open, path, { count: 110, start: axes.n, ...webbing, lift: .0025 });
  // The band turns towards the ring over all of its free length.
  const from = backPath[leaves], last = strap.length - 1, buckle = holds[1].faces[0].n;
  let away = last;
  for (let i = last; i > last / 2; i--) if (strap[i].p.distanceTo(from) < strap[away].p.distanceTo(from)) away = i;
  away = min(away, last - 8);
  const first = strap[away].out.clone();
  for (let i = away; i <= last; i++) {
    const f = strap[i];
    f.out.copy(first).lerp(buckle, .5 * smooth((i - away) / (last - away)));
    f.out.addScaledVector(f.along, -f.out.dot(f.along)).normalize();
    f.across.copy(f.along).cross(f.out);
  }
  // What the arm pushes aside goes over into the rest of the strap.
  const settled = (frames, halfOf, room, rounds = 4) => {
    const q = point(), was = point(), longest = list => list.reduce((a, b) => (b.lengthSq() > a.lengthSq() ? b : a));
    for (let turn = 0; turn < rounds; turn++) {
      const by = frames.map(f => {
        const from = f.p.clone(), to = f.p.clone();
        for (const k of [-1, 1, -.5, .5, 0]) {
          q.copy(to).addScaledVector(f.across, k * halfOf(f));
          was.copy(q);
          to.add(lift(clearOf(q, room), room - .001).sub(was));
        }
        return to.sub(from);
      });
      const wide = turn < rounds - 1 ? by.map((_, i) => longest(by.slice(max(0, i - 2), i + 3))) : by;
      frames.forEach((f, i) => { const near = wide.slice(max(0, i - 2), i + 3); near.forEach(d => f.p.addScaledVector(d, 1 / near.length)); });
    }
    return frames;
  };
  // Near the neck there is room for the wider pad.
  settled(strap, f => (f.p.distanceTo(crest) < .13 ? padding.half : f.half), .004);
  // Making room has bent the free length. Pull it straight again, outwards only.
  const loose = strap.slice(away - 10), start = loose[0].p.clone(), chord = loose.at(-1).p.clone().sub(start).normalize(), high = first.clone().addScaledVector(chord, -first.dot(chord)).normalize(), beside = chord.clone().cross(high);
  const [along, up, aslant] = [chord, high, beside].map(axis => loose.map(f => f.p.clone().sub(start).dot(axis))), tight = tighten(along, up);
  for (let turn = 0; turn < 20; turn++) for (let i = 1 + turn % 2; i < loose.length - 1; i += 2) aslant[i] = (aslant[i - 1] + aslant[i + 1]) / 2;
  loose.forEach((f, i) => f.p.copy(start).addScaledVector(chord, along[i]).addScaledVector(high, tight[i]).addScaledVector(beside, aslant[i]));
  loose.forEach((f, i) => {
    f.along.copy(loose[min(i + 1, loose.length - 1)].p).sub(loose[max(i - 1, 0)].p).normalize();
    f.out.addScaledVector(f.along, -f.out.dot(f.along)).normalize();
    f.across.copy(f.along).cross(f.out);
  });
  const long = strap.reduce((sum, f, i) => sum + (i ? f.p.distanceTo(strap[i - 1].p) : 0), 0);
  shapes.strap.push(ribbon(strap, 4));
  // The end comes back through the ring and closes on itself.
  const back = layer(strap, 0, .085 / long, 14);
  shapes.strap.push(ribbon(back, 4));
  shapes.tip.push(ribbon(layer(back, .8, 1.0, 6, { half: webbing.half + .0006, thick: .0009 }), 4));
  // A soft pad where the strap crosses the shoulder.
  let top = 0;
  strap.forEach((f, i) => { if (f.p.distanceTo(crest) < strap[top].p.distanceTo(crest)) top = i; });
  const middle = top / (strap.length - 1), half = .085 / long, { thick } = padding, line = Array.from({ length: 30 }, (_, i) => frameAt(strap, middle + half * (i / 14.5 - 1)).p);
  const pad = lay(open, line, { count: 30, half: padding.half, thick, lift: .0034, taper: t => 1 - .32 * max(0, abs(2 * t - 1) * 8 - 7) ** 2, thin: t => 1 - .55 * max(0, abs(2 * t - 1) * 8 - 7) ** 2 });
  shapes.pad.push(ribbon(pad, 6));
  yield;
  const place = (geometry, matrix) => geometry.applyMatrix4(matrix);
  holds.forEach(({ along, y, pull }, k) => {
    const frame = strap[k ? strap.length - 1 : 0], dir = (k ? frame.along.clone() : frame.along.clone().negate()), across = k ? frame.across.clone().negate() : frame.across, ring = free(frame.p.clone().addScaledVector(dir, .017), .008);
    const frameOf = { p: ring, across, along: dir.clone().negate(), out: frame.out };
    // All of the ring stays off the sleeve, not just its middle.
    for (let turn = 0; turn < 2; turn++) {
      const by = [-1, 0, 1].flatMap(x => [0, .019].map(y => ring.clone().addScaledVector(across, .0175 * x).addScaledVector(frameOf.along, y))).map(q => free(q.clone(), .0045).sub(q)).reduce((a, b) => (b.lengthSq() > a.lengthSq() ? b : a));
      ring.add(by);
    }
    shapes.metal.push(place(ringShape(), seat(frameOf)));
    const bar = r => new CylinderGeometry(r, r, 29.5, 12).rotateZ(tau / 4);
    shapes.strap.push(place(bar(2.7).translate(0, 0, 0), seat(frameOf)), place(bar(2.6).translate(0, 19, 0), seat(frameOf)));
    // The webbing lies on the outside of the cloth, against the pull, and closes
    // over the bar.
    const flow = [pull.dot(axes.a), pull.dot(axes.u)], size = hypot(...flow) || 1, [fx, fy] = flow.map(c => c / size), wide = [-1, -.5, 0, .5, 1], tall = .0016;
    const row = (deep, turn) => wide.map(t => onPanel(pouch, sewn, clamp(along - fx * deep - fy * turn * t * webbing.half, 0, cut.length), clamp(y - fy * deep + fx * turn * t * webbing.half, 0, cut.depth(clamp(along / cut.length, 0, 1))), 1));
    const turn = row(0, 1).at(-1).p.sub(row(0, 1)[0].p).dot(across) < 0 ? -1 : 1, loop = (list, high, low) => [...list.map(({ p, n }) => p.clone().addScaledVector(n, high)), ...list.toReversed().map(({ p, n }) => p.clone().addScaledVector(n, low))];
    const rows = [.032, .0318, .027, .022, .017, .012, .007, .002].map((deep, i) => loop(row(deep, turn), i ? cloth / 2 + tall : 0, 0)), last = rows.at(-1), bulge = .0032;
    const bar1 = loop(wide.map(t => ({ p: ring.clone().addScaledVector(across, t * webbing.half * .97), n: frame.out })), bulge, -bulge);
    for (let i = 1; i <= 6; i++) rows.push(last.map((q, j) => { const t = i / 6; return free(q.clone().lerp(bar1[j], t * t * (3 - 2 * t)), .0045); }));
    const g = surface(rows, { uv: (q, i, j) => [(j < 5 ? j : 9 - j) * 7.5, i * 5] });
    for (let i = 0; i < g.attributes.uv.array.length; i++) g.attributes.uv.array[i] /= 1000;
    shapes.strap.push(g);
  });
  return shapes;
}

// ---- Part -------------------------------------------------------------------

const sideOf = (side, socket) => {
  const found = { l: 1, left: 1, r: -1, right: -1 }[side ?? (socket.endsWith('_r') ? 'r' : 'l')];
  if (!found) throw new RangeError('Expected side l or r');
  return found;
};
const tiles = { cloth: 'twill', binding: 'binding', strap: 'webbing', pad: 'twill', tip: 'twill' };

const sling = {
  sockets: ['chest'], options: ['color', 'side', 'style'],
  * install({ figure, socket, options, own }) {
    const side = sideOf(options.side, socket), s = side > 0 ? 'l' : 'r';
    if ((options.style ?? 'pouch') !== 'pouch') throw new RangeError('Unknown style ' + options.style + '. Expected pouch');
    const color = new Color(colors[options.color] ?? options.color ?? colors.navy), { skeleton, bones } = figure;
    const body = yield* wearer(figure), chest = skeleton.bones.indexOf(bones.spine_03), rich = figure.atLeast('trim', 'fitted'), light = color.getHSL({}).l;
    const shade = k => color.clone().multiplyScalar(k), looks = {
      cloth: { color, roughness: .95 }, binding: { color: shade(light > .5 ? .6 : .42), roughness: .9 }, strap: { color: shade(light > .5 ? .8 : .72), roughness: .85 },
      pad: { color: shade(.85), roughness: 1 }, tip: { color: shade(.55), roughness: 1 }, metal: { color: '#a9acaf', metalness: .95, roughness: .3 },
    };
    const mine = new Set(), parts = [], names = ['upperarm_' + s, 'lowerarm_' + s, 'hand_' + s, 'middle_01_' + s, 'spine_01', 'spine_02', 'neck_01', 'clavicle_l', 'clavicle_r'];
    // Where the joints that shape the sling are against the chest.
    const stance = () => {
      const back = bones.spine_03.getWorldQuaternion(new Quaternion()).invert();
      return names.map(name => ({ p: bones.spine_03.worldToLocal(worldPoint(bones[name])), q: back.clone().multiply(bones[name].getWorldQuaternion(new Quaternion())) }));
    };
    let last = null;
    const moved = now => !last || now.some(({ p, q }, i) => p.distanceTo(last[i].p) > .002 || q.angleTo(last[i].q) > .0087);
    function* fit() {
      body.pose();
      yield;
      last = stance();
      const shapes = yield* build(figure, body, side, mine), back = body.palette[chest].clone().invert(), turn = new Matrix4().extractRotation(back), v = point();
      yield;
      for (const [name, list] of Object.entries(shapes)) {
        let part = parts.find(part => part.name === name);
        if (!part) parts.push(part = make(name, list));
        const { position, normal } = part.geometry.attributes;
        let i = 0;
        for (const { attributes } of list) for (let k = 0; k < attributes.position.count; k++, i++) {
          position.setXYZ(i, ...v.fromBufferAttribute(attributes.position, k).applyMatrix4(back));
          normal.setXYZ(i, ...v.fromBufferAttribute(attributes.normal, k).applyMatrix4(turn).normalize());
        }
        position.needsUpdate = normal.needsUpdate = true;
      }
    }
    function make(name, list) {
      const count = list.reduce((sum, g) => sum + g.attributes.position.count, 0), index = [], uvs = [], look = swatches[tiles[name]];
      let base = 0;
      for (const { index: ids, attributes } of list) {
        for (const i of ids.array) index.push(base + i);
        // Ribbons are measured in metres, the panels in millimetres.
        const scale = (name === 'cloth' || name === 'binding' ? 1 : 1000) / (look?.tile ?? 30);
        for (const c of attributes.uv.array) uvs.push(c * scale);
        base += attributes.position.count;
      }
      const geometry = own(new BufferGeometry()), weights = new Float32Array(4 * count), joints = new Uint16Array(4 * count);
      for (let i = 0; i < count; i++) { weights[4 * i] = 1; joints[4 * i] = chest; }
      geometry.setAttribute('position', new BufferAttribute(new Float32Array(3 * count), 3));
      geometry.setAttribute('normal', new BufferAttribute(new Float32Array(3 * count), 3));
      geometry.setAttribute('uv', new BufferAttribute(Float32Array.from(uvs), 2));
      geometry.setAttribute('skinIndex', new Uint16BufferAttribute(joints, 4));
      geometry.setAttribute('skinWeight', new BufferAttribute(weights, 4));
      geometry.setIndex(index);
      const map = look && rich ? own(swatch(tiles[name])) : null;
      const material = own(new MeshStandardMaterial({ name: 'Accessory_arm_sling_' + name, metalness: 0, map, bumpMap: map, bumpScale: look?.bump ?? 1, ...looks[name] }));
      if (name !== 'metal') material.userData.finish = 'fabric';
      const mesh = bindGarment(figure, geometry, material);
      mesh.name = material.name + '_' + socket;
      mesh.userData.contact = false;
      mine.add(mesh);
      return { name, geometry };
    }
    yield;
    yield* fit();
    // Fitted where clothes settle but once as well: without the arm it is a bag.
    return { * afterPose() {
      figure.root.updateMatrixWorld(true);
      if (moved(stance())) yield* fit();
    } };
  },
};

export const parts = { arm_sling: sling };
export const catalog = [{ id: 'arm_sling', label: 'Arm sling', group: 'medical', family: 'female',
  shot: { at: 'chest', offset: [0, -.12, 0], az: 24, el: 4, height: .78, outfit: 'long' },
  shots: [{ at: 'chest', offset: [0, -.12, 0], az: 24, el: 4, height: .78, outfit: 'long' }] }];
