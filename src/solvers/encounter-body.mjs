// What two standing people need for something they do together: a body with
// idle life whose arms go somewhere and come back, and a look at the other.
import { MathUtils, Matrix4, Quaternion, Vector3 } from 'three';
import { DIGITS, handModel } from '../shared/hand-model.mjs';
import { createHelperDriver } from '../shared/helpers.mjs';
import { expectOptions } from '../shared/options.mjs';
import { easyElbow } from './easy-arm.mjs';
import { solveHandChain } from './hand-ik.mjs';
import { createIdleLife } from './idle-life.mjs';
import { REST } from './standing.mjs';
import { planStanding } from './ways-to-stand.mjs';

const { clamp, lerp } = MathUtils, DEG = Math.PI / 180;
const place = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
const chain = ['clavicle', 'scapula', 'upperarm', 'lowerarm', 'hand'];

// Starts and ends at rest, without a jolt.
export const glide = x => { const u = clamp(x, 0, 1); return clamp(u * u * u * (u * (6 * u - 15) + 10), 0, 1); };
// Up over `rise` seconds from `from`, down over `fall` seconds from `to`.
export const during = (t, from, rise, to, fall) => glide((t - from) / rise) * (1 - glide((t - to) / fall));

// Where both stand: `at` is the middle between them and the way that `a` faces,
// in degrees from +Z towards +X.
export function facing(at = {}, distance) {
  expectOptions(at, ['x', 'z', 'yaw'], 'field of at');
  const { x = 0, z = 0, yaw = 0 } = at;
  if (![x, z, yaw, distance].every(Number.isFinite)) throw new TypeError('Expected at as { x, z, yaw } and distance as numbers');
  const turn = yaw * DEG, ahead = new Vector3(Math.sin(turn), 0, Math.cos(turn)), middle = new Vector3(x, 0, z);
  const spot = (sign, turn) => ({ ...middle.clone().addScaledVector(ahead, sign * distance / 2), yaw: turn });
  return { middle, ahead, left: new Vector3(ahead.z, 0, -ahead.x), a: spot(-1, turn), b: spot(1, turn + Math.PI) };
}

// `adult` names what only two adults do.
export function checkPair(a, b, adult) {
  for (const human of [a, b]) if (!human?.skeleton || !human.setPose) throw new TypeError('Expected two figures from assembleHuman');
  if (a === b) throw new TypeError('Expected two different figures');
  if (adult && [a, b].some(({ meta }) => meta?.stage !== 'adult')) throw new RangeError(adult + ' is for adult figures only');
}

export const lengthOfArm = ({ bones }, side) => {
  const [shoulder, elbow, hand] = ['upperarm_', 'lowerarm_', 'hand_'].map(name => place(bones[name + side[0]]));
  return shoulder.distanceTo(elbow) + elbow.distanceTo(hand);
};

// Somebody who stands on a spot { x, z, yaw } in a way of their own. The hips are
// over the spot. The feet are a little behind it, as people hang forward.
export function createStander(human, { x, z, yaw }, { seed = 0, standing = planStanding(human, { seed, uses: 0 }) } = {}) {
  const { legs } = standing, back = typeof legs === 'object' ? REST * (legs.thigh + legs.shank) : 0;
  const { bones, skeleton, setPose } = human, idle = createIdleLife({ seed, standing, way: 0, seekable: true }), root = { x: x - back * Math.sin(yaw), z: z - back * Math.cos(yaw), yaw }, drive = createHelperDriver(human);
  const joints = side => [...chain.map(name => bones[name + '_' + side[0]]), ...fingers(side)];
  const fingers = side => DIGITS.flatMap(digit => handModel(skeleton, side).digits[digit].map(({ bone }) => bone));
  const eyes = () => bones.eye_l ? place(bones.eye_l).lerp(place(bones.eye_r), .5) : place(bones.head).add(new Vector3(0, .06, 0));

  // Everything but the arms that are busy. `lean`, `twist` in degrees.
  function stand(t, { lean = 0, twist = 0, gaze, morphs, pose } = {}) {
    const frame = idle.sample(t, { pose: { surfaceY: 0, ...pose, root, joints: { ...pose?.joints, spine: { lean, twist } }, morphs: { ...pose?.morphs, ...morphs } } });
    setPose({ ...frame.pose, ...gaze && { gaze } });
    human.root.updateMatrixWorld(true);
    return frame;
  }

  // Take a hand from where it hangs to `goal` by `share`, and the fingers from
  // hanging to `values` by `shaped`. Every joint goes its share of the way, so
  // the hand swings up in an arc. Halfway the elbow comes out a little, which
  // takes a forearm that turns as it goes past the waist.
  function reach(side, { position, quaternion, elbow }, share, values, shaped = share) {
    if (share <= 0 && shaped <= 0) return { positionError: 0, orientationError: 0 };
    const list = joints(side), before = list.map(bone => bone.quaternion.clone()), arm = chain.length;
    const solved = solveHandChain(skeleton, side, { position, quaternion, ...elbow && { elbowPole: elbow, elbowFixed: true } }, { spine: false });
    if (values) handModel(skeleton, side).apply(values);
    list.forEach((bone, i) => { const part = i < arm ? share : values ? shaped : 0; if (part < 1) bone.quaternion.copy(before[i].slerp(bone.quaternion, Math.max(0, part))); });
    if (share > 0 && share < 1) {
      const upper = bones['upperarm_' + side[0]], parent = upper.parent.getWorldQuaternion(new Quaternion()), ahead = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
      const out = new Quaternion().setFromAxisAngle(ahead, (side === 'left' ? 1 : -1) * 28 * DEG * share * (1 - share));
      upper.quaternion.premultiply(parent.clone().invert().multiply(out).multiply(parent));
    }
    human.root.updateMatrixWorld(true);
    return solved;
  }

  // What it asks of this arm to have the hand there, and the elbow it would
  // choose. Leaves the figure as it was.
  function effort(side, goal) {
    const list = joints(side), before = list.map(bone => bone.quaternion.clone());
    const solved = solveHandChain(skeleton, side, goal, { spine: false }), { elbow, cost } = easyElbow(skeleton, side, goal, solved, true);
    list.forEach((bone, i) => bone.quaternion.copy(before[i]));
    human.root.updateMatrixWorld(true);
    return { elbow, cost: cost + 4e4 * solved.positionError ** 2 };
  }
  return { human, root, stand, reach, effort, eyes, finish: drive };
}

// The least of `cost` near `x`, one number after the other in ever smaller steps.
export function settle(x, steps, cost, rounds = 6) {
  let best = cost(x), size = steps.slice();
  x = x.slice();
  for (let round = 0; round < rounds; round++) {
    let moved = false;
    for (let i = 0; i < x.length; i++) for (const sign of [1, -1]) {
      const next = x.slice();
      next[i] += sign * size[i];
      const now = cost(next);
      if (now < best) { [best, x, moved] = [now, next, true]; break; }
    }
    if (!moved) size = size.map(step => step / 2);
  }
  return { x, cost: best };
}

// Eyes on the face of the other, and for a moment down to what the hands do.
// `down` is the share of that.
export function watch(face, hands, down, weight) {
  const target = face.clone().lerp(hands, .85 * down);
  return { target: target.toArray(), weight, headTarget: face.clone().lerp(hands, .5 * down).toArray(), headWeight: weight, headShare: lerp(.75, .6, down) };
}

// The turn that takes the frame of a hand to these two directions.
export const basis = (along, normal) => new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(new Vector3().crossVectors(along, normal), along, normal));
