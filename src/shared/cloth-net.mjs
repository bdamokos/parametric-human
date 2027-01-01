// The solver behind skirts and the tails of coats that are nets: how they fall over
// the posed body, over each other, on to the floor and on to a seat. The order of its
// sums is part of the result: folds magnify the last digit.
//
// All of it is one function that needs nothing from outside, because its source is
// what a worker is made of. What goes in and comes out is plain data.
import { crewOf, faster } from './crew.mjs';

function netWork(kernels) {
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
      //| box: [1, x, z, wide / 2, deep / 2, top, thick, s, c],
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
    //| const solids = list.flatMap(({ kind, part = -1, bears, axes = [], at = [], half, a = [], way = [], long, from, to, radius }) => {
    //|   const own = [['box', 'rod', 'disc'].indexOf(kind), part, +!!bears, ...kind === 'rod' ? [...a, ...way, long, from, to] : [...axes, ...at, ...kind === 'box' ? half : [radius, half]]];
    //|   return [...own, ...Array(18 - own.length).fill(0)];
    //| });
    return {
      //| box: first?.box, solids, frames,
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
    //| const legs = [...new Set(list.map(({ leg }) => leg).filter(Boolean))], N = list.length, store = (!seat || 'box' in seat) && kernels.room(1 << 24);
    //| const fast = store && store.put([[Float64Array, 13 * N], [Float64Array, 12 * N], [Float32Array, ALONG * ROUND * N], [Float64Array, N], Int32Array.from(list, ({ leg }) => legs.indexOf(leg) + 1), Float64Array.from(seat?.box ?? Array(9).fill(0)), Float64Array.from(seat?.solids ?? []), [Float64Array, 24 * (seat?.frames?.length ?? 0)]]);
    //| if (fast) rods.forEach((rod, k) => { [rod.here, rod.carry, rod.radius] = [13, 12, ALONG * ROUND].map((n, own) => fast.arrays[own].subarray(k * n, k * n + n)); });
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
      //| fast: fast && { put: store.put, spots: fast.spots, tell() {
      //|   rods.forEach(({ far }, k) => { fast.arrays[3][k] = far; });
      //|   seat?.frames?.forEach(({ here, carry }, k) => { fast.arrays[7].set(here, 24 * k); fast.arrays[7].set(carry, 24 * k + 12); });
      //| } },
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
    //| const F = Float64Array, f = list => F.from(list), sides = Uint32Array.from({ length: 2 * count }, (_, k) => { const m = k >> 1, j = floor(m / AROUND), i = m % AROUND, d = k % 2 ? 1 : -1; return parted(i, d, j) ? m : j * AROUND + wrap(i + d); });
    //| const quick = body.fast?.put([p, old, speed, touch, under, sides, Uint32Array.from(E), f(S), f(tight), f(loose), f(hangs), f(deep), f(proud), f(free), [Int32Array, 4096], [Int32Array, count], [F, 4 * count], [F, 3 * count], [Int32Array, count], ...chair ? [[Uint32Array, 48 * count]] : []]);
    //| const { e } = quick ?? {}, [P, Old, Speed, Touch, Under, Sides, Ends, Spans, Tight, Loose, Hangs, Deep, Proud, Free, Heads, Next, Air, Looked, Found, Pairs] = quick?.spots ?? [], [Here, Carry, Radius, Far, Leg, Seat, Solids, Frames] = body.fast?.spots ?? [];
    //| if (quick) [p, old, speed, touch, under] = quick.arrays;
    // On straight legs the cloth goes back to its cut, flare and all, so that a
    // movement can begin and end with it as it hangs in any other pose.
    const hung = new Float32Array(3 * count);
    let upright = 0;

    function straighten(back) {
      //| if (quick) return e.net_straighten(...Ends, ...Spans, ...Tight, ...Loose, ...Hangs, ...P, sewn, back);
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
    //| const bent = quick && bends ? body.fast.put([T, f(C)]) : null;
    function unbend() {
      //| if (bent) return e.net_unbend(...bent.spots[0], ...bent.spots[1], ...P);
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
      //| if (quick) { body.fast.tell(); return e.net_contact(...Here, ...Carry, ...Radius, ...Far, ...Leg, ...Seat, ...Solids, ...Frames, ...Deep, ...Free, ...Old, ...P, ...Touch, ...Looked, ...Found, sewn, floorY); }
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
    //| const layers = quick && below.every(inner => inner.quick) ? beneath.map(({ hint }, b) => body.fast.put([homes[b], hint])) : [];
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
        //| if (layers[b]) {
        //|   const [Q, Was, , , Covered, Around, , , , , , , High] = inner.quick.spots;
        //|   e.net_lie(...Q, ...Was, ...High, ...Around, ...Covered, ...layers[b].spots[0], ...layers[b].spots[1], ...Deep, ...Old, ...P, ...Touch, sewn, first ? 1 : 0);
        //|   hint.set(layers[b].arrays[1]);
        //|   continue;
        //| }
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
    //| let many = -1;
    function meet() {
      if (looked++ % LOOK) return;
      //| if (quick) {
      //|   many = e.net_meet(...P, ...Heads, ...Next, ...Pairs, sewn);
      //|   if (many !== -1) return;
      //| }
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
      //| if (many !== -1) return e.net_apart(...Pairs, ...P, many);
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
      //| quick,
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
        //| if (quick) {
        //|   const air = quick.arrays[16];
        //|   e.net_face(...Sides, ...P, ...Speed, ...Air, sewn);
        //|   for (let k = 4 * sewn + 3; k < air.length; k += 4) air[k] *= exp(-FLAG * abs(air[k]) * dt) - 1;
        //|   e.net_drift(...Air, ...P, ...Old, ...Speed, sewn, stay, weight * dt, rode[0], rode[2], dt);
        //| } else
        for (let k = 3 * sewn; k < 3 * count; k += 3) {
          const [x, y, z] = normalAt(p, 3, k / 3), flat = speed[k] * x + speed[k + 1] * y + speed[k + 2] * z, less = flat * (exp(-FLAG * abs(flat) * dt) - 1);
          speed[k] = stay * (speed[k] + less * x); speed[k + 1] = stay * (speed[k + 1] + less * y) - weight * dt; speed[k + 2] = stay * (speed[k + 2] + less * z);
        }
        //| if (!quick)
        for (let k = 3 * sewn; k < 3 * count; k++) { old[k] = p[k]; p[k] += dt * speed[k] + rode[k % 3]; }
        sweep.pull(dt);
        const home = 1 - exp(-6 * upright * dt);
        if (home) for (let k = 3 * sewn; k < 3 * count; k++) p[k] += home * (hung[k] - p[k]);
        touch.fill(0);
        //| quick?.arrays[18].fill(-1);
        if (chair) { meet(); shelter(dt); }
        for (let n = 0; n < PULLS; n++) {
          straighten(n % 2);
          if (bends) unbend();
          if (n % 2 || n === PULLS - 1) { if (chair) apart(); contact(); lieOn(first && n === 1); }
        }
        //| if (quick) e.net_measure(...P, ...Old, ...Speed, sewn, rode[0], rode[2], dt); else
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
const own = netWork();
export const { AROUND, ROW, ROOM, OVER, BETWEEN, RIM, CAUGHT, OFF, LONG, CAP, ALONG, ROUND, ease, clamp, wrap, seatBox, columnsOf, surface, locate, spot, fall } = own, solidsOf = (...all) => faster(own).solidsOf(...all), bodyOf = (...all) => faster(own).bodyOf(...all), netOf = (...all) => faster(own).netOf(...all);
export const netCrew = crewOf(netWork, null, 'netWork');

// Snapshots of cloth, run through on a curve that turns nowhere at once: the cubic
// B-spline over them. It ends right at the first and the last one.
const list = [], share = [0, 0, 0, 0];

// Where each net is `u` of the way from snapshot `i` to the next, as a snapshot of its
// own, twice, with nothing left to go from one to the other.
export function evenly(shots, i, u) {
  const v = 1 - u, last = shots.length - 1;
  share[0] = v * v * v / 6; share[1] = (3 * u * u * u - 6 * u * u + 4) / 6; share[2] = (3 * v * v * v - 6 * v * v + 4) / 6; share[3] = u * u * u / 6;
  // Beyond an end it goes on as it came: twice the end less the one before.
  if (!i) { share[1] += 2 * share[0]; share[2] -= share[0]; share[0] = 0; }
  if (i + 1 === last) { share[2] += 2 * share[3]; share[1] -= share[3]; share[3] = 0; }
  const now = shots[i].map((shot, k) => {
    list.length = 0;
    for (let n = 0; n < 4; n++) list.push(shots[Math.min(last, Math.max(0, i + n - 1))][k]);
    const [a, b, c, d] = list, [p, q, r, s] = share, out = new Float32Array(shot.length);
    for (let e = 0; e < out.length; e++) out[e] = p * a[e] + q * b[e] + r * c[e] + s * d[e];
    return out;
  });
  return [now, now, 0];
}
