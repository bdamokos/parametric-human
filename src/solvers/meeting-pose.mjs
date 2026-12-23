// Pose a figure as one of the people of a plan, at any second in any order.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { createChannelMixer } from './channel-mixer.mjs';
import { evaluateLocomotionPose, measureLegs } from './footstep-pose.mjs';
import { createIdleLife } from './idle-life.mjs';
import { evaluateAided, standAided } from './aided.mjs';
import { createRiderActor, holdOn, leaning, pulling, pushing, supportsOf } from './meeting-aids.mjs';
import { timeInto, trackAt, walkAt } from './track.mjs';
import { createWaitingHands } from './waiting-pose.mjs';
import { lookAround, waitAt } from './waiting.mjs';

const up = new Vector3(0, 1, 0), q = new Quaternion(), p = new Quaternion();
const spine = ['spine_01', 'spine_02', 'spine_03'], upright = {
  hip_l: { raise: 5.7 }, hip_r: { raise: 5.7 }, knee_l: { flex: 11.5 }, knee_r: { flex: 11.5 }, ankle_l: { flex: -5.7 }, ankle_r: { flex: -5.7 },
};
// How far the neck turns against the chest, in radians. The eyes do the rest.
const NECK = 1.2;

const ease = x => {
  const u = MathUtils.clamp(x, 0, 1);
  return u * u * (3 - 2 * u);
};

// Turn a bone and all it carries, about the vertical to the right.
function turn(bone, angle, axis = up) {
  bone.parent.getWorldQuaternion(p);
  bone.getWorldQuaternion(q).premultiply(new Quaternion().setFromAxisAngle(axis, -angle));
  bone.quaternion.copy(p.invert()).multiply(q).normalize();
  bone.updateWorldMatrix(false, true);
}

// Who somebody is for a planner: their outline and legs, as they stand. With
// `pushes`, the name or the record of a pram, a rollator or a chair, they have
// it before them, and with `rider: true` somebody sits in it. `uses: 'stick'`
// has them walk with a stick in `hand`, and `pulls` with a case behind it.
export function describeWalker(human, outline, { pushes, rider, uses, pulls, hand, ...person } = {}) {
  const { length, hips } = measureLegs(human.skeleton);
  return { outline, legLength: length, stanceWidth: MathUtils.clamp(hips.l[0] - hips.r[0], .15, .4), stepWidth: .12, ...pushes && pushing(human, outline, pushes, { rider }), ...uses && leaning(human, outline, uses, { hand }), ...pulls && pulling(human, outline, pulls, { hand }), ...person };
}

// The look two people give each other as they come closer, some two seconds
// before they pass. Where one has to turn the shoulders for it, a nod follows.
function glance(track, people, t) {
  let best = null;
  for (const { time, with: i, share = 0 } of track.meets ?? []) {
    const left = time - t, weight = ease((2.3 - left) / .3) * ease((left - 1) / .35);
    if (weight <= (best?.weight ?? 0) || !people[i]) continue;
    const other = trackAt(people[i], t);
    if (other) best = { weight, other, eyes: .94 * people[i].person.outline.head.high, nod: share > .3 ? ease((1.75 - left) / .25) * ease((left - 1.15) / .3) : 0 };
  }
  return best;
}

// Eyes on the phone, or on something around for a moment.
function wander({ head: { high } }, { x, z, yaw }, phone, wait, look, surfaceY) {
  if (!phone && !look) return {};
  const weight = phone ? Math.max(wait.weight, look?.weight ?? 0) : look.weight, eyes = .94 * high, angle = look?.yaw ?? 0, point = new Vector3(-3 * Math.sin(angle), eyes + 3 * (look?.pitch ?? 0), 3 * Math.cos(angle));
  if (phone) point.lerp(phone, look ? 1 - look.weight : 1);
  const target = point.applyAxisAngle(up, yaw).add(new Vector3(x, surfaceY, z)).toArray();
  return { gaze: { target, weight, headWeight: weight, headShare: phone ? .65 : .6 } };
}

