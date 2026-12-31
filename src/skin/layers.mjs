// What belongs to one body alone: its veins and marks. Each is painted on the
// fitted skin in metres, so it keeps its size on every build and crosses the
// seams of the UV map without a break. Only the parts of the map that carry
// something get a picture, in one array texture with two layers for each part.
import { DataArrayTexture, LinearFilter, LinearMipmapLinearFilter, Matrix4, RGBAFormat, Vector3 } from 'three';
import { fittedPositions } from '../garment.mjs';
import { plain, samePlace } from '../geometry.mjs';
import { finish } from '../shared/pose-grid.mjs';
import { raster } from './raster.mjs';
import { BLOOD } from './tone.mjs';

const { abs, ceil, exp, floor, hypot, max, min, round, sqrt } = Math;
export const PARTS = 16;    // most parts of the map that one figure can use
export const BLOODY = 4, VEINY = 6;  // most blood, and most of a vein, that a texel adds or takes away
export const PIGMENT = 3;  // most melanin that a texel adds or takes away
// What thick dead skin takes from each channel. Keratin is yellow, which neither pigment can give.
export const HORN = [-.04, .05, .42];
// Metres of height to one unit of UV at full scale. Each part takes what its steepest place needs.
const SLOPE = .8, STEEPEST = 3;
// Metres between the samples of paint on a coarse body.
const SAMPLE = .0035;

