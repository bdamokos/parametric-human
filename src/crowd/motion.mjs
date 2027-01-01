// Motion for the light meshes. The full figure moves by more than its joints:
// cloth settles, a skirt swings, arms make room. Instead of copying the joints,
// find for each frame the joint matrices that carry the light mesh closest to
// where the full figure's surface went, and share its vertices among them to
// suit (the two steps of skinning decomposition, Le and Deng 2012).
import { Matrix4, Vector3 } from 'three';
import { anyLayer, onLayer } from './shell.mjs';
import { placeOf } from './soup.mjs';

// Follow the points of the full figure that lie under these vertices.
export function follow(soup, { position, shows }, normals, rays) {
  const n = position.length / 3, corner = new Int32Array(3 * n).fill(-1), share = new Float32Array(3 * n), solid = t => !soup.parts[soup.part[t]].soft && onLayer(soup.layer[t], mine);
  let mine = anyLayer;
  for (let i = 0; i < n; i++) {
    mine = shows?.[i] ?? anyLayer;
    const [x, y, z] = position.subarray(3 * i), [dx, dy, dz] = normals.subarray(3 * i);
    const hit = rays.cast(x + .012 * dx, y + .012 * dy, z + .012 * dz, -dx, -dy, -dz, .035, solid) ?? rays.cast(x, y, z, dx, dy, dz, .02, solid);
    if (!hit) continue;
    for (let k = 0; k < 3; k++) corner[3 * i + k] = soup.index[3 * hit.triangle + k];
    share.set([1 - hit.u - hit.v, hit.u, hit.v], 3 * i);
  }
  const owner = v => soup.parts.findLast(part => part.start <= v), owners = corner.map(v => (v < 0 ? -1 : soup.parts.indexOf(owner(v)))), point = new Vector3(), seen = new Map();
  // Where those points are now, moved by `back`. NaN marks no surface.
  const track = (back, out = new Float32Array(3 * n)) => {
    seen.clear();
    const places = soup.parts.map(part => { part.mesh.updateWorldMatrix(true, false); return placeOf(part, new Matrix4()); });
    for (let i = 0; i < n; i++) {
      if (corner[3 * i] < 0) { out[3 * i] = NaN; continue; }
      let x = 0, y = 0, z = 0;
      for (let k = 0; k < 3; k++) {
        const v = corner[3 * i + k], w = share[3 * i + k];
        let at = seen.get(v);
        if (!at) {
          const own = owners[3 * i + k], { mesh, start } = soup.parts[own];
          mesh.getVertexPosition(v - start, point).applyMatrix4(places[own]);
          if (back) point.applyMatrix4(back);
          seen.set(v, at = [point.x, point.y, point.z]);
        }
        x += w * at[0]; y += w * at[1]; z += w * at[2];
      }
      out[3 * i] = x; out[3 * i + 1] = y; out[3 * i + 2] = z;
    }
    return out;
  };
  // And where they were in the soup, by the same rule.
  track.rest = new Float32Array(3 * n);
  for (let i = 0; i < 3 * n; i += 3) {
    if (corner[i] < 0) track.rest[i] = NaN;
    else for (let k = 0; k < 9; k++) track.rest[i + k % 3] += share[i + Math.floor(k / 3)] * soup.position[3 * corner[i + Math.floor(k / 3)] + k % 3];
  }
  return track;
}

