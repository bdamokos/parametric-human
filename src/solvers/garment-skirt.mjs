// The yoke follows the body. Below it, solve the swing of the skirt as
// a whole and constrain a coarse grid on the posed fabric against the legs.
// Interpolate displacements, so pleats and turned edges keep their depth.
import { MathUtils, Matrix3, Matrix4, Vector3 } from 'three';
import { skirtOnset } from '../shared/seated.mjs';
import { airSpring, furrows, ripple, swung } from './garment-air.mjs';

const { clamp, lerp, smoothstep } = MathUtils;
const { abs, sin, cos, sqrt, min, max, PI } = Math;

// Exact underdamped response for a constant load over this frame.
function spring(omega, damping) {
  const decay = damping * omega, rate = sqrt(omega * omega - decay * decay);
  let x = 0, speed = 0;
  return ({ dt, settle }, target) => {
    if (settle) {
      speed = 0;
      return x = target;
    }
    if (!dt) return x;
    const e = Math.exp(-decay * dt), c = e * cos(rate * dt), s = e * sin(rate * dt) / rate;
    const error = x - target;
    x = target + error * (c + decay * s) + speed * s;
    speed = speed * (c - decay * s) - error * omega * omega * s;
    return x;
  };
}

function beltTail({ start, rows, cols, length }, positions, map) {
  const rate = 5.3 / sqrt(length), swing = spring(rate, .43), lift = spring(1.45 * rate, .5);
  const left = new Vector3(), right = new Vector3();
  const sections = Array.from({ length: rows + 1 }, (_, j) => {
    const first = start + j * (cols + 1), t = j / rows;
    return { first, a: map.parts(first), b: map.parts(first + cols), t, free: t ** 1.6 };
  });
  return (frame, lag, lap) => {
    const { turn, gravity, acceleration, gravityRatio = 1 } = frame;
    const across = swing(frame, clamp(.0026 * (gravity.x - acceleration.x) - .006 * turn + .033 * lag, -.026, .026))
      * (1 - .76 * lap);
    const up = lift(frame, clamp(.01 * (1 - gravityRatio) - .001 * acceleration.y + .017 * abs(lag) + 2.8 * across * across, -.003, .012));
    if (frame.hidden) return;
    const out = abs(across) * .34 + max(0, up);
    for (let j = 1; j <= rows; j++) {
      const { first, a, b, t, free } = sections[j];
      left.set(free * across, free * up, free * out);
      right.copy(left);
      map.unskin(left, map.matrix(a));
      map.unskin(right, map.matrix(b));
      for (let i = 0; i <= cols; i++) {
        const k = 3 * (first + i), u = i / cols;
        positions[k] += lerp(left.x, right.x, u);
        positions[k + 1] += lerp(left.y, right.y, u);
        positions[k + 2] += lerp(left.z, right.z, u);
      }
    }
  };
}

