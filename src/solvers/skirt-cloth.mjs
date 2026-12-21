// A skirt as a tube of cloth hung from the hip. Knees, calves and shoes
// push it out, its own weight pulls it down, and the yarns keep its length.
//
// Each solve starts from the skirt as it hangs and bends the legs from
// there in a fixed number of steps. The drape depends on the pose alone.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, atan2, floor, cos, exp, max, min, sin, sqrt } = Math;

// One limb, measured on the wearer. The radius varies along the axis and
// around it, so a calf has its belly behind and a thigh its muscle ahead.
const stations = 12, sectors = 16;
// An angle in sectors, from the ratio of the sides alone.
const sector = (u, v) => sectors / 4 * (v < 0 ? 3 - u / (abs(u) - v) : 1 + u / (abs(u) + v + 1e-12));
export function limb(points, a, b, reach) {
  const axis = b.clone().sub(a), length = axis.length();
  axis.divideScalar(length);
  const front = new Vector3(0, 0, 1).addScaledVector(axis, -axis.z).normalize();
  const side = new Vector3().crossVectors(axis, front);
  const radius = new Float32Array((stations + 1) * sectors), p = new Vector3();
  for (let i = 0; i < points.length; i += 3) {
    p.fromArray(points, i).sub(a);
    const t = p.dot(axis) / length * stations;
    if (t < -1 || t > stations + 1) continue;
    const u = p.dot(side), v = p.dot(front), r = sqrt(u * u + v * v);
    if (r > reach) continue;
    const s = sector(u, v), j = clamp(floor(t + .5), 0, stations);
    for (const k of [floor(s), floor(s) + 1]) {
      const at = j * sectors + k % sectors;
      radius[at] = max(radius[at], r);
    }
  }
  // Fill the gaps in a sparse mesh, then ease the steps between samples.
  for (let pass = 0; pass < 3; pass++) {
    const old = radius.slice();
    for (let j = 0; j <= stations; j++) for (let k = 0; k < sectors; k++) {
      const at = j * sectors + k, l = j * sectors + (k + 1) % sectors, r = j * sectors + (k + sectors - 1) % sectors;
      const up = max(0, j - 1) * sectors + k, down = min(stations, j + 1) * sectors + k;
      const mean = (old[l] + old[r] + old[up] + old[down]) / 4;
      radius[at] = old[at] ? max(old[at], mean - .008) : max(old[l], old[r], old[up], old[down]);
    }
  }
  // Signed distance, outward normal and distance to the axis, with a rounded cap at both ends.
  const [ax, ay, az] = axis, [sx, sy, sz] = side, [fx, fy, fz] = front, { x: ox, y: oy, z: oz } = a;
  return (x, y, z, n) => {
    x -= ox; y -= oy; z -= oz;
    const along = x * ax + y * ay + z * az, t = along < 0 ? 0 : along > length ? length : along;
    x -= t * ax; y -= t * ay; z -= t * az;
    const d = sqrt(x * x + y * y + z * z) + 1e-9;
    n[0] = x / d; n[1] = y / d; n[2] = z / d; n[3] = d;
    if (d > reach + .05) return d - reach;
    const s = sector(x * sx + y * sy + z * sz, x * fx + y * fy + z * fz);
    const h = t / length * stations, j = min(stations - 1, floor(h)), k = floor(s);
    const i = j * sectors + k % sectors, l = j * sectors + (k + 1) % sectors, u = s - k, v = h - j;
    return d - (radius[i] * (1 - u) + radius[l] * u) * (1 - v)
      - (radius[i + sectors] * (1 - u) + radius[l + sectors] * u) * v;
  };
}

