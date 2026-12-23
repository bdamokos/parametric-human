// Pose a figure as one of the people of a group, at any second in any order.
import { Quaternion, Vector3 } from 'three';
import { createGazeDriver } from '../gaze.mjs';
import { solveArmClearance } from '../shared/arm-clearance.mjs';
import { createMeetingActor } from './meeting-pose.mjs';
import { trackAt } from './track.mjs';
import { DEG } from './vectors.mjs';

const { abs, cos, sin, tan } = Math;
const up = new Vector3(0, 1, 0), spine = ['spine_01', 'spine_02', 'spine_03'], neck = { neck_01: .45, head: .55 };

// Turn a bone and all it carries about an axis of the world, in degrees.
const parent = new Quaternion(), own = new Quaternion(), by = new Quaternion();
function turn(bone, axis, angle) {
  if (!bone || abs(angle) < 1e-4) return;
  bone.parent.getWorldQuaternion(parent);
  bone.getWorldQuaternion(own).premultiply(by.setFromAxisAngle(axis, angle * DEG));
  bone.quaternion.copy(parent.invert()).multiply(own).normalize();
  bone.updateWorldMatrix(false, true);
}

/**
 * Draw `human` as person `i` of a plan from `planGroup`. Trunk, head and eyes
 * follow the talk, while they stand and through every small step. The options
 * are those of `createMeetingActor`. Pass `standing` from `planStanding` for a
 * way to stand of their own. What `draw(t, state)` returns also says who
 * `speaks` and whom they look at.
 */
export function createGroupActor(human, plan, i, options = {}) {
  // The driver has to see the eyes at rest.
  human.setPose({});
  const eyes = createGazeDriver(human), track = plan.people[i], draw = createMeetingActor(human, track, { people: plan.people, ...options }), { bones } = human;
  const { outline } = track.person, middle = new Vector3(), side = new Vector3();
  return function drawAt(t, state) {
    const at = trackAt(track, t);
    if (!at) return null;
    const frame = draw(t, state), { turned } = at;
    if (!turned) return frame;
    const { head, trunk, free, ahead, eyes: look, looksAt } = turned, { yaw } = at;
    // Hands on wheels keep the shoulders where they are.
    const round = outline.rides || track.person.support || outline.grips ? 0 : trunk;
    for (const name of spine) turn(bones[name], up, round / spine.length);
    // What the walk has the face do gives way to whoever is looked at.
    const face = head[0] - round + (frame.walking ? free * (ahead - yaw) / DEG : 0);
    side.set(cos(yaw - head[0] * DEG), 0, sin(yaw - head[0] * DEG));
    for (const [name, share] of Object.entries(neck)) {
      turn(bones[name], up, share * face);
      turn(bones[name], side, share * head[1]);
    }
    if (round && frame.walking) solveArmClearance(human.skeleton, { swing: 1 });
    if (eyes && free > 0) {
      const there = looksAt !== null && trackAt(plan.people[looksAt], t);
      bones.eye_l.getWorldPosition(middle).add(bones.eye_r.getWorldPosition(new Vector3())).multiplyScalar(.5);
      const far = there ? Math.hypot(there.x - middle.x, there.z - middle.z) : 2, angle = yaw - look[0] * DEG;
      const target = new Vector3(middle.x - far * sin(angle), middle.y - far * tan(look[1] * DEG), middle.z + far * cos(angle));
      frame.gaze = eyes.lookAt(target, { angles: frame.pose?.eyes, weight: free });
      human.updateOptics?.(human.state?.pose ?? frame.pose ?? {}, frame.gaze);
    }
    return { ...frame, ...turned, speaks: plan.turns.some(({ speaker, at, until }) => speaker === i && at <= t && t < until) };
  };
}
