// A coat that is buttoned to the hips falls open below the last button in a
// stride. Its two fronts lie on each other in the pose it is baked in, where the
// shell wraps them as one, and would stay sewn together in every other.
import { sheets as flags, vertexNormals } from './shell.mjs';
import { follow } from './motion.mjs';

// Neighbours that end up this many metres farther apart belong to two sheets,
// when at least `enough` pairs do. `band` is how far around them to look for
// the sheets, `lap` how far the lower one goes on under the upper, and `inset`
// how far the edge of the upper one is drawn in.
const torn = .03, enough = 24, band = .05, lap = .02, reach = .035, start = .012, inset = .002;

// Corners in one place are one, whatever their normals or coordinates say.
function connected({ position: P, index }, triangles) {
  const root = new Map(), places = new Map(), find = v => { for (let up; (up = root.get(v)) !== v; v = up) root.set(v, root.get(up)); return v; };
  const corner = v => {
    const key = [0, 1, 2].map(k => Math.round(1e5 * P[3 * v + k])).join();
    if (!places.has(key)) { places.set(key, v); root.set(v, v); }
    return places.get(key);
  };
  const first = triangles.map(t => {
    const own = corner(index[3 * t]);
    for (const k of [1, 2]) root.set(find(corner(index[3 * t + k])), find(own));
    return own;
  });
  return new Map(triangles.map((t, i) => [t, find(first[i])]));
}

// The two sheets of one garment that part from each other along the most pairs
// of points of the mesh at the `moments`: `lower` and `upper`, as sets of
// triangles, and points along the `slit` between them.
export function partSheets(soup, rays, mesh, moments) {
  const normal = vertexNormals(mesh), { index, layer, position: D } = mesh, track = follow(soup, mesh, normal, rays), { rest } = track, n = layer.length, pairs = new Map();
  const far = (at, a, b) => Math.hypot(at[3 * a] - at[3 * b], at[3 * a + 1] - at[3 * b + 1], at[3 * a + 2] - at[3 * b + 2]), at = new Float32Array(3 * n);
  for (const _ of moments) {
    track(undefined, at);
    for (let k = 0; k < index.length; k++) {
      const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1];
      if (a < b && layer[a] > 1 && far(at, a, b) - far(rest, a, b) > torn) pairs.set(a * n + b, [a, b]);
    }
  }
  if (pairs.size < enough) return null;
  let best = null;
  for (const own of new Set([...pairs.values()].map(([a]) => layer[a]))) {
    const cells = new Set(), cell = (x, y, z) => [x, y, z].map(v => Math.floor(v / band)), ends = [...pairs.values()].filter(([a]) => layer[a] === own);
    for (const [a] of ends) {
      const [x, y, z] = cell(...D.subarray(3 * a, 3 * a + 3));
      for (let k = 0; k < 27; k++) cells.add([x + k % 3 - 1, y + Math.floor(k / 3) % 3 - 1, z + Math.floor(k / 9) - 1].join());
    }
    const whole = [];
    soup.layer.forEach((l, t) => { if (l === own) whole.push(t); });
    const garment = connected(soup, whole), P = soup.position, close = whole.filter(t => { const v = 3 * soup.index[3 * t]; return cells.has(cell(P[v], P[v + 1], P[v + 2]).join()); }), sheet = connected(soup, close), seen = new Map();
    const under = v => {
      if (!seen.has(v)) {
        const [x, y, z] = D.subarray(3 * v), [dx, dy, dz] = normal.subarray(3 * v), hit = rays.cast(x + start * dx, y + start * dy, z + start * dz, -dx, -dy, -dz, reach, t => sheet.has(t));
        seen.set(v, hit ? hit.triangle : -1);
      }
      return seen.get(v);
    };
    const met = new Map();
    for (const ab of ends) {
      const [s, t] = ab.map(under);
      if (s < 0 || t < 0 || sheet.get(s) === sheet.get(t) || garment.get(s) !== garment.get(t)) continue;
      const id = [sheet.get(s), sheet.get(t)].sort((a, b) => a - b).join();
      met.set(id, [...met.get(id) ?? [], ab]);
    }
    for (const [id, list] of met) if (list.length >= enough && list.length > (best?.list.length ?? 0)) {
      const [one, two] = id.split(',').map(Number).map(name => new Set(close.filter(t => sheet.get(t) === name)));
      best = { list, one, two, own, close };
    }
  }
  if (!best) return null;
  // Whichever a line inwards meets first lies on top.
  const { one, two, own } = best;
  let sum = 0;
  for (let v = 0; v < n; v++) {
    if (layer[v] !== own) continue;
    const from = [0, 1, 2].map(k => D[3 * v + k] + start * normal[3 * v + k]), way = [0, 1, 2].map(k => -normal[3 * v + k]);
    const depth = set => rays.cast(...from, ...way, reach, t => set.has(t))?.t, a = depth(one), b = a === undefined ? a : depth(two);
    if (b !== undefined) sum += Math.sign(b - a);
  }
  const slit = [];
  for (const [a] of best.list) {
    const at = Array.from(D.subarray(3 * a, 3 * a + 3));
    if (!slit.some(p => Math.hypot(...p.map((x, k) => x - at[k])) < .04)) slit.push(at);
  }
  return { upper: sum > 0 ? one : two, lower: sum > 0 ? two : one, own, close: best.close, slit };
}