/** The fitted skin in its bind pose: points, smooth normals, joints and what each bone holds. */
export const skinSurface = (mesh, skeleton) => finish(readSurface(mesh, skeleton));
export function* readSurface(mesh, skeleton) {
  const { index, attributes: { position, uv, skinIndex, skinWeight } } = mesh.geometry, points = fittedPositions(mesh), n = position.count;
  const same = samePlace(plain(position));
  const normals = new Float32Array(3 * n), [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  for (let f = 0; f < index.count; f += 3) {
    if (f % 24576 === 0) yield;
    const t = [0, 1, 2].map(k => index.getX(f + k));
    a.fromArray(points, 3 * t[0]);
    b.fromArray(points, 3 * t[1]).sub(a);
    c.fromArray(points, 3 * t[2]).sub(a);
    b.cross(c);
    for (const i of t) for (let k = 0; k < 3; k++) normals[3 * same[i] + k] += b.getComponent(k);
  }
  yield;
  for (let i = 0; i < n; i++) (same[i] === i ? a.fromArray(normals, 3 * i).normalize() : a.fromArray(normals, 3 * same[i])).toArray(normals, 3 * i);
  const toMesh = mesh.bindMatrix.clone().invert(), joints = new Map(skeleton.bones.map((bone, i) =>
    [bone.name, new Vector3().setFromMatrixPosition(new Matrix4().copy(skeleton.boneInverses[i]).invert().premultiply(toMesh))]));
  const names = skeleton.bones.map(bone => bone.name);
  /** Triangles that hang mostly on the bones a pattern names. */
  const held = pattern => {
    const own = names.map(name => pattern.test(name)), out = [];
    const share = i => [0, 1, 2, 3].reduce((sum, k) => sum + (own[skinIndex.getComponent(i, k)] ? skinWeight.getComponent(i, k) : 0), 0);
    const inside = Float32Array.from({ length: n }, (_, i) => share(i));
    for (let f = 0; f < index.count; f += 3) if (inside[index.getX(f)] + inside[index.getX(f + 1)] + inside[index.getX(f + 2)] > 1) out.push(f);
    return out;
  };
  /** Name and weight of the bones that carry a vertex. */
  const bonesOf = i => [0, 1, 2, 3].filter(k => skinWeight.getComponent(i, k) > 0).map(k => [names[skinIndex.getComponent(i, k)], skinWeight.getComponent(i, k)]);
  return { points, normals, joints, held, bonesOf, uv, index, position, same };
}

// A ray in the middle plane runs along the edges there and must not slip between two triangles.
const EDGE = 1e-6;
// The triangles that many rays ask: a corner, two sides and the square of the longer one.
const packs = new WeakMap(), WIDE = 10;
function pack({ points, index }, faces) {
  const out = new Float64Array(WIDE * faces.length);
  packs.set(faces, out);
  faces.forEach((f, n) => {
    const [a, b, c] = [0, 1, 2].map(k => 3 * index.getX(f + k)), side = i => [0, 1, 2].map(k => points[i + k] - points[a + k]), sides = [side(b), side(c)];
    out.set([...points.subarray(a, a + 3), ...sides.flat(), 1.002 * max(...sides.map(([x, y, z]) => x * x + y * y + z * z))], WIDE * n);
  });
  return out;
}

/** Where a ray from inside the body leaves it through one of the triangles, or null. */
export function exit(surface, faces, from, way) {
  const e = packs.get(faces) ?? pack(surface, faces), long = way.lengthSq();
  let best = Infinity;
  for (let o = 0; o < e.length; o += WIDE) {
    const x = from.x - e[o], y = from.y - e[o + 1], z = from.z - e[o + 2];
    // Most triangles lie further off the ray than they are wide.
    if ((y * way.z - z * way.y) ** 2 + (z * way.x - x * way.z) ** 2 + (x * way.y - y * way.x) ** 2 > e[o + 9] * long) continue;
    const px = way.y * e[o + 8] - way.z * e[o + 7], py = way.z * e[o + 6] - way.x * e[o + 8], pz = way.x * e[o + 7] - way.y * e[o + 6], det = e[o + 3] * px + e[o + 4] * py + e[o + 5] * pz;
    // Only faces seen from behind: the ray comes from the flesh.
    if (det > -1e-14) continue;
    const u = (x * px + y * py + z * pz) / det;
    if (u < -EDGE || u > 1 + EDGE) continue;
    const qx = y * e[o + 5] - z * e[o + 4], qy = z * e[o + 3] - x * e[o + 5], qz = x * e[o + 4] - y * e[o + 3], v = (way.x * qx + way.y * qy + way.z * qz) / det;
    if (v < -EDGE || u + v > 1 + EDGE) continue;
    const t = (e[o + 6] * qx + e[o + 7] * qy + e[o + 8] * qz) / det;
    if (t > 0 && t < best) best = t;
  }
  return best < Infinity ? from.clone().addScaledVector(way, best) : null;
}

/**
 * Collect paint for a surface. Each item has `spots`, a list of `[x, y, z, reach]`
 * that cover it, and `paint(p, n, out, near, texel, corners, weights)`, which adds to `out`:
 * melanin, blood, vein, height in metres, gloss, lost pores, lost colour of the hairs, dead skin and
 * where a changing sheen lies. `near` lists the spots close to `p`, `texel` is the width of a texel there in millimetres: anything narrower turns into
 * steps. `corners` and `weights` are the triangle under it.
 * An item that is `small` gets no part of the map here: tiles.mjs has room for it.
 * Items over large areas with fine detail are `wide`: the largest part of the map in one picture.
 * Together they take away no more than the `melanin` that the skin has. An item with
 * `sharp` has lines finer than a texel of a large part, so parts are cut into smaller ones.
 */
export const skinLayers = (surface, items, melanin) => finish(layering(surface, items, melanin));
export function* layering(surface, items, melanin = PIGMENT) {
  if (!items.length) return null;
  const { points, normals, uv, index } = surface, cell = .02, grid = new Map(), id = (x, y, z) => (x * 73856093 ^ y * 19349663 ^ z * 83492791) >>> 0;
  items.forEach((item, k) => item.spots.forEach(([x, y, z, reach], spot) => {
    const r = reach + .004;
    for (let i = floor((x - r) / cell); i <= floor((x + r) / cell); i++) for (let j = floor((y - r) / cell); j <= floor((y + r) / cell); j++) for (let l = floor((z - r) / cell); l <= floor((z + r) / cell); l++) {
      const key = id(i, j, l);
      if (!grid.has(key)) grid.set(key, new Map());
      const cell = grid.get(key);
      if (!cell.has(k)) cell.set(k, []);
      if (cell.get(k).at(-1) !== spot) cell.get(k).push(spot);
    }
  }));
  for (const [key, found] of grid) grid.set(key, [...found].map(([k, spots]) => ({ paint: items[k].paint, spots, item: items[k], small: !!items[k].small })));
  const at = (x, y, z) => grid.get(id(floor(x / cell), floor(y / cell), floor(z / cell)));
  // Whether paint can reach a triangle. An item with a normal `n` leaves out skin that turns away
  // from it by more than `facing`, such as the back of a limb, which often lies elsewhere on the map.
  const reached = (t, p, { spots, item: { n, facing, spots: all } }) => {
    if (n && facing !== undefined && t.every(i => normals[3 * i] * n.x + normals[3 * i + 1] * n.y + normals[3 * i + 2] * n.z < facing)) return false;
    const edge = max(...p.map((a, k) => hypot(a[0] - p[(k + 1) % 3][0], a[1] - p[(k + 1) % 3][1], a[2] - p[(k + 1) % 3][2])));
    return spots.some(k => p.some(q => hypot(q[0] - all[k][0], q[1] - all[k][1], q[2] - all[k][2]) < 1.05 * all[k][3] + .004 + edge));
  };
  // Triangles with something on them, joined where they share a vertex.
  const faces = [], parent = new Map(), root = i => {
    while (parent.get(i) !== i) i = parent.get(i);
    return i;
  };
  for (let f = 0; f < index.count; f += 3) {
    if (f % 24576 === 0) yield;
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)];
    // Most of the skin has nothing on it.
    if (!t.some(i => at(points[3 * i], points[3 * i + 1], points[3 * i + 2])) && !at(...[0, 1, 2].map(k => (points[3 * t[0] + k] + points[3 * t[1] + k] + points[3 * t[2] + k]) / 3))) continue;
    const p = t.map(i => points.subarray(3 * i, 3 * i + 3));
    const near = new Set([...p, [0, 1, 2].map(k => (p[0][k] + p[1][k] + p[2][k]) / 3)].map(q => at(...q))), found = [...near].flatMap(items => items ?? []).filter(item => reached(t, p, item));
    if (!found.length) continue;
    faces.push(...t);
    if (found.every(({ small }) => small)) continue;
    t.forEach(i => parent.has(i) || parent.set(i, i));
    for (const i of t.slice(1)) parent.set(root(i), root(t[0]));
  }
  yield;
  const boxes = new Map();
  for (const i of parent.keys()) {
    const key = root(i), u = uv.getX(i), v = uv.getY(i), box = boxes.get(key) ?? [1, 1, 0, 0];
    boxes.set(key, [min(box[0], u), min(box[1], v), max(box[2], u), max(box[3], v)]);
  }
  // A field may run the length of a limb, and patches may meet. Cut into pieces, they leave a fine picture for everything there.
  const most = min(...items.map(item => item.wide || Infinity));
  if (most < 1) for (const [key, [a, b, c, d]] of [...boxes]) {
    const across = ceil((c - a) / most), up = ceil((d - b) / most);
    if (across * up < 2) continue;
    boxes.delete(key);
    for (let f = 0; f < faces.length; f += 3) {
      if (root(faces[f]) !== key) continue;
      const t = [faces[f], faces[f + 1], faces[f + 2]], us = t.map(i => uv.getX(i)), vs = t.map(i => uv.getY(i));
      const piece = [key, floor(across * (min(...us) - a) / (c - a)), floor(up * (min(...vs) - b) / (d - b))].join(), box = boxes.get(piece) ?? [1, 1, 0, 0];
      boxes.set(piece, Object.assign([min(box[0], ...us), min(box[1], ...vs), max(box[2], ...us), max(box[3], ...vs)], { piece: true }));
    }
  }
  // Join what overlaps, then what grows least, until the shader can hold them.
  const parts = [...boxes.values()], both = (a, b) => [min(a[0], b[0]), min(a[1], b[1]), max(a[2], b[2]), max(a[3], b[3])];
  const area = ([a, b, c, d]) => max(c - a, d - b) ** 2;
  for (;;) {
    let least = Infinity, pair;
    for (let i = 0; i < parts.length; i++) for (let j = 0; j < i; j++) {
      // Two pieces of one field overlap a little and stay apart as long as there is room.
      if (parts[i].piece && parts[j].piece && parts.length <= PARTS) continue;
      const grown = area(both(parts[i], parts[j])) - area(parts[i]) - area(parts[j]);
      if (grown < least) [least, pair] = [grown, [i, j]];
    }
    if (!pair || (least > 0 && parts.length <= PARTS)) break;
    parts[pair[1]] = both(parts[pair[0]], parts[pair[1]]);
    parts.splice(pair[0], 1);
  }
  if (items.some(item => item.sharp)) parts.splice(0, Infinity, ...tiles(parts, faces, uv));
  const windows = parts.map(([a, b, c, d]) => {
    const size = max(c - a, d - b) * 1.03 + 2e-3;
    return { u: .5 * (a + c - size), v: .5 * (b + d - size), size };
  });
  const p = new Float64Array(3), n = new Float64Array(3), ab = new Float64Array(3), ac = new Float64Array(3), out = new Float64Array(9);
  /** Call `visit(texel, out, bare)` for each texel of a window. `bare` ones carry nothing. */
  // Millimetres of skin along one unit of the map, on this triangle.
  const spread = ([a, b, c]) => {
    for (let k = 0; k < 3; k++) {
      ab[k] = points[3 * b + k] - points[3 * a + k];
      ac[k] = points[3 * c + k] - points[3 * a + k];
    }
    const flat = (uv.getX(b) - uv.getX(a)) * (uv.getY(c) - uv.getY(a)) - (uv.getX(c) - uv.getX(a)) * (uv.getY(b) - uv.getY(a));
    return 1000 * sqrt(hypot(ab[1] * ac[2] - ab[2] * ac[1], ab[2] * ac[0] - ab[0] * ac[2], ab[0] * ac[1] - ab[1] * ac[0]) / max(1e-12, abs(flat)));
  };
  // `large` leaves out the small items.
  const scan = (window, width, visit, large = false) => {
    const last = [-1, -1, -1];
    let wide = 0;
    raster(uv, faces, window, width, (texel, t, w) => {
      for (let k = 0; k < 3; k++) p[k] = w[0] * points[3 * t[0] + k] + w[1] * points[3 * t[1] + k] + w[2] * points[3 * t[2] + k];
      out.fill(0);
      const near = at(p[0], p[1], p[2]);
      if (!near) return visit(texel, out, true);
      for (let k = 0; k < 3; k++) n[k] = w[0] * normals[3 * t[0] + k] + w[1] * normals[3 * t[1] + k] + w[2] * normals[3 * t[2] + k];
      if (t.some((i, k) => i !== last[k])) {
        wide = spread(t) * window.size / width;
        for (let k = 0; k < 3; k++) last[k] = t[k];
      }
      for (const { paint, spots, small } of near) if (!large || !small) paint(p, n, out, spots, wide, t, w);
      out[0] = max(out[0], -melanin);
      visit(texel, out, false);
    });
  };
  return { windows, scan };
}

