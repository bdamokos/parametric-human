// How many times the usual cost it takes to close a hole or a handle.
const closing = 16;

// Quadric edge collapse (Garland and Heckbert 1997). The
// error of each vertex is scaled by `importance`, and collapses across a
// change of skinning cost extra, so joints keep the rows they bend along.
// Open edges and lines between different `label`s, such as a hem, keep their
// place. Holes and handles stay as long as that is worth the triangles: the
// spokes of a wheel go before the person beside it loses their shape.
//
// `poses` holds where the same points are at other moments, NaN where that says
// nothing new. An edge costs what it does in the worst of them: a strap that is
// straight now keeps the points with which it bends round a belly later.
export function simplify({ position, index, poses = [] }, target, { importance, apart, label } = {}) {
  const n = position.length / 3, tri = Uint32Array.from(index), faces = tri.length / 3;
  const alive = new Uint8Array(faces).fill(1), gone = new Uint8Array(n), into = Int32Array.from({ length: n }, (_, v) => v), version = new Uint32Array(n);
  const around = Array.from({ length: n }, () => []), edges = new Map(), rim = new Uint8Array(n), key = (a, b) => (a < b ? a * n + b : b * n + a);
  for (let k = 0; k < tri.length; k++) {
    const id = key(tri[k], tri[k % 3 === 2 ? k - 2 : k + 1]);
    edges.set(id, (edges.get(id) ?? 0) + 1);
  }
  for (let t = 0; t < faces; t++) {
    const corners = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
    if (new Set(corners).size < 3) alive[t] = 0;
    else for (const v of corners) around[v].push(t);
  }
  // The planes that each point stands for, and with them the error of any other place.
  const planes = from => {
    const p = Float64Array.from(from), Q = new Float64Array(10 * n);
    for (let t = 0; t < faces; t++) {
      const [a, b, c] = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
      const ux = p[3 * b] - p[3 * a], uy = p[3 * b + 1] - p[3 * a + 1], uz = p[3 * b + 2] - p[3 * a + 2];
      const vx = p[3 * c] - p[3 * a], vy = p[3 * c + 1] - p[3 * a + 1], vz = p[3 * c + 2] - p[3 * a + 2];
      let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
      const l = Math.hypot(x, y, z);
      if (!alive[t] || !(l >= 1e-14)) continue;
      x /= l; y /= l; z /= l;
      const d = -(x * p[3 * a] + y * p[3 * a + 1] + z * p[3 * a + 2]), w = l * (importance ? importance(a, b, c) : 1);
      const k = [x * x, x * y, x * z, x * d, y * y, y * z, y * d, z * z, z * d, d * d];
      for (const v of [a, b, c]) for (let i = 0; i < 10; i++) Q[10 * v + i] += w * k[i];
      const mixed = label && (label[a] !== label[b] || label[b] !== label[c]);
      for (const [v, u] of [[a, b], [b, c], [c, a]]) {
        const open = edges.get(key(v, u)) === 1;
        if (open) rim[v] = rim[u] = 1;
        else if (!mixed || label[v] !== label[u]) continue;
        // A plane along this edge, square to the surface.
        const ex = p[3 * u] - p[3 * v], ey = p[3 * u + 1] - p[3 * v + 1], ez = p[3 * u + 2] - p[3 * v + 2], le = Math.hypot(ex, ey, ez) || 1;
        const nx = (ey * z - ez * y) / le, ny = (ez * x - ex * z) / le, nz = (ex * y - ey * x) / le, nd = -(nx * p[3 * v] + ny * p[3 * v + 1] + nz * p[3 * v + 2]);
        const m = [nx * nx, nx * ny, nx * nz, nx * nd, ny * ny, ny * nz, ny * nd, nz * nz, nz * nd, nd * nd];
        for (const o of [v, u]) for (let i = 0; i < 10; i++) Q[10 * o + i] += (open ? 4 : 1) * w * m[i];
      }
    }
    return { p, Q, best: [0, 0, 0] };
  };
  const now = planes(position), { p, best } = now, later = poses.map(planes), known = ({ p }, v) => !Number.isNaN(p[3 * v]);
  const q = new Float64Array(10);
  const error = (x, y, z) => q[0] * x * x + 2 * q[1] * x * y + 2 * q[2] * x * z + 2 * q[3] * x + q[4] * y * y + 2 * q[5] * y * z + 2 * q[6] * y + q[7] * z * z + 2 * q[8] * z + q[9];
  // Where the point that two become does least harm, and how much that is.
  function join({ p, Q, best }, a, b) {
    for (let i = 0; i < 10; i++) q[i] = Q[10 * a + i] + Q[10 * b + i];
    const ax = p[3 * a], ay = p[3 * a + 1], az = p[3 * a + 2], bx = p[3 * b], by = p[3 * b + 1], bz = p[3 * b + 2];
    const length = (ax - bx) ** 2 + (ay - by) ** 2 + (az - bz) ** 2, mx = (ax + bx) / 2, my = (ay + by) / 2, mz = (az + bz) / 2;
    let cost = Infinity;
    const offer = (x, y, z) => {
      const e = Math.max(0, error(x, y, z));
      if (e < cost) { cost = e; best[0] = x; best[1] = y; best[2] = z; }
    };
    // Solve for the optimum near the edge, else take its best point.
    const c0 = q[4] * q[7] - q[5] * q[5], c1 = q[2] * q[5] - q[1] * q[7], c2 = q[1] * q[5] - q[2] * q[4], det = q[0] * c0 + q[1] * c1 + q[2] * c2;
    if (Math.abs(det) > 1e-9 * (q[0] + q[4] + q[7]) ** 3) {
      const x = -(c0 * q[3] + c1 * q[6] + c2 * q[8]) / det;
      const y = -(c1 * q[3] + (q[0] * q[7] - q[2] * q[2]) * q[6] + (q[1] * q[2] - q[0] * q[5]) * q[8]) / det;
      const z = -(c2 * q[3] + (q[1] * q[2] - q[0] * q[5]) * q[6] + (q[0] * q[4] - q[1] * q[1]) * q[8]) / det;
      if ((x - mx) ** 2 + (y - my) ** 2 + (z - mz) ** 2 < length) offer(x, y, z);
    }
    offer(mx, my, mz); offer(ax, ay, az); offer(bx, by, bz);
    // A little of the edge length keeps triangles even where all is flat.
    return cost + 1e-7 * length * (q[0] + q[4] + q[7]);
  }
  function place(a, b) {
    let cost = join(now, a, b);
    for (const pose of later) if (known(pose, a) && known(pose, b)) cost = Math.max(cost, join(pose, a, b));
    return cost * (apart ? 1 + apart(a, b) : 1);
  }

  // A binary heap of [cost, a, b, stamp of a, stamp of b, whether this closes a hole or a handle].
  const heap = [];
  const up = i => {
    const item = heap[i];
    while (i) {
      const parent = i - 1 >> 1;
      if (heap[parent][0] <= item[0]) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = item;
  };
  const pop = () => {
    const top = heap[0], item = heap.pop();
    if (!heap.length) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      if (child >= heap.length) break;
      if (child + 1 < heap.length && heap[child + 1][0] < heap[child][0]) child++;
      if (heap[child][0] >= item[0]) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = item;
    return top;
  };
  const push = (a, b, cost = place(a, b), closes = false) => { heap.push([cost, a, b, version[a], version[b], closes]); up(heap.length - 1); };
  const neighbours = v => {
    const set = new Set();
    for (const t of around[v]) if (alive[t]) for (let j = 0; j < 3; j++) if (tri[3 * t + j] !== v) set.add(tri[3 * t + j]);
    return set;
  };
  const fill = closes => { for (let v = 0; v < n; v++) for (const w of neighbours(v)) if (v < w) push(v, w, (closes ? closing : 1) * place(v, w), closes); };
  fill(false);

  // Moving `v` to the new point must not turn any of its faces over.
  const flips = (v, other, [x, y, z]) => around[v].some(t => {
    if (!alive[t]) return false;
    const ids = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
    if (ids.includes(other)) return false;
    const at = ids.indexOf(v), b = 3 * ids[(at + 1) % 3], c = 3 * ids[(at + 2) % 3], a = 3 * v;
    const ex = p[c] - p[b], ey = p[c + 1] - p[b + 1], ez = p[c + 2] - p[b + 2];
    const cross = (ox, oy, oz) => { const ux = p[b] - ox, uy = p[b + 1] - oy, uz = p[b + 2] - oz; return [uy * ez - uz * ey, uz * ex - ux * ez, ux * ey - uy * ex]; };
    const m = cross(p[a], p[a + 1], p[a + 2]), k = cross(x, y, z), lm = Math.hypot(...m), lk = Math.hypot(...k);
    return lk < 1e-12 || m[0] * k[0] + m[1] * k[1] + m[2] * k[2] < .25 * lm * lk;
  });

  let left = alive.reduce((sum, v) => sum + v, 0);
  let last = Infinity;
  while (left > target) {
    // What would have turned a face over may be possible by now.
    if (!heap.length) {
      if (left === last) break;
      last = left;
      fill(true);
      continue;
    }
    const [cost, a, b, va, vb, closes] = pop();
    if (gone[a] || gone[b] || version[a] !== va || version[b] !== vb) continue;
    if (!closes) {
      const na = neighbours(a), shared = [...neighbours(b)].filter(v => na.has(v));
      const faces = around[a].reduce((sum, t) => sum + (alive[t] && (tri[3 * t] === b || tri[3 * t + 1] === b || tri[3 * t + 2] === b) ? 1 : 0), 0);
      if (shared.length !== faces || faces === 2 && rim[a] && rim[b]) {
        push(a, b, closing * cost, true);
        continue;
      }
    }
    place(a, b);
    if (flips(a, b, best) || flips(b, a, best)) continue;
    for (const pose of [now, ...later]) {
      if (!known(pose, b)) continue;
      pose.p.set(known(pose, a) ? pose.best : pose.p.subarray(3 * b, 3 * b + 3), 3 * a);
      for (let i = 0; i < 10; i++) pose.Q[10 * a + i] += pose.Q[10 * b + i];
    }
    gone[b] = 1;
    rim[a] |= rim[b];
    into[b] = a;
    for (const t of around[b]) {
      if (!alive[t]) continue;
      const ids = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]];
      if (ids.includes(a)) { alive[t] = 0; left--; continue; }
      tri[3 * t + ids.indexOf(b)] = a;
      around[a].push(t);
    }
    // Where a hole or a handle closed, two faces lie back to back, and both go.
    // Two that face the same way, such as a flap on what it hung over, leave one.
    if (closes) {
      const lying = new Map();
      for (const t of around[a]) {
        if (!alive[t]) continue;
        const ids = [tri[3 * t], tri[3 * t + 1], tri[3 * t + 2]], least = ids.indexOf(Math.min(...ids)), [u, v, w] = [ids[least], ids[(least + 1) % 3], ids[(least + 2) % 3]];
        const same = [u, v, w].join(), turned = [u, w, v].join();
        if (lying.has(same)) {
          alive[t] = 0;
          left--;
        } else if (lying.has(turned)) {
          alive[t] = alive[lying.get(turned)] = 0;
          lying.delete(turned);
          left -= 2;
        } else lying.set(same, t);
      }
    }
    around[a] = around[a].filter(t => alive[t]);
    around[b] = [];
    version[a]++;
    for (const v of neighbours(a)) push(Math.min(a, v), Math.max(a, v));
  }
  const map = new Int32Array(n).fill(-1), points = [], out = [], source = [];
  for (let t = 0; t < faces; t++) if (alive[t]) for (let j = 0; j < 3; j++) {
    const v = tri[3 * t + j];
    if (map[v] < 0) {
      map[v] = source.push(v) - 1;
      points.push(p[3 * v], p[3 * v + 1], p[3 * v + 2]);
    }
    out.push(map[v]);
  }
  for (let v = 0; v < n; v++) {
    let top = v;
    while (into[top] !== top) top = into[top] = into[into[top]];
    into[v] = top;
  }
  // `into` tells which vertex of the light mesh each old one became part of.
  return { position: Float32Array.from(points), index: Uint32Array.from(out), into: into.map(v => map[v]), poses: later.map(({ p }) => Float32Array.from(source.flatMap(v => [p[3 * v], p[3 * v + 1], p[3 * v + 2]]))) };
}
