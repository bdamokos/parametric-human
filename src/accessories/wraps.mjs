// Scarves, a belt and pins: everything here lies on top of the clothes. Soft
// parts are skinned with the body, hardware is rigid on its socket.
import {
  BufferGeometry, Color, DataTexture, Float32BufferAttribute, LinearFilter, LinearMipmapLinearFilter, MathUtils,
  MeshStandardMaterial, RepeatWrapping, SkinnedMesh, SphereGeometry, SRGBColorSpace, TorusGeometry, Uint16BufferAttribute, Vector3,
} from 'three';
import { contract } from '../contract.mjs';
import { fittedPositions, transferSkin } from '../garment.mjs';
import { motionPanel } from '../shared/cloth.mjs';
import { WORKWEAR, WRAP, isCloth, isSkin, isWorkwear, wear } from '../shared/worn.mjs';
import { generator } from '../strands.mjs';
import { dressedSurfaces, gold, outermost, part, point, silver, tau, tube } from './kit.mjs';

const { clamp, lerp, smoothstep } = MathUtils, { abs, cos, max, min, PI, sin, sign, sqrt } = Math;
const power = (v, p) => sign(v) * abs(v) ** p;
const skin = contract.asset.materials.skin;
const mod = (i, n) => ((i % n) + n) % n;

// --- Textures -------------------------------------------------------------

// `shade(u, v)` returns sRGB bytes for a tile that repeats in both directions.
export function tile(name, size, shade) {
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const value = shade((x + .5) / size, (y + .5) / size), at = 4 * (y * size + x);
    for (let k = 0; k < 3; k++) pixels[at + k] = clamp(value[k] ?? value, 0, 255);
    pixels[at + 3] = 255;
  }
  const map = new DataTexture(pixels, size, size);
  map.name = name;
  map.colorSpace = SRGBColorSpace;
  map.wrapS = map.wrapT = RepeatWrapping;
  map.magFilter = LinearFilter;
  map.minFilter = LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = 8;
  map.needsUpdate = true;
  return map;
}

// Smooth noise on a lattice that closes at the edges of the tile.
function speckle(seed, cells) {
  const random = generator(seed), values = Array.from({ length: cells * cells }, random);
  const at = (x, y) => values[mod(y, cells) * cells + mod(x, cells)];
  return (u, v) => {
    const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y);
    const s = smoothstep(x - i, 0, 1), t = smoothstep(y - j, 0, 1);
    return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t);
  };
}

// Four ribs across and eight stitches along. Each rib is a column of V-shaped
// stitches between two recessed purl columns. The yarn is two plies twisted
// together, spun from fibres that run along it, and no two loops are equal.
const ribs = 4, stitches = 8;
function knitTile() {
  const yarn = speckle(71, 128), heather = speckle(19, 9), uneven = speckle(37, 16), fluff = speckle(53, 44);
  return tile('Rib knit', 512, (u, v) => {
    const x = mod(u * ribs, 1) - .5 + .05 * (uneven(v, u) - .5), arm = abs(x) / .39;
    const row = mod(v * stitches + .66 * arm + .16 * (uneven(u, v) - .5), 1) - .5;
    const ply = abs(cos(PI * (1.5 * row + 2.6 * arm))), fibre = yarn(mod(u + .04 * row, 1), v) - .5;
    const loop = sqrt(max(0, 1 - (row / .53) ** 2)) * (1 - smoothstep(arm, .84, 1.2)) * smoothstep(arm, -.2, .16);
    const purl = smoothstep(arm, 1, 1.22) * (.34 + .2 * cos(tau * 2 * (v * stitches + .1 * uneven(u, v))));
    const height = max(loop * (.76 + .24 * ply), purl);
    return 128 + 96 * height + 34 * fibre + 18 * (fluff(u, v) - .5) + 22 * (heather(u, v) - .5);
  });
}

// Loose yarn: three plies twisted around each other.
function yarnTile() {
  const fibre = speckle(91, 48);
  return tile('Yarn', 128, (u, v) => 140 + 84 * sqrt(abs(sin(PI * (3 * u + v)))) + 40 * (fibre(mod(u + v, 1), v) - .5));
}

// Full grain: rounded pebbles between fine creases, with slight mottling.
function leatherTile() {
  const random = generator(433), cells = 34;
  const seeds = Array.from({ length: cells * cells }, (_, i) => [i % cells + .9 * random(), Math.floor(i / cells) + .9 * random()]);
  const mottle = speckle(5, 6), pore = speckle(83, 90);
  return tile('Leather grain', 512, (u, v) => {
    const x = u * cells, y = v * cells, i = Math.floor(x), j = Math.floor(y);
    let first = 9, second = 9;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const a = mod(i + dx, cells), b = mod(j + dy, cells), [sx, sy] = seeds[b * cells + a];
      const d = Math.hypot(sx - a + i + dx - x, sy - b + j + dy - y);
      if (d < first) [first, second] = [d, first];
      else if (d < second) second = d;
    }
    return 196 + 30 * smoothstep(second - first, 0, .42) + 34 * (mottle(u, v) - .5) + 16 * (pore(u, v) - .5);
  });
}

// A foulard: small open blossoms on a staggered grid with a pin dot between.
function foulardTile(ground, ink) {
  const [base, print] = [ground, ink].map(hex => [16, 8, 0].map(shift => new Color(hex).getHex() >> shift & 255)), weave = speckle(29, 128);
  return tile('Foulard', 256, (u, v) => {
    let mark = 0;
    for (const [cx, cy, petals] of [[.25, .25, 1], [.75, .75, 1], [.25, .75, 0], [.75, .25, 0]]) {
      const x = u - cx, y = v - cy, r = Math.hypot(x, y), edge = petals ? .14 * (.55 + .45 * abs(cos(2 * Math.atan2(y, x))) ** .7) : .04;
      mark = max(mark, (1 - smoothstep(r, edge - .014, edge + .012)) * (petals ? smoothstep(r, .03, .05) : 1));
    }
    return base.map((shade, k) => lerp(shade, print[k], mark) * (.96 + .08 * (weave(u, v) - .5)));
  });
}

// --- Measuring ------------------------------------------------------------

// Cut the surfaces with half-planes around the vertical axis. Station 0 faces
// the front and the angle grows towards +x. Each mesh keeps its own segments
// in (radius, height), since one layer lies inside the next.
// Every station also keeps the cuts half a step to either side, so a zip or a
// seam cannot hide between two of them.
function slices(surfaces, stations, range) {
  const cuts = halfPlanes(surfaces, 2 * stations, range);
  return Array.from({ length: stations }, (_, i) => [-1, 0, 1].flatMap(k => cuts[mod(2 * i + k, 2 * stations)]));
}
function halfPlanes(surfaces, count, { low, high, reach }) {
  const stations = Array.from({ length: count }, () => []);
  for (const { vertices, index, material } of surfaces) {
    const own = stations.map(list => list[list.push([]) - 1]);
    for (let k = 0; k < index.length; k += 3) {
      const face = [vertices[index[k]], vertices[index[k + 1]], vertices[index[k + 2]]];
      const y = face.map(p => p.y);
      // A full chest reaches further forward than a shoulder may count sideways.
      if (max(...y) < low || min(...y) > high || min(...face.map(p => Math.hypot(p.x, p.z > 0 ? .62 * p.z : p.z))) > reach) continue;
      for (let i = 0; i < count; i++) {
        const s = sin(tau * i / count), c = cos(tau * i / count), cut = [];
        const side = face.map(p => p.x * c - p.z * s);
        for (let a = 0; a < 3; a++) {
          const b = (a + 1) % 3;
          if (side[a] > 0 === side[b] > 0) continue;
          const t = side[a] / (side[a] - side[b]);
          cut.push(lerp(face[a].x, face[b].x, t) * s + lerp(face[a].z, face[b].z, t) * c, lerp(y[a], y[b], t));
        }
        if (cut.length === 4 && cut[0] > 0 && cut[2] > 0) own[i].push(cut);
      }
    }
    // A short ramp from the rim of a neckline up to the neck keeps cloth from
    // catching on the edge between two samples.
    if (material !== skin) for (const segments of own) {
      const rim = segments.flatMap(([a, b, c, d]) => [[a, b], [c, d]]).reduce((top, p) => p[1] > top[1] ? p : top, [0, -Infinity]);
      if (rim[0]) segments.push([rim[0], rim[1], rim[0] - 1, rim[1] + 4], [rim[0] - 1, rim[1] + 4, rim[0] - 14, rim[1] + 17]);
    }
  }
  return stations;
}

// Outermost radius of a station at a height, over all layers.
const reachAt = (layers, y) => layers.flat().reduce((r, [a, b, c, d]) =>
  b > y === d > y ? r : max(r, lerp(a, c, (y - b) / (d - b))), 0);
// Highest support under a radius, looking only below `top`.
const shelfAt = (layers, r, top) => layers.flat().reduce((y, [a, b, c, d]) => {
  if (a > r === c > r) return y;
  const h = lerp(b, d, (r - a) / (c - a));
  return h < top ? max(y, h) : y;
}, -Infinity);

// How far to raise a ring that starts at `level(i)`, so that it goes around the
// neck and not around the shoulders. On a short, stout neck clothes stand
// higher up than it would sit.
function climb(stations, level, top, room = 30) {
  const lifts = stations.map((layers, i) => {
    const from = level(i), heights = Array.from({ length: Math.floor((top - from) / 3) + 1 }, (_, k) => from + 3 * k);
    const radii = heights.map(y => reachAt(layers, y) || Infinity), neck = min(...radii);
    return 3 * max(0, radii.findIndex(r => r < neck + room));
  });
  return lifts.some(Boolean) ? blurRing(lifts, 4) : lifts;
}

// Distance from a point of a cross-section to the nearest layer.
const closeTo = (layers, [r, y]) => layers.flat().reduce((least, [a, b, c, d]) => {
  const u = c - a, v = d - b, t = clamp(((r - a) * u + (y - b) * v) / (u * u + v * v || 1), 0, 1);
  return min(least, Math.hypot(r - a - t * u, y - b - t * v));
}, Infinity);

