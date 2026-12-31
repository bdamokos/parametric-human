// The nearest triangle to a point, for the many thousand times that hair and
// clothes ask for it while a figure is put together. It works on plain numbers.

// The point of a triangle nearest to x, y, z, into `out`. The nine numbers of the
// triangle start at `t[o]`. After Christer Ericson, Real-Time Collision
// Detection, 5.1.5.
export function closestOnTriangle(t, o, x, y, z, out) {
  const ax = t[o], ay = t[o + 1], az = t[o + 2], bx = t[o + 3], by = t[o + 4], bz = t[o + 5], cx = t[o + 6], cy = t[o + 7], cz = t[o + 8];
  const ux = bx - ax, uy = by - ay, uz = bz - az, vx = cx - ax, vy = cy - ay, vz = cz - az;
  let px = x - ax, py = y - ay, pz = z - az;
  const d1 = ux * px + uy * py + uz * pz, d2 = vx * px + vy * py + vz * pz;
  if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return; }
  px = x - bx; py = y - by; pz = z - bz;
  const d3 = ux * px + uy * py + uz * pz, d4 = vx * px + vy * py + vz * pz;
  if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0 && d1 - d3 > 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + ux * v; out[1] = ay + uy * v; out[2] = az + uz * v;
    return;
  }
  px = x - cx; py = y - cy; pz = z - cz;
  const d5 = ux * px + uy * py + uz * pz, d6 = vx * px + vy * py + vz * pz;
  if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + vx * w; out[1] = ay + vy * w; out[2] = az + vz * w;
    return;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    out[0] = bx + (cx - bx) * w; out[1] = by + (cy - by) * w; out[2] = bz + (cz - bz) * w;
    return;
  }
  const denom = 1 / (va + vb + vc), v = vb * denom, w = vc * denom;
  out[0] = ax + ux * v + vx * w; out[1] = ay + uy * v + vy * w; out[2] = az + uz * v + vz * w;
}

// Triangles, nine numbers each, sorted into cells of `size` over the box round
// all of them.
export function triangleCells(corners, size) {
  const count = corners.length / 9, low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity], cell = v => Math.floor(v / size);
  // A ball round each: whoever is further from it can't be near the triangle.
  const balls = new Float64Array(4 * count), spans = new Int32Array(6 * count), seen = new Int32Array(count), spot = new Float64Array(3);
  let query = 0;
  for (let n = 0; n < count; n++) {
    let square = 0;
    for (let k = 0, o = 9 * n; k < 3; k++, o++) {
      const least = Math.min(corners[o], corners[o + 3], corners[o + 6]), most = Math.max(corners[o], corners[o + 3], corners[o + 6]);
      low[k] = Math.min(low[k], spans[6 * n + k] = cell(least));
      high[k] = Math.max(high[k], spans[6 * n + 3 + k] = cell(most));
      balls[4 * n + k] = (least + most) / 2;
      square += (most - least) ** 2 / 4;
    }
    balls[4 * n + 3] = Math.sqrt(square) * (1 + 1e-9) + 1e-9 * size;
  }
  const [lx, ly, lz] = low, [hx, hy, hz] = high, row = hz - lz + 1, slab = row * (hy - ly + 1), first = new Uint32Array(count ? slab * (hx - lx + 1) + 1 : 1);
  function sort(put) {
    for (let n = 0; n < count; n++) {
      const o = 6 * n;
      for (let x = spans[o]; x <= spans[o + 3]; x++) for (let y = spans[o + 1]; y <= spans[o + 4]; y++) for (let z = spans[o + 2]; z <= spans[o + 5]; z++) put((x - lx) * slab + (y - ly) * row + z - lz, n);
    }
  }
  sort(id => { first[id + 1]++; });
  for (let id = 1; id < first.length; id++) first[id] += first[id - 1];
  const list = new Uint32Array(first.at(-1)), free = first.slice();
  sort((id, n) => { list[free[id]++] = n; });
  // How far the cells `n` of one axis lie from a place on it, squared.
  const off = (n, p) => Math.max(n * size - p, p - (n + 1) * size, 0) ** 2;
  // Calls `visit` for each triangle in a ring of cells round a point that could be
  // nearer than `limit.least`, once for every query. With `limit.skip` cells further
  // away than that are left out. That changes the order, and of two triangles equally
  // near the one with the lower `rank` would have come first without it.
  return {
    begin() { query++; },
    ring(px, py, pz, ring, limit, visit) {
      const cx = cell(px), cy = cell(py), cz = cell(pz);
      const rank = n => ((((ring * (hx - lx + 1) + Math.max(spans[6 * n], cx - ring) - lx) * slab) + (Math.max(spans[6 * n + 1], cy - ring) - ly) * row) + Math.max(spans[6 * n + 2], cz - ring) - lz) * count + n;
      for (let x = Math.max(cx - ring, lx), X = Math.min(cx + ring, hx); x <= X; x++) for (let y = Math.max(cy - ring, ly), Y = Math.min(cy + ring, hy); y <= Y; y++) {
        const aside = limit.skip ? off(x, px) + off(y, py) - 1e-9 * size * size : -Infinity;
        if (aside > limit.least ** 2) continue;
        const side = !ring || x === cx - ring || x === cx + ring || y === cy - ring || y === cy + ring, step = side ? 1 : 2 * ring;
        for (let z = side ? Math.max(cz - ring, lz) : cz - ring; z <= cz + ring && z <= hz; z += step) {
          if (z < lz || aside + off(z, pz) > limit.least ** 2) continue;
          const id = (x - lx) * slab + (y - ly) * row + z - lz;
          for (let i = first[id]; i < first[id + 1]; i++) {
            const n = list[i], o = 4 * n;
            if (seen[n] === query) continue;
            seen[n] = query;
            const reach = limit.least + balls[o + 3], bx = balls[o] - px, by = balls[o + 1] - py, bz = balls[o + 2] - pz;
            if (bx * bx + by * by + bz * bz > reach * reach * (1 + 1e-9)) continue;
            closestOnTriangle(corners, 9 * n, px, py, pz, spot);
            visit(n, spot, rank);
          }
        }
      }
    },
  };
}