// Spend more samples across the bridge, where the skin weights switch
// sides. Each grid point tracks a real stitch, including the lap correction.
const hips = .213;
function lattice(cloth, length, moving, flared, top) {
  const around = flared ? 48 : 36;
  const rows = Math.ceil((length - top) / (flared ? .037 : .062));
  const nodes = Array.from({ length: (rows + 1) * around }, () => ({ score: Infinity, trough: Infinity }));
  const offsets = new Float32Array(nodes.length * 3);
  const links = [];
  function track(index, stitch, x, y) {
    const node = nodes[index], score = x * x + y * y;
    // The sample may lie on the ridge of a pleat. Its clearance must
    // also protect the deepest fold that will inherit this correction.
    node.trough = min(node.trough, stitch.lift);
    if (score < node.score) {
      node.score = score;
      node.stitch = stitch;
    }
  }
  for (const stitch of cloth) {
    const { a, d, id } = stitch;
    if (d < top) continue;
    moving[id] = 1;
    const u = (.5 + (a + .16 * sin(2 * a)) / (2 * PI)) * around;
    const v = rows * min(1, (d - top) / (length - top));
    const i = min(around - 1, Math.floor(u)), j = min(rows - 1, Math.floor(v));
    const l = j * around + i, r = j * around + (i + 1) % around;
    const x = u - i, y = v - j;
    track(l, stitch, x, y);
    track(r, stitch, 1 - x, y);
    track(l + around, stitch, x, 1 - y);
    track(r + around, stitch, 1 - x, 1 - y);
    // The four interpolation weights stay fixed through every pose.
    links.push({ k: id * 3, l: 3 * l, r: 3 * r,
      w00: (1 - x) * (1 - y), w10: x * (1 - y), w01: (1 - x) * y, w11: x * y });
  }
  // Distribute the load at a knee over neighbouring stitches. Smooth
  // displacements only, retaining the original pleats and hem thickness.
  const buffer = offsets.slice();
  const stride = 3 * around;
  function soften(drape, wind) {
    for (let pass = 0; pass < 3; pass++) {
      buffer.set(offsets);
      for (let i = around; i < nodes.length; i++) {
        const col = i % around;
        const ease = max(drape * (nodes[i].round ?? 0), wind);
        if (!ease) continue;
        const left = col ? -3 : stride - 3;
        const right = col < around - 1 ? 3 : 3 - stride;
        const below = i + around < nodes.length ? stride : 0;
        for (let k = 3 * i; k < 3 * i + 3; k++) {
          const mean = (buffer[k + left] + buffer[k + right] + buffer[k - stride] + buffer[k + below]) * .25;
          offsets[k] += ease * (mean - buffer[k]);
        }
      }
    }
  }
  // Match the slopes on either side of a proxy stitch. Limit tangents
  // so a rounded hem never overshoots its neighbouring displacements.
  function tangent(a, b) {
    return a * b > 0 ? Math.sign(a) * min(abs(a), abs(b)) : 0;
  }
  function across(left, right, t, k) {
    const before = left % stride ? left - 3 : left + stride - 3;
    const after = right % stride === stride - 3 ? right - stride + 3 : right + 3;
    const a = offsets[left + k], b = offsets[right + k], d = b - a;
    const inSlope = tangent(a - offsets[before + k], d), outSlope = tangent(d, offsets[after + k] - b);
    return a + d * t * t * (3 - 2 * t) + t * (1 - t) * (inSlope * (1 - t) - outSlope * t);
  }
  const shift = new Vector3();
  function apply(positions, drape, wind, relief, map) {
    if (!relief && (drape || wind)) soften(drape, wind);
    const smoothing = min(1, 4 * relief), limit = .32 + .65 * drape;
    for (const link of links) {
      const { k, l, r, w00, w10, w01, w11 } = link;
      const a = l + stride, b = r + stride;
      if (relief) {
        // Interpolate across the posed surface. Unskin at the actual stitch:
        // the two neighbours on the proxy can belong to different limbs.
        const u = w10 + w11, v = w01 + w11;
        for (let j = 0; j < 3; j++) {
          const straight = w00 * offsets[l + j] + w10 * offsets[r + j] + w01 * offsets[a + j] + w11 * offsets[b + j];
          const round = lerp(across(l, r, u, j), across(a, b, u, j), v);
          shift.setComponent(j, lerp(straight, round, smoothing));
        }
        link.parts ??= map.parts(k / 3);
        map.unskin(shift, map.matrix(link.parts), limit);
        positions[k] += shift.x;
        positions[k + 1] += shift.y;
        positions[k + 2] += shift.z;
        continue;
      }
      positions[k] += w00 * offsets[l] + w10 * offsets[r] + w01 * offsets[a] + w11 * offsets[b];
      positions[k + 1] += w00 * offsets[l + 1] + w10 * offsets[r + 1] + w01 * offsets[a + 1] + w11 * offsets[b + 1];
      positions[k + 2] += w00 * offsets[l + 2] + w10 * offsets[r + 2] + w01 * offsets[a + 2] + w11 * offsets[b + 2];
    }
  }
  return { nodes, offsets, apply, around };
}