// Move a point of a cross-section out of every layer, along the shortest way.
function press(layers, p, gap) {
  for (let pass = 0; pass < 12; pass++) {
    let most = .01, move = null;
    for (const segments of layers) {
      let nearest = Infinity, qr = 0, qy = 0, inside = false;
      for (const [a, b, c, d] of segments) {
        const u = c - a, v = d - b, t = clamp(((p[0] - a) * u + (p[1] - b) * v) / (u * u + v * v || 1), 0, 1);
        const x = a + t * u, y = b + t * v, distance = Math.hypot(p[0] - x, p[1] - y);
        if (distance < nearest) [nearest, qr, qy] = [distance, x, y];
        if (b > p[1] !== d > p[1] && lerp(a, c, (p[1] - b) / (d - b)) > p[0]) inside = true;
      }
      const depth = inside ? nearest + gap : gap - nearest;
      if (depth <= most || !nearest) continue;
      const k = (inside ? -gap : gap) / nearest;
      [most, move] = [depth, [qr + (p[0] - qr) * k, qy + (p[1] - qy) * k]];
    }
    if (!move) break;
    p = move;
  }
  return p;
}

// Stop short of the first layer on the way from a clear centre to a point.
function shorten(layers, centre, p, gap) {
  const u = p[0] - centre[0], v = p[1] - centre[1], length = Math.hypot(u, v);
  let reach = 1;
  for (const segments of layers) for (const [a, b, c, d] of segments) {
    const s = c - a, t = d - b, det = u * t - v * s;
    if (abs(det) < 1e-9) continue;
    const along = ((a - centre[0]) * t - (b - centre[1]) * s) / det, across = ((a - centre[0]) * v - (b - centre[1]) * u) / det;
    if (across >= 0 && across <= 1 && along > 0) reach = min(reach, along - gap / length);
  }
  reach = max(0, reach);
  return [centre[0] + u * reach, centre[1] + v * reach];
}

// Rasterise the surfaces to a height field. `project(p)` gives two pattern
// coordinates and the height above them. Sampling returns the highest
// neighbour, so nothing between two nodes is missed. With a `period` the first
// coordinate closes on itself.
export function relief(surfaces, project, [a0, a1, b0, b1], step, period = 0) {
  const width = Math.ceil((a1 - a0) / step) + 1, rows = Math.ceil((b1 - b0) / step) + 1;
  const heights = new Float64Array(width * rows).fill(-Infinity);
  const raise = (i, j, h) => {
    if (i >= 0 && j >= 0 && i < width && j < rows) heights[j * width + i] = max(heights[j * width + i], h);
  };
  for (const { vertices, index } of surfaces) {
    const points = vertices.map(p => {
      const q = project(p);
      return q && [(q[0] - a0) / step, (q[1] - b0) / step, q[2]];
    });
    for (let k = 0; k < index.length; k += 3) {
      const face = [points[index[k]], points[index[k + 1]], points[index[k + 2]]];
      if (!face.every(Boolean)) continue;
      if (!period) fill(...face);
      else for (const turn of [-1, 0, 1]) {
        const lap = period / step;
        fill(...face.map(([x, y, h]) => [x + lap * (turn - Math.round((x - face[0][0]) / lap)), y, h]));
      }
    }
  }
  function fill(a, b, c) {
    const left = min(a[0], b[0], c[0]), right = max(a[0], b[0], c[0]), low = min(a[1], b[1], c[1]), high = max(a[1], b[1], c[1]);
    if (right < 0 || high < 0 || left > width || low > rows) return;
    for (const p of [a, b, c]) raise(Math.round(p[0]), Math.round(p[1]), p[2]);
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (abs(area) < 1e-9) return;
    for (let j = max(0, Math.ceil(low)); j <= min(rows - 1, high); j++) for (let i = max(0, Math.ceil(left)); i <= min(width - 1, right); i++) {
      const v = ((i - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (j - a[1])) / area;
      const w = ((b[0] - a[0]) * (j - a[1]) - (i - a[0]) * (b[1] - a[1])) / area;
      if (v >= 0 && w >= 0 && v + w <= 1) raise(i, j, a[2] + v * (b[2] - a[2]) + w * (c[2] - a[2]));
    }
  }
  return (a, b) => {
    const i = clamp(Math.floor((a - a0) / step), 0, width - 2), j = clamp(Math.floor((b - b0) / step), 0, rows - 2);
    const at = j * width + i;
    return max(heights[at], heights[at + 1], heights[at + width], heights[at + width + 1]);
  };
}
// The front of the body as a depth over (x, y).
const frontRelief = (surfaces, bounds) => relief(surfaces, p => p.z > -40 ? [p.x, p.y, p.z] : null, bounds, 4);

// Let cloth hang over a field: it spans the hollow above the fullest point
// and falls almost straight from there. Rows run downwards.
function hang(rows, columns, sample, drop) {
  // Do not follow the steep side of the neck or a shoulder behind the cloth.
  const rest = Array.from({ length: rows }, (_, i) => {
    const row = Array.from({ length: columns }, (_, j) => sample(i, j)), high = max(...row);
    return row.map(h => max(h, high - 16));
  });
  let cloth = rest.map(row => [...row]);
  for (let j = 0; j < columns; j++) {
    const apex = rest.reduce((best, row, i) => row[j] > rest[best][j] ? i : best, 0);
    for (let i = 0; i < apex;) {
      let next = i + 1, steep = -Infinity;
      for (let k = i + 1; k <= apex; k++) {
        const slope = (rest[k][j] - rest[i][j]) / (k - i);
        if (slope >= steep) [steep, next] = [slope, k];
      }
      for (let k = i; k < next; k++) cloth[k][j] = rest[i][j] + steep * (k - i);
      i = next;
    }
    for (let i = 1; i < rows; i++) cloth[i][j] = max(cloth[i][j], cloth[i - 1][j] - drop);
  }
  for (let pass = 0; pass < 14; pass++) {
    cloth = cloth.map((row, i) => row.map((h, j) => {
      const around = [cloth[max(0, i - 1)][j], cloth[min(rows - 1, i + 1)][j], row[max(0, j - 1)], row[min(columns - 1, j + 1)]];
      return max(rest[i][j], .4 * h + .15 * (around[0] + around[1] + around[2] + around[3]));
    }));
  }
  return cloth;
}

// --- Shapes ---------------------------------------------------------------

// A grid of points as a surface. Closed directions repeat their first line for
// the texture coordinates but share its normals.
export function sheet(rows, columns, at, uvAt, { closeRows = false, closeColumns = false, flip = false } = {}) {
  const shape = new BufferGeometry(), grid = Array.from({ length: rows }, (_, i) => Array.from({ length: columns }, (_, j) => at(i, j)));
  const across = columns + (closeColumns ? 1 : 0), down = rows + (closeRows ? 1 : 0);
  const positions = [], normals = [], uv = [], index = [], u = new Vector3(), v = new Vector3();
  const pick = (i, j) => grid[closeRows ? mod(i, rows) : clamp(i, 0, rows - 1)][closeColumns ? mod(j, columns) : clamp(j, 0, columns - 1)];
  for (let i = 0; i < down; i++) for (let j = 0; j < across; j++) {
    positions.push(...pick(i, j).toArray());
    u.subVectors(pick(i, j + 1), pick(i, j - 1));
    v.subVectors(pick(i + 1, j), pick(i - 1, j));
    normals.push(...(flip ? u.cross(v) : v.cross(u)).normalize().toArray());
    uv.push(...uvAt(i, j));
    if (i + 1 < down && j + 1 < across) {
      const a = i * across + j, b = a + across;
      index.push(...flip ? [a, a + 1, b, b, a + 1, b + 1] : [a, b, a + 1, a + 1, b, b + 1]);
    }
  }
  shape.setAttribute('position', new Float32BufferAttribute(positions, 3));
  shape.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  shape.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  return shape.setIndex(index);
}

// Separate the faces of a cut stone, so that each facet stays flat.
function faceted(points, faces) {
  const shape = new BufferGeometry();
  shape.setAttribute('position', new Float32BufferAttribute(faces.flat().flatMap(i => points[i]), 3));
  shape.setIndex(Array.from({ length: faces.length * 3 }, (_, i) => i));
  shape.computeVertexNormals();
  return shape;
}

// Smooth only across edges flatter than the limit. Faces that meet at a
// sharper angle get their own vertices, so chamfers and rims stay crisp.
function crease(shape, limit = .86) {
  const { position } = shape.attributes, index = shape.index.array, at = i => new Vector3().fromBufferAttribute(position, i);
  const key = p => p.toArray().map(v => Math.round(v * 1e4)).join(), faces = new Map(), corners = [];
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = [at(index[k]), at(index[k + 1]), at(index[k + 2])], area = b.clone().sub(a).cross(c.clone().sub(a));
    if (area.length() < 1e-9) continue;
    const face = { area, normal: area.clone().normalize() };
    for (const p of [a, b, c]) {
      const id = key(p);
      if (!faces.has(id)) faces.set(id, []);
      faces.get(id).push(face);
      corners.push({ p, id, face });
    }
  }
  const made = new Map(), positions = [], normals = [], out = [];
  for (const { p, id, face } of corners) {
    const n = new Vector3();
    for (const other of faces.get(id)) if (other.normal.dot(face.normal) > limit) n.add(other.area);
    const name = id + key(n.normalize().multiplyScalar(.02));
    if (!made.has(name)) {
      made.set(name, made.size);
      positions.push(...p.toArray());
      normals.push(...n.normalize().toArray());
    }
    out.push(made.get(name));
  }
  const crisp = new BufferGeometry().setIndex(out);
  crisp.setAttribute('position', new Float32BufferAttribute(positions, 3));
  crisp.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  return crisp;
}

