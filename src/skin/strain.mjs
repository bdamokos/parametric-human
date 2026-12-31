// How far the surface of the face is pressed together or pulled apart.
//
// For every expression target the difference between the posed and the resting
// surface is measured once, as a stretch tensor on each triangle: the square
// root of FᵀF, minus one. Projected on the direction in which the creases at
// that place open, it leaves three numbers per vertex: pressure across the
// first layer of creases, across the second, and the change of area. The
// shader and `sumStrain` add them up with the weights that move the face.
import { DataTexture, DataUtils, HalfFloatType, NearestFilter, RGBAFormat } from 'three';
import { directions, foldPull, openingAt } from './creases.mjs';
import { chartAt, onHead } from './chart.mjs';
import { contract } from '../contract.mjs';
import { later, pixels } from '../shared/pixels.mjs';

export const COLUMNS = 32; // vertices per row of the table
export const TARGETS = contract.targets.expression.length;
// The two age groups use different smile curves, even with the same morphs.
const tables = [new WeakMap(), new WeakMap()];

/**
 * Strain table of a body: `rows` gives each vertex its place or -1, `values`
 * holds [across first layer, across second layer, area, 0] per target.
 */
export function* strainTable(mesh, names, adult = true) {
  const { geometry, morphTargetDictionary: index } = mesh, deltas = geometry.morphAttributes.position;
  const cache = tables[+adult];
  if (cache.has(deltas)) return cache.get(deltas);
  const { position: { array, count }, uv } = geometry.attributes, p = array.slice(), faces = geometry.index.array;
  const targets = names.map(name => index?.[name]).filter(i => i !== undefined && deltas?.[i]);
  // Nothing moves a face without expressions.
  if (!targets.length) return { first: 0, width: 0, targets, rows: new Int32Array(count).fill(-1), values: new Float32Array(0), count: 0, texture: null };
  const first = Math.min(...targets), width = Math.max(...targets) - first + 1;

  // Corners that share a place count as one vertex across a seam of the map.
  const places = new Map(), place = new Int32Array(count).fill(-1);
  for (let i = 0; i < count; i++) {
    if (!onHead(uv.getX(i), uv.getY(i))) continue;
    const key = Math.round(p[3 * i] * 1e6) + ',' + Math.round(p[3 * i + 1] * 1e6) + ',' + Math.round(p[3 * i + 2] * 1e6);
    if (!places.has(key)) places.set(key, places.size);
    place[i] = places.get(key);
  }
  yield;
  const moved = new Uint8Array(count);
  for (const t of targets) for (let i = 0, d = deltas[t].array; i < count; i++) {
    if (place[i] >= 0 && Math.abs(d[3 * i]) + Math.abs(d[3 * i + 1]) + Math.abs(d[3 * i + 2]) > 1e-6) moved[i] = 1;
  }

  // Resting frames of the triangles that any target moves.
  yield;
  const tris = [], area = new Float64Array(places.size);
  for (let k = 0; k < faces.length; k += 3) {
    if (k % 12288 === 0) yield;
    const [a, b, c] = [faces[k], faces[k + 1], faces[k + 2]];
    if (place[a] < 0 || place[b] < 0 || place[c] < 0 || !(moved[a] || moved[b] || moved[c])) continue;
    const e = [0, 1, 2].map(i => p[3 * b + i] - p[3 * a + i]), f = [0, 1, 2].map(i => p[3 * c + i] - p[3 * a + i]);
    const l = Math.hypot(...e);
    if (l < 1e-7) continue;
    const x = e.map(v => v / l), fx = f[0] * x[0] + f[1] * x[1] + f[2] * x[2], y = f.map((v, i) => v - fx * x[i]), fy = Math.hypot(...y);
    if (fy < 1e-7) continue;
    for (let i = 0; i < 3; i++) y[i] /= fy;
    // Lengths along U and V on this triangle.
    const u1 = uv.getX(b) - uv.getX(a), v1 = uv.getY(b) - uv.getY(a), u2 = uv.getX(c) - uv.getX(a), v2 = uv.getY(c) - uv.getY(a), det = u1 * v2 - u2 * v1, map = Math.abs(det) >= 1e-12 && { e, f, u1, v1, u2, v2, det };
    tris.push({ a, b, c, x, y, l, fx, fy, size: l * fy, map });
    if (map) for (const i of [a, b, c]) area[place[i]] += l * fy;
  }

  yield;
  const rows = new Int32Array(count).fill(-1), used = [], spots = [];
  const rowOf = new Int32Array(places.size).fill(-1);
  for (let i = 0; i < count; i++) {
    if (place[i] < 0 || !area[place[i]]) continue;
    if (rowOf[place[i]] < 0) {
      rowOf[place[i]] = used.push(place[i]) - 1;
      spots.push(chartAt(uv.getX(i), uv.getY(i)));
    }
    rows[i] = rowOf[place[i]];
  }
  const nameOf = Object.fromEntries(names.map(name => [index[name], name])), table = { first, width, targets, rows, count: used.length, texture: null };
  yield* pixels(table, measured, 'values');
  cache.set(deltas, table);
  return table;

  function* measured() {
    // The direction of the creases at each vertex as tangents on the surface.
    const open = new Float64Array(6 * places.size), direction = [0, 1, 1, 0];
    yield* directions(adult);
    for (const { a, b, c, size, map } of tris) if (map) for (const i of [a, b, c]) {
      const { e, f, u1, v1, u2, v2, det } = map, [s0, y0, s1, y1] = openingAt(uv.getX(i), uv.getY(i), direction, adult), at = 6 * place[i];
      for (let j = 0; j < 3; j++) {
        const du = (e[j] * v2 - f[j] * v1) / det, dv = (f[j] * u1 - e[j] * u2) / det;
        open[at + j] += size * (y0 * du - s0 * dv);
        open[at + 3 + j] += size * (y1 * du - s1 * dv);
      }
    }
    for (let i = 0; i < open.length; i += 3) {
      const l = Math.hypot(open[i], open[i + 1], open[i + 2]) || 1;
      for (let j = 0; j < 3; j++) open[i + j] /= l;
    }
    const values = new Float32Array(4 * width * used.length), sum = new Float64Array(6 * places.size);
    for (const t of targets) {
      if (!(t % 8)) yield;
      const d = deltas[t].array;
      sum.fill(0);
      for (const { a, b, c, x, y, l, fx, fy, size } of tris) {
        let xx = 0, yy = 0, xy = 0;
        for (let j = 0; j < 3; j++) {
          const da = d[3 * a + j], g = x[j] + (d[3 * b + j] - da) / l, h = y[j] + (d[3 * c + j] - da - fx * (g - x[j])) / fy;
          xx += g * g;
          yy += h * h;
          xy += g * h;
        }
        const det = Math.sqrt(Math.max(1e-9, xx * yy - xy * xy)), root = Math.sqrt(xx + yy + 2 * det);
        xx = (xx + det) / root - 1;
        yy = (yy + det) / root - 1;
        xy /= root;
        if (Math.abs(xx) + Math.abs(yy) + Math.abs(xy) < 1e-6) continue;
        for (const i of [a, b, c]) for (let layer = 0, at = 6 * place[i]; layer < 2; layer++) {
          const o = at + 3 * layer, nx = open[o] * x[0] + open[o + 1] * x[1] + open[o + 2] * x[2], ny = open[o] * y[0] + open[o + 1] * y[1] + open[o + 2] * y[2];
          sum[3 * place[i] + layer] -= size * (nx * nx * xx + ny * ny * yy + 2 * nx * ny * xy);
          if (!layer) sum[3 * place[i] + 2] += size * (xx + yy);
        }
      }
      used.forEach((at, row) => {
        const o = 4 * (row * width + t - first);
        for (let j = 0; j < 3; j++) values[o + j] = sum[3 * at + j] / area[at];
        const [s, y] = spots[row];
        for (let layer = 0; layer < 2; layer++) {
          const [pull, instead] = foldPull(nameOf[t], s, y, adult, layer);
          values[o + layer] = (1 - instead) * values[o + layer] + pull;
        }
      });
    }
    return values;
  }
}

