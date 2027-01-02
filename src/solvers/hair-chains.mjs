// Chains of particles for hair, earrings, tassels and other things that hang.
// They follow a moving rest shape with inertia and slide over capsules and
// over the measured surface of a dressed figure.
import { EARTH_GRAVITY, resolveGravity } from './gravity.mjs';
import { readGround } from './ground.mjs';

export function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const ramp = (x, lo, hi) => {
  const u = clamp((x - lo) / (hi - lo), 0, 1);
  return u * u * (3 - 2 * u);
};
export function toSegment(p, a, b) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], len = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
  const t = len ? clamp(((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1] + (p[2] - a[2]) * ab[2]) / len, 0, 1) : 0;
  return Math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t, p[2] - a[2] - ab[2] * t);
}
// The closest points of segments p0 p1 and q0 q1, as fractions [s, t] of each.
function closest(p0x, p0y, p0z, p1x, p1y, p1z, q0x, q0y, q0z, q1x, q1y, q1z, out) {
  const ux = p1x - p0x, uy = p1y - p0y, uz = p1z - p0z, vx = q1x - q0x, vy = q1y - q0y, vz = q1z - q0z;
  const wx = p0x - q0x, wy = p0y - q0y, wz = p0z - q0z;
  const a = ux * ux + uy * uy + uz * uz, b = ux * vx + uy * vy + uz * vz, c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz, e = vx * wx + vy * wy + vz * wz, den = a * c - b * b;
  let s = a > 1e-18 ? (den > 1e-18 * a * c ? clamp((b * e - c * d) / den, 0, 1) : 0) : 0;
  let t = c > 1e-18 ? (b * s + e) / c : 0;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = a > 1e-18 ? clamp((b * t - d) / a, 0, 1) : 0;
  }
  out[0] = s; out[1] = t;
  return out;
}
const segmentGap = (p0, p1, q0, q1) => {
  const [s, t] = closest(...p0, ...p1, ...q0, ...q1, [0, 0]);
  return Math.hypot(...[0, 1, 2].map(k => p0[k] + (p1[k] - p0[k]) * s - q0[k] - (q1[k] - q0[k]) * t));
};

// The ground under the hair. The same spot is asked for hundreds of times while a
// lock comes to rest, so heights are read once at the corners of a centimetre grid
// and kept until `renew`.
const CELL = .01, WIDE = 128;
function readBed(ground) {
  const source = readGround(ground);
  if (!source) return null;
  const known = new Float64Array(WIDE * WIDE), whose = new Float64Array(WIDE * WIDE).fill(NaN);
  const corner = (i, j) => {
    const at = (i & WIDE - 1) * WIDE + (j & WIDE - 1), name = i * 2 ** 26 + j;
    if (whose[at] !== name) {
      known[at] = source.height(i * CELL, j * CELL);
      whose[at] = name;
    }
    return known[at];
  };
  const height = (x, z) => {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), u = x / CELL - i, v = z / CELL - j;
    return (1 - u) * ((1 - v) * corner(i, j) + v * corner(i, j + 1)) + u * ((1 - v) * corner(i + 1, j) + v * corner(i + 1, j + 1));
  };
  return {
    height,
    // Which way is up there, over four centimetres.
    up(x, z, out) {
      const e = .02, a = (height(x - e, z) - height(x + e, z)) / (2 * e), b = (height(x, z - e) - height(x, z + e)) / (2 * e);
      const length = Math.sqrt(a * a + 1 + b * b);
      out[0] = a / length; out[1] = 1 / length; out[2] = b / length;
      return out;
    },
    renew() { whose.fill(NaN); },
  };
}