// Equal steps along the outline of a superellipse, as unit coordinates.
function outlineSteps(a, b, exponent, count) {
  const fine = 720, at = k => {
    const angle = PI + tau * k / fine;
    return [power(cos(angle), exponent), power(sin(angle), exponent)];
  };
  const lengths = [0];
  for (let k = 1; k <= fine; k++) {
    const [p, q] = [at(k - 1), at(k)];
    lengths.push(lengths[k - 1] + Math.hypot(a * (p[0] - q[0]), b * (p[1] - q[1])));
  }
  let k = 0;
  return Array.from({ length: count }, (_, j) => {
    while (lengths[k + 1] < lengths[fine] * j / count) k++;
    return at(k);
  });
}

const blurRing = (values, passes) => {
  for (let pass = 0; pass < passes; pass++) {
    values = values.map((v, i) => .5 * v + .25 * (values[mod(i - 1, values.length)] + values[mod(i + 1, values.length)]));
  }
  return values;
};

// --- Skinning -------------------------------------------------------------

// Soft parts bend with the body. Coarse grids of anchors take their weights
// from the surface they lie on, all in one go, and the vertices blend between
// them. That keeps thick cloth from creasing along every joint boundary.
export function softParts({ figure, frame, addMesh, own, socket, surfaces }, id, layer) {
  const grids = [], pieces = [], world = frame.clone().invert(), p = new Vector3();
  const joints = figure.skeleton.bones.map(bone => bone.name), clamped = (i, n, closed) => closed ? mod(i, n) : clamp(i, 0, n - 1);
  // The weights of the nearest surface, cloth before skin.
  function weigh(anchors) {
    const points = anchors.map(p => p.clone().multiplyScalar(.001).applyMatrix4(world));
    const over = surfaces.some(({ worn }) => worn.layer === WORKWEAR);
    const meshes = figure.lod[0].filter(mesh => isSkin(mesh) || isCloth(mesh) && (over || !isWorkwear(mesh)));
    const nearest = points.map(() => [Infinity, null]);
    for (const mesh of meshes) {
      const fitted = fittedPositions(mesh), bonus = isSkin(mesh) ? 0 : .006;
      points.forEach((q, i) => {
        let best = Infinity;
        for (let k = 0; k < fitted.length; k += 3) best = min(best, (fitted[k] - q.x) ** 2 + (fitted[k + 1] - q.y) ** 2 + (fitted[k + 2] - q.z) ** 2);
        best = sqrt(best) - bonus;
        if (best < nearest[i][0]) nearest[i] = [best, mesh];
      });
    }
    const rows = [];
    for (const mesh of meshes) {
      const ids = points.flatMap((_, i) => nearest[i][1] === mesh ? [i] : []);
      if (!ids.length) continue;
      const probe = new BufferGeometry().setAttribute('position', new Float32BufferAttribute(ids.flatMap(i => points[i].toArray()), 3));
      const { skinIndex, skinWeight } = transferSkin(probe, mesh, { maxDistance: .3 }).attributes;
      ids.forEach((i, at) => {
        rows[i] = new Float64Array(joints.length);
        for (let k = 0; k < 4; k++) rows[i][skinIndex.getComponent(at, k)] += skinWeight.getComponent(at, k);
      });
      probe.dispose();
    }
    return rows;
  }
  return {
    // `rows` by `columns` anchors at the points `at(t, u)` gives in the socket
    // frame. `heir` can pass the share of one joint on to another.
    anchors({ rows, columns, at, closeRows = false, closeColumns = false, smooth = 1, heir = name => name }) {
      const points = Array.from({ length: rows * columns }, (_, k) =>
        at(Math.floor(k / columns) / (closeRows ? rows : max(1, rows - 1)), k % columns / (closeColumns ? columns : max(1, columns - 1))));
      return grids[grids.push({ rows, columns, closeRows, closeColumns, smooth, points, heir }) - 1];
    },
    // `locate(i)` gives the place of a vertex on the grid as [t, u].
    // A piece that hangs gives its `end`, { top, bottom } in socket millimetres,
    // and `over(i)`, how far across a vertex is from -1 to 1.
    add: (finish, shape, grid, locate, end, over) => pieces.push({ finish, shape, grid, locate, end, over }),
    finish(looks) {
      const weights = weigh(grids.flatMap(grid => grid.points));
      const mix = list => joints.map((_, k) => list.reduce((sum, [row, w]) => sum + w * row[k], 0));
      let next = 0;
      for (const grid of grids) {
        const { rows, columns, closeRows, closeColumns } = grid;
        let cells = grid.points.map(() => {
          const row = new Float64Array(joints.length);
          weights[next++].forEach((w, k) => { if (w) row[joints.indexOf(grid.heir(joints[k]))] += w; });
          return row;
        });
        const pick = (i, j) => cells[clamped(i, rows, closeRows) * columns + clamped(j, columns, closeColumns)];
        for (let pass = 0; pass < grid.smooth; pass++) {
          cells = cells.map((own, k) => {
            const i = Math.floor(k / columns), j = k % columns;
            return mix([[own, .6], [pick(i - 1, j), .1], [pick(i + 1, j), .1], [pick(i, j - 1), .1], [pick(i, j + 1), .1]]);
          });
        }
        grid.blend = (t, u) => {
          const x = t * (closeRows ? rows : rows - 1), y = u * (closeColumns ? columns : columns - 1);
          const i = Math.floor(x), j = Math.floor(y), s = x - i, r = y - j;
          return mix([[pick(i, j), (1 - s) * (1 - r)], [pick(i + 1, j), s * (1 - r)], [pick(i, j + 1), (1 - s) * r], [pick(i + 1, j + 1), s * r]]);
        };
      }
      for (const [name, { color, kind, roughness, metalness = 0, colors = false, ...settings }] of Object.entries(looks)) {
        const data = { position: [], normal: [], uv: [], color: [] }, bound = [], shares = [], index = [], ends = new Map();
        for (const { shape, grid, locate, end, over } of pieces.filter(piece => piece.finish === name)) {
          const base = data.position.length / 3, { position, normal, uv, color: tint } = shape.attributes;
          for (const i of shape.index.array) index.push(base + i);
          if (end && !ends.has(end)) ends.set(end, { ids: [], down: [], over: [], length: (end.top - end.bottom) / 1000, out: point(0, 0, 1).transformDirection(world).toArray() });
          for (let i = 0; i < position.count; i++) {
            const low = end && (end.top - position.getY(i)) / 1000;
            if (low > 0) {
              const { ids, down, over: across } = ends.get(end);
              ids.push(base + i);
              down.push(low);
              across.push(over(i));
            }
            data.position.push(...p.fromBufferAttribute(position, i).multiplyScalar(.001).applyMatrix4(world).toArray());
            data.normal.push(...p.fromBufferAttribute(normal, i).transformDirection(world).toArray());
            if (settings.map) data.uv.push(uv.getX(i), uv.getY(i));
            if (colors) data.color.push(tint.getX(i), tint.getY(i), tint.getZ(i));
            const top = grid.blend(...locate(i)).map((w, joint) => [joint, w]).sort((a, b) => b[1] - a[1]).slice(0, 4);
            const total = top.reduce((sum, [, w]) => sum + w, 0);
            for (const [joint, w] of top) {
              bound.push(w > 0 ? joint : 0);
              shares.push(w / total);
            }
          }
        }
        if (!index.length) continue;
        const geometry = own(new BufferGeometry().setIndex(index));
        for (const [key, values] of Object.entries(data)) if (values.length) geometry.setAttribute(key, new Float32BufferAttribute(values, key === 'uv' ? 2 : 3));
        geometry.setAttribute('skinIndex', new Uint16BufferAttribute(bound, 4));
        geometry.setAttribute('skinWeight', new Float32BufferAttribute(shares, 4));
        const label = 'Accessory_' + id + '_' + name;
        const material = own(new MeshStandardMaterial({ name: label, color, roughness, metalness, vertexColors: colors, ...settings }));
        if (settings.map) own(settings.map);
        if (kind) material.userData.finish = kind;
        const mesh = new SkinnedMesh(geometry, material);
        mesh.name = label + '_' + socket;
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        mesh.userData.contact = false;
        mesh.userData.soft = true;
        if (layer) wear(mesh, { layer, slot: id });
        addMesh(mesh);
        if (ends.size) motionPanel(figure, mesh, 'scarf', [...ends.values()]);
      }
    },
  };
}

// --- Knit scarf -----------------------------------------------------------

// Millimetres of scarf to one stitch.
const stitch = 3.3;

