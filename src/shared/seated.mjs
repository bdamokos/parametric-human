// Cloth over a lap. Each hanging garment is simulated on the wearer's own legs
// and a seat, at the corners of a fixed grid of leg angles. A pose blends the
// corners around it, so it costs a weighted sum and depends on the pose alone.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { poseGrid } from './pose-grid.mjs';

const { smoothstep, clamp, lerp, degToRad, radToDeg } = MathUtils;
const X = new Vector3(1, 0, 0), DOWN = new Vector3(0, -1, 0), ONE = new Vector3(1, 1, 1);
const sides = ['l', 'r'];
// What carries the cloth of a lap.
export const limbs = ['pelvis', 'thigh_l', 'calf_l', 'thigh_r', 'calf_r'];

// The grid: how far a hip is raised, how far its knee is bent, and how far the
// pelvis leans forward, in degrees. The first raise is the cloth as it hangs.
const knots = { raise: [20, 45, 62, 76, 90, 104, 120], flex: [15, 40, 65, 90, 112, 135], lean: [0, 40] };
// A skirt goes round both legs, so one raised by itself has a grid of its own.
const alone = { raise: [20, 45, 60, 77, 95, 120], flex: [15, 50, 80, 105, 130] };
// Between these a garment hands over from hanging to lying on the lap.
export const lapOnset = knots.raise.slice(0, 2);
// A skirt goes on hanging from one leg to the other in a walk, and longer still
// across a stride. It lies down later on a leg that rises by itself, and last
// where the other one reaches back.
const lone = [35, 56], late = [50, 75], ramp = (raise, [from, to]) => clamp((raise - from) / (to - from), 0, 1);
export function skirtOnset(raise, other) {
  const single = smoothstep(raise - other, 15, 25), reach = smoothstep(-other, 4, 18);
  return ramp(raise, lapOnset.map((at, i) => lerp(lerp(at, lone[i], single), late[i], reach)));
}
// Clothes that fold over a lap in a way of their own, by mesh: their pattern for
// a raise and a flex in degrees, given the blend of every joint.
export const lapShapes = new WeakMap();
// The knees of a sitter are a little apart.
export const apart = 5;

// Joints in the pattern, before any pose, and the blend of every joint for a
// pair of legs in the frame of the pelvis. It moves no bone of the figure.
function legsOf({ skeleton, bones }) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const rest = Object.fromEntries(['pelvis', 'spine_01', ...sides.flatMap(s => ['thigh_', 'calf_', 'foot_', 'ball_'].map(n => n + s))].map(name => [name, at(name)]));
  const about = (q, from, to = from) => new Matrix4().compose(to, q, ONE).multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
  const along = (a, b) => b.clone().sub(a).normalize(), turn = degrees => new Quaternion().setFromAxisAngle(X, degToRad(degrees));
  const straighten = Object.fromEntries(sides.map(s => [s, [['thigh_', 'calf_'], ['calf_', 'foot_']]
    .map(([a, b]) => new Quaternion().setFromUnitVectors(along(rest[a + s], rest[b + s]), DOWN))]));
  const half = (from, to) => new Quaternion().slerp(new Quaternion().setFromUnitVectors(from, to), .5);
  // With one leg given, the other one stands.
  function frames(raise, flex, one, share = 1) {
    const out = { pelvis: new Matrix4() };
    sides.forEach((s, i) => {
      const up = one === undefined || one === i ? share : 0;
      const hip = rest['thigh_' + s], knee = rest['calf_' + s], ankle = rest['foot_' + s];
      const swing = new Quaternion().setFromAxisAngle(new Vector3(0, 0, i ? -1 : 1), degToRad(up * apart)).multiply(turn(-up * raise));
      const upper = swing.clone().multiply(straighten[s][0]), lower = swing.clone().multiply(turn(up * flex)).multiply(straighten[s][1]);
      const thigh = out['thigh_' + s] = about(upper, hip), a = along(hip, knee), b = along(knee, ankle);
      out['calf_' + s] = out['foot_' + s] = about(lower, knee, knee.clone().applyMatrix4(thigh));
      out['thigh_half_' + s] = about(half(a, a.clone().applyQuaternion(upper)), hip);
      out['calf_half_' + s] = thigh.clone().multiply(about(half(b, b.clone().applyQuaternion(lower).applyQuaternion(upper.clone().invert())), knee));
    });
    return out;
  }
  const owner = skeleton.bones.map(({ name }) => /^(thigh|calf)_/.test(name) ? name : /^(foot|toe|ball)/.test(name) ? 'calf_' + name.at(-1) : 'pelvis');
  // In the layout of a posed palette: three columns and the origin.
  const joints = set => Float64Array.from(owner.flatMap(name => {
    const e = (set[name] ?? set.pelvis).elements;
    return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]];
  }));
  return { rest, frames, joints };
}

