// The way the triangles round each point face. No Three.js.

/** Add the faces of `index` to `out` at their corners, as long as twice their area. */
export function facing(points, index, out) {
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2];
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    out[a] += x; out[a + 1] += y; out[a + 2] += z;
    out[b] += x; out[b + 1] += y; out[b + 2] += z;
    out[c] += x; out[c + 1] += y; out[c + 2] += z;
  }
  return out;
}

/** Make every direction in a list one long. */
export function unit(list) {
  for (let i = 0; i < list.length; i += 3) {
    const l = Math.hypot(list[i], list[i + 1], list[i + 2]) || 1;
    list[i] /= l; list[i + 1] /= l; list[i + 2] /= l;
  }
  return list;
}
