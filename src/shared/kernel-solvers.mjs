// Made by scripts/kernels.mjs from the solvers in JavaScript. Change those.

// From src/shared/lap-solver.mjs.
export function lapWork(kernels) {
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
    const fast = kernels.lap(arguments[0], arguments[1], { rate, bends, falls, smooths, finish });
    if (fast) return fast;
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

// From src/shared/cloth-net.mjs.
export function netWork(kernels) {
  const { abs, atan2, sqrt, min, max, exp, floor, ceil, round, PI } = Math;
  const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
  const ease = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // The net: threads round the hips, and metres between its rows.
  const AROUND = 96, ROW = .02;
  // The pull of the hands that spread the tails, and of those that arrange a skirt, in
  // m/s².
  const SPREAD = 30, SWEEP = 14;
  // Room between the body and a net, between a net and the floor, and between two nets.
  const ROOM = .008, OVER = .004, BETWEEN = .002;
  // How often the threads are pulled straight in a small step. The air slows cloth, and
  // far more where that moves flat against it, by the square of its speed.
  const PULLS = 8, DRAG = 5, FLAG = 12;
  // How far below the seam a lap still folds the cloth, in nodes, and how far above it,
  // in metres.
  const BELOW = 4 * AROUND, RIM = .2;
  const LEG_GRIP = .1, FLOOR_GRIP = .35;
  // How deep in the cloth below a net still knows the way out, and how far beside it.
  const CAUGHT = .07, OFF = .022;
  // How far apart two layers of one net are, on a seat.
  const APART = .014, MEETS = .028, LOOK = 5;
  // As how thick a net takes a tube at least, from its middle out.
  const THIN = .024;
  // How thick a hand is round its bones, how steeply cloth goes down to one that is in
  // it, from how far above, and how fast. A leg has to be able to hold it up.
  const PALM = .012, DIP = 2, DEPTH = .16, SINKS = .6;
  // How often the way out of a fold is evened out in time.
  const SLIPS = 2;

  const unit = (x, y, z) => { const s = 1 / (sqrt(x * x + y * y + z * z) || 1); return [x * s, y * s, z * s]; };
  const across = ([a, b, c], [x, y, z]) => [b * z - c * y, c * x - a * z, a * y - b * x];
  function joined(lists) {
    const out = new Float32Array(lists.reduce((sum, { length }) => sum + length, 0));
    let from = 0;
    for (const list of lists) { out.set(list, from); from += list.length; }
    return out;
  }
  const wrap = i => (i % AROUND + AROUND) % AROUND;

  // A seat is a box: { x, z } its middle, `wide` and `deep` its size, `top` its height
  // and `yaw` where its front faces. It goes down to the floor or is `thick`, with room below. Its edges are round by this radius, in metres.
  const EDGE = .02, SAT = .05;
  // How much further out than a round corner a sharp one is, at most, and along a way whose
  // largest part of one is `most`. A little more than that, by 3 mm at an edge and 6 at a
  // corner: between two stitches on either side cloth cuts straight across.
  const CUT = 1.4, CORNER = CUT * (sqrt(3) - 1), spare = (edge, most) => edge * (CORNER - CUT * (1 / most - 1));
  function seatBox({ x = 0, z = 0, wide, deep, top, thick = Infinity, yaw = 0 }) {
    const s = Math.sin(yaw), c = Math.cos(yaw), W = wide / 2 - EDGE, D = deep / 2 - EDGE, T = top - EDGE, B = top - thick + EDGE, out = { x: 0, y: 0, z: 0, depth: 0 };
    return {
      box: [1, x, z, wide / 2, deep / 2, top, thick, s, c],
      // The way out for a point that is in the box or nearer to it than `room`. With `sharp`
      // it goes the same way, but as far as out of a box with sharp edges.
      against(X, Y, Z, room, sharp = false) {
        if (sharp) room += EDGE * CORNER;
        const a = X - x, b = Z - z, u = c * a - s * b, v = s * a + c * b, du = abs(u) - W, dv = abs(v) - D, dy = max(Y - T, B - Y), far = EDGE + room;
        if (du >= far || dv >= far || dy >= far) return null;
        let nu = max(0, du), nv = max(0, dv), ny = max(0, dy);
        const l = sqrt(nu * nu + nv * nv + ny * ny);
        if (l >= far) return null;
        if (l) { out.depth = far - l; nu /= l; nv /= l; ny /= l; }
        else {
          // Right inside: by the nearest face.
          const most = max(du, dv, dy);
          out.depth = far - most; nu = +(du === most); nv = +(dv === most && !nu); ny = +!(nu || nv);
        }
        if (sharp && (out.depth -= spare(EDGE, max(nu, nv, ny))) <= 0) return null;
        nu *= u < 0 ? -1 : 1; nv *= v < 0 ? -1 : 1; ny *= B - Y > Y - T ? -1 : 1;
        out.x = c * nu + s * nv; out.y = ny; out.z = c * nv - s * nu;
        return out;
      },
      // How high the ground is under a place: the seat, going over to the floor beside it.
      ground(X, Z, floorY, Y = top) { const a = X - x, b = Z - z; return Y < top - thick ? floorY : floorY + (top - floorY) * ease(min(wide / 2 - abs(c * a - s * b), deep / 2 - abs(s * a + c * b)), -.06, .06); },
      // How far a point lies on it, from 0 to 1.
      under(X, Y, Z) { const a = X - x, b = Z - z; return ease(top + SAT - Y, 0, .02) * ease(Y - top + SAT, 0, .02) * ease(wide / 2 - abs(c * a - s * b), -.01, .01) * ease(deep / 2 - abs(s * a + c * b), -.01, .01); },
    };
  }

  // Other things are made of `list`: boxes, rods and discs in plain numbers, metres.
  // { axes, at, half } is a box with its three ways as rows, { a, way, long, from, to } a rod
  // from one radius to another, { axes, at, radius, half } a disc across its second way. Each
  // has its `kind`, stands in the world or in one of the `parts` that move, and `bears`
  // whoever sits on it. A `seat` is the first of them.
  function solidsOf({ seat, list: given = [], parts = 0, rides = -1 }) {
    const first = seat && seatBox(seat);
    if (!given.length) return first;
    // The threads lie up to 3 cm apart. A tube that is thinner than that would slip through between them.
    const list = given.map(solid => solid.kind === 'rod' ? { ...solid, from: max(THIN, solid.from), to: max(THIN, solid.to) } : solid);
    const [ux, uy, uz, vx, vy, vz, wx, wy, wz] = Array(9).keys(), hit = { x: 0, y: 0, z: 0, depth: 0, carry: null }, all = { x: 0, y: 0, z: 0, depth: 0, carry: null }, spot = { y: 0, inside: 0, across: 0, low: 0 };
    // Where each part is: three ways as columns, one row after the other, and its place.
    const frames = Array.from({ length: parts }, () => ({ was: new Float64Array(12), is: new Float64Array(12), here: new Float64Array(12), last: new Float64Array(12), carry: new Float64Array(12), known: false }));
    const kinds = {
      box({ axes: A, at, half: [a, b, c] }, X, Y, Z, room, sharp) {
        X -= at[0]; Y -= at[1]; Z -= at[2];
        const u = X * A[ux] + Y * A[uy] + Z * A[uz], v = X * A[vx] + Y * A[vy] + Z * A[vz], w = X * A[wx] + Y * A[wy] + Z * A[wz], edge = min(EDGE, a, b, c), du = abs(u) - a + edge, dv = abs(v) - b + edge, dw = abs(w) - c + edge, far = edge + room + (sharp ? edge * CORNER : 0);
        if (du >= far || dv >= far || dw >= far) return false;
        let nu = max(0, du), nv = max(0, dv), nw = max(0, dw);
        const l = sqrt(nu * nu + nv * nv + nw * nw), most = max(du, dv, dw);
        if (l >= far) return false;
        if (l) { nu /= l; nv /= l; nw /= l; } else { nu = +(du === most); nv = +(dv === most && !nu); nw = +!(nu || nv); }
        hit.depth = far - (l || most) - (sharp ? spare(edge, max(nu, nv, nw)) : 0);
        if (hit.depth <= 0) return false;
        if (u < 0) nu = -nu; if (v < 0) nv = -nv; if (w < 0) nw = -nw;
        hit.x = nu * A[ux] + nv * A[vx] + nw * A[wx]; hit.y = nu * A[uy] + nv * A[vy] + nw * A[wy]; hit.z = nu * A[uz] + nv * A[vz] + nw * A[wz];
        return true;
      },
      rod({ a, way: e, long, from, to }, X, Y, Z, room) {
        X -= a[0]; Y -= a[1]; Z -= a[2];
        const t = clamp(X * e[0] + Y * e[1] + Z * e[2], 0, long), x = X - t * e[0], y = Y - t * e[1], z = Z - t * e[2], r = sqrt(x * x + y * y + z * z), far = from + (to - from) * t / long + room;
        if (r >= far) return false;
        hit.depth = far - r;
        // On the axis itself: up.
        if (r > 1e-6) { hit.x = x / r; hit.y = y / r; hit.z = z / r; } else { hit.x = hit.z = 0; hit.y = 1; }
        return true;
      },
      disc({ axes: A, at, radius, half }, X, Y, Z, room, sharp) {
        X -= at[0]; Y -= at[1]; Z -= at[2];
        const v = X * A[vx] + Y * A[vy] + Z * A[vz], x = X - v * A[vx], y = Y - v * A[vy], z = Z - v * A[vz], r = sqrt(x * x + y * y + z * z), edge = min(EDGE, half), dr = r - radius + edge, dv = abs(v) - half + edge, far = edge + room + (sharp ? edge * CORNER : 0);
        if (dr >= far || dv >= far) return false;
        let nr = max(0, dr), nv = max(0, dv);
        const l = sqrt(nr * nr + nv * nv);
        if (l >= far) return false;
        if (l) { nr /= l; nv /= l; } else { nr = +(dr > dv); nv = 1 - nr; }
        hit.depth = far - (l || max(dr, dv)) - (sharp ? spare(edge, max(nr, nv)) : 0); nr /= r + 1e-9;
        if (hit.depth <= 0) return false;
        if (v < 0) nv = -nv;
        hit.x = nr * x + nv * A[vx]; hit.y = nr * y + nv * A[vy]; hit.z = nr * z + nv * A[vz];
        return true;
      },
    };
    // The top of a thing over a place, how far inside its outline that is, for a box both
    // ways, and its bottom there.
    const tops = {
      box: ({ axes: A, at, half: [a, b, c] }, X, Z) => level(A, at, b, X, Z, (x, y, z) => { spot.across = c - abs(x * A[wx] + y * A[wy] + z * A[wz]); return a - abs(x * A[ux] + y * A[uy] + z * A[uz]); }),
      disc: ({ axes: A, at, radius, half }, X, Z) => level(A, at, half, X, Z, (x, y, z) => { spot.across = Infinity; return radius - sqrt(max(0, x * x + y * y + z * z - half * half)); }),
      rod({ a, way: e, long, from, to }, X, Z) {
        const x = X - a[0], z = Z - a[2], flat = e[0] * e[0] + e[2] * e[2], t = flat > 1e-9 ? clamp((x * e[0] + z * e[2]) / flat, 0, long) : 0, r = from + (to - from) * t / long, off = sqrt((x - t * e[0]) ** 2 + (z - t * e[2]) ** 2), high = sqrt(max(0, r * r - off * off));
        spot.inside = r - off; spot.across = Infinity; spot.y = a[1] + t * e[1] + high; spot.low = spot.y - 2 * high;
      },
    };
    function level(A, at, b, X, Z, inside) {
      const s = A[vy] < 0 ? -b : b, x = X - at[0] - s * A[vx], z = Z - at[2] - s * A[vz], y = abs(A[vy]) > .2 ? -(x * A[vx] + z * A[vz]) / A[vy] : 0;
      spot.y = at[1] + s * A[vy] + y; spot.low = spot.y - 2 * b / max(.2, abs(A[vy]));
      spot.inside = abs(A[vy]) > .2 ? inside(x + s * A[vx], y + s * A[vy], z + s * A[vz]) : -1;
    }
    // What it is over a place in the world. A part that bears somebody stays level enough for that.
    function top(solid, X, Z) {
      if (solid.part === undefined) return tops[solid.kind](solid, X, Z);
      const { here: m } = frames[solid.part], x = X - m[9], z = Z - m[11], turned = solid.held ??= { ...solid };
      // The thing as it stands in the world now.
      const go = ([a, b, c], out) => { out[0] = m[0] * a + m[1] * b + m[2] * c; out[1] = m[3] * a + m[4] * b + m[5] * c; out[2] = m[6] * a + m[7] * b + m[8] * c; return out; };
      if (solid.way) { turned.way = go(solid.way, [0, 0, 0]); turned.a = go(solid.a, [0, 0, 0]); } else { turned.axes = [0, 3, 6].flatMap(k => go(solid.axes.slice(k, k + 3), [0, 0, 0])); turned.at = go(solid.at, [0, 0, 0]); }
      tops[solid.kind](turned, x, z);
      spot.y += m[10]; spot.low += m[10];
    }
    function meets(solid, X, Y, Z, room, sharp) {
      hit.carry = null;
      if (solid.part === undefined) return kinds[solid.kind](solid, X, Y, Z, room, sharp);
      const { here: m, carry } = frames[solid.part], x = X - m[9], y = Y - m[10], z = Z - m[11];
      if (!kinds[solid.kind](solid, m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z, room, sharp)) return false;
      const { x: a, y: b, z: c } = hit;
      hit.x = m[0] * a + m[1] * b + m[2] * c; hit.y = m[3] * a + m[4] * b + m[5] * c; hit.z = m[6] * a + m[7] * b + m[8] * c; hit.carry = carry;
      return true;
    }
    const bearing = list.filter(({ bears }) => bears);
    const still = frame => { frame.carry.fill(0); frame.carry[0] = frame.carry[4] = frame.carry[8] = 1; };
    // The same in plain numbers: kind, part, whether it bears somebody, and its shape.
    const solids = list.flatMap(({ kind, part = -1, bears, axes = [], at = [], half, a = [], way = [], long, from, to, radius }) => {
      const own = [['box', 'rod', 'disc'].indexOf(kind), part, +!!bears, ...kind === 'rod' ? [...a, ...way, long, from, to] : [...axes, ...at, ...kind === 'box' ? half : [radius, half]]];
      return [...own, ...Array(18 - own.length).fill(0)];
    });
    return {
      box: first?.box, solids, frames,
      // How far what somebody rides on goes in a step, over the ground. The air goes along.
      ridden(way) { const frame = frames[rides]; way[0] = frame ? frame.here[9] - frame.last[9] : 0; way[2] = frame ? frame.here[11] - frame.last[11] : 0; },
      // The way out of all of them together: out of one after the other.
      against(X, Y, Z, room, sharp = false) {
        let x = X, y = Y, z = Z, hits = 0;
        const add = on => { all.x = on.x; all.y = on.y; all.z = on.z; all.depth = on.depth; all.carry = on.carry ?? null; x += on.depth * on.x; y += on.depth * on.y; z += on.depth * on.z; hits++; };
        const on = first?.against(X, Y, Z, room, sharp);
        if (on) add(on);
        for (const solid of list) if (meets(solid, x, y, z, room, sharp)) add(hit);
        if (hits > 1) {
          x -= X; y -= Y; z -= Z;
          const l = sqrt(x * x + y * y + z * z);
          if (l < 1e-9) return null;
          all.x = x / l; all.y = y / l; all.z = z / l; all.depth = l;
        }
        return hits ? all : null;
      },
      ground(X, Z, floorY, Y) {
        let high = first ? first.ground(X, Z, floorY, Y) : floorY;
        for (const solid of bearing) { top(solid, X, Z); if (!(Y < spot.low)) high = max(high, floorY + (spot.y - floorY) * ease(min(spot.inside, spot.across), -.06, .06)); }
        return high;
      },
      under(X, Y, Z) {
        let on = first ? first.under(X, Y, Z) : 0;
        for (const solid of bearing) { top(solid, X, Z); on = max(on, ease(spot.y + SAT - Y, 0, .02) * ease(Y - spot.y + SAT, 0, .02) * ease(spot.inside, -.01, .01) * (spot.across < .01 ? ease(spot.across, -.01, .01) : 1)); }
        return on;
      },
      // Where the parts are at the next moment, 12 numbers for each, or right away.
      write(next) { frames.forEach((frame, k) => { const own = next.subarray(12 * k, 12 * k + 12); frame.was.set(frame.known ? frame.is : own); frame.is.set(own); if (!frame.known) frame.here.set(own); frame.known = true; }); },
      put(next) { frames.forEach((frame, k) => { const own = next.subarray(12 * k, 12 * k + 12); frame.here.set(own); frame.is.set(own); frame.known = false; still(frame); }); },
      // Part of the way there, and how that carries what lies on them.
      move(u) {
        for (const { was, is, here, last, carry } of frames) {
          last.set(here);
          for (let k = 0; k < 12; k++) here[k] = was[k] + (is[k] - was[k]) * u;
          const x = unit(here[0], here[3], here[6]), by = x[0] * here[1] + x[1] * here[4] + x[2] * here[7], y = unit(here[1] - by * x[0], here[4] - by * x[1], here[7] - by * x[2]), z = across(x, y);
          for (let a = 0; a < 3; a++) { here[3 * a] = x[a]; here[3 * a + 1] = y[a]; here[3 * a + 2] = z[a]; }
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) carry[3 * a + b] = here[3 * a] * last[3 * b] + here[3 * a + 1] * last[3 * b + 1] + here[3 * a + 2] * last[3 * b + 2];
          for (let a = 0; a < 3; a++) carry[9 + a] = here[9 + a] - carry[3 * a] * last[9] - carry[3 * a + 1] * last[10] - carry[3 * a + 2] * last[11];
        }
      },
    };
  }

  // Where the net runs in columns: once round, with a border so that no lookup has
  // to turn round the back. A vent ends the cloth. On both of its sides the columns
  // go on for two more, straight ahead below its upper end.
  function columnsOf(breaks) {
    const list = [], at = new Int32Array(AROUND), real = i => { at[i] = list.length; list.push({ node: i }); };
    if (!breaks.length) {
      list.push({ node: AROUND - 2 }, { node: AROUND - 1 });
      for (let i = 0; i < AROUND; i++) real(i);
      list.push({ node: 0 }, { node: 1 });
    } else breaks.forEach(({ i: from, row }, b) => {
      const next = breaks[(b + 1) % breaks.length], until = next.i > from ? next.i : next.i + AROUND;
      for (const n of [2, 1]) list.push({ node: wrap(from + 1 - n), a: wrap(from + 1), b: wrap(from + 2), n, row });
      for (let i = from + 1; i <= until; i++) real(wrap(i));
      for (const n of [1, 2]) list.push({ node: wrap(until + n), a: wrap(until), b: wrap(until - 1), n, row: next.row });
    });
    return { list, at, wide: list.length };
  }

  const cubic = (n, f) => n === 0 ? (1 - f) ** 3 / 6 : n === 1 ? (3 * f * f * f - 6 * f * f + 4) / 6 : n === 2 ? (1 + 3 * f + 3 * f * f - 3 * f * f * f) / 6 : f * f * f / 6;

  // A smooth surface through the net. `out` and `down` are its directions.
  function surface(rows, { list, at, wide }) {
    const size = wide * (rows + 3), p = new Float32Array(3 * size), out = new Float32Array(3 * size), down = new Float32Array(3 * size);
    const foot = new Float64Array(6), row = 3 * wide;
    return { p, out, down, of: n => 3 * ((floor(n / AROUND) + 1) * wide + at[n % AROUND]),
    // Where it runs beside the node at `k`: on the inner side of a bend.
    mid(k, to) {
      for (let e = 0; e < 3; e++) {
        to[e] = 0;
        for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) to[e] += (i ? 1 : 4) * (j ? 1 : 4) / 36 * p[k + j * row + 3 * i + e];
      }
      return to;
    },
    // The place on it that is nearest to a point beside the node at `k`, and the way
    // out there. The first row begins it, the last one ends it.
    near(k, [x, y, z]) {
      foot.fill(0);
      let r = 0, s = 0, t = 0, a = 0, b = 0, c = 0;
      for (let e = 0; e < 3; e++) {
        const U = (p[k + 3 + e] - p[k - 3 + e]) / 2, V = (p[k + row + e] - p[k - row + e]) / 2;
        let mid = 0;
        for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) mid += (i ? 1 : 4) * (j ? 1 : 4) / 36 * p[k + j * row + 3 * i + e];
        const off = (e ? e > 1 ? z : y : x) - mid;
        r += U * U; s += U * V; t += V * V; a += off * U; b += off * V;
      }
      c = r * t - s * s + 1e-18;
      const u = clamp((a * t - b * s) / c, -1, 1), v = clamp((b * r - a * s) / c, k < 2 * row ? 0 : -1, k >= (rows + 1) * row ? 0 : 1), i = u > 0 ? 0 : -1, j = v > 0 || k < 2 * row ? 0 : -1, f = u - i, g = v - j, base = k + 3 * i + row * j;
      for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) {
        const w = cubic(m, g) * cubic(n, f), q = base + (m - 1) * row + 3 * (n - 1);
        foot[0] += w * p[q]; foot[1] += w * p[q + 1]; foot[2] += w * p[q + 2];
      }
      for (let m = 0; m < 2; m++) for (let n = 0; n < 2; n++) { const w = (m ? g : 1 - g) * (n ? f : 1 - f), q = base + m * row + 3 * n; foot[3] += w * out[q]; foot[4] += w * out[q + 1]; foot[5] += w * out[q + 2]; }
      const l = 1 / (sqrt(foot[3] ** 2 + foot[4] ** 2 + foot[5] ** 2) + 1e-9);
      foot[3] *= l; foot[4] *= l; foot[5] *= l;
      return foot;
    },
    fit(nodes, stride = 3) {
      for (let c = 0; c < wide; c++) {
        const { node, a, b, n, row = Infinity } = list[c];
        for (let j = 0; j <= rows; j++) {
          const k = 3 * ((j + 1) * wide + c), first = stride * j * AROUND;
          if (j < row) for (let e = 0; e < 3; e++) p[k + e] = nodes[first + stride * node + e];
          else for (let e = 0; e < 3; e++) p[k + e] = (1 + n) * nodes[first + stride * a + e] - n * nodes[first + stride * b + e];
        }
      }
      const last = (rows + 1) * row;
      for (let k = 0; k < row; k++) {
        p[k] = 2 * p[k + row] - p[k + 2 * row];
        p[last + row + k] = 2 * p[last + k] - p[last - row + k];
      }
      for (let j = 1; j <= rows + 1; j++) for (let i = 1; i < wide - 1; i++) {
        const k = 3 * (j * wide + i);
        const dx = p[k + row] - p[k - row], dy = p[k + row + 1] - p[k - row + 1], dz = p[k + row + 2] - p[k - row + 2];
        const ax = p[k + 3] - p[k - 3], ay = p[k + 4] - p[k - 2], az = p[k + 5] - p[k - 1];
        const x = dy * az - dz * ay, y = dz * ax - dx * az, z = dx * ay - dy * ax, r = 1 / (sqrt(x * x + y * y + z * z) + 1e-9), s = 1 / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9);
        out[k] = r * x; out[k + 1] = r * y; out[k + 2] = r * z;
        down[k] = s * dx; down[k + 1] = s * dy; down[k + 2] = s * dz;
      }
    } };
  }

  // ---- The body

  // How near cloth lies when it hides the skin, and how far skin is drawn in to
  // stay under it.
  const NEAR = .013, IN = .05;
  // The cells of a rod: along it, over each of its ends, and round it.
  const LONG = 9, CAP = 3, ALONG = LONG + 2 * CAP + 1, ROUND = 16;

  // A polynomial for atan2, good to a tenth of a degree and quick.
  function angle(y, x) {
    const a = abs(x), b = abs(y), t = min(a, b) / (max(a, b) + 1e-30), q = t * t, r = ((-.0464964749 * q + .15931422) * q - .327622764) * q * t + t, s = b > a ? PI / 2 - r : r;
    return y < 0 ? (x < 0 ? s - PI : -s) : x < 0 ? PI - s : s;
  }
  // Where a point is on a rod: distance from it, the direction away from it, the
  // cell along it and the one round it.
  const spot = { s: 0, f: 0, x: 0, y: 0, z: 0 };
  function locate(rod, X, Y, Z) {
    const t = X * rod[4] + Y * rod[5] + Z * rod[6], c = clamp(t, 0, rod[3]), x = X - c * rod[4], y = Y - c * rod[5], z = Z - c * rod[6], r = sqrt(x * x + y * y + z * z) + 1e-9;
    const over = t - c, side = over && sqrt(max(0, r * r - over * over));
    spot.s = CAP + LONG * c / rod[3] + (over ? CAP * angle(over, side) / (PI / 2) : 0);
    spot.f = (angle(X * rod[10] + Y * rod[11] + Z * rod[12], X * rod[7] + Y * rod[8] + Z * rod[9]) / (2 * PI) + 1) % 1 * ROUND;
    spot.x = x / r; spot.y = y / r; spot.z = z / r;
    return r;
  }

  // The body as rods in flesh, each with the `leg` it belongs to and the joint it
  // comes `from`. The clothes also lie on a `seat`.
  function bodyOf(list, seat = null) {
    const rods = list.map(rod => ({ ...rod, radius: new Float32Array(ALONG * ROUND), before: new Float32Array(ALONG * ROUND), now: new Float32Array(ALONG * ROUND),
      // Origin, length and three axes at the last pose, this one, and the step before and at hand.
      was: new Float64Array(13), is: new Float64Array(13), last: new Float64Array(13), here: new Float64Array(13), carry: new Float64Array(12), far: 0, most: 0 }));
    // What a net reads of them at every step lies together, with room for the nets as well.
    // A seat from before the module came has no numbers for it.
    const legs = [...new Set(list.map(({ leg }) => leg).filter(Boolean))], N = list.length, store = (!seat || 'box' in seat) && kernels.room(1 << 24);
    const fast = store && store.put([[Float64Array, 13 * N], [Float64Array, 12 * N], [Float32Array, ALONG * ROUND * N], [Float64Array, N], Int32Array.from(list, ({ leg }) => legs.indexOf(leg) + 1), Float64Array.from(seat?.box ?? Array(9).fill(0)), Float64Array.from(seat?.solids ?? []), [Float64Array, 24 * (seat?.frames?.length ?? 0)]]);
    if (fast) rods.forEach((rod, k) => { [rod.here, rod.carry, rod.radius] = [13, 12, ALONG * ROUND].map((n, own) => fast.arrays[own].subarray(k * n, k * n + n)); });
    // A cell without a vertex takes the mean of its neighbours. Where no skin is
    // at all, as between hip and trunk, there is nothing to lie on.
    const copy = new Float32Array(ALONG * ROUND);
    function fill(now) {
      for (let pass = 0; pass < 3; pass++) {
        copy.set(now);
        for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) {
          const k = s * ROUND + f;
          if (copy[k]) continue;
          let sum = 0, count = 0;
          for (const r of [copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND], s ? copy[k - ROUND] : 0, s < ALONG - 1 ? copy[k + ROUND] : 0]) if (r) { sum += r; count++; }
          if (count > 1) now[k] = sum / count;
        }
      }
    }
    // The skin of thighs and shins with cloth right over it, a little way in from
    // the hem. It is not drawn there, and shows wherever the cloth has left it.
    // `skins` are its points, as many on each rod and where on that: along and round it.
    const lies = new Float32Array(ALONG * ROUND), skins = [], points = () => skins.reduce((sum, { count }) => sum + count, 0);
    function cover(p, last, marks, m, outside) {
      const all = points();
      for (const { rod: { is, now, far, from }, count, spots } of skins) {
        lies.fill(0);
        for (let k = 0; k < last; k += 3) {
          const X = p[k] - is[0], Y = p[k + 1] - is[1], Z = p[k + 2] - is[2], t = clamp(X * is[4] + Y * is[5] + Z * is[6], 0, is[3]);
          if ((X - t * is[4]) ** 2 + (Y - t * is[5]) ** 2 + (Z - t * is[6]) ** 2 > (far + NEAR) ** 2) continue;
          const away = locate(is, X, Y, Z), s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f), a = spot.s - s, b = spot.f - f, c = s * ROUND + f % ROUND, d = s * ROUND + (f + 1) % ROUND;
          // Cloth caught in a bent knee covers nothing either.
          const skin = now[a < .5 ? c : c + ROUND];
          if (away > skin + NEAR || away < skin - .012) continue;
          // The cells get smaller towards the tip of a knee.
          const tip = max(0, CAP - spot.s, spot.s - CAP - LONG) / CAP, w = tip ? 1.7 / max(.15, Math.cos(tip * PI / 2)) : 1;
          lies[c] += w * (1 - a) * (1 - b); lies[d] += w * (1 - a) * b; lies[c + ROUND] += w * a * (1 - b); lies[d + ROUND] += w * a * b;
        }
        // A cell between two such cells has cloth over it as well.
        for (let k = 0; k < lies.length; k++) copy[k] = min(1, 1.6 * lies[k]);
        for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) {
          const k = s * ROUND + f, round = min(copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND]), along = s && s < ALONG - 1 ? min(copy[k - ROUND], copy[k + ROUND]) : 0;
          lies[k] = max(copy[k], round, along);
        }
        // Towards the edge of the cloth one can look in under it, so skin is drawn there.
        copy.set(lies);
        for (let s = 0; s < ALONG; s++) for (let f = 0; f < ROUND; f++) lies[s * ROUND + f] = min(copy[s * ROUND + f], copy[s * ROUND + (f + 1) % ROUND], copy[s * ROUND + (f + ROUND - 1) % ROUND], copy[max(0, s - 1) * ROUND + f], copy[min(ALONG - 1, s + 1) * ROUND + f]);
        for (let i = 0; i < count; i++, m++) {
          const S = spots[2 * i], F = spots[2 * i + 1], s = min(ALONG - 2, floor(S)), f = floor(F), a = S - s, b = F - f, c = s * ROUND + f % ROUND, d = s * ROUND + (f + 1) % ROUND;
          // The top of a thigh swells through the waist when it is raised. There it is
          // drawn in under the cloth, so that who looks in under the hem sees a whole
          // leg. Only next to the hip it is left out.
          const upper = from.startsWith('thigh') && S < CAP + 8;
          let deep = 0;
          if (upper) {
            const turn = F / ROUND * 2 * PI, x = Math.cos(turn), z = Math.sin(turn), reach = (1 - a) * ((1 - b) * now[c] + b * now[d]) + a * ((1 - b) * now[c + ROUND] + b * now[d + ROUND]), tip = max(0, CAP - S) / CAP * PI / 2, t = tip ? 0 : (S - CAP) / LONG * is[3];
            const [X, Y, Z] = [0, 1, 2].map(e => Math.cos(tip) * (x * is[7 + e] + z * is[10 + e]) - (tip ? Math.sin(tip) * is[4 + e] : 0));
            deep = outside(is[0] + t * is[4] + reach * X, is[1] + t * is[5] + reach * Y, is[2] + t * is[6] + reach * Z, X, Y, Z);
          }
          marks[m + all] = min(deep, IN);
          marks[m] = deep > IN || upper && S < CAP + 2 ? 1 : upper && S < CAP + 7 ? 0 : (1 - a) * ((1 - b) * lies[c] + b * lies[d]) + a * ((1 - b) * lies[c + ROUND] + b * lies[d + ROUND]);
        }
      }
    }
    const mixed = (out, a, b, u) => { for (let k = 0; k < out.length; k++) out[k] = a[k] + (b[k] - a[k]) * u; };
    // The radius of the flesh in the direction of a point.
    function skin(is, radius, { x, y, z }) {
      locate(is, x - is[0], y - is[1], z - is[2]);
      const s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f) % ROUND, g = (f + 1) % ROUND, a = spot.s - s, b = spot.f - floor(spot.f), c = s * ROUND;
      return (1 - a) * ((1 - b) * radius[c + f] + b * radius[c + g]) + a * ((1 - b) * radius[c + ROUND + f] + b * radius[c + ROUND + g]);
    }
    // What of the body a point is in, or nearer to than `room`: how deep, and the
    // way out. In the pose at hand or, when it is `still`, in the last one. The
    // answers are good until the next question.
    const met = [];
    function against(x, y, z, room, still = false) {
      let hits = 0;
      for (const rod of rods) {
        const here = still ? rod.is : rod.here, X = x - here[0], Y = y - here[1], Z = z - here[2];
        const t = clamp(X * here[4] + Y * here[5] + Z * here[6], 0, here[3]), dx = X - t * here[4], dy = Y - t * here[5], dz = Z - t * here[6];
        if (dx * dx + dy * dy + dz * dz > ((still ? rod.most : rod.far) + room) ** 2) continue;
        const radius = still ? rod.now : rod.radius, r = locate(here, X, Y, Z), s = min(ALONG - 2, floor(spot.s)), f = floor(spot.f) % ROUND, g = (f + 1) % ROUND, a = spot.s - s, b = spot.f - floor(spot.f), c = s * ROUND;
        const skin = (1 - a) * ((1 - b) * radius[c + f] + b * radius[c + g]) + a * ((1 - b) * radius[c + ROUND + f] + b * radius[c + ROUND + g]);
        const depth = skin + room + (spot.s < CAP || spot.s > CAP + LONG ? .005 : 0) - r;
        if (skin < .01 || depth <= 0) continue;
        const hit = met[hits++] ??= {};
        hit.x = spot.x; hit.y = spot.y; hit.z = spot.z; hit.depth = depth; hit.carry = rod.carry; hit.leg = rod.leg; hit.rod = rod;
      }
      // Cloth that a bent knee closes on is not held there, it slips out.
      for (let h = 0; h < hits; h++) {
        const a = met[h];
        a.shut = false;
        for (let g = 0; g < hits; g++) { const b = met[g]; if (b.leg && b.leg === a.leg && a.x * b.x + a.y * b.y + a.z * b.z < -.35) a.shut = true; }
      }
      met.count = hits;
      return met;
    }
    // Points along the bones of both hands at the last pose, this one and the step at hand.
    let hands = null, held = null;
    const palms = [];
    return { rods, seat, skins, points, cover, skin, against, palms,
      // Where the rods lie for a net in the same module, and what else of the step at hand has to go there.
      fast: fast && { put: store.put, spots: fast.spots, tell() {
        rods.forEach(({ far }, k) => { fast.arrays[3][k] = far; });
        seat?.frames?.forEach(({ here, carry }, k) => { fast.arrays[7].set(here, 24 * k); fast.arrays[7].set(carry, 24 * k + 12); });
      } },
      // How thick the flesh is, once it is measured.
      filled() { for (const rod of rods) { fill(rod.now); rod.most = rod.now.reduce((m, r) => max(m, r), 0); } },
      begin() { for (const rod of rods) { rod.was.set(rod.is); rod.here.set(rod.is); rod.before.set(rod.now); rod.far = rod.now.reduce((m, r) => max(m, r), 0); } },
      // One pose, as plain numbers, and back again. The last one is then the one before.
      read: () => ({ is: Float64Array.from(rods.flatMap(({ is }) => [...is])), now: joined(rods.map(({ now }) => now)), spots: joined(skins.map(({ spots }) => spots)) }),
      write({ is, now, spots, hands: next, parts }) {
        if (parts) seat.write(parts);
        held = hands ?? next; hands = next;
        rods.forEach((rod, k) => {
          rod.was.set(rod.is); rod.before.set(rod.now);
          rod.is.set(is.subarray(13 * k, 13 * k + 13)); rod.now.set(now.subarray(ALONG * ROUND * k, ALONG * ROUND * (k + 1)));
          rod.most = rod.now.reduce((m, r) => max(m, r), 0);
        });
        let from = 0;
        for (const own of skins) own.spots.set(spots.subarray(from, from += 2 * own.count));
      },
      // Part of the way from the last pose to this one, and how that carries what lies on it.
      move(u) {
        for (let k = 0; k < (hands?.length ?? 0); k++) palms[k] = held[k] + (hands[k] - held[k]) * u;
        seat?.move?.(u);
        for (const rod of rods) {
          const { last, here, carry } = rod;
          last.set(here); mixed(here, rod.was, rod.is, u); mixed(rod.radius, rod.before, rod.now, u);
          const e = unit(here[4], here[5], here[6]), off = -(here[7] * e[0] + here[8] * e[1] + here[9] * e[2]), x = unit(here[7] + e[0] * off, here[8] + e[1] * off, here[9] + e[2] * off);
          here.set(e, 4); here.set(x, 7); here.set(across(x, e), 10);
          for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) carry[3 * a + b] = here[4 + a] * last[4 + b] + here[7 + a] * last[7 + b] + here[10 + a] * last[10 + b];
          for (let a = 0; a < 3; a++) carry[9 + a] = here[a] - carry[3 * a] * last[0] - carry[3 * a + 1] * last[1] - carry[3 * a + 2] * last[2];
          rod.far = rod.radius.reduce((m, r) => max(m, r), 0);
        }
      } };
  }

  // ---- A net

  // `data` are the threads and shape of a net, and `below` the nets it lies on.
  function netOf(data, body, below) {
    const { kind, floorY, weight, rows, held, top, high, belt, turn, breaks, scale, bend, rest, E, S, tight, loose, hangs, free, deep, proud } = data, count = (rows + 1) * AROUND, sewn = (held + 1) * AROUND, threads = tight.length;
    const chair = body.seat, posed = surface(rows, columnsOf(breaks)), point = [0, 0, 0];
    // Whether a vent lies between two columns of a row.
    const parted = (i, di, j) => breaks.some(({ i: b, row }) => j >= row && wrap(b - min(i, i + di)) < abs(di));

    let p = new Float64Array(3 * count), old = new Float64Array(3 * count), speed = new Float64Array(3 * count), pin = new Float64Array(3 * sewn), from = pin.slice(), press = new Float32Array(count), touch = new Uint8Array(count), under = new Uint8Array(count), rode = [0, 0, 0];
    // The same arrays as the loops of a module read.
    const F = Float64Array, f = list => F.from(list), sides = Uint32Array.from({ length: 2 * count }, (_, k) => { const m = k >> 1, j = floor(m / AROUND), i = m % AROUND, d = k % 2 ? 1 : -1; return parted(i, d, j) ? m : j * AROUND + wrap(i + d); });
    const quick = body.fast?.put([p, old, speed, touch, under, sides, Uint32Array.from(E), f(S), f(tight), f(loose), f(hangs), f(deep), f(proud), f(free), [Int32Array, 4096], [Int32Array, count], [F, 4 * count], [F, 3 * count], [Int32Array, count], ...chair ? [[Uint32Array, 48 * count]] : []]);
    const { e } = quick ?? {}, [P, Old, Speed, Touch, Under, Sides, Ends, Spans, Tight, Loose, Hangs, Deep, Proud, Free, Heads, Next, Air, Looked, Found, Pairs] = quick?.spots ?? [], [Here, Carry, Radius, Far, Leg, Seat, Solids, Frames] = body.fast?.spots ?? [];
    if (quick) [p, old, speed, touch, under] = quick.arrays;
    // On straight legs the cloth goes back to its cut, flare and all, so that a
    // movement can begin and end with it as it hangs in any other pose.
    const hung = new Float32Array(3 * count);
    let upright = 0;

    function straighten(back) {
      if (quick) return e.net_straighten(...Ends, ...Spans, ...Tight, ...Loose, ...Hangs, ...P, sewn, back);
      const fixed = 3 * sewn;
      for (let m = 0; m < threads; m++) {
        const t = back ? threads - 1 - m : m, a = E[2 * t], b = E[2 * t + 1], wa = a < fixed ? 0 : 1, wb = b < fixed ? 0 : 1;
        if (!(wa + wb)) continue;
        const x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r2 = x * x + y * y + z * z, most = S[2 * t], least = S[2 * t + 1];
        if (r2 <= most * most && r2 >= least * least) continue;
        const r = sqrt(r2) + 1e-9, g = (r > most ? tight[t] * (r - most) : loose[t] * (r - least)) / (r * (wa + wb));
        p[a] += wa * g * x; p[a + 1] += wa * g * y; p[a + 2] += wa * g * z;
        p[b] -= wb * g * x; p[b + 1] -= wb * g * y; p[b + 2] -= wb * g * z;
      }
      // Nothing gets further from the waist than its thread is long.
      for (let k = sewn; k < count; k++) {
        const a = 3 * (held * AROUND + k % AROUND), b = 3 * k, most = hangs[k], x = p[b] - p[a], y = p[b + 1] - p[a + 1], z = p[b + 2] - p[a + 2], r2 = x * x + y * y + z * z;
        if (r2 > most * most) { const g = most / sqrt(r2); p[b] = p[a] + g * x; p[b + 1] = p[a + 1] + g * y; p[b + 2] = p[a + 2] + g * z; }
      }
    }

    // Cloth on a seat resists being bent, down its threads and round them: a node goes
    // towards the middle of its neighbours, as far as it is more bent there than it is cut.
    const triples = [], cuts = [];
    if (chair) for (const [stiff, di, dj] of [[bend[0], 0, 1], [bend[1], 1, 0]]) if (stiff) for (let j = dj ? 1 : held + 1; j <= rows - dj; j++) for (let i = 0; i < AROUND; i++) {
      if (di && parted(i - 1, 2, j)) continue;
      const n = j * AROUND + i, a = di ? j * AROUND + wrap(i - 1) : n - AROUND, b = di ? j * AROUND + wrap(i + 1) : n + AROUND, own = [0, 1, 2].map(e => (rest[3 * a + e] + rest[3 * b + e]) / 2 - rest[3 * n + e]);
      if (b < sewn) continue;
      const wa = a < sewn ? 0 : .5, wm = n < sewn ? 0 : 1, wb = b < sewn ? 0 : .5, by = stiff / (wa / 2 + wm + wb / 2);
      triples.push(3 * a, 3 * n, 3 * b); cuts.push(wa * by, wm * by, wb * by, scale * sqrt(own[0] ** 2 + own[1] ** 2 + own[2] ** 2));
    }
    const T = Uint32Array.from(triples), C = Float32Array.from(cuts), bends = T.length / 3;
    const bent = quick && bends ? body.fast.put([T, f(C)]) : null;
    function unbend() {
      if (bent) return e.net_unbend(...bent.spots[0], ...bent.spots[1], ...P);
      for (let t = 0; t < bends; t++) {
        const a = T[3 * t], m = T[3 * t + 1], b = T[3 * t + 2], own = C[4 * t + 3], x = (p[a] + p[b]) / 2 - p[m], y = (p[a + 1] + p[b + 1]) / 2 - p[m + 1], z = (p[a + 2] + p[b + 2]) / 2 - p[m + 2], r2 = x * x + y * y + z * z;
        if (r2 <= own * own) continue;
        const more = 1 - own / sqrt(r2), ga = C[4 * t] * more, gm = C[4 * t + 1] * more, gb = C[4 * t + 2] * more;
        p[m] += gm * x; p[m + 1] += gm * y; p[m + 2] += gm * z;
        p[a] -= ga * x; p[a + 1] -= ga * y; p[a + 2] -= ga * z;
        p[b] -= gb * x; p[b + 1] -= gb * y; p[b + 2] -= gb * z;
      }
    }

    function contact() {
      if (quick) { body.fast.tell(); return e.net_contact(...Here, ...Carry, ...Radius, ...Far, ...Leg, ...Seat, ...Solids, ...Frames, ...Deep, ...Free, ...Old, ...P, ...Touch, ...Looked, ...Found, sewn, floorY); }
      for (let n = sewn; n < count; n++) {
        const k = 3 * n, met = body.against(p[k], p[k + 1], p[k + 2], ROOM + .25 * deep[n]), give = free[floor(n / AROUND)];
        if (met.count) touch[n] = 1;
        for (let h = 0; h < met.count; h++) {
          const { x, y, z, depth, shut, carry } = met[h], held = rests(y, p[k], p[k + 1], p[k + 2]), out = min(depth, .03) * give * (1 - held);
          // Nor does a seat push aside what it sits on.
          if (shut || held === 1) continue;
          p[k] += out * x; p[k + 1] += out * y; p[k + 2] += out * z;
          rub(k, x, y, z, LEG_GRIP * out, carry);
        }
        const under = floorY + OVER + .15 * deep[n] - p[k + 1];
        if (under > 0) {
          p[k + 1] += under;
          touch[n] = 1;
          rub(k, 0, 1, 0, FLOOR_GRIP * under, null);
        }
        const on = chair?.against(p[k], p[k + 1], p[k + 2], OVER + .15 * deep[n]);
        if (on) {
          const { x, y, z, depth } = on;
          p[k] += depth * x; p[k + 1] += depth * y; p[k + 2] += depth * z;
          touch[n] = 1;
          rub(k, x, y, z, FLOOR_GRIP * depth, on.carry);
        }
      }
    }
    // Cloth that lies on something goes with it until it is pulled hard enough.
    function rub(k, x, y, z, grip, carry) {
      let a = old[k], b = old[k + 1], c = old[k + 2];
      if (carry) [a, b, c] = [carry[0] * a + carry[1] * b + carry[2] * c + carry[9], carry[3] * a + carry[4] * b + carry[5] * c + carry[10], carry[6] * a + carry[7] * b + carry[8] * c + carry[11]];
      slide(k, x, y, z, grip, a, b, c);
    }
    function slide(k, x, y, z, grip, a, b, c) {
      a = p[k] - a; b = p[k + 1] - b; c = p[k + 2] - c;
      const n = a * x + b * y + c * z;
      a -= n * x; b -= n * y; c -= n * z;
      const slid = sqrt(a * a + b * b + c * c), hold = slid > grip ? grip / slid : 1;
      p[k] -= hold * a; p[k + 1] -= hold * b; p[k + 2] -= hold * c;
    }

    // ---- The nets below this one. Each node knows the one it lies on.

    const beneath = below.map(inner => ({ inner, hint: Int32Array.from({ length: count }, (_, n) => {
      const j = floor(n / AROUND), i = (n % AROUND + turn - inner.turn + AROUND) % AROUND;
      return min(inner.rows, max(0, round((inner.belt - belt + top + j * high - inner.top) / inner.high))) * AROUND + wrap(round(i));
    }) }));
    const homes = beneath.map(({ hint }) => hint.slice());
    const layers = quick && below.every(inner => inner.quick) ? beneath.map(({ hint }, b) => body.fast.put([homes[b], hint])) : [];
    // The nearest node of another net: from its place on the pattern in a wide
    // circle, or in small steps from the last one.
    function seek({ rows }, q, stride, x, y, z, home, wide) {
      let best = home, least = Infinity;
      const look = m => { const a = q[stride * m] - x, b = q[stride * m + 1] - y, c = q[stride * m + 2] - z, r = a * a + b * b + c * c; if (r < least) { least = r; best = m; } };
      if (wide) {
        const j = floor(home / AROUND), i = home % AROUND;
        for (let dj = -8; dj <= 8; dj += 2) if (j + dj >= 0 && j + dj <= rows) for (let di = -16; di <= 16; di += 2) look((j + dj) * AROUND + wrap(i + di));
      } else look(home);
      for (let moved = 0; moved < 8; moved++) {
        const from = best, j = floor(from / AROUND), i = from % AROUND, l = i ? from - 1 : from + AROUND - 1, r = i < AROUND - 1 ? from + 1 : from - AROUND + 1;
        look(l); look(r);
        if (j) { look(from - AROUND); look(l - AROUND); look(r - AROUND); }
        if (j < rows) { look(from + AROUND); look(l + AROUND); look(r + AROUND); }
        if (best === from) break;
      }
      return best;
    }
    const lies = { x: 0, y: 0, z: 0, off: 0, beside: 0 };
    // How far out a point is from another net at one of its nodes, and the way out there.
    function outOf({ rows, normalAt }, q, stride, m, x, y, z) {
      const [nx, ny, nz] = normalAt(q, stride, m), dx = x - q[stride * m], dy = y - q[stride * m + 1], dz = z - q[stride * m + 2], off = dx * nx + dy * ny + dz * nz;
      if (off < -CAUGHT || dx * dx + dy * dy + dz * dz - off * off > OFF * OFF) return null;
      lies.x = nx; lies.y = ny; lies.z = nz; lies.off = off; lies.beside = dx * dx + dy * dy + dz * dz - off * off;
      return lies;
    }
    function lieOn(first) {
      for (const [b, { inner, hint }] of beneath.entries()) {
        if (layers[b]) {
          const [Q, Was, , , Covered, Around, , , , , , , High] = inner.quick.spots;
          e.net_lie(...Q, ...Was, ...High, ...Around, ...Covered, ...layers[b].spots[0], ...layers[b].spots[1], ...Deep, ...Old, ...P, ...Touch, sewn, first ? 1 : 0);
          hint.set(layers[b].arrays[1]);
          continue;
        }
        const { p: q, old: was, proud: high, under } = inner;
        if (first) under.fill(0);
        for (let n = sewn; n < count; n++) {
          const k = 3 * n, m = hint[n] = seek(inner, q, 3, p[k], p[k + 1], p[k + 2], first ? homes[b][n] : hint[n], first), on = outOf(inner, q, 3, m, p[k], p[k + 1], p[k + 2]);
          if (!on) continue;
          const { x, y, z, off } = on, depth = BETWEEN + .6 * high[m] + .4 * deep[n] - off;
          if (depth <= 0) continue;
          const out = min(depth, .03);
          p[k] += out * x; p[k + 1] += out * y; p[k + 2] += out * z;
          touch[n] = under[m] = 1;
          slide(k, x, y, z, LEG_GRIP * out, old[k] + q[3 * m] - was[3 * m], old[k + 1] + q[3 * m + 1] - was[3 * m + 1], old[k + 2] + q[3 * m + 2] - was[3 * m + 2]);
        }
      }
    }
    // On a seat a net comes to lie on itself. Its layers stay a little apart. Which nodes are
    // near enough to matter is looked up now and then.
    const heads = new Int32Array(4096), next = new Int32Array(count), cell = (x, y, z) => (x * 73 + y * 1129 + z * 2917) & 4095;
    let pairs = [], looked = 0;
    let many = -1;
    function meet() {
      if (looked++ % LOOK) return;
      if (quick) {
        many = e.net_meet(...P, ...Heads, ...Next, ...Pairs, sewn);
        if (many !== -1) return;
      }
      heads.fill(-1); pairs = [];
      for (let n = sewn; n < count; n++) {
        const k = 3 * n, x = p[k], y = p[k + 1], z = p[k + 2], a = floor(x / MEETS), b = floor(y / MEETS), c = floor(z / MEETS), j = floor(n / AROUND);
        for (let e = -1; e < 2; e++) for (let f = -1; f < 2; f++) for (let g = -1; g < 2; g++) for (let m = heads[cell(a + e, b + f, c + g)]; m >= 0; m = next[m]) {
          const q = 3 * m, X = x - p[q], Y = y - p[q + 1], Z = z - p[q + 2];
          if (X * X + Y * Y + Z * Z < MEETS * MEETS && !(j - floor(m / AROUND) < 3 && abs(wrap(n - m + AROUND / 2) - AROUND / 2) < 4)) pairs.push(k, q);
        }
        const own = cell(a, b, c);
        next[n] = heads[own]; heads[own] = n;
      }
    }
    function apart() {
      if (many !== -1) return e.net_apart(...Pairs, ...P, many);
      for (let i = 0; i < pairs.length; i += 2) {
        const k = pairs[i], q = pairs[i + 1], X = p[k] - p[q], Y = p[k + 1] - p[q + 1], Z = p[k + 2] - p[q + 2], r2 = X * X + Y * Y + Z * Z;
        if (r2 >= APART * APART || r2 < 1e-12) continue;
        const r = sqrt(r2), by = (APART - r) / (2 * r);
        p[k] += by * X; p[k + 1] += by * Y; p[k + 2] += by * Z;
        p[q] -= by * X; p[q + 1] -= by * Y; p[q + 2] -= by * Z;
      }
    }
    // Hands in the lap of somebody who sits push down what lies over it.
    function shelter(dt) {
      const { palms: all, rods: [{ here }] } = body, x = here[0] + here[3] * here[4] / 2, z = here[2] + here[3] * here[6] / 2, sits = 1 - ease(here[1] - chair.ground(x, z, floorY), .2, .3);
      if (!sits || !all.length) return;
      // A hand that is in a leg pushes nothing into it.
      const palms = [];
      for (let q = 0; q < all.length; q += 3) {
        const met = body.against(all[q], all[q + 1], all[q + 2], .004);
        let leg = false;
        for (let h = 0; h < met.count; h++) leg ||= !!met[h].leg;
        if (!leg) palms.push(all[q], all[q + 1], all[q + 2]);
      }
      if (!palms.length) return;
      let [ax, bx, az, bz] = [Infinity, -Infinity, Infinity, -Infinity];
      for (let q = 0; q < palms.length; q += 3) { ax = min(ax, palms[q]); bx = max(bx, palms[q]); az = min(az, palms[q + 2]); bz = max(bz, palms[q + 2]); }
      const wide = DEPTH / DIP;
      for (let n = sewn; n < count; n++) {
        const k = 3 * n, X = p[k], Y = p[k + 1], Z = p[k + 2];
        if (X < ax - wide || X > bx + wide || Z < az - wide || Z > bz + wide) continue;
        let low = Infinity;
        for (let q = 0; q < palms.length; q += 3) {
          const over = Y - palms[q + 1];
          if (over < -PALM || over > DEPTH) continue;
          low = min(low, palms[q + 1] - PALM + DIP * max(0, sqrt((X - palms[q]) ** 2 + (Z - palms[q + 2]) ** 2) - PALM));
        }
        // Only what lies over the lap, not what hangs beside a hand.
        if (low < Y) p[k + 1] -= min(SINKS * dt, Y - low) * sits * ease(abs(normalAt(p, 3, n)[1]), .3, .6);
      }
    }
    // The floor, or a seat, holds up what lies on it: how much of a push down, along `y`,
    // it takes from the cloth at a place.
    const rests = (y, X, Y, Z) => chair ? ease(-y, .2, .4) * (Y < floorY + .05 ? 1 : chair.under(X, Y, Z)) : y < -.3 && Y < floorY + .05 ? 1 : 0;
    const normal = [0, 0, 0];
    function normalAt(q, stride, m) {
      const j = floor(m / AROUND), i = m % AROUND, l = stride * (parted(i, -1, j) ? m : j * AROUND + wrap(i - 1)), r = stride * (parted(i, 1, j) ? m : j * AROUND + wrap(i + 1)), a = stride * (j ? m - AROUND : m), b = stride * (j < rows ? m + AROUND : m);
      const dx = q[b] - q[a], dy = q[b + 1] - q[a + 1], dz = q[b + 2] - q[a + 2], ax = q[r] - q[l], ay = q[r + 1] - q[l + 1], az = q[r + 2] - q[l + 2];
      const x = dy * az - dz * ay, y = dz * ax - dx * az, z = dx * ay - dy * ax, s = 1 / (sqrt(x * x + y * y + z * z) + 1e-12);
      normal[0] = s * x; normal[1] = s * y; normal[2] = s * z;
      return normal;
    }

    // In front that comes out between the thigh and the belly, elsewhere on its own
    // side. The place alone tells which, so that all layers go the same way. How far
    // each of the upper nodes goes is part of a snapshot, and shows the way to all that
    // is sewn to them.
    const folds = sewn + BELOW, lifted = new Float32Array(3 * folds), room = (below.length ? 2 : .5) * ROOM;
    function deepest(legs, [x, y, z] = point) {
      const met = legs.against(x, y, z, room, true);
      let most = null;
      for (let h = 0; h < met.count; h++) if (met[h].leg && !(met[h].depth <= most?.depth)) most = met[h];
      return most?.depth > 1e-5 ? most : null;
    }
    // `hips` are the place between the hips, and the ways left, up and ahead from there.
    function fold(hips) {
      for (let n = 0; n < folds; n++) {
        const X = p[3 * n], Y = p[3 * n + 1], Z = p[3 * n + 2], a = X - hips[0], b = Y - hips[1], c = Z - hips[2];
        point[0] = X; point[1] = Y; point[2] = Z;
        const front = 1 - ease(abs(atan2(a * hips[3] + b * hips[4] + c * hips[5], a * hips[9] + b * hips[10] + c * hips[11])), 1.1, 1.9);
        for (let pass = 0, met; pass < 12 && (met = deepest(body)); pass++) {
          const { x, y, z, depth, rod: { is } } = met, along = hips[6] * is[4] + hips[7] * is[5] + hips[8] * is[6], side = 1 - front * sqrt(max(0, 1 - along * along));
          // Up, straight out of the leg.
          const [i, j, k] = unit(side * x + front * (hips[6] - along * is[4]), side * y + front * (hips[7] - along * is[5]), side * z + front * (hips[8] - along * is[6]));
          const by = min(.03, depth / max(.25, i * x + j * y + k * z));
          point[0] += by * i; point[1] += by * j; point[2] += by * k;
        }
        lifted[3 * n] = point[0] - X; lifted[3 * n + 1] = point[1] - Y; lifted[3 * n + 2] = point[2] - Z;
      }
    }

    // How deep a point of a thigh has to go in, against the way it faces, to be under
    // the upper part of the skirt as the net lies now. Over the seat that part is cut
    // close, and its pleats reach further in than the skin.
    const upper = min(count, AROUND * ceil(.24 / ROW)), snug = Float32Array.from({ length: rows + 1 }, (_, j) => .03 * (1 - ease(top + j * high, .17, .24)));
    function outside(x, y, z, ax, ay, az) {
      const { out } = posed;
      let deep = 0;
      for (let n = 0; n < upper; n++) {
        const dx = p[3 * n] - x, dy = p[3 * n + 1] - y, dz = p[3 * n + 2] - z, r = dx * dx + dy * dy + dz * dz;
        if (r > .0144) continue;
        const t = dx * ax + dy * ay + dz * az, need = .008 + snug[floor(n / AROUND)] - t, o = posed.of(n);
        // Only cloth that faces the same way lies over it.
        if (need > deep && r - t * t < .0049 && (n < AROUND || out[o] * ax + out[o + 1] * ay + out[o + 2] * az > .1)) deep = need;
      }
      return deep;
    }

    const size = 4 * count + 3 * folds, sweep = kind === 'skirt' ? sweeping() : spreading();
    return {
      quick,
      data, belt, top, length: data.length, rows, count, high, held, sewn, turn, rest, scale, free, deep, proud, folds, room, p, old, under, posed, parted, seek, outOf, rests, normalAt, deepest, beneath, homes, size,
      // Where the cloth stands at first, and its waist there.
      begin({ whole, pin: waist }) {
        sweep.begin();
        p.set(whole); old.set(whole); speed.fill(0); press.fill(0); under.fill(0); lifted.fill(0);
        pin.set(waist); from.set(pin);
      },
      // Where the waist is by now, on legs as straight as this.
      aim(straight, { pin: waist, hung: cut }) {
        upright = straight;
        from.set(pin); pin.set(waist);
        if (upright) hung.set(cut);
      },
      step(dt, u, first) {
        const stay = exp(-DRAG * dt);
        chair?.ridden?.(rode);
        for (let k = 0; k < 3 * sewn; k++) { old[k] = p[k]; p[k] = from[k] + (pin[k] - from[k]) * u; }
        if (quick) {
          const air = quick.arrays[16];
          e.net_face(...Sides, ...P, ...Speed, ...Air, sewn);
          for (let k = 4 * sewn + 3; k < air.length; k += 4) air[k] *= exp(-FLAG * abs(air[k]) * dt) - 1;
          e.net_drift(...Air, ...P, ...Old, ...Speed, sewn, stay, weight * dt, rode[0], rode[2], dt);
        } else
        for (let k = 3 * sewn; k < 3 * count; k += 3) {
          const [x, y, z] = normalAt(p, 3, k / 3), flat = speed[k] * x + speed[k + 1] * y + speed[k + 2] * z, less = flat * (exp(-FLAG * abs(flat) * dt) - 1);
          speed[k] = stay * (speed[k] + less * x); speed[k + 1] = stay * (speed[k + 1] + less * y) - weight * dt; speed[k + 2] = stay * (speed[k + 2] + less * z);
        }
        if (!quick)
        for (let k = 3 * sewn; k < 3 * count; k++) { old[k] = p[k]; p[k] += dt * speed[k] + rode[k % 3]; }
        sweep.pull(dt);
        const home = 1 - exp(-6 * upright * dt);
        if (home) for (let k = 3 * sewn; k < 3 * count; k++) p[k] += home * (hung[k] - p[k]);
        touch.fill(0);
        quick?.arrays[18].fill(-1);
        if (chair) { meet(); shelter(dt); }
        for (let n = 0; n < PULLS; n++) {
          straighten(n % 2);
          if (bends) unbend();
          if (n % 2 || n === PULLS - 1) { if (chair) apart(); contact(); lieOn(first && n === 1); }
        }
        if (quick) e.net_measure(...P, ...Old, ...Speed, sewn, rode[0], rode[2], dt); else
        for (let k = 3 * sewn; k < 3 * count; k++) speed[k] = clamp((p[k] - old[k] - rode[k % 3]) / dt, -3, 3);
        for (let k = 0; k < count; k++) press[k] += (max(touch[k], under[k]) - press[k]) * .12;
      },
      // The nodes as they lie now, in the frame of the hips on the floor.
      take({ x, z, c, s }) {
        const marks = kind === 'skirt' ? body.points() : 0, shot = new Float32Array(size + 2 * marks);
        for (let n = 0; n < count; n++) {
          const X = p[3 * n] - x, Z = p[3 * n + 2] - z;
          shot[4 * n] = c * X + s * Z; shot[4 * n + 1] = p[3 * n + 1] - floorY; shot[4 * n + 2] = c * Z - s * X; shot[4 * n + 3] = press[n];
        }
        for (let k = 0, o = 4 * count; k < 3 * folds; k += 3) { shot[o + k] = c * lifted[k] + s * lifted[k + 2]; shot[o + k + 1] = lifted[k + 1]; shot[o + k + 2] = c * lifted[k + 2] - s * lifted[k]; }
        // What it hides of the legs, and how far they are drawn in under it.
        if (marks) { posed.fit(p); body.cover(p, 3 * AROUND * (rows - 2), shot, size, outside); }
        return shot;
      },
      fold,
      // Cloth slips out of a fold and into it in a few snapshots, not all at once.
      slip(shots) {
        for (let k = 4 * count; k < 4 * count + 3 * folds; k++) {
          for (let pass = 0; pass < SLIPS; pass++) {
            const was = shots.map(shot => shot[k]), last = was.length - 1;
            for (let i = 1; i < last; i++) shots[i][k] = (was[max(0, i - 2)] + 4 * was[i - 1] + 6 * was[i] + 4 * was[i + 1] + was[min(last, i + 2)]) / 16;
          }
        }
      },
      // A snapshot between two others. Only what is hidden in both stays hidden.
      mix: (a, b, by) => kind === 'skirt' ? a.map((v, k) => k < size || k >= size + (a.length - size) / 2 ? v + (b[k] - v) * by : min(v, b[k])) : a.map((v, k) => v + (b[k] - v) * by),
    };

    // How long the legs are.
    function long() { return body.rods.reduce((sum, { leg, is }) => leg ? sum + is[3] / 2 : sum, 0); }
    // Who sits down low spreads the tails over the thighs and out behind the seat.
    function spreading() {
      let tall = 0;
      function pull(dt) {
        const { here } = body.rods[0], x = here[0] + here[3] * here[4] / 2, z = here[2] + here[3] * here[6] / 2, low = 1 - ease((here[1] + here[3] * here[5] / 2 - (body.seat?.ground(x, z, floorY) ?? floorY)) / tall, .2, .34);
        if (!low) return;
        for (let n = sewn; n < count; n++) {
          const k = 3 * n, dx = p[k] - x, dz = p[k + 2] - z, far = SPREAD * low * floor(n / AROUND) / rows * dt * dt * (body.seat ? 1 - ease(p[k + 1] - body.seat.ground(p[k], p[k + 2], floorY, p[k + 1]), .02, .08) : 1) / (Math.hypot(dx, dz) + 1e-6);
          p[k] += far * dx; p[k + 2] += far * dz;
        }
      }
      return { begin() { tall = long(); }, pull };
    }

    // Who sits down on the floor sweeps the back of the skirt under the seat. The
    // hem is then free to come forward, and is drawn over the knees.
    function sweeping() {
      const shins = body.rods.filter(({ from }) => from.startsWith('calf'));
      let tall = 0;
      function pull(dt) {
        const { here } = body.rods[0], [x, , z, wide, ex, , ez] = here, mx = x + wide * ex / 2, mz = z + wide * ez / 2, high = (here[1] + wide * here[5] / 2 - (body.seat?.ground(mx, mz, floorY) ?? floorY)) / tall;
        const seat = 1 - ease(high, .2, .4), lap = 1 - ease(high, .36, .56), r = sqrt(ex * ex + ez * ez) || 1, fx = -ez / r, fz = ex / r;
        if (!lap) return;
        // Each thread of the front goes towards its place between the knees. A little
        // past them the hem hangs by itself.
        for (let i = 0; i < AROUND; i++) {
          const u = clamp(.5 - .75 * Math.sin(2 * PI * i / AROUND), 0, 1), [l, r] = shins, X = l.here[0] * u + r.here[0] * (1 - u) - mx, Z = l.here[2] * u + r.here[2] * (1 - u) - mz, far = sqrt(X * X + Z * Z) + 1e-6;
          way[3 * i] = X / far; way[3 * i + 1] = Z / far; way[3 * i + 2] = far + .09; peak[i] = l.here[1] * u + r.here[1] * (1 - u) + .09;
        }
        for (let n = sewn; n < count; n++) {
          const k = 3 * n, i = n % AROUND, x = p[k] - mx, z = p[k + 2] - mz, front = -cosine[i];
          const back = seat * min(1, max(0, 8 * (.12 - x * fx - z * fz))) * min(1, max(0, 20 * (here[1] - .03 - p[k + 1])));
          const over = front < 0 ? 0 : lap * min(1, 3 * front) * min(1, max(0, 12 * (way[3 * i + 2] - x * way[3 * i] - z * way[3 * i + 1]))) * (n / count) ** 2;
          const by = SWEEP * max(back, over) * dt * dt;
          if (back > over) { p[k] += by * fx; p[k + 2] += by * fz; }
          else {
            p[k] += by * way[3 * i]; p[k + 2] += by * way[3 * i + 1];
            // Over a knee that is higher than the hips, not into the thigh.
            p[k + 1] += 1.3 * by * clamp(8 * (peak[i] - p[k + 1]), 0, 1) * ease(peak[i] - here[1], .1, .2);
          }
        }
      }
      const way = new Float32Array(3 * AROUND), peak = new Float32Array(AROUND);
      const cosine = Float32Array.from({ length: AROUND }, (_, i) => Math.cos(2 * PI * i / AROUND));
      return { begin() { tall = long(); }, pull };
    }
  }

  // ---- The fall

  // `track` holds poses as plain numbers, and the `ways` between them: which one is next
  // and in how many seconds, and which snapshot that is, or none. The first stands
  // upright. At last cloth that comes back to that is as it stood, `back` snapshots long.
  function* fall(body, nets, { poses, start, ways, shots: many, small, back }) {
    const pose = start.pose, take = ({ frame }) => nets.map(net => net.take(frame)), shots = Array(many);
    body.write(pose); body.begin();
    nets.forEach((net, k) => net.begin(start.nets[k]));
    const stood = take(pose);
    for (const [to, seconds, shot] of ways) {
      const now = poses[to] ?? pose;
      if (seconds) {
        const steps = max(1, Math.round(seconds / small));
        body.write(now);
        nets.forEach((net, k) => net.aim(now.upright, now.nets[k]));
        for (let n = 1; n <= steps; n++) {
          body.move(n / steps);
          for (const net of nets) net.step(seconds / steps, n / steps, n === 1);
        }
        for (const net of nets) net.fold(now.hips);
      }
      if (shot >= 0) shots[shot] = take(now);
      yield;
    }
    nets.forEach((net, k) => net.slip(shots.map(shot => shot[k])));
    // Who stands has the cloth as it hangs in any other pose, and gets it back smoothly.
    for (let i = many - 1; i > 0 && (many - 1 - i) * back < 1; i--) shots[i] = nets.map((net, k) => net.mix(stood[k], shots[i][k], ease((many - 1 - i) * back, 0, 1)));
    return shots;
  }

  function falling({ body: { rods, skins, seat }, nets: list, track }) {
    const body = bodyOf(rods, seat && solidsOf(seat)), nets = [];
    for (const { rod, count } of skins) body.skins.push({ rod: body.rods[rod], count, spots: new Float32Array(2 * count) });
    for (const { data, below } of list) nets.push(netOf(data, body, below.map(k => nets[k])));
    return fall(body, nets, track);
  }
  function toTheEnd(run) { for (;;) { const { done, value } = run.next(); if (done) return value; } }
  // A whole fall in one go.
  const solve = data => toTheEnd(falling(data));
  // One whose poses and ways come in pieces. It goes as far as there are ways.
  function open(data) {
    const { poses, ways } = data.track, run = falling(data);
    return piece => {
      if (!piece) return toTheEnd(run);
      poses.push(...piece.poses);
      for (const way of piece.ways) { ways.push(way); run.next(); }
    };
  }
  return { AROUND, ROW, ROOM, OVER, BETWEEN, RIM, CAUGHT, OFF, LONG, CAP, ALONG, ROUND, ease, clamp, wrap, seatBox, solidsOf, columnsOf, surface, locate, spot, bodyOf, netOf, fall, solve, open };
}

