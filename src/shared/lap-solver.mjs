// The solver behind the lap of seated.mjs: a net of cloth over tubes and a seat,
// as plain numbers in typed arrays. The order of its sums is part of the result:
// folds magnify the last digit, so another order lays them elsewhere.
//
// All of it is one function that needs nothing from outside, because its source
// is what a worker is made of. What goes in and comes out is plain data.
import { crewOf, faster } from './crew.mjs';

function lapWork(kernels) {
  // The tubes are read in rings of turns columns, a step apart.
  const turns = 48, step = .012;
  // Steps while the legs bend, and how many of them with the tubes of legs that
  // stand. Steps while the cloth falls, while a hand smooths it, and for cloth
  // that starts from a shape close to its rest. Then steps a second.
  const bends = 60, straight = 54, falls = 330, smooths = 200, finish = 90, rate = 420;
  // The room between cloth and what it lies on.
  const gap = .010;
  // A node looks for the tubes around it again once it has gone this far.
  const roam = .02;
  // Numbers per tube, and per tube in one place.
  const T = 8, Q = 12;

  const clamp = (v, low, high) => v < low ? low : v > high ? high : v;
  const smoothstep = (v, low, high) => { const x = clamp((v - low) / (high - low), 0, 1); return x * x * (3 - 2 * x); };

  // Links as [least, most, squash, stretch, share, share]. Most are slack at any
  // time. The squares of their two lengths tell that without a root, so they lie in
  // a band of their own. It is a hair narrower than the lengths, and the root
  // decides at the very edge.
  function linksOf(ends, limits) {
    const band = new Float64Array(ends.length);
    for (let e = 0, i = 0; e < band.length; e += 2, i += 6) {
      band[e] = limits[i] ** 2 * (1 + 1e-15); band[e + 1] = limits[i + 1] ** 2 * (1 - 1e-15);
    }
    return { band, limits: Float64Array.from(limits) };
  }

  // All tubes in two arrays: how far each reaches by turn and height, followed by
  // its roof if it has one, and its numbers.
  function packed(tubes) {
    const reach = new Float64Array(tubes.reduce((sum, t) => sum + t.reach.length + (t.lid ? t.lid.room.length : 0), 0)), info = new Float64Array(T * tubes.length);
    let at = 0;
    tubes.forEach((tube, n) => {
      const { lid } = tube;
      info.set([tube.rows, tube.long, tube.caps[0], tube.caps[1], tube.most + gap, at, lid ? lid.rows : 0, at + tube.reach.length], T * n);
      reach.set(tube.reach, at);
      at += tube.reach.length;
      if (!lid) return;
      reach.set(lid.room, at);
      at += lid.room.length;
    });
    return { count: tubes.length, reach, info };
  }

  // net: the cloth. tubes and bent: the legs while they bend and once they have.
  // limbs and places: at every step of the bend, the matrices of the limbs and
  // where each tube lies (its origin, axis, side and front). Cloth that begins on
  // bent legs has the last step alone, and with `whole` all of its fall to go.
  function lapSolver({ ring, pattern, free, skin, own, slide, lead, wefts, cols, close, ends, links: { band, limits } }, { tubes, bent, limbs: matrices, places: ways, raise, flex, gravity, weight = 1, ahead, seat, begin, whole }) {
    //| const fast = kernels.lap(arguments[0], arguments[1], { rate, bends, falls, smooths, finish });
    //| if (fast) return fast;
    const count = pattern.length, size = count / 3, stitches = wefts.length / 2, limbs = skin.length / size, moves = Q * limbs, wide = begin ? ways.length : ways.length / (bends + 1);
    const now = new Float64Array(count), old = new Float64Array(count), speed = new Float64Array(count), home = new Float64Array(count), last = new Float64Array(count);
    const touched = new Uint8Array(size), out = new Float64Array(3);
    const places = new Float64Array(wide);
    let shapes = tubes;
    // Where each node, and the middle of each wide stitch, last looked for tubes,
    // and which of them it found, one bit each.
    const from = new Float64Array(3 * (size + stitches)), found = new Int32Array(size + stitches);

    function bend(k) {
      const at = begin ? 0 : k, start = moves * at, over = k / bends * raise, under = k / bends * flex;
      shapes = k > straight ? bent : tubes;
      places.set(ways.subarray(wide * at, wide * (at + 1)));
      last.set(home);
      for (let j = 0, i = 0, l = 0; j < size; j++, i += 3) {
        // In front the hips take up cloth and the knees give it out again. Let it
        // run along the legs by as much, and the other way behind them.
        const x = pattern[i], y = pattern[i + 1] - own[j] * (over * slide[2 * j] - under * slide[2 * j + 1]), z = pattern[i + 2];
        let X = 0, Y = 0, Z = 0;
        for (let n = 0, e = start; n < limbs; n++, l++, e += Q) {
          const w = skin[l];
          if (!w) continue;
          X += w * (matrices[e] * x + matrices[e + 3] * y + matrices[e + 6] * z + matrices[e + 9]);
          Y += w * (matrices[e + 1] * x + matrices[e + 4] * y + matrices[e + 7] * z + matrices[e + 10]);
          Z += w * (matrices[e + 2] * x + matrices[e + 5] * y + matrices[e + 8] * z + matrices[e + 11]);
        }
        home[i] = X; home[i + 1] = Y; home[i + 2] = Z;
      }
      // The tubes have moved, so everybody has to look again.
      found.fill(-1);
    }

    // The tubes that a place could touch before it has gone further than roam.
    function look(slot, X, Y, Z) {
      const { count, info } = shapes;
      let bits = 0;
      for (let n = 0, q = 0, k = 0; n < count; n++, q += Q, k += T) {
        const x = X - places[q], y = Y - places[q + 1], z = Z - places[q + 2], t = x * places[q + 3] + y * places[q + 4] + z * places[q + 5];
        const rows = info[k + 6];
        if (rows && t > -roam && t < (rows - 1) * step + roam && X * places[q] > -roam) { bits |= 1 << n; continue; }
        if (t < -info[k + 2] - roam || t > info[k + 1] + info[k + 3] + roam) continue;
        const u = x * places[q + 6] + y * places[q + 7] + z * places[q + 8], v = x * places[q + 9] + y * places[q + 10] + z * places[q + 11], far = info[k + 4] + roam;
        if (u * u + v * v < far * far || rows) bits |= 1 << n;
      }
      from[3 * slot] = X; from[3 * slot + 1] = Y; from[3 * slot + 2] = Z;
      found[slot] = bits;
      return bits;
    }
    const strays = (slot, X, Y, Z) => {
      const x = X - from[3 * slot], y = Y - from[3 * slot + 1], z = Z - from[3 * slot + 2];
      return x * x + y * y + z * z > .98 * roam * roam;
    };

    const sits = !!seat, [upY, upZ] = sits ? seat.up.slice(1) : [0, 0], [aheadY, aheadZ] = sits ? seat.ahead.slice(1) : [0, 0];
    const { height = 0, edge = 0, wide: breadth = 0, round = 0, floor = 0, hips = 0 } = seat ?? {};
    // The way out of the legs and the seat from the place in `out`, if it is
    // inside. The answer lands in `out` too: numbers passed to a function of its
    // own would go through the heap.
    function clear(slot, falling) {
      const spot = out, x0 = spot[0], y0 = spot[1], z0 = spot[2], { reach, info } = shapes, at = places;
      let X = x0, Y = y0, Z = z0, bits = found[slot];
      const s = 3 * slot, dx = X - from[s], dy = Y - from[s + 1], dz = Z - from[s + 2];
      if (bits < 0 || dx * dx + dy * dy + dz * dz > .98 * roam * roam) bits = look(slot, X, Y, Z);
      while (bits) {
        const n = 31 - Math.clz32(bits & -bits), q = Q * n, k = T * n;
        bits &= bits - 1;
        const x = X - at[q], y = Y - at[q + 1], z = Z - at[q + 2], t = x * at[q + 3] + y * at[q + 4] + z * at[q + 5], long = info[k + 1];
        const past = t < 0 ? t : t > long ? t - long : 0, cap = info[past > 0 ? k + 3 : k + 2], lid = info[k + 6];
        const roofed = lid !== 0 && t >= 0 && t < (lid - 1) * step && X * at[q] > 0;
        if (!roofed && (past >= cap || past <= -cap)) continue;
        const u = x * at[q + 6] + y * at[q + 7] + z * at[q + 8], v = x * at[q + 9] + y * at[q + 10] + z * at[q + 11], square = u * u + v * v;
        if (square > info[k + 4] * info[k + 4] && lid === 0) continue;
        // A quarter turn counts one. Cheaper than an angle and just as even here.
        const part = u / (Math.abs(u) + Math.abs(v) + 1e-12), turn = (v < 0 ? 2 - part : part < 0 ? 4 + part : part) * turns / 4;
        const c = turn | 0, f = turn - c, left = c % turns, right = (c + 1) % turns, along = t / step;
        let row = along < 0 ? 0 : along > info[k] - 1.001 ? info[k] - 1.001 : along, h = row | 0, m = row - h, a = info[k + 5] + h * turns, b = a + right;
        a += left;
        const wall = gap + (1 - m) * ((1 - f) * reach[a] + f * reach[b]) + m * ((1 - f) * reach[a + turns] + f * reach[b + turns]);
        if (roofed) {
          row = Math.min(Math.max(0, along), lid - 1.001); h = row | 0; m = row - h; a = info[k + 7] + h * turns; b = a + right;
          a += left;
          const top = (1 - m) * ((1 - f) * reach[a] + f * reach[b]) + m * ((1 - f) * reach[a + turns] + f * reach[b + turns]) - .004, far = Math.sqrt(square);
          if (far > top && far < top + .08) {
            const pull = Math.max(past ? 0 : wall, top) / far - 1;
            X += pull * (u * at[q + 6] + v * at[q + 9]);
            Y += pull * (u * at[q + 7] + v * at[q + 10]);
            Z += pull * (u * at[q + 8] + v * at[q + 11]);
            if (bits && strays(slot, X, Y, Z)) bits = look(slot, X, Y, Z) & -(2 << n);
            continue;
          }
          if (past >= cap || past <= -cap) continue;
        }
        // Straight out of a tube, and away from the middle of its end.
        const share = past * past / (cap * cap) + square / (wall * wall);
        if (share >= 1) continue;
        const push = 1 / Math.sqrt(share + 1e-9) - 1, end = push * past;
        X += push * (u * at[q + 6] + v * at[q + 9]) + end * at[q + 3];
        Y += push * (u * at[q + 7] + v * at[q + 10]) + end * at[q + 4];
        Z += push * (u * at[q + 8] + v * at[q + 11]) + end * at[q + 5];
        if (bits && strays(slot, X, Y, Z)) bits = look(slot, X, Y, Z) & -(2 << n);
      }
      if (sits && falling) {
        const under = floor - Y * upY - Z * upZ;
        if (under > 0) { Y += under * upY; Z += under * upZ; }
        // A block with a rounded rim, open to the back and below. The way out
        // is through the nearest face, or away from the rim.
        const p = Math.abs(X) - breadth + round, q = Y * aheadY + Z * aheadZ - edge + round;
        const r = Y * upY + Z * upZ - height + round, pq = p > q ? p : q, top = pq > r ? pq : r;
        if (top < round) {
          let a = Math.max(0, p), b = Math.max(0, q), c = Math.max(0, r);
          const length = top > 0 ? Math.sqrt(a * a + b * b + c * c) : 1;
          if (top <= 0) { a = p === top ? 1 : 0; b = p !== top && q === top ? 1 : 0; c = p !== top && q !== top ? 1 : 0; }
          const push = Math.min(.004, round - (top > 0 ? length : top)) / length;
          if (push > 0) {
            a *= push * Math.sign(X); b *= push; c *= push;
            X += a; Y += b * aheadY + c * upY; Z += b * aheadZ + c * upZ;
          }
        }
        // Beside the hips a sitter tucks the cloth in, where the hands come down.
        const beyond = r > 0 ? Math.abs(X) - hips - Math.max(0, q + edge - round - .08) : 0;
        if (beyond > 0) X -= Math.sign(X) * Math.min(.004, beyond);
      }
      const x = X - x0, y = Y - y0, z = Z - z0;
      spot[0] = x; spot[1] = y; spot[2] = z;
      return x !== 0 || y !== 0 || z !== 0;
    }

    // The hot loops read arrays from variables of their own, which spares a load
    // of the array itself each time, and do their sums on whole numbers.
    function pull(back) {
      const way = back ? -2 : 2, node = now, tie = ends, near = band, held = limits;
      for (let n = tie.length / 2, e = back ? tie.length - 2 : 0; n > 0; n--, e = e + way | 0) {
        const a = tie[e], b = tie[e + 1 | 0], a1 = a + 1 | 0, a2 = a + 2 | 0, b1 = b + 1 | 0, b2 = b + 2 | 0;
        const ax = node[a], ay = node[a1], az = node[a2], bx = node[b], by = node[b1], bz = node[b2];
        const x = bx - ax, y = by - ay, z = bz - az, square = x * x + y * y + z * z;
        if (square >= near[e] && square <= near[e + 1 | 0]) continue;
        const l = 3 * e | 0, length = Math.sqrt(square), least = held[l], most = held[l + 1 | 0];
        const over = length > most ? held[l + 3 | 0] * (length - most) : length < least ? held[l + 2 | 0] * (length - least) : 0;
        if (over === 0) continue;
        const w = over / length, p = w * held[l + 4 | 0], q = w * held[l + 5 | 0];
        node[a] = ax + p * x; node[a1] = ay + p * y; node[a2] = az + p * z;
        node[b] = bx - q * x; node[b1] = by - q * y; node[b2] = bz - q * z;
      }
    }

    // Folds lie against each other. Two nodes with cloth between them keep the
    // width of a mesh apart, or what the pattern gives them where that is less.
    const heads = new Int32Array(4096), chain = new Int32Array(size), column = new Int32Array(size), row = new Int32Array(size);
    for (let j = 0; j < size; j++) { column[j] = j % cols; row[j] = j / cols | 0; }
    function meet(j, k) {
      const across = Math.abs(column[j] - column[k]);
      if (Math.min(across, cols - across) + Math.abs(row[j] - row[k]) < 3) return;
      const i = 3 * j, u = 3 * k, a = now[i] - now[u], b = now[i + 1] - now[u + 1], c = now[i + 2] - now[u + 2], length = Math.sqrt(a * a + b * b + c * c);
      const room = Math.min(close, Math.hypot(pattern[i] - pattern[u], pattern[i + 1] - pattern[u + 1], pattern[i + 2] - pattern[u + 2]));
      if (length >= room || !length) return;
      const push = .4 * (room - length) / (length * (free[j] + free[k])), p = push * free[j], q = push * free[k];
      now[i] += p * a; now[i + 1] += p * b; now[i + 2] += p * c;
      now[u] -= q * a; now[u + 1] -= q * b; now[u + 2] -= q * c;
    }
    const cells = new Int32Array(27);
    function unfold() {
      const width = 1 / close, reach = close * close, node = now, first = heads, next = chain, around = cells, loose = free;
      first.fill(-1);
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        if (!loose[j]) continue;
        const x = Math.floor(node[i] * width), y = Math.floor(node[i + 1] * width), z = Math.floor(node[i + 2] * width);
        // A cell is found by the hash of its three numbers. Most of those around
        // a node are empty, so first see which are not, one bit each.
        const x0 = Math.imul(x - 1, 73856093), x1 = Math.imul(x, 73856093), x2 = Math.imul(x + 1, 73856093);
        let empty = 0, n = 0;
        for (let r = -1; r < 2; r++) for (let q = -1; q < 2; q++, n += 3) {
          const line = Math.imul(y + q, 19349663) ^ Math.imul(z + r, 83492791);
          const a = first[(line ^ x0) & 4095], b = first[(line ^ x1) & 4095], c = first[(line ^ x2) & 4095];
          around[n] = a; around[n + 1] = b; around[n + 2] = c;
          empty |= (a >>> 31 | b >>> 31 << 1 | c >>> 31 << 2) << n;
        }
        for (let full = ~empty & 0x7ffffff; full; full &= full - 1) {
          for (let k = around[31 - Math.clz32(full & -full)]; k >= 0; k = next[k]) {
            const u = 3 * k, a = node[i] - node[u], b = node[i + 1] - node[u + 1], c = node[i + 2] - node[u + 2];
            if (a * a + b * b + c * c < reach) meet(j, k);
          }
        }
        const cell = (x1 ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 4095;
        next[j] = first[cell];
        first[cell] = j;
      }
    }

    // On knees that are higher than the hips, cloth stays where it was laid.
    const slope = Math.max(0, -(gravity[1] * ahead[1] + gravity[2] * ahead[2]));
    const g = 9.8 / rate ** 2, drag = Math.exp(-5 / rate), most = 1.8 / rate, first = begin ? bends + (whole ? 0 : smooths) : 0;
    const [gravityX, gravityY, gravityZ] = gravity, [aheadX, forwardY, forwardZ] = ahead;
    function fall(sweep) {
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const f = free[j];
        if (!f) continue;
        const led = sweep * own[j] * lead[j] * weight;
        let x = drag * speed[i], y = drag * speed[i + 1], z = drag * speed[i + 2];
        x = x < -most ? -most : x > most ? most : x;
        y = y < -most ? -most : y > most ? most : y;
        z = z < -most ? -most : z > most ? most : z;
        now[i] += f * (x + g * (gravityX + led * aheadX));
        now[i + 1] += f * (y + g * (gravityY + led * forwardY));
        now[i + 2] += f * (z + g * (gravityZ + led * forwardZ));
      }
    }
    function hold() {
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const f = free[j], held = f ? .1 * (1 - f) : 1;
        if (!held) continue;
        now[i] += held * (home[i] - now[i]);
        now[i + 1] += held * (home[i + 1] - now[i + 1]);
        now[i + 2] += held * (home[i + 2] - now[i + 2]);
      }
    }
    function rest(falling, grip) {
      // A wide stitch may not straddle a leg either.
      for (let e = 0; e < stitches; e++) {
        const a = wefts[2 * e], b = wefts[2 * e + 1];
        out[0] = .5 * (now[a] + now[b]); out[1] = .5 * (now[a + 1] + now[b + 1]); out[2] = .5 * (now[a + 2] + now[b + 2]);
        if (!clear(size + e, falling)) continue;
        const x = out[0], y = out[1], z = out[2];
        now[a] += x; now[a + 1] += y; now[a + 2] += z;
        now[b] += x; now[b + 1] += y; now[b + 2] += z;
      }
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        if (!free[j]) continue;
        out[0] = now[i]; out[1] = now[i + 1]; out[2] = now[i + 2];
        if (!clear(j, falling)) continue;
        const a = out[0], b = out[1], c = out[2];
        now[i] += a; now[i + 1] += b; now[i + 2] += c;
        touched[j] = 1;
        if (!falling) continue;
        // Friction holds what would slip by less than it can carry.
        const depth = Math.sqrt(a * a + b * b + c * c), nx = a / depth, ny = b / depth, nz = c / depth;
        const x = now[i] - old[i], y = now[i + 1] - old[i + 1], z = now[i + 2] - old[i + 2], along = x * nx + y * ny + z * nz;
        const u = x - along * nx, v = y - along * ny, w = z - along * nz, hold = Math.min(1, grip * depth / (Math.sqrt(u * u + v * v + w * w) + 1e-9));
        now[i] -= hold * u; now[i + 1] -= hold * v; now[i + 2] -= hold * w;
      }
    }
    function measure() {
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const calm = touched[j] ? .8 : 1;
        speed[i] = calm * (now[i] - old[i]); speed[i + 1] = calm * (now[i + 1] - old[i + 1]); speed[i + 2] = calm * (now[i + 2] - old[i + 2]);
        touched[j] = 0;
      }
    }
    function advance(k) {
      const falling = k >= bends, passes = falling ? 1 : 4;
      if (!falling) {
        bend(k + 1);
        for (let i = 0; i < count; i++) now[i] += home[i] - last[i];
      }
      old.set(now);
      // A hand smooths the lap towards the knees before the cloth comes to rest.
      const smoothing = falling ? 1.2 * (1 - smoothstep(k - bends, .6 * smooths, smooths)) : 0;
      if (falling) fall(smoothing + slope);
      hold();
      if (falling && k % 4 === 1) unfold();
      for (let pass = 0; pass < passes; pass++) {
        // Work around the cloth both ways in turn, or it creeps to one side.
        pull(k + pass & 1);
        if (falling ? k % 2 === 0 : pass % 2 === 0) rest(falling, smoothing ? .05 : .5);
      }
      measure();
    }
    // Press out what is sharper than the net can carry.
    function press() {
      for (let pass = 0; pass < 4; pass++) {
        old.set(now);
        for (let j = 0; j < size; j++) if (free[j]) {
          const n = 3 * ring[4 * j], s = 3 * ring[4 * j + 1], w = 3 * ring[4 * j + 2], e = 3 * ring[4 * j + 3], i = 3 * j;
          for (let a = 0; a < 3; a++) now[i + a] += .35 * free[j] * (.25 * (old[n + a] + old[s + a] + old[w + a] + old[e + a]) - old[i + a]);
        }
        for (let j = 0, i = 0; j < size; j++, i += 3) {
          if (!free[j]) continue;
          out[0] = now[i]; out[1] = now[i + 1]; out[2] = now[i + 2];
          if (!clear(j, true)) continue;
          now[i] += out[0]; now[i + 1] += out[1]; now[i + 2] += out[2];
        }
      }
      return now;
    }

    bend(begin ? bends : 0);
    now.set(begin ?? home);
    return { first, steps: begin && !whole ? first + finish : bends + falls, advance, press };
  }

  // A whole solve in one go.
  function solve({ net, task }) {
    const solver = lapSolver(net, task);
    for (let k = solver.first; k < solver.steps; k++) solver.advance(k);
    return solver.press();
  }
  return { bends, straight, turns, step, gap, linksOf, packed, lapSolver, solve };
}
const own = lapWork();
export const { bends, straight, turns, step, gap, linksOf, packed } = own, lapSolver = (...all) => faster(own).lapSolver(...all);
export const lapCrew = crewOf(lapWork, null, 'lapWork');
