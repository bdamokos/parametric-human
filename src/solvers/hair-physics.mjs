// Real-time motion for free hair. Guide chains of a few particles follow the
// styled shape with inertia, slide over capsules fitted to the body and carry
// the strand cards on a small skeleton of their own.
import {
  Bone, BufferGeometry, Float32BufferAttribute, Matrix4, Mesh, Quaternion, Skeleton, Uint16BufferAttribute, Vector3,
} from 'three';

// How each structure moves. `stiffness` scales the weight that keeps a lock
// taut along its styled line (1 swings like a free-hanging strand), `shape`
// springs it back to where it was styled (per second squared), `bend` holds
// its curve (0 to 1) and `damping` is the decay of a swing per second.
// `anchor` is how much of the static skin's hold on the back remains (0 to
// 1). Loose hair drags a little over the back, a tail follows the head alone.
// Locks whose guides pass within `reach` metres of each other move as one
// curtain. Tails and braids stay separate bundles.
export const HAIR_STRUCTURES = Object.freeze({
  straight: Object.freeze({ stiffness: 1, shape: 0, bend: .15, damping: 3, anchor: .15, reach: .06 }),
  wavy: Object.freeze({ stiffness: 1.3, shape: 12, bend: .35, damping: 3.5, anchor: .15, reach: .06 }),
  curly: Object.freeze({ stiffness: 2, shape: 45, bend: .6, damping: 4.5, anchor: .15, reach: .06 }),
  coily: Object.freeze({ stiffness: 3.5, shape: 160, bend: .85, damping: 6, anchor: .15, reach: .06 }),
  tail: Object.freeze({ stiffness: 1.15, shape: 0, bend: .5, damping: 3, anchor: 0, reach: 0 }),
  braid: Object.freeze({ stiffness: 1.2, shape: 0, bend: .8, damping: 2.8, anchor: .4, reach: 0 }),
});

