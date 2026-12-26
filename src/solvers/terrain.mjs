// Feet on any ground, from one callback that says how high the surface is, which
// way it faces, how far it gives and how well it grips. A walk over it, and any
// other pose laid on it. World metres, +Y up. Docs: docs/terrain-athletic.md.
import { Quaternion, Vector3 } from 'three';
import { clamp, degree, smooth } from './footstep-plan.mjs';
import { evaluateLocomotionPose, planFootsteps } from './footstep-pose.mjs';
import { X, Z, sides, carryArm, face, poseLeg, rigFor, rotation, setWorld } from './locomotion-rig.mjs';
import { adult, dress, hipsOver, layFoot, lower, pivoted, press, readTerrain, restFoot } from './terrain-feet.mjs';

export { SURFACES, readTerrain } from './terrain-feet.mjs';

// A walk over the terrain, seekable at any second. Takes `sample`, `surface` and
// `mass` as readTerrain does and every other option of planFootsteps. People
// tread carefully on what is slippery: shorter steps, a flatter foot and guarding
// arms, along the whole way when they can see it coming.
export function createTerrainWalk(human, { sample, surface, mass, walker, ...options } = {}) {
  const { skeleton } = adult(human), ground = readTerrain(sample, { surface, mass }), wary = options.targetPos ? caution(ground, options) : 0;
  if (options.ground !== undefined) throw new TypeError('Give the ground as sample(x, z)');
  const plan = planFootsteps({ ...options, skeleton, ground, walker: { ...walker, ...wary && { balance: Math.min(walker?.balance ?? 1, 1 - .7 * wary) } } });
  // The planner rests every shoe on the surface. Add how heel and forefoot sink.
  const seen = new Set(), soles = plan.soles;
  const settle = (foot, side) => {
    if (seen.has(foot)) return;
    seen.add(foot);
    const { rest } = foot, { dip = 0 } = press(rest, soles[side], ground, foot.position.x, foot.position.z, foot.yaw);
    rest.along += dip;
  };
  for (const { side, from, to, support } of plan.steps) {
    settle(from, side);
    settle(to, side);
    settle(support, side === 'left' ? 'right' : 'left');
  }
  for (const side of sides) settle(plan.feet[side], side);
  let disposed = false;
  return { plan, ground, duration: plan.duration,
    sample(seconds) {
      if (disposed || human.disposed) throw new Error('The terrain walk is disposed');
      const frame = evaluateLocomotionPose(skeleton, plan, seconds);
      if (wary) guard(skeleton, wary * smooth(seconds / .6));
      dress(human);
      return frame;
    },
    dispose() { disposed = true; } };
}
// Poor grip anywhere along the way makes the whole walk a little careful.
function caution(ground, { startPos = { x: 0, z: 0 }, targetPos, waypoints = [] }) {
  let grip = 1;
  const stops = [startPos, ...waypoints, targetPos];
  for (let i = 1; i < stops.length; i++) for (let k = 0; k <= 24; k++) {
    const { x, z } = new Vector3().lerpVectors(new Vector3(stops[i - 1].x, 0, stops[i - 1].z), new Vector3(stops[i].x, 0, stops[i].z), k / 24);
    grip = Math.min(grip, ground.at(x, z).friction);
  }
  return smooth((.34 - grip) / .26);
}
// Arms away from the body and bent, ready to balance. They keep some of their swing.
function guard(skeleton, share) {
  const rig = rigFor(skeleton), chest = own(rig.spine.at(-1), new Quaternion()), ahead = Z.clone().applyQuaternion(chest), heading = face(Math.atan2(-ahead.x, ahead.z));
  for (const side of sides) {
    const arm = rig[side], k = side === 'left' ? 1 : -1, [upper, fore, hand] = [arm.arm, arm.forearm, arm.hand].map(link => own(link, new Quaternion()));
    const wide = heading.clone().multiply(rotation(Z, k * 34 * degree)).multiply(rotation(X, -8 * degree)), bent = wide.clone().multiply(rotation(Z, -k * 12 * degree)).multiply(rotation(X, -42 * degree));
    const bend = fore.clone().invert().multiply(hand);
    carryArm(skeleton, side, arm.arm, upper.slerp(wide, .85 * share));
    arm.arm.b.updateWorldMatrix(true, false);
    setWorld(arm.forearm, fore.slerp(bent, .85 * share));
    arm.forearm.b.updateWorldMatrix(false, true);
    setWorld(arm.hand, fore.multiply(bend));
    arm.hand.b.updateWorldMatrix(false, true);
  }
}

