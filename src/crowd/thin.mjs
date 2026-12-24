// Fewer triangles over the same vertices, for a figure too far away to show
// them all. Everything that moves the vertices, such as joints, cloth, faces
// and hair, stays as it is, so a figure can change over from one picture to the
// next. Each vertex that goes slides along an edge onto a neighbour, by the
// error of Garland and Heckbert (1997) with the vertex attributes of Hoppe
// (1999), in passes over the whole mesh as in meshoptimizer.

const inside = 0, rim = 1, seam = 2, fixed = 3;
// What an error in a normal, a texture coordinate or a colour counts next to one
// in place: metres for a normal turned by a radian, for the whole texture and
// from black to white.
const bend = .006, print = .05, paint = .02;
// That counts in full on patches as wide as this many errors, and less on
// smaller ones, of which a pixel shows the mean.
const wide = 15;

// Vertices in one place are one point, give or take a rounding error. `next`
// runs through those of a point.
function points(position) {
  const n = position.length / 3, point = new Uint32Array(n), next = new Uint32Array(n), size = 1 << Math.ceil(Math.log2(n * 1.5 + 1)), table = new Int32Array(size).fill(-1);
  let extent = 0;
  for (const x of position) extent = Math.max(extent, Math.abs(x));
  const bits = Int32Array.from(position, x => Math.round(x / extent * 4e6));
  for (let v = 0; v < n; v++) {
    next[v] = v;
    let at = (Math.imul(bits[3 * v], 73856093) ^ Math.imul(bits[3 * v + 1], 19349663) ^ Math.imul(bits[3 * v + 2], 83492791)) >>> 0 & size - 1;
    for (; table[at] >= 0; at = at + 1 & size - 1) {
      const u = table[at];
      if (bits[3 * u] === bits[3 * v] && bits[3 * u + 1] === bits[3 * v + 1] && bits[3 * u + 2] === bits[3 * v + 2]) break;
    }
    if (table[at] < 0) {
      table[at] = v;
      point[v] = v;
    } else {
      const u = table[at];
      point[v] = u;
      next[v] = next[u];
      next[u] = v;
    }
  }
  return { point, next };
}

// The triangles at each vertex, by `of`.
function around(index, count, of, start, list) {
  start.fill(0);
  for (let k = 0; k < count; k++) start[of[index[k]] + 1]++;
  for (let v = 1; v < start.length; v++) start[v] += start[v - 1];
  for (let k = 0; k < count; k++) list[start[of[index[k]]]++] = k / 3 | 0;
  for (let v = start.length - 1; v > 0; v--) start[v] = start[v - 1];
  start[0] = 0;
}

// Puts triangles in an order in which a GPU finds most of their vertices among
// the last ones it has moved (Sander, Nehab and Barczak 2007).
const cache = 24;
function tour(list, n) {
  const self = Uint32Array.from({ length: n }, (_, v) => v), start = new Uint32Array(n + 1), of = new Uint32Array(list.length), result = new list.constructor(list.length);
  around(list, list.length, self, start, of);
  const left = Uint32Array.from({ length: n }, (_, v) => start[v + 1] - start[v]), moved = new Int32Array(n).fill(-cache), done = new Uint8Array(list.length / 3), trail = [];
  let to = 0, time = 0, next = 0;
  for (let v = list[0]; v >= 0;) {
    const from = to;
    for (let i = start[v]; i < start[v + 1]; i++) {
      if (done[of[i]]) continue;
      done[of[i]] = 1;
      for (let k = 3 * of[i], end = k + 3; k < end; k++) {
        const u = result[to++] = list[k];
        left[u]--;
        if (time - moved[u] >= cache) moved[u] = time++;
      }
    }
    // Go on with the one that has waited longest and will still be there once
    // all its triangles are drawn.
    let best = -1;
    v = -1;
    for (let i = from; i < to; i++) {
      const u = result[i], age = time - moved[u];
      trail.push(u);
      if (left[u] && age + 2 * left[u] <= cache && age > best) [best, v] = [age, u];
      else if (left[u] && best < 0) [best, v] = [0, u];
    }
    while (v < 0 && trail.length) if (left[trail.at(-1)]) v = trail.at(-1); else trail.pop();
    for (; v < 0 && next < n; next++) if (left[next]) v = next;
  }
  return result;
}

