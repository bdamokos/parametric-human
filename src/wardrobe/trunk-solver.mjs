// The solver behind the body of a top in trunk-fit.mjs: a net of cloth around
// the trunk, as plain numbers in typed arrays, and what it does to the stitches
// that lie on it. The order of its sums is part of the result, as in
// lap-solver.mjs, and all of it is one function that a worker can be made of.
import { crewOf, faster } from '../shared/crew.mjs';

function trunkWork(kernels) {
  // Nodes around the net, and the parts of the trunk that carry them.
  const cols = 64, groups = 4, frame = 16 * groups;
  // Steps while the trunk bends and while the cloth falls, and steps a second.
  const bends = 40, falls = 120, rate = 300;
  const { hypot, floor, min, max, sqrt } = Math;
  const clamp = (v, low, high) => max(low, min(high, v)), wrap = c => (c % cols + cols) % cols;

  // Even out n values at every node with those of its neighbours.
  function blur(array, n, rows, passes) {
    for (let pass = 0; pass < passes; pass++) {
      const old = array.slice();
      for (let r = 0; r <= rows; r++) {
        const up = max(0, r - 1) * cols, here = r * cols, down = min(rows, r + 1) * cols;
        for (let c = 0; c < cols; c++) {
          const i = n * (here + c), a = n * (up + c), b = n * (down + c), l = n * (here + wrap(c - 1)), k = n * (here + wrap(c + 1));
          for (let g = 0; g < n; g++) array[i + g] = .5 * old[i + g] + .125 * (old[a + g] + old[b + g] + old[l + g] + old[k + g]);
        }
      }
    }
  }

  // Points as the matrices from place m on carry them.
  function carry({ points, skin }, matrices, m, out) {
    out.fill(0);
    for (let j = 0, i = 0; i < points.length; j += groups, i += 3) for (let g = 0; g < groups; g++) {
      const w = skin[j + g], e = m + 16 * g;
      if (!w) continue;
      for (let a = 0; a < 3; a++) out[i + a] += w * (matrices[e + a] * points[i] + matrices[e + 4 + a] * points[i + 1] + matrices[e + 8 + a] * points[i + 2] + matrices[e + 12 + a]);
    }
    return out;
  }

  // Hang the columns of the net from their upper ends. Each keeps its length and
  // slides along the body, so that its hem comes down where the body bends in
  // and goes up where it bends out.
  function slide(from, run, rows, out) {
    for (let c = 0; c < cols; c++) {
      let k = 0, measured = -1, passed = 0, length = 0, x = 0, y = 0, z = 0;
      for (let r = 0; r <= rows; r++) {
        const goal = run[r * cols + c];
        for (; k < rows; k++) {
          if (measured < k) {
            const a = 3 * (k * cols + c), b = a + 3 * cols;
            x = from[b] - from[a]; y = from[b + 1] - from[a + 1]; z = from[b + 2] - from[a + 2];
            length = hypot(x, y, z);
            measured = k;
          }
          if (!(passed + length < goal)) break;
          passed += length;
        }
        const t = (goal - passed) / (length || 1), a = 3 * (k * cols + c), i = 3 * (r * cols + c);
        out[i] = from[a] + t * x; out[i + 1] = from[a + 1] + t * y; out[i + 2] = from[a + 2] + t * z;
      }
    }
    return out;
  }

  // The outward normal at every node, and with a frame wanted, the turn of it.
  function normals(points, rows, out, turn) {
    for (let r = 0, j = 0; r <= rows; r++) for (let c = 0; c < cols; c++, j++) {
      const n = 3 * (max(0, r - 1) * cols + c), s = 3 * (min(rows, r + 1) * cols + c);
      const w = 3 * (r * cols + wrap(c - 1)), e = 3 * (r * cols + wrap(c + 1));
      let ax = points[e] - points[w], ay = points[e + 1] - points[w + 1], az = points[e + 2] - points[w + 2];
      const bx = points[n] - points[s], by = points[n + 1] - points[s + 1], bz = points[n + 2] - points[s + 2];
      let x = ay * bz - az * by, y = az * bx - ax * bz, z = ax * by - ay * bx;
      const l = 1 / (hypot(x, y, z) || 1);
      x *= l; y *= l; z *= l;
      out[3 * j] = x; out[3 * j + 1] = y; out[3 * j + 2] = z;
      if (!turn) continue;
      const m = 1 / (hypot(ax, ay, az) || 1), q = 9 * j;
      ax *= m; ay *= m; az *= m;
      turn[q] = ax; turn[q + 1] = ay; turn[q + 2] = az;
      turn[q + 3] = x; turn[q + 4] = y; turn[q + 5] = z;
      turn[q + 6] = y * az - z * ay; turn[q + 7] = z * ax - x * az; turn[q + 8] = x * ay - y * ax;
    }
    return out;
  }

  // net: the cloth and the body in it. matrices: how each part of the trunk lies
  // at rest and after every step of the bend.
  function trunkSolver({ points, skin, body, free, ends, limits, rows, room, run, heavy, ground }, matrices) {
    //| const fast = kernels.trunk(arguments[0], matrices, carry({ points, skin }, matrices, 0, new Float64Array(points.length)), { rate, bends, falls });
    //| if (fast) return fast;
    const count = points.length, size = count / 3, cloth = { points, skin }, now = carry(cloth, matrices, 0, new Float64Array(count)), home = now.slice(), last = now.slice();
    const wall = new Float64Array(count), out = new Float64Array(count), old = new Float64Array(count), speed = new Float64Array(count);
    const near = Int32Array.from({ length: size }, (_, j) => j), g = 5 / rate ** 2, rub = .8, drag = Math.exp(-6 / rate), most = 1.2 / rate, total = ends.length / 2;
    // Most threads are slack at any time. The squares of their two lengths tell
    // that without a root. They lie a hair inside the lengths, and the root
    // decides at the very edge.
    const band = Float64Array.from(ends, (_, i) => limits[6 * (i >> 1) + i % 2] ** 2 * (i % 2 ? 1 - 1e-15 : 1 + 1e-15));
    const away = (x, y, z, n) => (x - wall[3 * n]) ** 2 + (y - wall[3 * n + 1]) ** 2 + (z - wall[3 * n + 2]) ** 2;
    // Stay clear of the body at the nearest of its nodes, found anew from where it
    // was a moment ago.
    function clear(seek, rubs) {
      for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j]) {
        // A band at the hem holds up what falls on it.
        if (now[i + 1] < ground) now[i + 1] = ground;
        const X = now[i], Y = now[i + 1], Z = now[i + 2];
        let at = near[j];
        for (let tries = seek ? 3 : 0, d = tries && away(X, Y, Z, at); tries--;) {
          const r = floor(at / cols), c = at - r * cols;
          let best = at;
          for (let side = 0; side < 4; side++) {
            const n = side === 0 ? (r ? at - cols : at) : side === 1 ? (r < rows ? at + cols : at)
              : r * cols + (side === 2 ? c + cols - 1 : c + 1) % cols, e = away(X, Y, Z, n);
            if (e < d) { d = e; best = n; }
          }
          if (best === at) break;
          at = best;
        }
        near[j] = at;
        const q = 3 * at, depth = room[j] - (X - wall[q]) * out[q] - (Y - wall[q + 1]) * out[q + 1] - (Z - wall[q + 2]) * out[q + 2];
        if (depth <= 0) continue;
        now[i] += depth * out[q]; now[i + 1] += depth * out[q + 1]; now[i + 2] += depth * out[q + 2];
        if (!rubs) continue;
        const u = now[i] - old[i], v = now[i + 1] - old[i + 1], w = now[i + 2] - old[i + 2], along = u * out[q] + v * out[q + 1] + w * out[q + 2];
        const x = u - along * out[q], y = v - along * out[q + 1], z = w - along * out[q + 2], hold = min(1, rub * depth / (sqrt(x * x + y * y + z * z) + 1e-9));
        now[i] -= hold * x; now[i + 1] -= hold * y; now[i + 2] -= hold * z;
      }
    }
    // The threads in turn. Work around the cloth both ways, or it creeps to one
    // side.
    function pull(back) {
      for (let n = 0; n < total; n++) {
        const e = back ? total - 1 - n : n, a = ends[2 * e], b = ends[2 * e + 1];
        const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z;
        if (square > band[2 * e] && square < band[2 * e + 1]) continue;
        const l = 6 * e, length = sqrt(square);
        const over = length > limits[l + 1] ? limits[l + 3] * (length - limits[l + 1]) : length < limits[l] ? limits[l + 2] * (length - limits[l]) : 0;
        if (!over) continue;
        const w = over / length, wa = w * limits[l + 4], wb = w * limits[l + 5];
        now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
        now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
      }
    }
    function advance(k) {
      const falling = k >= bends, passes = falling ? 2 : 4;
      if (!falling) {
        const m = frame * (k + 1);
        last.set(home);
        // A hem that is not held slides along with the rest.
        if (ground > -Infinity) carry(cloth, matrices, m, home);
        else slide(carry(cloth, matrices, m, old), run, rows, home);
        normals(carry(body, matrices, m, wall), rows, out);
        for (let i = 0; i < count; i++) now[i] += home[i] - last[i];
      }
      old.set(now);
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const f = free[j], hold = f ? .15 * (1 - f) : 1;
        for (let a = 0; a < 3; a++) {
          if (f && falling) now[i + a] += f * clamp(drag * speed[i + a], -most, most) - (a === 1 ? f * g : 0);
          now[i + a] += hold * (home[i + a] - now[i + a]);
        }
      }
      for (let pass = 0; pass < passes; pass++) {
        pull(k + pass & 1);
        clear(!pass, falling);
      }
      for (let i = 0; i < count; i++) speed[i] = now[i] - old[i];
    }
    // Heavy cloth makes no small folds.
    function press() {
      for (let i = 0; i < count; i++) now[i] -= home[i];
      blur(now, 3, rows, heavy);
      for (let i = 0; i < count; i++) now[i] += home[i];
      clear(true, false);
      return now;
    }
    return { steps: bends + falls, advance, press };
  }

  // The turn of each node from the cut to the solved net.
  function turnsOf({ flat, rows }, shape) {
    const now = new Float64Array(flat.length), turned = new Float32Array(flat.length);
    normals(shape, rows, new Float64Array(shape.length), now);
    for (let j = 0; j < flat.length; j += 9) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      let sum = 0;
      for (let k = 0; k < 3; k++) sum += now[j + 3 * k + r] * flat[j + 3 * k + c];
      turned[j + 3 * c + r] = sum;
    }
    return turned;
  }

  // How far the net carries stitches from where the skinning puts them, and how
  // it turns their normals, for the stitches from one to another. Three by three
  // nodes carry each, so that a coarse net leaves no corners in the cloth.
  function bake({ points, flat, free, rows, calmed }, { rest, lit, off, node, fade, owner, weight }, { shape, turned }, matrices, out, begin, end) {
    //| if (kernels.lay(...arguments)) return out;
    const e = new Float64Array(16), t = new Float64Array(9), a = new Float64Array(3), b = new Float64Array(3), last = matrices.length - frame;
    for (let v = begin; v < end; v++) {
      const i = 3 * v, x = rest[i], y = rest[i + 1], z = rest[i + 2], f = off[2 * v], h = off[2 * v + 1], r = node[2 * v], c = node[2 * v + 1];
      a[0] = .5 * (.5 - f) ** 2; a[1] = .75 - f * f; a[2] = .5 * (.5 + f) ** 2;
      b[0] = .5 * (.5 - h) ** 2; b[1] = .75 - h * h; b[2] = .5 * (.5 + h) ** 2;
      e.fill(0); t.fill(0);
      let px = x, py = y, pz = z, qx = 0, qy = 0, qz = 0;
      for (let m = 0; m < 3; m++) for (let n = 0; n < 3; n++) {
        const w = a[n] * b[m], j = clamp(r + m - 1, 0, rows) * cols + wrap(c + n - 1);
        px -= w * points[3 * j]; py -= w * points[3 * j + 1]; pz -= w * points[3 * j + 2];
        qx += w * shape[3 * j]; qy += w * shape[3 * j + 1]; qz += w * shape[3 * j + 2];
        for (let k = 0; k < 9; k++) t[k] += w * turned[9 * j + k];
      }
      // The folds of the pose take the place of those in the cut.
      const mid = clamp(r, 0, rows) * cols + wrap(c), ax = flat[9 * mid + 3], ay = flat[9 * mid + 4], az = flat[9 * mid + 5], calm = calmed * free[mid];
      const proud = clamp(px * ax + py * ay + pz * az, -.008, .008) * calm;
      px -= proud * ax; py -= proud * ay; pz -= proud * az;
      qx += t[0] * px + t[3] * py + t[6] * pz; qy += t[1] * px + t[4] * py + t[7] * pz; qz += t[2] * px + t[5] * py + t[8] * pz;
      let nx = lit[i], ny = lit[i + 1], nz = lit[i + 2];
      if (nx * ax + ny * ay + nz * az > .5) { nx += calm * (ax - nx); ny += calm * (ay - ny); nz += calm * (az - nz); }
      const lx = t[0] * nx + t[3] * ny + t[6] * nz, ly = t[1] * nx + t[4] * ny + t[7] * nz, lz = t[2] * nx + t[5] * ny + t[8] * nz;
      for (let j = 4 * v; j < 4 * v + 4; j++) {
        const w = weight[j], s = last + 16 * owner[j];
        for (let k = 0; k < 16; k++) e[k] += w * matrices[s + k];
      }
      // Back through the skinning blend, whose last row is empty but for the sum
      // of the weights.
      const one = e[15], t1 = e[0] * e[5] - e[1] * e[4], t2 = e[0] * e[6] - e[2] * e[4], t4 = e[1] * e[6] - e[2] * e[5];
      const t7 = e[8] * e[13] - e[9] * e[12], t8 = e[8] * e[14] - e[10] * e[12], t9 = e[8] * one, t10 = e[9] * e[14] - e[10] * e[13], t11 = e[9] * one, t12 = e[10] * one;
      const s = 1 / (t1 * t12 - t2 * t11 + t4 * t9);
      const xx = (e[5] * t12 - e[6] * t11) * s, xy = (e[2] * t11 - e[1] * t12) * s, xz = one * t4 * s;
      const yx = (e[6] * t9 - e[4] * t12) * s, yy = (e[0] * t12 - e[2] * t9) * s, yz = -(one * t2) * s;
      const zx = (e[4] * t11 - e[5] * t9) * s, zy = (e[1] * t9 - e[0] * t11) * s, zz = one * t1 * s;
      const ox = (e[5] * t8 - e[4] * t10 - e[6] * t7) * s, oy = (e[0] * t10 - e[1] * t8 + e[2] * t7) * s, oz = (e[13] * t2 - e[12] * t4 - e[14] * t1) * s;
      const w = 1 / ((e[8] * t4 - e[9] * t2 + e[10] * t1) * s), u = fade[v], k = 6 * v;
      out[k] = u * ((xx * qx + yx * qy + zx * qz + ox) * w - x);
      out[k + 1] = u * ((xy * qx + yy * qy + zy * qz + oy) * w - y);
      out[k + 2] = u * ((xz * qx + yz * qy + zz * qz + oz) * w - z);
      nx = xx * lx + yx * ly + zx * lz; ny = xy * lx + yy * ly + zy * lz; nz = xz * lx + yz * ly + zz * lz;
      const l = 1 / (sqrt(nx * nx + ny * ny + nz * nz) || 1);
      out[k + 3] = u * (nx * l - lit[i]); out[k + 4] = u * (ny * l - lit[i + 1]); out[k + 5] = u * (nz * l - lit[i + 2]);
    }
    return out;
  }

  // One bend in one go, with the stitches of some meshes.
  function solve({ net, matrices, parts }) {
    const solver = trunkSolver(net, matrices);
    for (let k = 0; k < solver.steps; k++) solver.advance(k);
    const shape = solver.press(), bent = { shape, turned: turnsOf(net, shape) };
    return { ...bent, moved: parts.map(part => bake(net, part, bent, matrices, new Float32Array(6 * part.fade.length), 0, part.fade.length)) };
  }
  return { cols, bends, wrap, blur, normals, trunkSolver, turnsOf, bake, solve };
}
const own = trunkWork();
export const { cols, bends, wrap, blur, normals, turnsOf } = own, trunkSolver = (...all) => faster(own).trunkSolver(...all), bake = (...all) => faster(own).bake(...all);
export const trunkCrew = crewOf(trunkWork, null, 'trunkWork');
