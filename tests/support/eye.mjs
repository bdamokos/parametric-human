// What an eye far away sees of posed meshes, one ray for every `step` metres: for each
// ray the nearest face, whether it looks at the eye with its outer side, and how far off
// it is. `from` points from the figure to the eye. `use` can leave out faces by a corner.
import { Vector3 } from 'three';
import { placed } from './showing.mjs';

export function eye(meshes, from, { step = .003, use = () => true } = {}) {
  const w = new Vector3(...from).normalize(), u = new Vector3(0, 1, 0).cross(w).normalize(), v = new Vector3().crossVectors(w, u);
  const seen = new Map();
  for (const mesh of meshes) {
    const points = placed(mesh), { array: index } = mesh.geometry.index, flat = new Float32Array(points.length), p = new Vector3();
    for (let i = 0; i < points.length; i += 3) { p.fromArray(points, i); flat[i] = p.dot(u) / step; flat[i + 1] = p.dot(v) / step; flat[i + 2] = p.dot(w); }
    for (let k = 0; k < index.length; k += 3) {
      if (!use(mesh, index[k])) continue;
      const [a, b, c] = [3 * index[k], 3 * index[k + 1], 3 * index[k + 2]], ax = flat[a], ay = flat[a + 1];
      const bx = flat[b] - ax, by = flat[b + 1] - ay, cx = flat[c] - ax, cy = flat[c + 1] - ay, area = bx * cy - by * cx;
      if (Math.abs(area) < 1e-9) continue;
      for (let y = Math.ceil(ay + Math.min(0, by, cy)); y <= ay + Math.max(0, by, cy); y++) for (let x = Math.ceil(ax + Math.min(0, bx, cx)); x <= ax + Math.max(0, bx, cx); x++) {
        const s = ((x - ax) * cy - (y - ay) * cx) / area, t = (bx * (y - ay) - by * (x - ax)) / area;
        if (s < 0 || t < 0 || s + t > 1) continue;
        const near = flat[a + 2] + s * (flat[b + 2] - flat[a + 2]) + t * (flat[c + 2] - flat[a + 2]), key = x * 65536 + y;
        if (!(near <= seen.get(key)?.near)) seen.set(key, { mesh, id: index[k], near, outer: area > 0 });
      }
    }
  }
  return seen;
}