// Cloth and hair are drawn from both sides. The far side of a coat would be
// shaded from within and then covered by the near one, so the near one has to
// come first, wherever the camera stands. Handfuls of triangles lie in the order
// of the way they face, like the hours on a clock, and go round twice: the run
// of `count` from `from[h]` on begins a quarter of a round before hour h.
export const hours = 24;
export const hourOf = (x, z) => Math.floor((Math.atan2(x, z) / (2 * Math.PI) + 1) * hours) % hours;
export function clock(list, normal) {
  const hand = 192, many = Math.ceil(list.length / hand), hour = new Uint8Array(many), from = new Uint32Array(hours + 1), result = new list.constructor(2 * list.length);
  for (let i = 0; i < many; i++) {
    let x = 0, z = 0;
    for (const v of list.subarray(hand * i, hand * (i + 1))) x += normal[3 * v], z += normal[3 * v + 2];
    hour[i] = hourOf(x, z);
  }
  let to = 0;
  for (let h = 0; h < hours; h++) {
    from[h] = to;
    for (let i = 0; i < many; i++) if (hour[i] === h) {
      const some = list.subarray(hand * i, hand * (i + 1));
      result.set(some, to);
      to += some.length;
    }
  }
  result.copyWithin(to, 0, to);
  return { list: result, count: to, from: Array.from({ length: hours }, (_, h) => from[(h + .75 * hours) % hours]) };
}

// What `thin` leaves of a mesh, on a clock if both of its sides are drawn.
export function prepare(mesh, errors) {
  const made = new Map();
  return thin(mesh, errors).map(list => {
    if (!made.has(list)) made.set(list, mesh.both ? clock(list, mesh.normal) : { list });
    return made.get(list);
  });
}