/**
 * Draw `human` as the person `track` of a plan. `people`, all tracks of the
 * plan, lets them look at whom they meet. What they ride or push comes back as
 * `thing` and a stick as `aids.left` or `aids.right`, for `moveAid`. With a
 * `phone` from `createPhone`, they read it while they wait in a queue.
 */
export function createMeetingActor(human, track, { seed = track.person.seed ?? 0, surfaceY = 0, pose = {}, habit, people = [], phone } = {}) {
  const idle = createIdleLife({ seed, legs: measureLegs(human.skeleton), seekable: true, ...habit !== undefined && { habit } });
  const { aid, outline, support } = track.person, held = support && supportsOf(human, track);
  if (outline.rides) return createRiderActor(human, track, { seed, life: idle, people });
  const mixer = createChannelMixer({ layers: { walk: { priority: 1 } } }), hands = createWaitingHands(human, outline, track.waits ?? [], { phone, seed });
  for (const { start, plan, late } of track.walks) if (start > -Infinity) {
    // Both feet carry again before the first step.
    const at = Math.max(0, start - .7), fadeIn = Math.max(0, start - at), until = start + plan.duration + (late?.(Infinity) ?? 0);
    mixer.claim('walk', { channels: ['root', 'torso', 'head'], at, fadeIn, until });
    mixer.claim('walk', { channels: ['legs'], at, fadeIn, until, fadeOut: .4 });
  }
  return function draw(t, state = {}) {
    const walk = walkAt(track, t), { start, plan, twist, look: ahead } = walk, time = timeInto(walk, t), walking = start > -Infinity && time < plan.duration;
    const place = walking && time < .5 * plan.duration ? plan.apa.rest.center : plan.targetPos;
    const root = { x: place.x, z: place.z, yaw: MathUtils.radToDeg(-(walking ? plan.apa.rest.yaw : plan.targetYaw)) };
    const seen = walking && glance(track, people, t), wait = waitAt(track, t);
    let look = track.waits && !walking ? wander(outline, root, hands.phoneAt(wait), wait, lookAround(track, t), surfaceY) : {};
    if (seen) {
      // The bridge aims from where the figure stands before the walk is posed.
      const { x, z, yaw } = trackAt(track, t), angle = MathUtils.degToRad(-root.yaw) - yaw, dx = seen.other.x - x, dz = seen.other.z - z;
      const { cos, sin } = Math;
      look = { gaze: { target: [root.x + dx * cos(angle) - dz * sin(angle), surfaceY + seen.eyes, root.z + dx * sin(angle) + dz * cos(angle)], weight: seen.weight, headWeight: seen.weight, headShare: .5 } };
    }
    const frame = idle.sample(t, { ...state, pose: { surfaceY, ...pose, ...look, ...state.pose, root }, mixer, layers: { walk: { root, joints: upright } } });
    human.setPose(frame.pose);
    let aided;
    if (held && !walking) aided = standAided(human, held[track.walks.indexOf(walk)], plan.targetYaw);
    if (walking) {
      if (held) aided = evaluateAided(human, held[track.walks.indexOf(walk)], time);
      else evaluateLocomotionPose(human.skeleton, plan, time);
      const angle = twist?.(time) ?? 0, back = ahead?.(time) ?? 0;
      if (Math.abs(angle) + Math.abs(back) > 1e-4) {
        for (const name of spine) turn(human.bones[name], angle / spine.length);
        const level = NECK * Math.tanh((back + angle) / NECK);
        turn(human.bones.neck_01, -.45 * level);
        turn(human.bones.head, -.55 * level);
        solveArmClearance(human.skeleton, { swing: 1 });
      }
      if (seen?.nod) {
        const yaw = trackAt(track, t).head ?? 0;
        turn(human.bones.head, -.14 * seen.nod, new Vector3(Math.cos(yaw), 0, Math.sin(yaw)));
      }
    }
    hands.pose(wait);
    return { ...frame, walking, ...aid && holdOn(human, track, t), ...aided && { aids: aided.aids, hands: aided.hands } };
  };
}