// Skin only the proxy stitches. Keep the same linear map for taking
// their corrections back into the vertex buffer before GPU skinning.
function skin(mesh) {
  const { skeleton, geometry } = mesh;
  const { skinIndex, skinWeight } = geometry.attributes;
  const palette = [], joints = [], blend = new Matrix4(), inverse = new Matrix3();
  return {
    parts(id) {
      const parts = [];
      for (let j = 0; j < 4; j++) {
        const i = skinIndex.getComponent(id, j), w = skinWeight.getComponent(id, j);
        if (!w) break;
        if (!palette[i]) {
          palette[i] = new Matrix4();
          joints.push({ bone: skeleton.bones[i], inverse: skeleton.boneInverses[i], m: palette[i] });
        }
        parts.push({ w, matrix: palette[i] });
      }
      return parts;
    },
    update(toPattern) {
      for (let i = 0; i < joints.length; i++) {
        const { m, bone, inverse } = joints[i];
        m.multiplyMatrices(toPattern, bone.matrixWorld).multiply(inverse);
      }
    },
    matrix(parts) {
      if (parts.length === 1) return parts[0].matrix;
      const data = blend.elements;
      for (let j = 0; j < 16; j++) data[j] = parts[0].w * parts[0].matrix.elements[j];
      for (let i = 1; i < parts.length; i++) {
        const { w, matrix } = parts[i];
        for (let j = 0; j < 16; j++) data[j] += w * matrix.elements[j];
      }
      return blend;
    },
    unskin(delta, transform, limit = .32) {
      inverse.setFromMatrix4(transform);
      if (abs(inverse.determinant()) < .03) delta.setScalar(0);
      else delta.applyMatrix3(inverse.invert()).clampLength(0, limit);
    },
  };
}

function leg(figure, side, fit) {
  const hip = new Vector3(), knee = new Vector3(), ankle = new Vector3();
  const thigh = new Vector3(), shin = new Vector3(), normal = new Vector3();
  const upper = figure.bones['thigh_' + side], lower = figure.bones['calf_' + side], foot = figure.bones['foot_' + side];
  const calf = clamp(fit.leg - fit.hip.x, .065, .085) + .019;
  const cap = calf + .002, thick = clamp(fit.front - .032, .097, .127);
  // Skinning can carry the bridge right through the opposite shin during
  // a turn. Find the capsule's support plane from a point outside the
  // pattern, then measure the actual stitch against that same plane.
  function project(p, delta, start, axis, upper, margin, give, guide, laid) {
    normal.subVectors(p, start).add(guide);
    const along = normal.dot(axis), length2 = axis.lengthSq();
    const t = clamp(along / length2, 0, 1);
    normal.addScaledVector(axis, -t);
    const distance = normal.length();
    normal.divideScalar(max(1e-6, distance));
    const gap = distance - normal.dot(guide), travel = normal.dot(delta);
    const cushion = .025 * (1 - laid) + 1e-6;
    if (gap + travel >= .15 + margin + cushion) return;
    const end = clamp((along - guide.dot(axis) + delta.dot(axis)) / length2, 0, 1);
    // Both capsules share the knee cap. The quads sit ahead of the
    // thigh axis and the belly of the calf behind the shin.
    const belly = upper ? 1 - smoothstep(min(t, end), .51, .95) : smoothstep(max(t, end), 0, .24);
    const taper = upper ? 0 : smoothstep(min(t, end), .38, 1);
    const r = upper ? lerp(cap, thick, belly) : lerp(cap, calf, belly) - .025 * taper;
    const shift = upper ? .021 * belly / fit.thigh : (-.026 * belly + .015 * taper) / fit.shin;
    let support = r + margin + shift * (normal.y * axis.z - normal.z * axis.y);
    // Cloth at rest over a lap already lies where it should.
    support = lerp(support, min(support, gap), laid);
    // Ease into contact with a quadratic ramp tangent to the hard stop.
    // Limit separation at rest, where the fitted pattern is more precise.
    const error = support - gap - travel;
    if (error <= -cushion) return;
    const push = error >= cushion ? error : (error + cushion) ** 2 / (4 * cushion);
    const correction = min(push, give - travel);
    if (correction > 0) delta.addScaledVector(normal, correction);
  }
  return {
    ankle, thigh, hip, shin,
    update(toPattern) {
      hip.setFromMatrixPosition(upper.matrixWorld).applyMatrix4(toPattern);
      knee.setFromMatrixPosition(lower.matrixWorld).applyMatrix4(toPattern);
      ankle.setFromMatrixPosition(foot.matrixWorld).applyMatrix4(toPattern);
      thigh.subVectors(knee, hip);
      shin.subVectors(ankle, knee);
    },
    collide(p, delta, margin, give, guide, laid) {
      project(p, delta, hip, thigh, true, margin, give, guide, laid);
      project(p, delta, knee, shin, false, margin, give, guide, laid);
    },
  };
}