// Joint chain of one leg in the frame of the pelvis. Rotations are taken
// from the bind pose, where the limbs were measured. The skirt is drafted
// around legs that hang straight down, so the bend starts there.
export function legChain(figure, hand, shapes) {
  const names = ['thigh_', 'calf_', 'foot_'], bones = names.map(n => figure.bones[n + hand]);
  const inverses = bones.map(b => figure.skeleton.boneInverses[figure.skeleton.bones.indexOf(b)]);
  const start = inverses.map(m => new Vector3().setFromMatrixPosition(m.clone().invert()));
  const m = new Matrix4(), p = new Vector3(), s = new Vector3(), q = new Quaternion();
  const down = new Vector3(0, -1, 0);
  const plumb = [0, 1].map(i => new Quaternion().setFromUnitVectors(start[i + 1].clone().sub(start[i]).normalize(), down));
  const drafted = [plumb[0], plumb[0].clone().conjugate().multiply(plumb[1]), new Quaternion()];
  const goal = names.map(() => new Quaternion()), local = drafted.map(q => q.clone());
  const turn = names.map(() => new Quaternion());
  const matrix = new Matrix4(), frames = [];
  const last = names.map(() => new Quaternion()), was = start.map(v => v.clone()), step = new Vector3();
  const joints = start.map(v => v.clone()), n = [0, 0, 0, 0], side = [0, 0, 0];
  return {
    joints, goal,
    read(toPattern) {
      for (let i = 0; i < 3; i++) {
        m.multiplyMatrices(toPattern, bones[i].matrixWorld).multiply(inverses[i]).decompose(p, goal[i], s);
        local[i].copy(goal[i]);
        if (i) local[i].premultiply(q.copy(goal[i - 1]).invert());
      }
    },
    // Bend all three joints by the same share of the way to the pose.
    bend(t) {
      for (let i = 0; i < 3; i++) {
        last[i].copy(turn[i]);
        was[i].copy(joints[i]);
        turn[i].slerpQuaternions(drafted[i], local[i], t);
        if (i) {
          turn[i].premultiply(turn[i - 1]);
          joints[i].copy(start[i]).sub(start[i - 1]).applyQuaternion(turn[i - 1]).add(joints[i - 1]);
        }
        frames[i] = matrix.makeRotationFromQuaternion(turn[i]).elements.slice();
        last[i].conjugate().premultiply(turn[i]);
      }
    },
    // A limb takes along the cloth on the side it moves towards, and in a
    // lap the cloth behind it as well. (x, z) is the outward normal of the
    // draft, shin the share below the knee.
    carry(at, k, share, shin, x, z, lap) {
      step.set(0, 0, 0);
      for (let i = 0; i < 2; i++) {
        const w = i ? shin : 1 - shin;
        if (w) step.addScaledVector(p.fromArray(at, k).sub(was[i]).applyQuaternion(last[i]).add(joints[i]), w);
      }
      step.sub(p.fromArray(at, k));
      const far = step.length();
      if (far < 1e-7) return;
      p.set(x, 0, z).applyQuaternion(q.copy(plumb[0]).conjugate()).applyQuaternion(turn[shin > .5 ? 1 : 0]);
      share *= max(lap, smoothstep(p.dot(step) / far, -.2, .6));
      at[k] += share * step.x; at[k + 1] += share * step.y; at[k + 2] += share * step.z;
    },
    // Distance to one limb. Leaves its normal in out. The side of the limb
    // on which a knot was last seen is kept in the frame of that limb.
    distance(i, x, y, z, out, sides, k) {
      if (!shapes[i]) return Infinity;
      const e = frames[i];
      if (i < 3) {
        const a = joints[i], b = start[i];
        x -= a.x; y -= a.y; z -= a.z;
        const u = e[0] * x + e[1] * y + e[2] * z + b.x, v = e[4] * x + e[5] * y + e[6] * z + b.y;
        z = e[8] * x + e[9] * y + e[10] * z + b.z; x = u; y = v;
      }
      let d = shapes[i](x, y, z, n);
      if (sides) {
        const u = sides[k], v = sides[k + 1], w = sides[k + 2], facing = n[0] * u + n[1] * v + n[2] * w;
        if (facing < 0) {
          // The cloth was pulled across the axis. Send it back round.
          d += n[3] * (facing - 1);
          n[0] = u; n[1] = v; n[2] = w;
        } else { sides[k] = n[0]; sides[k + 1] = n[1]; sides[k + 2] = n[2]; }
      }
      for (let j = 0; j < 3; j++) out[j] = i < 3 ? e[j] * n[0] + e[4 + j] * n[1] + e[8 + j] * n[2] : n[j];
      return d;
    },
    clearance(x, y, z) {
      return min(...shapes.map((_, i) => this.distance(i, x, y, z, side)));
    },
  };
}

const dt = 1 / 60;