// Prepare the least-squares problem once: it has the same matrix every frame.
// `hold` keeps joints near the figure's own where the surface says little.
export function fitter(rest, { joints: ids, weights }, count, hold = .02) {
  const n = rest.length / 3, size = 4 * count, centre = new Float64Array(3 * count), mass = new Float64Array(count), A = new Float64Array(size * size);
  const used = Array.from({ length: n }, (_, i) => i).filter(i => !Number.isNaN(rest[3 * i]));
  const each = (i, visit) => { for (let k = 0; k < 4; k++) if (weights[4 * i + k]) visit(ids[4 * i + k], weights[4 * i + k] / 255); };
  for (const i of used) each(i, (j, w) => { mass[j] += w; for (let k = 0; k < 3; k++) centre[3 * j + k] += w * rest[3 * i + k]; });
  for (let j = 0; j < count; j++) for (let k = 0; k < 3; k++) centre[3 * j + k] /= mass[j] || 1;
  // One row of the system: for each joint its weight times (p - centre, 1).
  const row = i => {
    const list = [];
    each(i, (j, w) => list.push([4 * j, w * (rest[3 * i] - centre[3 * j])], [4 * j + 1, w * (rest[3 * i + 1] - centre[3 * j + 1])], [4 * j + 2, w * (rest[3 * i + 2] - centre[3 * j + 2])], [4 * j + 3, w]));
    return list;
  };
  const rows = used.map(row);
  for (const list of rows) for (const [a, x] of list) for (const [b, y] of list) A[a * size + b] += x * y;
  for (let j = 0; j < count; j++) {
    const spread = (A[4 * j * size + 4 * j] + A[(4 * j + 1) * size + 4 * j + 1] + A[(4 * j + 2) * size + 4 * j + 2]) / 3;
    for (let k = 0; k < 3; k++) A[(4 * j + k) * size + 4 * j + k] += hold * spread * 4 + 1e-5 * mass[j] + 1e-6;
    A[(4 * j + 3) * size + 4 * j + 3] += hold * mass[j] + 1e-3;
  }
  // Cholesky factor in place.
  for (let i = 0; i < size; i++) for (let j = 0; j <= i; j++) {
    let sum = A[i * size + j];
    for (let k = 0; k < j; k++) sum -= A[i * size + k] * A[j * size + k];
    A[i * size + j] = i === j ? Math.sqrt(sum) : sum / A[j * size + j];
  }
  const b = new Float64Array(size);
  // Correct 3 x 4 `matrices` in place so that `rest` lands on `target`.
  // Returns the distance left, root mean square, before and after.
  return (target, matrices) => {
    let before = 0, after = 0, seen = 0;
    const left = new Float64Array(3 * n), miss = () => {
      let sum = 0;
      seen = 0;
      for (const i of used) {
        if (Number.isNaN(target[3 * i])) continue;
        seen++;
        for (let r = 0; r < 3; r++) {
          let v = 0;
          each(i, (j, w) => { const m = 12 * j + 4 * r; v += w * (matrices[m] * rest[3 * i] + matrices[m + 1] * rest[3 * i + 1] + matrices[m + 2] * rest[3 * i + 2] + matrices[m + 3]); });
          left[3 * i + r] = target[3 * i + r] - v;
          sum += left[3 * i + r] ** 2;
        }
      }
      return Math.sqrt(sum / (seen || 1));
    };
    before = miss();
    for (let r = 0; r < 3; r++) {
      b.fill(0);
      used.forEach((i, at) => { const d = left[3 * i + r]; if (d) for (const [a, x] of rows[at]) b[a] += x * d; });
      for (let i = 0; i < size; i++) { let sum = b[i]; for (let k = 0; k < i; k++) sum -= A[i * size + k] * b[k]; b[i] = sum / A[i * size + i]; }
      for (let i = size - 1; i >= 0; i--) { let sum = b[i]; for (let k = i + 1; k < size; k++) sum -= A[k * size + i] * b[k]; b[i] = sum / A[i * size + i]; }
      for (let j = 0; j < count; j++) {
        const m = 12 * j + 4 * r, [x, y, z, w] = b.subarray(4 * j, 4 * j + 4);
        matrices[m] += x; matrices[m + 1] += y; matrices[m + 2] += z;
        matrices[m + 3] += w - x * centre[3 * j] - y * centre[3 * j + 1] - z * centre[3 * j + 2];
      }
    }
    after = miss();
    return [before, after];
  };
}