// A swinging panel gives way to a hand hanging beside it. The hand is a flat
// paddle from the wrist to the bent fingers, with its palm at the fabric.
function paddle(figure, side) {
  const wrist = new Vector3(), axis = new Vector3(), gap = new Vector3();
  const hand = figure.bones['hand_' + side], finger = figure.bones['middle_03_' + side];
  return {
    update(toPattern) {
      wrist.setFromMatrixPosition(hand.matrixWorld).applyMatrix4(toPattern);
      axis.setFromMatrixPosition(finger.matrixWorld).applyMatrix4(toPattern).sub(wrist);
    },
    collide(p, delta, side, front, margin) {
      gap.copy(p).add(delta).sub(wrist);
      gap.addScaledVector(axis, -clamp(gap.dot(axis) / axis.lengthSq(), 0, 1));
      const out = gap.x * side + gap.z * front, depth = out + .035 + margin;
      if (depth <= 0 || depth > .14) return;
      const beside = sqrt(max(0, gap.lengthSq() - out * out));
      // Release the fabric before the hand could reach through to its back.
      const push = depth * (1 - smoothstep(beside, .08, .14)) * (1 - smoothstep(depth, .08, .14));
      delta.x -= push * side;
      delta.z -= push * front;
    },
  };
}

// A robe hangs from the chest, not from a waistband. In front it spans the
// hollow above a thigh that swings forward and falls almost straight from the
// knee, and behind it does the same over the calf of the other leg. Seated, its sides stay beside the shins. `posed` holds the solved
// points of the grid, one ring after the other.
function hanging({ nodes, around }, fit) {
  const rings = nodes.length / around, knee = fit.rise + fit.thigh;
  const calf = clamp(fit.leg - fit.hip.x, .065, .085) + .026;
  const facing = [1, -1].map(way => nodes.map(({ stitch, front }) => stitch ? smoothstep(way * front, -.05, .55) : 0));
  // The leg lifts the front and pushes it out, but never into a shelf.
  function cap(posed, weight) {
    for (let k = around; k < nodes.length; k++) {
      const { stitch, side } = nodes[k], before = nodes[k - around].stitch, i = k % around;
      if (!stitch || !before) continue;
      const most = weight * facing[0][k], sign = Math.sign(side), length = stitch.d - before.d, fallen = stitch.d - nodes[i].stitch.d;
      const down = posed[3 * (k - around) + 1] - .82 * length, out = posed[3 * i + 2] + .42 * fallen;
      const wide = sign * (posed[3 * k] - posed[3 * i]) - .20 * fallen - .004;
      posed[3 * k] -= weight * side ** 2 * sign * max(0, wide);
      posed[3 * k + 1] -= most * max(0, posed[3 * k + 1] - down);
      posed[3 * k + 2] -= most * max(0, posed[3 * k + 2] - out);
    }
  }
  // `way` is 1 for the front and -1 for the back.
  function fall(posed, weight, way) {
    const share = facing[way > 0 ? 0 : 1], z = k => way * posed[3 * k + 2], y = k => posed[3 * k + 1];
    for (let i = 0; i < around; i++) {
      const at = j => j * around + i;
      let crest = 0;
      for (let j = 1; j < rings; j++) if (nodes[at(j)].stitch && z(at(j)) > z(at(crest))) crest = j;
      // Taut from one point it rests on to the next, down to the crest.
      for (let j = 0; j < crest;) {
        let next = crest, steep = -Infinity;
        for (let k = j + 1; k <= crest; k++) {
          const slope = (z(at(k)) - z(at(j))) / max(.004, y(at(j)) - y(at(k)));
          if (slope > steep) [next, steep] = [k, slope];
        }
        for (let k = j + 1; k < next; k++) {
          const line = z(at(j)) + steep * max(0, y(at(j)) - y(at(k)));
          posed[3 * at(k) + 2] += way * weight * share[at(k)] * max(0, line - z(at(k)));
        }
        j = next;
      }
      for (let j = crest + 1; j < rings; j++) {
        const least = z(at(j - 1)) - .26 * max(0, y(at(j - 1)) - y(at(j)));
        posed[3 * at(j) + 2] += way * weight * share[at(j)] * max(0, least - z(at(j)));
      }
    }
  }
  function tuck(posed, legs, weight) {
    for (const [i, { stitch, side }] of nodes.entries()) {
      if (!stitch || i < around) continue;
      const below = stitch.d - knee, { hip, thigh, shin } = legs[side > 0 ? 0 : 1];
      const x = hip.x + thigh.x + clamp(below / fit.shin, 0, 1) * shin.x, sign = Math.sign(side);
      const over = sign * (posed[3 * i] - x) - calf;
      if (over > 0) posed[3 * i] -= sign * over * weight * smoothstep(below, -.10, .06);
    }
  }
  return { cap, fall, tuck };
}

