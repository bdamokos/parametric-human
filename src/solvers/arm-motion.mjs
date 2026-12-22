// Arms that move through time. hand-ik.mjs answers one instant and may pick
// another elbow for the next. Here the elbow follows one path through the
// whole reach, and both arms give way to the body and to each other.
// World metres, seconds and radians.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { createBodyEnvelope, pressed, thickness } from './body-envelope.mjs';
import { armChain } from './hand-ik.mjs';

const { clamp, smoothstep } = MathUtils;
const { rig, request, setup, bodyAxes, collar, circle, bender, place, orient } = armChain;
const sides = ['left', 'right'];
const v = () => new Vector3(), q = () => new Quaternion();
const point = b => v().setFromMatrixPosition(b.matrixWorld);
const rotation = b => q().setFromRotationMatrix(new Matrix4().extractRotation(b.matrixWorld)).normalize();
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

const choices = 48; // elbow angles considered at each moment
// Seconds over which the elbow evens out a change of preference, and the
// time constants of a detour around an obstacle.
const calm = { swivel: .2, bend: .13, detour: .07, ease: .06 };
const knot = .1; // seconds between control points
const reachable = .1; // metres at which a live arm begins to mind the other one
// A detour in metres costs its square. A contact costs this many times more.
const firm = 400, air = .003;
// The wrist would rather keep its place than the elbow, in metres a radian.
const elbowPrice = .05, turning = .7;
// Shares of its depth to which a sleeve gives where something meets it: at
// first, and when that leaves no way through.
const sleeves = [.3, 0];
// The same for the clothes under a hand: of the trunk, and of the other arm.
const onHand = 1, underHand = .6;
// Places along the arm that feel the body: how much of the elbow and of the
// wrist they follow, and how far along the hand they lie. The tips are those of
// the middle, index and little finger and a joint of the index finger, however
// they are bent.
const feelers = [['upper', .55], ['upper', .8], ['lower', 0], ['lower', .3], ['lower', .6], ['lower', .85], ['lower', 1], ['hand', .55], ['tip', 0], ['tip', 1], ['tip', 2], ['tip', 3]];

const ease = x => smoothstep(x, 0, 1);

function targetsOf(value) {
  const goals = {};
  for (const side of sides) {
    const target = value?.[side] ?? value?.['hand_' + side[0]];
    if (!target) continue;
    const { weight = 1 } = target;
    // An ease can round to a hair past its ends.
    if (!(weight > -1e-9 && weight < 1 + 1e-9)) throw new RangeError('Expected weight from 0 to 1');
    if (!(weight > 0)) continue;
    const goal = goals[side] = { ...target, weight: Math.min(1, weight) };
    // Accept the plain lists of a channel mixer.
    for (const key of ['position', 'palmNormal', 'fingerDir', 'elbowPole']) if (Array.isArray(goal[key])) goal[key] = v().fromArray(goal[key]);
    if (Array.isArray(goal.quaternion)) goal.quaternion = q().fromArray(goal.quaternion);
  }
  return goals;
}

// The base pose of the arms, whoever set it. Our own result is taken off
// again first, so solving twice changes nothing.
function createLimbs(r) {
  return sides.map(side => {
    const arm = r[side[0]], { hinges } = arm.model, digits = hinges.flatMap(h => [h.bone, h.helper]).filter(Boolean);
    return { side, arm, joints: Object.fromEntries(hinges.map(h => [h.name, h.bone])), bones: [arm.clavicle, arm.upper, arm.lower, arm.hand], digits,
      layers: [arm.clavicle, arm.upper, arm.lower, arm.hand, ...digits].map(b => ({ b, base: q(), last: null })) };
  });
}

// Uniform cubic B-spline basis at t seconds: values, speeds and accelerations.
function basis(t, w) {
  const x = t / knot, i = Math.floor(x), u = x - i, s = 1 - u;
  w[0] = s * s * s / 6; w[1] = (4 - 6 * u * u + 3 * u * u * u) / 6; w[2] = (4 - 6 * s * s + 3 * s * s * s) / 6; w[3] = u * u * u / 6;
  w[4] = -s * s / 2 / knot; w[5] = (3 * u * u - 4 * u) / 2 / knot; w[6] = (4 * s - 3 * s * s) / 2 / knot; w[7] = u * u / 2 / knot;
  w[8] = s / knot ** 2; w[9] = (3 * u - 2) / knot ** 2; w[10] = (3 * s - 2) / knot ** 2; w[11] = u / knot ** 2;
  return i;
}

// Least squares over spline coefficients, several values to a control point.
function createFit(count, width, matrix = new Float64Array(4 * count * width ** 2), rhs = new Float64Array(count * width)) {
  const n = count * width, band = 4 * width;
  // matrix[i * band + k] holds the entry k to the left of the diagonal.
  const times = x => {
    const out = new Float64Array(n);
    for (let i = 0; i < n; i++) for (let k = Math.min(i, band - 1); k >= 0; k--) {
      const m = matrix[i * band + k];
      out[i] += m * x[i - k];
      if (k) out[i - k] += m * x[i];
    }
    return out;
  };
  return {
    matrix, times,
    copy: () => createFit(count, width, matrix.slice(), rhs.slice()),
    energy: x => times(x).reduce((sum, y, i) => sum + y * x[i], 0),
    // Pull towards x with the weights of another fit.
    lean(other, weight, x) {
      const pull = other.times(x);
      for (let i = 0; i < matrix.length; i++) matrix[i] += weight * other.matrix[i];
      for (let i = 0; i < n; i++) rhs[i] += weight * pull[i];
      return this;
    },
    clear() { matrix.fill(0); rhs.fill(0); },
    // (row · x - value)² weight, where row holds an entry for each value of
    // four control points in turn.
    add(first, row, value, weight) {
      for (let i = 0; i < band; i++) {
        if (!row[i]) continue;
        const a = weight * row[i], at = first * width + i;
        rhs[at] += a * value;
        for (let j = 0; j <= i; j++) matrix[at * band + i - j] += a * row[j];
      }
    },
    // Banded Cholesky.
    solve(out) {
      for (let i = 0; i < n; i++) {
        matrix[i * band] += 1e-12;
        for (let k = Math.min(i, band - 1); k >= 0; k--) {
          const j = i - k;
          let sum = matrix[i * band + k];
          for (let l = Math.max(0, i - band + 1, j - band + 1); l < j; l++) sum -= matrix[i * band + i - l] * matrix[j * band + j - l];
          matrix[i * band + k] = k ? sum / matrix[j * band] : Math.sqrt(sum);
        }
        let sum = rhs[i];
        for (let l = Math.max(0, i - band + 1); l < i; l++) sum -= matrix[i * band + i - l] * rhs[l];
        rhs[i] = sum / matrix[i * band];
      }
      for (let i = n - 1; i >= 0; i--) {
        let sum = rhs[i];
        for (let l = i + 1; l < Math.min(n, i + band); l++) sum -= matrix[l * band + l - i] * rhs[l];
        out[i] = rhs[i] = sum / matrix[i * band];
      }
      return out;
    },
  };
}

