// Every movement the library can sample, under the same check: any second in
// any order, no jumps, no impossible speeds. A new solver takes one line here,
// and the last test fails until it has one.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createPhone } from 'parametric-human/props/phones';
import { diningObject } from 'parametric-human/props/dining';
import { OBJECTS } from 'parametric-human/props/objects';
import * as solvers from 'parametric-human/solvers';
import { eating } from '../src/solvers/meal-motion.mjs';
import { readObject } from '../src/solvers/object-motion.mjs';
import { poses } from './support/catalog.mjs';
import { smooth } from './support/continuity.mjs';
import { random, twister, utter } from './support/speech.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Taking a solver from here counts as checking it.
const covered = new Set();
const {
  createEmotionTimeline, createIdleLife, createPhoneInteraction, createPortraitAttention, evaluateLocomotionPose,
  evaluateSitToStandPose, planArmMotion, planDining, planFacialExpression, planFootsteps, planGazeShifts, planManipulation,
  planSitToStand, planSpeech, sampleBreathing, sampleEmphasis, sampleEyeLife,
  sampleFacialExpression, sampleHandTremor, sampleMotorNoise, sampleOcularGaze, samplePhoneGesture, samplePosturalSway, samplePupil, sampleStance, sampleViseme,
} = new Proxy(solvers, { get: (all, name) => (covered.add(name), all[name]) });

const human = assembleHuman(syntheticHuman()), { skeleton, bones } = human;
const joints = ['pelvis', 'head', ...['l', 'r'].flatMap(s => ['upperarm_', 'lowerarm_', 'hand_', 'middle_01_', 'index_03_', 'thumb_03_', 'thigh_', 'calf_', 'foot_', 'ball_'].map(name => name + s))];
const body = () => Object.fromEntries(joints.map(name => [name, bones[name].getWorldPosition(new Vector3())]));
// How far limbs bend against each other, in degrees. A wrist that carries weight goes the furthest.
const bends = [['upperarm_', 'lowerarm_', 'hand_', 150], ['lowerarm_', 'hand_', 'middle_01_', 95], ['thigh_', 'calf_', 'foot_', 155], ['calf_', 'foot_', 'ball_', 100]];
function bendable(places) {
  for (const side of ['l', 'r']) for (const [from, joint, to, most] of bends) {
    const [p, q, r] = [from, joint, to].map(name => places[name + side]);
    const angle = q.clone().sub(p).angleTo(r.clone().sub(q)) * 180 / Math.PI;
    assert.ok(angle <= most, joint + side + ' bends ' + angle.toFixed(0) + ' degrees');
  }
  return places;
}
const posed = place => t => (place(t), human.root.updateMatrixWorld(true), bendable(body()));
// Metres a second. A foot swings at 4 to 5, a hand in daily life stays below 3.
// A hand on a thigh, a rail or a phone feels its way to the surface in a few
// rounds, which leaves steps of up to two millimetres, less than it moves in a frame.
const walking = { fastest: 6 }, daily = { fastest: 3 }, touching = { ...daily, jump: 2e-3 };

test('the wrist releases a lid and regrips without a jump', () => {
  const path = readObject(OBJECTS.jar);
  smooth('jar', t => {
    const { handRotation, open, offset } = path.at(t);
    return { turn: new Vector3(0, 0, 1).applyQuaternion(handRotation), open, offset };
  }, { to: path.duration, fastest: { turn: 8, open: 12, offset: 3 } });
});

// A continuous handle path can hide a change of elbow at the wrist limit.
for (const name of ['jar', 'glass']) {
  test('the posed arms stay continuous through the ' + name + ' grip', { skip: !process.env.HUMAN_BASES }, async t => {
    const base = await loadHuman(join(process.env.HUMAN_BASES, 'male_base.glb'));
    const figure = assembleHuman(base, { level: { name: 'crowd', body: 'full' } });
    t.after(() => figure.dispose());
    const hand = 'left';
    const plan = name === 'jar' ? planManipulation(figure, OBJECTS.jar, { hand })
      : planDining(figure, diningObject('glass', hand), { hand, mode: 'seated' });
    const arms = joints.filter(joint => /^(upperarm|lowerarm|hand)_/.test(joint));
    smooth(name, seconds => {
      plan.sample(seconds);
      return Object.fromEntries(arms.map(key => [key, figure.bones[key].getWorldPosition(new Vector3())]));
    }, { to: plan.duration, step: 1 / 30, ...daily });
  });
}

test('the knife, fork and lips move continuously across bites', () => {
  const path = readObject(diningObject('cut'));
  smooth('meal', t => {
    const move = path.at(t), pose = { joints: { spine: {} }, gaze: { weight: 1, headWeight: 1 } };
    eating(pose, move);
    return { knife: move.offset, fork: move.support.offset, lips: pose.morphs.expr_lip_seal };
  }, { to: path.duration, fastest: { knife: 3, fork: 3, lips: 40 } });
});

