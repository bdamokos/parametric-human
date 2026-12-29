import { contract } from '../contract.mjs';

// A misspelt control would do nothing without a word, so name the right ones.
const trunk = ['lean', 'twist', 'side'], face = ['pitch', 'yaw', 'tilt'], ball = ['raise', 'abduct', 'twist'];
export const SHOULDER_CONTROLS = Object.freeze(['lift', 'protract']);
const middle = { pelvis: trunk, spine: [...trunk, 'bend'], neck: face, head: face };
const paired = { clavicle: SHOULDER_CONTROLS, shoulder: ball, elbow: ['flex'], wrist: ['flex', 'abduct', 'twist'], hip: ball, knee: ['flex'], ankle: ['flex', 'invert'] };
const joints = Object.freeze({
  ...middle, ...Object.fromEntries(Object.entries(paired).flatMap(([name, list]) => [[name + '_l', list], [name + '_r', list]])),
});
const sides = ['left', 'right'], digits = ['thumb', 'index', 'middle', 'ring', 'pinky'];

export function expectNames(given, names, label) {
  for (const name in given) if (given[name] !== undefined && !names.includes(name)) throw new RangeError('Unknown ' + name + ' in ' + label + '. ' + (names.length ? 'Use ' + names.join(', ') : 'It takes none'));
}

export function expectPoseNames(pose) {
  expectNames(pose, contract.poseEntry, 'pose');
}

export const isAdult = figure => figure?.meta?.stage === 'adult' && !(figure.recipe?.age < 18);

export function checkNailForce(figure, pose) {
  if (pose?.fingerForce != null && !isAdult(figure)) throw new RangeError('Nail force is for adult figures only');
}

// Only adults take a pose with a reflex. Its name goes along with the pose and with its parts.
export const REFLEX = Symbol.for('parametric-human.reflex');
export const reflexOf = ({ reflex, morphs, joints }) => reflex ?? morphs?.[REFLEX] ?? joints?.[REFLEX];
export const nameReflex = (pose, kind) => ({ ...pose, reflex: kind, morphs: { ...pose.morphs, [REFLEX]: kind }, joints: { ...pose.joints, [REFLEX]: kind } });

// Where a hand rests on a lap: how far along the thigh, how far in towards the
// other one and how far its fingers turn there, on the other hand or on a rail.
// `held` is what planSitting found there.
const lap = ['along', 'inward', 'turn', 'on', 'rail', 'held'];

export function checkPose({ joints: given, handForce, fingerForce, handRest, dominantHand, pockets }) {
  for (const name in given) {
    if (!Object.hasOwn(joints, name)) expectNames({ [name]: 1 }, Object.keys(joints), 'joints');
    expectNames(given[name], joints[name], 'joints.' + name);
  }
  if (dominantHand != null && !sides.includes(dominantHand)) throw new RangeError('Unknown dominantHand ' + dominantHand + '. Use left, right');
  if (handRest != null) {
    expectNames(handRest, sides, 'handRest');
    for (const side of sides) if (handRest[side]) {
      const { on, rail } = handRest[side];
      expectNames(handRest[side], lap, 'handRest.' + side);
      if (on != null && (!sides.includes(on) || on === side || handRest[on]?.on)) throw new RangeError('Expected handRest.' + side + '.on to be the other hand, which rests on the lap');
      if (rail != null && !(rail.length === 3 && rail.every(Number.isFinite))) throw new TypeError('Expected [x, y, z] in metres for handRest.' + side + '.rail');
    }
  }
  if (pockets != null) {
    expectNames(pockets, sides, 'pockets');
    for (const side of sides) if (pockets[side]) expectNames(pockets[side], ['pocket', 'thumb', 'depth'], 'pockets.' + side);
  }
  if (fingerForce != null) {
    expectNames(fingerForce, sides, 'fingerForce');
    for (const side of sides) if (fingerForce[side]) {
      expectNames(fingerForce[side], digits, 'fingerForce.' + side);
      for (const digit of digits) if (!((fingerForce[side][digit] ?? 0) >= 0 && (fingerForce[side][digit] ?? 0) < Infinity)) throw new RangeError('Expected newtons from 0 for fingerForce.' + side + '.' + digit);
    }
  }
  if (handForce == null) return;
  if (Array.isArray(handForce) || handForce.isVector3) throw new TypeError('Expected handForce by side: { left: [x, y, z] }');
  expectNames(handForce, sides, 'handForce');
  for (const side of sides) {
    const force = handForce[side];
    if (force != null && !(Array.isArray(force) && force.length === 3 && force.every(Number.isFinite))) {
      throw new TypeError('Expected [x, y, z] in newtons for handForce.' + side);
    }
  }
}