// The hips, the legs and the feet as tubes: how far the clothes beneath reach
// from each bone, by turn and by height. Cloth is pushed straight out of a tube,
// which is defined however deep it starts.
const turns = 48, step = .012;
// A quarter turn counts one. Cheaper than an angle and just as even here.
function quarter(u, v) {
  const q = u / (Math.abs(u) + Math.abs(v) + 1e-12);
  return v < 0 ? 2 - q : q < 0 ? 4 + q : q;
}
// Where a place lies around a limb, in columns. Beside a hanging panel it is by
// how far down, first on the one side and then on the other.
const drop = .005;
function column(u, v, turns, hung) {
  if (!hung) return quarter(u, v) * turns / 4;
  const down = clamp(-v / drop, 0, turns / 2 - 1);
  return u < 0 ? turns - 1 - down : down;
}
// How far out from a thigh there is room beneath a coat, by turn and by height.
// Past its edge the room soon opens, and what comes out from under it falls.
// The frame is an origin, the axis, the side and the front. along and around are
// how fast it opens for every step further than edge from the coat.
const past = .10;
// How far below the hips a coat may hang, and how the room opens beside it.
const skirts = .45, hanging = { edge: .004, along: 12, around: 12 };
// A skirt pressed under a coat stays under it a little past its edge.
const pressed = { turns: 192, step: .004, edge: .05 };
function roofOf({ o, axis, side, front, length }, { points, faces }, { turns, step, edge = 0, along = 3, around = 2, hung }) {
  const rows = Math.ceil((length + past) / step) + 1, room = new Float32Array(rows * turns).fill(Infinity), p = [0, 1, 2].map(() => new Float64Array(3));
  for (let k = 0; k < faces.length; k += 3) {
    let near = Infinity, low = Infinity, high = -Infinity, wide = 0;
    for (let n = 0; n < 3; n++) {
      const i = 3 * faces[k + n], x = points[i] - o.x, y = points[i + 1] - o.y, z = points[i + 2] - o.z;
      p[n][0] = x * side.x + y * side.y + z * side.z; p[n][1] = x * front.x + y * front.y + z * front.z; p[n][2] = x * axis.x + y * axis.y + z * axis.z;
      near = Math.min(near, points[i] * o.x); low = Math.min(low, p[n][2]); high = Math.max(high, p[n][2]);
      wide = Math.max(wide, Math.abs(p[n][0]), Math.abs(p[n][1]));
    }
    // The other leg has a roof of its own.
    if (near < -.03 * Math.abs(o.x) || high < 0 || low > length + past || wide > .35) continue;
    const [a, b, c] = p, parts = Math.ceil(Math.max(...[[a, b], [b, c], [c, a]].map(([q, r]) => Math.hypot(q[0] - r[0], q[1] - r[1], q[2] - r[2]))) / (.8 * step)) || 1;
    for (let i = 0; i <= parts; i++) for (let j = 0; j <= parts - i; j++) {
      const v = i / parts, w = j / parts, r = 1 - v - w, t = Math.round((r * a[2] + v * b[2] + w * c[2]) / step);
      if (t < 0 || t >= rows) continue;
      const x = r * a[0] + v * b[0] + w * c[0], y = r * a[1] + v * b[1] + w * c[1], at = t * turns + Math.round(column(x, y, turns, hung)) % turns;
      room[at] = Math.min(room[at], hung ? Math.abs(x) : Math.sqrt(x * x + y * y));
    }
  }
  // What comes out turns at the edge, not before it.
  for (let ring = 0; ring < edge / step; ring++) {
    const within = room.slice();
    for (let k = 0; k < room.length; k++) if (within[k] === Infinity) for (const r of [-1, 0, 1]) for (const d of [-1, 0, 1]) {
      const row = Math.floor(k / turns) + r;
      if (row >= 0 && row < rows) room[k] = Math.min(room[k], within[row * turns + (k % turns + d + turns) % turns] + .3 * step);
    }
  }
  for (const way of [1, -1]) for (let n = 0, all = rows * turns; n < all; n++) {
    const k = way > 0 ? n : all - 1 - n, c = k % turns, row = k - c;
    // Around the turn a sweep has to meet itself once more.
    for (const [r, d] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
      const from = row - way * r * turns;
      if (from < 0 || from >= all) continue;
      const near = room[from + (c - way * d + turns) % turns];
      if (near === Infinity) continue;
      const reach = near + (r ? along : around) * Math.hypot(r * step, d * (hung ? drop : 2 * Math.PI * Math.min(near, .2) / turns));
      if (reach < room[k]) room[k] = reach;
    }
  }
  return { rows, turns, step, room, hung };
}
function roomUnder({ rows, turns, step, room, hung }, t, u, v) {
  const row = Math.min(Math.max(0, t / step), rows - 1.001), turn = column(u, v, turns, hung), h = row | 0, c = turn | 0, m = row - h, f = turn - c;
  const a = h * turns + c % turns, b = h * turns + (c + 1) % turns;
  return (1 - m) * ((1 - f) * room[a] + f * room[b]) + m * ((1 - f) * room[a + turns] + f * room[b + turns]);
}

