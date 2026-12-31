// How far a posed garment reaches in one direction, for loose cloth that hangs
// against it: the end of a sari behind the skirt. The faces are drawn into a small
// map of depths, so the wall moves as smoothly as the garment itself.
import { posedPatch } from './posed-patch.mjs';

const { ceil, floor, max, min } = Math;

/** `width` by `height` metres of map, a depth every `cell`. */
export function clothBehind(mesh, { width = .8, height = .8, cell = .025 } = {}) {
  const patch = posedPatch(mesh), { position } = mesh.geometry.attributes, { count } = position, all = mesh.geometry.index.array;
  // The front of the garment never reaches that far.
  const faces = [], back = [], near = new Uint8Array(count);
  for (let n = 0; n < all.length; n += 3) {
    const face = [all[n], all[n + 1], all[n + 2]];
    if (min(...face.map(i => position.getZ(i))) > .03) continue;
    faces.push(...face);
    for (const i of face) near[i] = 1;
  }
  near.forEach((v, i) => { if (v) back.push(i); });
  const index = Uint32Array.from(faces);
  const cols = ceil(width / cell) + 1, rows = ceil(height / cell) + 1, map = new Float64Array(cols * rows), S = new Float64Array(3 * count), p = [0, 0, 0];
  let O, U, V, W;
  return {
    // A few numbers that tell one shape of it from another.
    signs() { const { array } = mesh.geometry.attributes.position; return Array.from({ length: 90 }, (_, n) => array[floor(n / 90 * array.length)]); },
    // Seen from the middle of the upper edge `o`, with `u` across, `v` down and `w` out.
    // Nothing there reaches less far than `least`.
    update(o, u, v, w, least = 0) {
      O = o; U = u; V = v; W = w;
      patch.refresh();
      for (const i of back) {
        patch.read(i, p, 0);
        const x = p[0] - o.x, y = p[1] - o.y, z = p[2] - o.z;
        S[3 * i] = (x * u.x + y * u.y + z * u.z + width / 2) / cell; S[3 * i + 1] = (x * v.x + y * v.y + z * v.z) / cell; S[3 * i + 2] = x * w.x + y * w.y + z * w.z;
      }
      map.fill(least);
      for (let n = 0; n < index.length; n += 3) {
        const a = 3 * index[n], b = 3 * index[n + 1], c = 3 * index[n + 2];
        if (max(S[a + 2], S[b + 2], S[c + 2]) <= least) continue;
        const ax = S[a], ay = S[a + 1], bx = S[b] - ax, by = S[b + 1] - ay, cx = S[c] - ax, cy = S[c + 1] - ay, area = bx * cy - by * cx;
        if (!area) continue;
        const i0 = max(0, ceil(ax + min(0, bx, cx))), i1 = min(cols - 1, floor(ax + max(0, bx, cx))), j0 = max(0, ceil(ay + min(0, by, cy))), j1 = min(rows - 1, floor(ay + max(0, by, cy)));
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const x = i - ax, y = j - ay, s = (x * cy - y * cx) / area, t = (bx * y - by * x) / area;
          if (s < 0 || t < 0 || s + t > 1) continue;
          const d = S[a + 2] + s * (S[b + 2] - S[a + 2]) + t * (S[c + 2] - S[a + 2]);
          if (d > map[j * cols + i]) map[j * cols + i] = d;
        }
      }
      // Beside its edge the cloth slants off, so that a little step aside is no fall.
      for (let j = 0; j < rows; j++) for (const by of [1, -1]) for (let n = 1; n < cols; n++) {
        const i = j * cols + (by > 0 ? n : cols - 1 - n);
        map[i] = max(map[i], map[i - by] - 1.2 * cell);
      }
    },
    // Out of the garment in that direction, `margin` clear of it.
    clear(P, k, margin) {
      const x = P[k] - O.x, y = P[k + 1] - O.y, z = P[k + 2] - O.z, u = (x * U.x + y * U.y + z * U.z + width / 2) / cell, v = (x * V.x + y * V.y + z * V.z) / cell;
      if (u < 0 || v < 0 || u >= cols - 1 || v >= rows - 1) return;
      const i = floor(u), j = floor(v), s = u - i, t = v - j, n = j * cols + i;
      const a = map[n], b = map[n + 1], c = map[n + cols], d = map[n + cols + 1];
      // Where it slopes away there is more of the margin in this direction.
      const du = ((1 - t) * (b - a) + t * (d - c)) / cell, dv = ((1 - s) * (c - a) + s * (d - b)) / cell, slope = min(4, Math.hypot(1, du, dv));
      const deep = (1 - t) * ((1 - s) * a + s * b) + t * ((1 - s) * c + s * d) + margin * slope - x * W.x - y * W.y - z * W.z;
      if (deep > 0) { P[k] += deep * W.x; P[k + 1] += deep * W.y; P[k + 2] += deep * W.z; }
    },
  };
}