// A roll of cloth around the neck. `section(i)` gives its centre and half
// sizes at a station as { r, y, a, b }.
// The seam lies at station `from`, where the two ends of the surface overlap
// and dip under each other, so it does not show in the shading.
function roll(stations, columns, section, { exponent = .84, least = () => 0, gap, folds, scale, from = 0, soften = 3, shift = () => 0, sag = 0, ply = 1.4, under = 1 }) {
  const count = stations.length, middle = section(0), steps = outlineSteps(middle.a, middle.b, exponent, columns);
  // The outer lower edge can sag closer to the shoulder than the rest. Where the
  // roll is pressed flat, its outer layer still lies over the inner one.
  const clear = (i, [u, v]) => gap(i) * lerp(under, 1 - sag * smoothstep(u, .1, .7) * smoothstep(-v, .1, .7), smoothstep(u + v, -.8, .4)) + ply * smoothstep(u, -.4, .3);
  const cuts = stations.map((layers, i) => {
    const { r, y, a, b, lean = 0, droop = 0 } = section(i), angle = tau * i / count;
    let heart = press(layers, [r, y], a * .6);
    // Between two layers it is pushed to and fro and the roll shrinks to a
    // point. Then it lies on top of them.
    if (closeTo(layers, heart) < 1 || reachAt(layers, heart[1]) > heart[0]) heart = [r, shelfAt(layers, r, y + 20) + a * .6];
    // The cloth can slide around the section, and its folds go with it.
    const slide = shift(angle), first = Math.floor(slide);
    const places = steps.map((_, j) => [0, 1].map(k => lerp(steps[mod(j + first, columns)][k], steps[mod(j + first + 1, columns)][k], slide - first)));
    const ring = places.map(([u, v], j) => {
      const swell = 1 + folds(tau * j / columns, angle), x = a * u * swell, h = b * v * swell;
      const free = shorten(layers, heart, [max(least(i), heart[0] + x + lean * h), heart[1] + h - droop * max(0, x)], 1);
      return shorten(layers, heart, press(layers, free, clear(i, places[j])), 1);
    });
    return { ring, places, heart, angle };
  });
  // Cloth bridges what a single section falls into.
  for (let pass = 0; pass < 3; pass++) {
    const rings = cuts.map(({ ring }) => ring);
    cuts.forEach((cut, i) => {
      const before = rings[mod(i - 1, count)], after = rings[mod(i + 1, count)];
      cut.ring = rings[i].map((p, j) => [0, 1].map(k => p[k] / 2 + (before[j][k] + after[j][k]) / 4));
    });
  }
  const profiles = cuts.map(({ ring: loose, places, heart, angle }, i) => {
    let ring = loose.map((p, j) => shorten(stations[i], heart, press(stations[i], p, clear(i, places[j])), 1));
    // A soft roll has no corners, not even where it meets the shoulder.
    for (let pass = 0; pass < soften; pass++) {
      ring = ring.map((p, j) => [0, 1].map(k => p[k] / 2 + (ring[mod(j - 1, columns)][k] + ring[mod(j + 1, columns)][k]) / 4));
    }
    const centre = ring.reduce(([x, z], p) => [x + p[0] / columns, z + p[1] / columns], [0, 0]);
    return { ring, centre, angle };
  });
  const length = profiles.reduce((sum, { centre }) => sum + tau * centre[0] / count, 0);
  const at = (i, j, dip = 0) => {
    const { ring, centre, angle } = profiles[mod(i, count)], [r, y] = ring[mod(j, columns)];
    const inward = dip / (Math.hypot(r - centre[0], y - centre[1]) || 1), x = lerp(r, centre[0], inward);
    return point(x * sin(angle), lerp(y, centre[1], inward), x * cos(angle));
  };
  const rows = count + 3;
  const shape = sheet(rows, columns, (i, j) => at(from + i - 1, j, i % (rows - 1) ? 0 : .4), (i, j) => scale(j / columns, (i - 1) / count * length), { closeColumns: true });
  return {
    shape, profiles,
    // The outline of each section, for the next turn to lie on.
    segments: profiles.map(({ ring }) => ring.map((p, j) => [...p, ...ring[(j + 1) % columns]])),
    anchors: { rows: count / 2, columns: 12, closeRows: true, closeColumns: true, smooth: 0, at: (t, u) => at(Math.round(t * count), Math.round(u * columns)) },
    locate: k => [mod(from + Math.floor(k / (columns + 1)) - 1, count) / count, k % (columns + 1) / columns],
  };
}

// An irregular wave around a closed loop, about -1 to 1.
function drift(random, waves = 5) {
  const parts = Array.from({ length: waves }, (_, k) => [k + 1, (.35 + random()) / (k + 1.6), tau * random()]);
  const total = parts.reduce((sum, [, size]) => sum + size, 0) * .62;
  return angle => parts.reduce((sum, [k, size, phase]) => sum + size * sin(k * angle + phase), 0) / total;
}

// Lengthwise folds of a gathered roll: rounded, unequal, with tight creases
// between them that wander, deepen and fade on their way around.
function gathers(random, depths) {
  const creases = depths.map(([place, depth, width]) => ({ place, depth, width, path: drift(random, 4), fade: drift(random, 3) }));
  const swell = drift(random, 3), turn = drift(random, 3);
  return (phi, angle) => creases.reduce((sum, { place, depth, width, path, fade }) => {
    const d = abs(mod(phi - place - .42 * path(angle) + PI, tau) - PI) / width;
    return sum - depth * (.72 + .5 * fade(angle)) * Math.exp(-(d ** 1.35));
  }, .06 * swell(angle) + .05 * cos(2 * phi + 2 * turn(angle)));
}

// Extra clearance in millimetres where the surface moves most: over the
// shoulders, which lift with the arms, and on bare skin, which stretches.
const bareSkin = surfaces => surfaces.every(({ material }) => material === skin);
const stiff = surfaces => surfaces.some(({ worn }) => worn.slot === 'outerwear');
const room = (surfaces, count, gap, rise = 4) => i => gap + (bareSkin(surfaces) ? 5 : 0) + rise * smoothstep(abs(sin(tau * i / count)), .25, .7);

// The height where the throat turns into the underside of the chin.
function chinHeight(surfaces) {
  const [layers] = halfPlanes(surfaces.filter(({ material }) => material === skin), 1, { low: -70, high: 30, reach: 140 });
  for (let y = -44; y < 12; y += 2) if (reachAt(layers, y) > reachAt(layers, -44) + 22) return y;
  return 12;
}

function knitScarf(context) {
  const { surfaces, figure, local, options: { color = '#b39068' } } = context;
  const count = 88, stations = slices(surfaces, count, { low: -150, high: 10, reach: 170 });
  const facing = i => cos(tau * i / count), cloth = softParts(context, 'knit_scarf', WRAP), random = generator(811);
  // The first turn sits close to the neck. The second lies over it, rests on
  // the shoulders and drops into a soft curve at the front.
  const seat = (layers, i, { radius, a, b, front, sit, least = -Infinity, above }) => {
    const r = radius(layers, i), shelf = shelfAt(layers, r, -8);
    const ground = Number.isFinite(shelf) ? shelf : -60;
    // Beside the throat it must not sink into the neckline, but under the jaw
    // the surface above it is no support.
    const floor = min(ground + least * b, front + 14 * (1 - smoothstep(facing(i), .6, .95)));
    // On the back a turn neither climbs on to the one above nor slips far below it.
    const rest = ground + sit * b, top = above?.(i);
    return { r, rest: above ? max(top - 48, min(rest, top + 22 * min(0, facing(i)))) : rest, floor, a, b, front };
  };
  function settle(layered, plan) {
    const lift = climb(stations, () => plan.front, 10, plan.room);
    const seats = layered.map((layers, i) => seat(layers, i, { ...plan, front: plan.front + lift[i] }));
    const r = blurRing(seats.map(s => s.r), 6);
    const y = blurRing(seats.map((s, i) => max(s.floor, lerp(s.rest, s.front, smoothstep(facing(i), -.1, .92)))), 8);
    const sag = drift(random, 4), full = drift(random, 5), spread = drift(random, 4);
    return i => {
      const angle = tau * i / count;
      return {
        r: r[i], y: y[i] + plan.tilt * sin(angle + .4) + 2.6 * sag(angle), a: plan.a * (1 + .13 * full(angle)),
        b: plan.b * (1 + .12 * facing(i) + .1 * spread(angle) - (stiff(surfaces) ? .5 : 0) * sin(angle) ** 2), lean: plan.lean * max(0, facing(i)), droop: plan.droop * sin(angle) ** 2,
      };
    };
  }
  const scale = (u, v, across) => [u * across * 2 / ribs, v / (stitches * stitch)];
  const chin = chinHeight(surfaces);
  const inner = roll(stations, 30, settle(stations, {
    radius: layers => min(reachAt(layers, -18), reachAt(layers, -36) + 4) + 14, a: 9, b: 18.5, front: chin - 38, room: 34, sit: 1.1, least: 1, tilt: 4, lean: -.1, droop: .1,
  }), {
    under: .35, gap: room(surfaces, count, 9), scale: (u, v) => scale(u, v, 15),
    folds: gathers(random, [[2.2, .26, .34], [3.5, .34, .3], [4.5, .2, .4]]),
  });
  // A wall below the first turn keeps the second out of the wedge under it.
  const over = stations.map((layers, i) => {
    const r = max(...inner.profiles[i].ring.map(p => p[0])) - 2, y = inner.profiles[i].centre[1];
    return [...layers, inner.segments[i], [[r, y, r, y - 90]]];
  });
  const outer = roll(over, 38, settle(over, {
    radius: (_, i) => inner.profiles[i].centre[0] + 16 + 5 * facing(i), a: 14.5, b: 34, front: chin - 74, room: 50, sit: .5, above: i => inner.profiles[i].centre[1], tilt: -6, lean: -.3, droop: .3,
  }), {
    under: .35, gap: room(surfaces, count, 9), sag: bareSkin(surfaces) ? .3 : .6, least: i => inner.profiles[i].centre[0], scale: (u, v) => scale(u, v, 19),
    folds: gathers(random, [[1.75, .22, .3], [2.65, .38, .26], [3.75, .3, .34], [4.75, .24, .28]]),
  });
  // The first turn also follows the neckline just below it.
  cloth.add('knit', inner.shape, cloth.anchors({ ...inner.anchors, smooth: 3 }), inner.locate);
  cloth.add('knit', outer.shape, cloth.anchors(outer.anchors), outer.locate);

  const depth = frontRelief(surfaces, [-160, 160, -470, 10]);
  // Trousers rise in front when the wearer sits. The fringe ends above them.
  const lap = lerp(local('thigh_l').y, local('neck_01').y, .41);
  for (const { side, long, centre, slant } of [{ side: 1, long: 244, centre: 50, slant: 1 }, { side: -1, long: 172, centre: 56, slant: 6 }]) {
    const around = outer.profiles[mod(Math.round(side * 36 / 360 * count), count)].centre;
    const top = around[1], drop = min(long, top - 55 - lap), rows = Math.round(drop / 7.4), across = 24, half = 3;
    const line = t => side * (centre - 12 * (1 - smoothstep(t, 0, .4)) + slant * t + 7 * sin(4.2 * t + 2 * side) * t), width = t => lerp(26, 41, smoothstep(t, 0, .7)) + 2.4 * sin(7 * t + 2 * side) * smoothstep(t, .05, .4);
    const y = t => top - drop * t, spread = (t, u) => line(t) + u * width(t);
    const base = hang(rows, across + 1, (i, j) => depth(spread(i / (rows - 1), 2 * j / across - 1), y(i / (rows - 1))), .9);
    const ring = 2 * across, phase = random() * tau, skew = u => 3.4 * sin(u * 2.4 + phase) - 6 * side * u;
    const folds = Array.from({ length: 3 }, (_, k) => [-.66 + .62 * k + .24 * (random() - .5), .17 + .08 * random(), 11 + 6 * random(), .16 * (random() - .5), 2.2 * random()]);
    const middle = (i, u) => {
      const t = i / (rows - 1), x = (u + 1) / 2 * across, j = min(across - 1, Math.floor(x)), row = base[i];
      // The cloth stays gathered: unequal folds run down from under the roll,
      // drift sideways and open a little towards the fringe.
      const creased = folds.reduce((sum, [place, width, height, slope, wave]) =>
        sum + height * lerp(.25, 1, smoothstep(t, 0, .16)) * lerp(1, .68, smoothstep(t, .3, 1)) * (1 + .16 * sin(6 * t + 3 * wave)) *
          Math.exp(-(((u - place - slope * t * 2 - .07 * sin(5 * t + wave)) / (width * (1 + .3 * t))) ** 2)), 0);
      const curl = 4.5 * smoothstep(abs(u), .72, 1) * smoothstep(t, .35, 1) * (u * side > 0 ? 1 : .35);
      return lerp(row[j], row[j + 1], x - j) + (bareSkin(surfaces) ? 12 : 7) + half + creased + curl;
    };
    const at = (i, j) => {
      const t = i / (rows - 1), front = j <= across, u = front ? 2 * j / across - 1 : 3 - 2 * j / across;
      const edge = sqrt(max(0, 1 - abs(u) ** 7)) * lerp(1.5, 1, smoothstep(t, 0, .3)) * (i === rows - 1 ? .55 : 1);
      return point(spread(t, u), y(t) + skew(u) * t, middle(i, u) + (front ? half : -half) * edge);
    };
    const shape = sheet(rows, ring, at, (i, j) => [(j + .5) / ribs, i / (rows - 1) * drop / (stitches * stitch)], { closeColumns: true });
    // It hangs free from under the roll.
    const end = { top: top - 22, bottom: top - drop };
    const anchors = cloth.anchors({ rows: 9, columns: 4, at: (t, u) => at(Math.round(t * (rows - 1)), Math.round(u * across)) });
    cloth.add('knit', shape, anchors, k => [Math.floor(k / (ring + 1)) / (rows - 1), min(k % (ring + 1), ring - k % (ring + 1)) / across], end, k => 2 * min(k % (ring + 1), ring - k % (ring + 1)) / across - 1);

    // Knotted bundles of yarn along the cast-off edge.
    const bundles = 18;
    for (let b = 0; b < bundles; b++) {
      const u = lerp(-.94, .94, b / (bundles - 1)), x = spread(1, u), z = middle(rows - 1, u), bottom = y(1) + skew(u);
      const place = () => [1, (u + 1) / 2];
      cloth.add('fringe', new SphereGeometry(1, 7, 5).scale(1.9, 2.5, 1.9).translate(x, bottom - 2, z), anchors, place, end, () => u);
      for (let s = 0; s < 3; s++) {
        const turn = tau * (s + random()) / 3, long = 40 + 9 * random(), sway = 3.2 * (random() - .5);
        const strand = [0, .3, .65, 1].map(t => {
          const px = x + cos(turn) * (1 + t) + sway * t * t, py = bottom - 4 - long * t;
          return point(px, py, max(z - 1.5 * t, depth(px, py) + 5.5) + 1.3 * sin(turn));
        });
        cloth.add('fringe', yarnStrand(strand, 1.25), anchors, place, end, () => u);
      }
    }
  }
  const plain = !figure.atLeast('trim', 'fitted');
  const map = plain ? null : knitTile(), twist = plain ? null : yarnTile();
  cloth.finish({
    knit: { color, kind: 'knit', roughness: .95, ...map && { map, bumpMap: map, bumpScale: .0012 } },
    fringe: { color, kind: 'knit', roughness: .95, ...twist && { map: twist, bumpMap: twist, bumpScale: .0004 } },
  });
}