function tubesOf(rest, { points, weights, feet }, set, plain, { pad = 0, over } = {}) {
  const tubes = [], p = new Vector3();
  function tube(name, a, b, before, after, caps) {
    const axis = b.clone().sub(a), length = axis.length(), knee = name.startsWith('calf_half');
    const foot = name === 'foot_l' ? 1 : name === 'foot_r' ? -1 : 0, limb = limbs.indexOf(name), leg = ['thigh_', 'calf_'].map(n => limbs.indexOf(n + name.at(-1)));
    axis.normalize();
    const side = (knee ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0)).addScaledVector(axis, knee ? -axis.y : -axis.x).normalize(), front = new Vector3().crossVectors(axis, side);
    const rows = Math.ceil((length + before + after) / step) + 1, reach = new Float64Array(rows * turns);
    // Measured in the pose where one is given, in the frame of the bone.
    const [o, x, y, z] = [a.clone(), side.clone(), axis.clone(), front.clone()];
    if (set) { o.applyMatrix4(set[name]); for (const d of [x, y, z]) d.transformDirection(set[name]); }
    for (let i = 0; i < points.length / 3; i++) {
      const own = foot ? foot * feet[i] : weights[limbs.length * i + limb], both = foot || name === 'pelvis' ? own : weights[limbs.length * i + leg[0]] + weights[limbs.length * i + leg[1]];
      if (!(both > (set ? .5 : .35))) continue;
      p.fromArray(points, 3 * i).sub(o);
      const t = Math.round((p.dot(y) + before) / step);
      if (t < 0 || t >= rows) continue;
      const u = p.dot(x), v = p.dot(z);
      // The front of a knee belongs to both of its limbs.
      if (knee ? v < Math.abs(u) : !(own > (set ? .5 : .35)) && !(set && v > Math.abs(u))) continue;
      const at = t * turns + Math.round(quarter(u, v) * turns / 4) % turns;
      reach[at] = Math.max(reach[at], Math.hypot(u, v));
    }
    // Fill the turns no stitch fell into, first around and then along.
    const full = [];
    for (let t = 0; t < rows; t++) {
      const row = reach.slice(t * turns, (t + 1) * turns);
      if (row.filter(Boolean).length < (knee ? 3 : 6)) continue;
      full.push(t);
      for (let c = 0; c < turns; c++) if (!row[c]) {
        let l = 1, r = 1;
        while (!row[(c - l + turns) % turns]) l++;
        while (!row[(c + r) % turns]) r++;
        reach[t * turns + c] = lerp(row[(c - l + turns) % turns], row[(c + r) % turns], l / (l + r));
      }
    }
    if (!full.length) return;
    for (let t = 0; t < rows; t++) if (!full.includes(t)) {
      const near = full.reduce((m, f) => Math.abs(f - t) < Math.abs(m - t) ? f : m);
      reach.copyWithin(t * turns, near * turns, (near + 1) * turns);
    }
    for (let pass = 0; pass < 2; pass++) {
      const old = reach.slice(), at = (t, c) => old[clamp(t, 0, rows - 1) * turns + (c + turns) % turns];
      for (let t = 0; t < rows; t++) for (let c = 0; c < turns; c++) {
        reach[t * turns + c] = Math.max(at(t, c), .5 * at(t, c) + .125 * (at(t - 1, c) + at(t + 1, c) + at(t, c - 1) + at(t, c + 1)));
      }
    }
    // The lap gives way under the belly.
    if (set && name !== 'pelvis' && name.startsWith('thigh')) for (let t = 0; t < rows; t++) for (let c = 0; c < turns; c++) {
      const v = Math.cos(2 * Math.PI * c / turns);
      if (v > 0) reach[t * turns + c] -= .02 * v * (1 - smoothstep(t * step, .02, .11));
    }
    // The kneecap is round, and the limbs on either side cover the rest.
    if (knee) for (let k = 0; k < reach.length; k++) reach[k] *= smoothstep(Math.cos(2 * Math.PI * (k % turns) / turns), .5, .75);
    // Skin gathered in the crease of a joint belongs to neither limb. That is
    // in front at the hip and behind at the knee.
    const straight = plain?.find(tube => tube.name === name)?.reach;
    if (straight) for (let t = 0; t < rows; t++) for (let c = 0; c < turns; c++) {
      const k = t * turns + c, kneecap = Math.cos(2 * Math.PI * c / turns) > .3 && (name.startsWith('calf') || t > rows / 2);
      if (!kneecap) reach[k] = Math.min(reach[k], straight[k] + .012);
    }
    if (pad) for (let k = 0; k < reach.length; k++) reach[k] += pad;
    // Folds gather behind the calves, and poses in between move them about.
    if (name.startsWith('calf_') && !knee) for (let k = 0; k < reach.length; k++) reach[k] += .012 * smoothstep(-Math.cos(2 * Math.PI * (k % turns) / turns), -.2, .4);
    // A coat keeps what is under it close to the legs.
    const long = (rows - 1) * step;
    const lid = over && name.startsWith('thigh') && roofOf({ o: o.addScaledVector(y, -before), axis: y, side: x, front: z, length: long }, over, { turns, step });
    tubes.push({ name, lid, origin: a.clone().addScaledVector(axis, -before), axis, side, front, rows, reach, caps, long, most: Math.max(...reach) });
  }
  const middle = rest.thigh_l.clone().lerp(rest.thigh_r, .5);
  tube('pelvis', middle.clone().setY(rest.spine_01.y + .3), middle, 0, .05, [.055, .055]);
  for (const s of sides) {
    tube('thigh_' + s, rest['thigh_' + s], rest['calf_' + s], .02, 0, [.055, .03]);
    tube('calf_' + s, rest['calf_' + s], rest['foot_' + s], 0, .02, [.045, .055]);
    tube('foot_' + s, rest['foot_' + s], rest['ball_' + s], .04, .08, [.03, .02]);
    // A bent knee fills the corner between its limbs. A tube lying across it
    // covers that corner.
    if (set) tube('calf_half_' + s, rest['calf_' + s].clone().setX(rest['calf_' + s].x - .06), rest['calf_' + s].clone().setX(rest['calf_' + s].x + .06), 0, 0, [.02, .02]);
  }
  return tubes;
}

// The links of the net. Each has a range of lengths it leaves alone, and how
// firmly it holds on to either end of it.
function weave({ cols, rows, pattern, free, parted, give, stiff }) {
  const ends = [], limits = [];
  const span = (a, b) => Math.hypot(pattern[3 * a] - pattern[3 * b], pattern[3 * a + 1] - pattern[3 * b + 1], pattern[3 * a + 2] - pattern[3 * b + 2]);
  function link(a, b, least, most, squash, stretch, length = span(a, b)) {
    const w = free[a] + free[b];
    if (!w) return;
    ends.push(3 * a, 3 * b);
    limits.push(length * least, length * most, squash, stretch, free[a] / w, free[b] / w);
  }
  // A long thread takes the pull of the hem up to the waist in one go.
  const threads = [12, 4, 1];
  for (const far of threads) for (let r = 0; r + far <= rows; r++) for (let c = 0; c < cols; c++) {
    let length = 0;
    for (let k = r; k < r + far; k++) length += span(k * cols + c, (k + 1) * cols + c);
    link(r * cols + c, (r + far) * cols + c, far > 1 ? 0 : 1, 1, far > 1 ? 0 : .2, 1, length);
  }
  for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
    const at = (u, v) => u * cols + (v + cols) % cols, j = at(r, c), open = parted(j);
    if (!open) link(j, at(r, c + 1), 1, give, .5, 1);
    if (r < rows) {
      if (!open && !parted(at(r + 1, c))) {
        link(j, at(r + 1, c + 1), 1, 1.04 * give, .1, .25);
        link(at(r, c + 1), at(r + 1, c), 1, 1.04 * give, .1, .25);
      }
    }
    if (r < rows - 1) link(j, at(r + 2, c), .98, 9, stiff, 0);
    if (!open && !parted(at(r, c + 1))) link(j, at(r, c + 2), .98, 9, stiff, 0);
  }
  return { ends: Int32Array.from(ends), limits: Float64Array.from(limits) };
}