function finite(x) {
  if (!Number.isFinite(x)) throw TypeError('Expected a finite number');
  return x;
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const ramp = (x, lo, hi) => {
  const u = clamp((x - lo) / (hi - lo), 0, 1);
  return u * u * (3 - 2 * u);
};
function toSegment(p, a, b) {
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

const directions = (() => {
  const directions = [0, 1, 0, 0, -1, 0];
  for (const elevation of [-.85, 0, .6, 1.15]) for (let i = 0; i < 12; i++) {
    const theta = i * Math.PI / 6, r = Math.cos(elevation);
    directions.push(r * Math.cos(theta), Math.sin(elevation), r * Math.sin(theta));
  }
  return directions;
})();

function clothSupport(cloth) {
  const support = [];
  for (let i = 0; i < directions.length; i += 3) {
    const x = directions[i], y = directions[i + 1], z = directions[i + 2];
    let high = -Infinity;
    for (const p of cloth) high = Math.max(high, p.x * x + p.y * y + p.z * z);
    support.push(high);
  }
  return support;
}

// The straps, collar and folded hood sit against the torso. A lock slides
// over their outer envelope, including across the opening of a folded hood.
// Bound the union of the moving capsules with support planes. A plane
// separating both ends of a link separates the whole link, even when a
// strap is much narrower than the spacing between particles.
function drapeHull(colliders, frame) {
  const members = [], radii = [], drops = [];
  colliders.forEach(({ wrap, radius, kind }, i) => {
    if (wrap) { members.push(6 * i); radii.push(radius); drops.push(kind === 'neckline' ? .08 : 0); }
  });
  if (!members.length) return null;
  // Sample the outer cloth under and between the fitted rims. These
  // support distances are fixed in the torso frame, while the moving
  // capsules above them follow the neck and shoulders.
  const support = colliders.find(c => c.support)?.support ?? clothSupport([]);
  const clothPlanes = new Float64Array(4 * directions.length / 3);
  const arms = [];
  colliders.forEach(({ name, radius }, i) => {
    if (name?.startsWith('upperarm_')) arms.push({ index: 6 * i, radius });
  });
  const cached = new WeakMap();
  const guidePlanes = new Float64Array(clothPlanes.length);
  const n = new Vector3();
  function update(axes, scale) {
    for (let i = 0, k = 0; i < directions.length; i += 3, k += 4) {
      n.fromArray(directions, i).transformDirection(frame);
      const { x, y, z } = n;
      const down = Math.max(0, -directions[i + 1]);
      const e = frame.elements;
      const outer = support[k / 4] * scale + x * e[12] + y * e[13] + z * e[14];
      let height = -Infinity;
      for (let j = 0; j < members.length; j++) {
        const a = members[j];
        height = Math.max(height, Math.max(x * axes[a] + y * axes[a + 1] + z * axes[a + 2],
          x * axes[a + 3] + y * axes[a + 4] + z * axes[a + 5]) + scale * (radii[j] + down * drops[j]));
      }
      guidePlanes[k] = clothPlanes[k] = x;
      guidePlanes[k + 1] = clothPlanes[k + 1] = y;
      guidePlanes[k + 2] = clothPlanes[k + 2] = z;
      guidePlanes[k + 3] = height;
      clothPlanes[k + 3] = Math.max(height, outer);
    }
  }

  function face(p) {
    let high = -Infinity, index = 0;
    for (let k = 0; k < clothPlanes.length; k += 4) {
      const d = p.x * clothPlanes[k] + p.y * clothPlanes[k + 1] + p.z * clothPlanes[k + 2] - clothPlanes[k + 3];
      if (d > high) { high = d; index = k; }
    }
    return index;
  }

  // Smooth the joins between adjacent faces. A sharp switch at an edge
  // would alternate the contact normal each time the length solve runs.
  function project(pos, free, scale, middle, skin, sides) {
    const planes = skin ? clothPlanes : guidePlanes;
    const margin = (skin ?? (middle ? .012 : .022)) * scale, blend = (skin ? .004 : .012) * scale;
    let deepest = 0;
    let nearest = cached.get(pos);
    if (!nearest) {
      nearest = new Uint16Array(free.length);
      cached.set(pos, nearest);
    }
    for (let i = 1; i < free.length; i++) {
      if (!free[i]) continue;
      const a = 3 * i;
      const px = middle ? .5 * (pos[a] + pos[a - 3]) : pos[a];
      const py = middle ? .5 * (pos[a + 1] + pos[a - 2]) : pos[a + 1];
      const pz = middle ? .5 * (pos[a + 2] + pos[a - 1]) : pos[a + 2];
      const last = nearest[i];
      if (planes[last] * px + planes[last + 1] * py + planes[last + 2] * pz - planes[last + 3] >= margin) continue;
      let gap = -Infinity, nx = 0, ny = 0, nz = 0;
      for (let k = 0; k < planes.length; k += 4) {
        const x = planes[k], y = planes[k + 1], z = planes[k + 2];
        const d = x * px + y * py + z * pz - planes[k + 3];
        if (d >= margin) { nearest[i] = k; gap = d; break; }
        if (d < gap - blend) continue;
        if (d > gap + blend) {
          nearest[i] = k; nx = x; ny = y; nz = z; gap = d;
        } else {
          const t = .5 + .5 * (d - gap) / blend;
          nx += (x - nx) * t; ny += (y - ny) * t; nz += (z - nz) * t;
          gap += blend * t * t;
        }
      }
      if (gap >= margin) continue;
      // A posed lock can start deep in the torso after a cut. Resolve
      // towards the side it was styled on before fitting neighbouring
      // cells, or one corner can come out through the opposite lapel.
      if (sides && gap < -margin) {
        const k = sides[i];
        nx = planes[k]; ny = planes[k + 1]; nz = planes[k + 2];
        gap = nx * px + ny * py + nz * pz - planes[k + 3];
      }
      const push = (margin - gap) / Math.max(.25, nx * nx + ny * ny + nz * nz);
      deepest = Math.max(deepest, push);
      if (middle && free[i - 1]) {
        pos[a - 3] += nx * push; pos[a - 2] += ny * push; pos[a - 1] += nz * push;
      }
      pos[a] += nx * push; pos[a + 1] += ny * push; pos[a + 2] += nz * push;
    }
    return deepest;
  }
  // A swinging lock can travel beyond the edge of the torso and reach
  // the sleeve. The sleeve follows the arm independently of the torso.
  function sleeves(points, axes, scale) {
    for (const { index, radius } of arms) {
      const x = axes[index], y = axes[index + 1], z = axes[index + 2];
      const u = axes[index + 3] - x, v = axes[index + 4] - y, w = axes[index + 5] - z;
      const inverse = 1 / (u * u + v * v + w * w || 1), r = (radius + .02) * scale;
      for (let a = 3; a < points.length; a += 3) {
        const dx = points[a] - x, dy = points[a + 1] - y, dz = points[a + 2] - z;
        const t = clamp((dx * u + dy * v + dz * w) * inverse, 0, 1);
        const nx = dx - u * t, ny = dy - v * t, nz = dz - w * t;
        const d2 = nx * nx + ny * ny + nz * nz;
        if (d2 >= r * r || !d2) continue;
        const push = r / Math.sqrt(d2) - 1;
        points[a] += nx * push; points[a + 1] += ny * push; points[a + 2] += nz * push;
      }
    }
  }
  return { frame, update, face, project, sleeves, cut: false };
}

// Chains of particles that follow moving rest targets. Each chain is
//   { points, mobility, stiffness, shape, bend, damping, radius, through }
// with rest `points` as [x, y, z] in metres. `mobility` (0 to 1 per point,
// first point pinned) marks how free each point is and `radius` is its
// thickness against the colliders, capsules { a, b, radius, thin } in the
// same rest space. A collider that rests elsewhere than it was measured gives
// that end as `hanging`, to a few millimetres. `through` lists the colliders the chain ignores. Before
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
export function createChainSolver(chains, {
  drapeFrame, gravity = [0, -9.81, 0], colliders = [], substep = 1 / 120, maxSubsteps = 8, friction = .1, grip: hold = .5, sheet = .004, maxSpeed = 12,
} = {}) {
  if (!(finite(substep) > 0)) throw RangeError('Expected a positive substep in seconds');
  gravity.forEach(finite);
  const offsets = [];
  let n = 0;
  for (const { points } of chains) {
    if (!(points?.length >= 2)) throw RangeError('Expected chains of at least two points');
    offsets.push(n);
    n += points.length;
  }
  const h = substep, m = colliders.length;
  const many = k => new Float64Array(k * n);
  const targets = many(3), turns = many(4), positions = many(3), rotations = many(4);
  const pos = many(3), prev = many(3), from = many(3), aim = many(3), load = many(3), tangent = many(3), was = many(4);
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
  const pack = colliders.filter(c => c.kind === 'pack');
  const top = Math.max(...pack.map(c => c.a[1] + c.radius));
  const back = Math.min(...pack.map(c => c.a[2] - c.radius));
  const dressed = worn.includes(1), frame = drapeFrame ?? new Matrix4(), hull = drapeHull(colliders, frame);

  chains.forEach(({ points, mobility, stiffness = 1, shape = 0, bend = .3, damping = 3, radius = 0, through }, c) => {
    let moving = 0;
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
        // The weight of the hair below keeps a segment taut along its styled
        // direction, as gravity does for a strand that hangs straight down.
        weight[i] = finite(stiffness) * 9.81 * (points.length - j) / rest[i];
        fixity[i] = (1 - moving) ** 3;
        spring[i] = finite(shape);
        decay[i] = finite(damping);
        bending[i] = j > 1 ? .5 * clamp(finite(bend), 0, 1) ** 2 : 0;
        // The margin never exceeds the rest clearance, so a collider cannot
        // push the styled shape around.
        const size = finite(radius[j] ?? radius);
        colliders.forEach((collider, k) => {
          if (through?.includes(collider) || collider.wrap) return;
          // Worn things meet the hair a lock at a time, not the whole curtain.
          const near = collider.kind ? Math.min(size, sheet) : size;
          const b = collider.b ?? collider.a, hanging = collider.hanging ? toSegment(p, collider.a, collider.hanging) - .003 : Infinity;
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
  let tuned = 0, hh = 0;

  // Rates become shares of a substep of `tau` seconds.
  function tune(tau) {
    if (tau === tuned) return;
    tuned = tau;
    hh = tau * tau;
    for (let i = 0; i < n; i++) {
      if (!free[i]) continue;
      taut[i] = -.5 * Math.expm1(-2 * weight[i] * hh);
      stay[i] = 1 - (1 - fixity[i]) ** (tau / h) * Math.exp(-spring[i] * hh);
      keep[i] = Math.exp(-decay[i] * tau);
      ease[i] = -Math.expm1(-2 * decay[i] * tau);
      curl[i] = Math.min(.5, bending[i] * hh / (h * h));
    }
  }
  const solver = { hull, count: n, offsets, free, targets, turns, capsules, positions, rotations, scale: 1, step, reset, settle };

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
    const a = 3 * i, [x, y, z] = normal, grip = 1 - friction;
    pos[a] += x * push * wi; pos[a + 1] += y * push * wi; pos[a + 2] += z * push * wi;
    const cx = moved[k] + (moved[k + 3] - moved[k]) * t, cy = moved[k + 1] + (moved[k + 4] - moved[k + 1]) * t;
    const cz = moved[k + 2] + (moved[k + 5] - moved[k + 2]) * t;
    const vx = pos[a] - prev[a] - cx, vy = pos[a + 1] - prev[a + 1] - cy, vz = pos[a + 2] - prev[a + 2] - cz;
    const away = vx * x + vy * y + vz * z, out = Math.max(away, 0) - away * grip;
    prev[a] = pos[a] - cx - vx * grip - x * out;
    prev[a + 1] = pos[a + 1] - cy - vy * grip - y * out;
    prev[a + 2] = pos[a + 2] - cz - vz * grip - z * out;
    // Static friction: a slip over the surface this substep smaller than
    // `grip` times the push is undone, so hair resting on worn things does not
    // creep. Hair
    // pulled hard over an edge slides.
    if (!hold || !worn[k / 6] || push > 1e-3 * solver.scale) return;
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
        const k = 6 * c, r = pairLimit[q] * s, a = 3 * i;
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
    if (sweep || (!calm && !quiet)) hull?.update(now, s);
    start.set(pos);
    for (let i = 0; i < n; i++) {
      const still = !free[i], damp = calm ? .6 : keep[i], inner = calm ? .4 : ease[i];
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
    fit();
    // Static friction damps the last slip after the body stops. Relax
    // short corrections and dissipate their Verlet velocity together.
    // Motion of a joint or collider releases the contact immediately.
    if (quiet > .6) {
      const rate = ramp(quiet, .6, 2.4);
      for (let i = 0; i < n; i++) {
        if (!dressed && !pinch[i]) continue;
        const a = 3 * i;
        const x = pos[a] - start[a], y = pos[a + 1] - start[a + 1], z = pos[a + 2] - start[a + 2];
        const move = Math.sqrt(x * x + y * y + z * z) / s;
        // Limit the correction to the static friction available in this
        // substep. Larger movements such as a swinging tip keep sliding.
        const drag = rate * Math.min(1, .042 * tuned / Math.max(1e-12, move));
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
  // The final length solve keeps a taut chain inextensible. Contact
  // on the intervening cards is handled by the shared skinning grid.
  function fit(rounds = 4) {
    const slack = 2e-4 * solver.scale;
    lengths();
    collide();
    for (let k = 0; k < rounds; k++) {
      lengths(true);
      const push = collide();
      const over = hull?.project(pos, free, solver.scale, false) ?? 0;
      const between = hull && k % 2 ? hull.project(pos, free, solver.scale, true) : 0;
      if (over < slack && push < slack && between < slack && k) break;
    }
    // This last correction moves the hair without setting it in motion.
    aside.set(pos);
    if (dressed) {
      lengths(true);
      collide(true);
      if (hull) lengths(true);
    } else {
      // A lock caught between two rough capsules sinks in a little sooner
      // than it stretches.
      lengths(true, .015);
    }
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
  }

  // The styled shape already hangs under gravity. Only the difference to
  // gravity as the rest shape sees it moves the hair.
  function weigh() {
    const [gx, gy, gz] = gravity;
    for (let i = 0; i < n; i++) {
      const a = 3 * i, b = 4 * i, qx = turns[b], qy = turns[b + 1], qz = turns[b + 2], qw = turns[b + 3];
      const cx = qy * gz - qz * gy, cy = qz * gx - qx * gz, cz = qx * gy - qy * gx;
      load[a] = -2 * (qw * cx + qy * cz - qz * cy);
      load[a + 1] = -2 * (qw * cy + qz * cx - qx * cz);
      load[a + 2] = -2 * (qw * cz + qx * cy - qy * cx);
    }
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
    const count = Math.min(maxSubsteps, Math.ceil(dt / h - 1e-6)), time = Math.min(dt, maxSubsteps * h);
    // A jump too fast to be motion is a cut. Carry the hair along as it
    // hangs, turned with the rest shape, instead of whipping it across.
    const reach = (maxSpeed * solver.scale * time) ** 2;
    let cut = false;
    for (let a = 0; a < 3 * n && !cut; a += 3) {
      cut = (targets[a] - from[a]) ** 2 + (targets[a + 1] - from[a + 1]) ** 2 + (targets[a + 2] - from[a + 2]) ** 2 > reach;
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
    let still = !cut;
    for (let a = 0; still && a < targets.length; a++) still = Math.abs(targets[a] - from[a]) < 1e-10;
    for (let a = 0; still && a < capsules.length; a++) still = Math.abs(capsules[a] - now[a]) < 1e-10;
    if (settledScale) {
      for (let a = 0; still && a < turns.length; a++) still = Math.abs(turns[a] - was[a]) < 1e-10;
      if (still && solver.scale === settledScale) return false;
      settledScale = 0;
    }
    quiet = still ? quiet + time : 0;
    if (hull) hull.cut = cut;
    if (cut) now.set(capsules);
    was.set(turns);
    weigh();
    reachAll = false;
    nearby(time);
    if (count) tune(time / count);
    for (let k = 0; k < count; k++) advance(1 / (count - k));
    // With no time to move in, only fit the carried hair to its new place.
    if (!count) {
      now.set(capsules);
      moved.fill(0);
      sweep = 0;
      positions.set(pos);
      start.set(pos);
      hull?.update(now, solver.scale);
      fit(16);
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
    hull?.update(now, solver.scale);
    moved.fill(0);
    report();
  }

  // The resting shape for the current pose, whatever came before.
  function settle(seconds = 1.5) {
    if (finite(seconds) < 0) throw RangeError('Expected nonnegative seconds');
    reset();
    const steps = Math.round(seconds / h);
    if (hull && drapeFrame && steps) {
      // Start the loose lengths in their draped shape. Turning all the
      // rest targets with the head can put the ends through a shoulder
      // before contact has any history to tell it where the hair hung.
      const p = new Vector3(), shift = new Vector3(), target = new Vector3();
      for (let c = 0; c < chains.length; c++) {
        const { points } = chains[c];
        let length = 0;
        for (let j = 0; j < points.length; j++) {
          const i = offsets[c] + j, a = 3 * i;
          p.fromArray(points[j]).applyMatrix4(drapeFrame);
          if (!free[i]) {
            shift.fromArray(targets, a).sub(p);
            continue;
          }
          length += rest[i];
          // Blend away from the head as the lock leaves the pinned roots.
          p.addScaledVector(shift, 1 - ramp(length, 0, .15));
          p.lerp(target.fromArray(targets, a), 1 - ramp(length, .025, .14));
          p.toArray(pos, a);
        }
      }
    }
    // A cut can put the tips deep inside the pack. Start hanging locks
    // on its outer face, using the measured top seam and back panel.
    if (pack.length && seconds > 0) {
      const out = new Vector3(0, 0, -1).transformDirection(frame);
      for (let c = 0; c < chains.length; c++) {
        const { points } = chains[c];
        if (points.at(-1)[2] >= 0) continue;
        for (let j = 0; j < points.length; j++) {
          const i = offsets[c] + j;
          if (!free[i]) continue;
          const d = solver.scale * Math.max(0, points[j][2] - back + .025) * ramp(top - points[j][1], -.15, 0);
          pos[3 * i] += d * out.x; pos[3 * i + 1] += d * out.y; pos[3 * i + 2] += d * out.z;
        }
      }
    }
    if (seconds > 0) prev.set(pos);
    weigh();
    tune(h);
    start.set(pos);
    reachAll = false;
    for (let k = steps; k > 0; k--) {
      if (k % 8 === 0 || k === steps) nearby(h * 8);
      advance(1, true);
    }
    prev.set(pos);
    if (seconds > 0 && hull) settledScale = solver.scale;
    report();
  }

  reset();
  return solver;
}

function bindOf(skeleton, bone) {
  const index = skeleton.bones.indexOf(bone);
  if (index < 0) throw RangeError('Missing joint ' + bone?.name);
  return skeleton.boneInverses[index].clone().invert();
}
const percentile = (values, share) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(share * values.length))] ?? 0;

// Capsules for the head, neck, upper torso, shoulders and upper arms, measured
// on the figure's body and clothes in the bind pose: { name, bone, a, b,
// radius } in metres, each riding on one joint. Then those of what the figure
// wears, from extractWornColliders with `options`.
export function extractHairColliders(figure, meshes, options) {
  const { skeleton } = figure;
  const at = name => {
    if (!figure.bones[name]) throw RangeError('Missing joint ' + name);
    return new Vector3().setFromMatrixPosition(bindOf(skeleton, figure.bones[name]));
  };
  const level = figure.lod[1]?.some(mesh => mesh.isSkinnedMesh) ? figure.lod[1] : figure.lod[0];
  meshes ??= level.filter(mesh => mesh.isSkinnedMesh && mesh.skeleton === skeleton && !mesh.userData.hair);
  const families = { head: /^head$/, neck: /^neck_01$/, torso: /^(spine_0[123]|clavicle_[lr])$/, arm_l: /^upperarm_(half_)?l$/, arm_r: /^upperarm_(half_)?r$/ };
  const points = { all: [], ...Object.fromEntries(Object.keys(families).map(key => [key, []])) };
  const masks = Object.entries(families).map(([key, pattern]) => [points[key], skeleton.bones.map(bone => pattern.test(bone.name))]);
  for (const mesh of meshes) {
    const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      // The fitted surface after identity morphs but before skinning.
      const p = Mesh.prototype.getVertexPosition.call(mesh, i, new Vector3()).applyMatrix4(mesh.bindMatrix);
      points.all.push(p);
      for (const [list, mask] of masks) {
        let share = 0;
        for (let k = 0; k < skinIndex.itemSize; k++) if (mask[skinIndex.getComponent(i, k)]) share += skinWeight.getComponent(i, k);
        if (share > .5) list.push(p);
      }
    }
  }
  const colliders = [];
  const add = (name, bone, a, b, radius) => {
    if (radius > 0) colliders.push({ name, bone, a: a.toArray(), b: b.toArray(), radius });
  };
  const around = (list, a, b, share) => percentile(list.map(p => toSegment(p.toArray(), a.toArray(), b.toArray())), share);

  // The skull is a capsule from brow to occiput under the crown. A sphere
  // stands in for the jaw below it.
  const joint = at('head'), head = points.head;
  if (head.length) {
    const top = Math.max(...head.map(p => p.y)), height = top - joint.y;
    const radius = Math.max(...head.filter(p => p.y > joint.y + .45 * height).map(p => Math.abs(p.x - joint.x)));
    const y = top - radius, band = head.filter(p => p.y > y - .35 * radius).map(p => p.z);
    const back = Math.min(...band) + radius, front = Math.max(Math.max(...band) - radius, back);
    add('skull', 'head', new Vector3(joint.x, y, back), new Vector3(joint.x, y, front), radius);
    const jaw = head.filter(p => p.y < y - .9 * radius);
    if (jaw.length) {
      const centre = jaw.reduce((sum, p) => sum.add(p), new Vector3()).divideScalar(jaw.length).setX(joint.x);
      add('jaw', 'head', centre, centre, around(jaw, centre, centre, .9));
    }
  }
  const neck = at('neck_01');
  add('neck', 'neck_01', neck, joint, around(points.neck, neck, joint, .6));

  // Stack capsules across the ribcage under the shoulder line. A flat back
  // needs a slimmer capsule than the depth of the chest, so add one in front.
  const left = at('upperarm_l'), right = at('upperarm_r'), width = left.distanceTo(right);
  for (let k = 0; k < 3; k++) {
    const y = (left.y + right.y) / 2 - (.2 + .27 * k) * width;
    const slab = points.torso.filter(p => Math.abs(p.y - y) < .135 * width);
    if (!slab.length) continue;
    const back = percentile(slab.map(p => p.z), .03), front = percentile(slab.map(p => p.z), .97);
    const reach = percentile(slab.map(p => Math.abs(p.x)), .97), radius = Math.min((front - back) / 2, .45 * reach);
    const half = Math.max(0, reach - radius);
    add('back_' + (k + 1), 'spine_03', new Vector3(-half, y, back + radius), new Vector3(half, y, back + radius), radius);
    if (front - back > 2 * radius + .02) {
      add('chest_' + (k + 1), 'spine_03', new Vector3(-half, y, front - radius), new Vector3(half, y, front - radius), radius);
    }
  }
  // The ridge of each shoulder runs from the base of the neck to the joint.
  for (const [s, shoulder] of [['l', left], ['r', right]]) {
    const axis = shoulder.clone().sub(neck), length = axis.lengthSq();
    const ridge = points.all.filter(p => {
      const t = p.clone().sub(neck).dot(axis) / length;
      return t > .25 && t < .9 && p.y > neck.y + axis.y * t;
    });
    add('shoulder_' + s, 'clavicle_' + s, neck, shoulder, Math.min(around(ridge, neck, shoulder, .7), .5 * Math.sqrt(length)));
    const elbow = at('lowerarm_' + s);
    add('upperarm_' + s, 'upperarm_' + s, shoulder, elbow, around(points['arm_' + s], shoulder, elbow, .5));
    // The body is bound with its arms out. Hair is styled with them down.
    const down = new Vector3(.14 * Math.sign(shoulder.x), -1, 0).setLength(shoulder.distanceTo(elbow)).add(shoulder);
    if (colliders.at(-1)?.name === 'upperarm_' + s) colliders.at(-1).hanging = down.toArray();
  }
  return [...colliders, ...extractWornColliders(figure, options)];
}

const SKIN = 'Human_skin';
// What the figure wears that hair can rest on or part around, matched by
// material name. Straps and housings are thin and need swept contact.
const WORN = [
  [/^Accessory_headphones_\w+_(band|pad|canopy|steel)$/, 'band'],
  [/^Accessory_cochlear_implant_(coil|magnet)$/, 'coil'],
  [/^Accessory_cochlear_implant_housing$/, 'processor'],
  [/^Accessory_hearing_aid\w*_housing$/, 'processor'],
  [/^Accessory_backpack_canvas$/, 'pack'],
  [/^Accessory_(backpack|[a-z]+_bag)_strap$/, 'strap'],
  [/^Accessory_(knit_scarf|neckerchief)_/, 'neckline'],
  [/^Garment_/, 'neckline'],
];

// Bind-space points of a worn mesh, each with the joint that carries it.
function wornPoints(figure, mesh) {
  const { skeleton } = figure, names = new Map(Object.entries(figure.bones).map(([name, bone]) => [bone, name]));
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes, out = [];
  if (mesh.isSkinnedMesh) {
    if (mesh.skeleton !== skeleton) return out;
    for (let i = 0; i < position.count; i++) {
      const p = Mesh.prototype.getVertexPosition.call(mesh, i, new Vector3()).applyMatrix4(mesh.bindMatrix);
      let best = 0, joint = skinIndex.getComponent(i, 0);
      for (let k = 0; k < skinIndex.itemSize; k++) {
        if (skinWeight.getComponent(i, k) > best) [best, joint] = [skinWeight.getComponent(i, k), skinIndex.getComponent(i, k)];
      }
      out.push([p, names.get(skeleton.bones[joint])]);
    }
    return out;
  }
  // A rigid part rides on the joint above its socket. Undo that joint's pose.
  let bone = mesh.parent;
  while (bone && !names.has(bone)) bone = bone.parent;
  if (!bone) return out;
  figure.root.updateMatrixWorld(true);
  const toBind = new Matrix4().multiplyMatrices(bindOf(skeleton, bone), new Matrix4().copy(bone.matrixWorld).invert()).multiply(mesh.matrixWorld);
  for (let i = 0; i < position.count; i++) out.push([new Vector3().fromBufferAttribute(position, i).applyMatrix4(toBind), names.get(bone)]);
  return out;
}
const dominant = list => {
  const votes = new Map();
  for (const [, bone] of list) votes.set(bone, (votes.get(bone) ?? 0) + 1);
  return [...votes].reduce((best, entry) => entry[1] > best[1] ? entry : best)[0];
};

// The canvas is rigid, but its fit is recomputed against the posed back,
// then written through the inverse skinning into the position attribute.
// Track that rigid change in bind space from a well-spaced triangle.
const packRefits = new WeakMap();
function rigidRefit(mesh, points) {
  if (!points.length || points.length !== mesh.geometry.attributes.position.count) return;
  const first = points[0][0];
  const u = new Vector3(), v = new Vector3(), w = new Vector3();
  const furthest = measure => points.reduce((best, [p], i) => {
    const distance = measure(p);
    return distance > best.distance ? { index: i, distance } : best;
  }, { index: 0, distance: 0 });
  const second = furthest(p => p.distanceToSquared(first));
  if (!second.distance) return;
  u.copy(points[second.index][0]).sub(first);
  const third = furthest(p => v.copy(p).sub(first).cross(u).lengthSq());
  if (!third.distance) return;
  const basis = (out, a, b, c) => {
    u.subVectors(b, a).normalize();
    v.subVectors(c, a);
    w.crossVectors(u, v).normalize();
    v.crossVectors(w, u);
    return out.makeBasis(u, v, w).setPosition(a);
  };
  const inverse = basis(new Matrix4(), first, points[second.index][0], points[third.index][0]).invert();
  const a = new Vector3(), b = new Vector3(), c = new Vector3(), delta = new Matrix4();
  let observed, version;
  return () => {
    const { position } = mesh.geometry.attributes;
    if (position !== observed || position.version !== version) {
      observed = position;
      version = position.version;
      a.fromBufferAttribute(position, 0).applyMatrix4(mesh.bindMatrix);
      b.fromBufferAttribute(position, second.index).applyMatrix4(mesh.bindMatrix);
      c.fromBufferAttribute(position, third.index).applyMatrix4(mesh.bindMatrix);
      basis(delta, a, b, c).multiply(inverse);
    }
    return delta;
  };
}

// Centrelines of strips such as straps and headbands: cells of `cell` metres,
// grouped into connected strips and walked from one end in steps of `span`.
function centrelines(list, cell, span) {
  const cells = new Map(), key = (x, y, z) => x + ',' + y + ',' + z;
  for (const entry of list) {
    const [p] = entry, id = key(...p.toArray().map(v => Math.floor(v / cell)));
    if (!cells.has(id)) cells.set(id, { id, at: p.toArray().map(v => Math.floor(v / cell)), members: [] });
    cells.get(id).members.push(entry);
  }
  const around = c => {
    const out = [];
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const next = cells.get(key(c.at[0] + dx, c.at[1] + dy, c.at[2] + dz));
      if (next && next !== c) out.push(next);
    }
    return out;
  };
  const walk = start => {
    const depth = new Map([[start, 0]]), queue = [start];
    for (let q = 0; q < queue.length; q++) for (const next of around(queue[q])) {
      if (!depth.has(next)) { depth.set(next, depth.get(queue[q]) + 1); queue.push(next); }
    }
    return depth;
  };
  const seen = new Set(), lines = [];
  for (const first of [...cells.values()].sort((a, b) => a.id < b.id ? -1 : 1)) {
    if (seen.has(first)) continue;
    const reach = walk(first);
    for (const c of reach.keys()) seen.add(c);
    // Walk from the end furthest from any cell, level by level.
    const end = [...reach].reduce((best, entry) => entry[1] > best[1] ? entry : best)[0];
    const levels = [];
    for (const [c, d] of walk(end)) (levels[d] ??= []).push(...c.members);
    const per = Math.max(1, Math.round(span / cell)), line = [];
    for (let d = 0; d < levels.length; d += per) {
      const group = levels.slice(d, d + per).flat();
      if (!group.length) continue;
      line.push({ centre: group.reduce((sum, [p]) => sum.add(p), new Vector3()).divideScalar(group.length), members: group });
    }
    if (line.length) lines.push(line);
  }
  return lines;
}

// Colliders for the garments and accessories the figure wears, in bind space
// like the body: a ring along the top of every collar, hood or scarf where it
// stands clear of the skin, capsules along straps and headbands, and a ball
// for an implant coil. Each comes with `kind` and, if thin, `thin: true`.
// Set necklines to false to leave out collar, scarf and hood contact.
export function extractWornColliders(figure, { necklines = true } = {}) {
  const level = [...new Set(figure.lod.flat())];
  const groups = new Map(), hood = [];
  const hoodie = necklines && figure.recipe?.wardrobe?.some(item => (item.id ?? item) === 'hoodie');
  for (const mesh of level) {
    if (!mesh.isMesh || mesh.userData.hair) continue;
    const match = WORN.find(([pattern]) => pattern.test(mesh.material?.name ?? ''));
    if (!match || match[1] === 'neckline' && !necklines) continue;
    // A worn part with a mesh per level of detail counts once, from the finer level.
    if (figure.lod[1]?.includes(mesh) && !figure.lod[0]?.includes(mesh)) continue;
    const name = match[1] === 'neckline' ? 'neckline' : match[1] + ':' + mesh.material.name.replace(/^Accessory_/, '') + ':' + mesh.name.split('_').at(-1);
    if (!groups.has(name)) groups.set(name, { kind: match[1], label: mesh.material.name.replace(/^(Accessory|Garment)_/, ''), points: [], mesh });
    const samples = wornPoints(figure, mesh);
    groups.get(name).points.push(...samples);
    if (hoodie && mesh.userData.coatInsert && mesh.material.name === 'Garment_top') hood.push(...samples);
  }
  const colliders = [], at = name => new Vector3().setFromMatrixPosition(bindOf(figure.skeleton, figure.bones[name]));
  const add = (name, kind, bone, a, b, radius, thin) => {
    if (!(radius > 0) || !bone) return;
    const collider = { name, bone, a: a.toArray(), b: b.toArray(), radius, kind,
      ...(['neckline', 'strap', 'hood', 'pack'].includes(kind) && { wrap: true }), ...(thin && { thin: true }) };
    colliders.push(collider);
    return collider;
  };
  const neck = at('neck_01'), head = at('head'), left = at('upperarm_l'), right = at('upperarm_r');
  const shoulders = (left.y + right.y) / 2, width = left.distanceTo(right);
  // Horizontal sections of the rear fold. Overlap the sections all the
  // way from the shoulder wings to the lowest seam on the back.
  const rear = hood.filter(([p]) => p.z < neck.z - .035);
  if (rear.length) {
    const bottom = Math.min(...rear.map(([p]) => p.y)), r = .031;
    for (let y = bottom + r; y < neck.y; y += r) {
      const row = rear.filter(([p]) => Math.abs(p.y - y) <= r);
      if (!row.length) continue;
      const z = Math.min(...row.map(([p]) => p.z)) + r;
      const left = Math.min(...row.map(([p]) => p.x)) + r, right = Math.max(...row.map(([p]) => p.x)) - r;
      add('hood_' + colliders.length, 'hood', dominant(row), new Vector3(left, y, z), new Vector3(right, y, z), r, false);
    }
  }
  let count = 0;
  for (const { kind, label, points, mesh } of groups.values()) {
    if (kind === 'pack') {
      // The canvas behind the straps supports hair over the haul loop.
      const top = Math.max(...points.map(([p]) => p.y)), r = .04;
      const refit = rigidRefit(mesh, points);
      for (let y = top - r; y > shoulders - .45; y -= r * 2) {
        const row = points.filter(([p]) => Math.abs(p.y - y) <= r);
        if (!row.length) continue;
        const z = Math.min(...row.map(([p]) => p.z)) + r;
        const left = Math.min(...row.map(([p]) => p.x)) + r, right = Math.max(...row.map(([p]) => p.x)) - r;
        const collider = add('pack_' + count++, kind, dominant(row), new Vector3(left, y, z), new Vector3(right, y, z), r, false);
        if (refit && collider) packRefits.set(collider, refit);
      }
      continue;
    }
    if (kind === 'coil') {
      // A flat coil on the scalp. Sink a ball under its outer face.
      const centre = points.reduce((sum, [p]) => sum.add(p), new Vector3()).divideScalar(points.length);
      const out = centre.clone().sub(head).setY(0).normalize();
      const reach = percentile(points.map(([p]) => p.clone().sub(centre).projectOnPlane(out).length()), .9);
      const face = percentile(points.map(([p]) => p.clone().sub(centre).dot(out)), .95);
      const ball = centre.clone().addScaledVector(out, face - reach);
      add('coil_' + count++, kind, dominant(points), ball, ball, reach, false);
      continue;
    }
    if (kind === 'processor' || kind === 'band' || kind === 'strap') {
      // Hair only reaches the upper half of the torso.
      const near = points.filter(([p]) => p.y > shoulders - .45);
      for (const line of centrelines(near, kind === 'processor' ? .008 : .025, kind === 'processor' ? .016 : .05)) {
        for (let j = 0; j + 1 < line.length || (line.length === 1 && j === 0); j++) {
          const a = line[j].centre, b = (line[j + 1] ?? line[j]).centre, members = [...line[j].members, ...(line[j + 1]?.members ?? [])];
          // As thick as the strip, not as wide.
          const spread = members.map(([p]) => toSegment(p.toArray(), a.toArray(), b.toArray()));
          const radius = clamp(percentile(spread, kind === 'band' ? .5 : .6), .005, kind === 'processor' ? .012 : .016);
          // A headband lies on hair pressed to the scalp. Straps and housings
          // stand clear of it, where hair can swing through them.
          add(kind + '_' + label + '_' + count++, kind, dominant(members), a, b, radius, kind !== 'band');
        }
      }
      continue;
    }
    // Necklines: collars, hoods and scarves. Sample the top of what stands
    // above the shoulder line, in sixteen sectors round the neck.
    const axis = y => {
      const t = clamp((y - neck.y) / (head.y - neck.y || 1), 0, 1);
      return [neck.x + (head.x - neck.x) * t, neck.z + (head.z - neck.z) * t];
    };
    const most = .45 * width, sort = list => {
      const sectors = Array.from({ length: 16 }, () => []);
      for (const entry of list) {
        const [p] = entry;
        if (p.y < shoulders - .02 || p.y > head.y) continue;
        const [cx, cz] = axis(p.y), r = Math.hypot(p.x - cx, p.z - cz);
        if (r > most) continue;
        const angle = Math.atan2(p.z - cz, p.x - cx);
        sectors[Math.floor((angle / (2 * Math.PI) + .5) * 16) % 16].push([entry, r, angle]);
      }
      return sectors;
    };
    const sectors = sort(points), skin = sort(level.filter(mesh => mesh.isSkinnedMesh && mesh.material?.name === SKIN)
      .flatMap(mesh => wornPoints(figure, mesh)));
    const rim = .01, stand = .01, ring = [];
    sectors.forEach((sector, s) => {
      if (sector.length < 6) return;
      const top = Math.max(...sector.map(([[p]]) => p.y));
      if (top < shoulders + .015) return;
      const angle = (s + .5) / 16 * 2 * Math.PI - Math.PI;
      const height = top - rim;
      const near = ([[p]]) => Math.abs(p.y - height) < Math.max(rim, .2 * (top - shoulders));
      const band = sector.filter(near), under = skin[s].filter(near);
      if (band.length < 3) return;
      // Cloth that lies on the skin adds nothing to the body's own capsules.
      const outer = percentile(band.map(([, d]) => d), .9);
      if (under.length && outer < percentile(under.map(([, d]) => d), .9) + stand) return;
      const r = outer - rim, [cx, cz] = axis(height);
      ring[s] = { at: new Vector3(cx + r * Math.cos(angle), height, cz + r * Math.sin(angle)), members: band.map(([entry]) => entry) };
    });
    ring.forEach((here, s) => {
      const next = ring[(s + 1) % 16];
      if (!here || !next) return;
      add('neckline_' + s, 'neckline', dominant([...here.members, ...next.members]), here.at, next.at, rim, false);
    });
  }
  const rim = colliders.find(c => c.wrap);
  if (rim && groups.has('neckline')) {
    rim.support = clothSupport(groups.get('neckline').points.map(([p]) => p)
      .filter(p => Math.abs(p.x - neck.x) < .68 * width && p.y >= shoulders - .34 && p.y <= head.y));
  }
  return colliders;
}

const sample = (guide, t) => {
  const x = clamp(t, 0, 1) * (guide.length - 1), i = Math.min(guide.length - 2, Math.floor(x)), f = x - i;
  return guide[i].map((value, k) => value + (guide[i + 1][k] - value) * f);
};
const gap = (a, b) => [0, .25, .5, .75, 1].reduce((sum, t) => sum + toSegment(sample(a, t), sample(b, t), sample(b, t)) ** 2, 0);

// Spread a limited number of chains over the recorded guides, furthest first.
function spread(guides, count) {
  const length = guide => guide.reduce((sum, p, i) => sum + (i ? toSegment(p, guide[i - 1], guide[i - 1]) : 0), 0);
  const picked = [guides.reduce((best, guide, i) => length(guide) > length(guides[best]) ? i : best, 0)];
  const near = guides.map(guide => gap(guide, guides[picked[0]]));
  while (picked.length < count) {
    const next = near.reduce((best, d, i) => d > near[best] ? i : best, 0);
    picked.push(next);
    guides.forEach((guide, i) => { near[i] = Math.min(near[i], gap(guide, guides[next])); });
  }
  return picked.sort((a, b) => a - b);
}

// A coarse guide describes a bundle, but the ends of its cards can be
// several centimetres away from it. Subdivide only the occupied part of
// the curtain into tetrahedra. Each vertex needs four ordinary skin
// weights, and cards and backing on both levels use the same deformation.
// Project the corners once per frame instead of reading back skinned vertices.
function contactSkin(bound, bones, inverses, skeleton, hull, height, head) {
  // The longest links run down the back, where the surface bends
  // more gently than at the shoulder.
  const length = height - Math.min(...inverses.map(m => -m.elements[13]));
  const pitch = clamp(length / 10, .027, .035), nodes = [], slots = new Map(), p = new Vector3();
  // End exactly on a grid plane. At the top every corner follows the
  // skull, so the last tetrahedra and the rigid crown meet continuously.
  const ceiling = Math.ceil(height / pitch) * pitch + pitch;
  const base = skeleton.bones.length;
  for (const { mesh, geometry } of bound) {
    const { position, skinIndex, skinWeight } = geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      if (geometry.userData.guide.index[i] < 0) continue;
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      if (p.y >= ceiling) {
        skinIndex.setXYZW(i, head.slot, 0, 0, 0);
        skinWeight.setXYZW(i, 1, 0, 0, 0);
        continue;
      }
      const xyz = p.toArray().map(v => v / pitch);
      const cell = xyz.map(Math.floor), f = xyz.map((v, k) => v - cell[k]);
      const order = [0, 1, 2].sort((a, b) => f[b] - f[a]);
      let last = 1;
      const ids = [], shares = [];
      for (let j = 0; j < 4; j++) {
        const next = j < 3 ? f[order[j]] : 0, w = last - next;
        // A vertex exactly on a cell face has at least one unused
        // corner. Do not connect an unweighted node to its neighbours.
        if (!w) {
          ids.push(0);
          shares.push(0);
          if (j < 3) cell[order[j]]++;
          continue;
        }
        const key = cell.join(',');
        let node = slots.get(key);
        if (!node) {
          const id = base + nodes.length;
          const bone = new Bone(), origin = new Vector3(...cell).multiplyScalar(pitch);
          node = { id, origin, bone, weights: new Map() };
          slots.set(key, node);
          nodes.push(node);
          skeleton.bones.push(bone);
          skeleton.boneInverses.push(new Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z));
        }
        ids.push(node.id);
        shares.push(w);
        for (let k = 0; k < 4; k++) {
          const id = skinIndex.getComponent(i, k), weight = w * skinWeight.getComponent(i, k);
          if (weight) node.weights.set(id, (node.weights.get(id) ?? 0) + weight);
        }
        last = next;
        if (j < 3) cell[order[j]]++;
      }
      skinIndex.setXYZW(i, ...ids);
      skinWeight.setXYZW(i, ...shares);
    }
  }
  skeleton.init();
  const points = new Float64Array(3 * (nodes.length + 1)), free = new Uint8Array(nodes.length + 1).fill(1);
  const sides = Uint16Array.from([0, ...nodes.map(node => hull.face(node.origin))]);
  const edges = [], columns = [];
  for (const [i, node] of nodes.entries()) {
    const cell = node.origin.toArray().map(x => Math.round(x / pitch));
    cell[1]--;
    const below = slots.get(cell.join(','));
    cell[1] += 2;
    const above = slots.get(cell.join(','));
    cell[1]--;
    if (below && above) columns.push(3 * (below.id - base + 1), 3 * (i + 1), 3 * (above.id - base + 1));
    for (let k = 0; k < 3; k++) {
      cell[k]++;
      const next = slots.get(cell.join(','));
      cell[k]--;
      if (next) edges.push(3 * (i + 1), 3 * (next.id - base + 1));
    }
  }
  const vertical = Int32Array.from(columns), lines = Int32Array.from(edges), dirty = new Uint8Array(free.length);
  const moved = new Uint8Array(points.length);
  // Preweight the homogeneous rest coordinates once. The live pass
  // only has to apply the guide matrices to a packed list of points.
  const source = [], bind = [], ends = [], anchors = [];
  for (const node of nodes) {
    const total = [...node.weights.values()].reduce((a, b) => a + b, 0);
    const hold = ramp(node.origin.y, ceiling - 3 * pitch, ceiling - 1e-8);
    if (hold) {
      source.push(head.bone.matrixWorld.elements);
      p.copy(node.origin).applyMatrix4(head.inverse).multiplyScalar(hold);
      bind.push(p.x, p.y, p.z, hold);
    }
    if (hold === 1) {
      const i = node.id - base + 1;
      free[i] = 0;
      anchors.push(3 * i);
    }
    if (hold < 1) for (const [i, weight] of node.weights) {
      const w = (1 - hold) * weight / total;
      source.push(bones[i].matrixWorld.elements);
      p.copy(node.origin).applyMatrix4(inverses[i]).multiplyScalar(w);
      bind.push(p.x, p.y, p.z, w);
    }
    ends.push(source.length);
    node.weights.clear();
  }
  const local = Float64Array.from(bind);
  // Carry contact along a curved fold instead of switching from one
  // face to the other as soon as the nearest face changes. The offset
  // is relative to the moving guide, so translations have no inertia.
  const raw = points.slice(), offset = points.slice();
  return (scale, resolve, axes, dt, posedSide) => {
    const memory = dt > 0 && !hull.cut ? Math.exp(-dt / .055) : 0;
    for (let i = 0, j = 0; i < nodes.length; i++) {
      let x = 0, y = 0, z = 0;
      for (; j < ends[i]; j++) {
        const e = source[j], b = 4 * j, u = local[b], v = local[b + 1], w = local[b + 2], t = local[b + 3];
        x += e[0] * u + e[4] * v + e[8] * w + e[12] * t;
        y += e[1] * u + e[5] * v + e[9] * w + e[13] * t;
        z += e[2] * u + e[6] * v + e[10] * w + e[14] * t;
      }
      const a = 3 * (i + 1);
      points[a] = x; points[a + 1] = y; points[a + 2] = z;
    }
    // A single row can sit on the fold between two guides. Smooth
    // curvature along each hanging column before projecting onto cloth.
    // The second difference vanishes under any rigid transformation.
    if (resolve) for (let k = 0; k < vertical.length; k += 3) {
      const a = vertical[k], b = vertical[k + 1], c = vertical[k + 2];
      for (let j = 0; j < 3; j++) points[b + j] += .32 * (points[a + j] + points[c + j] - 2 * points[b + j]);
    }
    raw.set(points);
    if (memory) for (let a = 3; a < points.length; a++) points[a] += memory * offset[a];
    if (resolve) {
      hull.sleeves(points, axes, scale);
      hull.project(points, free, scale, false, .016, memory || posedSide ? null : sides);
      // A stretched cell can span opposite faces of a fold. Restore
      // cohesion between the neighbouring corners and refit the surface.
      const max = pitch * scale * 1.06;
      moved.fill(0);
      for (let round = 0; round < 5; round++) {
        let changed = false;
        dirty.fill(0);
        for (let j = 0; j < lines.length; j += 2) {
          const a = lines[j], b = lines[j + 1];
          // Revisit an edge only if a corner moved during this pass or
          // the previous one, including corners refitted to the cloth.
          if (moved[a] < round && moved[b] < round) continue;
          const x = points[b] - points[a], y = points[b + 1] - points[a + 1], z = points[b + 2] - points[a + 2];
          const d2 = x * x + y * y + z * z;
          if (d2 < max * max) continue;
          const amount = .5 * (1 - max / Math.sqrt(d2));
          points[a] += amount * x; points[a + 1] += amount * y; points[a + 2] += amount * z;
          points[b] -= amount * x; points[b + 1] -= amount * y; points[b + 2] -= amount * z;
          moved[a] = moved[b] = round + 1;
          dirty[a / 3] = dirty[b / 3] = 1;
          changed = true;
        }
        for (const a of anchors) {
          points[a] = raw[a]; points[a + 1] = raw[a + 1]; points[a + 2] = raw[a + 2];
          if (!round) moved[a] = 1;
          dirty[a / 3] = 0;
        }
        if (!changed) break;
        hull.project(points, dirty, scale, false, .016);
      }
    }
    for (let a = 3; a < points.length; a++) offset[a] = points[a] - raw[a];
    // Use one basis throughout a cell so the weighted offsets from its
    // corners cancel exactly. Independently rotating the corners would
    // bend even a planar patch back through the garment.
    for (let i = 0; i < nodes.length; i++) {
      nodes[i].bone.matrixWorld.copy(hull.frame).setPosition(p.fromArray(points, 3 * (i + 1)));
    }
  };
}

const idle = Object.freeze({ particles: 0, chains: 0, colliders: [], solver: null, step() {}, reset() {}, settle() {}, dispose() {} });

// Hair physics for an assembled figure. Takes over the free lengths of the
// hairstyle on both levels of detail until dispose() hands them back to the
// figure's skeleton. Call step(dt) after posing, once per frame.
export function createHairPhysics(figure, {
  gravity, stiffness = 1, damping = 1, bend = 1, anchor, reach, structure, particles = 144, colliders = extractHairColliders(figure),
  substep, maxSubsteps,
} = {}) {
  const meshes = [...new Set(figure.lod.flat())].filter(mesh =>
    mesh.isSkinnedMesh && mesh.userData.hair?.guides?.length && mesh.geometry.userData.guide);
  if (!meshes.length) return idle;
  const profile = HAIR_STRUCTURES[structure ?? meshes[0].userData.hair.structure] ?? HAIR_STRUCTURES.straight;
  if (structure && !Object.hasOwn(HAIR_STRUCTURES, structure)) throw RangeError('Unknown hair structure ' + structure);
  if (!(finite(particles) >= 8)) throw RangeError('Expected at least 8 particles');

  // Both levels of detail move on the chains of the finer one.
  const sets = [...new Set(meshes.map(mesh => mesh.userData.hair.guides))], [primary] = sets;
  const count = Math.min(primary.length, Math.floor(particles / 6));
  const links = clamp(Math.floor(particles / count), 4, primary[0].length);
  const picked = spread(primary, count);
  const rests = picked.map(g => Array.from({ length: links }, (_, j) => sample(primary[g], j / (links - 1))));
  const line = Float64Array.from(rests.flat(2)), near = Math.max(0, finite(reach ?? profile.reach));
  const owners = new Map(sets.map(set => [set, set.map((guide, g) => {
    if (set === primary && picked.includes(g)) return picked.indexOf(g);
    return picked.reduce((best, p, c) => gap(guide, primary[p]) < gap(guide, primary[picked[best]]) ? c : best, 0);
  })]));

  // Rebind every vertex that follows a guide to the two nearest chain bones.
  // Note which joints the styled skin blends there, and how thick the lock is.
  const { skeleton } = figure, frames = new Map();
  const frame = index => {
    if (!frames.has(index)) {
      frames.set(index, { slot: count * links + frames.size, bone: skeleton.bones[index], inverse: skeleton.boneInverses[index].clone(),
        skin: new Matrix4(), turn: new Quaternion() });
    }
    return frames.get(index);
  };
  const tally = rests.map(() => Array.from({ length: links }, () => ({ shares: new Map(), spread: 0, n: 0 })));
  const p = new Vector3(), bound = [];
  for (const mesh of meshes) {
    const source = mesh.geometry, { index, along } = source.userData.guide, owner = owners.get(mesh.userData.hair.guides);
    const { position, skinIndex, skinWeight } = source.attributes;
    const ids = new Uint16Array(4 * position.count), weights = new Float32Array(4 * position.count);
    for (let i = 0; i < position.count; i++) {
      const g = index[i];
      if (g < 0) {
        for (let k = 0; k < 4; k++) {
          const w = skinWeight.getComponent(i, k);
          if (!w) continue;
          ids[4 * i + k] = frame(skinIndex.getComponent(i, k)).slot;
          weights[4 * i + k] = w;
        }
        continue;
      }
      const c = owner[g], x = clamp(along[i], 0, 1) * (links - 1), j = Math.min(links - 2, Math.floor(x)), f = x - j;
      // Share the vertex between the two chains that pass nearest at its
      // height. The second fades out before a third comes as close, so the
      // weights change smoothly from lock to lock.
      p.fromBufferAttribute(position, i).applyMatrix4(mesh.bindMatrix);
      let c1 = c, c2 = c, d1 = Infinity, d2 = Infinity, d3 = Infinity;
      for (let k = 0; near && k < count; k++) {
        const a = 3 * (k * links + j);
        const d = Math.hypot(line[a] + f * (line[a + 3] - line[a]) - p.x, line[a + 1] + f * (line[a + 4] - line[a + 1]) - p.y,
          line[a + 2] + f * (line[a + 5] - line[a + 2]) - p.z);
        if (d < d1) [c2, d3, d2, c1, d1] = [c1, d2, d1, k, d];
        else if (d < d2) [d3, c2, d2] = [d2, k, d];
        else if (d < d3) d3 = d;
      }
      const edge = Math.min(d3, near), share = d2 < edge ? Math.min(1, 2 - 2 * d2 / edge) * d1 / (d1 + d2) : 0;
      ids.set([c1 * links + j, c1 * links + j + 1, c2 * links + j, c2 * links + j + 1], 4 * i);
      weights.set([(1 - share) * (1 - f), (1 - share) * f, share * (1 - f), share * f], 4 * i);
      // Fine temple wisps ride the lock but contribute negligible mass.
      // Their higher sampling density must not change its radius or drag.
      if (mesh.userData.temples?.some(([start, end]) => i >= start && i < end)) continue;
      const entry = tally[c][Math.round(x)];
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k), id = skinIndex.getComponent(i, k);
        if (w) entry.shares.set(id, (entry.shares.get(id) ?? 0) + w);
      }
      if (primary[picked[c]] !== mesh.userData.hair.guides[g]) continue;
      entry.spread += toSegment(p.toArray(), rests[c][j], rests[c][j + 1]) ** 2;
      entry.n++;
    }
    const geometry = new BufferGeometry();
    geometry.name = source.name;
    geometry.userData = source.userData;
    geometry.index = source.index;
    geometry.groups = source.groups.map(group => ({ ...group }));
    geometry.drawRange = { ...source.drawRange };
    geometry.attributes = { ...source.attributes, skinIndex: new Uint16BufferAttribute(ids, 4), skinWeight: new Float32BufferAttribute(weights, 4) };
    geometry.morphAttributes = source.morphAttributes;
    geometry.morphTargetsRelative = source.morphTargetsRelative;
    bound.push({ mesh, source, geometry });
  }

  // Hair lying on the scalp stays put. It frees up where the styled shape
  // leaves the head.
  // Worn things, such as a headband, are not the scalp.
  const scalp = colliders.filter(collider => collider.bone === 'head' && collider.name !== 'jaw' && !collider.kind);
  // Loose lengths supported on clothing follow the shoulder as the head
  // turns. A free swinging tail or braid still pivots around its tie.
  const draped = profile === HAIR_STRUCTURES.straight && colliders.some(c => c.wrap);
  const head = skeleton.bones.indexOf(figure.bones.head), held = clamp(finite(anchor ?? (draped ? .8 : profile.anchor)), 0, 1);
  const blends = [], chains = rests.map((points, c) => {
    let freedom = 0;
    const filled = j => tally[c].reduce((best, entry, k) =>
      entry.shares.size && (best < 0 || Math.abs(k - j) < Math.abs(best - j)) ? k : best, -1);
    const mobility = points.map((point, j) => {
      const source = tally[c][filled(j)]?.shares ?? new Map([[head, 1]]);
      const total = [...source.values()].reduce((sum, w) => sum + w, 0);
      // The head takes over what the other joints let go of.
      const shares = new Map([[head, 1 - held], ...[...source].map(([index, w]) => [index, held * w / total])]);
      shares.set(head, 1 - held + held * (source.get(head) ?? 0) / total);
      blends.push([...shares].filter(([, w]) => w > 0).map(([index, w]) => [frame(index), w]));
      const clearance = Math.min(...scalp.map(({ a, b, radius }) => toSegment(point, a, b) - radius));
      freedom = Math.max(freedom, scalp.length ? ramp(clearance, .012, .04) : 1);
      return j ? freedom : 0;
    });
    const radius = tally[c].map(({ spread: sum, n }) => n ? Math.min(.04, Math.sqrt(sum / n)) : 0);
    // A lock styled deep inside the body runs through it. Holding it out
    // would stretch the lock, so the body lets it pass. Worn things already
    // give way to the styled shape on their own.
    const body = colliders.filter(({ bone, kind }) => bone !== 'head' && !kind);
    const through = body.some(({ a, b = a, radius: r }) =>
      points.some((point, j) => mobility[j] > 1e-3 && toSegment(point, a, b) < r - .012)) ? body : [];
    return { points, mobility, radius, through, stiffness: profile.stiffness * finite(stiffness), shape: profile.shape * stiffness,
      bend: profile.bend * finite(bend), damping: profile.damping * finite(damping) };
  });
  const carriers = colliders.map(collider => {
    const { bone, a, b = a } = collider;
    if (!figure.bones[bone]) throw RangeError('Unknown collider joint ' + bone);
    return { bone: figure.bones[bone], inverse: skeleton.boneInverses[skeleton.bones.indexOf(figure.bones[bone])],
      a: new Vector3(...a), b: new Vector3(...b), refit: packRefits.get(collider) };
  });
  const drapeFrame = new Matrix4(), spine = figure.bones.spine_03, inverseSpine = skeleton.boneInverses[skeleton.bones.indexOf(spine)];
  const solver = createChainSolver(chains, { drapeFrame, colliders, ...(gravity && { gravity }), ...(substep && { substep }), ...(maxSubsteps && { maxSubsteps }) });

  const bones = rests.flat().map(() => new Bone());
  const inverses = rests.flat().map(([x, y, z]) => new Matrix4().makeTranslation(-x, -y, -z));
  const hairSkeleton = new Skeleton([...bones, ...[...frames.values()].map(f => f.bone)], [...inverses, ...[...frames.values()].map(f => f.inverse)]);
  const contact = solver.hull && contactSkin(bound, bones, inverses, hairSkeleton, solver.hull,
    new Vector3().setFromMatrixPosition(bindOf(skeleton, figure.bones.neck_01)).y + .095, frame(head));
  // Binding resets the inverse that a skinned mesh keeps of its own place.
  const bind = (mesh, geometry, bones) => {
    mesh.geometry = geometry;
    mesh.bind(bones, mesh.bindMatrix);
    mesh.updateMatrixWorld(true);
  };
  for (const { mesh, geometry } of bound) bind(mesh, geometry, hairSkeleton);

  const q = new Quaternion(), size = new Vector3(), matrix = new Matrix4(), flat = rests.flat();
  // Only the joints carrying hair or colliders feed the solver. Visit
  // each ancestor once, in parent-first order, even after a root move.
  const joints = new Set();
  function include(bone) {
    if (!bone || bone === figure.root || joints.has(bone)) return;
    include(bone.parent);
    joints.add(bone);
  }
  include(spine);
  for (const { bone } of frames.values()) include(bone);
  for (const { bone } of carriers) include(bone);
  function pose() {
    figure.root.updateWorldMatrix(true, false);
    for (const joint of joints) joint.updateWorldMatrix(false, false);
    let first;
    for (const f of frames.values()) {
      f.skin.multiplyMatrices(f.bone.matrixWorld, f.inverse).decompose(p, f.turn, size);
      // Keep every joint on one side of the quaternion sphere before blending.
      if (first && first.dot(f.turn) < 0) f.turn.set(-f.turn.x, -f.turn.y, -f.turn.z, -f.turn.w);
      first ??= f.turn;
    }
    drapeFrame.multiplyMatrices(spine.matrixWorld, inverseSpine);
    solver.scale = size.x;
    flat.forEach((point, i) => {
      let x = 0, y = 0, z = 0;
      q.set(0, 0, 0, 0);
      for (const [f, w] of blends[i]) {
        p.fromArray(point).applyMatrix4(f.skin);
        x += w * p.x; y += w * p.y; z += w * p.z;
        q.set(q.x + w * f.turn.x, q.y + w * f.turn.y, q.z + w * f.turn.z, q.w + w * f.turn.w);
      }
      solver.targets[3 * i] = x; solver.targets[3 * i + 1] = y; solver.targets[3 * i + 2] = z;
      q.normalize().toArray(solver.turns, 4 * i);
    });
    carriers.forEach(({ bone, inverse, a, b, refit }, k) => {
      matrix.multiplyMatrices(bone.matrixWorld, inverse);
      if (refit) matrix.multiply(refit());
      p.copy(a).applyMatrix4(matrix).toArray(solver.capsules, 6 * k);
      p.copy(b).applyMatrix4(matrix).toArray(solver.capsules, 6 * k + 3);
    });
  }
  function write(resolve, dt, posedSide = false) {
    size.setScalar(solver.scale);
    bones.forEach((bone, i) => bone.matrixWorld.compose(p.fromArray(solver.positions, 3 * i), q.fromArray(solver.rotations, 4 * i), size));
    contact?.(solver.scale, resolve, solver.capsules, dt, posedSide);
  }
  let live = true;
  const run = action => (...args) => {
    if (!live) return;
    pose();
    if (action(...args) === false) return;
    const resolve = action !== solver.reset && !(action === solver.settle && args[0] === 0);
    write(resolve, action === solver.step ? args[0] : 0);
  };
  const physics = {
    particles: solver.count, chains: count, colliders, solver,
    step: run(solver.step), reset: run(solver.reset), settle: run(solver.settle),
    dispose() {
      if (!live) return;
      live = false;
      for (const { mesh, source, geometry } of bound) {
        if (mesh.geometry === geometry) bind(mesh, source, skeleton);
        // The shared buffers belong to the style.
        geometry.index = null;
        geometry.attributes = { skinIndex: geometry.attributes.skinIndex, skinWeight: geometry.attributes.skinWeight };
        geometry.morphAttributes = {};
        geometry.dispose();
      }
      hairSkeleton.dispose();
    },
  };
  // Fit the worn contact before the renderer draws a frame. The first
  // timed step starts from the attached geometry.
  pose();
  solver.reset();
  const pack = colliders.some(collider => collider.kind === 'pack');
  // Fit the guides over the canvas before projecting the hair skin
  // from their current side of the pack.
  if (pack) solver.step(0);
  write(true, 0, pack);
  return physics;
}
