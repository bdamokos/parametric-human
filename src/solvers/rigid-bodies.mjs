// A few rigid bodies with joints, muscles and a floor, in small equal steps. No Three.js.
// Metres, seconds, kilograms, newton metres, radians. Quaternions are [x, y, z, w].
//
// Extended position based dynamics: Müller and others 2020, Detailed Rigid Body
// Simulation with Extended Position Based Dynamics, https://doi.org/10.1111/cgf.14105
//
// A body is { p, q, v, w, mass, inertia, points }: its centre, how it is turned, how it moves and turns, its inertia about
// its own three axes, and the points of its surface, [x, y, z], that can touch something.
// A joint is { a, b, at: [inA, inB], centre, own, wide, goal, strong, firm, damp }. The turn of `b` in `a` stays within the angles
// `wide` about x, y and z round the turn `centre`: x and z are the swing of the y axis, y is the twist about it. `own` is how the axes of the joint lie in `b`.
// A muscle draws it to the turn `goal` like a spring of `firm` newton metres a radian, with no more than `strong` newton metres.
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const add = (a, b, s = 1) => [a[0] + s * b[0], a[1] + s * b[1], a[2] + s * b[2]];
export const length = a => Math.sqrt(dot(a, a));
export const times = (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0], a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
export const inverse = q => [-q[0], -q[1], -q[2], q[3]];
export function turn(q, v) {
  const [x, y, z, w] = q, a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a];
}
const STILL = [0, 0, 0, 1];
const back = (q, v) => turn(inverse(q), v);
const even = q => { const l = 1 / Math.hypot(...q); return [q[0] * l, q[1] * l, q[2] * l, q[3] * l]; };
// A turn as its axis times its angle, the short way round.
export function angles(q) {
  const s = q[3] < 0 ? -1 : 1, l = Math.hypot(q[0], q[1], q[2]), k = l < 1e-9 ? 2 * s : 2 * s * Math.atan2(l, s * q[3]) / l;
  return [q[0] * k, q[1] * k, q[2] * k];
}
// Turns a body by a small turn in the world.
const spin = (body, r) => { body.q = even([0, 1, 2, 3].map((i, _, l, d = times([r[0], r[1], r[2], 0], body.q)) => body.q[i] + .5 * d[i])); };
const eased = (body, v) => { const l = back(body.q, v), { inertia: i } = body; return turn(body.q, [l[0] / i[0], l[1] / i[1], l[2] / i[2]]); };

// How easily a point at `r` from the centre moves along `n`.
const ease = (body, r, n) => { if (!body.mass) return 0; const c = cross(r, n); return 1 / body.mass + dot(c, eased(body, c)); };
function push(body, r, by, s) {
  if (!body.mass) return;
  body.p = add(body.p, by, s / body.mass);
  spin(body, eased(body, cross(r, by)).map(x => x * s));
}
// Brings two points together that are `by` apart.
function join(a, ra, b, rb, by) {
  const c = length(by);
  if (c < 1e-9) return 0;
  const n = by.map(x => x / c), l = c / (ease(a, ra, n) + ease(b, rb, n));
  push(a, ra, n, -l); push(b, rb, n, l);
  return l;
}
// Turns b against a by `-by`, softly by `soft`, with no more than `most`.
function twist(a, b, by, soft = 0, most = Infinity) {
  const c = length(by);
  if (c < 1e-9) return;
  const n = by.map(x => x / c), ia = eased(a, n), ib = eased(b, n), l = Math.min(most, c / (dot(n, ia) + dot(n, ib) + soft));
  spin(a, ia.map(x => x * l)); spin(b, ib.map(x => -x * l));
}

// How far a turn is beyond what the joint allows: the turn, in the axes of its middle, that is too much.
function beyond(r, wide) {
  const l = Math.hypot(r[1], r[3]), t = l < 1e-9 ? [0, 0, 0, 1] : [0, r[1] / l, 0, r[3] / l], swing = times(r, inverse(t)), s = angles(swing), [x, , z] = s, y = angles(t)[1], over = Math.hypot(x / wide[0], z / wide[2]), twisted = Math.sign(y) * Math.max(0, Math.abs(y) - wide[1]);
  let all = [0, 0, 0];
  if (over > 1) {
    // The short way back to the edge, as a turn that leaves the twist as it is: a bent knee is not straightened or twisted to take out a sideways bend.
    const gx = x / wide[0] ** 2, gz = z / wide[2] ** 2, k = (over - 1) * over / (gx * gx + gz * gz), d = [k * gx, 0, k * gz], c = length(s), sd = cross(s, d);
    all = add(add(d, sd, (1 - Math.cos(c)) / (c * c)), cross(s, sd), (c - Math.sin(c)) / c ** 3);
  }
  return twisted ? add(all, turn(swing, [0, twisted, 0])) : all;
}

// No part of a body that falls is faster, in metres and radians a second.
const MOST = { goes: 12, turns: 45 };
// What goes too far in a step is held back at once. What was too far already comes back at no more than so many radians or metres
// a second, or it would shoot out. Tells which share of it to take back now.
const EASES = { turns: 1.5, parts: .4 };
// How fast a body that was held up comes back to the movement it follows, in metres and radians a second.
const BACK = { goes: 2.5, turns: 12 };
function late(own, far, much) {
  const leaves = Math.min(far, Math.max(0, (own.far ?? Infinity) - much));
  own.far = leaves;
  return far > leaves ? 1 - leaves / far : 0;
}