// A thin round edge with one ring of vertices at every point.
function cord(points, radius) {
  const along = new Vector3(), out = new Vector3(), side = new Vector3();
  return sheet(points.length, 6, (i, j) => {
    along.subVectors(points[min(i + 1, points.length - 1)], points[max(i - 1, 0)]).normalize();
    side.crossVectors(along, out.set(points[i].x, 0, points[i].z)).normalize();
    out.crossVectors(side, along);
    return points[i].clone().addScaledVector(out, radius * cos(tau * j / 6)).addScaledVector(side, radius * sin(tau * j / 6));
  }, () => [0, 0], { closeColumns: true });
}

// A strand with a slightly tapered, closed tip.
function yarnStrand(points, radius) {
  const sides = 5, rows = points.length + 1;
  const at = (i, j) => {
    const p = points[min(i, points.length - 1)], r = i === rows - 1 ? .05 : radius * (1 - .06 * i);
    return point(p.x + r * sin(tau * j / sides), p.y - (i === rows - 1 ? radius : 0), p.z + r * cos(tau * j / sides));
  };
  return sheet(rows, sides, at, (i, j) => [j / sides, i * 3.5], { closeColumns: true });
}

// --- Neckerchief ----------------------------------------------------------

function neckerchief(context) {
  const { surfaces, figure, options: { color = '#162236', side = 'l' } } = context;
  const hand = chestSide(side), count = 96, stations = slices(surfaces, count, { low: -90, high: 22, reach: 130 });
  const cloth = softParts(context, 'neckerchief', WRAP), pitch = 11.5;
  const knot = mod(Math.round(hand * 24 / 360 * count), count), near = i => {
    const d = abs(mod(i - knot + count / 2, count) - count / 2) * 360 / count;
    return 1 - smoothstep(d, 8, 40);
  };
  // Worn like a collar: high at the nape and lower over the collarbones.
  const chin = chinHeight(surfaces), random = generator(2207);
  const wander = drift(random, 4), puff = drift(random, 6), slip = drift(random, 3);
  const usual = i => lerp(chin - 32, -7, (1 - cos(tau * i / count)) / 2) + 1.8 * slip(tau * i / count);
  const lift = climb(stations, usual, 20), level = i => usual(i) + lift[i];
  const radii = blurRing(stations.map((layers, i) => reachAt(layers, level(i))), 5);
  const band = roll(stations, 50, i => ({
    r: radii[i] + 6, y: level(i), a: 3.8 + 1.4 * near(i), b: lerp(16, 10, near(i)), lean: -.28,
  }), {
    exponent: .7, gap: stiff(surfaces) ? room(surfaces, count, 8, 13) : room(surfaces, count, 4.8), soften: 0, shift: angle => 3.2 * wander(angle),
    // Three lengthwise folds that gather towards the knot.
    folds: (phi, angle) => {
      const layer = mod(6.2 * phi / tau, 1);
      return (.62 + .2 * puff(angle)) * (min(layer / .8, (1 - layer) / .2) - .5) * smoothstep(sin(phi / 2), .55, .9) + .14 * puff(angle + phi);
    },
    scale: (u, v) => [(u * 70 + v) / (pitch * 1.41), (v - u * 70) / (pitch * 1.41)], from: knot,
  });
  cloth.add('silk', band.shape, cloth.anchors({ ...band.anchors, smooth: 2 }), band.locate);

  // The front of the neck and chest as a radius over (arc, height).
  const radial = relief(surfaces, p => p.z > -10 ? [Math.atan2(p.x, p.z) * 70, p.y, Math.hypot(p.x, p.z)] : null, [-150, 150, -190, 10], 3);
  const angle = tau * knot / count, [r0, y0] = band.profiles[knot].centre;
  const knotAt = (x, y, z) => {
    const p = point(x, y0 + y, r0 + z).applyAxisAngle(point(0, 1, 0), angle), r = Math.hypot(p.x, p.z);
    const least = radial(Math.atan2(p.x, p.z) * 70, p.y) + (stiff(surfaces) ? 12.5 : 3.2) + .12 * (z + 4);
    return r < least ? p.multiply(point(least / r, 1, least / r)) : p;
  };
  const fixed = cloth.anchors({ rows: 1, columns: 1, at: () => knotAt(0, 0, 0) });
  // The knot: one end wrapped over the other, gathered into upright pleats.
  const lump = ([w, h, d], turn, lift, folds) => sheet(25, 24, (i, j) => {
    const v = PI * clamp(i / 24, .012, .988), u = tau * j / 24;
    const pleat = 1 + .1 * cos(folds * cos(v) + 1.3 * sin(u + .5) + 1) * sqrt(sin(v));
    const x = w * power(cos(v), .85) * (1 + .12 * cos(u)), y = h * power(sin(v), .6) * cos(u) * pleat, z = d * power(sin(v), .6) * sin(u) * pleat;
    return knotAt(x * cos(turn) - y * sin(turn), x * sin(turn) + y * cos(turn) - 1, z + lift);
  }, (i, j) => [(i * .85 + j * 2) / pitch, (j * 2 - i * .85) / pitch], { closeColumns: true, flip: true });
  cloth.add('silk', lump([9, 11.5, 8], .2, 7, 8), fixed, () => [0, 0]);

  // The longer tail lies over the shorter one.
  for (const { swing, length, broad, lift, bias, over } of [
    { swing: 10, length: 76, broad: 17, lift: 4, bias: -.5, over: 4 }, { swing: -17, length: 62, broad: 15, lift: 5, bias: .4, over: 0 },
  ]) {
    const rows = 22, across = 12, centre = t => hand * (24 * tau / 360 * 70 + swing * t + (swing > 0 ? 3 : -3)), y = (t, u) => y0 - 4 - length * t + bias * 5 * u * smoothstep(t, .1, .6);
    // The corner of a square: straight edges that meet in a point.
    const width = t => {
      const open = lerp(5.5, broad * 1.12, t / .56), close = broad * 1.12 * (1 - t) / .44, k = open - close;
      return (open + close - sqrt(k * k + 12)) / 2 + 1;
    };
    const base = hang(rows, across + 1, (i, j) => {
      const t = i / (rows - 1), u = 2 * j / across - 1;
      return radial(centre(t) + u * width(t), y(t, u));
    }, .5);
    const at = (i, j) => {
      const t = i / (rows - 1), front = j <= across, u = front ? 2 * j / across - 1 : 3 - 2 * j / across;
      const column = front ? j : 2 * across - j, a = (centre(t) + u * width(t)) / 70;
      // Pleats fan out from the knot and open towards the corner.
      const fan = 2.3 * u + .5 * u * u * sign(bias) + 3.4 * bias + .9 * sin(2.6 * t + 4 * bias);
      const fold = (6.4 - 3.6 * t) * (.5 + .5 * cos(2.2 * fan)) ** 1.5 + 3.4 * smoothstep(u * sign(bias), .2, 1) * smoothstep(t, .3, .8) + 1.6 * sin(5 * t + bias) ** 2;
      const thick = (front ? .65 : -.65) * sqrt(1 - abs(u) ** 5);
      const r = max(base[i][column] + (bareSkin(surfaces) ? 13 : stiff(surfaces) ? 9 : 7) + lift * (1 - t) + over * smoothstep(t, 0, .25) + fold, i < 4 ? r0 + 3 - i * .4 : 0) + thick;
      return point(r * sin(a), y(t, u), r * cos(a));
    };
    const shape = sheet(rows, 2 * across, at, (i, j) => {
      const x = (j <= across ? j : 2 * across - j) / across * 2 * width(i / (rows - 1)), s = i / (rows - 1) * length;
      return [(x + s) / (pitch * 1.41), (s - x) / (pitch * 1.41)];
    }, { closeColumns: true });
    const anchors = cloth.anchors({ rows: 9, columns: 5, smooth: 0, at: (t, u) => at(Math.round(t * (rows - 1)), Math.round(u * across)) });
    cloth.add('silk', shape, anchors, k => {
      const j = k % (2 * across + 1);
      return [Math.floor(k / (2 * across + 1)) / (rows - 1), min(j, 2 * across - j) / across];
    });
    // The edges are rolled and sewn by hand.
    for (const j of [0, across]) {
      const edge = Array.from({ length: rows }, (_, i) => at(i, j).lerp(at(i, j ? across - 1 : 1), .1));
      cloth.add('hem', cord(edge, .65), anchors, k => [Math.floor(k / 7) / (rows - 1), j / across]);
    }
  }
  const map = figure.atLeast('trim', 'fitted') ? foulardTile(color, '#d8d0bd') : null;
  cloth.finish({
    silk: { color: map ? '#ffffff' : color, kind: 'fabric', roughness: .42, ...map && { map }, bumpScale: .00004 },
    hem: { color, kind: 'fabric', roughness: .5 },
  });
}