for (const [name, options] of Object.entries({
  'a walk': { targetPos: { x: 1, z: 3 }, targetYaw: 1.4 }, 'a side step': { targetPos: { x: .2, z: .08 } },
  'a turn on the spot': { targetPos: { x: 0, z: 0 }, targetYaw: Math.PI }, 'a brisk walk': { targetPos: { x: 0, z: 4 }, speed: 1.65 },
})) test(name + ' is continuous', () => {
  const plan = planFootsteps({ skeleton, ...options });
  smooth(name, posed(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, ...walking });
});

for (const direction of ['rise', 'sit']) test('to ' + direction + ' is continuous with every support', () => {
  for (const assistance of ['unassisted', 'thigh_push', 'armrest_push']) {
    const plan = planSitToStand({ skeleton, direction, assistance });
    smooth(direction + ' ' + assistance, posed(t => evaluateSitToStandPose(skeleton, plan, t)), { to: plan.duration, ...touching });
  }
});

test('arms that fold are continuous', () => {
  human.setPose({});
  const { x, y, z } = body().hand_l, weight = (t, late) => Math.sin(Math.PI * Math.min(1, Math.max(0, (t - late) / 1.4))) ** 2;
  const fold = (side, high, far) => ({ position: new Vector3(side * .1, y + .3 + high, z + far), palmNormal: new Vector3(0, 0, -1), fingerDir: new Vector3(side, .2, -.2) });
  const plan = planArmMotion(skeleton, t => ({ left: { ...fold(-Math.sign(x), .03, .3), weight: weight(t, 0) }, right: { ...fold(Math.sign(x), 0, .23), weight: weight(t, .1) } }), { to: 1.6, pose: () => human.setPose({}) });
  smooth('folding', posed(t => (human.setPose({}), plan.solve(t))), { to: 1.6, ...daily });
});

const gestures = [{ mode: 'scroll' }, { mode: 'read' }, { mode: 'tap' }, { mode: 'open' },
  ...['one_hand_thumb', 'two_hand_thumb', 'one_finger_index'].map(method => ({ mode: 'type', method }))];

test('strokes on a phone are continuous', () => {
  // Shares of the screen and metres above it.
  for (const options of gestures) smooth(JSON.stringify(options), t => {
    const { taps, openAngle } = samplePhoneGesture(t, options);
    return { openAngle, ...Object.fromEntries(Object.entries(taps).flatMap(([side, tap]) => ['u', 'v', 'lift'].map(key => [side + ' ' + key, tap[key] ?? 0]))) };
  }, { to: 3 });
});

// The grip needs the skin of real fingertips.
test('hands on a phone are continuous', { skip: !process.env.HUMAN_BASES && 'set HUMAN_BASES to the folder with the GLB files' }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb'))), phone = createPhone('smartphone_pro'), flip = createPhone('flip_smartphone');
  const hands = joints.filter(name => /hand|index|thumb|lowerarm|head/.test(name));
  for (const options of gestures) {
    const motion = createPhoneInteraction(figure, options.mode === 'open' ? flip : phone, options);
    smooth(JSON.stringify(options), t => (motion.sample(t), figure.root.updateMatrixWorld(true),
      Object.fromEntries(hands.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]))), { to: 2, step: 1 / 30, ...touching });
  }
  figure.dispose();
});

test('idle life and attention are continuous on the figure', () => {
  const life = createIdleLife({ seed: 4, seekable: true });
  life.setViewer(0, { yaw: -47, pitch: 27, distance: 1.8 });
  life.setViewer(6, null);
  smooth('idle life', posed(t => human.setPose(life.sample(t).pose)), { to: 14, ...daily });
  const attention = createPortraitAttention({ seekable: true });
  attention.setViewer(0, { yaw: 30, pitch: 5, distance: 1.5 });
  // Degrees a second. The head turns at up to 300, the eyes at up to 900.
  smooth('attention', t => { const { head, eyes, weight, smile } = attention.sample(t); return { head: Object.values(head), eyes: Object.values(eyes), weight, smile }; },
    { to: 8, fastest: { head: 300, eyes: 900 } });
});

test('faces and gaze are continuous', () => {
  // A lid closes in 70 ms, so no shape crosses its range in less than 25.
  const shapes = { fastest: 40 };
  const moods = createEmotionTimeline({ seed: 3, entries: [{ at: 1, state: 'belly_laugh' }, { at: 1.3, state: 'curious_quirk' }] });
  smooth('moods', t => moods.sample(t).expressions, { to: 5, ...shapes });
  for (const emotion of solvers.FACIAL_EMOTIONS) {
    const plan = planFacialExpression(emotion);
    smooth(emotion, t => sampleFacialExpression(plan, t).expressions, { to: 3, ...shapes });
  }
  const plan = planGazeShifts({ seed: 2, luminance: 200, shifts: [{ t: .1, target: [1, 1.5, 1.4] }, { t: .6, target: [-.6, 1.2, 1] }] });
  smooth('gaze', t => { const { gaze, head, eyes } = sampleOcularGaze(plan, t); return { gaze: [gaze.yaw, gaze.pitch], head: [head.yaw, head.pitch], eyes: [eyes.yaw, eyes.pitch] }; },
    { to: 2, fastest: { gaze: 900, eyes: 900, head: 300 } });
  smooth('pupil', t => ({ diameter: samplePupil(plan, t, 1).diameter }), { to: 2, fastest: 10 });
  smooth('blinks', t => { const { blink, eyes } = sampleEyeLife(t, { seed: 2 }); return { blink, eyes: [eyes.yaw, eyes.pitch] }; }, { to: 12, fastest: { blink: 40, eyes: 900 } });
});

