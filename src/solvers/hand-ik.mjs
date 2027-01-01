// World-space wrist IK for Three Skeletons. All lengths are in scene units,
// all angles in radians. Only local bone rotations are written. See docs/solvers.md.
import { Matrix4, Quaternion, Vector3, MathUtils } from 'three';

import { HANDSHAPES, known, makeRoom, preparedHandshape } from '../shared/hand-library.mjs';
import { DIGITS, anglesOf, handModel, pointDigits } from '../shared/hand-model.mjs';
import { fitDigits, handSkin, relax, restingHand } from '../shared/hand-contact.mjs';
import { anyLongNails } from '../shared/nail-reach.mjs';
import { expectNames, SHOULDER_CONTROLS } from '../shared/pose-names.mjs';
import { shoulderGirdle, stretchFor } from '../shared/shoulder-girdle.mjs';
import { planHandshape, planWrap, preparedWrap } from './handshapes.mjs';
import { partDistance } from './part-distance.mjs';
import { directionAt, pointAt } from './rigid-motion.mjs';

const { clamp, smoothstep } = MathUtils;
const rad = Math.PI / 180;
const flexMax = 148 * rad;
const contactMargin = 5e-6; // leave room for float32 inverse binds
const v = (x, y, z) => new Vector3(x, y, z);
const q = () => new Quaternion();
const sub = (a, b) => v().subVectors(a, b);
const cross = (a, b) => v().crossVectors(a, b);
const turn = (axis, angle) => q().setFromAxisAngle(axis, angle);
const unit = (p, fallback) => p.lengthSq() > 1e-14 ? p.normalize() : fallback.clone();
const project = (p, axis) => p.clone().addScaledVector(axis, -axis.dot(p));
const point = b => v().setFromMatrixPosition(b.matrixWorld);
const rotation = b => q().setFromRotationMatrix(new Matrix4().extractRotation(b.matrixWorld)).normalize();
const frame = (a, b) => q().setFromRotationMatrix(new Matrix4().makeBasis(a, b, cross(a, b))).normalize();
const orient = (bone, world) => {
  bone.quaternion.copy(rotation(bone.parent).invert().multiply(world).normalize());
  bone.updateWorldMatrix(false, false);
};
const X = v(1, 0, 0), Y = v(0, 1, 0), Z = v(0, 0, 1);
const cache = new WeakMap();

function sideKey(side) {
  if (side === 'l' || side === 'left') return 'l';
  if (side === 'r' || side === 'right') return 'r';
  throw new RangeError('Expected left or right hand');
}

// Calibrate from the inverse binds, even if an animation is playing at first use.
// In particular MPFB has an A-pose, bent elbows and nontrivial local bone rolls.
function rig(skeleton) {
  if (cache.has(skeleton)) return cache.get(skeleton);
  const bones = {}, bind = new Map();
  skeleton.bones.forEach((b, i) => {
    bones[b.name] = b;
    const m = skeleton.boneInverses[i].clone().invert();
    const p = v(), r = q();
    m.decompose(p, r, v());
    bind.set(b, { p, r: r.normalize() });
  });
  const need = name => {
    if (!bones[name]) throw new Error('Missing IK bone ' + name);
    return bones[name];
  };
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(need);
  const pelvis = need('pelvis'), chest = spine[2];
  need('head');
  const pos = b => bind.get(b).p;
  const delta = (a, b) => sub(pos(a), pos(b)).normalize();
  const left = delta(need('clavicle_l'), need('clavicle_r'));
  const up = unit(project(delta(need('neck_01'), pelvis), left), Y);
  const rest = frame(left, up);
  const base = { bones, spine, pelvis, chest, bind, rest, girdle: shoulderGirdle(skeleton),
    layers: spine.map(b => ({ b, initial: q(), last: null })) };
  for (const side of ['l', 'r']) {
    const sign = side === 'l' ? 1 : -1;
    const [clavicle, scapula, upper, lower, hand] =
      ['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand'].map(name => need(name + '_' + side));
    if (lower.parent !== upper || hand.parent !== lower) throw new Error('Expected direct upperarm → lowerarm → hand chain');
    if (!lower.position.lengthSq() || !hand.position.lengthSq()) throw new RangeError('Zero length arm segment');
    const a = delta(lower, upper), b = delta(hand, lower);
    const hinge = unit(cross(a, b), unit(project(left.clone().multiplyScalar(-1), a), up));
    const offset = (axis, bone) => frame(axis, hinge).invert().multiply(bind.get(bone).r);
    const digits = ['thumb', 'index', 'middle', 'ring', 'pinky'].map(name =>
      [1, 2, 3].map(i => bones[name + '_0' + i + '_' + side]));
    const direction = digits[2][0] ? delta(digits[2][0], hand) : b;
    const radial = digits[1][0] && digits[4][0]
      ? delta(digits[1][0], digits[4][0]) : cross(left, up);
    const palm = unit(cross(direction, radial).multiplyScalar(sign), hinge);
    const local = bind.get(hand).r.clone().invert();
    const dir = direction.applyQuaternion(local), normal = palm.applyQuaternion(local);
    base[side] = { side, sign, clavicle, scapula, upper, lower, hand, dir, normal,
      palmOffset: frame(dir, normal).invert(), upperOffset: offset(a, upper),
      lowerOffset: offset(b, lower), model: handModel(skeleton, side) };
  }
  cache.set(skeleton, base);
  return base;
}