/**
 * The table as a texture for one figure more. Figures with the same face share
 * it, and the last one to call `release` frees it. Vertex `row` and target `t` lie
 * at (row % 32 * width + t, row / 32).
 */
export function strainTexture(table) {
  const release = () => {
    if (--table.users) return;
    table.texture.dispose();
    table.texture = null;
  };
  table.users = (table.users ?? 0) + 1;
  if (table.texture) return { texture: table.texture, release };
  const { width, count } = table, w = Math.max(1, width) * COLUMNS, h = Math.max(1, Math.ceil(count / COLUMNS));
  const texture = new DataTexture(null, w, h, RGBAFormat, HalfFloatType);
  later(texture.image, () => {
    const data = new Uint16Array(4 * w * h);
    table.values.forEach((v, i) => { data[i] = DataUtils.toHalfFloat(v); });
    return data;
  });
  texture.minFilter = texture.magFilter = NearestFilter;
  texture.needsUpdate = true;
  table.texture = texture;
  return { texture, release };
}

/** The targets at work as pairs of column and weight for the shader, which stops at the first weight of 0. */
export function atWork({ first, targets }, influences, out) {
  let at = 0;
  for (const t of targets) if (influences[t]) {
    out[at++] = t - first;
    out[at++] = influences[t];
  }
  return out.fill(0, at);
}

/** Strain on every vertex for the current weights: the sum the shader makes. */
export function sumStrain(table, influences, links) {
  const { first, width, rows, values } = table, count = links ? links.length / 2 : rows.length, out = new Float32Array(3 * count);
  for (let t = 0; t < width; t++) {
    const w = influences[first + t];
    if (!w) continue;
    for (let i = 0; i < count; i++) for (let k = 0; k < 2; k++) {
      const row = links ? links[2 * i + k] : rows[i];
      if (row < 0) continue;
      const o = 4 * (row * width + t);
      for (let j = 0; j < 3; j++) out[3 * i + j] += .5 * w * values[o + j];
    }
  }
  return out;
}
