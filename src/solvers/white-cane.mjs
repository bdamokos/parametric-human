import { Quaternion, Vector3 } from 'three';
import { caneDimensions, createWhiteCane } from '../props/white-cane.mjs';
import { left, sign, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { face, rigFor, Y } from './locomotion-rig.mjs';
import { lend } from './loan.mjs';
import { caneGrip } from './white-cane-grip.mjs';

const forwardAt = yaw => new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
const at = bone => bone.getWorldPosition(new Vector3());

// Pivoting and gathering are done with the cane in front, off the ground.
function strokes(plan) {
  const { steps, duration } = plan;
  const taps = steps.filter(step => step.kind === 'walk' && step.strike > 0)
    .map(step => ({ time: step.land, side: -sign(step.side), lead: step.side }));
  if (!taps.length) return { taps, marks: [] };
  const first = steps.find(step => step.land === taps[0].time);
  const last = steps.findIndex(step => step.land === taps.at(-1).time);
  const start = steps[0] === first ? 0 : first.start;
  const end = Math.min(duration, steps[last + 1]?.land ?? duration);
  return { taps, marks: [{ time: start, side: 0 }, ...taps, { time: end, side: 0 }] };
}

function sweep(marks, time) {
  const standby = .023;
  if (marks.length === 0 || time <= marks[0].time || time >= marks.at(-1).time)
    return { side: 0, lift: standby };
  let i = 1;
  while (marks[i].time < time) i++;
  const [a, b] = [marks[i - 1], marks[i]];
  const phase = (time - a.time) / (b.time - a.time);
  const wave = Math.sin(Math.PI * phase), u = (1 - Math.cos(Math.PI * phase)) / 2;
  const side = a.side * (1 - u) + b.side * u;
  const lift = .026 * wave ** 2 + standby * ((a.side === 0 ? 1 - u : 0) + (b.side === 0 ? u : 0));
  // Hold the endpoint in world space just long enough for the tip to touch
  // without dragging. Blend back into the moving arc after each tap.
  const end = phase < .5 ? a : b;
  const planted = 1 - smooth(Math.min(phase, 1 - phase) / .16);
  return { side, lift, anchor: end.point, planted, tap: time === b.time ? b.lead : undefined };
}

function putCane(prop, { position, quaternion }) {
  if (prop.parent) {
    prop.position.copy(prop.parent.worldToLocal(position.clone()));
    prop.quaternion.copy(prop.parent.getWorldQuaternion(new Quaternion()).invert().multiply(quaternion));
    prop.scale.setScalar(1 / prop.parent.getWorldScale(new Vector3()).x);
  } else {
    prop.position.copy(position);
    prop.quaternion.copy(quaternion);
    prop.scale.setScalar(1);
  }
  prop.updateWorldMatrix(true, true);
}

// World-space, seekable mobility cane walk for an assembled adult.
export function createCaneWalk(human, { side = 'right', length, armSwing = true, ...options } = {}) {
  if (!human?.skeleton || human.meta?.stage !== 'adult' || human.disposed)
    throw new TypeError('Expected an assembled adult');
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected left or right hand');
  const { skeleton } = human, k = sign(side), key = side[0];
  const rig = rigFor(skeleton), { scale, legLength: leg } = rig;
  const plan = planFootsteps({ ...options, skeleton, armSwing: armSwing === false ? false : { ...armSwing, [side]: false } });
  const floor = (x, z) => plan.ground?.height(x, z) ?? 0;
  const { arm, forearm, hand } = rig[side];
  const bind = bone => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert());
  const shoulderRise = scale * bind(arm.b).sub(bind(rig.pelvis.b)).y;
  const halfShoulders = .5 * scale * bind(rig.left.arm.b).distanceTo(bind(rig.right.arm.b));
  const width = Math.max(.34 * leg, halfShoulders + .09 * leg);
  const tipAt = (position, yaw, side) => position.clone().addScaledVector(left(yaw), side * width)
    .addScaledVector(forwardAt(yaw), (.99 + .055 * (1 - side ** 2)) * leg);
  const armLength = scale * (forearm.b.position.length() + hand.b.position.length());
  const start = sampleHips(skeleton, plan, 0, true).position;
  const rise = start.y - floor(start.x, start.z) + shoulderRise - .62 * armLength;
  const { gripTop, gripRadius, tipRadius } = caneDimensions;
  const fitted = Math.hypot(rise - tipRadius, .68 * leg) + gripTop + tipRadius;
  length ??= fitted;
  if (!Number.isFinite(length) || Math.abs(length - fitted) > .14 * leg)
    throw new RangeError('White cane length is outside this adult’s fit range');
  const grip = caneGrip(skeleton, side, scale, gripRadius);
  const prop = createWhiteCane({ length });
  const { reach } = prop.userData, { marks, taps } = strokes(plan);
  for (const tap of taps) {
    const { position, yaw } = sampleHips(skeleton, plan, tap.time);
    tap.point = tipAt(position, yaw, tap.side);
    tap.point.y = floor(tap.point.x, tap.point.z);
  }
  const borrowed = [];
  skeleton.getBoneByName('clavicle_' + key).traverse(bone => { if (bone.isBone) borrowed.push(bone); });
  let disposed = false;

  function sample(seconds) {
    if (disposed) throw new Error('The cane walk has been disposed');
    const body = evaluateLocomotionPose(skeleton, plan, seconds);
    const free = borrowed.map(bone => bone.quaternion.clone());
    const sw = sweep(marks, body.time), tip = tipAt(body.pelvis, body.yaw, sw.side);
    if (sw.anchor) tip.lerp(sw.anchor, sw.planted);
    tip.y = floor(tip.x, tip.z) + tipRadius + sw.lift;
    const held = body.pelvis.clone().addScaledVector(left(body.chestYaw), (.115 * k + .072 * sw.side) * leg)
      .addScaledVector(forwardAt(body.chestYaw), .37 * leg);
    const run = Math.hypot(held.x - tip.x, held.z - tip.z);
    held.y = tip.y + Math.sqrt(Math.max(0, reach ** 2 - run ** 2));

    const elbowPole = at(arm.b).add(new Vector3(.20 * k, -.34, -.22).multiplyScalar(leg).applyQuaternion(face(body.chestYaw)));
    const attached = grip.hold(held, tip, forwardAt(body.chestYaw), elbowPole);
    lend(skeleton, borrowed, free);
    putCane(prop, attached);
    const tipCenter = attached.position.clone().addScaledVector(attached.shaft, -reach);
    const tipBottom = tipCenter.clone().addScaledVector(Y, -tipRadius);
    return { ...body, grip: attached.position, tip: tipBottom, tipCenter, arm: attached.arm, tap: sw.tap };
  }

  return { prop, plan, taps, duration: plan.duration, sample, dispose() {
    if (disposed) return;
    disposed = true;
    prop.userData.dispose();
  } };
}
