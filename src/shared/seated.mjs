// Cloth over a lap. Each hanging garment is simulated on the wearer's own legs
// and a seat, at the corners of a fixed grid of leg angles. A pose blends the
// corners around it, so it costs a weighted sum and depends on the pose alone.
import { EARTH_GRAVITY, resolveGravity } from '../math.mjs';
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { bends, gap, lapCrew, lapSolver, linksOf, packed, step, straight, turns } from './lap-solver.mjs';
import { poseGrid, shared } from './pose-grid.mjs';

export const seatedExtras = {};

const { smoothstep, clamp, lerp, degToRad, radToDeg } = MathUtils;
const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), DOWN = new Vector3(0, -1, 0), ONE = new Vector3(1, 1, 1);
const sides = ['l', 'r'];
// What carries the cloth of a lap.
export const limbs = ['pelvis', 'thigh_l', 'calf_l', 'thigh_r', 'calf_r'];

// The grid: how far a hip is raised, how far its knee is bent, and how far the
// pelvis leans forward, in degrees. The first raise is the cloth as it hangs.
const knots = { raise: [20, 45, 62, 76, 90, 104, 120], flex: [15, 40, 65, 90, 112, 135], lean: [0, 20, 40] };
// A skirt goes round both legs, so one raised by itself has a grid of its own.
const alone = { raise: [20, 45, 60, 77, 95, 120], flex: [15, 50, 80, 105, 130] };
// Between these a garment hands over from hanging to lying on the lap.
export const lapOnset = knots.raise.slice(0, 2);
// How much of a lap reaches the cloth of a top at a height over the waist, `back` metres
// past the middle of the body. Slack that a seat pushes up behind gathers at the waist.
// Further up the cloth goes with the trunk, however that bends, so nothing of the lap may
// end there at a ledge. In front it folds over the belly, up to below the chest. The two
// fronts of a coat lie on each other as they were solved: they take the share `front`.
export const lapShare = (height, back, front = 1 - smoothstep(height, .12, .235)) =>
  lerp(front, 1 - smoothstep(height, 0, .17), smoothstep(back, 0, .07));
// The sides of a coat, with its pockets, count as front as well.
export const coatSide = .035;
// How much of it a trunk draws flat again as it bends forward by some degrees: the slack
// behind, `back` metres past the middle of the body, which goes over the round of the spine.
export const lapTaut = (height, back) => .85 * smoothstep(height, -.10, .02) * smoothstep(back, 0, .06);
// In front the belly comes down on the lap. The slack between the two stays in the crease.
export const lapTucked = height => smoothstep(height, -.12, .02);
export const lapDrawn = lean => smoothstep(lean, 4, 28);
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
const inSkirt = one => one > 3 ? seatedExtras.across : seatedExtras.crossed, inTrousers = one => one > 3 ? seatedExtras.across : seatedExtras.padded;
// The knees of a sitter are a little apart.
export const apart = 5;
// How far the folds of a skirt stand up from its net under a coat, how far a sitter reaches
// behind the hips, and how far around the middle of a lap the skirt on it goes.
const relief = .014, behind = .17, widest = .32;

const along = (a, b) => b.clone().sub(a).normalize();

// The pattern and the skin measure the same bend from a straight leg.
export function straightLegs({ skeleton, bones }) {
  const at = name => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bones[name])].clone().invert());
  const rest = Object.fromEntries(['pelvis', 'spine_01', ...sides.flatMap(s => ['thigh_', 'calf_', 'foot_', 'ball_'].map(n => n + s))].map(name => [name, at(name)]));
  const straighten = Object.fromEntries(sides.map(s => [s, [['thigh_', 'calf_'], ['calf_', 'foot_']]
    .map(([a, b]) => new Quaternion().setFromUnitVectors(along(rest[a + s], rest[b + s]), DOWN))]));
  return { rest, straighten };
}