function request(arm, target) {
  const { position, quaternion, palmNormal, fingerDir, grasp, elbowPole, elbowFixed = false, swivel, swivelBias = 0, weight = 1, shoulder, force } = target;
  if (!position?.isVector3 || !Number.isFinite(position.lengthSq()))
    throw new TypeError('Expected finite Vector3 target.position');
  if (elbowPole != null && (!elbowPole.isVector3 || !Number.isFinite(elbowPole.lengthSq())))
    throw new TypeError('Expected finite world-space Vector3 elbowPole');
  if (swivel != null && !Number.isFinite(swivel)) throw new TypeError('Expected a finite swivel in radians');
  if (!Number.isFinite(swivelBias) || (elbowPole && swivelBias !== 0))
    throw new TypeError('Use either elbowPole or a finite swivelBias in radians');
  expectNames(shoulder, SHOULDER_CONTROLS, 'target.shoulder');
  if (force != null && (!force.isVector3 || !Number.isFinite(force.lengthSq()))) throw new TypeError('Expected a finite world-space Vector3 force');
  let dir, normal, desired;
  if (quaternion) {
    if (!quaternion.isQuaternion || !(quaternion.lengthSq() > 0) || !Number.isFinite(quaternion.lengthSq()))
      throw new TypeError('Invalid hand quaternion');
    desired = quaternion.clone().normalize();
    dir = arm.dir.clone().applyQuaternion(desired);
    normal = arm.normal.clone().applyQuaternion(desired);
  } else if (palmNormal || fingerDir) {
    dir = fingerDir?.clone().normalize();
    normal = dir && palmNormal && project(palmNormal, dir).normalize();
    if (!(normal?.lengthSq() > .99 && dir.lengthSq() > .99))
      throw new TypeError('Expected nonparallel palmNormal and fingerDir');
    desired = frame(dir, normal).multiply(arm.palmOffset);
  }
  return { arm, position: position.clone(), desired, dir, normal, elbowPole, elbowFixed: swivel != null || elbowFixed && Boolean(elbowPole), swivel, swivelBias, weight, shoulderControls: shoulder, force,
    grasp: grasp == null ? null : shape(grasp) };
}

function bodyAxes(r) {
  const change = rotation(r.chest).multiply(r.bind.get(r.chest).r.clone().invert());
  const axes = change.multiply(r.rest);
  return { x: X.clone().applyQuaternion(axes), y: Y.clone().applyQuaternion(axes),
    z: Z.clone().applyQuaternion(axes) };
}

// Stamp out our previous additive layer, leaving an upstream animation free to
// replace any spine joint. Avoids creeping toward the target on repeated solves.
function setup(r, goals, spine, spineWeight = 1, { probe, settled } = {}) {
  for (const layer of spine ? r.layers : []) {
    if (layer.last?.equals(layer.b.quaternion)) layer.b.quaternion.copy(layer.initial);
    else layer.initial.copy(layer.b.quaternion);
    layer.last = null;
  }
  if (!settled) r.pelvis.updateWorldMatrix(true, true);
  const scale = v().setFromMatrixScale(r.chest.matrixWorld).x;
  for (const g of goals) {
    g.alone = probe;
    const { lower, hand } = g.arm;
    g.girdle = r.girdle;
    g.a = lower.position.length() * scale;
    g.b = hand.position.length() * scale;
    g.length = g.a + g.b;
    g.controls = { ...r.girdle.controls[g.arm.side], ...g.shoulderControls };
    if (g.force) g.controls.force = g.force.clone().applyQuaternion(r.girdle.chestTurn(q()).invert());
    girdleFor(g, q(), 0);
    g.origin = g.shoulder.clone();
  }
  if (!spine) return;
  const axes = bodyAxes(r), { x, y, z } = axes;
  const pivot = v();
  const weights = [.22, .34, .44];
  r.spine.forEach((b, i) => pivot.addScaledVector(point(b), weights[i]));
  const bias = v();
  // A goal that is only partly taken up moves the spine by that share.
  const share = goals.length > 1 ? 1 / (1 + goals[0].weight * goals[1].weight) : 1;
  for (const g of goals) {
    const part = g.weight * share;
    const d = sub(g.position, g.origin).divideScalar(g.length);
    const across = smoothstep(-g.arm.sign * d.dot(x), .28, .96);
    const far = smoothstep(d.length(), .73, 1.15);
    const front = clamp(d.dot(z) * 2.4, -1, 1);
    bias.addScaledVector(y, -g.arm.sign * front * (.26 * across + .12 * far) * part);
    bias.addScaledVector(x, .12 * far * front * part);
    bias.addScaledVector(z, -.10 * far * clamp(d.dot(x), -1, 1) * part);
  }
  // Weighted pivot linearises all three spine joints together. For each
  // arm the reach Jacobian is (shoulder-pivot) × unit(shoulder→goal).
  // Solve Jᵀ(JJᵀ + λ²I)⁻¹ e for one or two rows, simultaneously.
  for (const g of goals) {
    // Count the collar's travel before asking the torso for more reach.
    collar(g, axes);
    const d = sub(g.position, g.shoulder);
    g.row = cross(sub(g.shoulder, pivot), d.clone().normalize()).multiplyScalar(g.weight / g.length);
    g.error = Math.max(0, g.weight * Math.min(.38, d.length() / g.length - .96) - g.row.dot(bias));
  }
  const [a, b] = goals;
  const aa = a.row.lengthSq() + .085, ab = b ? a.row.dot(b.row) : 0;
  const bb = b ? b.row.lengthSq() + .085 : 1, det = aa * bb - ab * ab;
  const correction = a.row.clone().multiplyScalar((bb * a.error - ab * (b?.error ?? 0)) / det);
  if (b) correction.addScaledVector(b.row, (aa * b.error - ab * a.error) / det);
  bias.add(correction);
  const bend = clamp(bias.dot(x), -.25, .48), twist = clamp(bias.dot(y), -.43, .43);
  const lean = clamp(bias.dot(z), -.29, .29);
  const delta = turn(y, twist).multiply(turn(x, bend)).multiply(turn(z, lean));
  for (const [i, layer] of r.layers.entries()) {
    const joint = layer.b;
    joint.updateWorldMatrix(false, false);
    orient(joint, q().slerp(delta, weights[i] * spineWeight).multiply(rotation(joint)));
    layer.last = joint.quaternion.clone();
  }
  r.chest.updateWorldMatrix(false, true);
  // The torso has brought the shoulders closer. They stretch for what is left.
  for (const g of goals) {
    girdleFor(g, q(), 0);
    g.origin = g.shoulder.clone();
  }
}

