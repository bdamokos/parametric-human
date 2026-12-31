// Dog and walker share a route, or a caller supplies a moving collar.
// The free arm swings with the walk. The other follows the opposite foot
// until the slack runs out and the lead pulls the wrist towards the dog.
import { Vector3 } from 'three';
import { expectNumbers } from '../shared/options.mjs';
import { checkTime, dimensions, fitHand, hold } from './activity-pose.mjs';
import { clamp, other, sign, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { face, rotation, sides, X, Y, Z } from './locomotion-rig.mjs';

function collar({ x, y, z }) {
  if (![x, y, z].every(Number.isFinite)) throw TypeError('Expected a finite collar position {x,y,z}');
  return new Vector3(x, y, z);
}

export function planDogWalk({ skeleton, side = 'left', anchor, length = 1.28, gripRadius = .014, pull = .35, ...route }) {
  expectNumbers({ length, gripRadius, pull }, 'dog walk');
  if (!sides.includes(side) || length < .25 || length > 5 || gripRadius < .008 || gripRadius > .025 || pull < 0 || pull > 1)
    throw RangeError('Invalid leash hand, length, radius or pull');
  if (anchor !== undefined && typeof anchor !== 'function') anchor = collar(anchor);
  const body = dimensions(skeleton), { rig } = body;
  const { startPos = { x: 0, z: 0 }, startYaw = 0 } = route;
  route.targetPos ??= { x: startPos.x - 4 * Math.sin(startYaw), z: startPos.z + 4 * Math.cos(startYaw) };
  const walk = planFootsteps({ ...route, skeleton, armSwing: { [side]: false } });
  return { ...body, walk, duration: walk.duration, side, anchor, gripRadius, pull, leashLength: length, fit: fitHand(rig, side, gripRadius) };
}

// The sag is chosen for the length of the polyline the viewer draws.
// Once it reaches the floor, leave excess line there as slack.
export function drape(start, end, length, floor) {
  const count = 24, line = Array.from({ length: count + 1 }, () => new Vector3());
  function place(drop) {
    let used = 0;
    for (let i = 0; i <= count; i++) {
      const t = i / count, p = line[i].lerpVectors(start, end, t);
      p.y = Math.max(floor, p.y - drop * 4 * t * (1 - t));
      if (i) used += p.distanceTo(line[i - 1]);
    }
    return used;
  }
  let lo = 0, hi = length;
  if (start.distanceTo(end) < length) {
    for (let i = 0; i < 16; i++) {
      const mid = (lo + hi) / 2;
      if (place(mid) < length) lo = mid;
      else hi = mid;
    }
  }
  const used = place(lo);
  return { line, slack: Math.max(0, length - used), extension: Math.max(0, used - length) };
}

export function evaluateDogWalk(skeleton, plan, seconds) {
  checkTime(skeleton, plan, seconds);
  const { rig, walk, side, arm, span, leashLength, fit } = plan;
  const frame = evaluateLocomotionPose(skeleton, walk, seconds);
  const { time, feet, pelvis, yaw } = frame, k = sign(side);
  const facing = face(yaw), forward = Z.clone().applyQuaternion(facing);
  const out = X.clone().applyQuaternion(facing).multiplyScalar(k);
  const stride = feet[other(side)].ankle.clone().sub(feet[side].ankle).dot(forward) / rig.legLength;
  const floor = Math.min(...sides.map(s => feet[s].ankle.y - rig[s].height));
  const dog = pelvis.clone().setY(floor + .45).addScaledVector(out, .72 + .08 * Math.sin(2.2 * time))
    .addScaledVector(forward, 1.37 + .28 * plan.pull + .17 * Math.sin(3.1 * time));
  const anchor = collar(typeof plan.anchor === 'function' ? plan.anchor(time, frame) : plan.anchor ?? dog);
  const shoulder = plan.shoulders().addScaledVector(out, span);
  const from = anchor.clone().sub(shoulder);
  const bearing = clamp(Math.atan2(from.dot(out), Math.max(.05, from.dot(forward))), -.55, .82);
  const rest = shoulder.clone().addScaledVector(out, arm * .14).addScaledVector(Y, -arm * .69)
    .addScaledVector(forward, arm * (.51 + .19 * stride));
  const taut = smooth((anchor.distanceTo(rest) - leashLength + .16) / .32);
  const pull = taut * (.5 + .5 * plan.pull);
  const gripTurn = facing.clone().multiply(rotation(Y, k * bearing * (.4 + .55 * pull)))
    .multiply(rotation(X, .18 + .32 * pull - .12 * stride)).multiply(rotation(Z, -k * Math.PI / 2));
  const loop = Z.clone().applyQuaternion(gripTurn).multiplyScalar(.105);
  const toward = anchor.clone().sub(rest).sub(loop);
  const hand = rest.addScaledVector(toward.clone().normalize(), Math.max(0, toward.length() - leashLength) + .09 * arm * pull);
  // Even an unreachable collar must not stretch the arm. Report the extra
  // length needed at the hook rather than shifting the caller's anchor.
  const wrist = fit.position.clone().applyQuaternion(gripTurn);
  hand.add(wrist).sub(shoulder).clampLength(0, .92 * arm).add(shoulder).sub(wrist);
  const pole = shoulder.clone().addScaledVector(out, .14).addScaledVector(Y, -.4).addScaledVector(forward, -.16);
  const held = hold(rig, side, fit, hand, gripTurn, pole, toward.normalize().multiplyScalar(23 * pull));
  const handle = held.point, start = Z.clone().applyQuaternion(held.orientation).multiplyScalar(.105).add(handle);
  if (!plan.anchor) {
    // The dog's own stride eases as the lead runs out. Keep the collar at
    // the same height and leave caller-supplied animation exactly in place.
    const across = anchor.clone().sub(start).setY(0);
    const reach = Math.sqrt(Math.max(0, leashLength ** 2 - (start.y - anchor.y) ** 2));
    const ease = Math.min(.035, reach), excess = across.length() - (reach - ease);
    if (excess > 0) anchor.addScaledVector(across.normalize(), (ease ? ease * Math.tanh(excess / ease) : 0) - excess);
  }
  rig.pelvis.b.updateWorldMatrix(true, true);
  return { ...frame, handle, gripTurn: held.orientation, hand: held, anchor, pull,
    ...drape(start, anchor, leashLength, Math.min(start.y, anchor.y, floor + .006)) };
}