// A blend of every joint for a pair of legs in the frame of the pelvis.
// It moves no bone of the figure.
export function legsOf(figure, spread = apart, wayOf = inSkirt) {
  const { skeleton } = figure, { rest, straighten } = straightLegs(figure);
  const about = (q, from, to = from) => new Matrix4().compose(to, q, ONE).multiply(new Matrix4().makeTranslation(-from.x, -from.y, -from.z));
  const turn = degrees => new Quaternion().setFromAxisAngle(X, degToRad(degrees));
  const half = (from, to) => new Quaternion().slerp(new Quaternion().setFromUnitVectors(from, to), .5);
  // With one leg given, the other one stands. 2 and 3 are the left and the right one
  // over the other at the knee, 4 and 5 with its ankle there.
  function frames(raise, flex, one, share = 1) {
    const out = { pelvis: new Matrix4() };
    sides.forEach((s, i) => {
      const up = one === undefined || one === i ? share : 0;
      const hip = rest['thigh_' + s], knee = rest['calf_' + s], ankle = rest['foot_' + s];
      const cross = one > 1 && seatedExtras.crossing?.(raise, one % 2 === i, i ? 1 : -1, wayOf(one));
      const swing = cross ? new Quaternion().slerp(cross.swing, share) : new Quaternion().setFromAxisAngle(new Vector3(0, 0, i ? -1 : 1), degToRad(up * spread)).multiply(turn(-up * raise));
      const upper = swing.clone().multiply(new Quaternion().setFromAxisAngle(Y, cross ? share * cross.slack : 0)).multiply(straighten[s][0]), lower = swing.clone().multiply(turn(cross ? share * cross.flex : up * flex)).multiply(straighten[s][1]);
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
// A skirt pressed under a coat stays under it a little past its edge. Further out it
// needs its room, or the trousers come through it.
const pressed = { turns: 192, step: .004, edge: .012 };
function roofOf({ o, axis, side, front, length }, { points, faces }, { turns, step, edge = 0, along = 3, around = 2, hung }) {
  const rows = Math.ceil((length + past) / step) + 1, all = rows * turns, room = new Float32Array(all).fill(Infinity);
  // Each point across, in front and along the limb.
  const at = new Float64Array(points.length);
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] - o.x, y = points[i + 1] - o.y, z = points[i + 2] - o.z;
    at[i] = x * side.x + y * side.y + z * side.z; at[i + 1] = x * front.x + y * front.y + z * front.z; at[i + 2] = x * axis.x + y * axis.y + z * axis.z;
  }
  const span = (a, b) => Math.hypot(at[a] - at[b], at[a + 1] - at[b + 1], at[a + 2] - at[b + 2]);
  for (let k = 0; k < faces.length; k += 3) {
    const a = 3 * faces[k], b = 3 * faces[k + 1], c = 3 * faces[k + 2], ta = at[a + 2], tb = at[b + 2], tc = at[c + 2];
    // The other leg has a roof of its own.
    if (Math.min(points[a] * o.x, points[b] * o.x, points[c] * o.x) < -.03 * Math.abs(o.x) || Math.max(ta, tb, tc) < 0 || Math.min(ta, tb, tc) > length + past) continue;
    const xa = at[a], xb = at[b], xc = at[c], ya = at[a + 1], yb = at[b + 1], yc = at[c + 1];
    if (Math.max(Math.abs(xa), Math.abs(xb), Math.abs(xc), Math.abs(ya), Math.abs(yb), Math.abs(yc)) > .35) continue;
    const parts = Math.ceil(Math.max(span(a, b), span(b, c), span(c, a)) / (.8 * step)) || 1;
    for (let i = 0; i <= parts; i++) for (let j = 0; j <= parts - i; j++) {
      const v = i / parts, w = j / parts, r = 1 - v - w, t = Math.round((r * ta + v * tb + w * tc) / step);
      if (t < 0 || t >= rows) continue;
      const x = r * xa + v * xb + w * xc, y = r * ya + v * yb + w * yc, k = t * turns + Math.round(column(x, y, turns, hung)) % turns, far = hung ? Math.abs(x) : Math.sqrt(x * x + y * y);
      if (far < room[k]) room[k] = far;
    }
  }
  // What comes out turns at the edge, not before it. Each ring grows from the
  // one before.
  if (edge) {
    let rim = new Int32Array(all), next = new Int32Array(all), count = 0;
    const age = new Uint8Array(all);
    for (let k = 0; k < all; k++) if (room[k] < Infinity) { rim[count++] = k; age[k] = 1; }
    for (let ring = 0; ring < edge / step; ring++) {
      let found = 0;
      for (let n = 0; n < count; n++) {
        const k = rim[n], c = k % turns, row = k - c, reach = room[k] + .3 * step;
        for (let r = Math.max(0, row - turns); r <= Math.min(all - turns, row + turns); r += turns) for (let d = turns - 1; d <= turns + 1; d++) {
          const to = r + (c + d) % turns;
          if (age[to] && age[to] !== ring + 2) continue;
          if (!age[to]) { age[to] = ring + 2; next[found++] = to; }
          if (reach < room[to]) room[to] = reach;
        }
      }
      [rim, next, count] = [next, rim, found];
    }
  }
  // How far the way to a neighbour in the next column, the next row or both is.
  const aside = near => hung ? drop : 2 * Math.PI * Math.min(near, .2) / turns;
  for (const way of [1, -1]) for (let n = 0; n < all; n++) {
    const k = way > 0 ? n : all - 1 - n, c = k % turns, row = k - c, back = row - way * turns, before = (c - way + turns) % turns;
    let least = room[k];
    // Around the turn a sweep has to meet itself once more.
    const beside = room[row + before];
    if (beside < least) { const reach = Math.fround(beside + around * aside(beside)); if (reach < least) least = reach; }
    if (back >= 0 && back < all) {
      const above = room[back + c], rise = along * step;
      if (above + rise < least) least = Math.fround(above + rise);
      const left = room[back + before], right = room[back + (c + way + turns) % turns];
      if (left + rise < least) { const reach = Math.fround(left + along * Math.hypot(step, aside(left))); if (reach < least) least = reach; }
      if (right + rise < least) { const reach = Math.fround(right + along * Math.hypot(step, aside(right))); if (reach < least) least = reach; }
    }
    room[k] = least;
  }
  return { rows, turns, step, room, hung };
}
function roomUnder({ rows, turns, step, room, hung }, t, u, v) {
  const row = Math.min(Math.max(0, t / step), rows - 1.001), turn = column(u, v, turns, hung), h = row | 0, c = turn | 0, m = row - h, f = turn - c;
  const a = h * turns + c % turns, b = h * turns + (c + 1) % turns;
  return (1 - m) * ((1 - f) * room[a] + f * room[b]) + m * ((1 - f) * room[a + turns] + f * room[b + turns]);
}

// Fill the turns no stitch fell into, first around and then along, and round them off.
// Nothing where too few came by.
function evened(reach, rows, least) {
  const full = [];
  for (let t = 0; t < rows; t++) {
    const row = reach.slice(t * turns, (t + 1) * turns);
    if (row.filter(Boolean).length < least) continue;
    full.push(t);
    for (let c = 0; c < turns; c++) if (!row[c]) {
      let l = 1, r = 1;
      while (!row[(c - l + turns) % turns]) l++;
      while (!row[(c + r) % turns]) r++;
      reach[t * turns + c] = lerp(row[(c - l + turns) % turns], row[(c + r) % turns], l / (l + r));
    }
  }
  if (!full.length) return null;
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
  return reach;
}

function* tubesOf(rest, { points, weights, feet }, set, plain, { pad = 0, over, worn, snug } = {}) {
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
    if (!evened(reach, rows, knee ? 3 : 6)) return;
    // A tunic lies close to crossed legs, and the coat goes round it on each of them.
    if (snug && limb < 4 && limb % 2 === (limb ? 1 : 0)) {
      let thick = new Float64Array(reach.length);
      for (let i = 0; i < snug.length; i += 3) {
        const t = Math.round((p.fromArray(snug, i).sub(o).dot(y) + before) / step), u = p.dot(x), v = p.dot(z);
        if (t < 0 || t >= rows) continue;
        const at = t * turns + Math.round(quarter(u, v) * turns / 4) % turns, more = Math.hypot(u, v) + .006 - pad - reach[at];
        if (more < .07) thick[at] = Math.max(thick[at], more);
      }
      for (let pass = 0; pass < 3; pass++) thick = thick.map((most, k) => Math.max(most, ...[k - turns, k + turns, k - k % turns + (k + 1) % turns, k - k % turns + (k + turns - 1) % turns].map(n => .85 * (thick[n] ?? 0))));
      for (let k = 0; k < reach.length; k++) reach[k] += thick[k];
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
  yield;
  for (const s of sides) {
    tube('thigh_' + s, rest['thigh_' + s], rest['calf_' + s], .02, 0, [.055, .03]);
    yield;
    tube('calf_' + s, rest['calf_' + s], rest['foot_' + s], 0, .02, [.045, .055]);
    yield;
    tube('foot_' + s, rest['foot_' + s], rest['ball_' + s], .04, .08, [.03, .02]);
    // A bent knee fills the corner between its limbs. A tube lying across it
    // covers that corner.
    if (set) tube('calf_half_' + s, rest['calf_' + s].clone().setX(rest['calf_' + s].x - .06), rest['calf_' + s].clone().setX(rest['calf_' + s].x + .06), 0, 0, [.02, .02]);
    yield;
  }
  // A skirt over crossed legs spans the room between them. What lies on it lies on one
  // more tube, from the hips to the middle of the knees.
  if (worn) {
    const at = sides.map(s => rest['calf_' + s].clone().applyMatrix4(set['thigh_' + s])), axis = at[0].lerp(at[1], .5).sub(middle), long = axis.length() + behind, rows = Math.ceil(long / step) + 1;
    axis.normalize();
    middle.addScaledVector(axis, -behind);
    const side = X.clone().addScaledVector(axis, -axis.x).normalize(), front = new Vector3().crossVectors(axis, side), reach = new Float64Array(rows * turns);
    for (let i = 0; i < worn.length; i += 3) {
      const t = Math.round(p.fromArray(worn, i).sub(middle).dot(axis) / step), u = p.dot(side), v = p.dot(front);
      if (t < 0 || t >= rows) continue;
      const at = t * turns + Math.round(quarter(u, v) * turns / 4) % turns;
      reach[at] = Math.max(reach[at], Math.min(widest, Math.hypot(u, v) + relief));
    }
    if (evened(reach, rows, 6)) tubes.push({ name: 'lap', lid: null, origin: middle, axis, side, front, rows, reach, caps: [.03, .03], long: (rows - 1) * step, most: Math.max(...reach) });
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
  return { ends: Int32Array.from(ends), links: linksOf(ends, limits) };
}

// Cloth brought to rest over the tubes and a seat. The legs bend from standing
// with the cloth around them, so it stays outside them all the way. Then it
// falls onto the lap and the seat under its own weight.
function* drape(net, tubes, bent, frames, [raise, flex, , one], scene, begin) {
  // At every step of the bend, three columns and the origin of each limb, and
  // where each tube lies.
  const first = begin ? bends : 0, moves = 12 * limbs.length, wide = 12 * Math.max(tubes.length, bent.length);
  const matrices = new Float64Array(moves * (bends + 1 - first)), places = new Float64Array(wide * (bends + 1 - first));
  for (let k = first; k <= bends; k++) {
    const set = frames(raise, flex, one, k / bends);
    matrices.set(limbs.flatMap(name => {
      const e = set[name].elements;
      return [e[0], e[1], e[2], e[4], e[5], e[6], e[8], e[9], e[10], e[12], e[13], e[14]];
    }), moves * (k - first));
    places.set((k > straight ? bent : tubes).flatMap(tube => {
      const f = set[tube.name] ?? set.pelvis, turn = v => v.clone().transformDirection(f).toArray();
      return [...tube.origin.clone().applyMatrix4(f).toArray(), ...turn(tube.axis), ...turn(tube.side), ...turn(tube.front)];
    }), wide * (k - first));
    if (k % 8 === 7) yield;
  }
  const { ring, pattern, free, slide, lead, wefts, cols, close } = net, { ends, links } = one !== undefined && net.wide || net.links;
  const cloth = { ring, pattern, free, ...net.carriers[one < 2 ? one : 'both'], slide, lead, wefts, cols, close, ends, links };
  const task = { ...scene, tubes: packed(tubes), bent: packed(bent), limbs: matrices, places, raise: degToRad(raise), flex: degToRad(flex), begin };
  // A worker does it as long as nobody waits for it.
  const laid = yield* lapCrew.ask({ net: cloth, task });
  if (laid) return laid;
  const solver = lapSolver(cloth, task);
  for (let k = solver.first; k < solver.steps; k++) {
    solver.advance(k);
    if (k % (begin ? 4 : 16) === 0) yield;
  }
  return solver.press();
}

export function* seatedCloth(figure, { cols, rows, pattern, free, parted = () => false, give = 1, stiff = .3, pad = 0, tuck = false, round = false, skirt, trousers }, beneath, over) {
  const { vector: field, earth, magnitude, microgravity } = resolveGravity(figure.gravity);
  const tilted = field.x !== 0 || field.z !== 0;
  const headings = [0, 60, 120, 180, 240, 300];
  const wayOf = round || skirt && !trousers ? inSkirt : inTrousers, { rest, frames, joints } = legsOf(figure, apart, wayOf), tubes = yield* tubesOf(rest, beneath);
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
    return { ring, pattern, free, carriers, slide, lead, wefts, cols, close: .7 * 2.4 / cols, links: weave({ cols, rows, pattern, free, parted, give, stiff }), wide: round && weave({ cols, rows, pattern, free, parted, give: give * round, stiff }) };
  }
  const cloth = clothOf({ cols, rows, pattern, free, parted }), half = { cols: cols / 2, rows: rows / 2 };
  yield;
  const every = [...Array(half.cols * (half.rows + 1)).keys()].map(j => 2 * cols * Math.floor(j / half.cols) + 2 * (j % half.cols));
  const coarse = clothOf({ ...half, pattern: Float64Array.from(every.flatMap(j => [...pattern.subarray(3 * j, 3 * j + 3)])),
    free: Float64Array.from(every, j => free[j]), parted: j => parted(every[j]) || parted(every[j] + 1) });
  yield;
  function refine(shape) {
    const out = new Float64Array(pattern.length), at = (r, c) => 3 * (Math.min(r, half.rows) * half.cols + c % half.cols);
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) for (let a = 0; a < 3; a++) {
      const u = r >> 1, v = c >> 1, across = q => c % 2 ? .5 * (shape[at(q, v) + a] + shape[at(q, v + 1) + a]) : shape[at(q, v) + a];
      out[3 * (r * cols + c) + a] = r % 2 ? .5 * (across(u) + across(u + 1)) : across(u);
    }
    return out;
  }

  // Whoever has both thighs near level sits on something. It touches the
  // lowest place under them and ends short of the knee. A skirt has enough cloth
  // to fall over the side of a narrow seat and into it again on another pose, so
  // its seat is as wide as the cloth.
  function seatFor(tubes, set, raise, flex, lean, under = 'l', load = /pelvis|thigh/) {
    if (Math.abs(raise - lean - 90) > 35 || flex < 40) return null;
    const tilt = degToRad(lean), up = [0, Math.cos(tilt), -Math.sin(tilt)], ahead = [0, Math.sin(tilt), Math.cos(tilt)], p = new Vector3();
    const dot = (a, b) => a.x * b[0] + a.y * b[1] + a.z * b[2], calf = rest['calf_' + under].clone().applyMatrix4(set['thigh_' + under]);
    let height = Infinity, wide = 0, hips = 0, edge = dot(calf, ahead) - .09;
    const around = (limb, visit) => {
      for (const { name, origin, axis, side, front, rows: long, reach } of tubes) if (limb.test(name)) for (let t = 0; t < long; t++) for (let c = 0; c < turns; c++) {
        const a = 4 * c / turns, u = a < 1 ? a : a < 3 ? 2 - a : a - 4, v = a < 2 ? 1 - a : a - 3, r = reach[t * turns + c] / Math.hypot(u, v);
        visit(p.copy(origin).addScaledVector(axis, t * step).addScaledVector(side, r * u).addScaledVector(front, r * v).applyMatrix4(set[name]));
      }
    };
    around(load, p => {
      if (dot(p, ahead) > dot(calf, ahead) - .05) return;
      height = Math.min(height, dot(p, up));
      wide = Math.max(wide, Math.abs(p.x));
      if (dot(p, ahead) < .06) hips = Math.max(hips, Math.abs(p.x));
    });
    // Calves that lean back need the room under the thighs.
    around(/calf/, p => { if (dot(p, up) < height) edge = Math.min(edge, dot(p, ahead) - .025); });
    edge = Math.max(edge, dot(calf, ahead) - .2);
    return { up, ahead, hips: tuck ? hips + gap + .004 : Infinity, height: height - .003, edge, wide: Math.max(round ? .28 : .225, wide + .015), round: .04,
      // The feet stand on the floor, unless they are up in the air.
      floor: Math.min(height - .15, ...sides.map(s => dot(rest['foot_' + s].clone().applyMatrix4(set['calf_' + s]), up) - rest['foot_' + s].y)) + .012 };
  }
  // A coat on top lies over a leg by itself as it does over two, and hangs on
  // the other side.
  const withHeading = (pose, yaw) => tilted ? [...pose, yaw] : pose;
  const roofOver = ([raise, flex, lean, one, yaw]) => over?.(withHeading([raise, flex, lean], yaw), joints(frames(raise, flex, one)), one);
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
  function before(raise, flex, one, yaw) {
    const [, low] = alone.raise, [, , middle] = alone.flex, next = (all, v, way) => all[all.indexOf(v) + way];
    if (flex !== middle) return [raise, next(alone.flex, flex, flex > middle ? -1 : 1), 0, one, yaw];
    return raise > low && [next(alone.raise, raise, -1), flex, 0, one, yaw];
  }
  // How gravity pulls on the lap of a wearer who leans and faces `yaw`, and what is ahead of thighs raised this far.
  function pull(raise, lean, yaw) {
    const tilt = degToRad(lean), weight = field.clone();
    if (tilted) weight.applyAxisAngle(Y, -degToRad(yaw));
    const gravity = earth ? [0, -Math.cos(tilt), Math.sin(tilt)] : weight.applyAxisAngle(X, -tilt).divideScalar(EARTH_GRAVITY).toArray();
    return { gravity, weight: magnitude / EARTH_GRAVITY, ahead: [0, -Math.cos(degToRad(raise)), Math.sin(degToRad(raise))] };
  }
  function* overKnee(at) {
    const [raise, flex, lean, one, yaw] = at, set = frames(raise, flex, one), pose = joints(set), points = yield* beneath.pose(pose, raise, flex, lean);
    yield;
    const legs = yield* tubesOf(rest, { ...beneath, points }, set, tubes, { pad });
    yield;
    const sat = seatedExtras.beneath(raise, wayOf(one)), scene = { ...pull(sat, lean, yaw), whole: true, seat: microgravity ? null : seatFor(legs, set, sat, flex, lean, sides[3 - one]) };
    const out = moved(pattern, Object.fromEntries(limbs.map(name => [name, new Matrix4()])), set, cloth.carriers.both);
    const begin = seatedExtras.wrapped({ set, tubes: legs, out, rest, hip, knee, rows, cols, pattern });
    return { shape: yield* drape(cloth, tubes, legs, frames, at, scene, begin), joints: pose, at };
  }
  function* solve(at) {
    const [raise, flex, lean, one, yaw] = at;
    const twice = one > 1;
    if (twice && round) return yield* overKnee(at);
    if (raise === knots.raise[0]) return {};
    // What lies on top comes first.
    if (over) yield* over.ready(withHeading([raise, flex, lean], yaw));
    const set = frames(raise, flex, one), pose = joints(set), points = yield* beneath.pose(pose, raise, flex, lean);
    yield;
    // Over crossed legs the skirt comes first, and the coat lies on it.
    const worn = twice && skirt && (yield* skirt().along(at));
    const bent = yield* tubesOf(rest, { ...beneath, points }, set, tubes, { pad, over: one === undefined && roofOver(at), [trousers ? 'snug' : 'worn']: worn });
    yield;
    const sat = twice ? seatedExtras.beneath(raise, wayOf(one)) : raise, load = twice ? [sides[1 - one % 2], new RegExp('pelvis|thigh_' + sides[1 - one % 2])] : [];
    const scene = { ...pull(sat, lean, yaw), seat: !microgravity && (one === undefined || twice) ? seatFor(bent, set, sat, flex, lean, ...load) : null };
    // Knees up at the chest press the cloth into a narrow crease. Take the legs
    // there from the last pose before it, with the cloth as it lay. A skirt can
    // settle in several ways past a right angle, and a pose between two of them
    // would tear it, so it goes on from the pose before all the way.
    // A leg by itself takes every fold on from the pose before. A coat over crossed
    // legs hangs beside a sitter or lies beneath, and does the same at every raise.
    const from = twice ? raise !== wayOf(one).raise && [wayOf(one).raise, flex, lean, one, yaw] : one === undefined ? raise > (round ? 90 : knots.raise.at(-2)) && [knots.raise[knots.raise.indexOf(raise) - 1], flex, lean, one, yaw] : before(raise, flex, one, yaw), eased = from && (yield* settled(from));
    // A coat comes to lie on the legs first and a tunic then lifts it. Laid on both at
    // once, its hem would roll up on the thicker cloth.
    const bare = !eased && worn && trousers && (yield* tubesOf(rest, { ...beneath, points }, set, tubes)), legs = bare || bent;
    const laid = bare ? { ...scene, seat: scene.seat && seatFor(legs, set, sat, flex, lean, ...load) } : scene;
    let shape = eased ? moved(eased.shape, frames(from[0], from[1], one), set, cloth.carriers[one < 2 ? one : 'both']) : refine(yield* drape(coarse, tubes, legs, frames, at, laid));
    shape = yield* drape(cloth, tubes, legs, frames, at, { ...laid, whole: twice && !eased }, shape);
    if (bare) shape = yield* drape(cloth, tubes, bent, frames, at, scene, shape);
    return { shape, joints: pose, at };
  }

  // The angles of the live skeleton, whichever solver moved it, and where its
  // knees are, in centimetres.
  const { skeleton, bones } = figure, inverse = new Matrix4(), v = Object.fromEntries(['hip', 'knee', 'ankle', 'down', 'other'].map(n => [n, new Vector3()]));
  const bind = skeleton.boneInverses[skeleton.bones.indexOf(bones.pelvis)];
  const heading = new Vector3(), poseFrame = new Matrix4();
  function yawOfPose() {
    heading.set(0, 0, 1).transformDirection(poseFrame.multiplyMatrices(bones.pelvis.matrixWorld, bind));
    return (radToDeg(Math.atan2(heading.x, heading.z)) + 360) % 360;
  }
  function angles() {
    inverse.multiplyMatrices(bones.pelvis.matrixWorld, bind).invert();
    v.down.copy(DOWN).transformDirection(inverse);
    const lean = radToDeg(Math.atan2(v.down.z, -v.down.y));
    return sides.map(s => {
      v.hip.setFromMatrixPosition(bones['thigh_' + s].matrixWorld).applyMatrix4(inverse);
      v.knee.setFromMatrixPosition(bones['calf_' + s].matrixWorld).applyMatrix4(inverse);
      v.ankle.setFromMatrixPosition(bones['foot_' + s].matrixWorld).applyMatrix4(inverse);
      // How far this ankle is from the other knee.
      const far = v.ankle.distanceTo(v.other.setFromMatrixPosition(bones['calf_' + (s === 'l' ? 'r' : 'l')].matrixWorld).applyMatrix4(inverse));
      v.ankle.sub(v.knee);
      const [x, y] = [100 * v.knee.x, 100 * v.knee.y];
      v.knee.sub(v.hip);
      return [radToDeg(Math.atan2(v.knee.z, -v.knee.y)), radToDeg(v.knee.angleTo(v.ankle)), lean, x, y, far];
    });
  }
  // A corner solved for one level of detail serves the other.
  const solutions = new Map(), begun = new Map();
  function* settled(at) {
    const key = at.join();
    if (!solutions.has(key)) solutions.set(key, yield* shared(begun, key, () => solve(at)));
    return solutions.get(key);
  }
  // A skirt over crossed legs has one shape, which goes along with them.
  function* along([raise, flex, lean, one, yaw]) {
    const at = [wayOf(one).raise, flex, lean, one, yaw], { shape } = yield* settled(at);
    return raise === at[0] ? shape : moved(shape, frames(at[0], flex, one), frames(raise, flex, one), { skin: lying(shape, at) });
  }
  // The room beneath a coat at a corner of the grid, from the thighs and behind
  // them from the middle of the pelvis: how much a place on the skirt has left,
  // and which way is out.
  function beneathRoof(at) {
    if (at[3] > 1) return () => Infinity;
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
    along,
    lying,
    beneathRoof,
    left: x => smoothstep(x, -hip.x, hip.x),
    // The solved shapes around the pose, each with its share for the left and
    // for the right leg. Nothing while the wearer stands.
    shapes(bake) {
      // Inclined fields are solved in the wearer's heading, with periodic
      // interpolation so a turn cannot reuse a corner loaded from the side.
      const gridOf = (axes, one) => poseGrid(tilted ? [...axes, headings] : axes, function* (at) {
        const [raise, flex] = at, lean = one === undefined ? at[2] : 0;
        const solved = yield* settled([raise, flex, lean, one, tilted ? at.at(-1) : 0]);
        yield;
        return { moved: yield* bake(solved), shares: [0, 0] };
      }, { snap: .04, simplex: tilted, period: tilted ? [...axes.map(() => 0), 360] : [] });
      const grid = gridOf([knots.raise, knots.flex, knots.lean]), ones = round && sides.map((_, i) => gridOf([alone.raise, alone.flex], i));
      // Either leg over the other one at the knee, and with its ankle there. That opens a skirt.
      const { crossed, across } = seatedExtras;
      const raises = ({ raise }) => round ? [raise] : [-1, 0, 1, 2].map(n => raise + 16 * n);
      const crossings = !crossed ? [] : [crossed, ...round ? [] : [across]].flatMap((way, n) => sides.map((_, i) => poseGrid(tilted ? [raises(way), headings] : [raises(way)], function* ([raise, yaw = 0]) {
        const solved = yield* settled([raise, way.over.flex, way.lean, 2 + 2 * n + i, yaw]);
        yield;
        return { moved: yield* bake(solved), shares: [0, 0] };
      }, tilted ? { simplex: true, period: [0, 360] } : {})));
      // How far one knee is past the other one and above it, and how near an ankle is to
      // the other knee.
      const past = ([left, right]) => (1 - smoothstep(left[3] - right[3], -20 * hip.x, 80 * hip.x)) * smoothstep(Math.abs(left[4] - right[4]), 2, 6);
      const lies = (all, n) => {
        const top = n % 2, [raise, , , , y, far] = all[top];
        return n > 1 ? (1 - smoothstep(far, 1.7 * hip.x, 2.8 * hip.x)) * smoothstep(raise, 30, 50) : y > all[1 - top][4] ? past(all) * smoothstep(raise, 45, 65) : 0;
      };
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
      const live = (all = angles()) => collect(take => {
        const high = +(all[1][0] > all[0][0]), [most, least] = [all[high][0], all[1 - high][0]].map(raise => clamp((raise - lapOnset[0]) / (90 - lapOnset[0]), 0, 1));
        // A relaxed thigh in free float carries the cloth past the knee
        // without pinning its front to a lap or sliding it under a coat.
        const supported = microgravity ? smoothstep(all[high][0], 45, 56) : 1;
        if (!most || !supported) return;
        const yaw = tilted ? yawOfPose() : 0;
        let free = 1;
        crossings.forEach((grid, n) => {
          const share = Math.min(free, lies(all, n));
          if (share) grid.around(withHeading([all[n % 2][0]], yaw), (corner, weight) => take(corner, share * supported * weight, share * supported * weight));
          free -= share;
        });
        if (!free) return;
        const share = ones ? Math.max(smoothstep(least / most, 0, .8), 1 - smoothstep(all[high][0] - all[1 - high][0], 4, 12)) : 1;
        if (share) all.forEach((at, i) => grid.around(withHeading(at.slice(0, 3), yaw), (corner, weight) => {
          const mix = free * share * supported * weight;
          take(corner, i ? 0 : mix, i ? mix : 0);
        }));
        if (share === 1) return;
        const [raise] = all[high], rest = free * (1 - share) * skirtOnset(raise, all[1 - high][0]) / ramp(raise, lapOnset);
        if (rest) ones[high].around(withHeading(all[high].slice(0, 2), yaw), (corner, weight) => take(corner, rest * supported * weight, rest * supported * weight));
      });
      // Ask for the shapes that a pose needs. A single leg can need one for a few
      // degrees only, between two poses of a movement. So go `along` the way from
      // the last pose, unless the two are far apart.
      let last = null;
      live.ask = along => {
        const all = angles();
        live(all);
        if (!along) return;
        const from = last ?? all, far = Math.max(...all.flatMap((leg, i) => leg.map((v, k) => Math.abs(v - from[i][k])))), steps = far < 25 ? Math.ceil(far / 1.5) : 0;
        for (let n = 1; n < steps; n++) live(all.map((leg, i) => leg.map((v, k) => lerp(from[i][k], v, n / steps))));
        last = all;
      };
      live.at = angles => { const found = []; grid.around(angles, ({ moved }, weight) => { if (moved) found.push([moved, weight]); }); return found; };
      live.ready = grid.ready;
      live.ahead = function* () {
        if (tilted) {
          const yaw = yawOfPose();
          yield* grid.ready([90, 90, 0, yaw]);
          for (const one of ones || []) yield* one.ready([60, 80, yaw]);
          return;
        }
        yield* grid.ahead([90, 90, 0]);
        for (const one of ones || []) yield* one.ahead([60, 80]);
      };
      return live;
    },
  };
}