// Cut boxes into squares as small as the number of parts allows, without the empty ones.
function tiles(boxes, faces, uv) {
  const cut = size => boxes.flatMap(([a, b, c, d]) => {
    const wide = max(1, ceil((c - a) / size - 1e-6)), tall = max(1, ceil((d - b) / size - 1e-6)), used = new Map();
    for (let f = 0; f < faces.length; f += 3) {
      const u = [0, 1, 2].map(k => uv.getX(faces[f + k])), v = [0, 1, 2].map(k => uv.getY(faces[f + k])), low = [min(...u), min(...v)], high = [max(...u), max(...v)];
      if (low[0] < a || low[1] < b || high[0] > c || high[1] > d) continue;
      const w = (c - a) / wide, h = (d - b) / tall, at = (x, from, step, most) => max(0, min(most - 1, floor((x - from) / step)));
      for (let i = at(low[0], a, w, wide); i <= at(high[0], a, w, wide); i++) for (let j = at(low[1], b, h, tall); j <= at(high[1], b, h, tall); j++) {
        // Only what lies in this square counts for its outline.
        const box = used.get(i * tall + j) ?? [1, 1, 0, 0];
        used.set(i * tall + j, [min(box[0], max(low[0], a + i * w)), min(box[1], max(low[1], b + j * h)), max(box[2], min(high[0], a + (i + 1) * w)), max(box[3], min(high[1], b + (j + 1) * h))]);
      }
    }
    return [...used.values()];
  });
  let best = boxes, size = max(...boxes.map(([a, b, c, d]) => max(c - a, d - b)));
  for (; size > .02; size *= .94) {
    const next = cut(size);
    if (next.length <= PARTS) best = next;
  }
  return best;
}