// Two bones from the shoulder to a wrist that has moved, with the elbow
// turned about the line between them. Keeps the bend plane of the pose.
function limb(pose, change, axes, out) {
  const { shoulder, elbow, wrist, hinge, a, b } = pose, { axis, pole, turn, line } = out;
  const [angle, x, y, z] = change;
  line.subVectors(wrist, shoulder).normalize();
  pole.subVectors(elbow, shoulder);
  pole.addScaledVector(line, -pole.dot(line)).addScaledVector(out.side.crossVectors(line, hinge), .02 * (a + b));
  out.wrist.copy(wrist).addScaledVector(axes.x, x).addScaledVector(axes.y, y).addScaledVector(axes.z, z);
  axis.subVectors(out.wrist, shoulder);
  const length = a + b, zone = .03 * length, far = Math.max(1.05 * Math.abs(a - b), axis.length());
  const d = far < length - zone ? far : length - Math.max(0, length + zone - far) ** 2 / (4 * zone);
  axis.normalize();
  pole.applyQuaternion(turn.setFromUnitVectors(line, axis)).applyAxisAngle(axis, angle);
  pole.addScaledVector(axis, -pole.dot(axis)).normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  out.elbow.copy(shoulder).addScaledVector(axis, along).addScaledVector(pole, Math.sqrt(Math.max(0, a * a - along * along)));
  out.wrist.copy(shoulder).addScaledVector(axis, d);
  out.hinge.crossVectors(pole, axis);
  return out;
}
const limbScratch = () => ({ axis: v(), pole: v(), line: v(), side: v(), turn: q(), wrist: v(), elbow: v(), hinge: v() });
const frame = (u, h) => q().setFromRotationMatrix(new Matrix4().makeBasis(u, h, v().crossVectors(u, h)));

// Closest points of two bones. s and t run from 0 to 1. `inside` tells
// whether neither is an end, so that the bones really cross there.
function closest(a, da, b, db, out) {
  const x = out.r.subVectors(a, b), aa = da.lengthSq(), bb = db.lengthSq(), ab = da.dot(db), u = da.dot(x), w = db.dot(x);
  const den = aa * bb - ab * ab;
  let s = den > 1e-9 * aa * bb ? clamp((ab * w - bb * u) / den, 0, 1) : .5;
  let t = (ab * s + w) / bb;
  if (t < 0 || t > 1) {
    t = clamp(t, 0, 1);
    s = clamp((ab * t - u) / aa, 0, 1);
  }
  out.s = s;
  out.t = t;
  out.inside = s > .001 && s < .999 && t > .001 && t < .999;
  out.gap.copy(a).addScaledVector(da, s).sub(b).addScaledVector(db, -t);
  return out;
}

// The direction across two bones, and the sine of the angle between them.
function across(a, b, out) {
  const sine = out.crossVectors(a, b).length() / Math.sqrt(a.lengthSq() * b.lengthSq());
  out.normalize();
  return sine;
}

// Parts of the left and the right arm that can meet. Those of one group cross
// on the same side, as a hand follows its forearm. The last number is the group.
const pairs = [['lower', 'lower', 0], ['lower', 'hand', 0], ['hand', 'lower', 0], ['hand', 'hand', 0],
  ['lower', 'upper', 1], ['hand', 'upper', 1], ['upper', 'lower', 2], ['upper', 'hand', 2]];
const undecided = () => [null, null, null];
const ends = (out, pose, part) => part === 'upper' ? [pose.shoulder, out.elbow] : part === 'lower' ? [out.elbow, out.wrist]
  : [out.wrist, v().addVectors(out.wrist, pose.tips[0])];
// A hand is flat: as thick as its radius, but wide across the knuckles.
const spread = (pose, part, n) => part === 'hand' ? Math.abs(n.dot(pose.palm)) : 0;
const girth = (radii, part, t) => part === 'hand' ? radii.hand * (1 - .35 * t) : thickness(radii[part], t);

