import { Matrix4, Quaternion, Vector3 } from 'three';
import { isAdult } from '../shared/grown.mjs';
import { left, sign, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps, sampleHips } from './footstep-pose.mjs';
import { face, rigFor, Y } from './locomotion-rig.mjs';
import { lend } from './loan.mjs';
import { caneGrip } from './white-cane-grip.mjs';
import { evaluateBalanceRecovery } from './recovery.mjs';
import { planCaneRoute, rollCaneRoute } from './white-cane-route.mjs';

const forwardAt = yaw => new Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
const at = bone => bone.getWorldPosition(new Vector3());

// Pivots and gathering bring the cane back in front of the traveller.
function strokes(plan, contact) {
  const { steps, duration } = plan;
  const taps = steps.filter(step => step.kind === 'walk' && (contact || step.strike > 0))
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

function putCane(prop, { position, quaternion }, roll) {
  if (prop.parent) {
    prop.position.copy(prop.parent.worldToLocal(position.clone()));
    prop.quaternion.copy(prop.parent.getWorldQuaternion(new Quaternion()).invert().multiply(quaternion));
    prop.scale.setScalar(1 / prop.parent.getWorldScale(new Vector3()).x);
  } else {
    prop.position.copy(position);
    prop.quaternion.copy(quaternion);
    prop.scale.setScalar(1);
  }
  const { loop, roller } = prop.userData;
  if (loop) {
    // The cord hangs from the cap in world gravity as the wrist turns.
    const vertical = Y.clone().applyQuaternion(quaternion.clone().invert());
    const across = new Vector3(1, 0, 0).projectOnPlane(vertical);
    if (across.lengthSq() < 1e-8) across.set(0, 0, 1).projectOnPlane(vertical);
    across.normalize();
    loop.quaternion.setFromRotationMatrix(new Matrix4().makeBasis(across, vertical, across.clone().cross(vertical)));
  }
  if (roller && roll !== undefined) roller.rotation.y = roll;
  prop.updateWorldMatrix(true, true);
}

// World-space, seekable mobility cane walk for an assembled adult.
export function createCaneWalk(human, { createProp, side = 'right', length, armSwing = true,
  technique = 'two-point', cane, tactile, detect = technique === 'constant-contact' || tactile !== undefined, ...options } = {}) {
  if (!human?.skeleton || !isAdult(human) || human.disposed)
    throw new TypeError('Expected an assembled adult');
  if (typeof createProp !== 'function') throw new TypeError('Expected createProp: createWhiteCane');
  if (side !== 'left' && side !== 'right') throw new RangeError('Expected left or right hand');
  if (technique !== 'two-point' && technique !== 'constant-contact') throw new RangeError('Expected two-point or constant-contact technique');
  if (tactile !== undefined && typeof tactile !== 'function') throw new TypeError('Expected tactile(x, z)');
  const contact = technique === 'constant-contact';
  const { skeleton } = human, k = sign(side), key = side[0];
  const rig = rigFor(skeleton), { scale, legLength: leg } = rig;
  const plan = planFootsteps({ ...options, skeleton, armSwing: armSwing === false ? false : { ...armSwing, [side]: false } });
  const floor = (x, z) => plan.ground?.height(x, z) ?? 0;
  const { arm, forearm, hand } = rig[side];
  const bind = bone => new Vector3().setFromMatrixPosition(skeleton.boneInverses[skeleton.bones.indexOf(bone)].clone().invert());
  const shoulderRise = scale * bind(arm.b).sub(bind(rig.pelvis.b)).y;
  const halfShoulders = .5 * scale * bind(rig.left.arm.b).distanceTo(bind(rig.right.arm.b));
  const width = contact ? halfShoulders + .025 : Math.max(.34 * leg, halfShoulders + .09 * leg);
  const tipAt = (position, yaw, side) => position.clone().addScaledVector(left(yaw), side * width)
    .addScaledVector(forwardAt(yaw), (.99 + .055 * (1 - side ** 2)) * leg);
  const armLength = scale * (forearm.b.position.length() + hand.b.position.length());
  const start = sampleHips(skeleton, plan, 0, true).position;
  const carryRise = shoulderRise - .62 * armLength;
  const height = start.y - floor(start.x, start.z) + shoulderRise - .62 * armLength;
  const prop = createProp({ ...cane, length: length ?? cane?.length, fit: { height, run: .68 * leg, adjustment: .14 * leg } });
  const { reach, tipRadius, gripRadius } = prop.userData;
  if (prop.userData.folded) {
    prop.userData.dispose();
    throw new RangeError('Open the folding cane before walking');
  }
  const grip = caneGrip(skeleton, side, scale, gripRadius);
  const { marks, taps } = strokes(plan, contact);
  for (const tap of taps) {
    const { position, yaw } = sampleHips(skeleton, plan, tap.time);
    tap.point = tipAt(position, yaw, tap.side);
    tap.point.y = floor(tap.point.x, tap.point.z);
  }
  function nominal(time, position, yaw) {
    const sw = sweep(marks, time), point = tipAt(position, yaw, sw.side);
    if (!contact && sw.anchor) point.lerp(sw.anchor, sw.planted);
    point.y = floor(point.x, point.z);
    return { point, sw, position, yaw };
  }
  const route = planCaneRoute(plan, time => {
    const { position, yaw } = sampleHips(skeleton, plan, time);
    return nominal(time, position, yaw);
  }, floor, tactile, tipRadius, detect && Boolean(plan.ground || tactile), side, skeleton);
  function surfaceNormal(point, event) {
    const n = contact && !event && plan.ground ? new Vector3(...plan.ground.at(point.x, point.z).normal) : Y;
    return n.y >= .65 ? n : Y;
  }
  function gripAt(position, yaw, stroke, tip, reaching) {
    const forward = forwardAt(yaw);
    const held = position.clone().addScaledVector(left(yaw), (.115 * k + .072 * stroke) * leg)
      .addScaledVector(forward, .37 * leg);
    const riseFor = () => Math.sqrt(Math.max(0, reach ** 2 - Math.hypot(held.x - tip.x, held.z - tip.z) ** 2));
    if (reaching) {
      // Keep the shaft clear of the legs and let the hand follow the
      // tip forward when it sounds a lower surface.
      const close = Math.min(.25 * leg, Math.max(0, .76 * leg - Math.hypot(position.x - tip.x, position.z - tip.z)));
      held.addScaledVector(forward, .075 * leg - .16 * close);
      held.addScaledVector(left(yaw), k * .45 * close);
      const dip = position.y + carryRise - (tip.y + riseFor());
      held.addScaledVector(forward, Math.min(.09, .90 * Math.max(0, dip - .012)));
    }
    held.y = tip.y + riseFor();
    return held;
  }
  const roll = contact && prop.userData.roller ? rollCaneRoute(route, (frame, travel) => {
    const { point, position, yaw, sw, event } = frame;
    const normal = surfaceNormal(point, event);
    const centre = point.clone().addScaledVector(normal, tipRadius);
    const shaft = gripAt(position, yaw, sw.side, centre, true).sub(centre).normalize();
    const tangent = normal.clone().cross(shaft);
    // Only the component the axial bearing can roll contributes. The
    // nearly vertical tip can slip instead of spinning around its point.
    return -travel.dot(tangent) / (tipRadius * Math.max(.12, tangent.lengthSq()));
  }) : null;
  const borrowed = [];
  skeleton.getBoneByName('clavicle_' + key).traverse(bone => { if (bone.isBone) borrowed.push(bone); });
  let disposed = false;

  function sample(seconds) {
    if (disposed) throw new Error('The cane walk has been disposed');
    if (!Number.isFinite(seconds)) throw new TypeError('Expected time in seconds');
    const time = Math.max(0, Math.min(route.duration, seconds));
    const body = route.held ? evaluateBalanceRecovery(skeleton, route.held, route.body(time)) : evaluateLocomotionPose(skeleton, plan, route.at(time));
    const walkTime = body.clock ?? body.time;
    const free = borrowed.map(bone => bone.quaternion.clone());
    const { point, sw, event, checking } = route.tip(time, nominal(walkTime, body.pelvis, body.yaw));
    const normal = surfaceNormal(point, event);
    const tip = point.clone().addScaledVector(normal, tipRadius + (contact || event ? 0 : sw.lift));
    const held = gripAt(body.pelvis, body.chestYaw, sw.side, tip, contact || event);

    const elbowPole = at(arm.b).add(new Vector3(.20 * k, -.34, -.22).multiplyScalar(leg).applyQuaternion(face(body.chestYaw)));
    const attached = grip.hold(held, tip, forwardAt(body.chestYaw), elbowPole);
    lend(skeleton, borrowed, free);
    putCane(prop, attached, roll?.(time));
    const tipCenter = attached.position.clone().addScaledVector(attached.shaft, -reach);
    const tipBottom = tipCenter.clone().addScaledVector(normal, -tipRadius);
    return { ...body, time, walkTime, event: event?.kind, checking: Boolean(checking), grip: attached.position, tip: tipBottom, tipCenter, arm: attached.arm, tap: sw.tap };
  }

  const strikes = taps.map(tap => ({ ...tap, walkTime: tap.time, time: route.wallTime(tap.time) }));
  const events = route.events.map(e => ({ kind: e.kind, point: e.edge.clone(),
    found: e.hit, pause: e.arrival, resume: e.departure, walkTime: e.stop }));
  return { prop, plan, taps: strikes, events, duration: route.duration, sample, dispose() {
    if (disposed) return;
    disposed = true;
    prop.userData.dispose();
  } };
}
