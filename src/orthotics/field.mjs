// What a figure wears and shows round one part of the body, measured in the
// present pose. A field is a map of distances from a centre line or a centre
// point, so a brace or a mask cut on it lies outside of all it covers. Lengths
// are in metres, in world space.
import { Vector3 } from 'three';
import { isSkin, isWorkwear, wornAs } from '../shared/worn.mjs';

const { abs, atan2, ceil, floor, hypot, max, min, PI } = Math;
export const tau = 2 * PI;
export const vec = (x = 0, y = 0, z = 0) => new Vector3(x, y, z);
export const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (x, a = 0, b = 1) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

/** What a mesh is to a field: 'skin', 'top', 'bottom', 'feet', 'outerwear', or null. A lab
 * coat is outerwear, but an apron or a vest goes on over the field. */
export function slotOf(mesh) {
  const { slot } = wornAs(mesh);
  return isSkin(mesh) ? 'skin' : isWorkwear(mesh) && slot !== 'outerwear' ? null : slot;
}

/**
 * The triangles of a figure near a point that hang on some of its joints, on both
 * levels of detail. `kind(mesh)` names what a mesh is or gives null. Skin that
 * clothes hide counts as well.
 */
export function gather(figure, { centre, radius, joints = null, kind = slotOf }) {
  const names = figure.skeleton.bones.map(bone => bone.name), wanted = names.map(name => !joints || joints(name)), pieces = [], p = vec();
  for (const mesh of new Set(figure.lod.flat())) {
    const what = kind(mesh);
    if (!what) continue;
    const { geometry } = mesh, { position, skinIndex, skinWeight } = geometry.attributes;
    const index = what === 'skin' ? geometry.userData.fullIndex ?? geometry.index : geometry.index, inside = new Int8Array(position.count);
    mesh.updateWorldMatrix(true, false);
    const near = i => {
      if (!inside[i]) {
        let share = mesh.isSkinnedMesh && joints ? 0 : 1;
        if (!share) for (let j = 0; j < 4; j++) if (wanted[skinIndex.getComponent(i, j)]) share += skinWeight.getComponent(i, j);
        inside[i] = share > .35 && mesh.getVertexPosition(i, p).applyMatrix4(mesh.matrixWorld).distanceTo(centre) < radius ? 1 : -1;
      }
      return inside[i] > 0;
    };
    const number = new Map(), triangles = [];
    for (let k = 0; k < index.count; k += 3) {
      const corners = [index.getX(k), index.getX(k + 1), index.getX(k + 2)];
      if (!corners.every(near)) continue;
      for (const i of corners) {
        if (!number.has(i)) number.set(i, number.size);
        triangles.push(number.get(i));
      }
    }
    if (triangles.length) pieces.push({ mesh, what, ids: Uint32Array.from(number.keys()), triangles: Uint32Array.from(triangles), points: new Float32Array(3 * number.size), places: new Float32Array(3 * number.size) });
  }
  return pieces;
}

/** Bring the points of gathered pieces to the present pose. */
export function pose(pieces) {
  const p = vec();
  for (const { mesh, ids, points } of pieces) {
    mesh.updateWorldMatrix(true, false);
    for (let k = 0; k < ids.length; k++) mesh.getVertexPosition(ids[k], p).applyMatrix4(mesh.matrixWorld).toArray(points, 3 * k);
  }
  return pieces;
}

/** A map of `columns` round a circle, or across a fan, by `rows`. */
export class Field {
  constructor(columns, rows, round = true) {
    Object.assign(this, { columns, rows, round, size: columns * rows });
  }
  map(value = 0) { return new Float32Array(this.size).fill(value); }
  column(u) { return this.round ? ((u % this.columns) + this.columns) % this.columns : clamp(u, 0, this.columns - 1); }

