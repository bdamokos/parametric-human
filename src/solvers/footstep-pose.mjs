// Absolute (seekable) floor locomotion for Three.Skeletons that use the
// contract's joint names. Axes and layering: docs/solvers.md.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { buildPlan, clamp, degree, left, sign, smooth } from './footstep-plan.mjs';

const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const down = new Vector3(0, -1, 0);
const sides = ['left', 'right'];
const rotation = (axis, angle) => new Quaternion().setFromAxisAngle(axis, angle);
const face = yaw => rotation(Y, -yaw);
const blend = (a, b, t) => a + (b - a) * t;
const minimumJerk = value => {
  const t = clamp(value);
  return t * t * t * (10 + t * (6 * t - 15));
};
const cache = new WeakMap();

// Inverse binds carry arbitrary rig roll and a mesh-space scale. Recover
// segment directions there, but measure actual lengths on the live rig.
function calibrate(skeleton, scale) {
  function bone(name) {
    const b = skeleton.getBoneByName(name);
    if (!b) throw new Error('Missing locomotion bone ' + name);
    return b;
  }
  const bind = new Map();
  skeleton.bones.forEach((b, i) => {
    const p = new Vector3(), q = new Quaternion();
    skeleton.boneInverses[i].clone().invert().decompose(p, q, new Vector3());
    bind.set(b, { p, q: q.normalize() });
  });
  const direction = (a, b) => bind.get(b).p.clone().sub(bind.get(a).p).normalize();
  const link = (b, next) => {
    const q = bind.get(b).q.clone();
    if (next) q.premultiply(new Quaternion().setFromUnitVectors(direction(b, next), down));
    const half = next && skeleton.getBoneByName(b.name.replace(/_([lr])$/, '_half_$1'));
    const local = a => bind.get(a.parent).q.clone().invert().multiply(bind.get(a).q);
    return { b, q, half, rest: half && local(b), halfRest: half && local(half) };
  };
  const pelvis = link(bone('pelvis'));
  const spine = ['spine_01', 'spine_02', 'spine_03'].map(name => link(bone(name)));
  const optional = name => skeleton.getBoneByName(name) && link(bone(name));
  const rig = { pelvis, spine, neck: optional('neck_01'), head: optional('head'), scale, legLength: 0 };
  for (const side of sides) {
    const get = name => bone(name + '_' + side[0]);
    const [hip, knee, foot, toe, upper, lower, hand] =
      ['thigh', 'calf', 'foot', 'ball', 'upperarm', 'lowerarm', 'hand'].map(get);
    const a = scale * knee.position.length(), b = scale * foot.position.length();
    const ball = toe.position.clone().multiplyScalar(scale).applyQuaternion(bind.get(foot).q);
    const height = -ball.y + .0125 * (a + b);
    const heel = new Vector3(0, -height, -.23 * ball.z);
    const offset = hip.position.clone().multiplyScalar(scale).applyQuaternion(pelvis.q);
    const middle = skeleton.getBoneByName('middle_01_' + side[0]);
    rig[side] = { a, b, height, heel, ball, offset,
      hip: link(hip, knee), knee: link(knee, foot), foot: link(foot), toe: link(toe),
      arm: link(upper, lower), forearm: link(lower, hand), hand: link(hand, middle) };
    rig.legLength += (a + b) / 2;
  }
  cache.set(skeleton, rig);
  return rig;
}

function rigFor(skeleton) {
  const pelvis = skeleton.getBoneByName('pelvis');
  if (!pelvis) throw new Error('Missing locomotion bone pelvis');
  const scale = pelvis.getWorldScale(new Vector3());
  if (scale.x <= 0 || Math.max(Math.abs(scale.x - scale.y), Math.abs(scale.z - scale.y)) > 1e-5)
    throw new RangeError('Locomotion requires positive uniform scale');
  const rig = cache.get(skeleton);
  return rig && Math.abs(rig.scale - scale.y) < 1e-6 ? rig : calibrate(skeleton, scale.y);
}

export function measureLegLength(skeleton) {
  return rigFor(skeleton).legLength;
}

export function planFootsteps(options) {
  return buildPlan({ ...options, legLength: options.skeleton ? measureLegLength(options.skeleton) : options.legLength });
}

// Cubic through two body knots, with the derivatives stored on each.
function between(a, b, time) {
  const dt = b.time - a.time, t = clamp((time - a.time) / dt);
  return { t, u: smooth(t), out: dt * t * (1 - t) ** 2, into: -dt * t * t * (1 - t) };
}