/**
 * The colour factor of the paint at every vertex, for a body too coarse for pictures of its own.
 * A patch is often smaller than the triangles there. So each triangle is sampled all over, and the
 * vertices take the values whose blend across it comes closest to the samples: the patch keeps
 * its place, its size and its strength, whichever vertices happen to lie in it.
 */
export function vertexPaint(surface, items, colour, tint, filter) {
  const { points, normals, index, same } = surface, out = new Float64Array(9), p = new Float64Array(3), n = new Float64Array(3);
  const pull = new Map(), blends = [], at = i => {
    if (!pull.has(i)) pull.set(i, { all: 0, sum: [0, 0, 0], value: [0, 0, 0], low: [Infinity, Infinity, Infinity], high: [-Infinity, -Infinity, -Infinity] });
    return pull.get(i);
  };
  const far = (i, j) => hypot(points[3 * i] - points[3 * j], points[3 * i + 1] - points[3 * j + 1], points[3 * i + 2] - points[3 * j + 2]);
  for (let f = 0; f < index.count; f += 3) {
    const t = [index.getX(f), index.getX(f + 1), index.getX(f + 2)], [a, b, c] = t, edge = max(far(a, b), far(b, c), far(c, a));
    const near = [], [x0, y0, z0] = [0, 1, 2].map(k => (points[3 * a + k] + points[3 * b + k] + points[3 * c + k]) / 3);
    for (const { spots, paint } of items) {
      const close = [];
      for (let i = 0; i < spots.length; i++) if ((x0 - spots[i][0]) ** 2 + (y0 - spots[i][1]) ** 2 + (z0 - spots[i][2]) ** 2 <= (spots[i][3] + .67 * edge) ** 2) close.push(i);
      if (close.length) near.push({ spots, paint, close });
    }
    if (!near.length) continue;
    const u = [0, 1, 2].map(k => points[3 * b + k] - points[3 * a + k]), v = [0, 1, 2].map(k => points[3 * c + k] - points[3 * a + k]);
    const many = max(2, min(8, ceil(edge / SAMPLE))), share = hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / many ** 2, corners = t.map(i => at(same[i]));
    // The middles of the small triangles that it falls into.
    for (let i = 0; i < many; i++) for (let j = 0; j < 2 * (many - i) - 1; j++) {
      const flip = j % 2, w1 = (i + (flip ? 2 : 1) / 3) / many, w2 = ((j >> 1) + (flip ? 2 : 1) / 3) / many, w = [1 - w1 - w2, w1, w2];
      for (let k = 0; k < 3; k++) {
        p[k] = w[0] * points[3 * a + k] + w[1] * points[3 * b + k] + w[2] * points[3 * c + k];
        n[k] = w[0] * normals[3 * a + k] + w[1] * normals[3 * b + k] + w[2] * normals[3 * c + k];
      }
      out.fill(0);
      for (const { spots, paint, close } of near) if (close.some(i => (p[0] - spots[i][0]) ** 2 + (p[1] - spots[i][1]) ** 2 + (p[2] - spots[i][2]) ** 2 <= spots[i][3] ** 2)) paint(p, n, out, close, 1000 * edge / many);
      const seen = [0, 1, 2].map(k => exp(-out[0] * filter[k] - out[1] * BLOOD[k] - out[2] * tint[k] - out[7] * HORN[k]));
      corners.forEach((corner, j) => {
        corner.all += share * w[j];
        for (let k = 0; k < 3; k++) {
          corner.sum[k] += share * w[j] * seen[k];
          corner.low[k] = min(corner.low[k], seen[k]);
          corner.high[k] = max(corner.high[k], seen[k]);
        }
      });
    }
    blends.push([corners, share * many ** 2]);
  }
  const all = [...pull.values()];
  for (const one of all) one.value = one.sum.map(x => x / max(one.all, 1e-30));
  // The mean round a vertex alone would wash a patch out. A few steps towards the least square error bring its edge back.
  for (let step = 0; step < 6; step++) {
    for (const one of all) one.left = [...one.sum];
    for (const [corners, size] of blends) for (let k = 0; k < 3; k++) {
      const sum = corners[0].value[k] + corners[1].value[k] + corners[2].value[k];
      for (const corner of corners) corner.left[k] -= size * (sum + corner.value[k]) / 12;
    }
    for (const one of all) for (let k = 0; k < 3; k++) one.value[k] = max(one.low[k], min(one.high[k], one.value[k] + one.left[k] / max(one.all, 1e-30)));
  }
  for (let i = 0; i < same.length; i++) {
    const one = pull.get(same[i]);
    if (one) for (let k = 0; k < 3; k++) colour[3 * i + k] *= one.value[k];
  }
}

