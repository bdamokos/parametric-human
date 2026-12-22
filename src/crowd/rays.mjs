// Short rays against a triangle soup, through a sparse grid of cells.
export function createRays({ position, index }, size = .01) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], triangles = index.length / 3;
  for (const i of index) for (let k = 0; k < 3; k++) {
    const v = position[3 * i + k];
    if (v < lo[k]) lo[k] = v;
    if (v > hi[k]) hi[k] = v;
  }
  for (let k = 0; k < 3; k++) { lo[k] -= size; hi[k] += size; }
  const [nx, ny, nz] = lo.map((v, k) => Math.max(1, Math.ceil((hi[k] - v) / size)));
  const start = new Uint32Array(nx * ny * nz + 1);
  const cell = (v, k) => Math.floor((v - lo[k]) / size);
  function each(t, visit) {
    const a = 3 * index[3 * t], b = 3 * index[3 * t + 1], c = 3 * index[3 * t + 2];
    const range = k => [cell(Math.min(position[a + k], position[b + k], position[c + k]) - 1e-5, k), cell(Math.max(position[a + k], position[b + k], position[c + k]) + 1e-5, k)];
    const [x0, x1] = range(0), [y0, y1] = range(1), [z0, z1] = range(2);
    for (let z = z0; z <= z1; z++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) visit((z * ny + y) * nx + x);
  }
  for (let t = 0; t < triangles; t++) each(t, id => start[id + 1]++);
  for (let i = 0; i < start.length - 1; i++) start[i + 1] += start[i];
  const fill = start.slice(), list = new Uint32Array(start.at(-1));
  for (let t = 0; t < triangles; t++) each(t, id => { list[fill[id]++] = t; });
  const hit = { t: 0, u: 0, v: 0, triangle: -1 }, stamp = new Uint32Array(triangles);
  let ray = 0;

  // The first triangle from `o` along unit `d` within `reach` that `accept`
  // takes. The result object is reused.
  function cast(ox, oy, oz, dx, dy, dz, reach, accept) {
    const id = ++ray;
    let x = Math.floor((ox - lo[0]) / size), y = Math.floor((oy - lo[1]) / size), z = Math.floor((oz - lo[2]) / size);
    const sx = dx > 0 ? 1 : -1, sy = dy > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const ex = dx ? size / Math.abs(dx) : Infinity, ey = dy ? size / Math.abs(dy) : Infinity, ez = dz ? size / Math.abs(dz) : Infinity;
    let tx = dx ? (lo[0] + (x + (dx > 0)) * size - ox) / dx : Infinity;
    let ty = dy ? (lo[1] + (y + (dy > 0)) * size - oy) / dy : Infinity;
    let tz = dz ? (lo[2] + (z + (dz > 0)) * size - oz) / dz : Infinity;
    let best = reach, found = false, enter = 0;
    while (enter <= best) {
      if (x >= 0 && y >= 0 && z >= 0 && x < nx && y < ny && z < nz) {
        const c = (z * ny + y) * nx + x;
        for (let k = start[c], end = start[c + 1]; k < end; k++) {
          const t = list[k];
          if (stamp[t] === id) continue;
          stamp[t] = id;
          const a = 3 * index[3 * t], b = 3 * index[3 * t + 1], e = 3 * index[3 * t + 2];
          const ax = position[a], ay = position[a + 1], az = position[a + 2];
          const ux = position[b] - ax, uy = position[b + 1] - ay, uz = position[b + 2] - az;
          const vx = position[e] - ax, vy = position[e + 1] - ay, vz = position[e + 2] - az;
          const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx;
          const det = ux * px + uy * py + uz * pz;
          if (det > -1e-14 && det < 1e-14) continue;
          const inv = 1 / det, qx = ox - ax, qy = oy - ay, qz = oz - az, u = (qx * px + qy * py + qz * pz) * inv;
          if (u < -1e-6 || u > 1.000001) continue;
          const rx = qy * uz - qz * uy, ry = qz * ux - qx * uz, rz = qx * uy - qy * ux, v = (dx * rx + dy * ry + dz * rz) * inv;
          if (v < -1e-6 || u + v > 1.000001) continue;
          const s = (vx * rx + vy * ry + vz * rz) * inv;
          if (s < 0 || s >= best || accept && !accept(t, u, v)) continue;
          best = s; found = true;
          hit.t = s; hit.u = u; hit.v = v; hit.triangle = t;
        }
      }
      if (tx < ty && tx < tz) { enter = tx; tx += ex; x += sx; }
      else if (ty < tz) { enter = ty; ty += ey; y += sy; }
      else { enter = tz; tz += ez; z += sz; }
    }
    return found ? hit : null;
  }
  return { cast, lo, hi };
}