  // Draws pieces into a map: the furthest surface of every cell, or the nearest
  // with `least`. `locate(x, y, z, out)` gives the column, the row and the
  // distance, or false for a point that the field doesn't cover.
  draw(pieces, locate, map, least = false) {
    const { columns, rows, round } = this, out = [0, 0, 0], better = least ? min : max;
    for (const { points, places, triangles } of pieces) {
      for (let k = 0; k < places.length; k += 3) {
        if (locate(points[k], points[k + 1], points[k + 2], out) === false) places[k] = NaN;
        else [places[k], places[k + 1], places[k + 2]] = out;
      }
      for (let k = 0; k < triangles.length; k += 3) {
        const a = 3 * triangles[k], b = 3 * triangles[k + 1], c = 3 * triangles[k + 2];
        const au = places[a];
        let bu = places[b], cu = places[c];
        if (round) {
          bu -= columns * Math.round((bu - au) / columns);
          cu -= columns * Math.round((cu - au) / columns);
        }
        const av = places[a + 1], bv = places[b + 1], cv = places[c + 1], left = min(au, bu, cu), right = max(au, bu, cu), top = min(av, bv, cv), foot = max(av, bv, cv);
        if (!(right - left < columns / 3) || !(foot - top < rows / 2)) continue;
        const area = (bu - au) * (cv - av) - (bv - av) * (cu - au), ar = places[a + 2], br = places[b + 2], cr = places[c + 2];
        // Cells that a small triangle slips between still take its corners.
        for (const [u, v, r] of [[au, av, ar], [bu, bv, br], [cu, cv, cr]]) {
          const j = Math.round(v), i = this.column(Math.round(u));
          if (j >= 0 && j < rows) map[j * columns + i] = better(map[j * columns + i], r);
        }
        if (abs(area) < 1e-9) continue;
        for (let v = max(0, ceil(top)); v <= min(rows - 1, floor(foot)); v++) for (let u = ceil(left); u <= floor(right); u++) {
          if (!round && (u < 0 || u >= columns)) continue;
          const s = ((u - au) * (cv - av) - (v - av) * (cu - au)) / area, t = ((bu - au) * (v - av) - (bv - av) * (u - au)) / area;
          if (s < -1e-4 || t < -1e-4 || s + t > 1.0001) continue;
          const at = v * columns + this.column(u);
          map[at] = better(map[at], ar + s * (br - ar) + t * (cr - ar));
        }
      }
    }
    return map;
  }

  // One pass of a blur, along the columns, the rows or both.
  blur(map, across = 1, along = 1) {
    const { columns, rows } = this, to = new Float32Array(map.length), a = .25 * across, b = .25 * along;
    for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
      const at = v * columns, l = this.column(u - 1), r = this.column(u + 1), up = max(0, v - 1) * columns, down = min(rows - 1, v + 1) * columns;
      to[at + u] = (1 - 2 * a - 2 * b) * map[at + u] + a * (map[at + l] + map[at + r]) + b * (map[up + u] + map[down + u]);
    }
    return to;
  }

  // The smooth surface that touches a map from outside, as a stretched sheet would.
  taut(map, passes, across = 1, along = 1) {
    let sheet = map;
    for (let pass = 0; pass < passes; pass++) {
      sheet = this.blur(sheet, across, along);
      if (pass < passes - 3) for (let k = 0; k < sheet.length; k++) sheet[k] = max(sheet[k], map[k]);
    }
    for (let k = 0; k < sheet.length; k++) sheet[k] = max(sheet[k], map[k]);
    return this.blur(this.widest(sheet), .5, .5);
  }
  widest(map) {
    const { columns, rows } = this, to = new Float32Array(map);
    for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
      const at = v * columns, up = max(0, v - 1) * columns, down = min(rows - 1, v + 1) * columns, l = this.column(u - 1), r = this.column(u + 1);
      to[at + u] = max(map[at + u], .5 * (map[at + u] + max(map[at + l], map[at + r], map[up + u], map[down + u])));
    }
    return to;
  }

  // Fill empty cells (0) from their neighbours.
  fill(map) {
    const { columns, rows } = this;
    for (let pass = 0; pass < columns + rows; pass++) {
      const before = new Float32Array(map);
      let empty = 0;
      for (let v = 0; v < rows; v++) for (let u = 0; u < columns; u++) {
        const at = v * columns + u;
        if (before[at]) continue;
        let sum = 0, count = 0;
        for (const k of [v * columns + this.column(u - 1), v * columns + this.column(u + 1), max(0, v - 1) * columns + u, min(rows - 1, v + 1) * columns + u]) if (before[k]) { sum += before[k]; count++; }
        if (count) map[at] = sum / count; else empty++;
      }
      if (!empty) break;
    }
    return map;
  }

  /** A map between its cells. */
  at(map, u, v) {
    const { columns, rows } = this;
    v = clamp(v, 0, rows - 1);
    if (!this.round) u = clamp(u, 0, columns - 1);
    const j = min(floor(v), rows - 2), t = v - j, f = floor(u), s = u - f, i = this.column(f), k = this.column(f + 1), a = j * columns, b = a + columns;
    return lerp(lerp(map[a + i], map[a + k], s), lerp(map[b + i], map[b + k], s), t);
  }
}

export const angleOf = (x, z) => atan2(x, z), length = hypot;