// Cloth brought to rest over the tubes and a seat. The legs bend from standing
// with the cloth around them, so it stays outside them all the way. Then it
// falls onto the lap and the seat under its own weight.
const bends = 60, falls = 330, smooths = 200, finish = 90, rate = 420, gap = .010;
function* drape({ ring, pattern, free, carriers, slide, lead, wefts, apartness, links, wide }, tubes, bent, frames, [raise, flex, , one], { gravity, ahead, seat }, begin) {
  const count = pattern.length, size = count / 3, now = new Float64Array(count), old = new Float64Array(count), speed = new Float64Array(count);
  const home = new Float64Array(count), last = new Float64Array(count), touched = new Uint8Array(size), out = new Float64Array(3);
  const { skin, own } = carriers[one ?? 'both'], { ends, limits } = one === undefined ? links : wide;
  let colliders;
  function bend(t, tubes) {
    const set = frames(raise, flex, one, t), over = t * degToRad(raise), under = t * degToRad(flex);
    last.set(home);
    home.fill(0);
    limbs.forEach((name, n) => {
      const e = set[name].elements;
      for (let j = 0, i = 0; j < size; j++, i += 3) {
        const w = skin[limbs.length * j + n];
        if (!w) continue;
        // In front the hips take up cloth and the knees give it out again. Let
        // it run along the legs by as much, and the other way behind them.
        const x = pattern[i], y = pattern[i + 1] - own[j] * (over * slide[2 * j] - under * slide[2 * j + 1]), z = pattern[i + 2];
        home[i] += w * (e[0] * x + e[4] * y + e[8] * z + e[12]);
        home[i + 1] += w * (e[1] * x + e[5] * y + e[9] * z + e[13]);
        home[i + 2] += w * (e[2] * x + e[6] * y + e[10] * z + e[14]);
      }
    });
    colliders = tubes.map(tube => {
      const f = set[tube.name], turn = v => v.clone().transformDirection(f).toArray();
      return { ...tube, q: Float64Array.of(...tube.origin.clone().applyMatrix4(f).toArray(), ...turn(tube.axis), ...turn(tube.side), ...turn(tube.front)) };
    });
  }
  // The way out of the legs and the seat from a place, if it is inside.
  function clear(X, Y, Z, falling) {
    const x0 = X, y0 = Y, z0 = Z;
    for (let n = 0; n < colliders.length; n++) {
      const { q, rows, reach, most, long, caps, lid } = colliders[n];
      const x = X - q[0], y = Y - q[1], z = Z - q[2], t = x * q[3] + y * q[4] + z * q[5];
      const past = t < 0 ? t : t > long ? t - long : 0, cap = caps[past > 0 ? 1 : 0];
      const roofed = lid && t >= 0 && t < (lid.rows - 1) * step && X * q[0] > 0;
      if (!roofed && (past >= cap || past <= -cap)) continue;
      const u = x * q[6] + y * q[7] + z * q[8], v = x * q[9] + y * q[10] + z * q[11], square = u * u + v * v;
      if (square > (most + gap) * (most + gap) && !lid) continue;
      const row = clamp(t / step, 0, rows - 1.001), turn = quarter(u, v) * turns / 4, c = turn | 0, f = turn - c, h = row | 0, m = row - h;
      const a = h * turns + c % turns, b = h * turns + (c + 1) % turns;
      const wall = gap + (1 - m) * ((1 - f) * reach[a] + f * reach[b]) + m * ((1 - f) * reach[a + turns] + f * reach[b + turns]);
      if (roofed) {
        const top = roomUnder(lid, t, u, v) - .004, far = Math.sqrt(square);
        if (far > top && far < top + .08) {
          const pull = Math.max(past ? 0 : wall, top) / far - 1;
          X += pull * (u * q[6] + v * q[9]);
          Y += pull * (u * q[7] + v * q[10]);
          Z += pull * (u * q[8] + v * q[11]);
          continue;
        }
        if (past >= cap || past <= -cap) continue;
      }
      // Straight out of a tube, and away from the middle of its end.
      const share = past * past / (cap * cap) + square / (wall * wall);
      if (share >= 1) continue;
      const push = 1 / Math.sqrt(share + 1e-9) - 1, end = push * past;
      X += push * (u * q[6] + v * q[9]) + end * q[3];
      Y += push * (u * q[7] + v * q[10]) + end * q[4];
      Z += push * (u * q[8] + v * q[11]) + end * q[5];
    }
    if (seat && falling) {
      const { up, height, edge, ahead, wide, round, floor, hips } = seat;
      const under = floor - X * up[0] - Y * up[1] - Z * up[2];
      if (under > 0) { X += under * up[0]; Y += under * up[1]; Z += under * up[2]; }
      // A block with a rounded rim, open to the back and below. The way out
      // is through the nearest face, or away from the rim.
      const p = Math.abs(X) - wide + round, q = X * ahead[0] + Y * ahead[1] + Z * ahead[2] - edge + round;
      const r = X * up[0] + Y * up[1] + Z * up[2] - height + round, top = Math.max(p, q, r);
      if (top < round) {
        let a = Math.max(0, p), b = Math.max(0, q), c = Math.max(0, r);
        const length = top > 0 ? Math.sqrt(a * a + b * b + c * c) : 1;
        if (top <= 0) { a = +(p === top); b = +(p !== top && q === top); c = +(p !== top && q !== top); }
        const push = Math.min(.004, round - (top > 0 ? length : top)) / length;
        if (push > 0) {
          a *= push * Math.sign(X); b *= push; c *= push;
          X += a; Y += b * ahead[1] + c * up[1]; Z += b * ahead[2] + c * up[2];
        }
      }
      // Beside the hips a sitter tucks the cloth in, where the hands come down.
      const beyond = r > 0 ? Math.abs(X) - hips - Math.max(0, q + edge - round - .08) : 0;
      if (beyond > 0) X -= Math.sign(X) * Math.min(.004, beyond);
    }
    out[0] = X - x0; out[1] = Y - y0; out[2] = Z - z0;
    return out[0] !== 0 || out[1] !== 0 || out[2] !== 0;
  }
  // Folds lie against each other. Two nodes with cloth between them keep the
  // width of a mesh apart, or what the pattern gives them where that is less.
  const { cols, close } = apartness, width = 1 / close, heads = new Int32Array(4096), chain = new Int32Array(size);
  const cellOf = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & 4095;
  function unfold() {
    heads.fill(-1);
    for (let j = 0, i = 0; j < size; j++, i += 3) {
      if (!free[j]) continue;
      const x = Math.floor(now[i] * width), y = Math.floor(now[i + 1] * width), z = Math.floor(now[i + 2] * width);
      for (let n = 0; n < 27; n++) for (let k = heads[cellOf(x + n % 3 - 1, y + (n / 3 | 0) % 3 - 1, z + (n / 9 | 0) - 1)]; k >= 0; k = chain[k]) {
        const u = 3 * k, a = now[i] - now[u], b = now[i + 1] - now[u + 1], c = now[i + 2] - now[u + 2], square = a * a + b * b + c * c;
        if (square >= close * close || !square) continue;
        const across = Math.abs(j % cols - k % cols);
        if (Math.min(across, cols - across) + Math.abs(Math.floor(j / cols) - Math.floor(k / cols)) < 3) continue;
        const length = Math.sqrt(square), room = Math.min(close, Math.hypot(pattern[i] - pattern[u], pattern[i + 1] - pattern[u + 1], pattern[i + 2] - pattern[u + 2]));
        if (length >= room) continue;
        const push = .4 * (room - length) / (length * (free[j] + free[k])), p = push * free[j], q = push * free[k];
        now[i] += p * a; now[i + 1] += p * b; now[i + 2] += p * c;
        now[u] -= q * a; now[u + 1] -= q * b; now[u + 2] -= q * c;
      }
      const cell = cellOf(x, y, z);
      chain[j] = heads[cell];
      heads[cell] = j;
    }
  }
  // The net at half its size does the travelling, and the whole net the rest.
  const first = begin ? bends + smooths : 0;
  bend(begin ? 1 : 0, begin ? bent : tubes);
  now.set(begin ?? home);
  // On knees that are higher than the hips, cloth stays where it was laid.
  const slope = Math.max(0, -(gravity[1] * ahead[1] + gravity[2] * ahead[2]));
  const g = 9.8 / rate ** 2, drag = Math.exp(-5 / rate), most = 1.8 / rate, steps = begin ? first + finish : bends + falls;
  for (let k = first; k < steps; k++) {
    const falling = k >= bends, passes = falling ? 1 : 4;
    if (!falling) {
      bend((k + 1) / bends, k < bends - 6 ? tubes : bent);
      for (let i = 0; i < count; i++) now[i] += home[i] - last[i];
    }
    old.set(now);
    // A hand smooths the lap towards the knees before the cloth comes to rest.
    const smoothing = falling ? 1.2 * (1 - smoothstep(k - bends, .6 * smooths, smooths)) : 0, grip = smoothing ? .05 : .5, sweep = smoothing + slope;
    for (let j = 0, i = 0; j < size; j++, i += 3) {
      const f = free[j], hold = f ? .1 * (1 - f) : 1;
      for (let a = 0; a < 3; a++) {
        if (f && falling) now[i + a] += f * (clamp(drag * speed[i + a], -most, most) + g * (gravity[a] + sweep * own[j] * lead[j] * ahead[a]));
        if (hold) now[i + a] += hold * (home[i + a] - now[i + a]);
      }
    }
    if (falling && k % 4 === 1) unfold();
    for (let pass = 0; pass < passes; pass++) {
      // Work around the cloth both ways in turn, or it creeps to one side.
      const count = ends.length / 2, back = k + pass & 1;
      for (let n = 0; n < count; n++) {
        const e = back ? count - 1 - n : n, l = 6 * e, a = ends[2 * e], b = ends[2 * e + 1];
        const x = now[b] - now[a], y = now[b + 1] - now[a + 1], z = now[b + 2] - now[a + 2], length = Math.sqrt(x * x + y * y + z * z);
        const over = length > limits[l + 1] ? limits[l + 3] * (length - limits[l + 1]) : length < limits[l] ? limits[l + 2] * (length - limits[l]) : 0;
        if (!over) continue;
        const w = over / length, wa = w * limits[l + 4], wb = w * limits[l + 5];
        now[a] += wa * x; now[a + 1] += wa * y; now[a + 2] += wa * z;
        now[b] -= wb * x; now[b + 1] -= wb * y; now[b + 2] -= wb * z;
      }
      if (falling ? k % 2 : pass % 2) continue;
      // A wide stitch may not straddle a leg either.
      for (let e = 0; e < wefts.length; e += 2) {
        const a = wefts[e], b = wefts[e + 1];
        if (!clear(.5 * (now[a] + now[b]), .5 * (now[a + 1] + now[b + 1]), .5 * (now[a + 2] + now[b + 2]), falling)) continue;
        for (let c = 0; c < 3; c++) { now[a + c] += out[c]; now[b + c] += out[c]; }
      }
      for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j] && clear(now[i], now[i + 1], now[i + 2], falling)) {
        const depth = Math.sqrt(out[0] ** 2 + out[1] ** 2 + out[2] ** 2), nx = out[0] / depth, ny = out[1] / depth, nz = out[2] / depth;
        now[i] += out[0]; now[i + 1] += out[1]; now[i + 2] += out[2];
        touched[j] = 1;
        if (!falling) continue;
        // Friction holds what would slip by less than it can carry.
        const x = now[i] - old[i], y = now[i + 1] - old[i + 1], z = now[i + 2] - old[i + 2], along = x * nx + y * ny + z * nz;
        const u = x - along * nx, v = y - along * ny, w = z - along * nz, hold = Math.min(1, grip * depth / (Math.sqrt(u * u + v * v + w * w) + 1e-9));
        now[i] -= hold * u; now[i + 1] -= hold * v; now[i + 2] -= hold * w;
      }
    }
    for (let j = 0, i = 0; j < size; j++, i += 3) {
      const calm = touched[j] ? .8 : 1;
      for (let a = 0; a < 3; a++) speed[i + a] = calm * (now[i + a] - old[i + a]);
      touched[j] = 0;
    }
    if (k % (begin ? 4 : 16) === 0) yield;
  }
  // Press out what is sharper than the net can carry.
  for (let pass = 0; pass < 4; pass++) {
    old.set(now);
    for (let j = 0; j < size; j++) if (free[j]) for (let a = 0; a < 3; a++) {
      const at = k => old[3 * ring[4 * j + k] + a];
      now[3 * j + a] += .35 * free[j] * (.25 * (at(0) + at(1) + at(2) + at(3)) - old[3 * j + a]);
    }
    for (let j = 0, i = 0; j < size; j++, i += 3) if (free[j] && clear(now[i], now[i + 1], now[i + 2], true)) for (let a = 0; a < 3; a++) now[i + a] += out[a];
  }
  return now;
}