// rest: knots in the pelvis frame, row by row from the pinned hip line.
function tube({ rest, around, rows, density, bend, weft, bias, stretch, grip, margin, brim, spans = [] }, legs) {
  const count = around * (rows + 1), x = Float64Array.from(rest), v = new Float64Array(x.length), old = x.slice();
  const id = (i, j) => (i + around) % around + around * j;
  const length = (a, b) => Math.hypot(rest[3 * a] - rest[3 * b], rest[3 * a + 1] - rest[3 * b + 1], rest[3 * a + 2] - rest[3 * b + 2]);
  const inverse = new Float32Array(count), tether = new Float32Array(count);
  for (let j = 1; j <= rows; j++) for (let i = 0; i < around; i++) {
    const a = id(i, j), h = length(a, id(i, j - 1));
    tether[a] = tether[id(i, j - 1)] + h;
    inverse[a] = 2 / (density * h * (length(a, id(i + 1, j)) + length(a, id(i - 1, j))) * (j === rows ? 1.5 : 1));
  }
  const pairs = [], reach = [], triples = [], curve = [];
  // Yarns resist a pull. Pushed together they mostly buckle into folds
  // finer than this lattice.
  function edge(a, b, compliance, slack, span = length(a, b)) {
    const u = inverse[a], w = inverse[b], s = 1 / (u + w + compliance / (dt * dt));
    pairs.push(3 * a, 3 * b);
    reach.push(span, u * s, w * s, slack);
  }
  function hinge(a, b, c, stiffness) {
    const s = .5 * (length(a, b) + length(b, c)), u = inverse[a], v = inverse[b], w = inverse[c];
    const give = 1 / (u + 4 * v + w + 1 / (stiffness * dt * dt / (s * s) + 1e-12));
    triples.push(3 * a, 3 * b, 3 * c);
    for (let k = 0; k < 3; k++) curve.push(rest[3 * a + k] - 2 * rest[3 * b + k] + rest[3 * c + k]);
    curve.push(u * give, 2 * v * give, w * give);
  }
  for (let i = around; i < count; i++) edge(i - around, i, 0, 1);
  // The weft and the diagonal give a little before they pull.
  const warps = pairs.length;
  for (let j = 1; j <= rows; j++) for (let i = 0; i < around; i++) {
    edge(id(i, j), id(i + 1, j), weft, .15);
    edge(id(i, j - 1), id(i + ((i + j) % 2 ? 1 : -1), j), bias, .5);
    hinge(id(i - 1, j), id(i, j), id(i + 1, j), bend * (j === rows ? 6 : 1));
    if (j < rows) hinge(id(i, j - 1), id(i, j), id(i, j + 1), bend);
  }
  // Long threads pass a pull on across many knots at once.
  for (const span of spans) for (let j = 1; j <= rows; j++) for (let i = 0; i < around; i++) {
    let arc = 0;
    for (let k = 0; k < span; k++) arc += length(id(i + k, j), id(i + k + 1, j));
    edge(id(i, j), id(i + span, j), weft, 0, arc);
  }
  // A fold keeps the bulk of a roll of cloth.
  const rolls = pairs.length;
  for (let j = 0; j <= rows; j++) for (let i = 0; i < around; i++) {
    if (j) edge(id(i - 1, j), id(i + 1, j), 0, 1, .55 * length(id(i - 1, j), id(i + 1, j)));
    if (j + 1 < rows) edge(id(i, j), id(i, j + 2), 0, 1, .62 * length(id(i, j), id(i, j + 2)));
  }
  const A = Uint16Array.from(pairs), E = Float64Array.from(reach);
  const T = Uint16Array.from(triples), C = Float64Array.from(curve);
  // A knot resting on a limb is backed by it: the cloth beside it has to
  // give way.
  const held = new Float32Array(count).fill(1);
  function constrain() {
    for (let e = 0, c = 0; c < E.length; e += 2, c += 4) {
      const a = A[e], b = A[e + 1];
      const dx = x[a] - x[b], dy = x[a + 1] - x[b + 1], dz = x[a + 2] - x[b + 2];
      let s = E[c] / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9) - 1;
      if (s > 0) s *= E[c + 3];
      else if (e >= rolls) continue;
      else if (e >= warps) s = min(.1 * s, s + stretch);
      const f = held[a / 3], g = held[b / 3], u = s * f * (2 - g) * E[c + 1], w = s * g * (2 - f) * E[c + 2];
      x[a] += u * dx; x[a + 1] += u * dy; x[a + 2] += u * dz;
      x[b] -= w * dx; x[b + 1] -= w * dy; x[b + 2] -= w * dz;
    }
    for (let e = 0, c = 0; e < T.length; e += 3, c += 6) {
      const a = T[e], b = T[e + 1], d = T[e + 2], u = C[c + 3], v = C[c + 4], w = C[c + 5];
      const fx = C[c] - x[a] + 2 * x[b] - x[d], fy = C[c + 1] - x[a + 1] + 2 * x[b + 1] - x[d + 1];
      const fz = C[c + 2] - x[a + 2] + 2 * x[b + 2] - x[d + 2];
      x[a] += u * fx; x[a + 1] += u * fy; x[a + 2] += u * fz;
      x[b] -= v * fx; x[b + 1] -= v * fy; x[b + 2] -= v * fz;
      x[d] += w * fx; x[d + 1] += w * fy; x[d + 2] += w * fz;
    }
  }
  function hang() {
    for (let i = around; i < count; i++) {
      const k = 3 * i, a = 3 * (i % around);
      const dx = x[k] - x[a], dy = x[k + 1] - x[a + 1], dz = x[k + 2] - x[a + 2];
      const s = tether[i] / sqrt(dx * dx + dy * dy + dz * dz);
      if (s < 1) { x[k] = x[a] + s * dx; x[k + 1] = x[a + 1] + s * dy; x[k + 2] = x[a + 2] + s * dz; }
    }
  }
  const n = [0, 0, 0], seat = { gap: Infinity, y: 0, z: 0, up: 0, along: 0, reach: 0, wide: 0 }, clear = new Float32Array(16 * count), sides = new Float32Array(24 * count), between = new Float32Array(24 * count);
  function collide(travel, still, lap) {
    for (let i = around; i < count; i++) {
      const k = 3 * i, gap = margin[i];
      // In a lap the back of the skirt is caught between thighs and seat.
      // What reaches past it falls over its rounded edge.
      const dy = x[k + 1] - seat.y, dz = x[k + 2] - seat.z, along = dy * seat.up + dz * seat.along;
      const over = max(0, abs(x[k]) - seat.wide, along - seat.reach, .06 - along);
      const low = -seat.gap - 1.5 * over - dy * seat.along + dz * seat.up;
      if (low > 0) { x[k + 1] += low * seat.along; x[k + 2] -= low * seat.up; }
      held[i] = 1;
      for (let l = 0; l < 8; l++) {
        // Leave a distant limb alone until the knot could have reached it.
        if ((clear[8 * i + l] -= travel) > 0) continue;
        const d = legs[l >> 2].distance(l & 3, x[k], x[k + 1], x[k + 2], n, sides, 24 * i + 3 * l);
        clear[8 * i + l] = d - gap;
        const push = gap - d;
        if (push <= 0) continue;
        held[i] = .35;
        x[k] += n[0] * push; x[k + 1] += n[1] * push; x[k + 2] += n[2] * push;
        let dx = x[k] - old[k], dy = x[k + 1] - old[k + 1], dz = x[k + 2] - old[k + 2];
        const along = dx * n[0] + dy * n[1] + dz * n[2];
        dx -= along * n[0]; dy -= along * n[1]; dz -= along * n[2];
        const hold = min(1, grip * push / (sqrt(dx * dx + dy * dy + dz * dz) + 1e-9));
        x[k] -= hold * dx; x[k + 1] -= hold * dy; x[k + 2] -= hold * dz;
      }
    }
    // Two knots 5 cm apart leave room for a shin. The middle of the yarn
    // then keeps to their side of the leg as well. In a lap the cloth lies
    // across both.
    for (let i = around; i < count; i++) {
      const a = 3 * i, b = 3 * id(i % around + 1, floor(i / around)), c = 8 * (count + i);
      if ((x[a] - x[b]) ** 2 + (x[a + 1] - x[b + 1]) ** 2 + (x[a + 2] - x[b + 2]) ** 2 < .0025) { clear.fill(0, c, c + 8); continue; }
      const gap = middle[i] - .15 * lap;
      for (let l = 0; l < 8; l++) {
        if ((clear[c + l] -= travel) > 0) continue;
        const u = 8 * a + 3 * l, v = 8 * b + 3 * l;
        if (still) {
          for (let m = 0; m < 3; m++) between[u + m] = sides[u + m] + sides[v + m];
          const s = 1 / (Math.hypot(between[u], between[u + 1], between[u + 2]) + 1e-9);
          for (let m = 0; m < 3; m++) between[u + m] *= s;
        }
        const d = legs[l >> 2].distance(l & 3, (x[a] + x[b]) / 2, (x[a + 1] + x[b + 1]) / 2, (x[a + 2] + x[b + 2]) / 2, n, between, u);
        clear[c + l] = d - gap;
        if (d >= gap) continue;
        for (let m = 0; m < 3; m++) { x[a + m] += n[m] * (gap - d); x[b + m] += n[m] * (gap - d); }
      }
    }
  }
  for (const leg of legs) leg.bend(0);
  const [hip, knee] = legs[0].joints.map(v => v.clone());
  // Round the hips a straight yarn cuts the corner, and has nothing to miss.
  const middle = Float32Array.from({ length: count }, (_, i) =>
    hip.y - rest[3 * i + 1] < .2 ? -Infinity : (margin[i] + margin[id(i % around + 1, floor(i / around))]) / 2);
  const hold = Array.from({ length: count }, (_, i) => {
    const [x, y, z] = rest.subarray(3 * i, 3 * i + 3), a = atan2(x, z - hip.z);
    return { left: smoothstep(x, -.7 * hip.x, .7 * hip.x), low: smoothstep(hip.y - y, -.04, .12), deep: smoothstep(hip.y - y, .05, .28), shin: smoothstep(knee.y - y, -.07, .07), side: sin(a), front: cos(a) };
  });
  // pinned: the hip line in the pose. force: gravity in the same frame.
  // still: the legs have arrived, only the cloth moves.
  function run(steps, passes, pinned, force, under, lap, still) {
    clear.fill(0);
    v.fill(0);
    held.fill(1);
    for (let step = 1; step <= steps; step++) {
      const t = still ? 1 : smoothstep(step / steps, 0, .75);
      if (pinned && still) for (let k = 0; k < 3 * around; k++) x[k] = pinned[k];
      else if (pinned) {
        for (const leg of legs) leg.bend(t);
        for (let i = around; i < count; i++) {
          const { left, low, deep, shin, side, front } = hold[i];
          legs[0].carry(x, 3 * i, low * left, shin, side, front, lap * deep);
          legs[1].carry(x, 3 * i, low * (1 - left), shin, side, front, lap * deep);
        }
        for (let k = 0; k < 3 * around; k++) x[k] = lerp(rest[k], pinned[k], t);
      }
      old.set(x);
      if (lap) {
        const [[a, b], [c, d]] = legs.map(leg => leg.joints);
        seat.y = (a.y + c.y) / 2; seat.z = (a.z + c.z) / 2;
        seat.up = (b.y + d.y) / 2 - seat.y; seat.along = (b.z + d.z) / 2 - seat.z;
        const span = Math.hypot(seat.up, seat.along);
        seat.up /= span; seat.along /= span; seat.reach = span + brim; seat.wide = abs(b.x - d.x) / 2 + .3;
        seat.gap = under + .4 * (1 - lap);
      } else seat.gap = Infinity;
      for (let k = 3 * around; k < x.length; k++) {
        v[k] = clamp(.5 * v[k] + dt * lerp(k % 3 === 1 ? -9.81 : 0, force[k % 3], t), -2.4, 2.4);
        x[k] += v[k] * dt;
      }
      for (let pass = 0; pass < passes; pass++) {
        constrain();
        hang();
        collide(.01, still, lap);
      }
      for (let k = 0; k < x.length; k++) v[k] = (x[k] - old[k]) / dt;
    }
  }
  return {
    x, sides, between, run,
  };
}