// Collarbone and blade follow the arm by the rhythm shared with every other
// solver, and stretch after a target the elbow alone can hardly reach.
function girdleFor(g, turn, stretch) {
  g.angles = g.girdle.pose(g.arm.side, turn, { ...g.controls, stretch }, g.alone);
  if (g.alone) for (const bone of [g.arm.clavicle, g.arm.scapula, g.arm.upper]) bone.updateWorldMatrix(false, false);
  g.shoulder = point(g.arm.upper);
}
function collar(g, axes, arm) {
  const { position, length } = g;
  if (!arm) {
    // Before the elbow is known, aim the upper arm at the target.
    const u = unit(sub(position, g.origin), axes.z), hinge = unit(cross(u, axes.y).negate(), axes.x.clone().negate());
    arm = { u, h: hinge };
  }
  g.stretch = stretchFor(position.distanceTo(g.origin) / length);
  girdleFor(g, g.girdle.read(g.arm.side, frame(arm.u, arm.h).multiply(g.arm.upperOffset)), g.stretch);
}

// A capsule is a closed line segment dilated by radius. Store its direction
// and squared length once, since every elbow candidate sees the same body.
function capsule(name, a, end, radius) {
  const d = sub(end, a);
  return { name, a, end, radius, d, dd: d.lengthSq() };
}

function obstacles(r, axes, options) {
  const b = r.bones, { x, y } = axes;
  const pelvis = point(b.pelvis), neck = point(b.neck_01), head = point(b.head);
  const height = neck.distanceTo(pelvis);
  const scale = v().setFromMatrixScale(r.chest.matrixWorld).x;
  const half = .5 * ((b.upperarm_l.position.length() + b.upperarm_r.position.length()) * scale
    + point(b.clavicle_l).distanceTo(point(b.clavicle_r)));
  const waist = point(b.spine_02), top = neck.clone().addScaledVector(y, -.18 * height);
  const result = [
    capsule('waist', pelvis, waist, .193 * height),
    capsule('head', neck.clone().lerp(head, .5), head.clone().addScaledVector(y, .073 * height), .17 * height),
  ];
  for (const [s, sign] of [['l', 1], ['r', -1]]) {
    result.push(capsule('ribs_' + s, waist.clone().addScaledVector(x, sign * .16 * half),
      top.clone().addScaledVector(x, sign * .31 * half), .18 * height));
    if (b['thigh_' + s] && b['calf_' + s])
      result.push(capsule('thigh_' + s, point(b['thigh_' + s]), point(b['calf_' + s]), .143 * height));
  }
  for (const c of options.capsules ?? []) result.push(capsule(c.name, c.a, c.end, c.radius));
  return result;
}

