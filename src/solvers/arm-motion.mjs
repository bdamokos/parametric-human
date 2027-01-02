// Arms that move through time. hand-ik.mjs answers one instant and may pick
// another elbow for the next. Here the elbow follows one path through the
// whole reach, and both arms give way to the body and to each other.
// World metres, seconds and radians.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { createBodyEnvelope, pressed, thickness } from '../shared/body-envelope.mjs';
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
// What a forearm that turns back from one stop to the other costs, and how many
// times more a turn of the elbow costs on the ways tried to avoid it. Such a way
// is worth it where the arm turns at most this part as fast.
const rewind = 1000, patient = [3, 10], worth = .5;
const haste = 1; // metres a second at which a contact may push an arm
const reachable = .1; // metres at which a live arm begins to mind the other one
const approach = .12; // metres from which a live hand comes down on the other arm
const patience = .3; // seconds that a live arm waits behind the body before it cuts through
// A detour in metres costs its square. A contact costs this many times more.
const firm = 400, air = .003;
// So does each metre that a hand is kept from a place it is meant to touch.
const steady = 4000;
// Metres a second above which a wrist gives way in time as well, unless its
// target is that fast, and the price of a second at one metre a second more.
const brisk = 1.9, hurry = .5;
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
    goals[side] = { ...copied(target), weight: Math.min(1, weight) };
  }
  return goals;
}

// Accept the plain lists of a channel mixer, and callers who use one vector
// over and over. `over` holds the target below while the owner changes.
function copied(target) {
  const goal = { ...target };
  for (const key of ['position', 'palmNormal', 'fingerDir', 'elbowPole', 'force', 'quaternion']) {
    if (Array.isArray(goal[key])) goal[key] = (key === 'quaternion' ? q() : v()).fromArray(goal[key]);
    else if (goal[key]?.clone) goal[key] = goal[key].clone();
  }
  if (goal.over) goal.over = copied(goal.over);
  return goal;
}
const onJoint = target => Boolean(target?.frame || target?.over);