// --- Belt -----------------------------------------------------------------

function belt(context) {
  const { surfaces, figure, options: { color = '#4a2c1c' } } = context, soft = softParts(context, 'belt');
  // Trousers and skirts carry the belt. What hangs over their waistband hides it.
  const lower = ({ material }) => material === 'Garment_bottom', under = surfaces.some(lower) ? surfaces.filter(s => s.material === skin || lower(s)) : surfaces;
  const over = surfaces.filter(s => !under.includes(s));
  const half = 16.5, thick = 3.4, middle = -3, gap = 4.5, count = 128;
  const edges = [middle - half - 1, middle + half + 1];
  const span = PI * 160, limit = 290;
  const outline = surfaces => relief(surfaces, p => {
    const r = Math.hypot(p.x, p.z);
    return r < limit && abs(p.y) < 90 ? [Math.atan2(p.x, p.z) * 160, p.y, r] : null;
  }, [-span - 12, span + 12, -36, 30], 3, 2 * span);
  const girth = outline(under), cloak = outline(over);
  const angle = i => (i < count / 2 ? i : i - count) * tau / count * 160;
  const hidden = p => {
    const a = Math.atan2(p.x, p.z) * 160;
    return !outside && [-3, 0, 8].every(up => cloak(a, p.y + up) > girth(a, p.y + up) - .5);
  };
  // The height at each angle down to which cloth hangs over the belt.
  const ends = over.length ? Array.from({ length: count }, (_, i) => {
    const a = angle(i);
    let y = 22;
    while (y > edges[0] - 6 && cloak(a, y) > girth(a, y) - .5) y -= 1.5;
    return y;
  }) : [];
  // The belt goes over a hem that ends on it all round. Under one that hangs
  // below it in places, it goes up no further than the hem in the others: it
  // stands out more than the cloth and would come through it.
  const outside = ends.length > 0 && ends.every(y => y > edges[0] - 6);
  const hems = ends.length && !outside ? ends.map(y => y === 22 || y <= edges[0] - 6 ? Infinity : y - 1) : null;
  const hemAt = p => {
    const i = Math.round(Math.atan2(p.x, p.z) / tau * count);
    return min(...[-1, 0, 1].map(d => hems[mod(i + d, count)]));
  };
  // A straight wall against the body at each angle, then a taut outline.
  const walls = Array.from({ length: count }, (_, i) => {
    const a = angle(i), heights = [];
    for (let y = edges[0]; y <= edges[1]; y += 3) {
      heights.push([y, girth(a, y)]);
    }
    const slope = clamp((heights.at(-1)[1] - heights[0][1]) / (edges[1] - edges[0]), -.6, .6);
    const base = max(...heights.map(([y, r]) => r - slope * y));
    return edges.map(y => base + slope * y);
  });
  const tighten = () => [0, 1].map(k => taut(walls.map(wall => wall[k] + gap), edges[k]));
  let outlines = tighten();
  // Let it out where it, or the taller buckle, would cut into the cloth under it.
  if (outside) {
    ends.forEach((end, i) => {
      const [low, high] = outlines.map(line => Math.hypot(line[i].x, line[i].z));
      let most = 0;
      for (let y = max(end, edges[0]); y <= edges[1] + 5; y += 1.5) most = max(most, cloak(angle(i), y) + 1.5 - lerp(low, high, (y - edges[0]) / (edges[1] - edges[0])));
      if (most) walls[i] = [low, high].map(r => r + most - gap);
    });
    outlines = tighten();
  }
  const lengths = [0];
  const centre = i => outlines[0][mod(i, count)].clone().add(outlines[1][mod(i, count)]).multiplyScalar(.5);
  for (let i = 0; i < count; i++) lengths.push(lengths[i] + centre(i).distanceTo(centre(i + 1)));
  const around = lengths[count];
  // Take a flat pattern around the waist. x runs along the belt from the
  // buckle to the wearer's left, y up and z out from the inside of the strap.
  const up = new Vector3(), along = new Vector3(), out = new Vector3(), foot = new Vector3();
  const basis = s => {
    s = mod(s, around);
    let i = 0;
    while (lengths[i + 1] < s) i++;
    const t = (s - lengths[i]) / (lengths[i + 1] - lengths[i]);
    const [low, high] = outlines.map(line => line[i].clone().lerp(line[(i + 1) % count], t));
    const tangent = k => centre(k + 1).sub(centre(k - 1)).normalize();
    along.copy(tangent(i)).lerp(tangent(i + 1), t).normalize();
    up.subVectors(high, low).normalize();
    out.crossVectors(along, up).normalize();
    foot.copy(low).addScaledVector(up, middle - edges[0]);
  };
  // Leather does not fold with the crease of the hip, so the pelvis takes over
  // from the thighs.
  const heir = name => name.startsWith('thigh_') ? 'pelvis' : name;
  const ring = soft.anchors({ rows: 40, columns: 2, closeRows: true, smooth: 6, heir, at: (t, u) => {
    basis(t * around);
    return foot.clone().addScaledVector(up, (2 * u - 1) * half);
  } });
  // `grip` fixes a rigid piece to one place on the strap.
  const fit = (name, shape, grip) => {
    const { position, normal } = shape.attributes, p = new Vector3(), n = new Vector3(), places = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i);
      n.fromBufferAttribute(normal, i);
      places.push([mod(grip ?? p.x, around) / around, grip === undefined ? clamp(p.y / half / 2 + .5, 0, 1) : .5]);
      basis(p.x);
      const place = foot.clone().addScaledVector(up, p.y).addScaledVector(out, p.z);
      if (hems && name !== 'stitching') place.addScaledVector(up, -max(0, place.y - max(edges[0], hemAt(place))) / up.y);
      position.setXYZ(i, ...place.toArray());
      normal.setXYZ(i, ...along.clone().multiplyScalar(n.x).addScaledVector(up, n.y).addScaledVector(out, n.z).normalize().toArray());
    }
    if (over.length) {
      const covered = Array.from({ length: position.count }, (_, i) => {
        p.fromBufferAttribute(position, i);
        const hem = hems ? hemAt(p) : Infinity;
        return hidden(p) || hem < edges[0] + 4 || name === 'stitching' && p.y > hem - 1;
      }), index = shape.index.array;
      shape.setIndex([...index].filter((_, k) => [0, 1, 2].some(c => !covered[index[k - k % 3 + c]])));
    }
    soft.add(name, shape, ring, i => places[i]);
  };

  // The profile of the strap as height from the centre, depth and shade. The
  // edges are rounded and burnished, with a line pressed in beside them.
  const face = [[0, 1.2, .40], [.02, 2.2, .42], [.25, 2.85, .5], [.75, 3.22, .72], [1.5, 3.4, .95], [2.05, 3.4, .9], [2.35, 3.02, .55], [2.65, 3.4, .92], [3.4, 3.4, 1], [half * .6, 3.4, 1], [half, 3.4, 1]];
  const profile = [...face.map(([e, z, shade]) => [1 - e / half, z, shade]), ...face.slice(0, -1).reverse().map(([e, z, shade]) => [e / half - 1, z, shade]),
    [-.97, 0, .5], [0, 0, .5], [.97, 0, .5]];
  function strap(samples, width, lift) {
    const shape = sheet(samples.length, profile.length, (i, j) => {
      const [y, z] = profile[j], s = samples[i];
      return point(s, y * width(s), lift(s) + z);
    }, (i, j) => [samples[i] / 34, profile[j % profile.length][0] * half / 34], { closeColumns: true, flip: true });
    const shades = [];
    for (let i = 0; i < samples.length; i++) for (let j = 0; j <= profile.length; j++) {
      const shade = new Color().setScalar(profile[j % profile.length][2]);
      shades.push(...shade.toArray());
    }
    shape.setAttribute('color', new Float32BufferAttribute(shades, 3));
    return shape;
  }
  // The buckle end is closed around its bar. The free end leaves the strap
  // inside the frame, passes over the bar and runs through the keeper.
  const tip = 124, rise = s => (thick + .5) * smoothstep(s, -15, 9) - .1;
  const taper = s => half * (s < tip - 19 ? 1 : sqrt(max(0, 1 - ((s - tip + 19) / 19) ** 2)) * .72 + .28 * max(0, 1 - (s - tip + 19) / 19));
  const loop = Array.from({ length: 169 }, (_, i) => around * i / 168);
  const tail = [...Array.from({ length: 44 }, (_, i) => -16 + i * (tip + 16 - 19) / 43), ...[.3, .55, .75, .88, .96, .995, 1].map(t => tip - 19 + 19 * t)];
  const textured = figure.atLeast('trim', 'fitted'), grain = textured ? leatherTile() : null;
  fit('strap', strap(loop, () => half, () => 0));
  fit('strap', strap(tail, taper, rise));

  // Saddle stitches sunk along both edges, and around the tip of the tail.
  const inset = 4.7, pitch = 4.3;
  const thread = (s, y, z, turn) => {
    // Only the half above the leather.
    const shape = new SphereGeometry(1, 6, 2, 0, tau, 0, PI / 2).rotateX(PI / 2).scale(1.62, .48, .4).rotateZ(turn + .16);
    fit('stitching', shape.translate(s, y, z + thick + .02), s);
  };
  const places = Math.floor((around - tip - 40) / pitch);
  for (const e of [-1, 1]) {
    for (let k = 0; k <= places; k++) thread(-27 - k * pitch, e * (half - inset), 0, 0);
    for (let s = 24; s < tip - 16; s += pitch) thread(s, e * (half - inset), rise(s), 0);
    for (const t of [.18, .42, .62, .79]) {
      const s = tip - 19 + 13.6 * t, w = taper(s + 4) - inset * .62, turn = Math.atan2(taper(s + 4.5) - taper(s + 1.5), 3);
      thread(s, e * w, rise(s), e * turn);
    }
  }

  const pin = 9, holes = [pin - 25, pin, pin + 29, pin + 54, pin - 50].map(s => [s, (s < -20 ? 0 : rise(s)) + thick]);
  // The punch leaves a rounded lip, as dark as the edges.
  for (const [s, z] of holes) {
    fit('holes', new SphereGeometry(1, 20, 6).scale(1.95, 1.95, .08).translate(s, 0, z + .04), s);
    fit('lips', new TorusGeometry(2.05, .3, 8, 24).scale(1, 1, .55).translate(s, 0, z + .03), s);
  }

  // Keeper loop around both layers, cut from the same strap.
  const keeper = crease(sheet(44, 8, (i, j) => {
    const reach = [half + 1, thick + .35], [py, pz, ny, nz] = roundedBox(i / 44, reach[0], reach[1], 1.6);
    const [x, n] = [[-4.6, .5], [-4.1, 1.15], [-3.2, 1.5], [3.2, 1.5], [4.1, 1.15], [4.6, .5], [4.4, 0], [-4.4, 0]][j];
    return point(50 + x, py + ny * n, thick + .5 + pz + nz * n);
  }, () => [0, 0], { closeRows: true, closeColumns: true, flip: true }), .7);
  fit('keeper', keeper, 50);

  // A solid frame with flat faces and chamfers that catch the light. It is
  // lower on the hinge side, where the free end of the belt covers the bar.
  const bar = 1.7, section = [[-bar, -1.3], [-bar, 1], [-bar + .75, 1.75], [bar - .75, 1.75], [bar, 1], [bar, -1.3], [bar - .5, -1.75], [-bar + .5, -1.75]];
  const frame = crease(sheet(96, section.length, (i, j) => {
    const [x, y, nx, ny] = roundedBox(i / 96, 20.5, 20.9, 6.5), [w, z] = section[j];
    return point(x - 3 + nx * w, y + ny * w, lerp(thick + 2.6, thick + .9, smoothstep(x, -20, 20)) + z);
  }, () => [0, 0], { closeRows: true, closeColumns: true, flip: true }));
  // A free roller on the bar that the belt slides over.
  const turned = (length, outline, x, z) => crease(sheet(outline.length, 28, (i, j) => {
    const [y, radius] = outline[i], a = tau * j / 28;
    return point(x + radius * cos(a), y * length, z + radius * sin(a));
  }, () => [0, 0], { closeColumns: true }));
  const roller = turned(17.2, [[-1, 1.6], [-1, 2.55], [-.97, 2.95], [.97, 2.95], [1, 2.55], [1, 1.6]], -23.5, thick + 2.9);
  // The prong comes up through its hole and rests on the roller.
  const path = [[17, 3.4, 1.9], [pin + 2.2, 5.4, 1.9], [pin - 1, 8.7, 2], [pin - 5, 10.1, 2], [0, 10.3, 1.95], [-8, 10.2, 1.8], [-16, 10, 1.65], [-21.5, 9.95, 1.55], [-25, 9.3, 1.5], [-26.6, 8.6, 1.3]];
  const blade = [[-1, -.6], [-1, .25], [-.62, .8], [.62, .8], [1, .25], [1, -.6], [.6, -.8], [-.6, -.8]];
  const prong = crease(sheet(path.length + 2, blade.length, (i, j) => {
    const end = i === 0 || i > path.length, [x, z, w] = path[clamp(i - 1, 0, path.length - 1)], [u, v] = blade[j];
    return point(x, u * w * (end ? .02 : 1), z + v * (end ? .02 : 1));
  }, () => [0, 0], { closeColumns: true }), .8);
  for (const shape of [frame, roller, prong]) fit('buckle', shape, -3);
  const shade = amount => new Color(color).multiplyScalar(amount);
  soft.finish({
    strap: { color, kind: 'leather', roughness: .52, colors: true, ...grain && { map: grain, bumpMap: grain }, bumpScale: .00022 },
    keeper: { color: shade(.8), kind: 'leather', roughness: .46 },
    lips: { color: shade(.42), kind: 'leather', roughness: .42 },
    holes: { color: '#0b0705', kind: 'leather', roughness: .95 },
    stitching: { color: new Color(color).lerp(new Color('#e0cba6'), .38), kind: 'fabric', roughness: .8 },
    buckle: { color: silver, roughness: .3, metalness: .95 },
  });
}