// Catmull-Rom from a lattice to one a whole number of times finer.
function finer(around, rows, by) {
  const weights = n => Array.from({ length: n }, (_, i) => {
    const t = i / n, u = 1 - t;
    return [-.5 * t * u * u, 1 + t * t * (1.5 * t - 2.5), t * (.5 + t * (2 - 1.5 * t)), -.5 * t * t * u];
  });
  const across = weights(by.around), along = weights(by.rows), sources = [], shares = [];
  for (let j = 0; j <= rows * by.rows; j++) for (let i = 0; i < around * by.around; i++) {
    const a = floor(i / by.around), b = floor(j / by.rows);
    for (let m = 0; m < 4; m++) for (let n = 0; n < 4; n++) {
      sources.push(around * clamp(b + m - 1, 0, rows) + (a + n - 1 + around) % around);
      shares.push(along[j % by.rows][m] * across[i % by.around][n]);
    }
  }
  const from = Uint16Array.from(sources), share = Float64Array.from(shares);
  return (x, to, width) => {
    for (let i = 0, s = 0; i < to.length; i += width, s += 16) for (let m = 0; m < width; m++) {
      let sum = 0;
      for (let q = s; q < s + 16; q++) sum += share[q] * x[width * from[q] + m];
      to[i + m] = sum;
    }
  };
}

