import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { createBicycle, createCarryBox, createDogLeash } from 'parametric-human/props/activities';
import { createCarriedThing } from 'parametric-human/props/carried';
import { evaluateBoxLift, planBoxLift } from 'parametric-human/solvers/box-lift';
import { carriedLoad, evaluateCarrying, planCarrying } from 'parametric-human/solvers/carrying';
import { evaluateCycling, planCycling } from 'parametric-human/solvers/cycling';
import { evaluateDogWalk, planDogWalk } from 'parametric-human/solvers/dog-walk';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers/footstep';
import { posing, smooth, walking } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

// Checking the bones catches elbow flips even with a perfectly smooth prop.
const human = assembleHuman(syntheticHuman()), { skeleton } = human;
const check = (name, plan, prop, sample) => {
  const pose = posing(human)(time => prop.update(sample(time)));
  try {
    smooth(name, time => ({ ...pose(time), prop: prop.group.position.clone() }), { to: plan.duration, step: 1 / 25, ...walking });
  } finally { prop.dispose(); }
};

test('pedalling closes on the same foot and wrist poses without an elbow flip', () => {
  const plan = planCycling({ skeleton, yaw: .8 });
  check('cycle', plan, createBicycle(plan), t => evaluateCycling(skeleton, plan, t));
  const pose = posing(human)(t => evaluateCycling(skeleton, plan, t)), start = pose(0), end = pose(plan.duration);
  for (const name of ['calf_r', 'ball_l', 'hand_l', 'lowerarm_r']) assert.ok(start[name].distanceTo(end[name]) < 1e-6);
});

test('both hands keep the box through the first carrying step', () => {
  const plan = planBoxLift({ skeleton, yaw: -.45, distance: 1.8 });
  check('lift and carry', plan, createCarryBox(plan), t => evaluateBoxLift(skeleton, plan, t));
});

test('the arm follows a lead through taut and slack without a snap', () => {
  const plan = planDogWalk({ skeleton, side: 'right', targetPos: { x: 0, z: 2 } });
  check('lead', plan, createDogLeash(plan), t => evaluateDogWalk(skeleton, plan, t));
});

test('the default dog walk goes ahead from a translated and turned start', () => {
  const plan = planDogWalk({ skeleton, startPos: { x: 5, z: -6 }, startYaw: Math.PI / 2 });
  const start = evaluateDogWalk(skeleton, plan, 0), end = evaluateDogWalk(skeleton, plan, plan.duration);
  const delta = end.pelvis.clone().sub(start.pelvis);
  assert.ok(Math.abs(delta.x + 4) < .05 && Math.abs(delta.z) < .05);
  assert.ok(end.anchor.x < end.handle.x && start.anchor.x < start.handle.x);
});

test('a collar animation pins the end even beyond reach and never stretches the arm', () => {
  const anchor = t => new Vector3(.8, .51, 4 + t), plan = planDogWalk({ skeleton, anchor, length: .9 });
  const { line, extension, hand } = evaluateDogWalk(skeleton, plan, .4);
  assert.ok(extension > 1 && line.at(-1).distanceTo(anchor(.4)) < 1e-8);
  assert.ok(hand.position.distanceTo(hand.shoulder) <= plan.arm + 1e-5);
  assert.throws(() => planDogWalk({ skeleton, length: -1 }), RangeError);
  assert.throws(() => planBoxLift({ skeleton, mass: Infinity }), TypeError);
  assert.throws(() => planCycling({ skeleton, cadence: 0 }), RangeError);
  assert.throws(() => evaluateDogWalk(skeleton, plan, NaN), TypeError);
});

test('hands keep what they carry from the first step to the last', () => {
  const route = { targetPos: { x: -1.2, z: 3 }, targetYaw: .6 }, pose = posing(human);
  for (const loads of [[{ as: 'hand', side: 'left', share: .2 }, { as: 'backpack', share: .1 }], [{ as: 'hand', side: 'right', share: .04, item: 'tote' }], [{ as: 'box', share: .15 }]]) {
    human.setPose({});
    const plan = planCarrying({ skeleton, ...route, loads }), prop = !plan.box && createCarriedThing(loads[0].item);
    let frame;
    const read = pose(t => { frame = evaluateCarrying(skeleton, plan, t); });
    smooth('carrying ' + loads[0].as, t => {
      const places = read(t);
      if (!prop) return { ...places, thing: frame.box.position.clone() };
      prop.update(frame.things[0]);
      return { ...places, thing: prop.group.position.clone() };
    }, { to: plan.duration, step: 1 / 25, ...walking });
    if (prop) prop.dispose();
  }
  // Without anything in the hands, the lean and the shoulders come and go with the walk.
  const plan = planFootsteps({ skeleton, ...route, carrying: carriedLoad({ as: 'shoulder', share: .2, side: 'left' }) });
  smooth('under a shoulder bag', pose(t => evaluateLocomotionPose(skeleton, plan, t)), { to: plan.duration, step: 1 / 25, ...walking });
});