// A rectangle with round corners by its perimeter, with the outward normal.
function roundedBox(t, a, b, radius) {
  const w = a - radius, h = b - radius, arc = tau / 4 * radius, total = 4 * (w + h + arc);
  let d = mod(t, 1) * total;
  for (const [nx, ny, half, corner] of [[1, 0, h, [w, h]], [0, 1, w, [-w, h]], [-1, 0, h, [-w, -h]], [0, -1, w, [w, -h]]]) {
    if (d <= 2 * half) return [nx * a + ny * (half - d), ny * b + nx * (d - half), nx, ny];
    d -= 2 * half;
    if (d <= arc) {
      const angle = Math.atan2(ny, nx) + d / radius;
      return [corner[0] + radius * cos(angle), corner[1] + radius * sin(angle), cos(angle), sin(angle)];
    }
    d -= arc;
  }
  return [a, -h, 1, 0];
}

// The shortest closed line around a star-shaped outline, with rounded corners.
function taut(radii, y) {
  const count = radii.length, at = (r, i) => point(r * sin(tau * i / count), y, r * cos(tau * i / count));
  const rim = radii.map((_, i) => {
    // The support lines of all samples. Keep the farthest crossing of each ray.
    let best = radii[i];
    for (let a = 1; a < count / 2; a++) for (let b = 1; a + b < count / 2; b += 1) {
      const p = radii[mod(i - a, count)], q = radii[mod(i + b, count)], u = tau * a / count, v = tau * b / count;
      best = max(best, p * q * sin(u + v) / (p * sin(u) + q * sin(v)));
    }
    return best;
  });
  const soft = blurRing(rim, 4), short = max(0, ...rim.map((r, i) => r - soft[i]));
  return soft.map((r, i) => at(r + short, i));
}

// --- Brooch and lapel pin -------------------------------------------------

function chestSide(side) {
  if (side !== 'l' && side !== 'r') throw new RangeError("Expected side 'l' or 'r'");
  return side === 'l' ? 1 : -1;
}

// Rest a flat piece on the upper chest, tilted to the surface under it. It
// rides on the fabric at that one point. `add(finish, shape)` takes shapes
// drawn around the origin, facing +z.
function pinned(context, id, { share, y, width, height, gap }) {
  const { local, surfaces, options } = context, soft = softParts(context, id);
  const x = chestSide(options.side ?? 'l') * share * local('upperarm_l').x;
  const depth = frontRelief(surfaces, [x - 45, x + 45, y - 45, y + 45]), samples = [];
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    if (Math.hypot(i, j) <= 4.2) samples.push([i / 4 * width, j / 4 * height]);
  }
  const height0 = samples.map(([u, v]) => depth(x + u, y + v));
  const fit = axis => samples.reduce((sum, p, i) => sum + p[axis] * height0[i], 0) / samples.reduce((sum, p) => sum + p[axis] ** 2, 0);
  const slope = [fit(0), fit(1)], base = max(...samples.map(([u, v], i) => height0[i] - slope[0] * u - slope[1] * v));
  const normal = point(-slope[0], -slope[1], 1).normalize(), up = point(0, 1, 0).addScaledVector(normal, -normal.y).normalize();
  const right = up.clone().cross(normal), bare = bareSkin(surfaces);
  // Bare skin stretches more than cloth under a raised arm.
  const origin = point(x, y, base).addScaledVector(normal, gap + (bare ? 4.5 : 0));
  const grip = soft.anchors({ rows: 1, columns: 1, at: () => origin.clone() });
  return { finish: soft.finish, add(finish, shape) {
    const { position, normal: n } = shape.attributes, place = (p, start) => start.addScaledVector(right, p.x).addScaledVector(up, p.y).addScaledVector(normal, p.z);
    const p = new Vector3();
    for (let i = 0; i < position.count; i++) {
      position.setXYZ(i, ...place(p.fromBufferAttribute(position, i), origin.clone()).toArray());
      n.setXYZ(i, ...place(p.fromBufferAttribute(n, i), new Vector3()).toArray());
    }
    soft.add(finish, shape, grip, () => [0, 0]);
  } };
}

