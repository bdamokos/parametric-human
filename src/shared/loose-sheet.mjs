// A cut of cloth that hangs from a seam or a fold: a wide sleeve, the end of a
// sari, a cape. The net starts from a shape that the pose alone gives, falls in
// steps that get shorter and shorter, and keeps its length on the way. So the
// same pose always lays it the same way, whatever was shown before.
const { min, max, sqrt } = Math;

// `apart(i, j, i2, j2)` gives the way along the cloth between two points of the net,
// in metres, for `columns` along the seam it hangs from and `rows` round or down from
// there. With `loop` the last row is followed by the first, and `j2` runs on past it.
export function looseSheet({ columns, rows, apart, loop = false, press = .25, shear = .12, stiff = .3 }) {
  const count = columns * rows, P = new Float64Array(3 * count), last = new Float64Array(3 * count), free = new Float64Array(count).fill(1);
  const links = [], at = (i, j) => i * rows + (j + rows) % rows;
  // `least` is how much of its stiffness a link keeps when it is pressed together.
  function link(i, j, i2, j2, share, least) {
    if (i2 >= columns || !loop && (j2 < 0 || j2 >= rows)) return;
    const long = apart(i, j, i2, j2);
    if (long > 1e-6) links.push([3 * at(i, j), 3 * at(i2, j2), long, share, least]);
  }
  for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) {
    link(i, j, i, j + 1, 1, press);
    link(i, j, i + 1, j, 1, press);
    link(i, j, i + 1, j + 1, shear, shear);
    link(i, j, i + 1, j - 1, shear, shear);
    // Two links on, they only push: the cloth resists a sharp fold.
    link(i, j, i, j + 2, 0, stiff);
    link(i, j, i + 2, j, 0, stiff);
  }
  // The links that share no point follow one another, and every other sweep goes
  // the other way, so that neither side of the cloth is favoured.
  const from = Uint32Array.from(links, l => l[0]), to = Uint32Array.from(links, l => l[1]), size = links.length;
  const long = Float64Array.from(links, l => l[2]), pull = Float64Array.from(links, l => l[3]), push = Float64Array.from(links, l => l[4]);
  // How far a point may be from the nearest pin, along the cloth, and from the point
  // that carries it where the cloth lies over something.
  let tethers = [], slings = [];
  function sling(pairs) { slings = pairs.map(([k, by, long]) => [3 * k, 3 * by, 1.01 * long]); }

  // Pins hold their points. Call it again when others are held.
  function pin(held) {
    free.fill(1);
    for (const k of held) free[k] = 0;
    tethers = [];
    if (!held.length) return;
    for (let k = 0; k < count; k++) {
      if (!free[k]) continue;
      const i = Math.floor(k / rows), j = k % rows;
      let best = Infinity, near = -1;
      for (const h of held) {
        const c = Math.floor(h / rows), r = h % rows, d = loop ? min(apart(i, j, c, r), apart(i, j, c, r + rows), apart(i, j, c, r - rows)) : apart(i, j, c, r);
        if (d < best) { best = d; near = h; }
      }
      tethers.push([3 * k, 3 * near, 1.01 * best]);
    }
  }
  function links2(back) {
    for (let n = 0; n < size; n++) {
      const m = back ? size - 1 - n : n, a = from[m], b = to[m];
      const x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2], d = sqrt(x * x + y * y + z * z) || 1e-9;
      const wa = free[a / 3], wb = free[b / 3], w = wa + wb, error = d - long[m], s = error > 0 ? pull[m] : push[m];
      if (!w || !s || !error) continue;
      const k = s * error / (d * w);
      P[a] += wa * k * x; P[a + 1] += wa * k * y; P[a + 2] += wa * k * z;
      P[b] -= wb * k * x; P[b + 1] -= wb * k * y; P[b + 2] -= wb * k * z;
    }
  }
  function hold(list) {
    for (const [k, h, most] of list) {
      if (!free[k / 3]) continue;
      const x = P[k] - P[h], y = P[k + 1] - P[h + 1], z = P[k + 2] - P[h + 2], d = sqrt(x * x + y * y + z * z);
      if (d <= most) continue;
      const s = most / d;
      P[k] = P[h] + s * x; P[k + 1] = P[h + 1] + s * y; P[k + 2] = P[h + 2] + s * z;
    }
  }
  // `clear(P, k, last)`, every `often` sweeps, moves the point at `k` out of the body, `last` being where all
  // of them were before this step. `join` pairs of points are sewn together, and of
  // each `part` pair the first stays on its side of the other: `[a, b, way, gap]`.
  function settle({ x, y, z }, { steps = 60, sweeps = 3, fall = .03, clear, join = [], part = [], often = 1 } = {}) {
    for (let n = 0; n < steps; n++) {
      const t = 1 - n / steps, h = fall * (.04 + .96 * t * t);
      last.set(P);
      for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) { P[k] += h * x; P[k + 1] += h * y; P[k + 2] += h * z; }
      for (let s = 0; s < sweeps; s++) {
        links2((n + s) % 2);
        for (const [a, b] of join) for (let c = 0; c < 3; c++) {
          const wa = free[a / 3], wb = free[b / 3], w = wa + wb, d = P[b + c] - P[a + c];
          if (!w) continue;
          P[a + c] += wa * d / w;
          P[b + c] -= wb * d / w;
        }
        hold(slings);
        for (const [a, b, [nx, ny, nz], gap] of part) {
          const wa = free[a / 3], wb = free[b / 3], w = wa + wb, d = gap - (P[a] - P[b]) * nx - (P[a + 1] - P[b + 1]) * ny - (P[a + 2] - P[b + 2]) * nz;
          if (!w || d <= 0) continue;
          const ka = wa * d / w, kb = wb * d / w;
          P[a] += ka * nx; P[a + 1] += ka * ny; P[a + 2] += ka * nz;
          P[b] -= kb * nx; P[b + 1] -= kb * ny; P[b + 2] -= kb * nz;
        }
        if (clear && s % often === often - 1) for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) clear(P, k, last);
      }
      hold(tethers);
    }
    if (clear) for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) clear(P, k, last);
  }
  return { points: P, free, pin, sling, settle, columns, rows, at, loop };
}