// Lay any pose that was made for a flat floor on the terrain: idle life, a
// gesture, a pose entry, a clip. Call `conform()` after the pose, every frame.
// Each foot keeps its place, its turn and the height it had over the floor. The
// ankles take the slope, the hips come down for the lower foot and the knees bend
// for the higher one. Everything above the hips keeps its shape. `floor` is the
// height the pose stands on.
export function createTerrainStance(human, { sample, surface, mass, floor = 0 } = {}) {
  const { skeleton } = adult(human), ground = readTerrain(sample, { surface, mass });
  let disposed = false;
  return { ground, conform({ floor: under = floor, dressed = true } = {}) {
    if (disposed || human.disposed) throw new Error('The terrain stance is disposed');
    human.root.updateMatrixWorld(true);
    const rig = rigFor(skeleton), pelvis = rig.pelvis.b, feet = {}, at = pelvis.getWorldPosition(new Vector3());
    let drop = Infinity;
    for (const side of sides) {
      const leg = rig[side], foot = feet[side] = { ...readFoot(leg), hip: leg.hip.b.getWorldPosition(new Vector3()) }, sole = leg.sole?.(foot.pitch, foot.toeBend) ?? pivoted(leg, foot.pitch);
      foot.flex = kneeOf(leg);
      foot.lift = Math.max(0, foot.ankle.y - under - sole.height);
      foot.x = foot.ankle.x + Math.sin(foot.yaw) * sole.forward;
      foot.z = foot.ankle.z - Math.cos(foot.yaw) * sole.forward;
    }
    // A pose that hovers by a few millimetres stands. One that is in the air stays there.
    const least = Math.min(...sides.map(side => feet[side].lift)), hovers = least * (1 - smooth((least - .01) / .03));
    for (const side of sides) {
      const foot = feet[side], lift = foot.lift - hovers;
      foot.lift = lift < 5e-4 ? 0 : lift;
      foot.hip.y -= hovers;
      foot.rest = restFoot(rig[side].under, ground, foot.x, foot.z, foot.yaw);
      Object.assign(foot, layFoot(rig[side], ground, foot.rest, { ...foot, load: 1 - smooth(foot.lift / .04) }));
    }
    at.y -= hovers;
    // Knees keep a little of their bend, and get some where one foot stands higher.
    const [low, high] = sides.map(side => feet[side].rest.height).sort((a, b) => a - b), uneven = smooth((high - low) / .04), width = .02 * rig.legLength * uneven;
    for (const side of sides) {
      const foot = feet[side], top = hipsOver(rig[side], foot, foot.hip, Math.max(Math.min(foot.flex, 6 * degree), 6 * degree * uneven)) - foot.hip.y;
      drop = drop === Infinity ? top : lower(drop, top, width);
    }
    // Hips ride at the mean of the two feet when both legs reach it.
    const mean = sides.reduce((sum, side) => sum + feet[side].rest.height - feet[side].rest.sink, 0) / 2 - under;
    drop = lower(mean, drop, width);
    at.y += drop;
    pelvis.position.copy(pelvis.parent.worldToLocal(at.clone()));
    pelvis.updateWorldMatrix(true, true);
    for (const side of sides) {
      const foot = feet[side], yaw = kneeYaw(foot);
      foot.hip.y += drop;
      poseLeg(rig[side], foot, yaw);
    }
    pelvis.updateWorldMatrix(true, true);
    if (dressed) dress(human);
    return { drop, pelvis: at, feet };
  }, dispose() { disposed = true; } };
}

// The turn of a posed foot, its roll and the bend of its toes. A foot that is
// also tipped sideways gives that up: the ground decides it now.
const own = (link, target) => link.b.getWorldQuaternion(target).normalize().multiply(link.q.clone().invert());
function readFoot(leg) {
  const turn = own(leg.foot, new Quaternion()), ahead = Z.clone().applyQuaternion(turn), side = X.clone().applyQuaternion(turn);
  const yaw = Math.atan2(side.z, side.x), pitch = Math.atan2(ahead.y, ahead.dot(Z.clone().applyQuaternion(face(yaw))));
  const toe = Z.clone().applyQuaternion(own(leg.toe, new Quaternion())), rise = Math.atan2(toe.y, toe.dot(Z.clone().applyQuaternion(face(yaw))));
  const toeBend = clamp(rise - pitch, -20 * degree, 80 * degree), knee = leg.knee.b.getWorldPosition(new Vector3());
  return { yaw, pitch, toeBend, ankle: leg.foot.b.getWorldPosition(new Vector3()), knee };
}
const kneeOf = leg => {
  const [hip, knee, ankle] = [leg.hip, leg.knee, leg.foot].map(({ b }) => b.getWorldPosition(new Vector3()));
  return knee.clone().sub(hip).angleTo(ankle.sub(knee));
};
// poseLeg turns the knee 55 % of the way to the toes. Find the body yaw that
// keeps the knee pointing where the pose had it.
function kneeYaw({ hip, knee, ankle, yaw }) {
  const out = knee.clone().sub(hip.clone().lerp(ankle, .5));
  out.y = 0;
  if (out.length() < .02) return yaw;
  const own = Math.atan2(-out.x, out.z), off = Math.atan2(Math.sin(own - yaw), Math.cos(own - yaw));
  return yaw + clamp(off, -1, 1) / .45 * smooth((out.length() - .02) / .04);
}