// Exact closest points of two finite segments (also parallel or degenerate).
function distanceTo(a, d, dd, c) {
  const rx = a.x - c.a.x, ry = a.y - c.a.y, rz = a.z - c.a.z;
  const f = c.d, e = c.dd, b = d.dot(f);
  const u = d.x * rx + d.y * ry + d.z * rz, w = f.x * rx + f.y * ry + f.z * rz;
  const den = dd * e - b * b;
  let t = den > 1e-14 ? clamp((b * w - e * u) / den, 0, 1) : 0;
  let s = e ? (b * t + w) / e : 0;
  if (s <= 0 || s >= 1) {
    s = clamp(s, 0, 1);
    t = clamp((b * s - u) / dd, 0, 1);
  }
  return Math.sqrt((rx + t*d.x - s*f.x)**2 + (ry + t*d.y - s*f.y)**2 + (rz + t*d.z - s*f.z)**2);
}

function clearance(elbow, wrist, body, radius, d = v()) {
  const dd = d.subVectors(wrist, elbow).lengthSq();
  let gap = Infinity;
  for (const c of body) gap = Math.min(gap, distanceTo(elbow, d, dd, c) - c.radius - radius);
  return gap;
}

// Factor an arbitrary hand frame into forearm roll and a two-dimensional
// wrist bend. The log of the swing resolves into flexion and radial deviation
// in the *unbent*, rolled palm frame. This avoids Euler singularities.
function wristAngles(g, fore, hinge, n, tangent, swing, moving) {
  if (!g.desired) return { roll: 0, flex: 0, deviation: 0, excess: 0, asked: 0 };
  n.copy(g.normal).applyQuaternion(swing.setFromUnitVectors(g.dir, fore));
  const sign = g.arm.sign;
  const roll = Math.atan2(sign * tangent.crossVectors(hinge, n).dot(fore), sign * hinge.dot(n));
  const dot = clamp(fore.dot(g.dir), -1, 1);
  const bend = Math.acos(dot);
  tangent.copy(g.dir).addScaledVector(fore, -dot);
  if (tangent.lengthSq() < 1e-14) tangent.copy(n);
  else tangent.normalize();
  const flex = bend * tangent.dot(n);
  const deviation = -sign * bend * tangent.cross(fore).dot(n);
  const cone = Math.hypot(flex / ((flex < 0 ? 72 : 80) * rad), deviation / ((deviation < 0 ? 38 : 24) * rad));
  const scale = 1 / Math.max(1, cone), limit = 100 * rad;
  // A single instant stops at the limit, as near the target as it gets. A
  // moving forearm gives back past it, so half a turn too far is no turn at
  // all and the hand never flips from one stop to the other.
  const past = moving ? Math.max(0, Math.abs(roll) - limit) / (Math.PI - limit) : 0;
  return { roll: clamp(roll, -limit, limit) * (1 - smoothstep(past, 0, 1)), flex: flex * scale, deviation: deviation * scale,
    excess: Math.max(0, Math.abs(roll) - limit) + bend * (1 - scale), asked: roll };
}

function circle(g, target, axes) {
  const { a, b, shoulder, arm } = g;
  const diff = sub(target, shoulder);
  const min = Math.sqrt(a*a + b*b + 2*a*b*Math.cos(flexMax));
  // A C1 transition over the final fraction of a millimetre. At full
  // extension the elbow radius goes to zero with finite velocity.
  const length = a + b, zone = length * .002;
  const asked = diff.length(), distance = Math.max(min, asked);
  const d = distance < length - zone ? distance
    : length - Math.max(0, length + zone - distance)**2 / (4 * zone);
  const axis = unit(diff, axes.z), wrist = shoulder.clone().addScaledVector(axis, d);
  const along = (a*a - b*b + d*d) / (2*d);
  const centre = shoulder.clone().addScaledVector(axis, along);
  const radius = Math.sqrt(Math.max(0, a*a - along*along));
  const pole = axes.x.clone().multiplyScalar(.53 * arm.sign).sub(axes.y)
    .addScaledVector(axes.z, -.33 + 1.16 * axis.dot(axes.y));
  const p = unit(project(pole, axis), unit(cross(axis, axes.y), axes.x));
  return { wrist, axis, centre, radius, p, tangent: cross(axis, p), short: distance - asked,
    elbowFlex: Math.acos(clamp((d*d - a*a - b*b) / (2*a*b), Math.cos(flexMax), 1)) };
}

// Everything about the arm at one swivel angle. The result is reused from call to call.
function bender(g, c, axes, moving = false) {
  const { x, y, z } = axes, { wrist, axis, centre, radius, p, tangent } = c;
  const ref = sub(z, y).normalize(), minusX = x.clone().negate();
  const reference = v(), swing = q(), n = v(), temp = v();
  const s = { pole: v(), elbow: v(), u: v(), f: v(), h: v() };
  return function at(angle) {
    const { pole, elbow, u, f, h } = s;
    pole.copy(p).multiplyScalar(Math.cos(angle)).addScaledVector(tangent, Math.sin(angle));
    elbow.copy(centre).addScaledVector(pole, radius);
    u.subVectors(elbow, g.shoulder).normalize();
    f.subVectors(wrist, elbow).normalize();
    h.crossVectors(pole, axis);
    const front = u.dot(z), out = g.arm.sign * u.dot(x), up = u.dot(y);
    reference.copy(minusX).applyQuaternion(swing.setFromUnitVectors(ref, u));
    s.axial = Math.acos(clamp(h.dot(reference), -1, 1));
    // Oblique shoulder envelope. Adduction is freer in front of the chest.
    s.strain = Math.max(0, -.89 - front, -.41 - .62 * Math.max(0, front) - out,
      up - .999, s.axial - 118 * rad);
    const w = s.w = wristAngles(g, f, h, n, temp, swing, moving);
    s.effort = 1 - Math.cos(angle) + .28 * s.axial**2 + .12 * w.roll**2
      + .36 * w.flex**2 + 1.9 * w.deviation**2;
    return s;
  };
}