// From src/wardrobe/trunk-solver.mjs.
export function trunkWork(kernels) {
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
    const fast = kernels.trunk(arguments[0], matrices, carry({ points, skin }, matrices, 0, new Float64Array(points.length)), { rate, bends, falls });
    if (fast) return fast;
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
    if (kernels.lay(...arguments)) return out;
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

// From src/wardrobe/shoulder-shell.mjs.
export function shoulderWork(kernels) {
  const { sqrt, hypot, floor, min, max, abs, exp } = Math;
  const clamp = (v, low, high) => max(low, min(high, v));
  const smoothstep = (v, low, high) => {
    if (v <= low) return 0;
    if (v >= high) return 1;
    const x = (v - low) / (high - low);
    return x * x * (3 - 2 * x);
  };
  // The arm goes up in so many steps, and the cloth falls into place in so many
  // more, all of them short enough for the threads to keep up.
  const raise = 16, falls = 20, rate = 120;
  // How far up the arm may stop where the cloth finds no room any higher.
  const stages = [.6875, .75, .8125, .875, .9375, 1].map(part => part * raise);
  const still = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];

  // Skin a list of points or directions with a set of joint transforms. Joints
  // without one stay with the chest.
  function skinned({ skinIndex, skinWeight }, ids) {
    const starts = new Uint32Array(ids.length + 1), joints = [], shares = [];
    ids.forEach((i, n) => {
      for (let j = 4 * i; j < 4 * i + 4; j++) if (skinWeight.array[j]) { joints.push(skinIndex.array[j]); shares.push(skinWeight.array[j]); }
      starts[n + 1] = joints.length;
    });
    const used = [...new Set(joints)], link = Uint16Array.from(joints, j => 12 * used.indexOf(j)), share = Float64Array.from(shares), table = new Float64Array(12 * used.length);
    const carry = (frames, from, out, turn = false) => {
      used.forEach((j, u) => table.set(frames.get(j) ?? still, 12 * u));
      for (let n = 0, k = 0; n < ids.length; n++, k += 3) {
        const x = from[k], y = from[k + 1], z = from[k + 2];
        let a = 0, b = 0, c = 0;
        for (let j = starts[n]; j < starts[n + 1]; j++) {
          const e = link[j], w = share[j];
          a += w * (table[e] * x + table[e + 3] * y + table[e + 6] * z); b += w * (table[e + 1] * x + table[e + 4] * y + table[e + 7] * z); c += w * (table[e + 2] * x + table[e + 5] * y + table[e + 8] * z);
          if (!turn) { a += w * table[e + 9]; b += w * table[e + 10]; c += w * table[e + 11]; }
        }
        out[k] = a; out[k + 1] = b; out[k + 2] = c;
      }
      return out;
    };
    Object.assign(carry, { own: { starts, link, share, table }, set(frames, table) { used.forEach((j, u) => table.set(frames.get(j) ?? still, 12 * u)); } });
    return carry;
  }

  // Some points of a list, and what joints some vertices hang on.
  const pick = (from, ids) => Float64Array.from({ length: 3 * ids.length }, (_, k) => from[3 * ids[floor(k / 3)] + k % 3]);

  const held = ({ skinIndex, skinWeight }, ids) => {
    const own = ({ array }) => ({ array: array.constructor.from({ length: 4 * ids.length }, (_, k) => array[4 * ids[floor(k / 4)] + k % 4]) });
    return { skinIndex: own(skinIndex), skinWeight: own(skinWeight) };
  };

  // Neighbours of each vertex, by the edges of the faces.
  function around(index, count) {
    const near = Array.from({ length: count }, () => new Set());
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3];
      if (a !== b) { near[a].add(b); near[b].add(a); }
    }
    return near.map(set => [...set]);
  }

  // Stitches, faces or lists of them by the cell of space they lie in. Cells far
  // apart may share a list, so whoever reads it still has to measure.
  const slot = (x, y, z) => (x * 73856093 ^ y * 19349663 ^ z * 83492791) & 8191;

  // Threads along the edges, and spans over them that resist a sharp fold.
  function weave(points, index, free, { give, squash, fold, firm, spring }) {
    const count = free.length, edges = new Map(), taut = [], bent = [];
    const span = (a, b) => hypot(points[3 * a] - points[3 * b], points[3 * a + 1] - points[3 * b + 1], points[3 * a + 2] - points[3 * b + 2]);
    for (let k = 0; k < index.length; k += 3) for (let j = 0; j < 3; j++) {
      const a = index[k + j], b = index[k + (j + 1) % 3], c = index[k + (j + 2) % 3], key = min(a, b) * count + max(a, b);
      if (!edges.has(key)) edges.set(key, [a, b]);
      edges.get(key).push(c);
    }
    const link = (a, b, least, most, press, pull) => {
      const w = free[a] + free[b], length = span(a, b);
      if (!w || !length) return;
      (most < 2 ? taut : bent).push([3 * a, 3 * b], [(length * least) ** 2, (length * most) ** 2, length * least, length * most, press, pull, most < 2 ? spring : 0, free[a] / w, free[b] / w]);
    };
    const seen = new Set();
    for (const [a, b, c, d] of edges.values()) {
      // The longest side of both faces runs across the grain.
      const length = span(a, b), bias = d !== undefined && length > max(span(a, c), span(b, c), span(a, d), span(b, d)) - 1e-6;
      if (bias) link(a, b, .85, 1.16 + give, .5 * squash, .35);
      else link(a, b, 1, 1 + give, squash, .9);
      if (d !== undefined) link(c, d, bias ? fold - .12 : fold, 9, firm, 0);
    }
    const near = around(index, count);
    for (let v = 0; v < count; v++) for (const a of near[v]) for (const b of near[v]) {
      if (a >= b || seen.has(a * count + b)) continue;
      const across = span(a, b);
      if (across < .985 * (span(a, v) + span(v, b))) continue;
      seen.add(a * count + b);
      link(a, b, fold, 9, firm, 0);
    }
    const all = [...taut, ...bent];
    return { edges: taut.length / 2, ends: Uint32Array.from(all.filter((_, n) => n % 2 === 0).flat()), limits: Float64Array.from(all.filter((_, n) => n % 2).flat()) };
  }

  // points are the cut in the chest's axes, skin the joints they hang on, hold how firmly each stitch stays
  // where skinning alone would put it, collar how near it is to the neckline,
  // body the skin it was cut over, lift how much of the rise of the armpit each
  // stitch of the side panel shares, worn the room for what is under it, and
  // high how far lapels and pockets stand up from it, which a sleeve minds.
  // patches lists the stitches under each crest or pocket, which stiffens them, and
  // armhole those along its seam, one after the other all the way round.
  // sewn marks the seam round the armhole of a lined coat.
  function shoulderShell({ points, patches, armhole, index, skin, hold, collar, lift, worn, high, sleeve, body, fabric, sewn }) {
    // A stitch that is held yields less to its neighbours.
    const count = points.length, size = count / 3, carry = skinned(skin, [...hold.keys()]), flesh = skinned(body.skin, Array.from({ length: body.points.length / 3 }, (_, n) => n));
    const free = Float64Array.from(hold, h => h > .999 ? 0 : 1 - .96 * h);
    const { edges, ends, limits: pattern } = weave(points, index, free, fabric), near = around(body.index, body.points.length / 3), beside = around(index, size);
    // Pair each stitch with the skin under it, and keep the room it was cut
    // with up to the thickness of its layers.
    const under = new Int32Array(size), room = new Float64Array(size);
    for (let n = 0; n < size; n++) {
      let best = Infinity;
      for (let b = 0; b < body.points.length; b += 3) {
        const d = (points[3 * n] - body.points[b]) ** 2 + (points[3 * n + 1] - body.points[b + 1]) ** 2 + (points[3 * n + 2] - body.points[b + 2]) ** 2;
        if (d < best) { best = d; under[n] = b / 3; }
      }
      const b = 3 * under[n];
      let d = 0;
      for (let c = 0; c < 3; c++) d += (points[3 * n + c] - body.points[b + c]) * body.normals[b + c];
      room[n] = clamp(.9 * d, .002, max(fabric.thick, worn[n]));
    }
    // Skinning bunches the neckline where a collarbone rises. A collar is one
    // band, so let its stitches share their moves with those beside them.
    const ring = [...hold.keys()].filter(n => collar[n] > 0), share = new Float64Array(3 * ring.length);
    function settle(home) {
      for (let pass = 0; pass < 24; pass++) {
        for (let r = 0; r < ring.length; r++) {
          const i = 3 * ring[r], near = beside[ring[r]];
          let x = 0, y = 0, z = 0;
          for (let k = 0; k < near.length; k++) {
            const j = 3 * near[k];
            x += home[j] - points[j]; y += home[j + 1] - points[j + 1]; z += home[j + 2] - points[j + 2];
          }
          share[3 * r] = x / near.length + points[i] - home[i]; share[3 * r + 1] = y / near.length + points[i + 1] - home[i + 1]; share[3 * r + 2] = z / near.length + points[i + 2] - home[i + 2];
        }
        for (let r = 0; r < ring.length; r++) for (let a = 0, n = ring[r]; a < 3; a++) home[3 * n + a] += collar[n] * share[3 * r + a];
      }
    }
  // How near each stitch lies to the lower half of the seam round the armhole.
    const far = (n, m) => hypot(points[3 * n] - points[3 * m], points[3 * n + 1] - points[3 * m + 1], points[3 * n + 2] - points[3 * m + 2]);
    const seam = [...hold.keys()].filter(n => beside[n].some(m => sleeve[m] !== sleeve[n])), heights = seam.map(n => points[3 * n + 1]), foot = heights.reduce((a, b) => min(a, b), 9), tall = heights.reduce((a, b) => max(a, b), -9) - foot;
  const beneath = Float64Array.from(hold, (_, n) => (1 - smoothstep(seam.reduce((d, m) => min(d, far(n, m)), 1), .03, .08)) * (1 - smoothstep(points[3 * n + 1] - foot, .4 * tall, .7 * tall)));
    const weight = Float64Array.from(hold, (_, n) => 1 - fabric.carried * (1 - smoothstep(points[3 * n + 1] - foot, .25 * tall, .7 * tall)) * (sleeve[n] || smoothstep(points[3 * n + 1] - foot, -.14, -.04)));
    const crown = Float64Array.from(hold, (h, n) => (1 - h) * (1 - smoothstep(seam.reduce((d, m) => min(d, far(n, m)), 1), .05, .11)) * smoothstep(points[3 * n + 1] - foot, .6 * tall, .85 * tall));
    // The stitches that follow the lower half of that seam, and how much each of
    // those on it counts for them.
    const along = armhole.length ? [...hold.keys()].flatMap(n => {
      const d = armhole.map(m => far(n, m)), least = d.reduce((a, b) => min(a, b)), all = free[n] ? 1 - smoothstep(least, 0, .07) : 0;
      if (!all) return [];
      const near = d.map(v => 1 / (v + 1e-4) ** 2), sum = near.reduce((a, b) => a + b);
      return [{ n, all, share: near.map(v => v / sum) }];
    }) : [];
    // Taut cloth hangs from the armpit. A pull travels one stitch at a time in
    // the loop below, so raise the side panel as a whole.
    const panel = [...lift.keys()].filter(n => lift[n] > 0), crest = panel.filter(n => lift[n] > .999);
    // How far a stitch that is held goes back to its place in one step.
    const pull = Float64Array.from(hold, (h, n) => free[n] ? 1 - (1 - .3 * h ** 2 - .65 * smoothstep(h, .8, .99)) ** 2.5 : 1);
    const nearby = [...kernels.lined(near), ...kernels.lined(beside)];
    const { gap } = fabric, apart = (1.5 * gap) ** 2, top = high.reduce((a, b) => max(a, b), 0);

    // The cloth under a patch moves and turns, but keeps its shape.
    const stiff = patches.map(ids => {
      const middle = [0, 1, 2].map(a => ids.reduce((sum, n) => sum + points[3 * n + a], 0) / ids.length);
      return { ids, own: Float64Array.from({ length: 3 * ids.length }, (_, k) => points[3 * ids[floor(k / 3)] + k % 3] - middle[k % 3]) };
    });
    function brace(now, turns, share) {
      stiff.forEach(({ ids, own }, patch) => {
        const m = new Float64Array(3), A = new Float64Array(9);
        for (const n of ids) for (let a = 0; a < 3; a++) m[a] += now[3 * n + a] / ids.length;
        ids.forEach((n, k) => { for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) A[3 * c + r] += (now[3 * n + r] - m[r]) * own[3 * k + c]; });
        nearestTurn(A, turns[patch]);
        turned(turns[patch]);
        ids.forEach((n, k) => {
          if (!free[n]) return;
          const x = own[3 * k], y = own[3 * k + 1], z = own[3 * k + 2];
          for (let a = 0; a < 3; a++) now[3 * n + a] += share * (m[a] + R[a] * x + R[3 + a] * y + R[6 + a] * z - now[3 * n + a]);
        });
      });
    }

    // Gives the sheet and how far along the path the arm came. Where the cloth
    // finds no room there, it takes the last stage before that leaves some.
    return function* solve(path, rise = 1) {
      // The crown can compress until the canvas takes the strain of an
      // overhead reach. Keep the resistance to sharp folds throughout.
      let limits = pattern;
      if (fabric.relaxedSquash && rise < .6) {
        const slack = (1 - smoothstep(rise, .16, .6)) * (1 - fabric.relaxedSquash / fabric.squash);
        limits = pattern.slice();
        for (let k = 4; k < 9 * edges; k += 9) limits[k] *= 1 - slack;
      }
      let now = points.slice(), home = points.slice(), before = points.slice(), old = points.slice(), speed = new Float64Array(count), normal = new Float64Array(count);
      let wall = new Float64Array(body.points.length), out = new Float64Array(body.points.length), at = under.slice(), turns = stiff.map(() => [0, 0, 0, 1]);
      const g = 4 / rate ** 2, drag = exp(-8 / rate), most = 1.2 / rate;
      let pairs = new Int32Array(4096), needs = new Float64Array(2048), met = 0;
      let heads = new Int32Array(8192), nexts = new Int32Array(size);
      // The same arrays in the memory of a module.
      const F = Float64Array, fast = kernels.arena([now, home, old, normal, wall, out, at, heads, nexts, [F, size], [F, count], points, free, room, hold, high, Uint8Array.from(sleeve), Uint32Array.from(index), ends, limits,
        ...nearby, body.points, body.normals, ...[carry, flesh].flatMap(({ own: { starts, link, share, table } }) => [starts, Uint32Array.from(link), share, table]), [Int32Array, 256 * size], [F, 128 * size], Uint8Array.from(sewn), crown, [F, size]]);
      if (fast) [now, home, old, normal, wall, out, at, heads, nexts] = fast.arrays;
      const [Now, Home, Old, Normal, Wall, Out, At, Heads, Nexts, Loose, Mean, Points, Free, Room, Hold, High, Sleeve, Index, Ends, Limits, NearAt, Near, BesideAt, Beside, Skin, Lit, CarryAt, CarryLink, CarryShare, CarryTable, FleshAt, FleshLink, FleshShare, FleshTable, Pairs, Needs, Sewn, Crown, Slack] = fast?.spots ?? [];
      const away = (n, b) => (now[n] - wall[3 * b]) ** 2 + (now[n + 1] - wall[3 * b + 1]) ** 2 + (now[n + 2] - wall[3 * b + 2]) ** 2;
      function clear(seek, rubs) {
        if (fast) return fast.e.shell_clear(...Free, ...Room, ...Wall, ...Out, ...NearAt, ...Near, ...Old, ...Now, ...At, +seek, +rubs);
        for (let n = 0, i = 0; n < size; n++, i += 3) if (free[n]) {
          if (seek) for (let tries = 4, d = away(i, at[n]); tries--;) {
            let best = at[n];
            for (const b of near[at[n]]) { const e = away(i, b); if (e < d) { d = e; best = b; } }
            if (best === at[n]) break;
            at[n] = best;
          }
          const q = 3 * at[n], depth = room[n] - (now[i] - wall[q]) * out[q] - (now[i + 1] - wall[q + 1]) * out[q + 1] - (now[i + 2] - wall[q + 2]) * out[q + 2];
          if (depth <= 0 || depth > .07) continue;
          now[i] += depth * out[q]; now[i + 1] += depth * out[q + 1]; now[i + 2] += depth * out[q + 2];
          if (!rubs) continue;
          const u = now[i] - old[i], v = now[i + 1] - old[i + 1], w = now[i + 2] - old[i + 2], along = u * out[q] + v * out[q + 1] + w * out[q + 2];
          const x = u - along * out[q], y = v - along * out[q + 1], z = w - along * out[q + 2], grip = min(1, .4 * depth / (hypot(x, y, z) + 1e-9));
          now[i] -= grip * x; now[i + 1] -= grip * y; now[i + 2] -= grip * z;
        }
      }
      // Stitches that lay apart in the cut and have come near each other.
      function meet() {
        const reach = 1.8 * gap + top, limit = reach ** 2;
        if (fast) {
          met = fast.e.shell_meet(...Now, ...Points, ...Free, ...Sleeve, ...High, ...Heads, ...Nexts, ...Pairs, ...Needs, gap, top, apart) >>> 0;
          if (met < 0xffffffff) return;
          throw new Error('Too many stitches near each other');
        }
        met = 0;
        heads.fill(-1);
        for (let n = 0; n < size; n++) {
          const i = 3 * n, X = now[i], Y = now[i + 1], Z = now[i + 2], x = floor(X / reach), y = floor(Y / reach), z = floor(Z / reach);
          for (let a = x - 1; a <= x + 1; a++) for (let b = y - 1; b <= y + 1; b++) for (let c = z - 1; c <= z + 1; c++) {
            for (let m = heads[slot(a, b, c)]; m >= 0; m = nexts[m]) {
              const j = 3 * m;
              if ((X - now[j]) ** 2 + (Y - now[j + 1]) ** 2 + (Z - now[j + 2]) ** 2 > limit || !(free[n] + free[m])) continue;
              const square = (points[i] - points[j]) ** 2 + (points[i + 1] - points[j + 1]) ** 2 + (points[i + 2] - points[j + 2]) ** 2;
              if (square <= apart) continue;
              if (met === pairs.length) {
                const more = new Int32Array(2 * met), wide = new Float64Array(met);
                more.set(pairs); wide.set(needs);
                pairs = more; needs = wide;
              }
              const rise = sleeve[n] === sleeve[m] ? 0 : high[n] + high[m];
              needs[met / 2] = rise ? min(gap + rise, sqrt(square) / 1.5) : gap;
              pairs[met++] = i; pairs[met++] = j;
            }
          }
          const key = slot(x, y, z);
          nexts[n] = heads[key];
          heads[key] = n;
        }
      }
      function part() {
        if (fast) return fast.e.shell_part(...Pairs, ...Needs, ...Free, ...Now, met);
        for (let e = 0; e < met; e += 2) {
          const a = pairs[e], b = pairs[e + 1], x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z, need = needs[e / 2];
          if (square >= need * need || !square) continue;
          const d = sqrt(square);
          const wa = free[a / 3], wb = free[b / 3], w = .8 * (d - need) / d / (wa + wb);
          now[a] += wa * w * x; now[a + 1] += wa * w * y; now[a + 2] += wa * w * z;
          now[b] -= wb * w * x; now[b + 1] -= wb * w * y; now[b + 2] -= wb * w * z;
        }
      }
      // The arm and the skin some part of the way up.
      function pose(part) {
        const frames = path(part);
        if (fast) {
          const { e } = fast;
          carry.set(frames, fast.arrays[29]); flesh.set(frames, fast.arrays[33]);
          e.shell_skin(...CarryAt, ...CarryLink, ...CarryShare, ...CarryTable, ...Points, ...Home, 0);
          settle(home);
          e.shell_skin(...FleshAt, ...FleshLink, ...FleshShare, ...FleshTable, ...Skin, ...Wall, 0);
          e.shell_skin(...FleshAt, ...FleshLink, ...FleshShare, ...FleshTable, ...Lit, ...Out, 1);
          return e.shell_units(...Out);
        }
        carry(frames, points, home);
        settle(home);
        flesh(frames, body.points, wall);
        flesh(frames, body.normals, out, true);
        for (let q = 0; q < out.length; q += 3) { const l = 1 / (hypot(out[q], out[q + 1], out[q + 2]) || 1); out[q] *= l; out[q + 1] *= l; out[q + 2] *= l; }
      }
      function light() {
        if (fast) return fast.e.shell_face(...Now, ...Index, ...Normal);
        face(now, index, normal);
      }
      // How far the armpit has come up.
      const climb = () => crest.length && crest.reduce((sum, n) => sum + now[3 * n + 1] - points[3 * n + 1], 0) / crest.length;
      function step(k) {
        const falling = k >= raise, passes = falling ? 3 : 4;
        if (!falling) {
          before.set(home);
          pose((k + 1) / raise);
          for (let i = 0; i < count; i++) now[i] += home[i] - before[i];
          const rise = climb();
          for (const n of panel) now[3 * n + 1] += .59 * max(0, points[3 * n + 1] + lift[n] * rise - now[3 * n + 1]);
          light();
        }
        old.set(now);
        const puff = falling ? 0 : 5e-4 * fabric.puff;
        for (let n = 0, i = 0; n < size; n++, i += 3) {
          for (let a = 0; a < 3; a++) {
            if (free[n] && falling) now[i + a] += clamp(drag * speed[i + a], -most, most) - (a === 1 ? g * weight[n] : 0);
            if (free[n]) now[i + a] += puff * normal[i + a];
            now[i + a] += pull[n] * (home[i + a] - now[i + a]);
          }
        }
        if (k % 3 === 0) meet();
        for (let pass = 0; pass < passes; pass++) {
          // Work through the cloth both ways in turn, or it creeps to one side.
          // The spans, which come last, change slowly.
          const total = pass % 3 ? edges : ends.length / 2, back = k + pass & 1;
          if (fast) fast.e.shell_pull(...Ends, ...Limits, ...Now, total, back); else
          for (let n = 0; n < total; n++) {
            const e = back ? total - 1 - n : n, l = 9 * e, a = ends[2 * e], b = ends[2 * e + 1];
            const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], square = x * x + y * y + z * z;
            const firm = square > limits[l + 1] ? limits[l + 5] : square < limits[l] ? limits[l + 4] : limits[l + 6];
            if (!firm) continue;
            const w = firm * (1 - limits[l + (square > limits[l + 1] ? 3 : 2)] / sqrt(square)), wa = w * limits[l + 7], wb = w * limits[l + 8];
            now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
            now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
          }
          part();
          brace(now, turns, .5);
          clear(!pass, falling);
        }
        for (let i = 0; i < count; i++) speed[i] = now[i] - old[i];
      }
      // Where the pose leaves no room the sheet has gone through itself. Let the
      // slack there run out, a little further round each time, until it is clear.
      function* clean() {
        let loose = new Float64Array(size), mean = new Float64Array(count);
        if (fast) { loose = fast.arrays[9].fill(0); mean = fast.arrays[10]; }
        for (let round = 0; ; round++) {
          const crossed = yield* tangled(now, index);
          if (!crossed.size || round === 9) return !crossed.size;
          for (const n of crossed) loose[n] = 1;
          const share = min(.95, .75 + .02 * round);
          if (fast) fast.e.shell_spread(...BesideAt, ...Beside, ...Loose, share, 2 + round); else
          for (let ring = 0; ring < 2 + round; ring++) for (let n = 0; n < size; n++) for (const m of beside[n]) if (share * loose[m] > loose[n]) loose[n] = share * loose[m];
          for (let pass = 0; pass < 12; pass++) {
            if (fast) fast.e.shell_smooth(...BesideAt, ...Beside, ...Loose, ...Free, ...Hold, ...Mean, ...Now); else {
            mean.fill(0);
            for (let n = 0; n < size; n++) if (loose[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += now[3 * m + a] / beside[n].length;
            for (let n = 0; n < size; n++) if (loose[n] && free[n]) for (let a = 0; a < 3; a++) now[3 * n + a] += .6 * loose[n] * (1 - .8 * hold[n]) * (mean[3 * n + a] - now[3 * n + a]);
            }
            if (pass % 3 === 2 && round !== 5 && round < 8) clear(true, false);
          }
          yield;
        }
      }
      // The seam under the arm takes most of the pull. Share it with the cloth
    // round it, which also rounds off its corners. Across the chest the armpit
    // stays low and its folds lie close together: leave those.
      function even(passes) {
        const open = smoothstep(climb(), .03, .06);
        if (!open) return;
      const tense = new Float64Array(size), mean = new Float64Array(count);
        for (let e = 0; e < edges; e++) {
        const a = ends[2 * e], b = ends[2 * e + 1], long = sqrt(((now[b] - now[a]) ** 2 + (now[b + 1] - now[a + 1]) ** 2 + (now[b + 2] - now[a + 2]) ** 2) / limits[9 * e + 1]);
        const t = smoothstep(long, 1.2, 1.7);
        for (const n of [a / 3, b / 3]) tense[n] = max(tense[n], t);
        }
        for (let ring = 0; ring < 2; ring++) { const last = tense.slice(); for (let n = 0; n < size; n++) for (const m of beside[n]) tense[n] = max(tense[n], .8 * last[m]); }
        for (let pass = 0; pass < passes; pass++) {
          mean.fill(0);
          for (let n = 0; n < size; n++) if (tense[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += now[3 * m + a] / beside[n].length;
          for (let n = 0; n < size; n++) if (tense[n] && free[n]) for (let a = 0; a < 3; a++) now[3 * n + a] += .5 * open * tense[n] * (1 - hold[n]) * (mean[3 * n + a] - now[3 * n + a]);
        }
        // Under the arm it spans the hollow beside the seam instead of lying in it.
        for (let pass = 0; pass < 15; pass++) {
          light();
          mean.fill(0);
          for (let n = 0, i = 0; n < size; n++, i += 3) if (beneath[n] && free[n]) {
            for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[i + a] += (now[3 * m + a] - now[i + a]) / beside[n].length;
            if (mean[i] * normal[i] + mean[i + 1] * normal[i + 1] + mean[i + 2] * normal[i + 2] <= 0) mean.fill(0, i, i + 3);
          }
          for (let n = 0; n < size; n++) for (let a = 0; a < 3; a++) now[3 * n + a] += .6 * open * beneath[n] * mean[3 * n + a];
        }
        clear(true, false);
      }
      // Sewn to a lining, the seam runs round the armpit in one bow: draw it along the cloth, and the cloth round it with it.
      function bow() {
        const mean = new Float64Array(count), ring = [...sewn.keys()].filter(n => sewn[n]);
        for (let pass = 0; pass < 12; pass++) {
          light();
          mean.fill(0);
          for (const n of ring) if (beneath[n] && free[n]) {
            const line = beside[n].filter(m => sewn[m]), i = 3 * n;
            if (line.length < 2) continue;
            for (const m of line) for (let a = 0; a < 3; a++) mean[i + a] += .5 * beneath[n] * (now[3 * m + a] - now[i + a]) / line.length;
            const out = mean[i] * normal[i] + mean[i + 1] * normal[i + 1] + mean[i + 2] * normal[i + 2];
            for (let a = 0; a < 3; a++) mean[i + a] -= out * normal[i + a];
          }
          if (fast) {
            fast.arrays[10].set(mean);
            fast.e.shell_wide(...BesideAt, ...Beside, ...Sewn, ...Free, ...Mean, 3);
            mean.set(fast.arrays[10]);
          } else
          for (let wide = 0; wide < 3; wide++) for (let n = 0, i = 0; n < size; n++, i += 3) if (!sewn[n] && free[n]) for (let a = 0; a < 3; a++) {
            let sum = 0;
            for (const m of beside[n]) sum += mean[3 * m + a];
            mean[i + a] = .95 * sum / beside[n].length;
          }
          for (let i = 0; i < count; i++) now[i] += mean[i];
        }
        clear(true, false);
      }
      // Its canvas draws the head of the sleeve flat where the arm pushes the cloth together.
      function press() {
        const mean = new Float64Array(count);
        let slack = new Float64Array(size);
        for (let e = 0; e < edges; e++) {
          const a = ends[2 * e], b = ends[2 * e + 1], short = 1 - smoothstep(sqrt(((now[b] - now[a]) ** 2 + (now[b + 1] - now[a + 1]) ** 2 + (now[b + 2] - now[a + 2]) ** 2) / limits[9 * e + 1]), .75, .97);
          for (const n of [a / 3, b / 3]) slack[n] = max(slack[n], short);
        }
        for (let wide = 0; wide < 3; wide++) slack = slack.map((own, n) => (own + beside[n].reduce((sum, m) => sum + slack[m], 0)) / (1 + beside[n].length));
        fast?.arrays[38].set(slack);
        for (let pass = 0; pass < 24; pass++) {
          if (fast) fast.e.shell_flat(...BesideAt, ...Beside, ...Crown, ...Free, ...Slack, ...Mean, ...Now); else {
          mean.fill(0);
          for (let n = 0; n < size; n++) if (crown[n] && free[n]) for (const m of beside[n]) for (let a = 0; a < 3; a++) mean[3 * n + a] += (now[3 * m + a] - now[3 * n + a]) / beside[n].length;
          for (let i = 0; i < count; i++) { const n = floor(i / 3); now[i] += .5 * min(1, 2 * slack[n]) * crown[n] * mean[i]; }
          }
          if (pass % 4 === 3) clear(true, false);
        }
      }
      // The front, the back, the side and the sleeve all meet in one stitch at the
      // bottom of the armhole, which the pull draws to a point. The seam goes round
      // there in a curve: slide it along the cloth, with what lies beside it. Where
      // that takes the cloth through itself, go less far.
      function* round() {
        const far = new Float64Array(size).fill(1);
        for (let slide = 0; slide < 3; slide++) {
          const flat = now.slice();
          curve();
          const bent = now.slice();
          for (let again = 0; ; again++) {
            const crossed = yield* tangled(now, index);
            if (!crossed.size) break;
            if (again === 4) { now.set(flat); return; }
            for (let ring = 0; ring < 2; ring++) for (const n of [...crossed]) for (const m of beside[n]) crossed.add(m);
            for (const n of crossed) far[n] *= .5;
            for (let i = 0; i < count; i++) now[i] = flat[i] + far[floor(i / 3)] * (bent[i] - flat[i]);
          }
        }
      }
      function curve() {
        const long = armhole.length, line = new Float64Array(3 * long), next = new Float64Array(3 * long);
        armhole.forEach((n, r) => { for (let a = 0; a < 3; a++) line[3 * r + a] = now[3 * n + a]; });
        for (let pass = 0; pass < 4; pass++) {
          for (let r = 0; r < long; r++) for (let a = 0; a < 3; a++) {
            const p = line[3 * r + a];
            next[3 * r + a] = p + .5 * beneath[armhole[r]] * ((line[3 * ((r + 1) % long) + a] + line[3 * ((r + long - 1) % long) + a]) / 2 - p);
          }
          line.set(next);
        }
        armhole.forEach((n, r) => { for (let a = 0; a < 3; a++) line[3 * r + a] -= now[3 * n + a]; });
        light();
        for (const { n, share, all } of along) {
          const i = 3 * n;
          let x = 0, y = 0, z = 0;
          for (let r = 0; r < long; r++) { x += share[r] * line[3 * r]; y += share[r] * line[3 * r + 1]; z += share[r] * line[3 * r + 2]; }
          const off = x * normal[i] + y * normal[i + 1] + z * normal[i + 2], much = all * (1 - hold[n]);
          now[i] += much * (x - off * normal[i]); now[i + 1] += much * (y - off * normal[i + 1]); now[i + 2] += much * (z - off * normal[i + 2]);
        }
      }
      const kept = [];
      for (let k = 0; k < raise; k++) {
        step(k);
        if (stages.includes(k + 1)) kept.push({ part: (k + 1) / raise, shape: now.slice(), moves: speed.slice(), skins: at.slice() });
        if (k % 4 === 3) yield;
      }
      for (let first = true; ; first = false) {
        const { part, shape, moves, skins } = kept.pop();
        if (!first) {
          now.set(shape);
          speed.set(moves);
          at.set(skins);
          pose(part);
          meet();
        }
        for (let k = 0; k < falls; k++) {
          step(raise + k);
          if (k % 6 === 5) yield;
        }
        brace(now, turns, .8);
        even(10);
        if (!(yield* clean()) && kept.length) continue;
        if (fabric.carried) {
          press();
          // Where the sheet would meet itself it goes less far, and a little further each time.
          for (let turn = 0; turn < 6; turn++) {
            const from = now.slice(), much = new Float64Array(size).fill(1);
            bow();
            const to = now.slice();
            for (let round = 0; round < 9; round++) {
              const crossed = yield* tangled(now, index);
              if (!crossed.size) break;
              for (const n of crossed) much[n] = 0;
              for (let ring = 0; ring < 8; ring++) for (let n = 0; n < size; n++) for (const m of beside[n]) much[n] = min(much[n], much[m] + .2);
              for (let i = 0; i < count; i++) now[i] = from[i] + (round < 8 && smoothstep(much[floor(i / 3)], 0, 1)) * (to[i] - from[i]);
              yield;
            }
          }
        }
        if (armhole.length) yield* round();
        if (fast) return { shape: now.slice(), part };
        return { shape: now, part };
      }
    };
  }

  // The turn that best explains a set of moves, found from the last one (Müller et
  // al., A Robust Method to Extract the Rotational Part of Deformations, 2016).
  // A turn is a quaternion, R its matrix by columns.
  const R = new Float64Array(9);
  function turned([x, y, z, w]) {
    const x2 = x + x, y2 = y + y, z2 = z + z;
    const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2, wx = w * x2, wy = w * y2, wz = w * z2;
    R[0] = 1 - (yy + zz); R[1] = xy + wz; R[2] = xz - wy;
    R[3] = xy - wz; R[4] = 1 - (xx + zz); R[5] = yz + wx;
    R[6] = xz + wy; R[7] = yz - wx; R[8] = 1 - (xx + yy);
  }
  function nearestTurn(A, turn) {
    for (let pass = 0; pass < 12; pass++) {
      turned(turn);
      let x = 0, y = 0, z = 0, along = 1e-9;
      for (let c = 0; c < 9; c += 3) {
        x += R[c + 1] * A[c + 2] - R[c + 2] * A[c + 1]; y += R[c + 2] * A[c] - R[c] * A[c + 2]; z += R[c] * A[c + 1] - R[c + 1] * A[c];
        along += R[c] * A[c] + R[c + 1] * A[c + 1] + R[c + 2] * A[c + 2];
      }
      const by = 1 / abs(along);
      x *= by; y *= by; z *= by;
      const angle = sqrt(x * x + y * y + z * z);
      if (angle < 1e-6) break;
      const one = 1 / angle, s = Math.sin(angle / 2), a = x * one * s, b = y * one * s, c = z * one * s, d = Math.cos(angle / 2), [e, f, g, h] = turn;
      turn[0] = a * h + d * e + b * g - c * f;
      turn[1] = b * h + d * f + c * e - a * g;
      turn[2] = c * h + d * g + a * f - b * e;
      turn[3] = d * h - a * e - b * f - c * g;
      const long = 1 / sqrt(turn[0] * turn[0] + turn[1] * turn[1] + turn[2] * turn[2] + turn[3] * turn[3]);
      for (let k = 0; k < 4; k++) turn[k] *= long;
    }
  }

  // Unit normals of a sheet.
  function face(points, index, out) {
    out.fill(0);
    for (let k = 0; k < index.length; k += 3) {
      const a = 3 * index[k], b = 3 * index[k + 1], c = 3 * index[k + 2];
      const ax = points[a] - points[b], ay = points[a + 1] - points[b + 1], az = points[a + 2] - points[b + 2], cx = points[c] - points[b], cy = points[c + 1] - points[b + 1], cz = points[c + 2] - points[b + 2];
      const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
      for (const v of [a, b, c]) { out[v] += x; out[v + 1] += y; out[v + 2] += z; }
    }
    for (let k = 0; k < out.length; k += 3) { const l = 1 / (hypot(out[k], out[k + 1], out[k + 2]) || 1); out[k] *= l; out[k + 1] *= l; out[k + 2] *= l; }
    return out;
  }

  // The stitches of all faces that pass through another, in short steps. Two faces that both
  // lie where the last check of this sheet found them need no second look.
  const checked = new WeakMap();
  function* tangled(P, index) {
    const fast = kernels.tangled(P, index);
    if (fast) return fast;
    const faces = index.length / 3, last = checked.get(index), met = [], still = [], moved = [], low = new Float64Array(3 * faces), high = new Float64Array(3 * faces), cell = v => floor(v / .02), out = new Set();
    const heads = new Int32Array(8192).fill(-1), nexts = [], items = [], seen = new Int32Array(faces).fill(-1);
    for (let f = 0; f < faces; f++) for (let c = 0; c < 3; c++) {
      const [x, y, z] = [P[3 * index[3 * f] + c], P[3 * index[3 * f + 1] + c], P[3 * index[3 * f + 2] + c]];
      low[3 * f + c] = min(x, y, z); high[3 * f + c] = max(x, y, z);
    }
    for (let f = 0; f < faces; f++) (last && stays(f) ? still : moved).push(f);
    function stays(f) {
      for (let k = 0; k < 9; k++) { const i = 3 * index[3 * f + floor(k / 3)] + k % 3; if (P[i] !== last.P[i]) return false; }
      return true;
    }
    // Whether the line from p to q goes through face f.
    function pierces(p, q, f) {
      const a = 3 * index[3 * f], b = 3 * index[3 * f + 1], c = 3 * index[3 * f + 2];
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const dx = P[q] - P[p], dy = P[q + 1] - P[p + 1], dz = P[q + 2] - P[p + 2], hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
      if (abs(det) < 1e-16) return false;
      const sx = P[p] - P[a], sy = P[p + 1] - P[a + 1], sz = P[p + 2] - P[a + 2], u = (sx * hx + sy * hy + sz * hz) / det;
      if (u < 0 || u > 1) return false;
      const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det, w = (vx * qx + vy * qy + vz * qz) / det;
      return v >= 0 && u + v <= 1 && w >= 0 && w <= 1;
    }
    let count = 0;
    for (const f of moved.length ? still.concat(moved) : moved) {
      const look = count >= still.length;
      if (++count % 256 === 0) yield;
      for (let x = cell(low[3 * f]); x <= cell(high[3 * f]); x++) for (let y = cell(low[3 * f + 1]); y <= cell(high[3 * f + 1]); y++) for (let z = cell(low[3 * f + 2]); z <= cell(high[3 * f + 2]); z++) {
        const key = slot(x, y, z);
        for (let n = look ? heads[key] : -1; n >= 0; n = nexts[n]) {
          const g = items[n];
          if (g === f || seen[g] === f) continue;
          seen[g] = f;
          let apart = false;
          for (let c = 0; c < 3; c++) if (low[3 * f + c] > high[3 * g + c] || low[3 * g + c] > high[3 * f + c]) apart = true;
          for (let i = 0; i < 9 && !apart; i++) if (index[3 * f + i % 3] === index[3 * g + floor(i / 3)]) apart = true;
          if (apart) continue;
          for (let e = 0; e < 3; e++) if (pierces(3 * index[3 * f + e], 3 * index[3 * f + (e + 1) % 3], g) || pierces(3 * index[3 * g + e], 3 * index[3 * g + (e + 1) % 3], f)) {
            met.push(f, g);
            break;
          }
        }
        nexts.push(heads[key]);
        heads[key] = items.push(f) - 1;
      }
    }
    if (last) for (let k = 0; k < last.met.length; k += 2) if (stays(last.met[k]) && stays(last.met[k + 1])) met.push(last.met[k], last.met[k + 1]);
    for (const f of met) for (let j = 0; j < 3; j++) out.add(index[3 * f + j]);
    checked.set(index, { P: P.slice(), met });
    return out;
  }
  // Draws stitches that pass through each other towards those around them, a
  // little further out each time, until they lie in order. The blend with the
  // turns beside this one presses a crease less far or further, and stitches that
  // cross there need the same. More rounds than it takes leave them room. Each stitch moves as
  // far as it is `free`, and none goes in towards the skin against the normals `lit`.
  // `thick` is the cloth.
  function* unfold(place, own, crossed, { faces, beside, twins }, free, lit, thick) {
    const far = [];
    let loose = new Float64Array(beside.length), next = new Float64Array(place.length);
    const given = place, fast = kernels.take(beside, () => kernels.arena([...kernels.lined(beside), Uint32Array.from(twins.keys()), ...kernels.lined([...twins.values()]), loose, Float64Array.from(free), next, next, next, next, loose]));
    const [BesideAt, Beside, First, TwinsAt, Twins, Loose, Free, Lit, From, Next, Drawn, Last] = fast?.spots ?? [];
    if (fast) {
      loose = fast.arrays[5].fill(0); next = fast.arrays[9]; place = fast.arrays[10];
      fast.arrays[7].set(lit); place.set(given);
    }
    for (let k = 0; k < faces.length; k += 3) if ([0, 1, 2].some(j => [0, 1, 2].some(c => abs(place[3 * faces[k + j] + c] - own[3 * faces[k + j] + c]) > .02))) far.push(faces[k], faces[k + 1], faces[k + 2]);
    const loosen = ids => {
      let any = false;
      for (const n of ids) if (free[n]) { loose[n] = 1; any = true; }
      return any;
    };
    // Whether stitches cross where the cloth is pressed that far.
    const pressed = function* (share) {
      for (let k = 0; k < next.length; k++) next[k] = own[k] + share * (place[k] - own[k]);
      return loosen(yield* tangled(next, far));
    };
    let folded = loosen(crossed);
    if (!(yield* pressed(.8)) && !folded) {
      if (fast) kernels.give(beside, fast);
      return;
    }
    const from = place.slice();
    fast?.arrays[8].set(from);
    // Thin cloth that crosses beside this turn gets one round more. Further ones would
    // draw in the sleeve down to the elbow. Wadding and heavy wool keep their stand.
    const beyond = function* () { return thick < .01 && [yield* pressed(1.1), yield* pressed(.8)].includes(true); };
    for (let round = 0; round < 5 || round < 9 && folded || round < 6 && (yield* beyond()); round++) {
      next.set(place);
      const share = .75 + .04 * round;
      if (fast) fast.e.fit_loosen(...BesideAt, ...Beside, ...Loose, ...Last, share, 2 + round); else
      for (let ring = 0; ring < 2 + round; ring++) {
        const last = loose.slice();
        beside.forEach((near, n) => { for (const m of near) loose[n] = max(loose[n], min(1, share * last[m])); });
      }
      for (let pass = 0; pass < 12; pass++) {
        if (fast) fast.e.fit_draw(...BesideAt, ...Beside, ...First, ...TwinsAt, ...Twins, ...Loose, ...Free, ...Lit, ...From, ...Next, ...Drawn); else
        for (const [n, same] of twins) if (loose[n]) {
          const moved = [0, 1, 2].map(c => {
            const here = place[3 * n + c], mean = beside[n].reduce((sum, m) => sum + place[3 * m + c], 0) / beside[n].length;
            return here + free[n] * loose[n] * (mean - here) - from[3 * n + c];
          });
          const sink = min(0, moved.reduce((sum, d, c) => sum + d * lit[3 * n + c], 0));
          for (const twin of same) for (let c = 0; c < 3; c++) next[3 * twin + c] = from[3 * n + c] + moved[c] - sink * lit[3 * n + c];
        }
        if (!fast)
        place.set(next);
        if (pass % 3 === 2) yield;
      }
      folded = loosen(yield* tangled(place, faces));
      yield;
    }
    if (fast) { given.set(place); kernels.give(beside, fast); }
  }
  // One turn of the arm in one go, with the joints at each step of the way.
  function solve({ sheet, frames, rise }) {
    const turn = shoulderShell(sheet)(part => frames[part * raise - 1], rise);
    let step;
    do step = turn.next(); while (!step.done);
    return step.value;
  }
  return { around, face, held, pick, raise, shoulderShell, skinned, smoothstep, solve, tangled, unfold };
}