function bodyYaw({ apa, knots }, time) {
  if (knots.length === 1 || time <= knots[0].time) return (apa?.rest ?? knots[0]).yaw;
  let i = 0;
  while (i + 2 < knots.length && knots[i + 1].time < time) ++i;
  const a = knots[i], b = knots[i + 1], { u, out, into } = between(a, b, time);
  return blend(a.yaw, b.yaw, u) + out * a.yawRate + into * b.yawRate;
}

// Turns run from the top down. Each segment reads the body's own turning
// curve a little further ahead than the one below it, so onset, travel and
// arrival all keep the order and everyone arrives at the same final facing.
// Twist between neighbours saturates smoothly within the range of the spine.
const LEAD = { pelvis: .14, chest: .19, head: .34, gaze: .375 };
const TWIST = { pelvis: 15 * degree, chest: 15 * degree, head: 25 * degree, gaze: 20 * degree };
function facing(plan, time) {
  // The shortest initiation outlasts the longest preview. An instant start
  // does not, so grow the preview from zero there instead of jumping at t = 0.
  const ready = plan.apa ? 1 : smooth(time / .35);
  const result = {};
  let below = bodyYaw(plan, time), yaw = below;
  for (const part of ['pelvis', 'chest', 'head', 'gaze']) {
    const ahead = bodyYaw(plan, time + LEAD[part] * ready);
    yaw += TWIST[part] * Math.tanh((ahead - below) / TWIST[part]);
    result[part] = yaw;
    below = ahead;
  }
  return result;
}

// Each knot sits at the centre of double support. Transfer lasts 22%
// of a step (~11% of a stride). Blend rolls across, never reset at a knot.
function phase(plan, time) {
  const { steps, knots, weightBias, apa } = plan;
  if (!steps.length) return { center: knots[0].center.clone(), yaw: knots[0].yaw, load: 0,
    sway: weightBias * .032, drop: weightBias * .043, twist: 0, rise: 0, drive: 0 };
  let i = 0;
  while (i + 1 < steps.length && steps[i].end < time) ++i;
  const step = steps[i], prev = steps[i - 1];
  const initiating = apa && time < apa.settle;
  const a = initiating ? apa.rest : knots[i], b = initiating ? knots[0] : knots[i + 1];
  const { u, out, into } = between(a, b, time);
  const t = initiating ? 0 : between(a, b, time).t;
  const center = a.center.clone().lerp(b.center, u).addScaledVector(a.velocity, out).addScaledVector(b.velocity, into);
  const rise = Math.sin(Math.PI * t) ** 2;
  const drive = step.kind === 'close' ? .4 * (prev?.roll ?? 0) : Math.max(step.roll, prev?.roll ?? 0);
  const p = { step, t, time, prev, next: steps[i + 1], center, yaw: bodyYaw(plan, time), drive, rise,
    load: 0, twist: blend(a.twist, b.twist, u) };
  const stance = -sign(step.side);
  if (apa && !i) {
    // Load the standing leg in one monotonic move that ends with toe-off.
    // The stepping foot pushes; the body must never drift towards it.
    const shift = minimumJerk(time / apa.end), hold = 1 - smooth((t - .4) / .6);
    p.load = shift * hold;
    p.sway = blend(.032 * weightBias, stance * apa.shift, shift) * hold;
    p.drop = blend(.043 * weightBias, stance * .043, shift) * hold;
  } else {
    const shift = stance * rise + (i ? 0 : weightBias * (1 - smooth(t * 2)));
    p.sway = .032 * shift;
    p.drop = .043 * shift;
  }
  return p;
}

