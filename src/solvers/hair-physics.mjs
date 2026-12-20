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

// Chains of particles that follow moving rest targets. Each chain is
//   { points, mobility, stiffness, shape, bend, damping, radius, through }
// with rest `points` as [x, y, z] in metres. `mobility` (0 to 1 per point,
// first point pinned) marks how free each point is and `radius` is its
// thickness against the colliders, capsules { a, b, radius } in the same rest
// space. `through` lists the colliders the chain ignores. Before every step the caller writes the pose into `targets`, `turns`
// (the rotation of the rest shape at each point, xyzw) and `capsules` (ax, ay,
// az, bx, by, bz per collider), then reads `positions` and `rotations`. `free`
// flags the points that move. A step runs in equal substeps no longer than
// `substep`, so the same sequence of steps always gives the same motion.
export function createChainSolver(chains, {
  gravity = [0, -9.81, 0], colliders = [], substep = 1 / 120, maxSubsteps = 8, friction = .1, maxSpeed = 12,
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
          const limit = Math.min(finite(collider.radius) + size, toSegment(p, collider.a, collider.b ?? collider.a) - 5e-4);
          if (limit > 1e-3 && !through?.includes(collider)) {
            pairCollider.push(k);
            pairLimit.push(limit);
          }
        });
      }
      pairStart[i + 1] = pairCollider.length;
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
  const solver = { count: n, offsets, free, targets, turns, capsules, positions, rotations, scale: 1, step, reset, settle };

  // Keep each segment at its styled angle to the one above, so a lock holds
  // its curve while it swings.
  function shape() {
    for (let i = 0; i < n; i++) {
      if (!curl[i]) continue;
      const a = 3 * i, b = a - 3, c = a - 6, ux = aim[b], uy = aim[b + 1], uz = aim[b + 2];
      const wx = pos[b] - pos[c], wy = pos[b + 1] - pos[c + 1], wz = pos[b + 2] - pos[c + 2];
      const scale = Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz);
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
  function lengths(strict) {
    const s = solver.scale;
    for (let i = 0; i < n; i++) {
      const wa = strict ? 0 : free[i - 1], w = wa + free[i];
      if (!free[i]) continue;
      const a = 3 * i, x = pos[a] - pos[a - 3], y = pos[a + 1] - pos[a - 2], z = pos[a + 2] - pos[a - 1];
      const d = Math.hypot(x, y, z);
      if (d < 1e-9) continue;
      const c = (d - rest[i] * s) / (d * w), ca = c * wa;
      pos[a - 3] += x * ca; pos[a - 2] += y * ca; pos[a - 1] += z * ca;
      pos[a] -= x * c; pos[a + 1] -= y * c; pos[a + 2] -= z * c;
    }
  }

  // Inelastic contact. Friction acts on the motion relative to the surface.
  // Returns the deepest push.
  function collide() {
    const s = solver.scale, grip = 1 - friction;
    let deepest = 0;
    for (let i = 0; i < n; i++) {
      for (let q = pairStart[i]; q < pairStart[i + 1]; q++) {
        const k = 6 * pairCollider[q], r = pairLimit[q] * s, a = 3 * i;
        const ux = now[k + 3] - now[k], uy = now[k + 4] - now[k + 1], uz = now[k + 5] - now[k + 2];
        let x = pos[a] - now[k], y = pos[a + 1] - now[k + 1], z = pos[a + 2] - now[k + 2];
        const len = ux * ux + uy * uy + uz * uz;
        const along = x * ux + y * uy + z * uz, t = along <= 0 ? 0 : along >= len ? 1 : along / len;
        x -= ux * t; y -= uy * t; z -= uz * t;
        const d2 = x * x + y * y + z * z;
        if (d2 >= r * r || d2 < 1e-18) continue;
        const d = Math.sqrt(d2), push = r - d;
        deepest = Math.max(deepest, push);
        x /= d; y /= d; z /= d;
        pos[a] += x * push; pos[a + 1] += y * push; pos[a + 2] += z * push;
        const cx = moved[k] + (moved[k + 3] - moved[k]) * t, cy = moved[k + 1] + (moved[k + 4] - moved[k + 1]) * t;
        const cz = moved[k + 2] + (moved[k + 5] - moved[k + 2]) * t;
        const vx = pos[a] - prev[a] - cx, vy = pos[a + 1] - prev[a + 1] - cy, vz = pos[a + 2] - prev[a + 2] - cz;
        const away = vx * x + vy * y + vz * z, out = Math.max(away, 0) - away * grip;
        prev[a] = pos[a] - cx - vx * grip - x * out;
        prev[a + 1] = pos[a + 1] - cy - vy * grip - y * out;
        prev[a + 2] = pos[a + 2] - cz - vz * grip - z * out;
      }
    }
    return deepest;
  }

  // Advance the targets and colliders by fraction `f` of what is left of
  // their motion, then the particles by one fixed substep.
  function advance(f, calm) {
    const s = solver.scale;
    for (let k = 0; k < 6 * m; k++) {
      moved[k] = (capsules[k] - now[k]) * f;
      now[k] += moved[k];
    }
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
      const c = rest[i] * s / (Math.hypot(x, y, z) || 1);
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
  }
  // Lengths and contacts disturb each other. Alternate until a contact moves
  // a point by less than a fifth of a millimetre.
  function fit(rounds = 6) {
    const slack = 2e-4 * solver.scale;
    lengths();
    collide();
    for (let k = 0; k < rounds; k++) {
      lengths(true);
      if (collide() < slack && k) break;
    }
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
      const d = Math.hypot(dx, dy, dz), w = d > 1e-9 ? 1 + (ux * dx + uy * dy + uz * dz) / d : 2;
      if (w < 1e-6 || d <= 1e-9) {
        rotations.set([qx, qy, qz, qw], b);
        continue;
      }
      dx /= d; dy /= d; dz /= d;
      const sx = uy * dz - uz * dy, sy = uz * dx - ux * dz, sz = ux * dy - uy * dx;
      const norm = 1 / Math.hypot(sx, sy, sz, w), ax = sx * norm, ay = sy * norm, az = sz * norm, aw = w * norm;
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
    if (cut) now.set(capsules);
    was.set(turns);
    weigh();
    if (count) tune(time / count);
    for (let k = 0; k < count; k++) advance(1 / (count - k));
    // With no time to move in, only fit the carried hair to its new place.
    if (!count) {
      now.set(capsules);
      moved.fill(0);
      positions.set(pos);
      fit(16);
      for (let a = 0; a < 3 * n; a++) prev[a] += pos[a] - positions[a];
    }
    report();
  }

  function reset() {
    pos.set(targets);
    prev.set(targets);
    from.set(targets);
    was.set(turns);
    now.set(capsules);
    moved.fill(0);
    report();
  }

  // The resting shape for the current pose, whatever came before.
  function settle(seconds = 1.5) {
    if (finite(seconds) < 0) throw RangeError('Expected nonnegative seconds');
    reset();
    weigh();
    tune(h);
    for (let k = Math.round(seconds / h); k > 0; k--) advance(1, true);
    prev.set(pos);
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
// radius } in metres, each riding on one joint.
export function extractHairColliders(figure, meshes) {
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
  const scalp = colliders.filter(collider => collider.bone === 'head' && collider.name !== 'jaw');
  const head = skeleton.bones.indexOf(figure.bones.head), held = clamp(finite(anchor ?? profile.anchor), 0, 1);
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
    // would stretch the lock, so the body lets it pass.
    const body = colliders.filter(({ bone }) => bone !== 'head');
    const through = body.some(({ a, b = a, radius: r }) =>
      points.some((point, j) => mobility[j] > 1e-3 && toSegment(point, a, b) < r - .015)) ? body : [];
    return { points, mobility, radius, through, stiffness: profile.stiffness * finite(stiffness), shape: profile.shape * stiffness,
      bend: profile.bend * finite(bend), damping: profile.damping * finite(damping) };
  });
  const carriers = colliders.map(({ bone, a, b = a }) => {
    if (!figure.bones[bone]) throw RangeError('Unknown collider joint ' + bone);
    return { bone: figure.bones[bone], inverse: skeleton.boneInverses[skeleton.bones.indexOf(figure.bones[bone])], a: new Vector3(...a), b: new Vector3(...b) };
  });
  const solver = createChainSolver(chains, { colliders, ...(gravity && { gravity }), ...(substep && { substep }), ...(maxSubsteps && { maxSubsteps }) });

  const bones = rests.flat().map(() => new Bone());
  const inverses = rests.flat().map(([x, y, z]) => new Matrix4().makeTranslation(-x, -y, -z));
  const hairSkeleton = new Skeleton([...bones, ...[...frames.values()].map(f => f.bone)], [...inverses, ...[...frames.values()].map(f => f.inverse)]);
  // Binding resets the inverse that a skinned mesh keeps of its own place.
  const bind = (mesh, geometry, bones) => {
    mesh.geometry = geometry;
    mesh.bind(bones, mesh.bindMatrix);
    mesh.updateMatrixWorld(true);
  };
  for (const { mesh, geometry } of bound) bind(mesh, geometry, hairSkeleton);

  const q = new Quaternion(), size = new Vector3(), matrix = new Matrix4(), flat = rests.flat();
  function pose() {
    figure.root.updateWorldMatrix(true, false);
    figure.root.updateMatrixWorld(true);
    let first;
    for (const f of frames.values()) {
      f.skin.multiplyMatrices(f.bone.matrixWorld, f.inverse).decompose(p, f.turn, size);
      // Keep every joint on one side of the quaternion sphere before blending.
      if (first && first.dot(f.turn) < 0) f.turn.set(-f.turn.x, -f.turn.y, -f.turn.z, -f.turn.w);
      first ??= f.turn;
    }
    solver.scale = size.x;
    flat.forEach((point, i) => {
      let x = 0, y = 0, z = 0;
      q.set(0, 0, 0, 0);
      for (const [f, w] of blends[i]) {
        p.fromArray(point).applyMatrix4(f.skin);
        x += w * p.x; y += w * p.y; z += w * p.z;
        q.set(q.x + w * f.turn.x, q.y + w * f.turn.y, q.z + w * f.turn.z, q.w + w * f.turn.w);
      }
      solver.targets.set([x, y, z], 3 * i);
      q.normalize().toArray(solver.turns, 4 * i);
    });
    carriers.forEach(({ bone, inverse, a, b }, k) => {
      matrix.multiplyMatrices(bone.matrixWorld, inverse);
      p.copy(a).applyMatrix4(matrix).toArray(solver.capsules, 6 * k);
      p.copy(b).applyMatrix4(matrix).toArray(solver.capsules, 6 * k + 3);
    });
  }
  function write() {
    size.setScalar(solver.scale);
    bones.forEach((bone, i) => bone.matrixWorld.compose(p.fromArray(solver.positions, 3 * i), q.fromArray(solver.rotations, 4 * i), size));
  }
  let live = true;
  const run = action => (...args) => {
    if (!live) return;
    pose();
    action(...args);
    write();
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
  physics.reset();
  return physics;
}
