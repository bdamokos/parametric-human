// A cut of cloth that hangs from a seam or a fold: a wide sleeve, the end of a
// sari, a cape. The net starts from a shape that the pose alone gives, falls in
// steps that get shorter and shorter, and keeps its length on the way. So the
// same pose always lays it the same way, whatever was shown before.
const { floor, min, max, sqrt } = Math;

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
  // Two links on, they only push: the cloth resists a sharp fold. Links that follow one
  // another share no point, and every other sweep goes the other way, so that neither
  // side of the cloth is favoured.
  for (const [di, dj, share, least] of [[0, 1, 1, press], [1, 0, 1, press], [1, 1, shear, shear], [1, -1, shear, shear], [0, 2, 0, stiff], [2, 0, 0, stiff]]) {
    for (const turn of [0, 1]) for (let i = 0; i < columns; i++) for (let j = 0; j < rows; j++) if (floor(di ? i / di : j / dj) % 2 === turn) link(i, j, i + di, j + dj, share, least);
  }
  const from = Uint32Array.from(links, l => l[0]), to = Uint32Array.from(links, l => l[1]), size = links.length;
  const long = Float64Array.from(links, l => l[2]), pull = Float64Array.from(links, l => l[3]), push = Float64Array.from(links, l => l[4]);
  // What each end of a link takes of the way back to its length, stretched and pressed.
  const pullA = new Float64Array(size), pullB = new Float64Array(size), pushA = new Float64Array(size), pushB = new Float64Array(size), order = [new Uint32Array(0), new Uint32Array(0)];
  function weigh() {
    const live = [];
    for (let n = 0; n < size; n++) {
      const a = free[from[n] / 3], b = free[to[n] / 3], w = a + b || 1;
      pullA[n] = a * pull[n] / w; pullB[n] = b * pull[n] / w; pushA[n] = a * push[n] / w; pushB[n] = b * push[n] / w;
      if (a + b) live.push(n);
    }
    order[0] = Uint32Array.from(live); order[1] = Uint32Array.from(live.reverse());
  }
  weigh();
  // How far a point may be from the nearest pin, along the cloth, and from the point
  // that carries it where the cloth lies over something.
  let tethers = [], slings = [];
  function sling(pairs) { slings = pairs.map(([k, by, long]) => [3 * k, 3 * by, 1.01 * long]); }

  // Pins hold their points. Call it again when others are held.
  function pin(held) {
    free.fill(1);
    for (const k of held) free[k] = 0;
    weigh();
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
    const list = order[+back];
    for (let i = 0; i < list.length; i++) {
      const n = list[i], a = from[n], b = to[n], x = P[b] - P[a], y = P[b + 1] - P[a + 1], z = P[b + 2] - P[a + 2], d2 = x * x + y * y + z * z, l = long[n], over = d2 > l * l;
      if (over && !pull[n]) continue;
      const e = 1 - l / (sqrt(d2) || 1e-9), u = e * (over ? pullA[n] : pushA[n]), v = e * (over ? pullB[n] : pushB[n]);
      P[a] += u * x; P[a + 1] += u * y; P[a + 2] += u * z;
      P[b] -= v * x; P[b + 1] -= v * y; P[b + 2] -= v * z;
    }
  }
  const pairs = links.filter(l => l[3] === 1);
  function hold(list) {
    for (let i = 0; i < list.length; i++) {
      const pair = list[i], k = pair[0], h = pair[1], most = pair[2];
      if (!free[k / 3]) continue;
      const x = P[k] - P[h], y = P[k + 1] - P[h + 1], z = P[k + 2] - P[h + 2], d2 = x * x + y * y + z * z;
      if (d2 <= most * most) continue;
      const s = most / sqrt(d2);
      P[k] = P[h] + s * x; P[k + 1] = P[h + 1] + s * y; P[k + 2] = P[h + 2] + s * z;
    }
  }
  function keepApart(part) {
    for (let i = 0; i < part.length; i++) {
      const pair = part[i], a = pair[0], b = pair[1], way = pair[2], gap = pair[3], nx = way[0], ny = way[1], nz = way[2], wa = free[a / 3], wb = free[b / 3], w = wa + wb, d = gap - (P[a] - P[b]) * nx - (P[a + 1] - P[b + 1]) * ny - (P[a + 2] - P[b + 2]) * nz;
      if (!w || d <= 0) continue;
      const ka = wa * d / w, kb = wb * d / w;
      P[a] += ka * nx; P[a + 1] += ka * ny; P[a + 2] += ka * nz;
      P[b] -= kb * nx; P[b + 1] -= kb * ny; P[b + 2] -= kb * nz;
    }
  }
  // `clear(P, k, last)`, every `often` sweeps, moves the point at `k` out of the body, `last` being where all
  // of them were before this step, and `between(P, a, b, last)` two free points next to one another. `join` pairs of points are sewn together, and of
  // each `part` pair the first stays on its side of the other: `[a, b, way, gap]`. `before` runs ahead of each step.
  function settle({ x, y, z }, { steps = 60, sweeps = 3, fall = .03, clear, join = [], part = [], often = 1, between, before } = {}) {
    for (let n = 0; n < steps; n++) {
      before?.();
      const t = 1 - n / steps, h = fall * (.04 + .96 * t * t);
      last.set(P);
      for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) { P[k] += h * x; P[k + 1] += h * y; P[k + 2] += h * z; }
      for (let s = 0; s < sweeps; s++) {
        links2((n + s) % 2 === 1);
        for (let i = 0; i < join.length; i++) for (let c = 0; c < 3; c++) {
          const a = join[i][0], b = join[i][1];
          const wa = free[a / 3], wb = free[b / 3], w = wa + wb, d = P[b + c] - P[a + c];
          if (!w) continue;
          P[a + c] += wa * d / w;
          P[b + c] -= wb * d / w;
        }
        hold(slings);
        keepApart(part);
        if (clear && s % often === often - 1) {
          for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) clear(P, k, last);
          if (between) for (let i = 0; i < pairs.length; i++) if (free[pairs[i][0] / 3] && free[pairs[i][1] / 3]) between(P, pairs[i][0], pairs[i][1], last);
        }
      }
      hold(tethers);
    }
    // Where one side rests on something the other goes up with it.
    if (clear) for (let n = part.length ? 3 : 1; n; n--) {
      for (let k = 0; k < 3 * count; k += 3) if (free[k / 3]) clear(P, k, last);
      keepApart(part);
    }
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
  // Only what has a share, one stitch after the other.
  const start = new Uint32Array(stitches.length + 1), of = [], by = [];
  for (let n = 0; n < stitches.length; n++) {
    for (let m = 16 * n; m < 16 * n + 16; m++) if (shares[m]) { of.push(ids[m]); by.push(shares[m]); }
    start[n + 1] = of.length;
  }
  const at = Uint32Array.from(of), share = Float64Array.from(by);
  return out => {
    for (let n = 0, m = 0; n < stitches.length; n++) {
      let x = 0, y = 0, z = 0;
      for (const end = start[n + 1]; m < end; m++) {
        const w = share[m], k = at[m];
        x += w * P[k]; y += w * P[k + 1]; z += w * P[k + 2];
      }
      out[3 * n] = x; out[3 * n + 1] = y; out[3 * n + 2] = z;
    }
    return out;
  };
}