// Roll about one *fixed* patch. In heel support the pivot is on the sole.
// On the forefoot rotate about the MTP joint with ball bone counter-pitch,
// so the toe pad stays horizontal and the entire distal patch is stationary.
function footAt(leg, plan, phase, side) {
  const { step, prev, next, time, t } = phase;
  let plant = plan.feet[side], pitch = 0, swing = null;
  let lift = 0, toeBend = 0;
  if (step) {
    const moving = side === step.side;
    // Use seconds across the boundary: unequal durations must not change
    // the ankle velocity halfway through a transfer.
    const impact = (a, b) => {
      if (!a?.roll) return 0;
      const flat = blend(b.start, b.end, .19);
      return (15 + 3 * a.roll) * degree * (1 - smooth((time - a.land) / (flat - a.land)));
    };
    const push = (a, b) => {
      // Before the first step the heel only peels off as its leg unloads,
      // over the last half of the initiation. The toe pad stays planted.
      if (!a && plan.apa) {
        const { end } = plan.apa;
        return -(5 + 8 * b.roll) * degree * smooth((time - .48 * end) / (.52 * end));
      }
      if (!a?.roll) return 0;
      const flat = blend(a.start, a.end, .65);
      return -(25 + 5 * a.roll) * degree * smooth((time - flat) / (b.lift - flat));
    };
    if (!moving) {
      plant = step.support;
      pitch = impact(prev, step) + push(step, next);
    } else if (time <= step.lift) {
      plant = step.from;
      pitch = push(prev, step);
    } else if (time >= step.land) {
      plant = step.to;
      pitch = impact(step, next);
    } else {
      swing = (t - .11) / .78;
      const s = smooth(swing);
      const u = s - .70 * s ** 4 * (1 - s) * phase.drive;
      plant = { position: step.arc(u), yaw: blend(step.from.yaw, step.to.yaw, s) };
      const mid = -19 * degree * phase.drive;
      pitch = swing < .5 ? blend(push(prev, step), mid, smooth(2 * swing))
        : blend(mid, impact(step, next), smooth(2 * swing - 1));
      lift = (.041 + .011 * phase.drive) * Math.sin(Math.PI * swing) ** 2;
    }
  }
  const pivot = swing === null ? (pitch < 0 ? leg.ball : leg.heel)
    : leg.ball.clone().lerp(leg.heel, smooth((swing - .60) / .23));
  const roll = rotation(X, -pitch);
  const offset = pivot.clone().sub(pivot.clone().applyQuaternion(roll));
  const ankle = offset.applyQuaternion(face(plant.yaw)).add(plant.position);
  ankle.y += leg.height + lift;
  if (pitch < 0) toeBend = -pitch * (swing === null ? 1 : 1 - smooth((swing - .1) / .4));
  return { plant, yaw: plant.yaw, pitch, ankle, toeBend, swing, planted: swing === null,
    patch: swing !== null ? null : pitch < 0 ? 'ball' : pitch > 0 ? 'heel' : 'flat' };
}

// C1 upper envelope. Keep a little bend even at the limit of reach and
// lower the body instead of stretching bones or dragging a contact point.
function cap(a, b, width = .016) {
  const h = Math.max(0, width - Math.abs(a - b));
  return Math.min(a, b) - h * h / (4 * width);
}

function body(rig, p, feet) {
  const L = rig.legLength;
  const pelvisYaw = p.facing.pelvis - 7 * degree * p.twist;
  const orient = face(pelvisYaw).multiply(rotation(Z, p.drop));
  const center = p.center.addScaledVector(left(p.yaw), p.sway);
  center.addScaledVector(Z.clone().applyQuaternion(face(p.yaw)), L * .021 * p.twist ** 2);
  const rootOffset = rig.left.offset.clone().lerp(rig.right.offset, .5).applyQuaternion(orient);
  center.sub(rootOffset);
  // Midstance is high. Compress into each transfer with pelvic rotation,
  // so entering and leaving rest do not introduce a vertical pop.
  center.y += (rig.left.height + rig.right.height) / 2 + L * (.993 - .055 * p.twist ** 2 - .006 * p.load);
  for (const side of sides) {
    const leg = rig[side], foot = feet[side];
    foot.hip = leg.offset.clone().applyQuaternion(orient);
    const dx = center.x + foot.hip.x - foot.ankle.x;
    const dz = center.z + foot.hip.z - foot.ankle.z;
    const reach = leg.a ** 2 + leg.b ** 2 + 2 * leg.a * leg.b * Math.cos(2 * degree);
    const vertical = reach - dx * dx - dz * dz;
    if (vertical <= 0) throw RangeError('Footprint outside leg reach');
    center.y = cap(center.y, foot.ankle.y + Math.sqrt(vertical) - foot.hip.y);
  }
  for (const side of sides) {
    const leg = rig[side], foot = feet[side];
    foot.hip.add(center);
    if (!foot.planted && p.drive > 0) {
      // Solve for an ankle elevation giving 60 degrees of flexion at pass.
      // Keep the heel / toe envelope if it already requires more clearance.
      const d2 = leg.a ** 2 + leg.b ** 2 + leg.a * leg.b;
      const dx = foot.hip.x - foot.ankle.x, dz = foot.hip.z - foot.ankle.z;
      const height = foot.hip.y - Math.sqrt(Math.max(0, d2 - dx * dx - dz * dz));
      const weight = smooth((.37 - Math.abs(foot.swing - .5)) / .37);
      foot.ankle.y += -cap(0, foot.ankle.y - height, .008) * weight * smooth(p.drive / .6);
    }
  }
  return { center, orient, pelvisYaw };
}

