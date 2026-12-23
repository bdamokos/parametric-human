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
import * as solvers from 'parametric-human/solvers';
import { smooth } from './support/continuity.mjs';
import { lowChair, syntheticHuman } from './support/synthetic.mjs';

// Taking a solver from here counts as checking it.
const covered = new Set();
const {
  createEmotionTimeline, createIdleLife, createPhoneInteraction, createPortraitAttention, evaluateAided, evaluateDrive, evaluateLocomotionPose,
  evaluatePassenger, evaluatePropel, evaluatePush, evaluateRide, evaluateSitToStandPose, fitDriver, fitRider, planAided, planDrive,
  planFacialExpression, planFootsteps, planGazeShifts, planPassenger, planPropel, planPush, planSitToStand, rideAlong, sampleBreathing, sampleDrive,
  sampleEyeLife, sampleFacialExpression, sampleHandTremor, sampleMotorNoise, sampleOcularGaze, samplePhoneGesture, samplePosturalSway,
  samplePropelled, samplePupil, samplePushedThing, sampleStance, vehicleMotion,
} = new Proxy(solvers, { get: (all, name) => (covered.add(name), all[name]) });

const human = assembleHuman(syntheticHuman()), { skeleton, bones } = human;
const joints = ['pelvis', 'head', ...['l', 'r'].flatMap(s => ['upperarm_', 'lowerarm_', 'hand_', 'index_03_', 'thumb_03_', 'calf_', 'foot_', 'ball_'].map(name => name + s))];
const body = () => Object.fromEntries(joints.map(name => [name, bones[name].getWorldPosition(new Vector3())]));
const posed = place => t => (place(t), human.root.updateMatrixWorld(true), body());
// Metres a second. A foot swings at 4 to 5, a hand in daily life stays below 3.
// A hand on a thigh, a rail or a phone feels its way to the surface in a few
// rounds, which leaves steps of up to two millimetres, less than it moves in a frame.
const walking = { fastest: 6 }, daily = { fastest: 3 }, touching = { ...daily, jump: 2e-3 }, holding = { ...walking, jump: 2e-3 };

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

// A joystick, and a tiller that goes to its stops, with a look over the shoulder.
const drives = { power_chair: { route: [[0, 0], [0, .6], [-.6, .6]] }, scooter: { start: { x: 0, z: 0, yaw: 0 }, goal: { x: 0, z: -.6, yaw: .3 } } };

test('drives are continuous', () => {
  for (const [vehicle, options] of Object.entries(drives)) {
    const plan = planDrive({ vehicle, ...options });
    smooth(vehicle, t => { const { axle, speed, turning, control } = sampleDrive(plan, t); return { axle: [axle.x, axle.z], speed, turning, control: Object.values(control) }; },
      { to: plan.duration, fastest: { axle: 2, speed: 3 } });
  }
});

// The grip needs the skin of real fingertips.
test('drivers are continuous', { skip: !process.env.HUMAN_BASES }, async () => {
  const figure = assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, 'female_base.glb')));
  for (const [vehicle, options] of Object.entries(drives)) {
    const plan = planDrive({ vehicle, ...options }), driver = fitDriver(figure, plan);
    smooth(vehicle, t => (evaluateDrive(figure, driver, plan, t), figure.root.updateMatrixWorld(true),
      Object.fromEntries(joints.map(name => [name, figure.bones[name].getWorldPosition(new Vector3())]))), { to: plan.duration, step: .35, ...touching });
  }
  figure.dispose();
});

const moved = ({ position, quaternion }) => ({ thing: position, turn: quaternion.toArray() });

for (const aid of ['stick', 'crutches', 'walker']) test('a walk with ' + aid + ' is continuous', () => {
  const plan = planAided({ human, aid, route: [[0, 0], [.1, 1.6]] });
  smooth(aid, posed(t => evaluateAided(human, plan, t)), { to: plan.duration, ...holding });
});

test('a push round a corner and the ride in front of it are continuous', () => {
  const plan = planPush({ skeleton, thing: 'wheelchair', load: 60, route: [[0, 0], [0, 1.5], [1, 2.4]] });
  smooth('push', posed(t => { human.setPose({}); evaluatePush(skeleton, plan, t); }), { to: plan.duration, ...holding });
  smooth('thing', t => moved(samplePushedThing(plan, t)), { to: plan.duration, fastest: 3 });
  const fit = fitRider(human, plan.thing), ride = rideAlong(plan);
  smooth('ride', posed(t => evaluateRide(human, fit, ride, t, { thing: samplePushedThing(plan, t) })), { to: plan.duration, ...touching });
});

test('people who drive their own wheelchair move without jumps', () => {
  const plan = planPropel({ rider: human, chair: lowChair, route: [[0, 0], [0, 1], [1, 1]] });
  smooth('propel', posed(t => evaluatePropel(human, plan, t)), { to: plan.duration, ...holding });
  smooth('chair', t => moved(samplePropelled(plan, t)), { to: plan.duration, fastest: 3 });
});

test('passengers of a bus move without jumps', () => {
  const motion = vehicleMotion('bus', { legs: [{ speed: 4, seconds: 3 }, { speed: 4, seconds: 2, radius: 25 }, { speed: 0, seconds: 3 }] });
  for (const options of [{ hold: null }, { hold: 'strap' }, { thing: 'rollator', hold: 'pole' }, { seat: 'wheelchair', hold: 'rail' }]) {
    const plan = planPassenger({ human, motion, ...options });
    smooth(JSON.stringify(options), posed(t => evaluatePassenger(human, plan, t)), { to: plan.duration, ...holding });
  }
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
test('hands on a phone are continuous', { skip: !process.env.HUMAN_BASES }, async () => {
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

test('breath, sway and tremor are continuous', () => {
  smooth('breath', t => { const { chest, lift, abdomen } = sampleBreathing(t); return { chest, lift, abdomen }; }, { to: 12, fastest: .05 });
  smooth('sway', t => { const { x, z, pressure } = samplePosturalSway(t, { seed: 3 }); return { centre: [x, z], pressure: [pressure.x, pressure.z] }; }, { to: 30, fastest: { centre: .1 } });
  smooth('stance', t => sampleStance(t, { seed: 2, restlessness: 8 }), { to: 30, fastest: 5 });
  smooth('tremor', t => sampleHandTremor(t, { load: 2 }), { to: 5, fastest: .5 });
  smooth('noise', t => { const { value, velocity } = sampleMotorNoise(t, { seed: 1 }); return { value, velocity }; }, { to: 10 });
});

test('every solver that samples time is in this file', () => {
  // Those that build on the frame before have their own tests, and the others are not functions of time.
  const stepped = ['createChainSolver', 'createClothSim', 'createGarmentMotion', 'createHairPhysics', 'createOcularGaze', 'createFacialExpressionEngine', 'createTissueMotion'];
  const timeless = ['sampleGait', 'samplePath', 'sampleSoftTissue', 'createChannelMixer'];
  for (const name of Object.keys(solvers).filter(name => /^(sample|evaluate|create)[A-Z]/.test(name))) {
    assert.ok(covered.has(name) || stepped.includes(name) || timeless.includes(name), name + ' needs a line in this file');
  }
});