// `floor(point)` gives { deep, normal }, how far a point is inside of the floor and the way out, `pairs` are [{ a, b, from, to, radius }], limbs that don't pass through each other:
// each a line from `from[k]` to `to[k]` in the body, and how far the two lines stay apart.
// `guides` are [{ body, p, q, v, w, firm }]: a body that follows a movement that is given, its place, turn and speeds, comes back to it by the share `firm` a second when something held it up. No part is faster than `most`.
export function createBodies({ bodies, joints, pairs = [], floor, guides = [], gravity = 9.81, rub = .6, most = MOST }) {
  const touched = [];
  function step(h) {
    touched.length = 0;
    for (const g of guides) { g.body.v = g.v; g.body.w = g.w; }
    for (const b of bodies) {
      b.was = [b.p, b.q];
      b.v = [b.v[0], b.v[1] - h * gravity, b.v[2]];
      b.p = add(b.p, b.v, h);
      const own = back(b.q, b.w), i = b.inertia, gyro = cross(own, own.map((x, k) => x * i[k]));
      b.w = turn(b.q, own.map((x, k) => x - h * gyro[k] / i[k]));
      spin(b, b.w.map(x => x * h));
    }
    for (const { body: b, p, q, firm } of guides) { const share = 1 - Math.exp(-firm * h), back = (way, most) => way.map(x => x * Math.min(share, most * h / (length(way) || 1))); b.p = add(b.p, back(add(p, b.p, -1), BACK.goes)); spin(b, back(angles(times(q, inverse(b.q))), BACK.turns)); }
    for (const j of joints) {
      const { a, b, at, centre, own = STILL, wide, goal, firm, strong } = j;
      if (goal && firm > 0) twist(a, b, turn(a.q, angles(times(times(inverse(a.q), b.q), inverse(goal)))), 1 / (firm * h * h), strong * h * h);
      const lies = times(a.q, centre), over = beyond(times(inverse(lies), times(b.q, own)), wide), share = late(j, length(over), EASES.turns * h);
      if (share) twist(a, b, turn(lies, over).map(x => x * share));
      const ra = turn(a.q, at[0]), rb = turn(b.q, at[1]);
      join(a, ra, b, rb, add(add(a.p, ra), add(b.p, rb), -1));
    }
    for (const pair of pairs) {
      const { a, b, from, to, radius } = pair;
      const [p, q] = [a, b].map((body, k) => [from[k], to[k]].map(x => add(body.p, turn(body.q, x)))), near = closest(p, q), by = add(near[0], near[1], -1), c = length(by), share = c > 1e-6 && late(pair, Math.max(0, radius - c), EASES.parts * h);
      if (share) join(a, add(near[0], a.p, -1), b, add(near[1], b.p, -1), by.map(x => x * share * (1 - radius / c)));
    }
    if (floor) for (const b of bodies) for (const [k, point] of b.points.entries()) {
      let r = turn(b.q, point), at = add(b.p, r);
      const { deep, normal } = floor(at), own = (b.inside ??= [])[k] ??= {}, share = late(own, Math.max(0, deep), EASES.parts * h);
      if (!share) continue;
      const l = share * deep / ease(b, r, normal);
      push(b, r, normal, l);
      // What rubs holds the point where it was, as long as it is pressed hard enough.
      r = turn(b.q, point); at = add(b.p, r);
      const old = add(b.was[0], turn(b.was[1], point)), moved = add(at, old, -1), slides = add(moved, normal, -dot(moved, normal)), far = length(slides), grip = b.rub?.[k] ?? rub;
      if (far > 1e-9) { const n = slides.map(x => x / far); push(b, r, n, -Math.min(far / ease(b, r, n), grip * l)); }
      touched.push({ body: b, k, r, normal, press: l / h / h, hit: -dot(b.v, normal) });
    }
    for (const b of bodies) {
      b.v = add(b.p, b.was[0], -1).map(x => x / h);
      b.w = angles(times(b.q, inverse(b.was[1]))).map(x => x / h);
      // A small part between two things that press it can't shoot off.
      const fast = length(b.v) / most.goes, spins = length(b.w) / most.turns;
      if (fast > 1) { b.v = b.v.map(x => x / fast); b.p = add(b.was[0], b.v, h); }
      if (spins > 1) { b.w = b.w.map(x => x / spins); b.q = b.was[1]; spin(b, b.w.map(x => x * h)); }
    }
    // Nothing bounces.
    for (const { body: b, r, normal } of touched) {
      const v = dot(add(b.v, cross(b.w, r)), normal);
      if (v > 0) { const l = v / ease(b, r, normal), c = cross(r, normal); b.v = add(b.v, normal, -l / b.mass); b.w = add(b.w, eased(b, c), -l); }
    }
    for (const { a, b, damp } of joints) if (damp) {
      const by = add(b.w, a.w, -1), c = length(by);
      if (c < 1e-9) continue;
      const n = by.map(x => x / c), ia = eased(a, n), ib = eased(b, n), l = Math.min(h * damp * c, c / (dot(n, ia) + dot(n, ib)));
      a.w = add(a.w, ia, l); b.w = add(b.w, ib, -l);
    }
    return touched;
  }
  return { step, bodies, joints, touched };
}

// The closest points of two lines [from, to].
function closest([a, b], [c, d]) {
  const u = add(b, a, -1), v = add(d, c, -1), w = add(a, c, -1), uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), uw = dot(u, w), vw = dot(v, w), det = uu * vv - uv * uv, unit = x => Math.min(1, Math.max(0, x));
  let s = det > 1e-9 ? unit((uv * vw - vv * uw) / det) : 0;
  const t = unit((uv * s + vw) / (vv || 1));
  s = unit((uv * t - uw) / (uu || 1));
  return [add(a, u, s), add(c, v, t)];
}