function swivel(g, c, axes, body, estimate = false) {
  const { wrist, centre, p, tangent } = c, at = bender(g, c, axes), temp = v();
  // Search only the one redundant DOF. All samples preserve both link lengths
  // and the elbow hinge, including at the extension singularity.
  // Scratch belongs to this search. Only the winning frame escapes.
  const best = { cost: Infinity, u: v(), f: v(), h: v() };
  let last;
  // A point on the axis gives no preference. The tangent reverses across
  // mirrored arms, so choose the uphill sense for positive scalar offsets.
  let preferred = g.swivel ?? undefined;
  if (g.elbowPole && preferred == null) {
    const hint = sub(g.elbowPole, centre);
    const a = hint.dot(p), b = hint.dot(tangent);
    if (a*a + b*b > 1e-14) preferred = Math.atan2(b, a);
  }
  function sample(angle) {
    const { elbow, u, f, h, axial, strain, w, effort: ease } = at(angle);
    const gap = clearance(elbow, wrist, body, g.radius, temp);
    const blocked = Math.max(0, (contactMargin - gap) / g.length) + strain;
    const effort = ease + 220 * Math.max(0, .046 - gap / g.length)**2;
    // Rank clear, feasible orientations ahead of any clamped ones. Never
    // trade penetration against a large angular residual.
    const preference = preferred == null ? effort : .02 * effort + 1 - Math.cos(angle - preferred);
    const cost = blocked > 0 ? 1e6 * (1 + blocked) + preference
      : preference + (w.excess > 1e-8 ? 30 + 1200 * w.excess**2 : 0);
    if (cost < best.cost) {
      best.u.copy(u);
      best.f.copy(f);
      best.h.copy(h);
      best.cost = cost;
      best.angle = angle;
      best.axial = axial;
      best.w = w;
      best.blocked = blocked;
    }
    last = cost;
    return w.excess;
  }
  const count = estimate ? 12 : 24, step = 2 * Math.PI / count;
  function search() {
    for (let i = 0; i < count; i++) sample(i * step);
    // Refine between the samples. A damped least-squares step on the
    // unachievable swing/roll residual helps narrow wrist cones at their edges.
    // The step halves only where neither side is better, so the search also
    // slides all the way to an edge that it first met from afar.
    for (let size = step / 2; size > (estimate ? .035 : .0008);) {
      const { angle, cost } = best, { excess } = best.w;
      const left = sample(angle - size), below = last, right = sample(angle + size), above = last;
      if (excess > 0) {
        const j = (right - left) / (2 * size);
        sample(angle + clamp(-j * excess / (j*j + .0001), -size, size));
      }
      if (best.cost < cost) continue;
      size *= .5;
      // The bottom of the parabola through the last three samples, so that the
      // elbow follows a moving hand without small steps.
      const curve = below + above - 2 * cost;
      if (size <= (estimate ? .035 : .0008) && curve > 0) sample(angle + size * (below - above) / curve);
    }
  }
  // The best angle of one frame can lie far from that of the next. A caller
  // that moves the hand can steer the elbow itself.
  if (g.elbowFixed && preferred != null) sample(preferred);
  else search();
  if (g.swivelBias) {
    const gradient = tangent.y * Math.cos(best.angle) - p.y * Math.sin(best.angle);
    preferred = best.angle + g.swivelBias * (Math.sign(gradient) || g.arm.sign);
    best.cost = Infinity;
    search();
  }
  best.elbowFlex = c.elbowFlex;
  best.wrist = wrist;
  return best;
}