function setWorld(link, frame) {
  const { b, q, half } = link;
  const parent = b.parent.getWorldQuaternion(new Quaternion()).normalize();
  b.quaternion.copy(parent.invert()).multiply(frame).multiply(q).normalize();
  if (half) {
    const swing = new Quaternion().setFromUnitVectors(Y.clone().applyQuaternion(link.rest),
      Y.clone().applyQuaternion(b.quaternion));
    half.quaternion.identity().slerp(swing, .5).multiply(link.halfRest);
  }
}

function poseLeg(leg, foot, yaw) {
  const { hip, ankle, pitch, toeBend } = foot;
  const axis = ankle.clone().sub(hip), d = axis.length();
  axis.divideScalar(d);
  const along = (d * d + leg.a ** 2 - leg.b ** 2) / (2 * d);
  const across = Math.sqrt(Math.max(0, leg.a ** 2 - along ** 2));
  const facing = face(blend(yaw, foot.yaw, .55));
  const pole = Z.clone().applyQuaternion(facing).projectOnPlane(axis).normalize();
  const knee = hip.clone().addScaledVector(axis, along).addScaledVector(pole, across);
  function aim(link, from, to) {
    const local = to.clone().sub(from).normalize().applyQuaternion(facing.clone().invert());
    setWorld(link, facing.clone().multiply(new Quaternion().setFromUnitVectors(down, local)));
  }
  aim(leg.hip, hip, knee);
  aim(leg.knee, knee, ankle);
  setWorld(leg.foot, face(foot.yaw).multiply(rotation(X, -pitch)));
  setWorld(leg.toe, face(foot.yaw).multiply(rotation(X, -pitch - toeBend)));
  foot.knee = knee;
  foot.kneeFlex = Math.acos(clamp((d * d - leg.a ** 2 - leg.b ** 2) / (2 * leg.a * leg.b), -1, 1));
}

function poseUpper(rig, plan, p, orient) {
  // Counter-lean: the ribcage tips back over the midline as the pelvis leaves it.
  const lean = p.load * -sign(p.step?.side) * 1.6 * degree;
  const chestYaw = p.facing.chest + 5 * degree * p.twist;
  const chest = face(chestYaw).multiply(rotation(Z, lean))
    .multiply(rotation(X, .04 * p.drive * Math.max(p.rise, .7 * p.load)));
  rig.spine.forEach((link, i) => setWorld(link, orient.clone().slerp(chest, (i + 1) / rig.spine.length)));
  if (plan.headLead !== false && rig.neck && rig.head) {
    // Hold the head level and steady in space. Only steering turns it.
    const head = face(p.facing.head);
    setWorld(rig.neck, chest.clone().slerp(head, .45));
    setWorld(rig.head, head);
  }
  for (const side of sides) {
    if (plan.armSwing === false || plan.armSwing[side] === false) continue;
    const arm = rig[side], dir = sign(side);
    const angle = dir * p.twist * 23 * degree;
    const frame = chest.clone().multiply(rotation(Z, dir * .16)).multiply(rotation(X, .065 - angle));
    setWorld(arm.arm, frame);
    frame.multiply(rotation(X, -.22 - .16 * Math.max(0, angle)));
    setWorld(arm.forearm, frame);
    setWorld(arm.hand, frame.multiply(rotation(X, .09)));
  }
  return chestYaw;
}

export function evaluateLocomotionPose(skeleton, plan, t) {
  if (!Number.isFinite(t)) throw TypeError('Expected time in seconds');
  const rig = rigFor(skeleton);
  if (Math.abs(plan.legLength - rig.legLength) > 1e-5) throw RangeError('Replan for this skeleton scale');
  const time = clamp(t, 0, plan.duration);
  const p = phase(plan, time);
  p.facing = facing(plan, time);
  const feet = { left: footAt(rig.left, plan, p, 'left'), right: footAt(rig.right, plan, p, 'right') };
  const { center, orient, pelvisYaw } = body(rig, p, feet);
  const pelvis = rig.pelvis.b;
  pelvis.position.copy(center).applyMatrix4(new Matrix4().copy(pelvis.parent.matrixWorld).invert());
  setWorld(rig.pelvis, orient);
  for (const side of sides) poseLeg(rig[side], feet[side], p.yaw);
  const chestYaw = poseUpper(rig, plan, p, orient);
  pelvis.updateWorldMatrix(true, true);
  return { time, feet, pelvis: center, yaw: p.yaw, pelvisYaw, chestYaw,
    headYaw: plan.headLead === false ? chestYaw : p.facing.head, gazeYaw: p.facing.gaze,
    sway: p.sway, apa: plan.apa ? clamp(time / plan.apa.end) : 1,
    doubleSupport: feet.left.planted && feet.right.planted,
    clearance: Math.hypot(feet.left.ankle.x - feet.right.ankle.x, feet.left.ankle.z - feet.right.ankle.z) };
}