// Chains of particles that follow moving rest targets. Each chain is
//   { points, mobility, stiffness, shape, bend, damping, radius, through, room }
// with rest `points` as [x, y, z] in metres. `mobility` (0 to 1 per point,
// first point pinned) marks how free each point is and `radius` is its
// thickness against the colliders, capsules { a, b, radius, thin } in the
// same rest space. A collider that rests elsewhere than it was measured gives
// the places of that end as `hanging`, to a few millimetres. One with
// `leaves`, metres by the name of another collider, gets thinner where it would
// come closer than that, so the hair between the two always has somewhere to go. `through` lists the colliders the
// chain ignores and `room` how far each point stays off the `surface`, a field
// from createHairSurface. Before
// every step the caller writes the pose into `targets`, `turns` (the rotation
// of the rest shape at each point, xyzw) and `capsules` (ax, ay, az, bx, by,
// bz per collider), then reads `positions` and `rotations`. `free` flags the
// points that move. A step runs in equal substeps no longer than `substep`,
// so the same sequence of steps always gives the same motion.
//
// A `thin` collider, such as a strap or a headband, also stops the segments
// between points, and a point or segment stays on the side of it where the
// substep began: hair slides round its ends or over it, never through.
// Contact holds still while the slip is under `grip` times the push. A
// collider with a `kind` is worn: the chain keeps only `sheet` of its
// thickness against it, and it gives way where the body pinches the hair
// against it or where the chain cannot keep its length.
//
// `ground`, heights over x and z in the world, is what the chains come to lie on:
// a floor, a mattress, a pillow.
//
// `air` on the solver, when set, holds the push of the wind on every point as
// an acceleration, and `wet` from 0 to 1 how much water weighs the hair down.
export function createChainSolver(chains, {
  surface, ground, gravity, colliders = [], substep = 1 / 120, maxSubsteps = 8, friction = .1, grip: hold = .5, sheet = .004, maxSpeed = 12,
} = {}) {
  if (!(finite(substep) > 0)) throw RangeError('Expected a positive substep in seconds');
  const { vector: fieldGravity, magnitude, earth, microgravity } = resolveGravity(gravity);
  const { x: gx, y: gy, z: gz } = fieldGravity;
  // A cut carries its styled curvature at every weight. Scale the held
  // reference with the field, leaving a smaller elastic change in settled
  // drape. Weightlessness releases the length of the lock from its fall.
  const elastic = .14 + .14 * clamp(magnitude / EARTH_GRAVITY - 1, 0, 1);
  const reference = microgravity ? .38 * EARTH_GRAVITY : magnitude + elastic * (EARTH_GRAVITY - magnitude);
  const tension = microgravity ? .29 * EARTH_GRAVITY : Math.max(.60 * EARTH_GRAVITY, magnitude);
  const offsets = [];
  let n = 0;
  for (const { points } of chains) {
    if (!(points?.length >= 2)) throw RangeError('Expected chains of at least two points');
    offsets.push(n);
    n += points.length;
  }
  const h = substep, m = colliders.length, bed = readBed(ground);
  const many = k => new Float64Array(k * n);
  const targets = many(3), turns = many(4), positions = many(3), rotations = many(4);
  const pos = many(3), prev = many(3), from = many(3), aim = many(3), load = many(3), tangent = many(3), was = many(4), unspread = many(4);
  const lift = microgravity ? many(3) : null;
  const rest = many(1), weight = many(1), fixity = many(1), spring = many(1), decay = many(1), bending = many(1);
  const taut = many(1), stay = many(1), keep = many(1), ease = many(1), curl = many(1);
  const free = new Uint8Array(n), lower = new Int32Array(n), upper = new Int32Array(n);
  const capsules = new Float64Array(6 * m), now = new Float64Array(6 * m), moved = new Float64Array(6 * m);
  const pairStart = new Int32Array(n + 1), pairCollider = [], pairLimit = [];
  const edgeStart = new Int32Array(n + 1), edgeCollider = [], edgeLimit = [];
  const start = many(3), aside = many(3), thin = new Uint8Array(m), worn = new Uint8Array(m), pressed = many(3), pinch = new Uint8Array(n);
  colliders.forEach((collider, k) => {
    thin[k] = collider.thin ? 1 : 0;
    worn[k] = collider.kind ? 1 : 0;
  });
  const widest = new Float64Array(m).fill(Infinity), spared = colliders.map(({ leaves = {} }) =>
    colliders.flatMap(({ name, radius }, k) => Object.hasOwn(leaves, name) ? [[6 * k, finite(radius) + finite(leaves[name])]] : []));
  const room = many(1).fill(-1), halfway = many(1).fill(-1), leeway = many(1), seen = many(3);
  // How much closer to the surface each point started than it may come, and the
  // point halfway to the one before. They ease out to their room over a fraction
  // of a second instead of jumping there.
  const owed = many(1), owedHalfway = many(1);

  chains.forEach(({ points, mobility, stiffness = 1, shape = 0, bend = .3, damping = 3, radius = 0, through, room: rooms }, c) => {
    let moving = 0;
    // In free fall the root set opens away from the head as the styled
    // lengths release. Each lock retains its own direction and curvature.
    const neck = surface?.neck, root = points[0];
    const spreadX = neck ? root[0] - neck.x : points[1][0] - root[0];
    const spreadZ = neck ? root[2] - neck.z : points[1][2] - root[2];
    const rootSet = .23 * EARTH_GRAVITY / (Math.hypot(spreadX, spreadZ) || 1);
    const variation = .85 + .15 * Math.sin(c * 2.4 + 1.7);
    points.forEach((p, j) => {
      const i = offsets[c] + j, before = points[Math.max(j - 1, 0)], after = points[Math.min(j + 1, points.length - 1)];
      p.forEach(finite);
      targets.set(p, 3 * i);
      turns[4 * i + 3] = 1;
      lower[i] = i - (j > 0);
      upper[i] = i + (j < points.length - 1);
      const reach = Math.hypot(after[0] - before[0], after[1] - before[1], after[2] - before[2]) || 1;
      for (let k = 0; k < 3; k++) tangent[3 * i + k] = (after[k] - before[k]) / reach;
      if (j) {
        rest[i] = Math.hypot(p[0] - before[0], p[1] - before[1], p[2] - before[2]);
      }
      moving = Math.max(moving, j ? clamp(finite(mobility?.[j] ?? 1), 0, 1) : 0);
      if (moving > 1e-3 && rest[i] > 1e-6) {
        free[i] = 1;
        if (lift) {
          const release = rootSet * variation * moving * j / (points.length - 1);
          lift[3 * i] = spreadX * release;
          lift[3 * i + 2] = spreadZ * release;
        }
        // The weight of the hair below keeps a segment taut along its styled
        // direction, as gravity does for a strand that hangs straight down.
        const tip = earth ? 1 : 1 + .11 * Math.sin(c * 2.4 + 1.7) * (j / (points.length - 1)) ** 2;
        weight[i] = finite(stiffness) * tension * (points.length - j) / rest[i] * tip;
        fixity[i] = (1 - moving) ** 3;
        spring[i] = finite(shape);
        decay[i] = finite(damping);
        bending[i] = j > 1 ? .5 * clamp(finite(bend), 0, 1) ** 2 : 0;
        // The margin never exceeds the rest clearance, so a collider cannot
        // push the styled shape around.
        const size = finite(radius[j] ?? radius);
        if (surface) {
          room[i] = finite(rooms?.[j] ?? sheet);
          // A chain that bends round the body cuts the corner between two points.
          const clear = surface.clearance?.(...p.map((v, k) => .5 * (v + before[k]))) ?? 1;
          const level = .5 * (room[i] + room[i - 1]);
          halfway[i] = surface.dressed ? Math.min(level, Math.max(.003, clear - 5e-4)) : clear < -.03 ? -1 : Math.min(level, clear - 5e-4);
        }
        colliders.forEach((collider, k) => {
          if (through?.includes(collider)) return;
          // Worn things meet the hair a lock at a time, not the whole curtain.
          const near = collider.kind ? Math.min(size, sheet) : size;
          const b = collider.b ?? collider.a, hanging = Math.min(...(collider.hanging ?? []).map(end => toSegment(p, collider.a, end) - .003));
          const limit = Math.min(finite(collider.radius) + near, Math.min(toSegment(p, collider.a, b), hanging) - 5e-4);
          if (limit > 1e-3) {
            pairCollider.push(k);
            pairLimit.push(limit);
          }
          const edge = Math.min(collider.radius + near, segmentGap(before, p, collider.a, b) - 5e-4);
          if (thin[k] && j && edge > 1e-3) {
            edgeCollider.push(k);
            edgeLimit.push(edge);
          }
        });
      }
      pairStart[i + 1] = pairCollider.length;
      edgeStart[i + 1] = edgeCollider.length;
    });
  });
  colliders.forEach(({ a, b = a }, k) => capsules.set([...a, ...b].map(finite), 6 * k));

  const drift = [0, 0, 0];
  let tuned = 0, hh = 0, soaked = 0;

  // Rates become shares of a substep of `tau` seconds.
  function tune(tau) {
    if (tau === tuned && solver.wet === soaked) return;
    tuned = tau;
    soaked = solver.wet;
    hh = tau * tau;
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      taut[i] = -.5 * Math.expm1(-2 * weight[i] * hh);
      stay[i] = 1 - (1 - fixity[i]) ** (tau / h) * Math.exp(-spring[i] * hh);
      const lost = decay[i] * (1 + 1.4 * soaked);
      keep[i] = Math.exp(-lost * tau);
      ease[i] = -Math.expm1(-2 * lost * tau);
      curl[i] = Math.min(.5, bending[i] * hh / (h * h));
    }
  }
  const solver = { surface, count: n, offsets, free, targets, turns, capsules, positions, rotations, scale: 1, air: null, wet: 0, step, reset, settle };

  // Keep each segment at its styled angle to the one above, so a lock holds
  // its curve while it swings.
  function shape() {
    for (let i = 0; i < n; i++) {
      if (!curl[i]) continue;
      const a = 3 * i, b = a - 3, c = a - 6, ux = aim[b], uy = aim[b + 1], uz = aim[b + 2];
      const wx = pos[b] - pos[c], wy = pos[b + 1] - pos[c + 1], wz = pos[b + 2] - pos[c + 2];
      const scale = Math.sqrt((ux * ux + uy * uy + uz * uz) * (wx * wx + wy * wy + wz * wz));
      if (scale < 1e-12) continue;
      // The shortest turn from the posed rest segment above to where it is now.
      const ax = (uy * wz - uz * wy) / scale, ay = (uz * wx - ux * wz) / scale, az = (ux * wy - uy * wx) / scale;
      const cos = (ux * wx + uy * wy + uz * wz) / scale;
      if (cos < -.99) continue;
      const dx = aim[a], dy = aim[a + 1], dz = aim[a + 2];
      const along = (ax * dx + ay * dy + az * dz) / (1 + cos);
      const ex = (pos[a] - pos[b] - dx * cos - ay * dz + az * dy - ax * along) * curl[i];
      const ey = (pos[a + 1] - pos[b + 1] - dy * cos - az * dx + ax * dz - ay * along) * curl[i];
      const ez = (pos[a + 2] - pos[b + 2] - dz * cos - ax * dy + ay * dx - az * along) * curl[i];
      pos[a] -= ex; pos[a + 1] -= ey; pos[a + 2] -= ez;
      if (free[i - 1]) { pos[b] += ex; pos[b + 1] += ey; pos[b + 2] += ez; }
    }
  }

  // Hair does not stretch. Share the correction between both ends, or with
  // `strict` move only the far end, which settles a chain from root to tip.
  // Leave a stretch of up to `give` alone.
  function lengths(strict, give = 0) {
    const s = solver.scale;
    for (let i = 0; i < n; i++) {
      const wa = strict ? 0 : free[i - 1], w = wa + free[i];
      if (!free[i]) continue;
      const a = 3 * i, x = pos[a] - pos[a - 3], y = pos[a + 1] - pos[a - 2], z = pos[a + 2] - pos[a - 1];
      const d = Math.sqrt(x * x + y * y + z * z);
      if (d < 1e-9 || give && d < rest[i] * s * (1 + give)) continue;
      const c = (d - rest[i] * s * (1 + give)) / (d * w), ca = c * wa;
      pos[a - 3] += x * ca; pos[a - 2] += y * ca; pos[a - 1] += z * ca;
      pos[a] -= x * c; pos[a + 1] -= y * c; pos[a + 2] -= z * c;
    }
  }

  // Inelastic contact. Friction acts on the motion relative to the surface,
  // and holds it still under a slip of `grip` times the push.
  // Returns the deepest push.
  const pair = [0, 0], normal = [0, 0, 0];
  // Push point i (share wi of the correction) and the moved collider k at t
  // along `normal` by `push`, then take the relative motion out of the surface.
  function respond(i, wi, k, t, push) {
    slip(i, wi, push, moved[k] + (moved[k + 3] - moved[k]) * t, moved[k + 1] + (moved[k + 4] - moved[k + 1]) * t,
      moved[k + 2] + (moved[k + 5] - moved[k + 2]) * t, worn[k / 6]);
  }
  // How thick each collider with `leaves` can be where it is now. After a
  // squeeze it fills out again by `refill` metres a second. Any faster, it would
  // throw the hair that lies within it.
  const refill = .15;
  function squeeze(tau) {
    for (let c = 0; c < m; c++) {
      if (!spared[c].length) continue;
      const k = 6 * c, most = widest[c] + refill * solver.scale * tau;
      widest[c] = .2 * solver.scale;
      for (const [q, room] of spared[c]) {
        closest(now[k], now[k + 1], now[k + 2], now[k + 3], now[k + 4], now[k + 5],
          now[q], now[q + 1], now[q + 2], now[q + 3], now[q + 4], now[q + 5], pair);
        const [f, g] = pair, x = now[k] + (now[k + 3] - now[k]) * f - now[q] - (now[q + 3] - now[q]) * g;
        const y = now[k + 1] + (now[k + 4] - now[k + 1]) * f - now[q + 1] - (now[q + 4] - now[q + 1]) * g;
        const z = now[k + 2] + (now[k + 5] - now[k + 2]) * f - now[q + 2] - (now[q + 5] - now[q + 2]) * g;
        widest[c] = Math.min(widest[c], Math.sqrt(x * x + y * y + z * z) - room * solver.scale);
      }
      widest[c] = Math.max(-.02 * solver.scale, Math.min(widest[c], most));
    }
  }
  let loose = false, settling = false;
  function slip(i, wi, push, cx, cy, cz, holds) {
    const a = 3 * i, [x, y, z] = normal, grip = loose ? 1 : 1 - friction;
    pos[a] += x * push * wi; pos[a + 1] += y * push * wi; pos[a + 2] += z * push * wi;
    const vx = pos[a] - prev[a] - cx, vy = pos[a + 1] - prev[a + 1] - cy, vz = pos[a + 2] - prev[a + 2] - cz;
    const away = vx * x + vy * y + vz * z, out = Math.max(away, 0) - away * grip;
    prev[a] = pos[a] - cx - vx * grip - x * out;
    prev[a + 1] = pos[a + 1] - cy - vy * grip - y * out;
    prev[a + 2] = pos[a + 2] - cz - vz * grip - z * out;
    // Static friction: a slip over the surface this substep smaller than
    // `grip` times the push is undone, so hair resting on worn things does not
    // creep. Hair
    // pulled hard over an edge slides.
    if (loose || !hold || !holds || push > 1e-3 * solver.scale) return;
    const sx = pos[a] - start[a] - cx, sy = pos[a + 1] - start[a + 1] - cy, sz = pos[a + 2] - start[a + 2] - cz;
    const into = sx * x + sy * y + sz * z, tx = sx - into * x, ty = sy - into * y, tz = sz - into * z;
    if (tx * tx + ty * ty + tz * tz > (hold * push * wi + 5e-5 * solver.scale) ** 2) return;
    pos[a] -= tx; pos[a + 1] -= ty; pos[a + 2] -= tz;
    prev[a] -= tx; prev[a + 1] -= ty; prev[a + 2] -= tz;
  }
  // Whether point i (or the point s along segment i - 1, i), now at x y z
  // from collider k at t along it, came within r of its axis during the
  // substep. If so, `normal` points to the side where it began.
  function touched(i, s, k, t, x, y, z, r) {
    if (!side(i, s, k, t)) return false;
    if (x * x + y * y + z * z < r * r) return true;
    // Where it began, carried along with the collider, to where it is.
    const ax = now[k] + (now[k + 3] - now[k]) * t, ay = now[k + 1] + (now[k + 4] - now[k + 1]) * t;
    const az = now[k + 2] + (now[k + 5] - now[k + 2]) * t;
    closest(ax + offset[0], ay + offset[1], az + offset[2], ax + x, ay + y, az + z,
      now[k], now[k + 1], now[k + 2], now[k + 3], now[k + 4], now[k + 5], pair);
    const [f, g] = pair, mx = offset[0] + (x - offset[0]) * f + ax, my = offset[1] + (y - offset[1]) * f + ay;
    const mz = offset[2] + (z - offset[2]) * f + az;
    return Math.hypot(mx - now[k] - (now[k + 3] - now[k]) * g, my - now[k + 1] - (now[k + 4] - now[k + 1]) * g,
      mz - now[k + 2] - (now[k + 5] - now[k + 2]) * g) < r;
  }
  const offset = [0, 0, 0];
  // The side of collider k, at t along it, where the substep found point i
  // (or the point s along segment i - 1, i), as `normal`. False if on the axis.
  function side(i, s, k, t) {
    const a = 3 * i;
    let x = start[a], y = start[a + 1], z = start[a + 2];
    if (s !== 1) {
      x = (1 - s) * start[a - 3] + s * x;
      y = (1 - s) * start[a - 2] + s * y;
      z = (1 - s) * start[a - 1] + s * z;
    }
    const ax = now[k] - moved[k] + (now[k + 3] - moved[k + 3] - now[k] + moved[k]) * t;
    const ay = now[k + 1] - moved[k + 1] + (now[k + 4] - moved[k + 4] - now[k + 1] + moved[k + 1]) * t;
    const az = now[k + 2] - moved[k + 2] + (now[k + 5] - moved[k + 5] - now[k + 2] + moved[k + 2]) * t;
    x -= ax; y -= ay; z -= az;
    offset[0] = x; offset[1] = y; offset[2] = z;
    const d = Math.hypot(x, y, z);
    if (d < 1e-9) return false;
    normal[0] = x / d; normal[1] = y / d; normal[2] = z / d;
    return true;
  }
  // How far point i has come this substep, plus the most a collider moved.
  function travel(i) {
    const a = 3 * i, x = pos[a] - start[a], y = pos[a + 1] - start[a + 1], z = pos[a + 2] - start[a + 2];
    return Math.sqrt(x * x + y * y + z * z) + sweep;
  }
  let sweep = 0;
  // Whether the body pushed point i against the direction x y z.
  const opposed = (i, x, y, z) => pressed[3 * i] * x + pressed[3 * i + 1] * y + pressed[3 * i + 2] * z < -.2 * Math.hypot(x, y, z);
  function collide(bare) {
    const s = solver.scale;
    let deepest = 0;
    pinch.fill(0);
    for (let i = 0; i < n; i++) {
      for (let l = liveStart[i]; l < edgeLive[i]; l++) {
        const q = live[l], c = pairCollider[q];
        if (bare && worn[c]) continue;
        const k = 6 * c, r = Math.min(pairLimit[q] * s, widest[c]), a = 3 * i;
        if (r <= 0) continue;
        const ux = now[k + 3] - now[k], uy = now[k + 4] - now[k + 1], uz = now[k + 5] - now[k + 2];
        let x = pos[a] - now[k], y = pos[a + 1] - now[k + 1], z = pos[a + 2] - now[k + 2];
        const len = ux * ux + uy * uy + uz * uz;
        const along = x * ux + y * uy + z * uz, t = along <= 0 ? 0 : along >= len ? 1 : along / len;
        x -= ux * t; y -= uy * t; z -= uz * t;
        const d2 = x * x + y * y + z * z;
        // Pinched between the body and something worn, the hair goes with the
        // body and the cloth gives way.
        if (worn[c] && pinch[i] && opposed(i, x, y, z)) continue;
        if (thin[c]) {
          // Push it out on the side where the substep found it, even if it
          // has passed through the strip since.
          if (!(d2 < (r + travel(i) + .002 * s) ** 2 && touched(i, 1, k, t, x, y, z, r))) {
            if (d2 >= r * r || d2 < 1e-18) continue;
            const d = Math.sqrt(d2);
            normal[0] = x / d; normal[1] = y / d; normal[2] = z / d;
          }
          const push = r - (normal[0] * x + normal[1] * y + normal[2] * z);
          if (push <= 0) continue;
          deepest = Math.max(deepest, push);
          respond(i, 1, k, t, push);
          continue;
        }
        if (d2 >= r * r || d2 < 1e-18) continue;
        const d = Math.sqrt(d2), push = r - d;
        deepest = Math.max(deepest, push);
        normal[0] = x / d; normal[1] = y / d; normal[2] = z / d;
        if (!worn[c]) {
          pinch[i] = 1;
          pressed[a] = normal[0]; pressed[a + 1] = normal[1]; pressed[a + 2] = normal[2];
        }
        respond(i, 1, k, t, push);
      }
      // The segment above the point against thin strips, which can slip
      // between two points of a chain.
      for (let l = edgeLive[i]; l < liveStart[i + 1]; l++) {
        const q = live[l], c = edgeCollider[q];
        if (bare && worn[c]) continue;
        const k = 6 * c, r = edgeLimit[q] * s, a = 3 * i, b = a - 3;
        closest(pos[b], pos[b + 1], pos[b + 2], pos[a], pos[a + 1], pos[a + 2],
          now[k], now[k + 1], now[k + 2], now[k + 3], now[k + 4], now[k + 5], pair);
        const f = pair[0], t = pair[1];
        // The ends are the points' own business.
        if (f < .02 || f > .98) continue;
        const x = pos[b] + (pos[a] - pos[b]) * f - now[k] - (now[k + 3] - now[k]) * t;
        const y = pos[b + 1] + (pos[a + 1] - pos[b + 1]) * f - now[k + 1] - (now[k + 4] - now[k + 1]) * t;
        const z = pos[b + 2] + (pos[a + 2] - pos[b + 2]) * f - now[k + 2] - (now[k + 5] - now[k + 2]) * t;
        const d2 = x * x + y * y + z * z;
        if (pinch[i] && opposed(i, x, y, z) || pinch[i - 1] && opposed(i - 1, x, y, z)) continue;
        if (!(d2 < (r + Math.max(travel(i), travel(i - 1)) + .002 * s) ** 2 && touched(i, f, k, t, x, y, z, r))) {
          if (d2 >= r * r || d2 < 1e-18) continue;
          const d = Math.sqrt(d2);
          normal[0] = x / d; normal[1] = y / d; normal[2] = z / d;
        }
        const push = r - (normal[0] * x + normal[1] * y + normal[2] * z);
        if (push <= 0) continue;
        // Share the push between both ends as they carry the closest point.
        const w0 = free[i - 1] ? 1 - f : 0, w1 = f, sum = w0 * w0 + w1 * w1;
        deepest = Math.max(deepest, push);
        if (w0) respond(i - 1, w0 / sum, k, t, push);
        respond(i, w1 / sum, k, t, push);
      }
    }
    return deepest;
  }

  // The points, and with `middle` the points halfway between them, against the
  // surface. A point that was clear of it by some distance needs no second
  // look until it has moved that far.
  const at = [0, 0, 0], field = [0, 0, 0, 1], carried = [0, 0, 0];
  let share = 1;
  function lay(middle) {
    const s = solver.scale;
    let deepest = 0;
    for (let i = 0; i < n; i++) {
      if (!free[i] || middle && !free[i - 1]) continue;
      const a = 3 * i, b = middle ? a - 3 : a;
      const x = .5 * (pos[a] + pos[b]), y = .5 * (pos[a + 1] + pos[b + 1]), z = .5 * (pos[a + 2] + pos[b + 2]);
      if (!middle) {
        const u = x - seen[a], v = y - seen[a + 1], w = z - seen[a + 2];
        if (leeway[i] > 0 && u * u + v * v + w * w < leeway[i] * leeway[i]) continue;
      } else if (leeway[i] > rest[i] * s && leeway[i - 1] > rest[i] * s) continue;
      surface.toRest(x, y, z, at);
      surface.sample(at[0], at[1], at[2], field);
      const margin = (middle ? halfway[i] - owedHalfway[i] : room[i] - owed[i]) * s, gap = field[3] * s;
      if (!middle) {
        leeway[i] = gap - margin;
        seen[a] = x; seen[a + 1] = y; seen[a + 2] = z;
      }
      const push = margin - gap;
      if (push <= 0) continue;
      deepest = Math.max(deepest, push);
      surface.turn(field[0], field[1], field[2], normal);
      surface.moved(at, 'before', carried);
      const cx = carried[0] * share, cy = carried[1] * share, cz = carried[2] * share;
      if (middle) slip(i - 1, 1, push, cx, cy, cz, true);
      slip(i, 1, push, cx, cy, cz, true);
    }
    return deepest;
  }

  // Every chain with the two that are styled nearest to it, point by point, and
  // how far apart they are there.
  const beside = [], total = gaps => gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length;
  if (bed) chains.forEach(({ points }, c) => {
    const apart = d => points.slice(0, chains[d].points.length).map((p, j) => Math.hypot(...p.map((v, k) => v - chains[d].points[j][k])));
    const near = offsets.map((_, d) => d).filter(d => d !== c).map(d => [d, apart(d)]).sort(([, a], [, b]) => total(a) - total(b)).slice(0, 2);
    for (const [d, gaps] of near) gaps.forEach((gap, j) => j && beside.push([3 * (offsets[c] + j), 3 * (offsets[d] + j), gap]));
  });
  const lies = (a, over) => free[a / 3] && pos[a + 1] < bed.height(pos[a], pos[a + 2]) + over * solver.scale;

  // Locks that lie side by side hold on to each other. They run on together
  // from where they land, instead of spreading like the teeth of a comb.
  function gather(most = 1) {
    for (const [a, b, gap] of beside) {
      if (!lies(a, .03) || !lies(b, .03)) continue;
      const x = pos[b] - pos[a], z = pos[b + 2] - pos[a + 2], d = Math.hypot(x, z);
      const before = Math.hypot(pos[b - 3] - pos[a - 3], pos[b - 2] - pos[a - 2], pos[b - 1] - pos[a - 1]);
      const over = d - Math.max(.01 * solver.scale, gap * solver.scale, before);
      if (!(over > 0)) continue;
      const pull = Math.min(.15 * over, most * solver.scale) / d;
      for (const at of [pos, prev]) { at[a] += pull * x; at[a + 2] += pull * z; at[b] -= pull * x; at[b + 2] -= pull * z; }
    }
  }

  // A lock that lies resists a sharp fold: from one segment to the next it turns by
  // sixty degrees at most, and over four it does not close into a ring.
  const spans = [];
  if (bed) for (const [reach, open] of [[1, .866], [2, .7]]) chains.forEach(({ points }, c) => {
    for (let j = reach; j + reach < points.length; j++) {
      const i = offsets[c] + j;
      let length = 0;
      for (let k = i - reach + 1; k <= i + reach; k++) length += rest[k];
      spans.push([3 * (i - reach), 3 * i, 3 * (i + reach), open * length]);
    }
  });
  function unfold() {
    const s = solver.scale;
    for (const [a, i, b, least] of spans) {
      if (!lies(i, .012) || !lies(b, .012)) continue;
      const x = pos[b] - pos[a], z = pos[b + 2] - pos[a + 2], d = Math.hypot(x, z) || 1e-9;
      if (d >= least * s) continue;
      const push = .3 * (least * s - d) / d, first = free[a / 3] ? .5 : 0;
      for (const at of [pos, prev]) {
        at[a] -= first * push * x; at[a + 2] -= first * push * z;
        at[b] += (1 - first) * push * x; at[b + 2] += (1 - first) * push * z;
      }
    }
  }

  // The points against the ground. Under the body they give way to it. What
  // lies there has no swing left, so a lock drops where it lands and does not
  // slide on into a fan.
  function land() {
    const thick = .006 * solver.scale;
    let deepest = 0;
    for (let i = 0; i < n; i++) {
      const a = 3 * i;
      if (!free[i]) continue;
      const height = bed.height(pos[a], pos[a + 2]);
      if (pos[a + 1] > height + thick) continue;
      const up = bed.up(pos[a], pos[a + 2], normal), push = (height + thick - pos[a + 1]) * up[1];
      deepest = Math.max(deepest, push);
      for (let k = 0; k < 3; k++) prev[a + k] = pos[a + k] += up[k] * push;
    }
    return deepest;
  }

  // Advance the targets and colliders by fraction `f` of what is left of
  // their motion, then the particles by one fixed substep.
  function advance(f, calm) {
    const s = solver.scale;
    sweep = 0;
    for (let k = 0; k < 6 * m; k++) {
      moved[k] = (capsules[k] - now[k]) * f;
      now[k] += moved[k];
      sweep = Math.max(sweep, Math.abs(moved[k]));
    }
    sweep *= Math.sqrt(3);
    squeeze(tuned);
    start.set(pos);
    for (let i = 0; i < n; i++) {
      const still = !free[i], damp = calm ? loose ? .95 : .6 : keep[i], inner = calm ? loose ? .1 : .4 : ease[i];
      for (let k = 0; k < 3; k++) {
        const a = 3 * i + k, carry = (targets[a] - from[a]) * f;
        from[a] += carry;
        if (still) {
          pos[a] = prev[a] = from[a];
          drift[k] = 0;
          continue;
        }
        // Damp the motion relative to the moving rest shape, not to the air,
        // and the motion of each point relative to the one above it.
        const v = (pos[a] - prev[a] - carry) * damp;
        drift[k] = v - inner * (v - drift[k]);
        const x = pos[a] + carry + drift[k] + load[a] * hh;
        prev[a] = pos[a];
        pos[a] = x + (from[a] - x) * stay[i];
      }
    }
    // Where each segment points in the posed rest shape, at its own length.
    // The blend of joints that poses the shape may stretch it. Hair does not.
    for (let i = 0; i < n; i++) {
      if (lower[i] === i) continue;
      const a = 3 * i, x = from[a] - from[a - 3], y = from[a + 1] - from[a - 2], z = from[a + 2] - from[a - 1];
      const c = rest[i] * s / (Math.sqrt(x * x + y * y + z * z) || 1);
      aim[a] = x * c; aim[a + 1] = y * c; aim[a + 2] = z * c;
    }
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      const above = free[i - 1];
      for (let a = 3 * i; a < 3 * i + 3; a++) {
        const e = (pos[a] - pos[a - 3] - aim[a]) * taut[i];
        pos[a] -= e;
        if (above) pos[a - 3] += e;
      }
    }
    shape();
    lengths();
    const falling = calm && loose;
    if (bed && !falling && !quiet) gather(.0005);
    fit(4, falling);
    // Linen holds the hair that lies on it: a breath or a small turn of the head
    // does not set it crawling. What touches the body still gives way to it.
    if (bed && !falling) for (let a = 0; a < 3 * n; a += 3) {
      if (!lies(a, .012) || surface && leeway[a / 3] < .003 * s) continue;
      const x = pos[a] - start[a], z = pos[a + 2] - start[a + 2], held = Math.min(1, 2 * EARTH_GRAVITY * hh * s / (Math.hypot(x, z) || 1));
      pos[a] -= held * x; pos[a + 2] -= held * z;
      prev[a] = pos[a]; prev[a + 2] = pos[a + 2];
    }
    // Static friction damps the last slip after the body stops. Relax
    // short corrections and dissipate their Verlet velocity together.
    // Motion of a joint or collider releases the contact immediately.
    if (quiet > .6) {
      const rate = ramp(quiet, .6, 2.4);
      for (let i = 0; i < n; i++) {
        if (!surface && !pinch[i]) continue;
        const a = 3 * i;
        const x = pos[a] - start[a], y = pos[a + 1] - start[a + 1], z = pos[a + 2] - start[a + 2];
        const move = Math.sqrt(x * x + y * y + z * z) / s;
        // Limit the correction to the static friction available in this
        // substep. Larger movements such as a swinging tip keep sliding.
        const drag = rate * Math.min(1, (bed ? .07 : .042) * tuned / Math.max(1e-12, move));
        for (let j = a; j < a + 3; j++) {
          const velocity = pos[j] - prev[j];
          pos[j] += (start[j] - pos[j]) * drag;
          prev[j] = pos[j] - velocity * (1 - drag);
        }
      }
    }
  }
  // Lengths and contacts disturb each other. Alternate until a contact moves
  // a point by less than a fifth of a millimetre.
  function fit(rounds = 4, falling = false) {
    const slack = 2e-4 * solver.scale;
    lengths();
    collide();
    for (let k = 0; k < rounds; k++) {
      lengths(true);
      if (bed && falling) gather();
      if (bed && settling) unfold();
      const push = Math.max(bed ? land() : 0, collide());
      const over = surface ? lay(false) : 0;
      const between = surface && k % 2 ? lay(true) : 0;
      if (over < slack && push < slack && between < slack && k) break;
    }
    // This last correction moves the hair without setting it in motion.
    // A lock caught between two rough capsules sinks in a little sooner than
    // it stretches.
    aside.set(pos);
    lengths(true, surface ? 0 : .015);
    for (let a = 0; a < 3 * n; a++) prev[a] += pos[a] - aside[a];
  }

  function report() {
    positions.set(pos);
    for (let i = 0; i < n; i++) {
      const a = 3 * i, b = 4 * i, lo = 3 * lower[i], hi = 3 * upper[i];
      const qx = turns[b], qy = turns[b + 1], qz = turns[b + 2], qw = turns[b + 3];
      // Swing the rest tangent, as posed, onto the chain.
      const tx = tangent[a], ty = tangent[a + 1], tz = tangent[a + 2];
      const cx = qy * tz - qz * ty, cy = qz * tx - qx * tz, cz = qx * ty - qy * tx;
      const ux = tx + 2 * (qw * cx + qy * cz - qz * cy), uy = ty + 2 * (qw * cy + qz * cx - qx * cz);
      const uz = tz + 2 * (qw * cz + qx * cy - qy * cx);
      let dx = positions[hi] - positions[lo], dy = positions[hi + 1] - positions[lo + 1], dz = positions[hi + 2] - positions[lo + 2];
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz), w = d > 1e-9 ? 1 + (ux * dx + uy * dy + uz * dz) / d : 2;
      if (w < 1e-6 || d <= 1e-9) {
        rotations.set([qx, qy, qz, qw], b);
        continue;
      }
      dx /= d; dy /= d; dz /= d;
      const sx = uy * dz - uz * dy, sy = uz * dx - ux * dz, sz = ux * dy - uy * dx;
      const norm = 1 / Math.sqrt(sx * sx + sy * sy + sz * sz + w * w), ax = sx * norm, ay = sy * norm, az = sz * norm, aw = w * norm;
      rotations[b] = aw * qx + ax * qw + ay * qz - az * qy;
      rotations[b + 1] = aw * qy - ax * qz + ay * qw + az * qx;
      rotations[b + 2] = aw * qz + ax * qy - ay * qx + az * qw;
      rotations[b + 3] = aw * qw - ax * qx - ay * qy - az * qz;
    }
    // Hair to the side of a chain fans out where the chain folds. Spread the turn
    // over the points on both sides of the fold.
    unspread.set(rotations);
    for (let i = 0; i < n; i++) {
      const b = 4 * i;
      if (!free[i]) continue;
      let x = 0, y = 0, z = 0, w = 0;
      for (const [k, share] of [[lower[i], 1], [i, 2], [upper[i], 1]]) {
        const q = 4 * k, sign = share * (unspread[q] * unspread[b] + unspread[q + 1] * unspread[b + 1] + unspread[q + 2] * unspread[b + 2] + unspread[q + 3] * unspread[b + 3] < 0 ? -1 : 1);
        x += sign * unspread[q]; y += sign * unspread[q + 1]; z += sign * unspread[q + 2]; w += sign * unspread[q + 3];
      }
      const size = Math.hypot(x, y, z, w);
      rotations[b] = x / size; rotations[b + 1] = y / size; rotations[b + 2] = z / size; rotations[b + 3] = w / size;
    }
  }

  // The styled shape already hangs under gravity. Only the difference to
  // gravity as the rest shape sees it moves the hair.
  function weigh() {
    for (let i = 0; i < n; i++) {
      const a = 3 * i, b = 4 * i, qx = turns[b], qy = turns[b + 1], qz = turns[b + 2], qw = turns[b + 3];
      const cx = qz * reference, cz = -qx * reference;
      if (!earth) {
        const x = lift?.[a] ?? 0, z = lift?.[a + 2] ?? 0;
        const u = qy * z - cx, v = qz * x - qx * z, w = -cz - qy * x;
        load[a] = gx + x + 2 * (qw * u + qy * w - qz * v);
        load[a + 1] = gy + reference + 2 * (qw * v + qz * u - qx * w);
        load[a + 2] = gz + z + 2 * (qw * w + qx * v - qy * u);
        continue;
      }
      const cy = qz * gx - qx * gz;
      load[a] = -2 * (qw * cx + qy * cz - qz * cy);
      load[a + 1] = -2 * (qw * cy + qz * cx - qx * cz);
      load[a + 2] = -2 * (qw * cz + qx * cy - qy * cx);
    }
    // Wet hair weighs more, so the same wind moves it less.
    if (solver.air) for (let a = 0; a < 3 * n; a++) load[a] += solver.air[a] / (1 + 1.5 * solver.wet);
  }

  // The contacts each point can reach during the coming step: boxes round
  // where it is and where it is going, and round each collider.
  const box = new Float64Array(6 * m), live = new Int32Array(pairCollider.length + edgeCollider.length);
  const liveStart = new Int32Array(n + 1), edgeLive = new Int32Array(n + 1);
  let reachAll = true;
  function nearby(time) {
    const s = solver.scale, pad = (.02 + 3 * time) * s;
    for (let k = 0; k < m; k++) {
      const r = (colliders[k].radius + .05) * s + pad;
      for (let e = 0; e < 3; e++) {
        const v0 = capsules[6 * k + e], v1 = capsules[6 * k + 3 + e], v2 = now[6 * k + e], v3 = now[6 * k + 3 + e];
        box[6 * k + e] = Math.min(v0, v1, v2, v3) - r;
        box[6 * k + 3 + e] = Math.max(v0, v1, v2, v3) + r;
      }
    }
    const hits = (k, lo, hi) => lo[0] <= box[6 * k + 3] && hi[0] >= box[6 * k] && lo[1] <= box[6 * k + 4] && hi[1] >= box[6 * k + 1] &&
      lo[2] <= box[6 * k + 5] && hi[2] >= box[6 * k + 2];
    const lo = [0, 0, 0], hi = [0, 0, 0];
    let count = 0;
    for (let i = 0; i < n; i++) {
      liveStart[i] = count;
      for (let e = 0; e < 3; e++) {
        lo[e] = Math.min(pos[3 * i + e], targets[3 * i + e]);
        hi[e] = Math.max(pos[3 * i + e], targets[3 * i + e]);
      }
      for (let q = pairStart[i]; q < pairStart[i + 1]; q++) if (reachAll || hits(pairCollider[q], lo, hi)) live[count++] = q;
      edgeLive[i] = count;
      for (let e = 0; e < 3 && edgeStart[i + 1] > edgeStart[i]; e++) {
        lo[e] = Math.min(lo[e], pos[3 * i - 3 + e], targets[3 * i - 3 + e]);
        hi[e] = Math.max(hi[e], pos[3 * i - 3 + e], targets[3 * i - 3 + e]);
      }
      for (let q = edgeStart[i]; q < edgeStart[i + 1]; q++) if (reachAll || hits(edgeCollider[q], lo, hi)) live[count++] = q;
    }
    liveStart[n] = count;
  }

  // Settling is an explicit request for a stationary configuration.
  // Leave the contact manifold intact until a target, orientation,
  // scale, or collider changes. In particular, do not reproject a
  // resting card just because the renderer requested another frame.
  let quiet = 0, settledScale = 0;
  function step(dt) {
    if (finite(dt) < 0) throw RangeError('Expected nonnegative seconds');
    bed?.renew();
    const count = Math.min(maxSubsteps, Math.ceil(dt / h - 1e-6)), time = Math.min(dt, maxSubsteps * h);
    // A jump too fast to be motion is a cut. Carry the hair along as it
    // hangs, turned with the rest shape, instead of whipping it across.
    const reach = (maxSpeed * solver.scale * time) ** 2;
    let cut = false;
    for (let a = 0; a < 3 * n && !cut; a += 3) {
      cut = (targets[a] - from[a]) ** 2 + (targets[a + 1] - from[a + 1]) ** 2 + (targets[a + 2] - from[a + 2]) ** 2 > reach;
    }
    // A cut that takes the whole figure along leaves every contact as it was.
    let whole = cut;
    const apart = (a, i, b, j) => Math.hypot(a[i] - b[j], a[i + 1] - b[j + 1], a[i + 2] - b[j + 2]);
    for (let a = 0; whole && a < capsules.length; a += 3) for (const i of [0, 3 * n - 3]) {
      whole &&= Math.abs(apart(capsules, a, targets, i) - apart(now, a, from, i)) < 2e-4 * solver.scale;
    }
    for (let i = 0; cut && i < n; i++) {
      const a = 3 * i, b = 4 * i, x = was[b], y = was[b + 1], z = was[b + 2], w = was[b + 3];
      const qx = turns[b + 3] * -x + turns[b] * w - turns[b + 1] * z + turns[b + 2] * y;
      const qy = turns[b + 3] * -y + turns[b] * z + turns[b + 1] * w - turns[b + 2] * x;
      const qz = turns[b + 3] * -z - turns[b] * y + turns[b + 1] * x + turns[b + 2] * w;
      const qw = turns[b + 3] * w + turns[b] * x + turns[b + 1] * y + turns[b + 2] * z;
      for (const state of [pos, prev]) {
        const vx = state[a] - from[a], vy = state[a + 1] - from[a + 1], vz = state[a + 2] - from[a + 2];
        const cx = qy * vz - qz * vy, cy = qz * vx - qx * vz, cz = qx * vy - qy * vx;
        state[a] = targets[a] + vx + 2 * (qw * cx + qy * cz - qz * cy);
        state[a + 1] = targets[a + 1] + vy + 2 * (qw * cy + qz * cx - qx * cz);
        state[a + 2] = targets[a + 2] + vz + 2 * (qw * cz + qx * cy - qy * cx);
      }
      from[a] = targets[a]; from[a + 1] = targets[a + 1]; from[a + 2] = targets[a + 2];
    }
    let still = !cut && !solver.air;
    for (let a = 0; still && a < targets.length; a++) still = Math.abs(targets[a] - from[a]) < 1e-10;
    for (let a = 0; still && a < capsules.length; a++) still = Math.abs(capsules[a] - now[a]) < 1e-10;
    if (settledScale) {
      for (let a = 0; still && a < turns.length; a++) still = Math.abs(turns[a] - was[a]) < 1e-10;
      if (still && solver.scale === settledScale) return false;
      settledScale = 0;
    }
    // In bed a breath moves the body a little all the time. Hair rests all the
    // same, or a lock would slip off the shoulder in every picture.
    const near = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < .02 * time * solver.scale);
    quiet = still || bed && !cut && !solver.air && near(capsules, now) && near(targets, from) ? quiet + time : 0;
    if (cut) now.set(capsules);
    was.set(turns);
    weigh();
    reachAll = false;
    nearby(time);
    leeway.fill(0);
    // The surface is where it ends up from the start. Its own motion counts
    // towards the friction in equal parts.
    share = cut || !count ? 0 : 1 / count;
    if (count) tune(time / count);
    const ease = count ? Math.exp(-time / count / .12) : 1;
    for (let k = 0; k < count; k++) {
      for (const debt of [owed, owedHalfway]) for (let i = 0; i < n; i++) debt[i] = debt[i] > 1e-5 ? ease * debt[i] : 0;
      advance(1 / (count - k));
    }
    // With no time to move in, only fit the carried hair to its new place.
    if (!count) {
      now.set(capsules);
      moved.fill(0);
      sweep = 0;
      squeeze(Infinity);
      positions.set(pos);
      start.set(pos);
      if (!whole) fit(16);
      for (let a = 0; a < 3 * n; a++) prev[a] += pos[a] - positions[a];
    }
    report();
  }

  function reset() {
    quiet = settledScale = 0;
    reachAll = true;
    nearby(0);
    pos.set(targets);
    prev.set(targets);
    from.set(targets);
    was.set(turns);
    now.set(capsules);
    widest.fill(Infinity);
    moved.fill(0);
    const short = (least, a, b) => {
      surface.toRest(.5 * (pos[a] + pos[b]), .5 * (pos[a + 1] + pos[b + 1]), .5 * (pos[a + 2] + pos[b + 2]), at);
      surface.sample(at[0], at[1], at[2], field);
      return Math.max(0, least - field[3]);
    };
    for (let i = 0; i < n; i++) {
      owed[i] = surface && free[i] ? short(room[i], 3 * i, 3 * i) : 0;
      owedHalfway[i] = surface && free[i] && free[i - 1] ? short(halfway[i], 3 * i, 3 * i - 3) : 0;
    }
    report();
  }

  // Let every lock fall from where it leaves the head, on the course it was
  // styled in, over whatever lies below it. Moving a finished lock out of a
  // pack or a shoulder could leave its end on the wrong side.
  function fall() {
    const s = solver.scale, p = [0, 0, 0], q = [0, 0, 0], course = [0, 0, 0], way = [0, 0, 0], neck = surface.neck;
    surface.turn(0, 0, 1, carried);
    const faceUp = bed && carried[1] > .7;
    for (let c = 0; c < chains.length; c++) {
      let laid = false, landed = false, ahead = 0, across = 0;
      const first = offsets[c], last = first + chains[c].points.length - 1;
      for (let i = first + 1; i <= last; i++) {
        if (!free[i]) continue;
        const a = 3 * i, length = rest[i] * s, steps = Math.max(1, Math.ceil(length / (.012 * s))), step = length / steps;
        for (let k = 0; k < 3; k++) {
          p[k] = pos[a - 3 + k];
          course[k] = (targets[a + k] - targets[a - 3 + k]) / (rest[i] * s);
        }
        for (let t = 0; t < steps; t++) {
          for (let k = 0; k < 3; k++) q[k] = p[k] + course[k] * step;
          surface.toRest(q[0], q[1], q[2], at);
          surface.sample(at[0], at[1], at[2], field);
          if (field[3] < room[i]) {
            surface.turn(field[0], field[1], field[2], normal);
            // Down along the surface, and away from the neck where it is flat.
            // A lock keeps its course over a dip or a handle. It never turns
            // back on itself.
            const [x, y, z] = normal, front = Math.sign(at[2] - neck.z) || 1;
            surface.turn(0, 0, front, carried);
            if (!laid) for (let k = 0; k < 3; k++) way[k] = course[k];
            laid = true;
            const back = Math.max(0, .35 - way[0] * carried[0] - way[1] * carried[1] - way[2] * carried[2]);
            let u = way[0] + (.35 + back) * carried[0], v = way[1] + (.35 + back) * carried[1], w = way[2] + (.35 + back) * carried[2];
            if (earth) v -= .7;
            else { u += .7 * gx / EARTH_GRAVITY; v += .7 * gy / EARTH_GRAVITY; w += .7 * gz / EARTH_GRAVITY; }
            const into = u * x + v * y + w * z;
            u -= into * x; v -= into * y; w -= into * z;
            const size = Math.hypot(u, v, w) || 1;
            way[0] = u / size; way[1] = v / size; way[2] = w / size;
            const scale = step / (Math.hypot(u, v, w) || 1);
            q[0] = p[0] + u * scale; q[1] = p[1] + v * scale; q[2] = p[2] + w * scale;
            for (let pass = 0; pass < 3; pass++) {
              surface.toRest(q[0], q[1], q[2], at);
              surface.sample(at[0], at[1], at[2], field);
              const push = (room[i] - field[3]) * s;
              if (push <= 0) break;
              surface.turn(field[0], field[1], field[2], normal);
              for (let k = 0; k < 3; k++) q[k] += normal[k] * push;
            }
          }
          // Behind somebody on the back it runs on over the bed the way it came, and
          // round the shoulder. Pressed against the shoulder it would bundle up.
          if (faceUp && q[1] < bed.height(q[0], q[2]) + .006 * s) {
            if (!landed) {
              landed = true;
              const d = Math.hypot(q[0] - p[0], q[2] - p[2]) || 1;
              ahead = (q[0] - p[0]) / d; across = (q[2] - p[2]) / d;
            }
            for (let pass = 0; pass < 3; pass++) {
              q[0] = p[0] + ahead * step; q[2] = p[2] + across * step;
              q[1] = bed.height(q[0], q[2]) + .006 * s;
              surface.toRest(q[0], q[1], q[2], at);
              surface.sample(at[0], at[1], at[2], field);
              if (field[3] >= room[i]) break;
              surface.turn(field[0], field[1], field[2], normal);
              const d = Math.hypot(normal[0], normal[2]) || 1, x = normal[0] / d, z = normal[2] / d, into = ahead * x + across * z;
              if (into >= 0) break;
              const u = ahead - into * x, v = across - into * z, e = Math.hypot(u, v);
              ahead = e > .05 ? u / e : -z;
              across = e > .05 ? v / e : x;
            }
          }
          for (let k = 0; k < 3; k++) p[k] = q[k];
        }
        for (let k = 0; k < 3; k++) pos[a + k] = p[k];
      }
    }
  }

  // The resting shape for the current pose, whatever came before.
  function settle(seconds = 1.5) {
    if (finite(seconds) < 0) throw RangeError('Expected nonnegative seconds');
    bed?.renew();
    reset();
    owed.fill(0);
    owedHalfway.fill(0);
    const steps = Math.round(seconds / h);
    share = 0;
    leeway.fill(0);
    if (surface && steps && !microgravity) fall();
    if (seconds > 0) prev.set(pos);
    weigh();
    tune(h);
    start.set(pos);
    reachAll = false;
    // First without friction, down to where it lies safely. A lock left on the
    // edge of a pack would slip off at the next shrug.
    settling = true;
    try {
      for (let k = steps; k > 0; k--) {
        loose = k > .3 * steps;
        if (k % 8 === 0 || k === steps) nearby(h * 8);
        leeway.fill(0);
        advance(1, true);
      }
    } finally {
      loose = settling = false;
    }
    prev.set(pos);
    // In bed, on until it lies still as a breathing body keeps it. Otherwise a lock
    // would still creep out from under the neck afterwards.
    if (bed) {
      quiet = 2.4;
      const before = many(3);
      for (let k = 0, far = Infinity; k < 2 * steps && far > 1e-4 * solver.scale; k += 8) {
        before.set(pos);
        nearby(h * 8);
        for (let j = 0; j < 8; j++) {
          leeway.fill(0);
          advance(1);
        }
        far = pos.reduce((most, v, a) => Math.max(most, Math.abs(v - before[a])), 0);
      }
      prev.set(pos);
    }
    if (seconds > 0 && surface) settledScale = solver.scale;
    report();
  }

  reset();
  return solver;
}