// `errors` are distances in the units of `position`, growing. Returns one index
// for each, or the last one again where nothing more can go.
export function thin({ position, normal, uv, color, joints, weights, index }, errors) {
  const n = position.length / 3, { point, next } = points(position), tints = color ? color.length / n : 0, extra = (normal ? 3 : 0) + (uv ? 2 : 0) + tints, per = 10 + 1;
  const value = new Float32Array(n * extra);
  for (let v = 0; v < n; v++) {
    let at = v * extra;
    if (normal) for (let k = 0; k < 3; k++) value[at++] = bend * normal[3 * v + k];
    if (uv) for (let k = 0; k < 2; k++) value[at++] = print * uv[2 * v + k];
    for (let k = 0; k < tints; k++) value[at++] = paint * color[tints * v + k];
  }
  // Planes and their weight for each point. Attributes for each vertex: a
  // plane's worth of numbers, a gradient and an offset for each of them.
  const planes = new Float64Array(n * per), kinds = 11 + 4 * extra, fields = extra ? new Float64Array(n * kinds) : null;
  let tri = Uint32Array.from(index), count = tri.length;
  // Faces without area only take time.
  const drop = () => {
    let to = 0;
    for (let k = 0; k < count; k += 3) {
      const a = tri[k], b = tri[k + 1], c = tri[k + 2];
      if (point[a] === point[b] || point[b] === point[c] || point[a] === point[c]) continue;
      tri[to++] = a; tri[to++] = b; tri[to++] = c;
    }
    count = to;
  };
  drop();
  const start = new Uint32Array(n + 1), list = new Uint32Array(count), kind = new Uint8Array(n), self = Uint32Array.from({ length: n }, (_, v) => v);

  // Open edges: `out[v]` is the vertex after `v` along one, `into[v]` the one
  // before. A point with one of each and nothing else lies on a rim, two of them
  // that run against each other are a seam in the texture.
  const out = new Int32Array(n).fill(-1), into = new Int32Array(n).fill(-1);
  around(tri, count, self, start, list);
  const has = (a, b) => {
    for (let i = start[a]; i < start[a + 1]; i++) {
      const t = 3 * list[i];
      if (tri[t] === a && tri[t + 1] === b || tri[t + 1] === a && tri[t + 2] === b || tri[t + 2] === a && tri[t] === b) return true;
    }
    return false;
  };
  for (let k = 0; k < count; k++) {
    const a = tri[k], b = tri[k % 3 === 2 ? k - 2 : k + 1];
    if (has(b, a)) continue;
    out[a] = out[a] === -1 ? b : -2;
    into[b] = into[b] === -1 ? a : -2;
  }
  for (let v = 0; v < n; v++) {
    if (point[v] !== v) continue;
    const u = next[v];
    if (u === v) kind[v] = out[v] === -1 && into[v] === -1 ? inside : out[v] >= 0 && into[v] >= 0 ? rim : fixed;
    else if (next[u] === v && out[v] >= 0 && into[v] >= 0 && out[u] >= 0 && into[u] >= 0) kind[v] = point[out[v]] === point[into[u]] && point[into[v]] === point[out[u]] ? seam : fixed;
    else kind[v] = fixed;
  }
  for (let v = 0; v < n; v++) kind[v] = kind[point[v]];

  function plane(at, x, y, z, d, w) {
    planes[at] += w * x * x; planes[at + 1] += w * x * y; planes[at + 2] += w * x * z; planes[at + 3] += w * x * d;
    planes[at + 4] += w * y * y; planes[at + 5] += w * y * z; planes[at + 6] += w * y * d;
    planes[at + 7] += w * z * z; planes[at + 8] += w * z * d; planes[at + 9] += w * d * d; planes[at + 10] += w;
  }
  const slope = new Float64Array(4 * extra), sum = new Float64Array(10);
  for (let k = 0; k < count; k += 3) {
    const a = tri[k], b = tri[k + 1], c = tri[k + 2], ax = position[3 * a], ay = position[3 * a + 1], az = position[3 * a + 2];
    const ux = position[3 * b] - ax, uy = position[3 * b + 1] - ay, uz = position[3 * b + 2] - az, vx = position[3 * c] - ax, vy = position[3 * c + 1] - ay, vz = position[3 * c + 2] - az;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    const size = Math.sqrt(x * x + y * y + z * z);
    if (!(size > 1e-16)) continue;
    x /= size; y /= size; z /= size;
    const d = -(x * ax + y * ay + z * az);
    for (let j = 0; j < 3; j++) plane(per * point[tri[k + j]], x, y, z, d, size);
    // A wall along an open edge or a seam keeps it from wandering.
    for (let j = 0; j < 3; j++) {
      const p = tri[k + j], q = tri[k + (j + 1) % 3];
      if (out[p] !== q && out[p] !== -2) continue;
      const ex = position[3 * q] - position[3 * p], ey = position[3 * q + 1] - position[3 * p + 1], ez = position[3 * q + 2] - position[3 * p + 2], long = Math.sqrt(ex * ex + ey * ey + ez * ez);
      if (!long) continue;
      const nx = (ey * z - ez * y) / long, ny = (ez * x - ex * z) / long, nz = (ex * y - ey * x) / long, nd = -(nx * position[3 * p] + ny * position[3 * p + 1] + nz * position[3 * p + 2]), w = long * long * (kind[p] === seam ? 1 : 10);
      plane(per * point[p], nx, ny, nz, nd, w);
      plane(per * point[q], nx, ny, nz, nd, w);
    }
    if (!extra) continue;
    // How each attribute changes across the face: value = g . p + g3.
    const uu = ux * ux + uy * uy + uz * uz, uv_ = ux * vx + uy * vy + uz * vz, vv = vx * vx + vy * vy + vz * vz, det = uu * vv - uv_ * uv_;
    if (!(det > 1e-24)) continue;
    sum.fill(0);
    for (let e = 0; e < extra; e++) {
      const s0 = value[a * extra + e], du = value[b * extra + e] - s0, dv = value[c * extra + e] - s0, p = (vv * du - uv_ * dv) / det, q = (uu * dv - uv_ * du) / det;
      const gx = p * ux + q * vx, gy = p * uy + q * vy, gz = p * uz + q * vz, g3 = s0 - gx * ax - gy * ay - gz * az;
      slope[4 * e] = gx; slope[4 * e + 1] = gy; slope[4 * e + 2] = gz; slope[4 * e + 3] = g3;
      sum[0] += gx * gx; sum[1] += gx * gy; sum[2] += gx * gz; sum[3] += gx * g3; sum[4] += gy * gy; sum[5] += gy * gz; sum[6] += gy * g3; sum[7] += gz * gz; sum[8] += gz * g3; sum[9] += g3 * g3;
    }
    for (let j = 0; j < 3; j++) {
      const at = kinds * tri[k + j];
      for (let i = 0; i < 10; i++) fields[at + i] += size * sum[i];
      fields[at + 10] += size;
      for (let i = 0; i < 4 * extra; i++) fields[at + 11 + i] += size * slope[i];
    }
  }

  // The squared distance, averaged over the faces a point has stood for.
  const onto = (a, b) => {
    const at = per * a, x = position[3 * b], y = position[3 * b + 1], z = position[3 * b + 2];
    const e = planes[at] * x * x + planes[at + 4] * y * y + planes[at + 7] * z * z + planes[at + 9] + 2 * (planes[at + 1] * x * y + planes[at + 2] * x * z + planes[at + 5] * y * z + planes[at + 3] * x + planes[at + 6] * y + planes[at + 8] * z);
    return Math.abs(e) / (planes[at + 10] || 1);
  };
  let patch = 0;
  // The same for what vertex `a` shows, once `b` shows it.
  const like = (a, b) => {
    const at = kinds * a, w = fields[at + 10], x = position[3 * b], y = position[3 * b + 1], z = position[3 * b + 2];
    if (!w) return 0;
    let e = fields[at] * x * x + fields[at + 4] * y * y + fields[at + 7] * z * z + fields[at + 9] + 2 * (fields[at + 1] * x * y + fields[at + 2] * x * z + fields[at + 5] * y * z + fields[at + 3] * x + fields[at + 6] * y + fields[at + 8] * z);
    for (let k = 0, g = at + 11; k < extra; k++, g += 4) {
      const s = value[b * extra + k];
      e += s * (w * s - 2 * (fields[g] * x + fields[g + 1] * y + fields[g + 2] * z + fields[g + 3]));
    }
    return Math.abs(e) / Math.max(w, patch);
  };
  // How differently the joints carry two vertices, from 0 to 1.
  const carried = (a, b) => {
    let same = 0, all = 0;
    for (let i = 4 * a; i < 4 * a + 4; i++) {
      all += weights[i];
      for (let j = 4 * b; j < 4 * b + 4; j++) if (joints[i] === joints[j]) same += Math.min(weights[i], weights[j]);
    }
    return all ? 1 - same / all : 0;
  };
  // The vertex at the point of `b` that takes over from `a`: on a seam the one
  // on the same side.
  const twin = (a, b) => {
    if (kind[a] !== seam) return b;
    if (point[out[a]] === point[b]) return out[a];
    return point[into[a]] === point[b] ? into[a] : -1;
  };
  const may = (a, b) => {
    const k = kind[a];
    if (k === inside) return true;
    if (k === fixed) return false;
    return kind[b] !== inside && (point[out[a]] === point[b] || point[into[a]] === point[b]);
  };
  const cost = (a, b) => {
    let e = onto(point[a], b);
    if (extra) {
      if (kind[a] === seam) {
        const other = next[a], s = twin(a, b), t = twin(other, b);
        if (s < 0 || t < 0) return Infinity;
        e += Math.max(like(a, s), like(other, t));
      } else e += like(a, b);
    }
    if (!joints) return e;
    const apart = carried(a, b);
    return e * (1 + 30 * apart) + 1e-6 * apart ** 2;
  };

  const goes = new Uint32Array(n), busy = new Uint8Array(n);
  let from = new Uint32Array(count), to = new Uint32Array(count), price = new Float32Array(count);
  // Whether moving point `a` onto `b` turns a face over or folds it flat.
  function turns(a, b) {
    const bx = position[3 * b], by = position[3 * b + 1], bz = position[3 * b + 2], pb = point[b];
    for (let i = start[a]; i < start[a + 1]; i++) {
      const t = 3 * list[i], j = point[tri[t]] === a ? 0 : point[tri[t + 1]] === a ? 1 : 2, v = goes[tri[t + (j + 1) % 3]], w = goes[tri[t + (j + 2) % 3]];
      if (point[v] === pb || point[w] === pb || point[v] === point[w]) continue;
      const vx = position[3 * v], vy = position[3 * v + 1], vz = position[3 * v + 2], ex = position[3 * w] - vx, ey = position[3 * w + 1] - vy, ez = position[3 * w + 2] - vz;
      const px = position[3 * a] - vx, py = position[3 * a + 1] - vy, pz = position[3 * a + 2] - vz, qx = bx - vx, qy = by - vy, qz = bz - vz;
      const kx = ey * pz - ez * py, ky = ez * px - ex * pz, kz = ex * py - ey * px, mx = ey * qz - ez * qy, my = ez * qx - ex * qz, mz = ex * qy - ey * qx;
      const dot = kx * mx + ky * my + kz * mz;
      if (dot <= .25 * Math.sqrt((kx * kx + ky * ky + kz * kz) * (mx * mx + my * my + mz * mz))) return true;
    }
    return false;
  }
  function pass(limit) {
    around(tri, count, point, start, list);
    let found = 0;
    for (let k = 0; k < count; k++) {
      const a = tri[k], b = tri[k % 3 === 2 ? k - 2 : k + 1];
      // Every closed edge shows up twice, once from each side.
      if (kind[a] === inside && kind[b] === inside && a > b) continue;
      if (kind[a] === seam && kind[b] === seam && point[a] > point[b]) continue;
      const there = may(a, b) ? cost(a, b) : Infinity, back = may(b, a) ? cost(b, a) : Infinity, least = Math.min(there, back);
      if (!(least <= limit)) continue;
      from[found] = there <= back ? a : b;
      to[found] = there <= back ? b : a;
      price[found++] = least;
    }
    if (!found) return 0;
    const order = Uint32Array.from({ length: found }, (_, i) => i).sort((i, j) => price[i] - price[j]);
    for (let v = 0; v < n; v++) goes[v] = v;
    busy.fill(0);
    let gone = 0;
    for (const i of order) {
      const a = from[i], b = to[i], pa = point[a], pb = point[b];
      if (busy[pa] || busy[pb] || turns(pa, b)) continue;
      if (kind[a] === seam) {
        const other = next[a], s = twin(a, b), t = twin(other, b);
        goes[a] = s;
        goes[other] = t;
        for (const [u, v] of [[a, s], [other, t]]) if (extra) for (let j = 0; j < kinds; j++) fields[kinds * v + j] += fields[kinds * u + j];
      } else {
        goes[a] = b;
        if (extra) for (let j = 0; j < kinds; j++) fields[kinds * b + j] += fields[kinds * a + j];
      }
      for (let j = 0; j < per; j++) planes[per * pb + j] += planes[per * pa + j];
      // What was looked at here is out of date until the next pass.
      busy[pa] = 1;
      busy[pb] = 1;
      gone++;
    }
    for (let k = 0; k < count; k++) tri[k] = goes[tri[k]];
    // The rims close up over what has gone.
    for (let v = 0; v < n; v++) {
      if (out[v] >= 0) out[v] = follow(out, v);
      if (into[v] >= 0) into[v] = follow(into, v);
    }
    drop();
    return gone;
  }
  // The next vertex along a rim that is still there.
  function follow(way, v) {
    const u = way[v], w = goes[u];
    return w === v && way[u] >= 0 ? goes[way[u]] : w;
  }

  let last = null;
  return errors.map(error => {
    const before = count;
    patch = (wide * error) ** 2;
    for (let left = Infinity; left > .02 * count / 6;) {
      left = pass(error * error);
      if (!left) break;
    }
    if (last && before === count) return last;
    return last = tour(n > 65535 ? tri.slice(0, count) : Uint16Array.from(tri.subarray(0, count)), n);
  });
}