// Cloth that hangs free, such as a skirt, follows no joint. Give the parts
// that stay furthest off joints of their own and share the weights anew.
// `weights` has room for `limit` joints per vertex and is changed in place.
// `parents` receives the joint each new one starts from. `clips` says how many
// of the targets belong to each clip: cloth that is off in one of them counts
// in full, however long the others are. Past `usual` joints only cloth that is
// `far` metres off gets another, such as a skirt over bent knees.
export function freeJoints({ position, index }, targets, weights, limit, count, solve, parents, { enough = .004, usual = limit, far = .015, spread = .3, apart = false, clips = [targets.length] } = {}) {
  const n = position.length / 3, area = new Float32Array(n), near = Array.from({ length: n }, () => new Set());
  if (!targets.length) return 0;
  for (let k = 0; k < index.length; k += 3) {
    const [a, b, c] = index.subarray(k, k + 3), [A, B, C] = [a, b, c].map(v => new Vector3().fromArray(position, 3 * v)), size = B.sub(A).cross(C.sub(A)).length() / 6;
    for (const [v, u, w] of [[a, b, c], [b, c, a], [c, a, b]]) { area[v] += size; near[v].add(u).add(w); }
  }
  const at = v => position.subarray(3 * v, 3 * v + 3), gap = (v, u) => Math.hypot(position[3 * v] - position[3 * u], position[3 * v + 1] - position[3 * u + 1], position[3 * v + 2] - position[3 * u + 2]);
  // How far each point is from one of them, up to `spread`. Fronts that swing
  // `apart` are measured along the surface: one has nothing to do with the leg
  // beneath it, nor with the other front that it lies on.
  const from = seed => {
    if (!apart) return Float32Array.from({ length: n }, (_, v) => gap(v, seed));
    const way = new Float32Array(n).fill(Infinity), next = [seed];
    way[seed] = 0;
    for (const v of next) for (const u of near[v]) {
      const to = way[v] + gap(v, u);
      if (to < way[u] - 1e-6 && to < spread) { way[u] = to; next.push(u); }
    }
    return way;
  };
  const clipOf = clips.flatMap((frames, c) => Array(frames).fill(c));
  // Lone points that slid onto something else are not worth a joint.
  const stray = new Uint8Array(n);
  while (count < limit) {
    const matrices = solve(count), each = clips.map(() => new Float32Array(n)), carried = targets.map(() => new Float32Array(3 * n));
    targets.forEach((target, f) => {
      for (let v = 0; v < n; v++) {
        const [x, y, z] = at(v);
        for (let r = 0; r < 3; r++) {
          let sum = 0;
          for (let j = 0; j < count; j++) { const w = weights[v * limit + j], m = 12 * j + 4 * r; if (w) sum += w * (matrices[f][m] * x + matrices[f][m + 1] * y + matrices[f][m + 2] * z + matrices[f][m + 3]); }
          carried[f][3 * v + r] = sum;
          if (!Number.isNaN(target[3 * v])) each[clipOf[f]][v] += (target[3 * v + r] - sum) ** 2 / clips[clipOf[f]];
        }
      }
    });
    const left = each[0].map((_, v) => Math.max(...each.map(off => off[v])));
    // The place where a patch of cloth is off most, not a single point.
    let seed = -1, most = 0, patch = [], way;
    const search = () => {
      seed = -1;
      most = 0;
      for (let v = 0; v < n; v++) {
        if (stray[v]) continue;
        let sum = left[v] * area[v], all = area[v];
        for (const u of near[v]) { sum += left[u] * area[u]; all += area[u]; }
        if (sum / all > most) [most, seed] = [sum / all, v];
      }
      if (seed < 0 || Math.sqrt(most) < (count < usual ? enough : far)) return false;
      way = from(seed);
      patch = Array.from({ length: n }, (_, v) => v).filter(v => way[v] < spread / 3 && !stray[v] && !Number.isNaN(targets[0][3 * v]) && left[v] > most / 6);
      if (patch.length < 6) stray[seed] = 1;
      return true;
    };
    while (search() && patch.length < 6);
    if (patch.length < 6) break;
    const points = new Float32Array(patch.flatMap(v => [...at(v)])), all = { joints: new Uint8Array(4 * patch.length), weights: new Uint8Array(4 * patch.length).map((_, i) => (i % 4 ? 0 : 255)) }, fit = fitter(points, all, 1, .05);
    const lead = Array.from({ length: count }, (_, j) => j).reduce((best, j) => (weights[seed * limit + j] > weights[seed * limit + best] ? j : best), 0);
    const moved = targets.map((target, f) => {
      const matrix = matrices[f].slice(12 * lead, 12 * lead + 12);
      fit(new Float32Array(patch.flatMap(v => [...target.subarray(3 * v, 3 * v + 3)])), matrix);
      return matrix;
    });
    // How much of the new joint brings each vertex closest over all frames.
    let share = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      const far = way[v] / spread;
      if (far >= 1) continue;
      const [x, y, z] = at(v);
      let along = 0, square = 1e-9;
      targets.forEach((target, f) => {
        if (Number.isNaN(target[3 * v])) return;
        for (let r = 0; r < 3; r++) {
          const m = moved[f], d = m[4 * r] * x + m[4 * r + 1] * y + m[4 * r + 2] * z + m[4 * r + 3] - carried[f][3 * v + r];
          along += d * (target[3 * v + r] - carried[f][3 * v + r]);
          square += d * d;
        }
      });
      share[v] = Math.max(0, Math.min(1, along / square)) * Math.min(1, 3 * (1 - far));
    }
    for (let pass = 0; pass < 2; pass++) share = share.map((s, v) => { let sum = 0; for (const u of near[v]) sum += share[u]; return .5 * s + .5 * sum / near[v].size; });
    for (let v = 0; v < n; v++) if (share[v] > .02) {
      for (let j = 0; j < count; j++) weights[v * limit + j] *= 1 - share[v];
      weights[v * limit + count] = share[v];
    }
    parents.push(lead);
    count++;
  }
  return parents.length;
}