// A few steps carry a pull only a few knots far, and a raised knee pulls on
// the whole tube. A coarse tube of the same cloth follows the legs first.
// The fine one starts from its shape and settles onto the pose. The
// stitches hang on a smooth surface through its knots.
const close = .005, loose = .016;
export const coarse = { around: 3, rows: 2 }, surface = { around: 2, rows: 2 };
export function skirtCloth(spec, legs) {
  const { rest, around, rows, margin, passes } = spec, wide = around / coarse.around, tall = rows / coarse.rows;
  const pick = Array.from({ length: wide * (tall + 1) }, (_, i) => around * coarse.rows * floor(i / wide) + coarse.around * (i % wide));
  const rough = tube({ ...spec, spans: [4], around: wide, rows: tall, margin: pick.map(i => margin[i] + .006),
    rest: Float64Array.from(pick.flatMap(i => [...rest.subarray(3 * i, 3 * i + 3)])) }, legs);
  const fine = tube(spec, legs), pins = new Float64Array(3 * wide);
  const refine = finer(wide, tall, coarse), smooth = finer(around, rows, surface);
  const down = [0, -9.81, 0];
  rough.run(30, 4, null, down, 0, 0);
  fine.run(30, 4, null, down, 0, 0);
  const hung = fine.x.slice(), start = rough.x.slice(), sides = rough.sides.slice(), between = rough.between.slice(), detail = new Float64Array(hung.length);
  refine(start, detail, 3);
  for (let k = 0; k < detail.length; k++) detail[k] = hung[k] - detail[k];
  const size = surface.around * around * (surface.rows * rows + 1);
  const x = new Float64Array(3 * size), gaps = new Float64Array(size), near = new Float64Array(size), n = [0, 0, 0];
  smooth(margin, gaps, 1);
  smooth(hung, x, 3);
  return {
    x: fine.x, standing: x.slice(),
    solve(pinned, force, under, lap) {
      rough.x.set(start);
      rough.sides.set(sides);
      rough.between.set(between);
      for (let i = 0; i < wide; i++) for (let m = 0; m < 3; m++) pins[3 * i + m] = pinned[3 * coarse.around * i + m];
      rough.run(32, passes, pins, force, under, lap);
      refine(rough.x, fine.x, 3);
      refine(rough.sides, fine.sides, 24);
      for (let k = 0; k < detail.length; k++) fine.x[k] += detail[k];
      fine.run(6, 4, pinned, force, under, lap, true);
      return fine.x;
    },
    // Smooth the knots, eased off the legs once more. near holds the
    // distance from each knot to the limbs.
    near, lap: x,
    surface() {
      smooth(fine.x, x, 3);
      near.fill(Infinity);
      for (let i = 0; i < size; i++) for (let l = 0; l < 8; l++) {
        const k = 3 * i, d = legs[l >> 2].distance(l & 3, x[k], x[k + 1], x[k + 2], n), push = gaps[i] - d;
        near[i] = min(near[i], max(d, gaps[i]));
        if (push <= 0 || i < 2 * surface.around * around) continue;
        x[k] += n[0] * push; x[k + 1] += n[1] * push; x[k + 2] += n[2] * push;
      }
      // Where the cloth is drawn tight over a shin the samples lie far
      // apart, and the straight yarn between them has to clear it too.
      const across = surface.around * around;
      for (let i = 2 * across; i < size; i++) {
        const a = 3 * i, b = i % across === across - 1 ? a - 3 * (across - 1) : a + 3;
        if ((x[a] - x[b]) ** 2 + (x[a + 1] - x[b + 1]) ** 2 + (x[a + 2] - x[b + 2]) ** 2 < .0012) continue;
        for (let l = 0; l < 8; l++) {
          const push = min(gaps[i], .009) - legs[l >> 2].distance(l & 3, (x[a] + x[b]) / 2, (x[a + 1] + x[b + 1]) / 2, (x[a + 2] + x[b + 2]) / 2, n);
          if (push > 0) for (let m = 0; m < 3; m++) { x[a + m] += n[m] * push; x[b + m] += n[m] * push; }
        }
      }
      return x;
    },
    // Press a fold against the limb it meets. Its layers keep their order.
    // fit is how much closer than that the cut sits on the hips.
    press(p, fit) {
      for (let l = 0; l < 8; l++) {
        const d = fit + legs[l >> 2].distance(l & 3, p.x, p.y, p.z, n);
        if (d >= loose) continue;
        const push = close + (loose - close) * exp((d - loose) / (loose - close)) - d;
        p.x += n[0] * push; p.y += n[1] * push; p.z += n[2] * push;
      }
    },
  };
}