function choose(g, axes, body) {
  const tryPoint = p => swivel(g, circle(g, p, axes), axes, body);
  // Project a blocked wrist onto the local capsule surface before trying
  // larger changes. This lets a sweep slide along the ribs or thigh.
  const goal = g.position.clone();
  for (let i = 0; i < 6; i++) {
    let moved = false;
    for (const c of body) {
      const offset = sub(goal, c.a);
      if (c.dd) offset.addScaledVector(c.d, -clamp(offset.dot(c.d) / c.dd, 0, 1));
      const depth = c.radius + g.radius + 2 * contactMargin - offset.length();
      if (depth <= 0) continue;
      goal.addScaledVector(unit(offset, axes.x.clone().multiplyScalar(g.arm.sign)), depth);
      moved = true;
    }
    if (!moved) break;
  }
  const intent = tryPoint(goal);
  if (intent.blocked === 0 || g.elbowFixed) return intent;
  // A point inside the body or outside the shoulder envelope cannot be
  // repaired by elbow swivel alone. Retreat towards an outward safe pose
  // and bisect the first contact, preserving the original error for callers.
  const outside = g.shoulder.clone().addScaledVector(axes.x, g.arm.sign * g.length * .72)
    .addScaledVector(axes.y, -.45 * g.length).addScaledVector(axes.z, .23 * g.length);
  let best = tryPoint(outside);
  if (best.blocked) throw new RangeError('No safe elbow route to target or fallback');
  let lo = 0, hi = 1;
  for (let i = 0; i < 10; i++) {
    const mid = (lo + hi) / 2;
    const trial = tryPoint(intent.wrist.clone().lerp(outside, mid));
    if (trial.blocked) lo = mid;
    else { hi = mid; best = trial; }
  }
  return best;
}

function applyArm(g, axes, body) {
  collar(g, axes);
  // Correct the estimate with actual humeral elevation. A cup near the
  // mouth leaves the upper arm much lower than a high shelf reach.
  for (let pass = 0; pass < 2; pass++) collar(g, axes, swivel(g, circle(g, g.position, axes), axes, body, true));
  return place(g, choose(g, axes, body), body);
}

function place(g, { u, f, h, w, angle, elbowFlex, axial }, body) {
  const { arm, desired } = g;
  orient(arm.upper, frame(u, h).multiply(arm.upperOffset));
  // MPFB and core have one forearm segment. Put most of the twist in
  // that segment and reserve a small residual for the carpal joint.
  orient(arm.lower, turn(f, .86 * w.roll).multiply(frame(f, h)).multiply(arm.lowerOffset));
  const n = h.clone().multiplyScalar(arm.sign).applyAxisAngle(f, w.roll);
  const radial = cross(n, f).multiplyScalar(arm.sign);
  const tangent = n.clone().multiplyScalar(w.flex).addScaledVector(radial, w.deviation);
  const bend = turn(cross(f, tangent).normalize(), tangent.length());
  orient(arm.hand, bend.multiply(frame(f, n)).multiply(arm.palmOffset));
  if (g.grasp) poseDigits(arm, g.grasp);
  if (!g.alone) arm.hand.updateWorldMatrix(false, true);
  const wrist = point(arm.hand), elbow = point(arm.lower), world = rotation(arm.hand);
  const positionError = wrist.distanceTo(g.position);
  const orientationError = desired ? world.angleTo(desired) : 0;
  return { position: wrist, quaternion: world, elbow, shoulder: g.shoulder,
    palmNormal: arm.normal.clone().applyQuaternion(world), fingerDir: arm.dir.clone().applyQuaternion(world),
    positionError, orientationError, reached: positionError <= .001 && orientationError < 1e-5,
    clearance: clearance(elbow, wrist, body, g.radius), capsules: body, forearmRadius: g.radius,
    girdle: g.angles, elbowFlex, shoulderRoll: axial,
    swivel: Math.atan2(Math.sin(angle), Math.cos(angle)), pronation: w.roll,
    wristFlex: w.flex, wristDeviation: w.deviation };
}

function solve(r, goals, options) {
  const validRadius = r => Number.isFinite(r) && r >= 0;
  if (options.spineWeight !== undefined && (!validRadius(options.spineWeight) || options.spineWeight > 1))
    throw new RangeError('Expected spineWeight in [0, 1]');
  if (options.forearmRadius != null && !validRadius(options.forearmRadius))
    throw new RangeError('Invalid forearm radius');
  for (const c of options.capsules ?? []) {
    if (!validRadius(c.radius) || !c.a?.isVector3 || !c.end?.isVector3 || !Number.isFinite(c.a.distanceToSquared(c.end)))
      throw new TypeError('Expected capsule { a, end, radius }');
  }
  setup(r, goals, options.spine !== false, options.spineWeight, options);
  const axes = bodyAxes(r);
  const body = obstacles(r, axes, options);
  return goals.map(g => {
    g.radius = options.forearmRadius ?? .073 * g.length;
    return applyArm(g, axes, body);
  });
}

// For arm-motion.mjs, which follows the same arm through time.
export const armChain = { rig, request, setup, bodyAxes, collar, circle, bender, place, obstacles, clearance, poseDigits, orient };

function inRoom(target) {
  if (target.frame || target.over) throw new TypeError('A target on a joint needs planArmMotion or createArmMotion');
  return target;
}

// With `probe` only the joints from the collarbone to the hand follow in the world, for whoever
// asks how an arm would lie and puts it back with `putBack`. `settled` says that the matrices
// of the figure are already those of its joints.
export function putBack(skeleton, side, turns) {
  const { clavicle, scapula, upper, lower, hand } = rig(skeleton)[sideKey(side)];
  [clavicle, scapula, upper, lower, hand].forEach((bone, i) => {
    bone.quaternion.copy(turns[i]);
    bone.updateWorldMatrix(false, false);
  });
}
export function turnsOf(skeleton, side) {
  const { clavicle, scapula, upper, lower, hand } = rig(skeleton)[sideKey(side)];
  return [clavicle, scapula, upper, lower, hand].map(bone => bone.quaternion.clone());
}