// The weights of a uniform cubic curve on the four points round t. `round` shares
// out some of a corner over its neighbours, as heavier cloth does.
function curve(t, round, out) {
  const a = t * t, b = a * t;
  const s0 = -.5 * t + a - .5 * b, s1 = 1 - 2.5 * a + 1.5 * b, s2 = .5 * t + 2 * a - 1.5 * b, s3 = -.5 * a + .5 * b;
  const r0 = (1 - 3 * t + 3 * a - b) / 6, r1 = (4 - 6 * a + 3 * b) / 6, r2 = (1 + 3 * t + 3 * a - 3 * b) / 6, r3 = b / 6;
  out[0] = s0 + round * (r0 - s0);
  out[1] = s1 + round * (r1 - s1);
  out[2] = s2 + round * (r2 - s2);
  out[3] = s3 + round * (r3 - s3);
}

// Stitches of a finer cloth on the net, each at `[column, row]` in steps of the
// net. `lay(out)` writes where they are, as three numbers each.
export function onSheet({ points: P, columns, rows, loop }, stitches, round = .5) {
  const ids = new Uint32Array(16 * stitches.length), shares = new Float64Array(16 * stitches.length), cu = [0, 0, 0, 0], cv = [0, 0, 0, 0];
  stitches.forEach(([u, v], n) => {
    const i = min(columns - 2, max(0, Math.floor(u))), top = loop ? rows : rows - 1, j = min(top - 1, max(0, Math.floor(v)));
    // The outline stays where the net has it.
    curve(u - i, round * min(1, u, columns - 1 - u), cu);
    curve(v - j, loop ? round : round * min(1, v, rows - 1 - v), cv);
    for (let a = 0; a < 4; a++) for (let b = 0; b < 4; b++) {
      const w = cu[a] * cv[b];
      // Past an open edge the net goes on straight.
      const spread = (c, r, w) => {
        if (c < 0) { spread(0, r, 2 * w); spread(1, r, -w); return; }
        if (c >= columns) { spread(columns - 1, r, 2 * w); spread(columns - 2, r, -w); return; }
        if (!loop && r < 0) { spread(c, 0, 2 * w); spread(c, 1, -w); return; }
        if (!loop && r >= rows) { spread(c, rows - 1, 2 * w); spread(c, rows - 2, -w); return; }
        const k = 3 * (c * rows + (r + rows) % rows);
        for (let m = 16 * n; m < 16 * n + 16; m++) if (!shares[m] || ids[m] === k) { ids[m] = k; shares[m] += w; return; }
      };
      if (w) spread(i - 1 + a, j - 1 + b, w);
    }
  });
  return out => {
    for (let n = 0; n < stitches.length; n++) {
      let x = 0, y = 0, z = 0;
      for (let m = 16 * n; m < 16 * n + 16; m++) {
        const w = shares[m], k = ids[m];
        if (w) { x += w * P[k]; y += w * P[k + 1]; z += w * P[k + 2]; }
      }
      out[3 * n] = x; out[3 * n + 1] = y; out[3 * n + 2] = z;
    }
    return out;
  };
}