export function skirtMotion(figure, mesh, { fit, cloth, tails, flare, flared, whole }, moving) {
  const { length, hip, thigh, rise, lift: seam = 0 } = fit, top = whole ? .066 : hips + seam;
  const positions = mesh.geometry.attributes.position.array;
  const grid = lattice(cloth, length, moving, flared, top), { nodes, offsets, apply, around } = grid;
  const map = skin(mesh), left = leg(figure, 'l', fit), right = leg(figure, 'r', fit);
  const hands = [paddle(figure, 'l'), paddle(figure, 'r')];
  const ties = tails.map(tail => beltTail(tail, positions, map));
  for (const { start, rows, cols } of tails) moving.fill(1, start, start + (rows + 1) * (cols + 1));
  const freedom = .32 + .68 * sqrt(flare / .152);
  const frequency = 12 - 5 * freedom;
  const lateral = spring(frequency, .48), forward = spring(frequency * 1.09, .54);
  const twist = spring(frequency * 1.25, .48), stride = spring(frequency * 1.3, .61);
  const lift = spring(15, .55), spread = spring(10, .63);
  const blown = airSpring(frequency * .8, .4), breeze = new Vector3();
  const p = new Vector3(), delta = new Vector3(), guide = new Vector3();
  let posed, before, time = 0;
  function smoothTargets(relief, floating) {
    const stride = 3 * around;
    for (let pass = 0; pass < 3; pass++) {
      before.set(posed);
      for (let i = around; i < nodes.length; i++) {
        const node = nodes[i];
        if (!node.stitch) continue;
        const col = i % around;
        const l = col ? i - 1 : i + around - 1, r = col < around - 1 ? i + 1 : i - around + 1;
        const across = relief * (floating ? .56 * node.release + .44 * node.hem : node.hem);
        const along = floating ? .12 * node.release * (1 - node.hem) : 0;
        for (let j = 0; j < 3; j++) {
          const k = 3 * i + j;
          if (nodes[l].stitch && nodes[r].stitch) posed[k] += across * (.5 * (before[3 * l + j] + before[3 * r + j]) - before[k]);
          if (nodes[i - around].stitch && nodes[i + around]?.stitch) posed[k] += along * (.5 * (before[k - stride] + before[k + stride]) - before[k]);
        }
      }
    }
  }
  for (const node of nodes) {
    if (!node.stitch) continue;
    const { a, d } = node.stitch;
    node.parts = map.parts(node.stitch.id);
    node.side = sin(a);
    node.front = cos(a);
    node.round = .72 * smoothstep(node.front, -.28, .62);
    node.drop = freedom * clamp((d - top) / (length - top), 0, 1);
    node.release = smoothstep(d, top, min(.5 + seam, length));
    node.hem = smoothstep(d, max(top, length - .12), length);
    node.support = 1 - .63 * smoothstep(d - rise - thigh, .02, .26);
    node.reach = .055 + max(0, d - rise - thigh);
    node.depth = node.stitch.lift - node.trough;
  }
  const robe = whole && hanging(grid, fit), solved = robe && new Float64Array(offsets.length);
  return frame => {
    const { gravity, acceleration, turn, air, gravityRatio = 1, microgravity, alternateGravity = false } = frame;
    const light = 1 - gravityRatio;
    // Round the unsupported hem in posed coordinates. The inverse skinning
    // transforms vary across the knees and cannot be averaged as a surface.
    const relief = !alternateGravity ? 0 : microgravity ? .65 : min(.55, .28 * abs(light) + .05 * Math.hypot(gravity.x, gravity.z));
    if (microgravity) time = frame.settle ? 0 : time + frame.dt;
    left.update(frame.toPattern);
    right.update(frame.toPattern);
    // Seated fabric rests on the lap. Keep motion below the knees and
    // fade out the release from separate legs as both thighs lift.
    const lap = !microgravity ? smoothstep(min(left.thigh.z, right.thigh.z) / thigh, .45, .94) : 0;
    // Over a leg that rises by itself, too, the cloth lies as it was solved.
    const raised = [left, right].map(leg => MathUtils.radToDeg(Math.atan2(leg.thigh.z, -leg.thigh.y)));
    const laid = microgravity ? 0 : smoothstep(max(skirtOnset(...raised), skirtOnset(raised[1], raised[0])), 0, 1);
    // Combine knee and ankle separation continuously. The feet can pass
    // each other while one is lifted and the knees are still apart.
    const split2 = frame.stride ** 2 + (left.ankle.z - right.ankle.z) ** 2 + (left.ankle.y - right.ankle.y) ** 2;
    const walking = split2 / (.11 ** 2 + split2) * (1 - laid);
    const strideLength = Math.sqrt(split2);
    const drape = flared && !microgravity ? smoothstep(strideLength, .02, .54) * (1 - laid) : 0;
    const partway = .6 * drape * (1 - smoothstep(laid, 0, .3)), bridge = (.38 + .38 * freedom) * walking;
    const lag = stride(frame, frame.stride) - frame.stride;
    const dx = lateral(frame, clamp((gravity.x - acceleration.x) * .014, -.079, .079));
    const dz = forward(frame, clamp((gravity.z - acceleration.z) * .013, -.071, .071));
    const dy = lift(frame, clamp(-acceleration.y * .0016, -.009, .019));
    const angle = twist(frame, clamp(-turn * .067, -.26, .26));
    const out = spread(frame, min(.034, .0036 * turn * turn));
    if (air) {
      const push = Math.hypot(air.x, air.z);
      breeze.set(air.x, 0, air.z).multiplyScalar(.44 * (length - top) * swung(push * (1 - .45 * frame.wet)) / (push || 1));
    }
    const gust = air && blown(frame, breeze), far = air ? gust.length() : 0, taut = far / (.44 * (length - top)), wave = air ? min(.034, .003 * frame.wind) * (1 - .75 * frame.wet) : 0;
    if (!frame.hidden) map.update(frame.toPattern);
    for (const hand of hands) hand.update(frame.toPattern);
    for (let i = 0; i < ties.length; i++) ties[i](frame, lag, lap);
    if (frame.hidden) return;
    if (!alternateGravity && !lap && walking + abs(lag) + abs(dx) + abs(dy) + abs(dz) + abs(angle) + abs(out) + far < 1e-7) return;
    if (relief && !posed) {
      posed = new Float64Array(offsets.length);
      before = posed.slice();
    }
    // Both arms and legs have already moved into the pattern frame. Use
    // the same projection before smoothing and to recover clearance after it.
    function contact(node) {
      const { side, front, depth, reach, release, stitch: { d } } = node;
      const sweep = reach * walking;
      const margin = depth + .014 * smoothstep(delta.lengthSq() + (sweep * front) ** 2, 0, .025);
      const give = max(sweep, .04 * lap * release, .19 * drape * release, microgravity ? .13 * release : 0);
      guide.set(.5 * side, 0, front).multiplyScalar(.5 * (d - top) * (1 - laid));
      // Grounded folds follow the hanging side of the legs at mid travel.
      if (far) {
        const lee = (side * gust.x + front * gust.z) / far;
        guide.multiplyScalar(1 - .85 * smoothstep(-lee, .1, .7) * smoothstep(taut, .1, .6) * (1 - walking));
      }
      if (drape) {
        p.addScaledVector(delta, partway);
        delta.multiplyScalar(1 - partway);
      }
      if (!lap && alternateGravity) for (const hand of hands) hand.collide(p, delta, side, front, depth);
      left.collide(p, delta, margin, give, guide, laid);
      right.collide(p, delta, margin, give, guide, laid);
      if (!lap && !alternateGravity) for (const hand of hands) hand.collide(p, delta, side, front, depth);
    }
    for (let i = around; i < nodes.length; i++) {
      const { stitch, side, front, parts, release, drop, support } = nodes[i];
      if (!stitch) continue;
      const { id, d, x, z } = stitch;
      const transform = map.matrix(parts);
      p.fromArray(positions, id * 3).applyMatrix4(transform);
      const swing = drop * (1 - lap * support), ease = microgravity ? 0 : bridge * release;
      const pull = alternateGravity ? sqrt(drop) : 1;
      // The wind presses the side it meets on the legs, which stop it below, and
      // lifts the lee side.
      const lee = far && (side * gust.x + front * gust.z) / far;
      // Folds run down from the hips where it flies, and in front of the wind it
      // sinks in between the legs.
      const off = far && smoothstep(lee, -.45, .7), blow = lerp(.8, 1, off);
      const flap = far && off * wave * ripple(frame.beat, d, side + 2 * front) + taut * (.095 * smoothstep(lee, -.8, .2) * furrows(Math.atan2(side, front), frame.beat, d)
        - .13 * smoothstep(-lee, .2, .9) * abs(front) * (1 - smoothstep(abs(x), .01, .085)));
      const sx = pull * dx + angle * z + (out + flap) * side + (far && blow * gust.x);
      const sz = pull * dz - angle * x + (out + flap) * front + (far && blow * gust.z) + clamp(lag, -.4, .4) * .16 * side;
      // It rises where it swings out, but not over a fold or against the legs.
      const rx = far ? sx - flap * side - (blow - off) * gust.x : sx, rz = far ? sz - flap * front - (blow - off) * gust.z : sz;
      const up = dy + (rx * rx + rz * rz) / (2 * (length - top));
      delta.set(sx * swing, up * swing + ease * (hip.y - (d - rise) - p.y),
        sz * swing + ease * (hip.z + z - p.z));
      if (light) {
        // The tailored panel already hangs at Earth gravity. Lighten the
        // unsupported hem, keeping yoke, belt and seams fixed.
        const lift = light * swing * release;
        const ripple = microgravity ? sin(2 * stitch.a - .9 * time) : 0;
        const bloom = max(0, lift) * (microgravity ? .045 + .009 * ripple : .045);
        delta.x += bloom * side;
        delta.z += bloom * front;
        delta.y += lift * (microgravity ? .070 + .011 * front + .007 * ripple : .022);
      }
      if (drape || microgravity) {
        const s = d - rise;
        // Round the knee transition over a hand's breadth. Follow the
        // shins below it, keeping a single span between the two limbs.
        const lower = max(0, s - thigh + .09);
        const b = (lower < .18 ? lower ** 2 / .36 : lower - .09) / fit.shin;
        const a = (s - b * fit.shin) / thigh;
        const zl = left.hip.z + a * left.thigh.z + b * left.shin.z;
        const zr = right.hip.z + a * right.thigh.z + b * right.shin.z;
        const yl = left.hip.y + a * left.thigh.y + b * left.shin.y;
        const yr = right.hip.y + a * right.thigh.y + b * right.shin.y;
        const span = zl - zr, turn = span / sqrt(.16 ** 2 + span ** 2);
        const share = .5 + .5 * (.41 * side + .90 * turn * front);
        const follow = smoothstep(d, top, .43 + seam);
        if (microgravity) {
          // Carry a ring halfway between the legs when both are flexed.
          // There is no sag between the shins, or a heel planted in cloth.
          const across = clamp(share, 0, 1), weight = .82 * follow;
          const xl = left.hip.x + a * left.thigh.x + b * left.shin.x;
          const xr = right.hip.x + a * right.thigh.x + b * right.shin.x;
          delta.x += weight * (x + .42 * (lerp(xr, xl, across) - hip.x * (2 * across - 1)) - p.x);
          delta.y += weight * (lerp(yr, yl, across) - p.y);
          delta.z += weight * (lerp(zr, zl, across) + z - p.z);
        } else {
          const weight = drape * follow;
          const taut = turn * turn;
          const sag = .055 * taut * side ** 2 * release * gravityRatio;
          const trail = .011 * taut * front * release;
          // A low hem rides over the instep and behind the raised heel.
          // Leave the cloth between the feet hanging freely.
          const tilt = lerp(right.shin.z, left.shin.z, share) / fit.shin;
          const ankle = smoothstep(s - thigh, fit.shin - .25, fit.shin - .047);
          const breakLift = ankle * smoothstep(tilt * front, -.06, .48) * (.042 + .065 * abs(front));
          delta.x += weight * (-.22 * turn * turn * x + x - p.x);
          delta.y += weight * (lerp(yr, yl, share) - sag - trail + breakLift - p.y - ease * (hip.y - (d - rise) - p.y));
          delta.z += weight * (lerp(zr, zl, share) + z * (1 - .48 * turn * turn) - p.z
            - ease * (hip.z + z - p.z));
        }
      }
      contact(nodes[i]);
      if (relief) {
        p.add(delta).toArray(posed, 3 * i);
        continue;
      }
      if (drape) {
        delta.add(p);
        p.fromArray(positions, id * 3).applyMatrix4(transform);
        delta.sub(p);
      }
      if (robe) {
        p.fromArray(positions, id * 3).applyMatrix4(transform).add(delta).toArray(solved, 3 * i);
        continue;
      }
      map.unskin(delta, transform, .32 + .65 * drape);
      delta.toArray(offsets, i * 3);
    }
    if (robe && !relief) {
      for (let i = 0; i < around; i++) {
        const { stitch, parts } = nodes[i];
        if (stitch) p.fromArray(positions, 3 * stitch.id).applyMatrix4(map.matrix(parts)).toArray(solved, 3 * i);
      }
      const ahead = smoothstep(max(left.thigh.z, right.thigh.z) / thigh, .05, .24) * (1 - laid);
      if (ahead) {
        robe.cap(solved, ahead);
        robe.fall(solved, ahead, 1);
      }
      const behind = smoothstep(-min(...[left, right].map(leg => leg.thigh.z + leg.shin.z)) / thigh, .08, .45) * (1 - laid);
      if (behind) robe.fall(solved, behind, -1);
      if (lap) robe.tuck(solved, [left, right], lap);
      for (let i = around; i < nodes.length; i++) {
        const { stitch, parts } = nodes[i];
        if (!stitch) continue;
        const transform = map.matrix(parts);
        p.fromArray(positions, 3 * stitch.id).applyMatrix4(transform);
        map.unskin(delta.fromArray(solved, 3 * i).sub(p), transform, .32 + .65 * drape);
        delta.toArray(offsets, 3 * i);
      }
    }
    if (relief) {
      // Keep the first row fixed at the yoke. Restore clearance after the
      // hem is smoothed, then take each shift through its own bone blend.
      for (let i = 0; i < around; i++) {
        const { stitch, parts } = nodes[i];
        if (stitch) p.fromArray(positions, 3 * stitch.id).applyMatrix4(map.matrix(parts)).toArray(posed, 3 * i);
      }
      smoothTargets(relief, microgravity);
      for (let i = around; i < nodes.length; i++) {
        const { stitch, parts } = nodes[i];
        if (!stitch) continue;
        const transform = map.matrix(parts);
        p.fromArray(positions, 3 * stitch.id).applyMatrix4(transform);
        delta.fromArray(posed, 3 * i).sub(p);
        contact(nodes[i]);
        if (drape) {
          delta.add(p);
          p.fromArray(positions, 3 * stitch.id).applyMatrix4(transform);
          delta.sub(p);
        }
        delta.toArray(offsets, 3 * i);
      }
    }
    apply(positions, drape, .42 * smoothstep(taut, .05, .5), relief, map);
  };
}