// The same for strands, which are tubes thinner than any error. They keep all
// their sides and lose rings, all of them the same ones.
export function comb({ position, steps, sides }, errors) {
  const long = 3 * sides, rows = (steps + 1) * long, middle = (at, k, i) => {
    let sum = 0;
    for (let j = i; j < long; j += 3) sum += position[at + k * long + j];
    return sum / sides;
  };
  // Rings that are left, and how far the others were from the line between those.
  const ways = Array.from({ length: steps }, (_, s) => {
    const rings = Array.from({ length: s + 2 }, (_, k) => Math.round(k * steps / (s + 1)));
    let off = 0;
    for (let at = 0; at < position.length; at += rows) for (let s = 1; s < rings.length; s++) for (let k = rings[s - 1] + 1; k < rings[s]; k++) {
      const [a, b, p] = [rings[s - 1], rings[s], k].map(k => [0, 1, 2].map(i => middle(at, k, i))), way = b.map((v, i) => v - a[i]), to = p.map((v, i) => v - a[i]);
      const t = to.reduce((sum, v, i) => sum + v * way[i], 0) / (way.reduce((sum, v) => sum + v * v, 0) || 1);
      off = Math.max(off, Math.hypot(...to.map((v, i) => v - t * way[i])));
    }
    return { rings, off };
  });
  return errors.map(error => {
    const { rings } = ways.find(({ off }) => off <= error), list = [];
    for (let id = 0; id < position.length / 3; id += (steps + 1) * sides) for (let s = 1; s < rings.length; s++) for (let j = 0; j < sides; j++) {
      const [a, b, c, d] = [rings[s - 1], rings[s]].flatMap(k => [id + k * sides + j, id + k * sides + (j + 1) % sides]);
      list.push(a, b, c, b, d, c);
    }
    return Uint32Array.from(list);
  });
}