function createCrew(skeleton, options) {
  const r = rig(skeleton), limbs = createLimbs(r), body = createBodyEnvelope(skeleton);
  const work = sides.map(() => ({ now: limbScratch(), next: limbScratch(), de: [v(), v(), v(), v()], dw: [v(), v(), v(), v()] }));
  const squeezes = new Map(), squeezed = share => squeezes.get(share) ?? squeezes.set(share, { l: pressed(body.radii.l, share), r: pressed(body.radii.r, share) }).get(share);
  const near = { r: v(), gap: v() }, given = { r: v(), gap: v() }, normal = v(), p = v(), n = v(), da = v(), db = v();

  // The outline of the body and what else is in the way, as it stands now.
  function feel() {
    const list = [];
    if (!body.legs) for (const s of ['l', 'r']) {
      const a = r.bones['thigh_' + s], b = r.bones['calf_' + s];
      if (a && b) {
        const from = point(a), end = point(b);
        list.push({ a: from, end, radius: .17 * from.distanceTo(end) });
      }
    }
    // Without a surface to feel, fall back on capsules around the bones.
    if (!body.measured) list.push(...armChain.obstacles(r, bodyAxes(r), {}));
    return body.read(list.concat(options.capsules ?? []), sleeves[0]);
  }

  // The caller's pose with our last correction taken off.
  function base() {
    for (const { layers } of limbs) for (const l of layers) {
      if (l.last?.equals(l.b.quaternion)) l.b.quaternion.copy(l.base);
      else l.base.copy(l.b.quaternion);
      l.last = null;
    }
  }

  // Everything about this instant that does not depend on the elbows.
  function begin(targets) {
    base();
    const goals = targetsOf(targets), list = [];
    for (const l of limbs) {
      if (!goals[l.side]) continue;
      const g = request(l.arm, goals[l.side]);
      g.side = l.side;
      g.limb = l;
      list.push(g);
    }
    if (list.length) setup(r, list, options.spine !== false, options.spineWeight);
    else r.pelvis.updateWorldMatrix(true, true);
    const axes = bodyAxes(r), outline = feel();
    for (const g of list) {
      collar(g, axes);
      g.circle = circle(g, g.position, axes);
    }
    return { axes, outline, goals: list };
  }

  // Bend each arm at its angle, then go only as far from the caller's pose as
  // the weight says. `last` holds each bone's turn from that pose at a moment
  // nearby, so the way there never flips to the other side of the circle.
  function reach({ axes, goals }, angles, last) {
    for (const g of goals) {
      const angle = angles[g.side], { arm, layers } = g.limb;
      collar(g, axes, bender(g, g.circle, axes, true)(angle).u);
      const c = circle(g, g.position, axes), s = bender(g, c, axes, true)(angle);
      g.result = place(g, { u: s.u, f: s.f, h: s.h, w: s.w, axial: s.axial, angle, elbowFlex: c.elbowFlex }, []);
      const turns = [];
      layers.forEach(({ b, base: from }, i) => {
        if (i > 3 && !g.grasp) return;
        const to = b.quaternion.clone(), turn = from.clone().invert().multiply(to), before = last?.[g.side]?.[i];
        if (before ? turn.dot(before) < 0 : turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
        turns.push(turn.clone());
        if (g.weight < 1) b.quaternion.copy(from).multiply(share(turn, g.weight));
      });
      g.turns = turns;
      arm.clavicle.updateWorldMatrix(false, true);
    }
    return Object.fromEntries(goals.map(g => [g.side, g.turns]));
  }

  // From 0 to 1, whether the targets bring the hands together, to clap, to hold
  // a mug or to lie in each other. Then they may touch as the targets say.
  function trust(goals, palm) {
    if (goals.length < 2) return 0;
    const [a, b] = goals.map(g => g.dir ? g.position.clone().addScaledVector(g.dir, palm) : g.position);
    return 1 - smoothstep(Math.min(a.distanceTo(b), a.distanceTo(goals[1].position), b.distanceTo(goals[0].position)), .14, .2);
  }

  // Joints, lengths and thickness of an arm as it stands.
  function snapshot({ axes, outline, goals }) {
    return { axes, outline, chest: r.chest.matrixWorld.clone(), trust: trust(goals, .08 * outline.scale), arms: limbs.map(({ side, arm, joints }) => {
      const g = goals.find(g => g.side === side);
      const shoulder = point(arm.upper), elbow = point(arm.lower), wrist = point(arm.hand);
      const reach = arm.dir.clone().applyQuaternion(rotation(arm.hand));
      const hinge = new Vector3(0, 1, 0).applyQuaternion(rotation(arm.upper).multiply(arm.upperOffset.clone().invert()));
      const hand = reach.multiplyScalar(joints.middle_01 ? point(joints.middle_01).distanceTo(wrist) : 0);
      const tips = [['middle_03', .15], ['index_03', .1], ['index_02', 0], ['pinky_03', .1]].map(([name, beyond]) => {
        const end = joints[name];
        return end ? point(end).sub(wrist).addScaledVector(hand, beyond) : hand;
      });
      const { index_01, pinky_01 } = joints, palm = index_01 && pinky_01 ? point(index_01).sub(point(pinky_01)).multiplyScalar(.6) : v();
      return { side, weight: g?.weight ?? 0, free: smoothstep(g?.weight ?? 0, 0, .3), shoulder, elbow, wrist, hinge,
        a: shoulder.distanceTo(elbow), b: elbow.distanceTo(wrist), hand, tips, palm };
    }) };
  }

  // The arms `x` of the way from one snapshot to the next, on the body of the
  // nearer one.
  function between(from, to, x) {
    const mix = (a, b) => a.isVector3 ? a.clone().lerp(b, x) : MathUtils.lerp(a, b, x);
    return { ...x < .5 ? from : to, trust: mix(from.trust, to.trust), arms: from.arms.map((a, i) => {
      const b = to.arms[i], arm = { ...a, tips: a.tips.map((tip, k) => mix(tip, b.tips[k])) };
      for (const key of ['weight', 'shoulder', 'elbow', 'wrist', 'hinge', 'hand', 'palm']) arm[key] = mix(a[key], b[key]);
      return Object.assign(arm, { free: smoothstep(arm.weight, 0, .3), a: arm.shoulder.distanceTo(arm.elbow), b: arm.elbow.distanceTo(arm.wrist) });
    }) };
  }

  // Rows [depth, eight slopes] for everything that is too close, given the
  // detours of both arms. `order` has for each group of parts the direction in
  // which the left arm passes the right one, if known. With `order.loose` only
  // parts that really cross are held to it. Everything closer than `margin` counts.
  function contacts({ axes, outline, arms, trust, press = sleeves[0] }, detour, order, report, margin = .02) {
    const h = 1e-4, change = [0, 0, 0, 0];
    arms.forEach((pose, i) => {
      const { now, next, de, dw } = work[i];
      const set = k => {
        for (let j = 0; j < 4; j++) change[j] = pose.free * (detour[4 * i + j] + (j === k ? h : 0));
        return change;
      };
      limb(pose, set(-1), axes, now);
      if (pose.free) for (let k = 0; k < 4; k++) {
        limb(pose, set(k), axes, next);
        de[k].subVectors(next.elbow, now.elbow).divideScalar(h);
        dw[k].subVectors(next.wrist, now.wrist).divideScalar(h);
      }
    });
    arms.forEach((pose, i) => {
      if (!pose.free) return;
      const { now, de, dw } = work[i], radii = squeezed(press)[pose.side[0]];
      for (const [n, [part, t]] of feelers.entries()) {
        const e = part === 'upper' ? t : part === 'lower' ? 1 - t : 0, w = part === 'upper' ? 0 : part === 'lower' ? t : 1;
        p.copy(pose.shoulder).multiplyScalar(1 - e - w).addScaledVector(now.elbow, e).addScaledVector(now.wrist, w);
        if (part === 'hand') p.addScaledVector(pose.hand, t);
        if (part === 'tip') p.add(pose.tips[t]);
        const radius = outline.scale * (part === 'tip' ? .65 * radii.hand : girth(radii, part, t));
        // A hand rests on the cloth. An arm presses it down.
        const depth = radius + air - body.distance(outline, p, normal, part === 'hand' || part === 'tip' ? body.dressed(onHand) : outline.table);
        // An arm at rest lies against the side of the chest by itself.
        const rest = part === 'upper' ? .012 : 0;
        if (depth - rest <= -margin) continue;
        const slopes = new Float64Array(8);
        for (let k = 0; k < 4; k++) slopes[4 * i + k] = -(e * normal.dot(de[k]) + w * normal.dot(dw[k]));
        report(depth - rest, slopes, pose.free, 'body', i * feelers.length + n);
      }
    });
    const [l, rr] = arms;
    if (!l.free && !rr.free) return;
    const pressedTo = { arm: squeezed(press), hand: squeezed(Math.max(press, underHand)) };
    for (const [x, y, group] of pairs) {
      const side = order[group];
      const [a, a1] = ends(work[0].now, l, x), [b, b1] = ends(work[1].now, rr, y);
      const c = closest(a, da.subVectors(a1, a), b, db.subVectors(b1, b), near), { s, t, gap } = c, meant = x === 'hand' || y === 'hand' ? trust : 0, inside = c.inside && !(meant && x === y);
      const radii = x === 'hand' || y === 'hand' ? pressedTo.hand : pressedTo.arm, thick = outline.scale * (girth(radii.l, x, s) + girth(radii.r, y, t)) + air;
      let distance = gap.length();
      if (inside && across(da, db, n) > .02) {
        // Two bones that cross can be pulled apart in two ways only.
        const along = side ? n.dot(side) : 0;
        if (Math.abs(along) > .3 ? along < 0 : n.dot(gap) < 0) n.negate();
        distance = gap.dot(n);
      } else {
        n.copy(gap).normalize();
        // Past the end of a bone, but on the wrong side of the other arm.
        if (side && n.dot(side) < -.6) { n.negate(); distance = -distance; }
      }
      let need = thick + spread(l, x, n) + spread(rr, y, n);
      if (meant && need > distance) {
        const [a, a1] = ends(l, l, x), [b, b1] = ends(rr, rr, y);
        need -= meant * (.01 + Math.max(0, need - closest(a, v().subVectors(a1, a), b, v().subVectors(b1, b), given).gap.length()));
      }
      if (need - distance <= -margin) continue;
      const slopes = new Float64Array(8);
      for (const [i, part, u, sign] of [[0, x, s, -1], [1, y, t, 1]]) {
        const e = part === 'upper' ? u : part === 'lower' ? 1 - u : 0, w = part === 'upper' ? 0 : part === 'lower' ? u : 1;
        for (let k = 0; k < 4; k++) slopes[4 * i + k] = arms[i].free ? sign * (e * n.dot(work[i].de[k]) + w * n.dot(work[i].dw[k])) : 0;
      }
      report(need - distance, slopes, Math.max(l.free, rr.free), 'arms', pairs.findIndex(p => p[0] === x && p[1] === y));
    }
  }

  // How far the left arm passes the right one in the direction `front`, in
  // metres. 0 where they do not cross or are far apart. No fixed direction tells the sides apart
  // while the forearms swing from hanging to folded or raised. So `front` turns
  // with the bones from one moment to the next, starting from any side. Where
  // the bones run into each other, a forearm belongs in front of an upper arm.
  function crossing({ axes, arms }, group, front) {
    let sum = 0, lead = true;
    for (const [x, y, own] of pairs) {
      if (own !== group) continue;
      const [a, a1] = ends(arms[0], arms[0], x), [b, b1] = ends(arms[1], arms[1], y);
      const { inside, gap } = closest(a, da.subVectors(a1, a), b, db.subVectors(b1, b), near), clear = across(da, db, n) > .1;
      if (n.dot(front) < 0) n.negate();
      if (clear && lead) front.copy(n);
      const depth = gap.dot(n);
      if (clear && inside && Math.abs(depth) < .2) sum += clamp(depth, -.1, .1) + .02 * [0, 1, -1][group] * n.dot(axes.z) || 1e-9;
      lead = false;
    }
    return sum;
  }

  // Turn the bones to the detour. The hand keeps its direction in the world.
  function detour({ axes, arms }, change) {
    arms.forEach((pose, i) => {
      if (!pose.free) return;
      const c = [0, 1, 2, 3].map(k => pose.free * change[4 * i + k]);
      if (c.every(x => Math.abs(x) < 1e-7)) return;
      const { arm } = limbs[i], from = limb(pose, [0, 0, 0, 0], axes, work[i].now), to = limb(pose, c, axes, work[i].next);
      const u = v().subVectors(from.elbow, pose.shoulder).normalize(), u1 = v().subVectors(to.elbow, pose.shoulder).normalize();
      const f = v().subVectors(from.wrist, from.elbow).normalize(), f1 = v().subVectors(to.wrist, to.elbow).normalize();
      const upper = rotation(arm.upper), lower = rotation(arm.lower), hand = rotation(arm.hand);
      orient(arm.upper, frame(u1, to.hinge).multiply(frame(u, from.hinge).invert()).multiply(upper));
      orient(arm.lower, frame(f1, to.hinge).multiply(frame(f, from.hinge).invert()).multiply(lower));
      orient(arm.hand, hand);
      arm.hand.updateWorldMatrix(false, true);
    });
  }

  // Elbow and wrist of both arms after a detour.
  const bent = ({ axes, arms }, change) => arms.map((pose, i) => {
    const { elbow, wrist } = limb(pose, [0, 1, 2, 3].map(k => pose.free * change[4 * i + k]), axes, work[i].next);
    return [elbow.clone(), wrist.clone()];
  });

  // Which way the left arm passes the right one after a detour, for each group
  // of parts that cross.
  function passing(moment, change) {
    const order = undecided(), at = moment.arms.map((pose, i) => {
      const out = limb(pose, [0, 1, 2, 3].map(k => pose.free * change[4 * i + k]), moment.axes, work[i].next);
      return part => ends(out, pose, part);
    });
    for (const [x, y, group] of pairs) {
      if (order[group]) continue;
      const [a, a1] = at[0](x), [b, b1] = at[1](y), { inside, gap } = closest(a, da.subVectors(a1, a), b, db.subVectors(b1, b), near);
      if (inside && gap.lengthSq() < .04 && across(da, db, n) > .1) order[group] = n.clone().multiplyScalar(n.dot(gap) < 0 ? -1 : 1);
    }
    return order;
  }

  // The detour that would leave the elbow and the wrist at these points, close
  // to the angle `near`.
  function remain({ axes, arms }, i, elbow, wrist, near) {
    const pose = arms[i], d = v().subVectors(wrist, pose.wrist), change = [0, d.dot(axes.x), d.dot(axes.y), d.dot(axes.z)];
    const { axis, pole } = limb(pose, change, axes, work[i].next), to = v().subVectors(elbow, pose.shoulder);
    to.addScaledVector(axis, -to.dot(axis));
    change[0] = to.length() < .01 ? near : near + wrap(Math.atan2(n.crossVectors(pole, to).dot(axis), pole.dot(to)) - near);
    return change;
  }

  function finish({ goals }, moment, change) {
    for (const { layers } of limbs) for (const l of layers) l.last = l.b.quaternion.equals(l.base) ? null : l.b.quaternion.clone();
    const depths = { body: Infinity, arms: Infinity };
    contacts(moment, change, undecided(), (depth, slopes, free, kind) => { depths[kind] = Math.min(depths[kind], air - depth); });
    const result = { bodyClearance: depths.body, armClearance: depths.arms };
    for (const g of goals) {
      const { arm } = g.limb, position = point(arm.hand), quaternion = rotation(arm.hand);
      result[g.side] = { position, quaternion, elbow: point(arm.lower), shoulder: point(arm.upper), weight: g.weight,
        positionError: position.distanceTo(g.position), orientationError: g.desired ? quaternion.angleTo(g.desired) : 0, swivel: g.result.swivel };
    }
    return result;
  }

  return { r, body, squeezed, begin, reach, snapshot, between, contacts, crossing, bent, passing, remain, detour, finish };
}

function share(turn, weight) {
  const half = Math.acos(clamp(turn.w, -1, 1)), s = Math.sin(half);
  if (s < 1e-6) return turn.set(turn.x * weight, turn.y * weight, turn.z * weight, 1).normalize();
  const k = Math.sin(half * weight) / s;
  return turn.set(turn.x * k, turn.y * k, turn.z * k, Math.cos(half * weight));
}

// What an elbow angle costs: effort, strained joints, and a forearm or elbow
// in the body. Every part grows gradually, so there is always a way out.
function appraise(crew, g, { axes, outline }) {
  const at = bender(g, g.circle, axes, true), { circle: c } = g, radii = crew.squeezed(sleeves[0])[g.side[0]], { scale } = outline;
  const p = v(), n = v();
  let preferred;
  if (g.elbowPole) {
    const hint = v().subVectors(g.elbowPole, c.centre), a = hint.dot(c.p), b = hint.dot(c.tangent);
    if (a * a + b * b > 1e-14) preferred = Math.atan2(b, a);
  }
  return angle => {
    const { elbow, strain, effort, w } = at(angle);
    let cost = preferred === undefined ? effort : .02 * effort + 3 * (1 - Math.cos(angle - preferred));
    cost += 8 * strain + 400 * strain ** 2 + 2 * w.excess + 12 * w.excess ** 2;
    for (const t of [0, .35, .7]) {
      const depth = scale * thickness(radii.lower, t) - .004 - crew.body.distance(outline, p.copy(elbow).lerp(c.wrist, t), n);
      if (depth > 0) cost += 15 * depth + 4000 * depth ** 2;
    }
    return cost;
  };
}

// Angle by which the reference for the elbow turns between two moments when
// the line from shoulder to wrist swings by the shortest way.
function drift(from, to) {
  const p = from.p.clone().applyQuaternion(q().setFromUnitVectors(from.axis, to.axis));
  return Math.atan2(p.dot(to.tangent), p.dot(to.p));
}

const uphill = (c, angle) => c.tangent.y * Math.cos(angle) - c.p.y * Math.sin(angle);

// Value, slope and curvature of the costs between the angles tried.
function read(costs, angle) {
  const grid = 2 * Math.PI / choices, x = (angle / grid % choices + choices) % choices, i = Math.floor(x), u = x - i, s = 1 - u;
  const [a, b, c, d] = [choices - 1, 0, 1, 2].map(j => costs[(i + j) % choices]);
  return [(s ** 3 * a + (4 - 6 * u * u + 3 * u ** 3) * b + (4 - 6 * s * s + 3 * s ** 3) * c + u ** 3 * d) / 6,
    (-s * s * a + (3 * u * u - 4 * u) * b + (4 * s - 3 * s * s) * c + u * u * d) / 2 / grid,
    (s * a + (3 * u - 2) * b + (3 * s - 2) * c + u * d) / grid ** 2];
}

// The cheapest elbow path through all moments, where turning costs as well.
// First over whole steps of the grid, which finds the way around obstacles,
// then as a smooth curve.
function followElbow(track, { count, dt, controls, w }) {
  if (!track.length) return null;
  const grid = 2 * Math.PI / choices, lambda = calm.swivel ** 2;
  let total = Float64Array.from(track[0].costs, x => x * dt);
  const back = [], turned = [0];
  for (let k = 1; k < track.length; k++) {
    const a = track[k - 1], b = track[k], gap = (b.k - a.k) * dt, next = new Float64Array(choices), from = new Int16Array(choices);
    turned.push(drift(a.circle, b.circle));
    for (let j = 0; j < choices; j++) {
      let best = Infinity;
      for (let i = 0; i < choices; i++) {
        const c = total[i] + lambda * wrap((j - i) * grid - turned[k]) ** 2 / gap;
        if (c < best) [best, from[j]] = [c, i];
      }
      next[j] = best + b.costs[j] * dt * (.1 + .9 * b.weight);
    }
    total = next;
    back.push(from);
  }
  const path = [total.indexOf(Math.min(...total))];
  for (const from of back.reverse()) path.unshift(from[path[0]]);
  const angles = [wrap(path[0] * grid)];
  for (let k = 1; k < path.length; k++) angles.push(angles[k - 1] + turned[k] + wrap((path[k] - path[k - 1]) * grid - turned[k]));

  const fit = createFit(controls, 1), out = new Float64Array(controls);
  const place = k => basis(Math.min(k * dt, (controls - 3) * knot - 1e-9), w);
  const value = k => { const i = place(k); return w[0] * out[i] + w[1] * out[i + 1] + w[2] * out[i + 2] + w[3] * out[i + 3]; };
  function pass(goal) {
    fit.clear();
    for (let k = 0; k < count; k++) fit.add(place(k), w.subarray(8), 0, calm.bend ** 4 * dt);
    track.forEach((moment, n) => {
      const { k, weight } = moment, i = place(k), [angle, stiff] = goal(moment, n);
      fit.add(i, w, angle, .5 * stiff * dt * (.1 + .9 * weight));
      if (n) fit.add(i, w.subarray(4), turned[n] / ((k - track[n - 1].k) * dt), lambda * dt);
    });
    fit.solve(out);
  }
  pass((_, n) => [angles[n], 20]);
  for (let turn = 0; turn < 12; turn++) {
    pass(({ k, costs }) => {
      const angle = value(k), [, slope, bend] = read(costs, angle), stiff = Math.max(1, bend);
      return [angle - clamp(slope / stiff, -.25, .25), stiff];
    });
  }
  if (track.some(m => m.bias)) {
    const now = track.map(m => value(m.k)), up = Math.sign(track.reduce((sum, m, n) => sum + m.weight * uphill(m.circle, now[n]), 0)) || track[0].sign;
    pass((m, n) => [now[n] + up * m.bias, 200]);
  }
  return out;
}

// Decide for each crossing of the arms on which side one passes the other: the
// side it is on for most of it. While any parts cross, a gap in the crossing of
// others does not end theirs. Neither does a brief moment apart.
function passes(crew, moments, dt) {
  const order = moments.map(undecided), groups = order[0].map((_, i) => i), early = Math.round(.07 / dt), n = moments.length;
  const crossed = moments.map(m => groups.some(i => crew.crossing(m, i, v())));
  for (let start = 0; start < n; start++) {
    if (!crossed[start]) continue;
    let end = start;
    for (let k = start; k < n && (k - end) * dt < .2; k++) if (crossed[k]) end = k;
    for (const i of groups) {
      const front = v(), fronts = [];
      let sum = 0, from = 0, to = -1;
      for (let k = start; k <= end; k++) {
        const depth = crew.crossing(moments[k], i, front);
        fronts.push(front.clone());
        if (!depth) continue;
        if (to < 0) from = k;
        to = k;
        sum += depth;
      }
      // They part before they meet.
      if (to >= 0) for (let k = Math.max(0, from - early); k <= Math.min(n - 1, to + early); k++) {
        order[k][i] ??= fronts[clamp(k, from, to) - start].clone().multiplyScalar(Math.sign(sum) || 1);
      }
    }
    start = end;
  }
  return order;
}

// Smooth detours of both arms that keep them out of the body and of each
// other. Gauss-Newton over the whole reach at once, with steps that grow
// while they help and shrink when they do not.
function makeWay(crew, moments, { order, start = [], from }, { dt, controls, w }, firmness = firm) {
  const size = 8 * controls, still = createFit(controls, 8), near = createFit(controls, 8), row = new Float64Array(32), c = new Float64Array(8);
  const at = k => basis(Math.min(k * dt, (controls - 3) * knot - 1e-9), w);
  const prices = [0, 1, 2, 3, 4, 5, 6, 7].map(j => (j % 4 ? 1 : elbowPrice ** 2) * dt);
  // What a detour costs by itself is the same in every round.
  moments.forEach((_, k) => {
    const i = at(k);
    prices.forEach((price, j) => {
      for (const [o, weight] of [[0, 1], [4, calm.detour ** 2], [8, calm.ease ** 4]]) {
        row.fill(0);
        for (let a = 0; a < 4; a++) row[8 * a + j] = w[o + a];
        still.add(i, row, 0, weight * price);
        if (!o) near.add(i, row, 0, price);
      }
    });
  });
  function look(x) {
    const fit = still.copy();
    let clash = 0;
    moments.forEach((moment, k) => {
      const i = at(k);
      for (let j = 0; j < 8; j++) c[j] = w[0] * x[8 * i + j] + w[1] * x[8 * i + 8 + j] + w[2] * x[8 * i + 16 + j] + w[3] * x[8 * i + 24 + j];
      crew.contacts(moment, c, order[k], (depth, slopes, free) => {
        if (depth <= 0) return;
        clash += firmness * free * dt * depth * depth;
        let goal = -depth;
        for (let j = 0; j < 8; j++) {
          goal += slopes[j] * c[j];
          for (let a = 0; a < 4; a++) row[8 * a + j] = w[a] * slopes[j];
        }
        fit.add(i, row, goal, firmness * free * dt);
      });
      // A dodge that turns the elbow far from where it would go looks worse than
      // sleeves that touch.
      for (const j of [0, 4]) {
        const far = c[j] - clamp(c[j], -turning, turning);
        if (!far) continue;
        clash += firm * elbowPrice ** 2 * dt * far * far;
        row.fill(0);
        for (let a = 0; a < 4; a++) row[8 * a + j] = w[a];
        fit.add(i, row, c[j] - far, firm * elbowPrice ** 2 * dt);
      }
    });
    return { x, fit, clash, cost: clash + still.energy(x) };
  }
  // A path to start from, given moment by moment.
  function follow() {
    const fit = still.copy();
    start.forEach((c, k) => {
      const i = at(k);
      for (let j = 0; j < 8; j++) {
        const { free } = moments[k].arms[j >> 2];
        if (free < .1) continue;
        row.fill(0);
        for (let a = 0; a < 4; a++) row[8 * a + j] = w[a];
        fit.add(i, row, c[j] / free, 100 * prices[j]);
      }
    });
    return fit.solve(new Float64Array(size));
  }
  let best = look(from ?? (start.length ? follow() : new Float64Array(size))), damping = 20;
  for (let turn = 0; turn < 40 && best.cost > 1e-12 && damping < 1e5; turn++) {
    const next = look(best.fit.copy().lean(near, damping, best.x).solve(new Float64Array(size)));
    const gain = best.cost - next.cost;
    if (gain > 0) best = next;
    damping *= gain > 0 ? .4 : 5;
    if (gain >= 0 && gain < 1e-4 * best.cost) break;
  }
  return best;
}

export function planArmMotion(skeleton, targets, { from = 0, to, pose, step = 1 / 30, ...options } = {}) {
  if (typeof targets !== 'function') throw new TypeError('Expected targets as a function of seconds');
  if (!Number.isFinite(from) || !(to > from) || !(step > 0)) throw new RangeError('Expected from < to in seconds and a positive step');
  const crew = createCrew(skeleton, options), count = Math.max(2, Math.ceil((to - from) / step) + 1), dt = (to - from) / (count - 1);
  const saved = skeleton.bones.map(b => [b, b.quaternion.clone(), b.position.clone()]);
  const time = k => from + k * dt;
  const controls = Math.floor((to - from) / knot + 1e-9) + 4;
  const w = new Float64Array(12);

  // First what each elbow angle would cost at each moment.
  const tracks = { left: [], right: [] };
  for (let k = 0; k < count; k++) {
    pose?.(time(k));
    const scene = crew.begin(targets(time(k)));
    for (const g of scene.goals) {
      const cost = appraise(crew, g, scene);
      tracks[g.side].push({ k, circle: g.circle, weight: g.weight, bias: g.swivelBias, sign: g.arm.sign,
        costs: Float64Array.from({ length: choices }, (_, i) => cost(i * 2 * Math.PI / choices)) });
    }
  }
  const angles = {};
  for (const side of sides) angles[side] = followElbow(tracks[side], { count, dt, controls, w });

  // Then the poses along the elbow's path, and the detours they need.
  // An arm in a hurry could pass through the other one from one pose to the
  // next, so contacts are also felt in between.
  const moments = [], turns = [], beat = dt / 2;
  let last = null;
  for (let k = 0; k < count; k++) {
    pose?.(time(k));
    const scene = crew.begin(targets(time(k)));
    last = { ...last, ...crew.reach(scene, at(angles, time(k) - from), last) };
    turns.push(last);
    const now = crew.snapshot(scene);
    if (k) moments.push(crew.between(moments.at(-1), now, .5));
    moments.push(now);
  }
  const order = passes(crew, moments, beat);
  let way;
  // Not every choice of sides leaves a way through. If the arms still press
  // into each other or dodge wildly, feel the way instead, forwards and
  // backwards in time, or try the other sides. If nothing helps, the sleeves are
  // too thick for the pose and flatten.
  const swapped = swap => ({ order: order.map(row => row.map((side, i) => side && swap.includes(i) ? side.clone().negate() : side)) });
  const felt = back => list => {
    const guard = createGuard(crew), start = [], order = [];
    for (let n = 0; n < list.length; n++) {
      const k = back ? list.length - 1 - n : n, now = guard.step(list[k], n ? beat : 0);
      start[k] = guard.detour.slice();
      order[k] = crew.passing(now, guard.detour);
    }
    return { start, order };
  };
  const tries = [() => ({ order }), felt(false), felt(true), ...[[1], [2], [0], [0, 1], [0, 2]].map(swap => () => swapped(swap))];
  search: for (const press of sleeves) {
    const list = moments.map(m => ({ ...m, press, outline: { ...m.outline, table: crew.body.dressed(press) } }));
    way = null;
    for (const attempt of tries) {
      const path = attempt(list), other = makeWay(crew, list, path, { dt: beat, controls, w });
      if (!way || other.cost < way.cost) way = Object.assign(other, { list, order: path.order });
      if (way.clash < .004 * (to - from) && way.cost < .085 * (to - from)) break search;
    }
  }
  // Then squeeze out what overlap is left.
  if (way.clash > 1e-5) way = makeWay(crew, way.list, { order: way.order, from: way.x }, { dt: beat, controls, w }, 10 * firm);
  const change = way.x;
  for (const [b, turn, place] of saved) {
    b.quaternion.copy(turn);
    b.position.copy(place);
  }
  crew.r.pelvis.updateWorldMatrix(true, true);

  function at(paths, t) {
    const i = basis(clamp(t, 0, (controls - 3) * knot - 1e-9), w), out = {};
    for (const side of sides) if (paths[side]) out[side] = [0, 1, 2, 3].reduce((sum, a) => sum + w[a] * paths[side][i + a], 0);
    return out;
  }

  return {
    from, to,
    // Set the arms for this moment. The figure must already stand in its pose.
    solve(t) {
      if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
      const s = clamp(t, from, to) - from, k = Math.round(s / dt), scene = crew.begin(targets(clamp(t, from, to)));
      const bends = at(angles, s);
      for (const g of scene.goals) bends[g.side] ??= 0;
      crew.reach(scene, bends, turns[k]);
      const moment = crew.snapshot(scene), i = basis(Math.min(s, (controls - 3) * knot - 1e-9), w), c = new Float64Array(8);
      for (let j = 0; j < 8; j++) for (let a = 0; a < 4; a++) c[j] += w[a] * change[8 * (i + a) + j];
      crew.detour(moment, c);
      return crew.finish(scene, moment, c);
    },
  };
}

// A critically damped spring over dt, exact for a target that stands still.
function chase(x, vel, goal, rate, dt) {
  const e = Math.exp(-rate * dt), d = x - goal, k = vel + rate * d;
  return [goal + (d + k * dt) * e, (vel - rate * k * dt) * e];
}

// Two arms that find their way from moment to moment, not knowing the next. The
// other arm is a wall: a hand that runs into it slides along it or waits.
function createGuard(crew) {
  const detour = new Float64Array(8), speed = new Float64Array(8), aim = new Float64Array(8);
  let seen = null, held = null;

  // One detour round the body that does for all these moments, starting from the
  // last one.
  function around(moments) {
    const look = x => {
      const fit = Array.from({ length: 8 }, (_, i) => Float64Array.from({ length: 9 }, (_, j) => i === j ? i % 4 ? 1 : elbowPrice ** 2 : 0));
      let cost = x.reduce((sum, y, i) => sum + fit[i][i] * y * y, 0);
      for (const moment of moments) crew.contacts(moment, x, undecided(), (depth, slopes, free, kind) => {
        if (depth <= 0 || kind !== 'body') return;
        cost += firm * free * depth * depth;
        const goal = slopes.reduce((sum, y, j) => sum + y * x[j], -depth);
        for (let i = 0; i < 8; i++) {
          fit[i][8] += firm * free * slopes[i] * goal;
          for (let j = 0; j < 8; j++) fit[i][j] += firm * free * slopes[i] * slopes[j];
        }
      });
      return { x, fit, cost };
    };
    let best = look(aim.slice()), damping = 1;
    for (let turn = 0; turn < 30 && best.cost > 1e-9; turn++) {
      const next = look(Float64Array.from(eliminate(best.fit.map((row, i) => {
        const out = row.slice(), pull = damping * (i % 4 ? 1 : elbowPrice ** 2);
        out[i] += pull;
        out[8] += pull * best.x[i];
        return out;
      }))));
      const gain = best.cost - next.cost;
      if (gain > 0) best = next;
      damping *= gain > 0 ? .2 : 8;
      if (gain >= 0 && gain < 1e-5 * best.cost) break;
    }
    aim.set(best.x);
    return best.x;
  }

  // Where the arms will be when a detour that starts now has taken hold.
  function foresee(moment, before, dt, ahead) {
    if (!before || !dt) return moment;
    const lead = ahead / dt;
    return { ...moment, arms: moment.arms.map((pose, i) => {
      const next = { ...pose };
      for (const key of ['shoulder', 'elbow', 'wrist']) next[key] = v().subVectors(pose[key], before.arms[i][key]).multiplyScalar(lead).add(pose[key]);
      return next;
    }) };
  }

  // The detours that suit this moment, if the other arm were not there.
  function wanted(present, dt) {
    const goal = around([present, foresee(present, seen, dt, .07)]);
    seen = present;
    return goal.map((x, i) => present.arms[i >> 2].free * clamp(x, i % 4 ? -.2 : -1.2, i % 4 ? .2 : 1.2));
  }

  // From where the arms are towards where they would be, in small steps, each
  // as near to it as the other arm allows. Arms slow down before they touch.
  function advance(moment, from, to, goal, dt) {
    const brake = Math.exp(-dt / .05), gaps = new Array(pairs.length).fill(-reachable);
    crew.contacts(moment, from, undecided(), (depth, slopes, free, kind, id) => { if (kind === 'arms') gaps[id] = depth; }, reachable);
    const limits = gaps.map(depth => depth < 0 ? depth * brake : Math.max(0, depth - 1.5 * dt));
    const rows = [], floor = new Map(), mass = to.map((_, i) => (i % 4 ? 1 : .15 ** 2));
    // As deep into the body as they were or would like to be, but no deeper.
    for (const [detour, back] of [[goal, 0], [from, dt]]) crew.contacts(moment, detour, undecided(), (depth, slopes, free, kind, id) => {
      if (kind === 'body') floor.set(id, Math.max(floor.get(id) ?? .005, depth - back));
    }, 0);
    let x = Float64Array.from(from), clear = true;
    for (let turn = 0; turn < 12; turn++) {
      rows.length = 0;
      crew.contacts(moment, x, undecided(), (depth, slopes, free, kind, id) => {
        const slack = kind === 'body' ? floor.get(id) ?? .005 : limits[id];
        rows.push({ slopes, room: slack - depth, load: 0, give: slopes.reduce((sum, y, i) => sum + y * y / mass[i], 0) });
      }, reachable);
      let pace = 1;
      for (const i of [0, 4]) {
        const far = Math.hypot(.25 * (to[i] - x[i]), to[i + 1] - x[i + 1], to[i + 2] - x[i + 2], to[i + 3] - x[i + 3]);
        pace = Math.min(pace, .025 / Math.max(far, 1e-9));
      }
      const next = x.map((y, i) => y + pace * (to[i] - y));
      for (let round = 0; round < 40; round++) for (const row of rows) {
        let over = -row.room;
        for (let i = 0; i < 8; i++) over += row.slopes[i] * (next[i] - x[i]);
        const load = Math.max(0, row.load + over / row.give), more = load - row.load;
        row.load = load;
        if (more) for (let i = 0; i < 8; i++) next[i] -= more * row.slopes[i] / mass[i];
      }
      if (rows.some(row => row.load)) clear = false;
      const moved = Math.max(...next.map((y, i) => Math.abs(y - x[i]) * (i % 4 ? 1 : .25)));
      x = next;
      if (pace === 1 && (clear || moved < 2e-4)) break;
    }
    return x;
  }

  // The detour for the moment `dt` seconds after the last one. The arms take
  // it from the moment that comes back.
  function step(present, dt) {
    const goal = wanted(present, dt), arms = present.arms;
    if (!held) detour.set(goal);
    const moment = { ...present, arms: arms.map((pose, i) => ({ ...pose, free: pose.weight || detour.subarray(4 * i, 4 * i + 4).some(x => Math.abs(x) > 1e-5) ? 1 : 0 })) };
    // After a cut there is no way there to mind, so the arms start out apart.
    if (!held) detour.set(advance(moment, goal, goal, goal, Infinity));
    else {
      const old = detour.slice();
      for (let i = 0; i < 8; i++) {
        const far = i % 4 ? .06 : .3;
        [detour[i], speed[i]] = chase(old[i], speed[i], old[i] + clamp(goal[i] - old[i], -far, far), 25, dt);
      }
      const from = moment.arms.flatMap(({ free }, i) => free ? crew.remain(moment, i, ...held[i].map(p => p.clone().applyMatrix4(present.chest)), old[4 * i]) : [0, 0, 0, 0]);
      advance(moment, from, detour.slice(), goal, dt).forEach((x, i) => {
        if (dt) speed[i] += (x - detour[i]) / dt;
        detour[i] = x;
      });
    }
    const back = present.chest.clone().invert();
    held = crew.bent(moment, detour).map(list => list.map(p => p.applyMatrix4(back)));
    return moment;
  }

  return {
    detour, step,
    idle: () => !detour.some(x => Math.abs(x) > 1e-5),
    forget() {
      seen = held = null;
      for (const list of [detour, speed, aim]) list.fill(0);
    },
  };
}

// The same for targets that are not known ahead: a hand that follows a
// pointer or a tracker. The elbow and the detours chase the best answer for
// this moment with limited speed, so a step half as long moves half as far.
// The other arm is a wall: a hand that finds it in its way slides along it or
// waits, and catches up when the way is free.
export function createArmMotion(skeleton, options = {}) {
  const crew = createCrew(skeleton, options), state = { left: null, right: null }, lost = { left: null, right: null };
  const guard = createGuard(crew);
  let turns = null;

  // A tracker can lose a hand for a moment. The last target then stays for a
  // fifth of a second before the arm sinks back, and takes hold again gently.
  function remember(targets, dt) {
    const found = {};
    for (const side of sides) {
      const target = targets?.[side] ?? targets?.['hand_' + side[0]], last = lost[side];
      if (target) lost[side] = { target: { ...target }, away: 0, grip: Math.min(1, last ? last.grip + dt / .3 : 1) };
      else if (last) {
        last.away += dt;
        if (last.away > .2) last.grip -= Math.min(dt, last.away - .2) / .5;
        if (!(last.grip > 0) || !last.target.weight && last.target.weight !== undefined) lost[side] = null;
      }
      const now = lost[side];
      if (now) found[side] = { ...now.target, weight: (now.target.weight ?? 1) * ease(now.grip) };
    }
    return found;
  }

  function elbow(g, scene, dt) {
    const cost = appraise(crew, g, scene), n = 24, grid = 2 * Math.PI / n, old = state[g.side], c = g.circle;
    const costs = Array.from({ length: n }, (_, i) => cost(i * grid)), here = old ? old.angle + drift(old.circle, c) : 0;
    let best = Infinity, goal = 0;
    for (let i = 0; i < n; i++) {
      const a = costs[(i + n - 1) % n], b = costs[i], d = costs[(i + 1) % n];
      if (b > a || b > d) continue;
      const angle = (i + clamp(.5 * (a - d) / Math.max(1e-9, a - 2 * b + d), -.5, .5)) * grid;
      if (!old) {
        if (b < best) [best, goal] = [b, angle];
        continue;
      }
      // Another way to hold the elbow must be worth the trip, and the trip may
      // go either way round. What stands in the way counts by its height.
      const near = wrap(angle - here);
      for (const way of [near, near - Math.sign(near || 1) * 2 * Math.PI]) {
        let hill = 0;
        for (let x = grid; x < Math.abs(way); x += grid) hill += grid * Math.max(0, costs[(Math.round((here + Math.sign(way) * x) / grid) % n + n) % n] - b);
        const value = b + .4 * way * way + hill;
        if (value < best) [best, goal] = [value, here + way];
      }
    }
    if (g.swivelBias) goal += g.swivelBias * (Math.sign(uphill(c, goal)) || g.arm.sign);
    if (!old) return state[g.side] = { angle: wrap(goal), speed: 0, circle: c };
    const [angle, speed] = chase(here, old.speed, here + clamp(goal - here, -.6, .6), 10, dt);
    return state[g.side] = { angle, speed, circle: c };
  }

  return {
    // Set the arms, `dt` seconds after the call before.
    solve(targets, dt) {
      if (!(dt >= 0) || !Number.isFinite(dt)) throw new RangeError('Expected dt in seconds');
      const scene = crew.begin(remember(targets, dt)), bends = {};
      for (const side of sides) if (!scene.goals.some(g => g.side === side)) state[side] = null;
      for (const g of scene.goals) bends[g.side] = elbow(g, scene, dt).angle;
      turns = { ...turns, ...crew.reach(scene, bends, turns) };
      const moment = crew.snapshot(scene);
      // Without targets the arms are the caller's, once they are back.
      if (!scene.goals.length && guard.idle()) {
        turns = null;
        guard.forget();
        return crew.finish(scene, moment, guard.detour);
      }
      const now = guard.step(moment, dt);
      crew.detour(now, guard.detour);
      return crew.finish(scene, now, guard.detour);
    },
    // Forget the motion so far, as after a cut.
    reset() {
      state.left = state.right = lost.left = lost.right = turns = null;
      guard.forget();
    },
  };
}

function eliminate(m) {
  const n = m.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) if (j !== i) {
    const f = m[j][i] / m[i][i];
    if (f) for (let k = i; k <= n; k++) m[j][k] -= f * m[i][k];
  }
  return m.map((row, i) => row[n] / row[i]);
}
