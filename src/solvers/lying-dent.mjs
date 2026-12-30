// What a mattress or a pillow looks like under a body: it gives way as deep as
// the body lies in it, and rises again beside it as its cover stretches.
const CELL = .01;
// How steeply the cover rises beside what lies on it.
const RISE = .5, REACH = .16;

// `each(visit)` calls visit(x, z, depth) for points of the body below the
// untouched surface. Returns depth(x, z) in metres, smooth and never below 0.
export function dentField(each, bounds) {
  const x0 = bounds[0] - REACH - .04, z0 = bounds[1] - REACH - .04, w = Math.ceil((bounds[2] + REACH + .04 - x0) / CELL) + 1, h = Math.ceil((bounds[3] + REACH + .04 - z0) / CELL) + 1;
  if (!(w > 0 && h > 0)) return () => 0;
  const deep = new Float64Array(w * h);
  each((x, z, depth) => {
    const i = Math.round((x - x0) / CELL), j = Math.round((z - z0) / CELL);
    if (i >= 0 && j >= 0 && i < w && j < h) deep[j * w + i] = Math.max(deep[j * w + i], depth);
  });
  // The cover hangs over the points as a tent, then rounds off.
  let field = new Float64Array(w * h);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const d = deep[j * w + i], n = Math.min(REACH / CELL, Math.ceil(d / RISE / CELL));
    if (d > 0) for (let q = Math.max(0, j - n); q <= Math.min(h - 1, j + n); q++) for (let p = Math.max(0, i - n); p <= Math.min(w - 1, i + n); p++) {
      const v = d - RISE * CELL * Math.hypot(p - i, q - j), k = q * w + p;
      if (v > field[k]) field[k] = v;
    }
  }
  const kernel = [1, 4, 7, 4, 1].map(v => v / 17);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const next = new Float64Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      let sum = 0;
      for (let k = -2; k < 3; k++) { const p = i + k * dx, q = j + k * dy; if (p >= 0 && q >= 0 && p < w && q < h) sum += kernel[k + 2] * field[q * w + p]; }
      next[j * w + i] = sum;
    }
    field = next;
  }
  // Smooth between the cells too: a quadratic spline has no creases.
  const spline = t => [.5 * (.5 - t) ** 2, .75 - t * t, .5 * (.5 + t) ** 2];
  return (x, z) => {
    const u = (x - x0) / CELL, v = (z - z0) / CELL, i = Math.round(u), j = Math.round(v);
    if (!(i > 0 && j > 0 && i < w - 1 && j < h - 1)) return 0;
    const a = spline(u - i), b = spline(v - j);
    let sum = 0;
    for (let q = 0; q < 3; q++) for (let p = 0; p < 3; p++) sum += a[p] * b[q] * field[(j + q - 1) * w + i + p - 1];
    return sum;
  };
}

// Mattress, backrest and pillow around a figure whose hips are over the origin
// and whose head points to -z. Heights count from the untouched mattress.
export function bed({ angle }) {
  const s = Math.sin(angle * Math.PI / 180), c = Math.cos(angle * Math.PI / 180), t = s / c;
  const it = {
    // Where the backrest starts to rise, and the pillow { x, z, height, length, width }.
    hinge: 0, pillow: null,
    // Distance to the mattress or the backrest, whichever is nearer.
    mattress: (x, y, z) => angle ? Math.min(y, c * y + s * (z - it.hinge)) : y,
    // How thick the untouched pillow is there.
    loft(x, z) {
      const p = it.pillow;
      if (!p) return 0;
      const u = 2 * (x - p.x) / p.width, v = 2 * (z - p.z) / (p.length * c);
      return p.height * Math.max(0, 1 - u ** 4 - v ** 4) ** 1.5;
    },
    top: z => angle ? Math.max(0, (it.hinge - z) * t) : 0,
    cos: c, sin: s,
  };
  return it;
}

export function bedSurface(ground, each, bounds) {
  const under = dentField(add => each((x, y, z) => {
    const depth = ground.top(z) - y;
    if (depth > 0) add(x, z, depth);
  }), bounds);
  const pillow = ground.pillow ? dentField(add => each((x, y, z, pillowed) => {
    if (!pillowed) return;
    const loft = ground.loft(x, z) / ground.cos, depth = ground.top(z) + loft - y;
    if (loft && depth > 0) add(x, z, Math.min(depth + .004, loft));
  }), bounds) : () => 0;
  const mattress = (x, z) => ground.top(z) - under(x, z);
  const pressed = (x, z) => {
    const base = mattress(x, z), loft = ground.loft(x, z) / ground.cos;
    return base + Math.max(.12 * loft, loft - pillow(x, z));
  };
  return { mattress, pressed };
}
