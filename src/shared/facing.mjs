const n = [0, 0, 0];

/** The way a triangle faces, as long as twice its area. Its corners start at `a`, `b` and `c` in `points`. Read the answer before the next call. */
export function facing(points, a, b, c) {
  const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2], vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2];
  n[0] = uy * vz - uz * vy;
  n[1] = uz * vx - ux * vz;
  n[2] = ux * vy - uy * vx;
  return n;
}

/** Adds that of every triangle to its three corners in `sums`, but for those that `skip` names. */
export function facingOf(points, index, sums, skip) {
  for (let k = 0; k < index.length; k += 3) {
    const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
    if (skip?.(a, b, c)) continue;
    facing(points, a, b, c);
    for (let j = 0; j < 3; j++) {
      sums[a + j] += n[j];
      sums[b + j] += n[j];
      sums[c + j] += n[j];
    }
  }
  return sums;
}

/** Brings every three numbers of a list to the length of one. */
export function unit(list) {
  for (let i = 0; i < list.length; i += 3) {
    const l = Math.hypot(list[i], list[i + 1], list[i + 2]) || 1;
    list[i] /= l;
    list[i + 1] /= l;
    list[i + 2] /= l;
  }
  return list;
}