export function solveHandChain(skeleton, side, target, opts = {}) {
  const r = rig(skeleton);
  return solve(r, [request(r[sideKey(side)], inRoom(target))], opts)[0];
}

export function solveTwoHandTargets(skeleton, leftTarget, rightTarget, opts = {}) {
  const r = rig(skeleton);
  const [left, right] = solve(r, [request(r.l, inRoom(leftTarget)), request(r.r, inRoom(rightTarget))], opts);
  return { left, right };
}

// Keep the fitted phalanx directions in palm coordinates as the object
// moves. The skeleton supplies its own link lengths and axial rolls.
export function gripTarget(grip, transform = { position: [0, 0, 0], rotation: [0, 0, 0, 1] }) {
  const { frame, wrist, links } = grip;
  return {
    position: v(...pointAt(transform, wrist)),
    palmNormal: v(...directionAt(transform, frame.palmAxisY)).negate(),
    fingerDir: v(...directionAt(transform, frame.palmAxisZ)),
    grasp: { type: 'opposed', directions: links.map(link => link.direction.slice()), grip },
  };
}

function shape(grasp) {
  const { type, radius = .025, amount = 1 } = typeof grasp === 'string' ? { type: grasp } : grasp;
  if (!Number.isFinite(radius) || radius <= 0 || !Number.isFinite(amount)) throw new RangeError('Invalid grasp');
  const strength = clamp(amount, 0, 1);
  switch (type) {
    case 'angles': {
      const { angles } = grasp;
      if (!angles || typeof angles !== 'object' || Array.isArray(angles)) throw new TypeError('Expected named digit angles');
      for (const controls of Object.values(angles)) {
        if (!controls || typeof controls !== 'object' || Array.isArray(controls)
            || !Object.values(controls).every(Number.isFinite)) throw new TypeError('Expected finite digit angles');
      }
      return { type, strength, angles };
    }
    case 'opposed': {
      const { directions, grip } = grasp;
      if (!Array.isArray(directions) || directions.length !== 15 ||
          ![...directions].every(d => Array.isArray(d) && d.length === 3 && [...d].every(Number.isFinite) && Math.hypot(...d) > 0))
        throw new RangeError('Expected 15 phalanx directions');
      return { type, strength, directions, grip };
    }
    case 'flat_palm': case 'open_support': case 'relaxed': case 'pinch': return { type, strength };
    case 'cylinder': return { type, strength, radius, bar: grasp.bar };
    default: throw new RangeError('Unknown grasp ' + type);
  }
}

const presets = { flat_palm: HANDSHAPES.flat, open_support: HANDSHAPES.open };

function poseDigits(arm, grasp) {
  const { model } = arm, { type, strength } = grasp;
  if (type === 'opposed') {
    const held = hold(arm, grasp);
    if (held !== null) return held;
    pointDigits(model, arm, grasp.directions, strength);
    return driven(model);
  }
  const long = spare(model, grasp, arm);
  let values;
  if (long) values = long;
  else if (type === 'angles') values = anglesOf(model, known(model, grasp.angles));
  else if (type === 'pinch') values = pinch(model);
  else if (type === 'cylinder') {
    const radius = grasp.radius / v().setFromMatrixScale(arm.hand.matrixWorld).x;
    values = fitDigits(model, 'cylinder', makeRoom(model, preparedWrap(model, radius) ?? wrapped(model, radius)));
    if (grasp.bar) values = closedOn(arm, values, grasp);
  }
  else if (type === 'relaxed') values = restingHand(model);
  else values = anglesOf(model, known(model, presets[type].angles));
  model.apply(values.map((value, i) => MathUtils.lerp(model.rest[i], value, strength)));
  return driven(model);
}

// Long nails close another way round, found once for each hand and object.
const spared = new WeakMap();
function spare(model, { type, radius }, arm) {
  if (type !== 'pinch' && type !== 'cylinder' || !anyLongNails(model.skeleton, model.side) || !handSkin(model.skeleton, model.side)) return null;
  if (!spared.has(model)) spared.set(model, new Map());
  const own = spared.get(model), key = type === 'pinch' ? type : Math.round(1e5 * radius / v().setFromMatrixScale(arm.hand.matrixWorld).x);
  if (!own.has(key)) own.set(key, (type === 'pinch' ? planHandshape(model.skeleton, model.side, 'pad_pinch') : planWrap(model.skeleton, model.side, key / 1e5)).values);
  return own.get(key);
}

const driven = model => model.hinges.filter(h => /_0[123]$/.test(h.name)).length;

