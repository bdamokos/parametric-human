// Cut a small closed mesh into nearly flat pieces and pack them into a square
// atlas. Pieces keep clear of each other by whole 4 x 4 blocks, so block
// compression and the first mip levels never mix two of them.
// Regions keep a small dense patch from sharing the scale of a larger piece.
// `cell` is how finely, in metres, a piece is searched for faces that land on others.
export function unwrap({ position, index }, texels, density = () => 1, regions, cell = .003) {
  const faces = index.length / 3, normal = new Float64Array(3 * faces), area = new Float64Array(faces);
  for (let t = 0; t < faces; t++) {
    const [a, b, c] = [3 * index[3 * t], 3 * index[3 * t + 1], 3 * index[3 * t + 2]];
    const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
    const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n) || 1e-20;
    for (let k = 0; k < 3; k++) normal[3 * t + k] = n[k] / l;
    area[t] = l / 2;
  }
  const edges = new Map(), next = new Int32Array(3 * faces).fill(-1), key = (a, b) => Math.min(a, b) * 65536 + Math.max(a, b);
  for (let t = 0; t < faces; t++) for (let j = 0; j < 3; j++) {
    const id = key(index[3 * t + j], index[3 * t + (j + 1) % 3]), other = edges.get(id);
    if (other === undefined) edges.set(id, 3 * t + j);
    else {
      next[3 * t + j] = Math.floor(other / 3);
      next[other] = t;
    }
  }
  const chart = new Int32Array(faces).fill(-1), order = Array.from(area.keys()).sort((a, b) => area[b] - area[a]), charts = [];
  // Grow each piece best-aligned face first, up to 60 degrees off its mean.
  function grow(seed, limit) {
    const id = charts.length, list = [], mean = [0, 0, 0], border = new Set([seed]);
    while (border.size) {
      let best = -1, most = limit;
      const l = Math.hypot(...mean) || 1;
      for (const t of border) {
        const d = list.length ? (mean[0] * normal[3 * t] + mean[1] * normal[3 * t + 1] + mean[2] * normal[3 * t + 2]) / l : 1;
        if (d >= most) [most, best] = [d, t];
      }
      if (best < 0) break;
      border.delete(best);
      chart[best] = id;
      list.push(best);
      for (let k = 0; k < 3; k++) mean[k] += area[best] * normal[3 * best + k];
      for (let j = 0; j < 3; j++) {
        const t = next[3 * best + j];
        if (t >= 0 && chart[t] < 0 && regions?.[t] === regions?.[seed]) border.add(t);
      }
    }
    charts.push({ list, mean });
  }
  for (const t of order) if (chart[t] < 0) grow(t, .5);
  // Hand crumbs of a few faces to the neighbour that faces the same way.
  for (let pass = 0; pass < 3; pass++) for (const [id, { list }] of charts.entries()) {
    if (list.length > 3) continue;
    for (const t of list.slice()) for (let j = 0; j < 3; j++) {
      const n = next[3 * t + j], to = n < 0 ? -1 : chart[n];
      if (to < 0 || to === id || regions?.[n] !== regions?.[t]) continue;
      const { mean } = charts[to], l = Math.hypot(...mean) || 1;
      if ((mean[0] * normal[3 * t] + mean[1] * normal[3 * t + 1] + mean[2] * normal[3 * t + 2]) / l < .2) continue;
      chart[t] = to;
      charts[to].list.push(t);
      list.splice(list.indexOf(t), 1);
      break;
    }
  }

  const flatten = ({ list, mean }) => {
    const l = Math.hypot(...mean) || 1, [x, y, z] = mean.map(v => v / l), s = Math.abs(y) < .9 ? [0, 1, 0] : [0, 0, 1];
    let ax = [s[1] * z - s[2] * y, s[2] * x - s[0] * z, s[0] * y - s[1] * x];
    const la = Math.hypot(...ax);
    ax = ax.map(v => v / la);
    const ay = [y * ax[2] - z * ax[1], z * ax[0] - x * ax[2], x * ax[1] - y * ax[0]], flat = new Map();
    for (const t of list) for (let j = 0; j < 3; j++) {
      const v = index[3 * t + j], at = 3 * v;
      if (!flat.has(v)) flat.set(v, [position[at] * ax[0] + position[at + 1] * ax[1] + position[at + 2] * ax[2], position[at] * ay[0] + position[at + 1] * ay[1] + position[at + 2] * ay[2]]);
    }
    return flat;
  };
  // An arm can lie over a hip once both are flat. Faces that land on others
  // of their piece leave it and grow pieces of their own.
  for (let i = 0; i < charts.length; i++) {
    const { list } = charts[i], flat = flatten(charts[i]), taken = new Set(), off = [];
    for (const t of list) {
      const [a, b, c] = [0, 1, 2].map(j => flat.get(index[3 * t + j]).map(v => v / cell)), det = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]), mine = [];
      if (det > 1e-9) for (let y = Math.ceil(Math.min(a[1], b[1], c[1])); y <= Math.max(a[1], b[1], c[1]); y++) for (let x = Math.ceil(Math.min(a[0], b[0], c[0])); x <= Math.max(a[0], b[0], c[0]); x++) {
        const u = ((x - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y - a[1])) / det, v = ((b[0] - a[0]) * (y - a[1]) - (x - a[0]) * (b[1] - a[1])) / det;
        if (u > 1e-6 && v > 1e-6 && u + v < 1 - 1e-6) mine.push(y * 16384 + x);
      }
      if (list.length > 1 && (det <= 1e-9 || mine.some(id => taken.has(id)))) off.push(t);
      else for (const id of mine) taken.add(id);
    }
    if (!off.length || off.length === list.length) continue;
    const gone = new Set(off);
    charts[i].list = list.filter(t => !gone.has(t));
    for (const t of off) chart[t] = -1;
    for (const t of off) if (chart[t] < 0) grow(t, .5);
  }

  // Lay each piece flat with its long side across.
  const pieces = charts.filter(({ list }) => list.length).map(piece => {
    const { list } = piece, flat = flatten(piece);
    let scale = 0, total = 0;
    for (const t of list) { scale += area[t] * density(t); total += area[t]; }
    scale /= total || 1;
    for (const [v, p] of flat) flat.set(v, p.map(q => q * scale));
    let best = null;
    for (let i = 0; i < 12; i++) {
      const c = Math.cos(i * Math.PI / 12), n = Math.sin(i * Math.PI / 12);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const [u, v] of flat.values()) {
        const p = c * u - n * v, q = n * u + c * v;
        u0 = Math.min(u0, p); u1 = Math.max(u1, p); v0 = Math.min(v0, q); v1 = Math.max(v1, q);
      }
      const size = (u1 - u0) * (v1 - v0);
      if (!best || size < best.size) best = { size, c, n, u0, v0, w: u1 - u0, h: v1 - v0 };
    }
    for (const [v, [a, b]] of flat) flat.set(v, [best.c * a - best.n * b - best.u0, best.n * a + best.c * b - best.v0]);
    return { list, flat, w: best.w, h: best.h };
  });
  const cells = texels / 4;
  pieces.sort((a, b) => b.w * b.h - a.w * a.h);

  // Which blocks a piece touches at a scale, with one block of margin.
  function mask({ list, flat, w, h }, scale) {
    const cw = Math.ceil(w * scale / 4) + 2, ch = Math.ceil(h * scale / 4) + 2, rows = new Uint8Array(cw * ch);
    for (const t of list) {
      const [a, b, c] = [0, 1, 2].map(j => flat.get(index[3 * t + j]).map(v => v * scale / 4 + 1));
      const n = Math.max(1, Math.ceil(2 * Math.max(Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(c[0] - a[0], c[1] - a[1]))));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const u = i / n, v = j / n, x = a[0] + u * (b[0] - a[0]) + v * (c[0] - a[0]), y = a[1] + u * (b[1] - a[1]) + v * (c[1] - a[1]);
        for (const dx of [-.35, .35]) for (const dy of [-.35, .35]) {
          const p = Math.floor(x + dx), q = Math.floor(y + dy);
          if (p >= 0 && q >= 0 && p < cw && q < ch) rows[q * cw + p] = 1;
        }
      }
    }
    return { cw, rows };
  }
  function pack(scale) {
    const used = new Uint8Array(cells * cells), spots = [];
    for (const piece of pieces) {
      const { cw, rows } = mask(piece, scale), filled = [];
      for (let i = 0; i < rows.length; i++) if (rows[i]) filled.push(i);
      let found = null;
      const [x0, x1, y0, y1] = [Math.min(...filled.map(i => i % cw)), Math.max(...filled.map(i => i % cw)), Math.min(...filled.map(i => Math.floor(i / cw))), Math.max(...filled.map(i => Math.floor(i / cw)))];
      for (let y = -y0; y + y1 < cells && !found; y++) for (let x = -x0; x + x1 < cells; x++) {
        const at = y * cells + x;
        if (filled.every(i => !used[at + Math.floor(i / cw) * cells + i % cw])) { found = [x, y]; break; }
      }
      if (!found) return null;
      for (const i of filled) used[(found[1] + Math.floor(i / cw)) * cells + found[0] + i % cw] = 1;
      spots.push(found);
    }
    return spots;
  }
  const total = pieces.reduce((sum, p) => sum + p.list.reduce((s, t) => s + area[t] * density(t) ** 2, 0), 0);
  let scale = Math.sqrt(texels * texels / total) * .95, spots;
  while (!(spots = pack(scale))) {
    if ((scale *= .96) * Math.sqrt(total) < 1) throw new RangeError(`${pieces.length} pieces do not fit an atlas of ${texels} texels`);
  }

  const out = { position: [], uv: [], index: new Uint32Array(3 * faces), source: [] };
  pieces.forEach(({ list, flat }, i) => {
    const map = new Map(), [x, y] = spots[i];
    for (const t of list) for (let j = 0; j < 3; j++) {
      const v = index[3 * t + j];
      if (!map.has(v)) {
        map.set(v, out.source.push(v) - 1);
        const [a, b] = flat.get(v);
        out.uv.push((4 * (x + 1) + a * scale) / texels, (4 * (y + 1) + b * scale) / texels);
        out.position.push(position[3 * v], position[3 * v + 1], position[3 * v + 2]);
      }
      out.index[3 * t + j] = map.get(v);
    }
  });
  return { position: Float32Array.from(out.position), uv: Float32Array.from(out.uv), index: out.index, source: Uint32Array.from(out.source), charts: pieces.length, metres: 1 / scale };
}