// The base pose of the arms, whoever set it. Our own result is taken off
// again first, so solving twice changes nothing.
function createLimbs(r) {
  return sides.map(side => {
    const arm = r[side[0]], { hinges } = arm.model, digits = hinges.flatMap(h => [h.bone, h.helper]).filter(Boolean);
    return { side, arm, joints: Object.fromEntries(hinges.map(h => [h.name, h.bone])), digits,
      layers: [arm.clavicle, arm.scapula, arm.upper, arm.lower, arm.hand, ...digits].map(b => ({ b, base: q(), last: null })) };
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

  // A target given in the space of a joint, where that joint is now.
  function placed({ over, share = 1, ...target }) {
    if (over) {
      const a = placed(over), b = placed(target), out = { ...b, position: a.position.lerp(b.position, share), contact: MathUtils.lerp(a.contact ?? 0, b.contact ?? 0, share) };
      if (a.force || b.force) out.force = (a.force ?? v()).clone().lerp(b.force ?? v(), share);
      if (a.shoulder || b.shoulder) out.shoulder = Object.fromEntries(['lift', 'protract'].map(key => [key, MathUtils.lerp(a.shoulder?.[key] ?? 0, b.shoulder?.[key] ?? 0, share)]));
      if (a.quaternion && b.quaternion) out.quaternion = a.quaternion.slerp(b.quaternion, share);
      for (const key of ['palmNormal', 'fingerDir', 'elbowPole']) if (a[key] && b[key]) out[key] = a[key].lerp(b[key], share);
      return out;
    }
    if (!target.frame) return { ...target, position: target.position.clone() };
    const joint = r.bones[target.frame], turn = rotation(joint), now = { ...target, position: target.position.clone().applyMatrix4(joint.matrixWorld) };
    if (target.quaternion) now.quaternion = turn.clone().multiply(target.quaternion);
    for (const key of ['palmNormal', 'fingerDir']) if (target[key]) now[key] = target[key].clone().applyQuaternion(turn);
    if (target.elbowPole) now.elbowPole = target.elbowPole.clone().applyMatrix4((target.elbowFrame ? r.bones[target.elbowFrame] : joint).matrixWorld);
    return now;
  }

  // The joints that a target sits on, and the share of each.
  const seats = ({ over, share = 1, frame }, part = 1) => [...frame ? [{ frame, share: part * (over ? share : 1) }] : [], ...over ? seats(over, part * (1 - share)) : []];

  // The arm that carries this joint, and which part of it.
  function carrier(name) {
    if (!r.bones[name]) throw new RangeError('Unknown joint ' + name);
    for (const l of limbs) for (let b = r.bones[name]; b; b = b.parent) {
      const part = ['clavicle', 'scapula', 'upper', 'lower', 'hand'].find(key => l.arm[key] === b);
      if (part) return { side: l.side, part };
    }
    return null;
  }

  // Aim at a target that moves with a joint once that joint has its place.
  function aim(g, axes) {
    const { position, desired, dir, normal } = request(g.arm, placed(g.asked));
    Object.assign(g, { position, desired, dir, normal });
    collar(g, axes);
    g.circle = circle(g, g.position, axes);
  }

  // Everything about this instant that does not depend on the elbows. An arm
  // whose target the other arm carries comes last.
  function begin(targets) {
    base();
    const goals = targetsOf(targets), list = [];
    if (sides.some(side => onJoint(goals[side]))) r.pelvis.updateWorldMatrix(true, true);
    for (const l of limbs) {
      const asked = goals[l.side];
      if (!asked) continue;
      const by = seats(asked).map(seat => ({ ...carrier(seat.frame), share: seat.share })).filter(seat => seat.side), now = onJoint(asked) ? placed(asked) : asked, g = request(l.arm, now);
      if (by.some(seat => seat.side === l.side)) throw new RangeError('A hand cannot follow its own arm');
      Object.assign(g, { side: l.side, limb: l, asked, carried: by.length && goals[by[0].side] ? by : null, contact: clamp(now.contact ?? 0, 0, 1) * smoothstep(asked.weight, .8, 1) });
      list.push(g);
    }
    if (list[0]?.carried) list.reverse();
    if (list[0]?.carried) throw new RangeError('Two hands cannot follow each other');
    // Lean for a carried hand as far as for the arm that carries it.
    if (list[1]?.carried) list[1].position.lerp(list[0].position, list[1].carried.reduce((sum, seat) => sum + seat.share, 0));
    if (list.length) setup(r, list, options.spine !== false, options.spineWeight);
    else r.pelvis.updateWorldMatrix(true, true);
    const axes = bodyAxes(r), outline = feel();
    for (const g of list) {
      if (onJoint(g.asked)) aim(g, axes);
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
      if (g.carried) aim(g, axes);
      collar(g, axes, bender(g, g.circle, axes, true)(angle));
      const c = circle(g, g.position, axes), s = bender(g, c, axes, true)(angle);
      g.result = place(g, { u: s.u, f: s.f, h: s.h, w: s.w, axial: s.axial, angle, elbowFlex: c.elbowFlex }, []);
      const turns = [];
      layers.forEach(({ b, base: from }, i) => {
        if (i > 4 && !g.grasp) return;
        const to = b.quaternion.clone(), turn = from.clone().invert().multiply(to);
        // While the hand stays all the way there, the pose is the same either way round.
        // The shorter one then keeps the arm from unwinding as it lets go.
        const before = (g.weight < 1 || !last?.[g.side]?.full) && last?.[g.side]?.[i];
        if (before ? turn.dot(before) < 0 : turn.w < 0) turn.set(-turn.x, -turn.y, -turn.z, -turn.w);
        turns.push(turn.clone());
        if (g.weight < 1) b.quaternion.copy(from).multiply(share(turn, g.weight));
      });
      turns.full = g.weight >= 1;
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

  // Joints and lengths of an arm as it stands.
  function stance({ arm, joints }) {
    const shoulder = point(arm.upper), elbow = point(arm.lower), wrist = point(arm.hand);
    const reach = arm.dir.clone().applyQuaternion(rotation(arm.hand));
    const hinge = new Vector3(0, 1, 0).applyQuaternion(rotation(arm.upper).multiply(arm.upperOffset.clone().invert()));
    const hand = reach.multiplyScalar(joints.middle_01 ? point(joints.middle_01).distanceTo(wrist) : 0);
    const tips = [['middle_03', .15], ['index_03', .1], ['index_02', 0], ['pinky_03', .1]].map(([name, beyond]) => {
      const end = joints[name];
      return end ? point(end).sub(wrist).addScaledVector(hand, beyond) : hand;
    });
    const { index_01, pinky_01 } = joints, palm = index_01 && pinky_01 ? point(index_01).sub(point(pinky_01)).multiplyScalar(.6) : v();
    return { shoulder, elbow, wrist, hinge, a: shoulder.distanceTo(elbow), b: elbow.distanceTo(wrist), hand, tips, palm };
  }

  // Both arms, the body and what the targets ask, as they stand.
  function snapshot({ axes, outline, goals }) {
    // Where along the other arm the target of a carried hand lies.
    const lever = (g, { side, part }) => {
      const { arm } = limbs.find(l => l.side === side), [a, b] = part === 'upper' ? [arm.upper, arm.lower] : [arm.lower, arm.hand];
      if (part === 'clavicle' || part === 'scapula') return [0, 0];
      if (part === 'hand') return [0, 1];
      const from = point(a), along = point(b).sub(from), t = clamp(g.position.clone().sub(from).dot(along) / along.lengthSq(), 0, 1);
      return part === 'upper' ? [t, 0] : [1 - t, t];
    };
    const levers = g => g.carried.reduce((sum, seat) => lever(g, seat).map((x, i) => sum[i] + seat.share * x), [0, 0]);
    return { axes, outline, chest: r.chest.matrixWorld.clone(), trust: trust(goals, .08 * outline.scale), arms: limbs.map(l => {
      const g = goals.find(g => g.side === l.side), weight = g?.weight ?? 0;
      return { side: l.side, weight, contact: g?.contact ?? 0, carried: g?.carried ? levers(g) : null, lands: g?.carried && g.normal ? { share: g.carried.reduce((sum, seat) => sum + seat.share, 0), on: g.position.clone(), away: g.normal.clone().negate() } : null, free: smoothstep(weight, 0, .3), ...stance(l) };
    }) };
  }

  // The arms `x` of the way from one snapshot to the next, on the body of the
  // nearer one.
  function between(from, to, x) {
    const mix = (a, b) => a.isVector3 ? a.clone().lerp(b, x) : MathUtils.lerp(a, b, x);
    return { ...x < .5 ? from : to, trust: mix(from.trust, to.trust), arms: from.arms.map((a, i) => {
      const b = to.arms[i], arm = { ...a, tips: a.tips.map((tip, k) => mix(tip, b.tips[k])) };
      for (const key of ['weight', 'contact', 'shoulder', 'elbow', 'wrist', 'hinge', 'hand', 'palm']) arm[key] = mix(a[key], b[key]);
      return Object.assign(arm, { free: smoothstep(arm.weight, 0, .3), a: arm.shoulder.distanceTo(arm.elbow), b: arm.elbow.distanceTo(arm.wrist) });
    }) };
  }

  // How far each arm is changed in all, when a hand goes along with the arm
  // that carries its target.
  function whole({ axes, arms }, detour) {
    const all = Float64Array.from(detour, (x, i) => arms[i >> 2].free * x), j = arms.findIndex(pose => pose.carried);
    if (j < 0) return all;
    const i = 1 - j, [e, w] = arms[j].carried, still = limb(arms[i], [0, 0, 0, 0], axes, work[i].next), elbow = still.elbow.clone(), wrist = still.wrist.clone();
    const now = limb(arms[i], all.subarray(4 * i, 4 * i + 4), axes, work[i].next), shift = now.elbow.clone().sub(elbow).multiplyScalar(e).addScaledVector(now.wrist.clone().sub(wrist), w);
    ['x', 'y', 'z'].forEach((axis, k) => { all[4 * j + 1 + k] += arms[j].weight * shift.dot(axes[axis]); });
    return all;
  }

  // Rows [depth, eight slopes] for everything that is too close, given the
  // detours of both arms. `order` has for each group of parts the direction in
  // which the left arm passes the right one, if known. With `order.loose` only
  // parts that really cross are held to it. Everything closer than `margin` counts.
  // Arms that were `laid` round each other by their targets meet the body alone.
  function contacts({ axes, outline, arms, trust, laid, press = sleeves[0] }, detour, order, report, margin = .02) {
    const h = 1e-4, change = [0, 0, 0, 0], all = whole({ axes, arms }, detour), rider = arms.findIndex(pose => pose.carried);
    // How a point of arm i moves along `n` with each of the eight numbers.
    const lean = (slopes, i, e, w, n, sign) => {
      for (let k = 0; k < 4; k++) slopes[4 * i + k] += arms[i].free ? sign * (e * n.dot(work[i].de[k]) + w * n.dot(work[i].dw[k])) : 0;
      if (i !== rider || !arms[1 - i].free || arms[i].free < 1e-6) return;
      const { de, dw } = work[1 - i], [ce, cw] = arms[i].carried, along = arms[i].weight / arms[i].free;
      for (let k = 0; k < 4; k++) for (const [a, axis] of [axes.x, axes.y, axes.z].entries()) slopes[4 * (1 - i) + k] += along * slopes[4 * i + 1 + a] * (ce * axis.dot(de[k]) + cw * axis.dot(dw[k]));
    };
    arms.forEach((pose, i) => {
      const { now, next, de, dw } = work[i];
      const set = k => {
        for (let j = 0; j < 4; j++) change[j] = all[4 * i + j] + pose.free * (j === k ? h : 0);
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
      const { now } = work[i], radii = squeezed(press)[pose.side[0]];
      for (const [n, [part, t]] of feelers.entries()) {
        const e = part === 'upper' ? t : part === 'lower' ? 1 - t : 0, w = part === 'upper' ? 0 : part === 'lower' ? t : 1;
        p.copy(pose.shoulder).multiplyScalar(1 - e - w).addScaledVector(now.elbow, e).addScaledVector(now.wrist, w);
        if (part === 'hand') p.addScaledVector(pose.hand, t);
        if (part === 'tip') p.add(pose.tips[t]);
        const radius = outline.scale * (part === 'tip' ? .65 * radii.hand : girth(radii, part, t));
        // A hand rests on the cloth. An arm presses it down.
        const held = part === 'hand' || part === 'tip', table = held ? body.dressed(onHand) : outline.table;
        let depth = radius + air;
        // A hand that is meant to touch may go as deep as its target puts it.
        if (held && pose.contact) depth -= pose.contact * Math.max(0, depth - body.distance(outline, da.addVectors(pose.wrist, part === 'tip' ? pose.tips[t] : db.copy(pose.hand).multiplyScalar(t)), normal, table));
        depth -= body.distance(outline, p, normal, table);
        // An arm at rest lies against the side of the chest by itself, and one that
        // was laid there presses against it.
        const rest = part === 'upper' ? laid ? .04 : .012 : 0;
        if (depth - rest <= -margin) continue;
        const slopes = new Float64Array(8);
        lean(slopes, i, e, w, normal, -1);
        report(depth - rest, slopes, pose.free, 'body', i * feelers.length + n);
      }
    });
    const [l, rr] = arms;
    if (laid || !l.free && !rr.free) return;
    const pressedTo = { arm: squeezed(press), hand: squeezed(Math.max(press, underHand)) };
    for (const [x, y, group] of pairs) {
      const side = order[group];
      const [a, a1] = ends(work[0].now, l, x), [b, b1] = ends(work[1].now, rr, y);
      const c = closest(a, da.subVectors(a1, a), b, db.subVectors(b1, b), near), { s, t, gap } = c, meant = Math.max(x === 'hand' || y === 'hand' ? trust : 0, x === 'hand' ? l.contact : 0, y === 'hand' ? rr.contact : 0), inside = c.inside && !(meant && x === y);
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
        lean(slopes, i, e, w, n, sign);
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

  // Turn the bones to the detour. The hand keeps its direction in the world. A
  // hand that goes along with the other arm looks again where that is now.
  function detour({ axes, arms }, change, { goals }, angles, last) {
    const rider = arms.findIndex(pose => pose.carried);
    for (const i of rider ? [0, 1] : [1, 0]) {
      let pose = arms[i];
      if (!pose.free) continue;
      if (i === rider && arms[1 - i].free) {
        reach({ axes, goals: goals.filter(g => g.carried) }, angles, last);
        pose = { ...pose, ...stance(limbs[i]) };
      }
      const c = [0, 1, 2, 3].map(k => pose.free * change[4 * i + k]);
      if (c.every(x => Math.abs(x) < 1e-7)) continue;
      const { arm } = limbs[i], from = limb(pose, [0, 0, 0, 0], axes, work[i].now), to = limb(pose, c, axes, work[i].next);
      const u = v().subVectors(from.elbow, pose.shoulder).normalize(), u1 = v().subVectors(to.elbow, pose.shoulder).normalize();
      const f = v().subVectors(from.wrist, from.elbow).normalize(), f1 = v().subVectors(to.wrist, to.elbow).normalize();
      const upper = rotation(arm.upper), lower = rotation(arm.lower), hand = rotation(arm.hand);
      orient(arm.upper, frame(u1, to.hinge).multiply(frame(u, from.hinge).invert()).multiply(upper));
      orient(arm.lower, frame(f1, to.hinge).multiply(frame(f, from.hinge).invert()).multiply(lower));
      orient(arm.hand, hand);
      arm.hand.updateWorldMatrix(false, true);
    }
  }

  // Elbow and wrist of both arms after a detour.
  const bent = ({ axes, arms }, change) => {
    const all = whole({ axes, arms }, change);
    return arms.map((pose, i) => {
      const { elbow, wrist } = limb(pose, all.subarray(4 * i, 4 * i + 4), axes, work[i].next);
      return [elbow.clone(), wrist.clone()];
    });
  };

  // Which way the left arm passes the right one after a detour, for each group
  // of parts that cross.
  function passing(moment, change) {
    const order = undecided(), all = whole(moment, change), at = moment.arms.map((pose, i) => {
      const out = limb(pose, all.subarray(4 * i, 4 * i + 4), moment.axes, work[i].now);
      return part => ends(out, pose, part);
    });
    for (const [x, y, group] of pairs) {
      if (order[group]) continue;
      const [a, a1] = at[0](x), [b, b1] = at[1](y), { inside, gap } = closest(a, da.subVectors(a1, a), b, db.subVectors(b1, b), near);
      if (inside && gap.lengthSq() < .04 && across(da, db, n) > .1) order[group] = n.clone().multiplyScalar(n.dot(gap) < 0 ? -1 : 1);
    }
    return order;
  }

  // The detours that would leave each elbow and wrist at these points, close to
  // the angles in `near`.
  function remain({ axes, arms }, points, near) {
    const change = new Float64Array(8);
    arms.forEach((pose, i) => {
      if (!pose.free) return;
      const [elbow, wrist] = points[i], d = v().subVectors(wrist, pose.wrist), here = change.subarray(4 * i, 4 * i + 4);
      here.set([0, d.dot(axes.x), d.dot(axes.y), d.dot(axes.z)]);
      const { axis, pole } = limb(pose, here, axes, work[i].next), to = v().subVectors(elbow, pose.shoulder);
      to.addScaledVector(axis, -to.dot(axis));
      here[0] = to.length() < .01 ? near[4 * i] : near[4 * i] + wrap(Math.atan2(n.crossVectors(pole, to).dot(axis), pole.dot(to)) - near[4 * i]);
    });
    const rider = arms.findIndex(pose => pose.carried);
    if (rider < 0) return change;
    const along = whole({ axes, arms }, change.map((x, i) => i >> 2 === rider ? 0 : x));
    return change.map((x, i) => i >> 2 === rider ? x - along[i] : x);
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

  return { r, body, squeezed, begin, aim, reach, snapshot, between, contacts, crossing, bent, passing, remain, detour, finish };
}

function share(turn, weight) {
  const half = Math.acos(clamp(turn.w, -1, 1)), s = Math.sin(half);
  if (s < 1e-6) return turn.set(turn.x * weight, turn.y * weight, turn.z * weight, 1).normalize();
  const k = Math.sin(half * weight) / s;
  return turn.set(turn.x * k, turn.y * k, turn.z * k, Math.cos(half * weight));
}

// What an elbow angle costs: effort, strained joints, and a forearm or elbow
// in the body. Every part grows gradually, so there is always a way out.
// Writes how far the hand asks the forearm to turn into `rolls`.
function appraise(crew, g, { axes, outline }, rolls) {
  const at = bender(g, g.circle, axes, true), { circle: c } = g, radii = crew.squeezed(sleeves[0])[g.side[0]], { scale } = outline;
  const p = v(), n = v();
  let preferred;
  if (g.elbowPole) {
    const hint = v().subVectors(g.elbowPole, c.centre), a = hint.dot(c.p), b = hint.dot(c.tangent);
    if (a * a + b * b > 1e-14) preferred = Math.atan2(b, a);
  }
  return (angle, i) => {
    const { elbow, strain, effort, w } = at(angle);
    if (rolls) rolls[i] = w.asked;
    let cost = preferred === undefined ? effort : .02 * effort + 3 * (1 - Math.cos(angle - preferred));
    // Even a small twist at a wrist limit can prise a key out of a
    // pinch. Budget for it along the path while the grip bears weight.
    const alignment = g.asked.holdOrientation ? 1 + 80 * g.contact : 1;
    cost += 8 * strain + 400 * strain ** 2 + alignment * (2 * w.excess + 12 * w.excess ** 2);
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
// then as a smooth curve. Where the forearm spins on it, paths that go further
// to avoid that come after it.
function followElbow(track, { count, dt, controls, w }) {
  if (!track.length) return [null];
  const grid = 2 * Math.PI / choices, turned = track.map((b, k) => k ? drift(track[k - 1].circle, b.circle) : 0);
  // Past half a turn the same hand asks for a forearm turned the other way, and
  // the whole arm would spin back from one stop to the other. A hand that had no
  // target in between is free to come back as it likes.
  const spins = (k, i, j) => track[k].k - track[k - 1].k === 1 && Math.abs(track[k].rolls[j] - track[k - 1].rolls[i]) > Math.PI;
  function search(lambda, price) {
    let total = Float64Array.from(track[0].costs, x => x * dt);
    const back = [];
    for (let k = 1; k < track.length; k++) {
      const a = track[k - 1], b = track[k], gap = (b.k - a.k) * dt, next = new Float64Array(choices), from = new Int16Array(choices);
      for (let j = 0; j < choices; j++) {
        let best = Infinity;
        for (let i = 0; i < choices; i++) {
          let c = total[i] + lambda * wrap((j - i) * grid - turned[k]) ** 2 / gap;
          if (price && spins(k, i, j)) c += price * Math.min(a.weight, b.weight);
          if (c < best) [best, from[j]] = [c, i];
        }
        next[j] = best + b.costs[j] * dt * (.1 + .9 * b.weight);
      }
      total = next;
      back.push(from);
    }
    const path = [total.indexOf(Math.min(...total))];
    for (const from of back.reverse()) path.unshift(from[path[0]]);
    return path;
  }
  const fit = createFit(controls, 1);
  function smooth(path, lambda) {
    const angles = [wrap(path[0] * grid)], out = new Float64Array(controls);
    for (let k = 1; k < path.length; k++) angles.push(angles[k - 1] + turned[k] + wrap((path[k] - path[k - 1]) * grid - turned[k]));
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

  const plain = calm.swivel ** 2, path = search(plain), ways = [smooth(path, plain)];
  if (path.some((j, k) => k && track[k].weight > .5 && spins(k, path[k - 1], j)))
    for (const times of patient) ways.push(smooth(search(times * plain, rewind), times * plain));
  return ways;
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
function* makeWay(crew, moments, { order, start = [], from }, { dt, controls, w }, firmness = firm) {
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
  // How each wrist moves past its shoulder before any detour. On its target it
  // may be as fast as that is.
  const moves = moments.map((_, k) => {
    const from = Math.max(0, k - 1), to = Math.min(moments.length - 1, k + 1), time = (to - from) * dt;
    return moments[k].arms.map(({ weight, free }, a) => {
      if (!free) return null;
      const [one, two] = [moments[from], moments[to]].map(({ axes, arms }) => { const d = v().subVectors(arms[a].wrist, arms[a].shoulder); return [d.dot(axes.x), d.dot(axes.y), d.dot(axes.z)]; });
      const speed = two.map((x, j) => (x - one[j]) / time);
      return { speed, free, fades: (moments[to].arms[a].free - moments[from].arms[a].free) / time, most: MathUtils.lerp(brisk, Math.max(brisk, Math.hypot(...speed)), smoothstep(weight, .8, 1)) };
    });
  });
  function look(x) {
    const fit = still.copy();
    let clash = 0, rush = 0;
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
      // A hand that is meant to touch keeps its place.
      moment.arms.forEach(({ contact }, a) => {
        if (contact) for (let j = 4 * a + 1; j < 4 * a + 4; j++) {
          const price = steady * contact * dt;
          clash += price * c[j] * c[j];
          row.fill(0);
          for (let b = 0; b < 4; b++) row[8 * b + j] = w[b];
          fit.add(i, row, 0, price);
        }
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
      // One arm that waits for the other catches up in good time.
      moves[k].forEach((move, a) => {
        if (!move) return;
        const { free, fades, most } = move, own = [1, 2, 3].map(j => [0, 1, 2, 3].reduce((sum, b) => sum + (free * w[4 + b] + fades * w[b]) * x[8 * (i + b) + 4 * a + j], 0));
        const now = move.speed.map((x, j) => x + own[j]), speed = Math.hypot(...now), over = speed - most;
        if (!(over > 0)) return;
        const price = hurry * dt;
        rush += price * over * over;
        row.fill(0);
        for (let j = 0; j < 3; j++) for (let b = 0; b < 4; b++) row[8 * b + 4 * a + 1 + j] = now[j] / speed * (free * w[4 + b] + fades * w[b]);
        fit.add(i, row, now.reduce((sum, x, j) => sum + x / speed * own[j], 0) - over, price);
      });
    });
    return { x, fit, clash, rush, cost: clash + rush + still.energy(x) };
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
    yield;
    const next = look(best.fit.copy().lean(near, damping, best.x).solve(new Float64Array(size)));
    const gain = best.cost - next.cost;
    if (gain > 0) best = next;
    damping *= gain > 0 ? .4 : 5;
    if (gain >= 0 && gain < 1e-4 * best.cost) break;
  }
  return best;
}

// The figure's place and joints as they are, to put them back.
function keep(skeleton) {
  const all = [...skeleton.bones];
  for (let above = all[0].parent; above; above = above.parent) all.unshift(above);
  const saved = all.map(b => [b, b.quaternion.clone(), b.position.clone(), b.scale.clone()]);
  return () => {
    for (const [b, turn, place, size] of saved) {
      b.quaternion.copy(turn);
      b.position.copy(place);
      b.scale.copy(size);
    }
    skeleton.bones[0].updateWorldMatrix(true, true);
  };
}

export function planArmMotion(skeleton, targets, options) {
  const back = keep(skeleton), work = planning(skeleton, targets, options);
  for (;;) {
    const { done, value } = work.next();
    if (!done) continue;
    back();
    return value;
  }
}

const idle = () => new Promise(resolve => {
  if (globalThis.requestIdleCallback) globalThis.requestIdleCallback(resolve, { timeout: 100 });
  else setTimeout(resolve);
});

// The same plan, made between frames for up to `budget` milliseconds at a time.
// Resolves to null if it was stopped.
export async function prepareArmMotion(skeleton, targets, { budget = 5, signal, wait = idle, ...options } = {}) {
  if (!(budget > 0)) throw new RangeError('Expected a positive budget');
  const work = planning(skeleton, targets, options);
  for (;;) {
    await wait();
    if (signal?.aborted) return null;
    const back = keep(skeleton), end = performance.now() + budget;
    let step;
    try {
      do step = work.next(); while (!step.done && performance.now() < end);
    } finally {
      back();
    }
    if (step.done) return step.value;
  }
}

// The planner. It stops for a breath wherever the figure may be posed anew.
function* planning(skeleton, targets, { from = 0, to, pose, laid = false, step = 1 / 30, ...options } = {}) {
  if (typeof targets !== 'function') throw new TypeError('Expected targets as a function of seconds');
  if (!Number.isFinite(from) || !(to > from) || !(step > 0)) throw new RangeError('Expected from < to in seconds and a positive step');
  const crew = createCrew(skeleton, options), count = Math.max(2, Math.ceil((to - from) / step) + 1), dt = (to - from) / (count - 1);
  const time = k => from + k * dt;
  const controls = Math.floor((to - from) / knot + 1e-9) + 4;
  const w = new Float64Array(12);

  // First what each elbow angle would cost at each moment.
  const tracks = { left: [], right: [] }, riding = [], poses = [], asked = [], unreachable = {};
  const track = (k, g, scene) => {
    // A wrist fixed in the room can end up *inside* the neck as the
    // shoulders turn. Report the worst shortfall at planning time, before
    // playback, even when the arm has found a way around the torso.
    if (!onJoint(g.asked) && g.circle.short > (unreachable[g.side]?.short ?? .001))
      unreachable[g.side] = { at: time(k), short: g.circle.short };
    const rolls = new Float64Array(choices), cost = appraise(crew, g, scene, rolls);
    tracks[g.side].push({ k, circle: g.circle, weight: g.weight, bias: g.swivelBias, sign: g.arm.sign,
      rolls, costs: Float64Array.from({ length: choices }, (_, i) => cost(i * 2 * Math.PI / choices, i)) });
  };
  for (let k = 0; k < count; k++) {
    yield;
    pose?.(time(k));
    poses.push(keep(skeleton));
    asked.push(targetsOf(targets(time(k))));
    const scene = crew.begin(asked[k]);
    for (const g of scene.goals) if (!g.carried) track(k, g, scene);
    if (scene.goals.at(-1)?.carried) riding.push(k);
  }
  const angles = {};
  for (const side of sides) angles[side] = yield* calmest(side);
  // An elbow whose hand goes along with the other arm waits for that one.
  if (riding.length) {
    let last = null;
    for (const k of riding) {
      yield;
      poses[k]();
      const scene = crew.begin(asked[k]), [first, g] = scene.goals;
      last = { ...last, ...crew.reach({ ...scene, goals: [first] }, at(angles, time(k) - from), last) };
      crew.aim(g, scene.axes);
      track(k, g, scene);
    }
    for (const side of sides) angles[side] = yield* calmest(side);
  }

  // A forearm need not spin if the elbow goes a longer way, but that can throw
  // the whole arm about. So measure how far upper arm and forearm turn at most
  // from one moment to the next.
  function* calmest(side) {
    const track = tracks[side].sort((a, b) => a.k - b.k), ways = followElbow(track, { count, dt, controls, w });
    let best = ways[0], least = Infinity;
    if (ways.length > 1) for (const way of ways) {
      let most = 0, last = null, before = null;
      for (const { k } of track) {
        yield;
        poses[k]();
        const scene = crew.begin(asked[k]), g = scene.goals.find(g => g.side === side), { arm } = g;
        last = { ...last, ...crew.reach({ ...scene, goals: g.carried ? scene.goals : [g] }, at({ ...angles, [side]: way }, time(k) - from), last) };
        const now = [arm.upper, arm.lower].map(b => b.getWorldQuaternion(new Quaternion()));
        if (before?.k === k - 1) now.forEach((turn, i) => { most = Math.max(most, turn.angleTo(before.now[i])); });
        before = { k, now };
      }
      if (way === ways[0]) least = worth * most;
      else if (most < least) [best, least] = [way, most];
    }
    return best;
  }

  // Then the poses along the elbow's path, and the detours they need.
  // An arm in a hurry could pass through the other one from one pose to the
  // next, so contacts are also felt in between.
  const moments = [], turns = [], beat = dt / 2;
  let last = null;
  for (let k = 0; k < count; k++) {
    yield;
    poses[k]();
    const scene = crew.begin(asked[k]);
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
  const swapped = swap => function* () { return { order: order.map(row => row.map((side, i) => side && swap.includes(i) ? side.clone().negate() : side)) }; };
  const felt = back => function* (list) {
    const guard = createGuard(crew), start = [], order = [];
    for (let n = 0; n < list.length; n++) {
      yield;
      const k = back ? list.length - 1 - n : n, now = guard.step(list[k], n ? beat : 0);
      start[k] = guard.detour.slice();
      order[k] = crew.passing(now, guard.detour);
    }
    return { start, order };
  };
  const tries = [function* () { return { order }; }, ...laid ? [] : [felt(false), felt(true), ...[[1], [2], [0], [0, 1], [0, 2]].map(swapped)]];
  search: for (const press of sleeves) {
    const list = moments.map(m => ({ ...m, press, laid, outline: { ...m.outline, table: crew.body.dressed(press) } }));
    way = null;
    for (const attempt of tries) {
      const path = yield* attempt(list), other = yield* makeWay(crew, list, path, { dt: beat, controls, w });
      if (!way || other.cost < way.cost) way = Object.assign(other, { list, order: path.order });
      if (way.clash < .004 * (to - from) && way.cost - way.rush < .085 * (to - from)) break search;
    }
  }
  // Then squeeze out what overlap is left.
  if (way.clash > 1e-5) way = yield* makeWay(crew, way.list, { order: way.order, from: way.x }, { dt: beat, controls, w }, 10 * firm);
  const change = way.x;

  function at(paths, t) {
    const i = basis(clamp(t, 0, (controls - 3) * knot - 1e-9), w), out = {};
    for (const side of sides) if (paths[side]) out[side] = [0, 1, 2, 3].reduce((sum, a) => sum + w[a] * paths[side][i + a], 0);
    return out;
  }

  return {
    from, to, unreachable,
    // Set the arms for this moment. The figure must already stand in its pose.
    solve(t) {
      if (!Number.isFinite(t)) throw new TypeError('Expected time in seconds');
      const s = clamp(t, from, to) - from, k = Math.round(s / dt), scene = crew.begin(targets(clamp(t, from, to)));
      const bends = at(angles, s);
      for (const g of scene.goals) bends[g.side] ??= 0;
      crew.reach(scene, bends, turns[k]);
      const moment = crew.snapshot(scene), i = basis(Math.min(s, (controls - 3) * knot - 1e-9), w), c = new Float64Array(8);
      for (let j = 0; j < 8; j++) for (let a = 0; a < 4; a++) c[j] += w[a] * change[8 * (i + a) + j];
      crew.detour(moment, c, scene, bends, turns[k]);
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
  let seen = null, held = null, path = null, waited = [0, 0];
  let level = null; // where a hand would be without coming down from above

  // One detour round the body that does for all these moments, starting from the
  // last one.
  function around(moments) {
    const look = x => {
      const fit = Array.from({ length: 8 }, (_, i) => Float64Array.from({ length: 9 }, (_, j) => i === j ? i % 4 ? 1 + steady * moments[0].arms[i >> 2].contact : elbowPrice ** 2 : 0));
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
    const settle = start => {
      let best = look(start), damping = 1;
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
      return best;
    };
    let best = settle(aim.slice());
    // A hand that began below the thigh should not stay there on its way up.
    if (best.x.some((y, i) => i % 4 && Math.abs(y) > .03)) {
      const other = settle(new Float64Array(8));
      if (other.cost < .7 * best.cost) best = other;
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
    const goal = around([present, foresee(present, seen, dt, .07)]).slice();
    seen = present;
    // A hand comes down on the other arm from the side it will lie on, so that
    // it does not get caught behind it.
    const { axes } = present, kept = (x, i) => present.arms[i >> 2].free * clamp(x, i % 4 ? -.2 : -1.2, i % 4 ? .2 : 1.2);
    level = goal.map(kept);
    present.arms.forEach(({ lands, wrist, weight }, i) => {
      if (!lands) return;
      const to = v().subVectors(wrist, lands.on), height = to.dot(lands.away), beside = to.addScaledVector(lands.away, -height).length();
      const lift = lands.share * smoothstep(weight, 0, .2) * Math.max(0, Math.min(beside, approach) - height);
      ['x', 'y', 'z'].forEach((axis, k) => { goal[4 * i + 1 + k] += lift * lands.away.dot(axes[axis]); });
    });
    return goal.map(kept);
  }

  // From where the arms are towards where they would be, in small steps, each
  // as near to it as the other arm allows. Arms slow down before they touch.
  function advance(moment, from, to, goal, dt) {
    const brake = Math.exp(-dt / .05), gaps = new Array(pairs.length).fill(-reachable);
    crew.contacts(moment, from, undecided(), (depth, slopes, free, kind, id) => { if (kind === 'arms') gaps[id] = depth; }, reachable);
    const limits = gaps.map(depth => depth < 0 ? depth * brake : Math.max(0, depth - 1.5 * dt));
    const through = waited.map(t => haste * Math.max(0, t - patience)), rows = [], floor = new Map();
    // A hand that lies on the other arm gives way to it, not the other way round.
    const rides = moment.arms.some(pose => pose.carried), mass = to.map((_, i) => i % 4 ? 1 + 20 * (rides ? Number(!moment.arms[i >> 2].carried) : moment.arms[i >> 2].contact) : .15 ** 2);
    // As deep into the body as they were or would like to be, but no deeper.
    for (const [detour, back] of [[level, 0], [from, dt]]) crew.contacts(moment, detour, undecided(), (depth, slopes, free, kind, id) => {
      if (kind === 'body') floor.set(id, Math.max(floor.get(id) ?? .005, depth - back));
    }, 0);
    const owner = id => Math.floor(id / feelers.length);
    let x = Float64Array.from(from), clear = true;
    for (let turn = 0; turn < 12; turn++) {
      rows.length = 0;
      crew.contacts(moment, x, undecided(), (depth, slopes, free, kind, id) => {
        const slack = kind === 'body' ? (floor.get(id) ?? .005) + through[owner(id)] : limits[id];
        rows.push({ slopes, by: kind === 'body' ? owner(id) : -1, room: slack - depth, load: 0, give: slopes.reduce((sum, y, i) => sum + y * y / mass[i], 0) });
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
    // An arm that began inside the thigh can have the thigh between it and its
    // target for good.
    const there = crew.bent(moment, goal), here = crew.bent(moment, x), was = crew.bent(moment, from), met = rows.some(row => row.load && row.by < 0);
    waited = waited.map((t, i) => {
      const left = here[i][1].distanceTo(there[i][1]), headway = was[i][1].distanceTo(there[i][1]) - left;
      if (left < .03) return 0;
      return !met && rows.some(row => row.load && row.by === i) && headway < .1 * dt ? Math.min(patience + .15, t + Math.min(dt, .1)) : t;
    });
    return x;
  }

  // Only so far towards `to` as arms move in this time: not much faster than
  // they would without a detour, however hard they are pushed.
  function calmly(moment, from, to, dt) {
    const way = crew.bent(moment, new Float64Array(8)), start = crew.bent(moment, from);
    let share = 1;
    for (let turn = 0; turn < 4; turn++) {
      const x = to.map((y, i) => from[i] + share * (y - from[i])), now = crew.bent(moment, x);
      let most = 1;
      moment.arms.forEach(({ free }, i) => { if (free) for (const k of [0, 1]) most = Math.max(most, now[i][k].distanceTo(start[i][k]) / (1e-9 + haste * dt + 1.5 * (path ? way[i][k].distanceTo(path[i][k]) : 0))); });
      if (most < 1.01) return x;
      share /= most;
    }
    return to.map((y, i) => from[i] + share * (y - from[i]));
  }

  // The detour for the moment `dt` seconds after the last one. The arms take
  // it from the moment that comes back.
  function step(present, dt) {
    const goal = wanted(present, dt), arms = present.arms;
    if (!held) detour.set(goal);
    const moment = { ...present, arms: arms.map((pose, i) => ({ ...pose, free: pose.weight || detour.subarray(4 * i, 4 * i + 4).some(x => Math.abs(x) > 1e-5) ? 1 : 0 })) };
    // After a cut there is no way there to mind, so the arms start out apart.
    // Those that a target only begins to move start where they are, which may be
    // on each other or on the body.
    if (!held) detour.set(advance(moment, goal, goal, goal, Infinity).map(x => x * smoothstep(Math.max(...arms.map(pose => pose.weight)), 0, 1)));
    else {
      const old = detour.slice();
      for (let i = 0; i < 8; i++) {
        const far = i % 4 ? arms[i >> 2].lands ? .15 : .06 : .3;
        [detour[i], speed[i]] = chase(old[i], speed[i], old[i] + clamp(goal[i] - old[i], -far, far), 25, dt);
      }
      const from = crew.remain(moment, held.map(list => list.map(p => p.clone().applyMatrix4(present.chest))), old);
      calmly(moment, from, advance(moment, from, detour.slice(), goal, dt), dt).forEach((x, i) => {
        if (dt) speed[i] += (x - detour[i]) / dt;
        detour[i] = x;
      });
    }
    path = crew.bent(moment, new Float64Array(8));
    const back = present.chest.clone().invert();
    held = crew.bent(moment, detour).map(list => list.map(p => p.applyMatrix4(back)));
    return moment;
  }

  return {
    detour, step,
    idle: () => !detour.some(x => Math.abs(x) > 1e-4),
    forget() {
      seen = held = path = null;
      waited = [0, 0];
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
      for (const g of scene.goals) {
        if (g.carried) crew.aim(g, scene.axes);
        bends[g.side] = elbow(g, scene, dt).angle;
        turns = { ...turns, ...crew.reach({ ...scene, goals: [g] }, bends, turns) };
      }
      const moment = crew.snapshot(scene);
      // Without targets the arms are the caller's, once they are back.
      if (!scene.goals.length && guard.idle()) {
        turns = null;
        guard.forget();
        return crew.finish(scene, moment, guard.detour);
      }
      const now = guard.step(moment, dt);
      crew.detour(now, guard.detour, scene, bends, turns);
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