// An oval or round cut stone with a table, two rows of crown facets and a
// shallow pavilion. `a` and `b` are the half axes of the girdle.
function cutStone(a, b, depth, sides) {
  const rings = [[.12, -.42, 0], [1, 0, 0], [.84, .34, .5], [.6, .52, 0]], points = [], faces = [];
  for (const [r, z, offset] of rings) for (let i = 0; i < sides; i++) {
    const angle = tau * (i + offset) / sides;
    points.push([a * r * cos(angle), b * r * sin(angle), depth * z]);
  }
  const id = (ring, i) => ring * sides + mod(i, sides);
  for (let i = 0; i < sides; i++) {
    faces.push([id(0, i), id(0, i + 1), id(1, i)], [id(1, i), id(0, i + 1), id(1, i + 1)]);
    faces.push([id(1, i), id(1, i + 1), id(2, i)], [id(1, i + 1), id(2, i + 1), id(2, i)]);
    faces.push([id(2, i), id(2, i + 1), id(3, i + 1)], [id(2, i), id(3, i + 1), id(3, i)]);
    if (i > 1) faces.push([id(3, 0), id(3, i - 1), id(3, i)], [id(0, 0), id(0, i), id(0, i - 1)]);
  }
  return faceted(points, faces);
}

const oval = (a, b, z, count = 32) => Array.from({ length: count }, (_, i) => point(a * cos(tau * i / count), b * sin(tau * i / count), z));
// A ring or plate of metal from a profile of [offset, height] pairs.
const spun = (a, b, outline, count = 64) => crease(sheet(count, outline.length, (i, j) => {
  const [o, z] = outline[j], angle = tau * i / count;
  return point(max(.01, a + o) * cos(angle), max(.01, b + o) * sin(angle), z);
}, () => [0, 0], { closeRows: true, flip: true }));
const ball = (r, x, y, z) => new SphereGeometry(r, 12, 8).translate(x, y, z);

function brooch(context) {
  const { color = '#16473b' } = context.options;
  const piece = pinned(context, 'brooch', { share: .38, y: 22, width: 11.5, height: 13.5, gap: 2.2 });
  // Upright oval. The stone is 13 by 17 mm and the brooch 22 by 26 mm.
  const metal = [
    spun(7.6, 9.6, [[-7.5, 0], [.5, 0], [.8, .4], [.5, .9], [-3, 1]]),
    spun(6.7, 8.7, [[-.4, 1], [-.3, 3.1], [.1, 3.35], [.45, 3.1], [.75, 1]]),
    // A slim frame stands clear of the setting on short bridges.
    spun(10.3, 12.3, [[-.2, .1], [-.62, .4], [-.62, 1.5], [-.3, 1.85], [.3, 1.85], [.62, 1.5], [.62, .4], [.2, .1]], 96),
  ];
  const claws = 8, grains = 72;
  for (let i = 0; i < claws; i++) {
    const a = tau * (i + .5) / claws, at = (k, z) => point((6.5 + k) * cos(a), (8.5 + k) * sin(a), z);
    metal.push(tube([at(.8, 1), at(.7, 3), at(0, 4.1), at(-.9, 4.45)], .36), ball(.43, ...at(-.9, 4.4).toArray()));
    metal.push(tube([at(1.3, .6), at(3.4, .9)], .42));
  }
  // A row of fine grains along the edge of the setting.
  for (let i = 0; i < grains; i++) {
    const a = tau * i / grains;
    metal.push(new SphereGeometry(.3, 6, 5).translate(7.98 * cos(a), 9.98 * sin(a), .95));
  }
  // The pin on the back with its hinge and catch.
  metal.push(tube([point(-9, 4, -1), point(0, 4, -1.3), point(9, 4, -1)], .4), ball(.9, -9, 4, -.7), ball(.9, 9, 4, -.7));
  for (const shape of metal) piece.add('setting', shape);
  piece.add('stone', cutStone(6.5, 8.5, 5.6, 16).translate(0, 0, 2.5));
  piece.finish({
    setting: { color: gold, metalness: .9, roughness: .25 },
    stone: { color, kind: 'gem', roughness: .05 },
  });
}

function lapelPin(context) {
  const { color = '#1b2b40' } = context.options, radius = 8.4;
  const piece = pinned(context, 'lapel_pin', { share: .38, y: 32, width: 8.6, height: 8.6, gap: 1.2 });
  const dome = r => 1.62 - .34 * (r / radius) ** 2;
  // A sprig in raised wire, its leaves slightly domed.
  const wire = points => tube(points.map(([x, y]) => point(x, y, dome(Math.hypot(x, y)) + .06)), .2);
  const metal = [
    spun(radius, radius, [[-radius, 0], [-.2, 0], [.25, .3], [.3, 1.35], [.05, 1.72], [-.4, 1.72], [-.62, 1.2]], 72),
    wire([[-.9, -6], [-.5, -3.4], [0, 0], [.1, 2.4]]),
    // The post and its clutch are behind the fabric; only the seat shows.
    spun(2.4, 2.4, [[-2.4, -.5], [0, -.5], [.2, 0]], 24),
  ];
  for (const [x, y, turn, size] of [[.1, 2, 0, 3.9], [-.1, .2, .92, 3.7], [0, .4, -.92, 3.7], [-.45, -2.7, 1.1, 3.2], [-.35, -2.5, -1.06, 3.2]]) {
    const edge = t => {
      const a = tau * t, along = size * (1 - cos(a)) / 2, w = size * .25 * sin(a) * (1 - .3 * cos(a + .6));
      return [x - sin(turn) * along + cos(turn) * w, y + cos(turn) * along + sin(turn) * w];
    };
    const ring = Array.from({ length: 20 }, (_, i) => edge(i / 20));
    metal.push(tube(ring.map(([u, v]) => point(u, v, dome(Math.hypot(u, v)) + .08)), .19, true));
    const middle = ring.reduce(([a, b], p) => [a + p[0] / 20, b + p[1] / 20], [0, 0]);
    metal.push(sheet(4, 20, (i, j) => {
      const u = lerp(middle[0], ring[j][0], max(.01, i / 3)), v = lerp(middle[1], ring[j][1], max(.01, i / 3));
      return point(u, v, dome(Math.hypot(u, v)) + .12 + .22 * (1 - (i / 3) ** 2));
    }, () => [0, 0], { closeColumns: true }));
  }
  for (const shape of metal) piece.add('metal', shape);
  piece.add('enamel', sheet(64, 7, (i, j) => {
    const r = max(.01, (radius - .45) * j / 6), a = tau * i / 64;
    return point(r * cos(a), r * sin(a), dome(r));
  }, () => [0, 0], { closeRows: true, flip: true }));
  piece.finish({
    metal: { color: gold, metalness: .9, roughness: .24 },
    enamel: { color, kind: 'enamel', roughness: .16 },
  });
}

// A neckerchief goes round the neck inside a lab coat. A scarf and a pin go on last.
const dressed = { measure: dressedSurfaces }, over = { measure: outermost }, sided = { options: ['side'] };
export const parts = {
  // Hair falls over what is wound round the neck, which goes over a vest.
  knit_scarf: { ...part('knit_scarf', ['neck'], knitScarf, over), beneathHair: 2 },
  neckerchief: { ...part('neckerchief', ['neck'], neckerchief, { ...dressed, ...sided }), beneathHair: 2 },
  belt: part('belt', ['waist'], belt, dressed),
  brooch: part('brooch', ['chest'], brooch, { ...over, ...sided }),
  lapel_pin: part('lapel_pin', ['chest'], lapelPin, { ...over, ...sided }),
};
const scarf = { at: 'neck_01', offset: [0, -.115, .06], az: 14, el: 4, height: .46 };
export const catalog = [
  { id: 'knit_scarf', label: 'Merino scarf', group: 'wraps', family: 'female',
    shots: [{ ...scarf, outfit: 'jacket' }, { ...scarf, outfit: 'tee', az: -32 }, { ...scarf, outfit: 'long', az: 160, offset: [0, -.03, -.02], height: .36 }, { ...scarf, outfit: 'tee', pose: 'turned', az: 60 }] },
  { id: 'neckerchief', label: 'Silk neckerchief', group: 'wraps', family: 'female',
    shots: [{ at: 'neck_01', offset: [0, -.02, .04], az: 22, height: .28 }, { at: 'neck_01', offset: [0, -.02, .04], az: 22, height: .3, outfit: 'jacket' }, { at: 'neck_01', offset: [0, 0, 0], az: 130, height: .26 }] },
  { id: 'belt', label: 'Leather belt', group: 'waist', family: 'male',
    shots: [{ at: 'waist', offset: [0, 0, .09], az: 12, height: .3, outfit: 'shirt' }, { at: 'waist', offset: [.02, 0, .12], az: 18, height: .15, outfit: 'shirt' }, { at: 'waist', az: 120, height: .36, outfit: 'tee' }] },
  { id: 'brooch', label: 'Oval brooch', group: 'pins', family: 'female',
    shots: [{ at: 'chest', offset: [.064, .025, .177], az: 24, height: .09, outfit: 'long' }, { at: 'chest', offset: [.064, .025, .177], az: 12, height: .052, outfit: 'long' }] },
  { id: 'lapel_pin', label: 'Enamel sprig pin', group: 'pins', family: 'male',
    shots: [{ at: 'chest', offset: [.071, .038, .175], az: 24, height: .07, outfit: 'jacket' }, { at: 'chest', offset: [.071, .038, .175], az: 8, height: .03, outfit: 'jacket' }] },
].map(entry => ({ ...entry, shot: entry.shots[0] }));