// Give every vertex the shares that bring it closest to its surface over all
// frames, at most four joints out of those it and its neighbours follow. It
// should also keep its distance from its neighbours, or thin triangles turn
// over. `pull` in metres draws the shares to the neighbours' mean, `weights` is
// changed in place.
export function shareAnew({ position, index }, targets, matrices, weights, limit, count, { pull = .003, sweeps = 2, most = 8 } = {}) {
  const n = position.length / 3, frames = targets.length, near = Array.from({ length: n }, () => new Set()), known = v => !Number.isNaN(targets[0][3 * v]);
  for (let k = 0; k < index.length; k++) {
    const a = index[k], b = index[k % 3 === 2 ? k - 2 : k + 1];
    if (known(a) && known(b)) { near[a].add(b); near[b].add(a); }
  }
  // How far off each vertex is, frame after frame.
  const off = new Float32Array(3 * n * frames), mean = new Float64Array(count);
  const reach = (j, v, f, r) => { const m = matrices[f], k = 12 * j + 4 * r; return m[k] * position[3 * v] + m[k + 1] * position[3 * v + 1] + m[k + 2] * position[3 * v + 2] + m[k + 3] - targets[f][3 * v + r]; };
  const measure = v => {
    for (let f = 0; f < frames; f++) for (let r = 0; r < 3; r++) {
      let sum = 0;
      for (let j = 0; j < count; j++) { const w = weights[v * limit + j]; if (w) sum += w * reach(j, v, f, r); }
      off[3 * (n * f + v) + r] = sum;
    }
  };
  for (let v = 0; v < n; v++) if (known(v)) measure(v);
  for (let sweep = 0; sweep < sweeps; sweep++) for (let i = 0; i < n; i++) {
    const v = sweep & 1 ? n - 1 - i : i, around = [...near[v]];
    if (!around.length) continue;
    mean.fill(0);
    for (const u of around) for (let j = 0; j < count; j++) mean[j] += weights[u * limit + j] / around.length;
    const say = j => mean[j] + weights[v * limit + j], ids = Array.from(mean.keys()).filter(j => say(j) > .01).sort((a, b) => say(b) - say(a)).slice(0, most), k = ids.length;
    const A = new Float64Array(k * k), b = ids.map(j => pull * pull * frames * mean[j]), row = new Float64Array(k);
    for (let f = 0; f < frames; f++) for (let r = 0; r < 3; r++) {
      let drift = 0;
      for (const u of around) drift += off[3 * (n * f + u) + r];
      for (let a = 0; a < k; a++) {
        row[a] = reach(ids[a], v, f, r) - drift / around.length / 2;
        for (let c = 0; c <= a; c++) A[a * k + c] += row[a] * row[c];
      }
    }
    for (let a = 0; a < k; a++) {
      A[a * k + a] += pull * pull * frames;
      for (let c = 0; c < a; c++) A[c * k + a] = A[a * k + c];
    }
    let [set, shares] = shareOut(A, b, ids.map((_, a) => a));
    if (set.length > 4) [set, shares] = shareOut(A, b, set.map((a, i) => [a, shares[i]]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([a]) => a));
    weights.fill(0, v * limit, (v + 1) * limit);
    set.forEach((a, i) => { weights[v * limit + ids[a]] = shares[i]; });
    measure(v);
  }
}

// Least squares x'Ax - 2b'x for shares x >= 0 that add up to one, using the rows
// in `set`: solve, drop the most negative share, solve again.
function shareOut(A, b, set) {
  const k = b.length;
  for (;;) {
    const m = set.length, rows = set.map(a => [...set.map(c => A[a * k + c]), 1, b[a]]);
    rows.push([...set.map(() => 1), 0, 1]);
    for (let i = 0; i <= m; i++) {
      let best = i;
      for (let q = i + 1; q <= m; q++) if (Math.abs(rows[q][i]) > Math.abs(rows[best][i])) best = q;
      [rows[i], rows[best]] = [rows[best], rows[i]];
      for (let q = 0; q <= m; q++) if (q !== i) {
        const by = rows[q][i] / rows[i][i];
        for (let c = i; c <= m + 1; c++) rows[q][c] -= by * rows[i][c];
      }
    }
    const shares = set.map((_, i) => rows[i][m + 1] / rows[i][i]), low = shares.indexOf(Math.min(...shares));
    if (shares[low] >= 0) return [set, shares];
    set = set.filter((_, i) => i !== low);
  }
}
