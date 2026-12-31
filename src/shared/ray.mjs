const e = new Float64Array(6);

/**
 * How far along a ray it first leaves a body, or Infinity. `faces` lists where each triangle starts in `index`, and
 * `points` holds the corners. With an `edge` the triangles reach a little further than their sides.
 */
export function wayOut(points, index, faces, from, way, edge = 0) {
  let best = Infinity;
  for (const f of faces) {
    const a = 3 * index[f], b = 3 * index[f + 1], c = 3 * index[f + 2];
    for (let k = 0; k < 3; k++) {
      e[k] = points[b + k] - points[a + k];
      e[3 + k] = points[c + k] - points[a + k];
    }
    const px = way.y * e[5] - way.z * e[4], py = way.z * e[3] - way.x * e[5], pz = way.x * e[4] - way.y * e[3], det = e[0] * px + e[1] * py + e[2] * pz;
    // Only faces seen from behind: the ray comes from the flesh.
    if (det > -1e-14) continue;
    const x = from.x - points[a], y = from.y - points[a + 1], z = from.z - points[a + 2], u = (x * px + y * py + z * pz) / det;
    if (u < -edge || u > 1 + edge) continue;
    const qx = y * e[2] - z * e[1], qy = z * e[0] - x * e[2], qz = x * e[1] - y * e[0], v = (way.x * qx + way.y * qy + way.z * qz) / det;
    if (v < -edge || u + v > 1 + edge) continue;
    const t = (e[3] * qx + e[4] * qy + e[5] * qz) / det;
    if (t > 0 && t < best) best = t;
  }
  return best;
}