// The index finger stays on the thumb and the others make room for rings.
function pinch(model) {
  return fitDigits(model, 'pinch', makeRoom(model, preparedHandshape(model, 'pad_pinch')?.values ?? anglesOf(model, known(model, HANDSHAPES.pad_pinch.angles)), 0), HANDSHAPES.pad_pinch.contacts);
}

// Chord lengths set the turning angle around the object plus a pad.
function wrapped(model, radius) {
  const shape = { thumb: { abduct: 34, flex: 6, roll: 22, mcp: 14, ip: 24 } };
  const fan = { index: 4, middle: 0, ring: -5, pinky: -12 };
  for (const [digit, chain] of Object.entries(model.digits)) {
    if (digit === 'thumb') continue;
    const [first, second, third] = chain.filter(h => !h.name.endsWith('_metacarpal'));
    const arc = length => Math.atan(.5 * length / (radius + .007)) / rad;
    const a = arc(second.offset.length()), b = arc(third.offset.length()), c = arc(.85 * third.offset.length());
    shape[digit] = { mcp: clamp(2 * a - 6, 20, 68), pip: Math.min(93, a + b), dip: Math.min(63, b + c), spread: fan[digit] };
  }
  return anglesOf(model, known(model, shape), anglesOf(model, known(model, HANDSHAPES.flat.angles)));
}

// The grip solver works with a plain hand of round links. Settle the skin of
// this hand on the same solids. The answer belongs to the grip, so a moving
// object keeps it.
const settled = new WeakMap();
function hold(arm, grasp) {
  const { model, dir, normal } = arm, { grip, strength } = grasp;
  if (!grip?.solids || !model.complete) return null;
  const skin = handSkin(model.skeleton, model.side);
  if (!skin?.members.every(list => list.length)) return null;
  const scale = v().setFromMatrixScale(arm.hand.matrixWorld).x;
  let fits = settled.get(grip);
  if (!fits) settled.set(grip, fits = new Map());
  let fit = fits.get(model);
  if (fit?.scale !== scale) {
    pointDigits(model, arm, grasp.directions);
    const across = cross(dir, normal), { palmAxisX, palmAxisY, palmAxisZ } = grip.frame, outside = partDistance(grip.solids);
    const axes = [0, 1, 2].map(i => across.clone().multiplyScalar(palmAxisX[i]).addScaledVector(normal, -palmAxisY[i]).addScaledVector(dir, palmAxisZ[i]));
    const distance = (P, at) => {
      const near = outside(axes.map((a, i) => grip.wrist[i] + scale * (a.x * P[at] + a.y * P[at + 1] + a.z * P[at + 2])));
      return { gap: near.gap / scale, normal: [0, 1, 2].map(k => axes.reduce((sum, a, i) => sum + near.normal[i] * a.getComponent(k), 0)) };
    };
    const held = grip.pads.map(({ digit }) => DIGITS.indexOf(digit));
    const values = model.measure().map((value, i) => clamp(value, model.angles[i].low, model.angles[i].high));
    relax(skin, values, values.slice(), [], { steps: 40, stride: .08, loose: 1.5, object: { distance, held } });
    fits.set(model, fit = { scale, values });
  }
  model.apply(fit.values.map((value, i) => MathUtils.lerp(model.rest[i], value, strength)));
  return driven(model);
}

// The ready grasps are for a bar straight across the palm. One that lies aslant
// needs its own angle in every finger. `bar` is { at, axis } from the wrist, as
// parts across the palm, out of it and along the fingers.
const aslant = new WeakMap();
function closedOn(arm, values, { radius, bar }) {
  const { model, dir, normal } = arm, skin = model.complete && handSkin(model.skeleton, model.side);
  if (!skin?.members.every(list => list.length)) return values;
  const scale = v().setFromMatrixScale(arm.hand.matrixWorld).x, key = [radius, scale, ...bar.at, ...bar.axis].map(x => x.toFixed(5)).join();
  let fits = aslant.get(model);
  if (!fits) aslant.set(model, fits = new Map());
  if (!fits.has(key)) {
    const across = cross(dir, normal), own = ([x, y, z]) => across.clone().multiplyScalar(x).addScaledVector(normal, y).addScaledVector(dir, z);
    const at = own(bar.at).divideScalar(scale), axis = own(bar.axis).normalize(), from = v(), to = Float64Array.from(values);
    const distance = (P, i) => {
      from.set(P[i], P[i + 1], P[i + 2]).sub(at);
      const far = from.addScaledVector(axis, -from.dot(axis)).length() || 1e-9;
      return { gap: far - radius / scale, normal: from.divideScalar(far).toArray() };
    };
    relax(skin, to, values, [], { steps: 40, stride: .08, loose: 1.5, object: { distance, held: DIGITS.map((_, i) => i), round: true } });
    fits.set(key, to);
  }
  return fits.get(key);
}

export function solveFingerGrasp(skeleton, side, grasp = 'relaxed') {
  const arm = rig(skeleton)[sideKey(side)];
  arm.hand.updateWorldMatrix(true, false);
  const driven = poseDigits(arm, shape(grasp));
  arm.hand.updateWorldMatrix(false, true);
  return { driven };
}