/**
 * Cut the `mesh` of a shell between two sheets of one garment, as `partSheets`
 * finds them, and let the lower one go on a little under the upper. Both are
 * marked in the layers of the `soup`, so that everything that looks for what
 * lies beneath a point finds its own sheet.
 */
export function unsew(soup, rays, mesh, { upper, lower, own, close, slit }) {
  const normal = vertexNormals(mesh), { position: D, index: I, layer } = mesh, n = layer.length, over = own | flags.upper, below = own | flags.lower;
  const look = (at, way, takes, from = start) => rays.cast(...at.map((x, k) => x + from * way[k]), ...way.map(x => -x), reach, takes), spot = v => Array.from(D.subarray(3 * v, 3 * v + 3)), wayOf = v => Array.from(normal.subarray(3 * v, 3 * v + 3));
  // 1 where the upper sheet lies outside, 2 where the lower one does.
  const sideAt = (at, way) => { const hit = look(at, way, t => upper.has(t) || lower.has(t)); return !hit ? 0 : upper.has(hit.triangle) ? 1 : 2; };
  const side = Uint8Array.from(layer, (l, v) => (l === own ? sideAt(spot(v), wayOf(v)) : 0));

  const each = ['wall', 'under', 'veiled', 'shows', 'layer'], added = Object.fromEntries(['position', ...each].map(key => [key, []]));
  let count = n;
  const add = (at, like, more) => {
    added.position.push(...at);
    for (const key of each) added[key].push(more[key] ?? mesh[key][like]);
    return count++;
  };
  // Where the edge of the upper sheet crosses the way from one point to another:
  // a little inside it, where a line inwards is sure to meet it, or the point of
  // the lower sheet beside that.
  const crossings = new Map(), crossing = (a, b, sheet = over) => {
    const id = [a, b, sheet].join();
    if (!crossings.has(id)) {
      const [p, q, u, v] = [spot(a), spot(b), wayOf(a), wayOf(b)], mix = (x, y, s) => x.map((value, k) => value + s * (y[k] - value));
      let [low, high] = [0, 1];
      for (let k = 0; k < 6; k++) {
        const s = (low + high) / 2;
        if (sideAt(mix(p, q, s), mix(u, v, s)) === 1) low = s; else high = s;
      }
      const s = sheet === over ? Math.max(0, low - inset / Math.hypot(...p.map((x, k) => x - q[k]))) : high;
      crossings.set(id, add(mix(p, q, s), a, { wall: 1, shows: sheet }));
    }
    return crossings.get(id);
  };
  // The point of the lower sheet beneath one of the upper.
  const twins = new Map(), beneath = v => {
    if (!twins.has(v)) {
      const way = wayOf(v), hit = look(spot(v), way, t => lower.has(t));
      twins.set(v, hit ? add(spot(v).map((x, k) => x + (start - hit.t) * way[k]), v, { wall: 1, shows: below, veiled: 1 }) : -1);
    }
    return twins.get(v);
  };
  const way = new Float32Array(n).fill(Infinity), index = [], corners = t => Array.from(I.subarray(3 * t, 3 * t + 3)), mixed = [];
  for (let t = 0; t < I.length / 3; t++) {
    const own = corners(t), sides = own.map(v => side[v]);
    if (sides.includes(1) && sides.includes(2)) {
      mixed.push(t);
      for (const v of own) if (side[v] === 1) way[v] = 0;
    }
  }
  for (let changed = true; changed;) {
    changed = false;
    for (let k = 0; k < I.length; k++) {
      const [a, b] = [I[k], I[k % 3 === 2 ? k - 2 : k + 1]];
      for (const [from, to] of [[a, b], [b, a]]) {
        if (side[to] !== 1 || way[from] > lap) continue;
        const d = way[from] + Math.hypot(D[3 * a] - D[3 * b], D[3 * a + 1] - D[3 * b + 1], D[3 * a + 2] - D[3 * b + 2]);
        if (d < way[to] - 1e-6) { way[to] = d; changed = true; }
      }
    }
  }
  // Nothing closes the hem of a coat that falls open: a face that looks down
  // goes when there is no cloth of the coat above it.
  const cut = new Set(mixed), top = Math.max(...slit.map(p => p[1])) + band, gone = t => {
    if (layer[I[3 * t]] !== own || D[3 * I[3 * t] + 1] > top) return false;
    const [a, b, c] = corners(t).map(spot), u = b.map((x, k) => x - a[k]), v = c.map((x, k) => x - a[k]), way = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], long = Math.hypot(...way) || 1;
    return way[1] < -.7 * long && !look(a.map((x, k) => (x + b[k] + c[k]) / 3), way.map(x => x / long), i => soup.layer[i] === own);
  };
  for (let t = 0; t < I.length / 3; t++) {
    if (gone(t)) continue;
    const own = corners(t), lies = own.map(v => (side[v] === 1 ? way[v] <= lap ? beneath(v) : -1 : v));
    if (!cut.has(t)) {
      index.push(...own);
      if (own.every(v => side[v] === 1) && !lies.includes(-1)) index.push(...lies);
      continue;
    }
    index.push(...lies.map((v, k) => (v < 0 ? crossing(own[k], own.find(u => side[u] === 2), below) : v)));
    // What the upper sheet has of this triangle.
    const outline = own.flatMap((a, k) => {
      const b = own[(k + 1) % 3], [x, y] = [side[a] === 1, side[b] === 1];
      return [...x ? [a] : [], ...x !== y ? [x ? crossing(a, b) : crossing(b, a)] : []];
    });
    for (let k = 2; k < outline.length; k++) index.push(outline[0], outline[k - 1], outline[k]);
  }
  // Seams and buttons go with the sheet they are on.
  for (const t of close) {
    const all = [0, 1, 2].map(k => 3 * soup.index[3 * t + k]), mean = list => [0, 1, 2].map(k => all.reduce((sum, v) => sum + list[v + k], 0) / 3), way = mean(soup.normal), long = Math.hypot(...way) || 1;
    soup.layer[t] = [own, over, below][upper.has(t) ? 1 : lower.has(t) ? 2 : sideAt(mean(soup.position), way.map(x => x / long))];
  }
  const out = { ...mesh, position: Float32Array.from([...D, ...added.position]), index: Uint32Array.from(index), ...Object.fromEntries(each.map(key => [key, mesh[key].constructor.from([...mesh[key], ...added[key]])])) };
  side.forEach((s, v) => { if (s) out.shows[v] = s === 1 ? over : below; });
  for (const t of mixed) for (const v of corners(t)) out.wall[v] = 1;
  // Through the slit and between the legs one sees the inside of the back.
  out.layer.forEach((l, v) => { if (l === own && out.position[3 * v + 1] < top) out.wall[v] = 1; });
  out.laps = new Set(twins.values());
  return out;
}
