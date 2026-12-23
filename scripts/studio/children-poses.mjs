// Moments of people who wait, stand about and sit, for children-scenes.mjs.
// World metres, +Y up, angles in degrees.
import { MathUtils, Quaternion, Vector3 } from 'three';
import { createHelperDriver } from '../../src/index.mjs';
import { HANDSHAPES } from '../../src/shared/hand-library.mjs';
import { anglesOf, handModel } from '../../src/shared/hand-model.mjs';
import { measureLegs } from '../../src/solvers/footstep-pose.mjs';
import { solveHandChain } from '../../src/solvers/hand-ik.mjs';
import { createIdleLife } from '../../src/solvers/idle-life.mjs';

const at = bone => new Vector3().setFromMatrixPosition(bone.matrixWorld);
export const eyesOf = f => at(f.bones.eye_l).lerp(at(f.bones.eye_r), .5);

// A handshape of the library with some angles changed.
export function shapeHand(figure, side, shape, change = {}) {
  const model = handModel(figure.skeleton, side), angles = { ...HANDSHAPES[shape].angles };
  for (const [digit, controls] of Object.entries(change)) angles[digit] = { ...angles[digit], ...controls };
  model.apply(anglesOf(model, angles));
}

// Turn the head and the eyes of somebody who walks towards a point. `share` is
// how much of the way the head goes, up to 60 degrees.
export function lookTo(figure, target, share = .8) {
  const { bones, root } = figure, up = new Vector3(0, 1, 0);
  const forward = bone => { const v = up.clone(); return v.applyQuaternion(bone.getWorldQuaternion(new Quaternion())); };
  const turnBy = (bone, q) => {
    const parent = bone.parent.getWorldQuaternion(new Quaternion());
    bone.quaternion.premultiply(parent.clone().invert().multiply(q).multiply(parent));
    root.updateMatrixWorld(true);
  };
  root.updateMatrixWorld(true);
  const ahead = forward(bones.eye_l).add(forward(bones.eye_r)), wanted = target.clone().sub(eyesOf(figure));
  const angles = v => [Math.atan2(v.x, v.z), Math.atan2(v.y, Math.hypot(v.x, v.z))], [yaw0, pitch0] = angles(ahead), [yaw1, pitch1] = angles(wanted);
  const yaw = MathUtils.clamp(share * Math.atan2(Math.sin(yaw1 - yaw0), Math.cos(yaw1 - yaw0)), -1.05, 1.05), pitch = MathUtils.clamp(share * (pitch1 - pitch0), -.5, .5);
  for (const [name, part] of [['neck_01', .4], ['head', .6]]) {
    const side = new Vector3(Math.cos(yaw0 + yaw), 0, -Math.sin(yaw0 + yaw));
    turnBy(bones[name], new Quaternion().setFromAxisAngle(side, -part * pitch).multiply(new Quaternion().setFromAxisAngle(up, part * yaw)));
  }
  for (const eye of [bones.eye_l, bones.eye_r]) {
    const full = new Quaternion().setFromUnitVectors(forward(eye).normalize(), target.clone().sub(at(eye)).normalize());
    turnBy(eye, new Quaternion().rotateTowards(full, .5));
  }
}

// The controls of legs that carry the weight on one side. `shift` is how far
// the hips lie over that leg, `foot` how far out and ahead the other foot
// stands, in metres, and `turn` how far it points outwards.
export function restOn(legs, { on, shift = .035, foot = [.03, .08], turn = 14, drop = 4 }) {
  const lead = on === 'left' ? 1 : -1, joints = { pelvis: { side: -lead * drop } }, tilt = drop * Math.PI / 180, long = legs.thigh + legs.shank;
  const top = Math.sqrt((.998 * long) ** 2 - shift ** 2);
  for (const [s, sign] of [['l', 1], ['r', -1]]) {
    const free = sign !== lead, half = Math.abs(legs.hips[s][0]), out = free ? foot[0] : 0, ahead = free ? foot[1] : 0;
    // From the hip to its ankle, outwards, down and forward.
    const x = sign * -lead * shift + out, y = top - (free ? 2 * half * Math.sin(tilt) : 0), z = ahead, span = Math.min(Math.hypot(x, y, z), .9995 * long);
    const bend = Math.acos((span ** 2 - legs.thigh ** 2 - legs.shank ** 2) / (2 * legs.thigh * legs.shank));
    const swing = Math.atan2(z, Math.hypot(x, y)) + Math.atan2(legs.shank * Math.sin(bend), legs.thigh + legs.shank * Math.cos(bend)), degrees = 180 / Math.PI;
    const open = Math.atan2(x, y) * degrees;
    joints['hip_' + s] = { abduct: open, raise: swing * degrees, twist: free ? turn : 5 };
    joints['knee_' + s] = { flex: bend * degrees };
    joints['ankle_' + s] = { flex: (swing - bend) * degrees, invert: open };
  }
  return joints;
}

// Stand and wait. `stance` puts the weight on one leg, or leaves it to the idle motion.
export function wait(figure, { seed = 1, t = 9, stance, joints, ...pose }) {
  const legs = measureLegs(figure.skeleton), idle = createIdleLife({ seed, legs, habit: figure.recipe.asymmetry?.stance ?? 0, restlessness: 3 });
  if (stance) joints = { spine: { side: (stance.on === 'left' ? 1 : -1) * .7 * (stance.drop ?? 4) }, ...restOn(legs, stance), ...joints };
  figure.setPose(idle.sample(t, { pose: { surfaceY: 0, joints, ...pose } }).pose);
  createHelperDriver(figure)();
}

// Sit on a bench whose top is `height` and whose front edge lies at `edge`.
// `holds` lists the hands on the wood: over the front edge, or flat behind the hip.
export function sitOnBench(figure, { height, edge, holds = {}, ...pose }) {
  figure.setPose({ seat: true, surfaceY: height, ...pose });
  const { skeleton, bones, root } = figure, size = figure.root.scale.x * at(bones.middle_01_l).distanceTo(at(bones.hand_l));
  for (const [side, { out = .02, back = 0, turn = 0 }] of Object.entries(holds)) {
    const dir = side === 'left' ? 1 : -1, s = side[0], hip = at(bones['thigh_' + s]);
    const flat = back > 0, angle = turn * Math.PI / 180;
    const ahead = new Vector3(dir * Math.sin(angle), flat ? 0 : -.12, Math.cos(angle)).normalize();
    // The heel of the hand carries the weight, and the knuckles lie at the edge.
    const position = new Vector3(hip.x + dir * (.055 * figure.root.scale.x + out + size * .45), height + size * .27, flat ? hip.z - back : edge - size * .86);
    solveHandChain(skeleton, side, { position, fingerDir: ahead, palmNormal: new Vector3(0, -1, 0).addScaledVector(ahead, ahead.y).normalize() }, { spine: false });
    if (flat) shapeHand(figure, side, 'open', { thumb: { abduct: -10 } });
    else {
      const digits = { index: [52, 34, 14], middle: [58, 36, 16], ring: [60, 38, 18], pinky: [56, 36, 16] };
      shapeHand(figure, side, 'flat', Object.fromEntries(Object.entries(digits).map(([d, [mcp, pip, dip]]) => [d, { mcp, pip, dip }])));
    }
    root.updateMatrixWorld(true);
  }
  createHelperDriver(figure)();
}