const code = (x, span) => round(127.5 + 127.5 * max(-1, min(1, x / span)));
// Fine steps for a faint flush and wide ones for a wound. The shader squares it.
const root = (x, span) => code(Math.sign(x) * sqrt(abs(x) / span), 1);

/**
 * The picture for the shader: colour and gloss in the even layers, slopes, lost
 * pores and the cover of a changing sheen or dead skin in the odd ones. `raise` makes up for shadows that only a finer level casts.
 * `slopes` tells the full scale of the slopes in each part.
 */
export function layerTexture({ windows, scan }, width, raise = 1) {
  const texels = width * width, data = new Uint8Array(8 * texels * windows.length), height = new Float32Array(texels), rise = new Float32Array(2 * texels), seen = new Uint8Array(texels);
  const slopes = windows.map((window, part) => {
    const first = 8 * texels * part, second = first + 4 * texels, step = 2 * window.size / width;
    for (let i = 0; i < 4 * texels; i++) data[first + i] = 128;
    for (let i = 0; i < 4 * texels; i++) data[second + i] = i % 4 < 2 ? 128 : 0;
    height.fill(0);
    seen.fill(0);
    scan(window, width, (i, out, bare) => {
      seen[i] = 1;
      height[i] = 0;
      if (bare) return;
      const o = first + 4 * i;
      data[o] = code(out[0], PIGMENT);
      data[o + 1] = root(out[1], BLOODY);
      data[o + 2] = root(out[2], VEINY);
      data[o + 3] = code(out[4], 1);
      data[second + 4 * i + 2] = round(255 * max(0, min(1, out[5])));
      // The two share a channel. A patch with a sheen shows no dead skin.
      data[second + 4 * i + 3] = round(255 * max(0, min(1, out[8] || out[7])));
      height[i] = raise * out[3];
    });
    let most = 0;
    rise.fill(0);
    for (let j = 0; j < width; j++) for (let i = 0; i < width; i++) {
      const o = j * width + i;
      if (!seen[o]) continue;
      const own = height[o], right = i < width - 1 && seen[o + 1] ? height[o + 1] : own, left = i && seen[o - 1] ? height[o - 1] : own;
      const above = j < width - 1 && seen[o + width] ? height[o + width] : own, below = j && seen[o - width] ? height[o - width] : own;
      // At the rim of the picture there is only one side to compare with.
      rise[2 * o] = (right - left) / (i && i < width - 1 ? step : .5 * step);
      rise[2 * o + 1] = (above - below) / (j && j < width - 1 ? step : .5 * step);
      most = max(most, abs(rise[2 * o]), abs(rise[2 * o + 1]));
    }
    const span = max(SLOPE, min(STEEPEST, most));
    for (let o = 0; o < 2 * texels; o++) if (rise[o]) data[second + 4 * (o >> 1) + o % 2] = code(rise[o], span);
    return span;
  });
  const texture = new DataArrayTexture(data, width, width, 2 * windows.length);
  texture.format = RGBAFormat;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return { texture, slopes };
}