export function seatedCloth(figure, { cols, rows, pattern, free, parted = () => false, give = 1, stiff = .3, pad = 0, tuck = false, round = false }, beneath, over) {
  const { rest, frames, joints } = legsOf(figure), tubes = tubesOf(rest, beneath);
  const hip = rest.thigh_l, knee = rest.calf_l;
  // Hand the cloth over from the pelvis to the thighs and on to the shins, and
  // from the left leg to the right across the lap.
  function carried(x, y, thigh = smoothstep(hip.y - y, -.07, .10)) {
    const left = smoothstep(x, -hip.x, hip.x), shin = smoothstep(knee.y - y, -.10, .10);
    return [1 - thigh, ...[left, 1 - left].flatMap(w => [w * thigh * (1 - shin), w * thigh * shin])];
  }
  function clothOf({ cols, rows, pattern, free, parted }) {
    const size = pattern.length / 3, all = [...Array(size).keys()];
    const both = Float64Array.from(all.flatMap(j => carried(pattern[3 * j], pattern[3 * j + 1])));
    // A leg that rises by itself takes only the cloth in front of it along.
    const carriers = { both: { skin: both, own: new Float64Array(size).fill(1) } };
    if (round) sides.forEach((_, one) => {
      const skin = both.slice(), own = new Float64Array(size);
      for (const j of all) {
        const k = limbs.length * j + 1, thigh = both[k] + both[k + 2], shin = both[k + 1] + both[k + 3], left = one ? -pattern[3 * j] : pattern[3 * j];
        own[j] = smoothstep(left, -hip.x, .6 * hip.x) * smoothstep(pattern[3 * j + 2] - hip.z, -.04, .05);
        const [up, down] = [one, 1 - one].map(n => k + 2 * n);
        skin[up] = own[j] * thigh; skin[up + 1] = own[j] * shin;
        skin[down] = (1 - own[j]) * thigh; skin[down + 1] = (1 - own[j]) * shin;
      }
      carriers[one] = { skin, own };
    });
    const slide = Float64Array.from(all.flatMap(j => {
      const y = pattern[3 * j + 1], z = pattern[3 * j + 2] - hip.z;
      // A sitter pulls the cloth taut over the lap.
      return [(clamp(z, -.12, .13) + .025 * smoothstep(z, 0, .06)) * smoothstep(hip.y - y, -.07, .07), clamp(z, -.05, .07) * smoothstep(knee.y - y, -.08, .08)];
    }));
    const wefts = Int32Array.from(all.flatMap(j => {
      const next = (j + 1) % cols ? j + 1 : j + 1 - cols;
      return free[j] && !parted(j) && Math.hypot(...[0, 1, 2].map(a => pattern[3 * next + a] - pattern[3 * j + a])) > .02 ? [3 * j, 3 * next] : [];
    }));
    // The front of the lap, which a hand can reach.
    const lead = Float64Array.from(all, j => smoothstep(pattern[3 * j + 2] - hip.z, 0, .08) * smoothstep(hip.y - pattern[3 * j + 1], -.1, 0)
      * (1 - smoothstep(knee.y - pattern[3 * j + 1], -.15, .05)));
    const at = (r, c) => clamp(r, 0, rows) * cols + (c + cols) % cols;
    const ring = Int32Array.from(all.flatMap(j => {
      const r = Math.floor(j / cols), c = j % cols;
      return [at(r - 1, c), at(r + 1, c), parted(at(r, c - 1)) ? j : at(r, c - 1), parted(j) ? j : at(r, c + 1)];
    }));
    return { ring, pattern, free, carriers, slide, lead, wefts, apartness: { cols, close: .7 * 2.4 / cols }, links: weave({ cols, rows, pattern, free, parted, give, stiff }), wide: round && weave({ cols, rows, pattern, free, parted, give: give * round, stiff }) };
  }
  const cloth = clothOf({ cols, rows, pattern, free, parted }), half = { cols: cols / 2, rows: rows / 2 };
  const every = [...Array(half.cols * (half.rows + 1)).keys()].map(j => 2 * cols * Math.floor(j / half.cols) + 2 * (j % half.cols));
  const coarse = clothOf({ ...half, pattern: Float64Array.from(every.flatMap(j => [...pattern.subarray(3 * j, 3 * j + 3)])),
    free: Float64Array.from(every, j => free[j]), parted: j => parted(every[j]) || parted(every[j] + 1) });
  function refine(shape) {
    const out = new Float64Array(pattern.length), at = (r, c) => 3 * (Math.min(r, half.rows) * half.cols + c % half.cols);
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) for (let a = 0; a < 3; a++) {
      const u = r >> 1, v = c >> 1, across = q => c % 2 ? .5 * (shape[at(q, v) + a] + shape[at(q, v + 1) + a]) : shape[at(q, v) + a];
      out[3 * (r * cols + c) + a] = r % 2 ? .5 * (across(u) + across(u + 1)) : across(u);
    }
    return out;
  }

  // Whoever has both thighs near level sits on something. It touches the
  // lowest place under them and ends short of the knee.
  function seatFor(tubes, set, raise, flex, lean) {
    if (Math.abs(raise - lean - 90) > 32 || flex < 40) return null;
    const tilt = degToRad(lean), up = [0, Math.cos(tilt), -Math.sin(tilt)], ahead = [0, Math.sin(tilt), Math.cos(tilt)], p = new Vector3();
    const dot = (a, b) => a.x * b[0] + a.y * b[1] + a.z * b[2], calf = rest.calf_l.clone().applyMatrix4(set.thigh_l);
    let height = Infinity, wide = 0, hips = 0, edge = dot(calf, ahead) - .09;
    const around = (limb, visit) => {
      for (const { name, origin, axis, side, front, rows: long, reach } of tubes) if (limb.test(name)) for (let t = 0; t < long; t++) for (let c = 0; c < turns; c++) {
        const a = 4 * c / turns, u = a < 1 ? a : a < 3 ? 2 - a : a - 4, v = a < 2 ? 1 - a : a - 3, r = reach[t * turns + c] / Math.hypot(u, v);
        visit(p.copy(origin).addScaledVector(axis, t * step).addScaledVector(side, r * u).addScaledVector(front, r * v).applyMatrix4(set[name]));
      }
    };
    around(/pelvis|thigh/, p => {
      if (dot(p, ahead) > dot(calf, ahead) - .05) return;
      height = Math.min(height, dot(p, up));
      wide = Math.max(wide, Math.abs(p.x));
      if (dot(p, ahead) < .06) hips = Math.max(hips, Math.abs(p.x));
    });
    // Calves that lean back need the room under the thighs.
    around(/calf/, p => { if (dot(p, up) < height) edge = Math.min(edge, dot(p, ahead) - .025); });
    edge = Math.max(edge, dot(calf, ahead) - .2);
    return { up, ahead, hips: tuck ? hips + gap + .004 : Infinity, height: height - .003, edge, wide: Math.max(.225, wide + .015), round: .04,
      // The feet stand on the floor, unless they are up in the air.
      floor: Math.min(height - .15, ...sides.map(s => dot(rest['foot_' + s].clone().applyMatrix4(set['calf_' + s]), up) - rest['foot_' + s].y)) + .012 };
  }
  // A coat on top lies over a leg by itself as it does over two, and hangs on
  // the other side.
  const roofOver = ([raise, flex, lean, one]) => over?.([raise, flex, lean], joints(frames(raise, flex, one)), one);
  // Cloth carried along as the legs go from one place to another.
  function moved(shape, from, to, { skin }) {
    const turns = limbs.map(name => to[name].clone().multiply(from[name].clone().invert())), out = new Float64Array(shape.length), p = new Vector3();
    for (let j = 0; j < shape.length / 3; j++) turns.forEach((turn, n) => {
      const w = skin[limbs.length * j + n];
      if (!w) return;
      p.fromArray(shape, 3 * j).applyMatrix4(turn);
      out[3 * j] += w * p.x; out[3 * j + 1] += w * p.y; out[3 * j + 2] += w * p.z;
    });
    return out;
  }
  function before(raise, flex, one) {
    const [, low] = alone.raise, [, , middle] = alone.flex, next = (all, v, way) => all[all.indexOf(v) + way];
    if (flex !== middle) return [raise, next(alone.flex, flex, flex > middle ? -1 : 1), 0, one];
    return raise > low && [next(alone.raise, raise, -1), flex, 0, one];
  }
  function* solve(at) {
    const [raise, flex, lean, one] = at;
    if (raise === knots.raise[0]) return {};
    const set = frames(raise, flex, one), tilt = degToRad(lean), pose = joints(set), bent = tubesOf(rest, { ...beneath, points: beneath.pose(pose, raise, flex) }, set, tubes, { pad, over: one === undefined && roofOver(at) });
    const scene = { gravity: [0, -Math.cos(tilt), Math.sin(tilt)], ahead: [0, Math.cos(degToRad(raise)) * -1, Math.sin(degToRad(raise))], seat: one === undefined ? seatFor(bent, set, raise, flex, lean) : null };
    // Knees up at the chest press the cloth into a narrow crease. Take the legs
    // there from the last pose before it, with the cloth as it lay.
    // A leg by itself takes every fold on from the pose before.
    const from = one === undefined ? raise > knots.raise.at(-2) && [knots.raise.at(-2), flex, lean] : before(raise, flex, one), eased = from && (yield* settled(from));
    const start = eased ? moved(eased.shape, frames(from[0], from[1], one), set, cloth.carriers[one ?? 'both']) : refine(yield* drape(coarse, tubes, bent, frames, at, scene));
    const shape = yield* drape(cloth, tubes, bent, frames, at, scene, start);
    return { shape, joints: pose, at };
  }

  // The angles of the live skeleton, whichever solver moved it.
  const { skeleton, bones } = figure, inverse = new Matrix4(), v = Object.fromEntries(['hip', 'knee', 'ankle', 'down'].map(n => [n, new Vector3()]));
  const bind = skeleton.boneInverses[skeleton.bones.indexOf(bones.pelvis)];
  function angles() {
    inverse.multiplyMatrices(bones.pelvis.matrixWorld, bind).invert();
    v.down.copy(DOWN).transformDirection(inverse);
    const lean = radToDeg(Math.atan2(v.down.z, -v.down.y));
    return sides.map(s => {
      v.hip.setFromMatrixPosition(bones['thigh_' + s].matrixWorld).applyMatrix4(inverse);
      v.knee.setFromMatrixPosition(bones['calf_' + s].matrixWorld).applyMatrix4(inverse);
      v.ankle.setFromMatrixPosition(bones['foot_' + s].matrixWorld).applyMatrix4(inverse).sub(v.knee);
      v.knee.sub(v.hip);
      return [radToDeg(Math.atan2(v.knee.z, -v.knee.y)), radToDeg(v.knee.angleTo(v.ankle)), lean];
    });
  }
  // A corner solved for one level of detail serves the other.
  const solutions = new Map();
  function* settled(at) {
    const key = at.join();
    if (!solutions.has(key)) solutions.set(key, yield* solve(at));
    return solutions.get(key);
  }
  // The room beneath a coat at a corner of the grid, from the thighs and behind
  // them from the middle of the pelvis: how much a place on the skirt has left,
  // and which way is out.
  function beneathRoof(at) {
    const [raise, flex, , one] = at, over = roofOver(at), set = frames(raise, flex, one), { points, faces } = over;
    const frame = (o, end) => {
      const axis = end.clone().sub(o), length = axis.length(), side = new Vector3(1, 0, 0);
      axis.normalize();
      side.addScaledVector(axis, -axis.x).normalize();
      return { o, axis, side, front: new Vector3().crossVectors(axis, side), length };
    };
    const place = (frame, faces, open) => ({ ...frame, reach: frame.length + past, roof: roofOf(frame, { points, faces }, { ...pressed, ...open }) });
    // Right on the middle, where a roof has no other side to leave out.
    const middle = rest.thigh_l.clone().lerp(rest.thigh_r, .5).setX(0), hips = middle.clone().setY(rest.spine_01.y + .05);
    const [left, right] = sides.map((s, i) => {
      if (one !== undefined && one !== i) return;
      const thigh = frame(...['thigh_', 'calf_'].map(name => rest[name + s].clone().applyMatrix4(set['thigh_' + s])));
      if (one === undefined) return [place(thigh, faces)];
      // A coat lies on top of a single raised thigh, and hangs down beside it.
      const above = [], beside = [], center = new Vector3();
      for (let k = 0; k < faces.length; k += 3) {
        center.set(0, 0, 0);
        for (let n = 0; n < 3; n++) for (const [a, d] of ['x', 'y', 'z'].entries()) center[d] += points[3 * faces[k + n] + a] / 3;
        (center.sub(thigh.o).dot(thigh.front) > 0 ? above : beside).push(faces[k], faces[k + 1], faces[k + 2]);
      }
      return [place(thigh, above), place(thigh, beside, { ...hanging, hung: true })];
    });
    const behind = one === undefined ? place(frame(hips, middle), faces) : place(frame(hips, middle.clone().setY(middle.y - skirts)), faces, hanging);
    return (X, Y, Z, out) => {
      let t, u, v;
      const within = ({ o, axis, side, front }) => {
        const x = X - o.x, y = Y - o.y, z = Z - o.z;
        t = x * axis.x + y * axis.y + z * axis.z;
        u = x * side.x + y * side.y + z * side.z;
        v = x * front.x + y * front.y + z * front.z;
        return t >= 0;
      };
      const lap = X > 0 ? left : right, found = lap && within(lap[0]) ? lap[v > 0 ? 0 : lap.length - 1] : within(behind) && behind;
      if (!found || t > found.reach) return Infinity;
      const { side, front, roof } = found, room = roomUnder(roof, t, u, v);
      if (roof.hung) v = 0;
      const far = Math.sqrt(u * u + v * v) || 1e-9;
      for (const [a, k] of [[0, 'x'], [1, 'y'], [2, 'z']]) out[a] = (u * side[k] + v * front[k]) / far;
      return room - far;
    };
  }
  // How near each node of a solved shape lies to every limb, as shares.
  function lying(shape, [raise, flex, , one]) {
    const set = frames(raise, flex, one), out = new Float32Array(limbs.length * shape.length / 3);
    const ends = limbs.map((name, n) => (n ? [name, (name.startsWith('thigh') ? 'calf_' : 'foot_') + name.at(-1)] : ['spine_01', 'pelvis']).map(joint => rest[joint].clone().applyMatrix4(set[name])));
    const spans = ends.map(([a, b]) => [a, b.clone().sub(a)]), p = new Vector3();
    for (let j = 0; j < shape.length / 3; j++) {
      let sum = 0;
      spans.forEach(([a, axis], n) => {
        p.fromArray(shape, 3 * j).sub(a);
        const w = p.addScaledVector(axis, -clamp(p.dot(axis) / axis.lengthSq(), 0, 1)).lengthSq() ** -3;
        sum += out[limbs.length * j + n] = w;
      });
      for (let n = 0; n < limbs.length; n++) out[limbs.length * j + n] /= sum;
    }
    return out;
  }
  return {
    rows,
    carried,
    lying,
    beneathRoof,
    left: x => smoothstep(x, -hip.x, hip.x),
    // The solved shapes around the pose, each with its share for the left and
    // for the right leg. Nothing while the wearer stands.
    shapes(bake) {
      const gridOf = (axes, one) => poseGrid(axes, function* (at) {
        const solved = yield* settled(at.length > 2 ? at : [...at, 0, one]);
        yield;
        return { moved: bake(solved), shares: [0, 0] };
      }, { snap: .04 });
      const grid = gridOf([knots.raise, knots.flex, knots.lean]), ones = round && sides.map((_, i) => gridOf([alone.raise, alone.flex], i));
      const collect = visit => {
        const used = new Set();
        visit((corner, left, right) => {
          if (!corner.moved) return;
          if (!used.has(corner)) corner.shares.fill(0);
          used.add(corner);
          corner.shares[0] += left;
          corner.shares[1] += right;
        });
        return used.size ? [...used] : null;
      };
      // Each side of the cloth goes with its own leg.
      const pair = (all, take, share = 1) => all.forEach((at, i) => grid.around(at, (corner, weight) => take(corner, i ? 0 : share * weight, i ? share * weight : 0)));
      const live = () => collect(take => {
        const all = angles(), high = +(all[1][0] > all[0][0]), [most, least] = [all[high][0], all[1 - high][0]].map(raise => clamp((raise - lapOnset[0]) / (90 - lapOnset[0]), 0, 1));
        if (!most) return;
        const share = ones ? Math.max(smoothstep(least / most, 0, .8), 1 - smoothstep(all[high][0] - all[1 - high][0], 4, 12)) : 1;
        if (share) pair(all, take, share);
        if (share === 1) return;
        const [raise] = all[high], rest = (1 - share) * skirtOnset(raise, all[1 - high][0]) / ramp(raise, lapOnset);
        if (rest) ones[high].around(all[high].slice(0, 2), (corner, weight) => take(corner, rest * weight, rest * weight));
      });
      live.at = angles => { const found = []; grid.around(angles, ({ moved }, weight) => { if (moved) found.push([moved, weight]); }); return found; };
      live.ahead = function* () {
        yield* grid.ahead([90, 90, 0]);
        for (const one of ones || []) yield* one.ahead([60, 80]);
      };
      return live;
    },
  };
}