test('speech is continuous at three times the tempo', () => {
  const plan = planSpeech(utter(twister, { tempo: 3, next: random(3) }));
  const none = { alveolar: 0, sibilant: 0, velar: 0, retroflex: 0, palatal: 0, low: 0, back: 0 };
  smooth('mouth', t => { const { morphs, tongue } = sampleViseme(plan, t); return { ...morphs, ...none, ...tongue }; }, { from: -.4, to: plan.end + .4, fastest: 60 });
  smooth('emphasis', t => ({ stress: sampleEmphasis(plan, t).stress }), { from: -.4, to: plan.end + .4, fastest: 40 });
});

test('breath, sway and tremor are continuous', () => {
  smooth('breath', t => { const { chest, lift, abdomen } = sampleBreathing(t); return { chest, lift, abdomen }; }, { to: 12, fastest: .05 });
  smooth('sway', t => { const { x, z, pressure } = samplePosturalSway(t, { seed: 3 }); return { centre: [x, z], pressure: [pressure.x, pressure.z] }; }, { to: 30, fastest: { centre: .1 } });
  smooth('stance', t => sampleStance(t, { seed: 2, restlessness: 8 }), { to: 30, fastest: 5 });
  smooth('tremor', t => sampleHandTremor(t, { load: 2 }), { to: 5, fastest: .5 });
  smooth('noise', t => { const { value, velocity } = sampleMotorNoise(t, { seed: 1 }); return { value, velocity }; }, { to: 10 });
});

test('a dressed figure shows the same pose after any other, ready to draw', () => {
  const figure = assembleHuman(syntheticHuman(), { wardrobe: ['hoodie', 'trousers'], hair: 'long', accessories: ['glasses', 'watch'] });
  // Arms without an angle of their own hang, and rest on the clothes.
  const shown = { ...poses, hanging: {}, leaning: { joints: { spine: { lean: 12, twist: 10 } } } };
  const names = Object.keys(shown), bones = figure.skeleton.bones, all = [];
  figure.root.traverse(node => all.push(node));
  const show = name => {
    figure.setPose(shown[name]);
    // Whoever reads a place right after the pose must not get the one before.
    const read = all.map(node => node.matrixWorld.elements.slice());
    figure.root.updateMatrixWorld(true);
    const late = all.find((node, i) => node.matrixWorld.elements.some((x, k) => !(Math.abs(x - read[i][k]) < 1e-6)));
    assert.ok(!late, name + ' leaves ' + late?.name + ' behind');
    return bones.map(bone => bone.matrixWorld.elements.slice());
  };
  const first = names.map(show);
  // Free arms rest on the clothes, they are not held away from them.
  const hand = ({ bones }) => 1000 * Math.abs(bones.hand_l.getWorldPosition(new Vector3()).x);
  figure.setPose({});
  human.setPose({});
  assert.ok(hand(figure) - hand(human) < 30, 'over a hoodie the hand hangs ' + (hand(figure) - hand(human)).toFixed(0) + ' mm further out');
  // Whatever a solver left on the bones is gone. The jaw and tongue belong to the face.
  for (const [i, name] of [...names.entries()].reverse()) {
    for (const bone of bones) if (!/jaw|tongue/.test(bone.name)) bone.rotateX(.3);
    show(name).forEach((matrix, b) => {
      const off = Math.max(...matrix.map((x, k) => Math.abs(x - first[i][b][k])));
      assert.ok(off < 1e-6, name + ': ' + bones[b].name + ' is ' + off.toPrecision(2) + ' off after another pose');
    });
  }
  figure.dispose();
});

test('every solver that samples time is in this file', () => {
  // Those that build on the frame before have their own tests, and the others are not functions of time.
  const stepped = ['createChainSolver', 'createClothSim', 'createGarmentMotion', 'createHairPhysics', 'createArmMotion', 'createOcularGaze', 'createFacialExpressionEngine', 'createTissueMotion'];
  const timeless = ['createHairSurface', 'sampleBloodFlow', 'sampleGait', 'sampleSoftTissue', 'createChannelMixer'];
  for (const name of Object.keys(solvers).filter(name => /^(sample|evaluate|create)[A-Z]/.test(name))) {
    assert.ok(covered.has(name) || stepped.includes(name) || timeless.includes(name), name + ' needs a line in this file');
  }
});
