import test from 'node:test';
import assert from 'node:assert/strict';
import { Bone, Object3D, Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { evaluateFall, planFall, sampleFall } from 'parametric-human/solvers/fall';
import { evaluateGetUp, planGetUp, sampleGetUp } from 'parametric-human/solvers/get-up';
import { readObstacles } from 'parametric-human/solvers/obstacles';
import { planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { places } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human, slope = .08, stairs = (x, z) => .17 * Math.max(0, Math.min(10, Math.floor((z - 1) / .29) + 1));
const down = ([x, z], { ground, ...more } = {}) => {
  human.setPose({ surfaceY: 0 }); human.root.updateMatrixWorld(true);
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: ground === stairs ? 6 : 9 }, seed: 3, ...ground && { ground: { height: ground } } });
  try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.3, force: { x, z } }], ...more }); } catch (error) { if (error.fall) return planFall({ skeleton, fall: error.fall }); throw error; }
  assert.fail('somebody caught it');
};
const show = (plan, t) => { evaluateGetUp(skeleton, plan, t); human.root.updateMatrixWorld(true); return places(human); };
const falls = { ahead: down([0, 800]), back: down([100, -900]), left: down([700, 0]), right: down([-750, 200]), uphill: down([0, -900], { ground: (x, z) => slope * z }) };
const plans = Object.fromEntries(Object.entries(falls).map(([name, from]) => [name, planGetUp({ skeleton, from, way: 'knees' })]));

// The faults: a hand that whips round or goes through the floor, a thigh that turns over in one frame, and a hand, a knee or a foot that carries the body and slides.
test('whoever has fallen gets up from every side without a jump, and keeps hands, knee and foot where they are put', () => {
  for (const [name, plan] of Object.entries(plans)) {
    const { times } = plan, floor = z => name === 'uphill' ? slope * z : 0; let last;
    for (let t = plan.from - .05; t <= plan.duration; t += 1 / 60) {
      const now = show(plan, t);
      for (const [bone, q] of Object.entries(now)) if (q.isVector3) {
        assert.ok(q.y - floor(q.z) > -.05, `${name}: ${bone} is ${floor(q.z) - q.y} m in the floor after ${t - plan.from} s`);
        if (last) assert.ok(q.distanceTo(last[bone]) * 60 < 5, `${name}: ${bone} goes at ${q.distanceTo(last[bone]) * 60} m/s after ${t - plan.from} s`);
      }
      last = now;
    }
    const kneels = show(plan, times.kneel), ahead = new Vector3(-Math.sin(plan.stand.yaw), 0, Math.cos(plan.stand.yaw)), lead = kneels.foot_l.clone().sub(kneels.foot_r).dot(ahead) > 0 ? 'l' : 'r', stays = lead === 'l' ? 'r' : 'l';
    for (const [bone, from, to, most] of [['hand_' + lead, times.fours - .15 * plan.pace, times.fours, .03], ['hand_' + stays, times.fours - .15 * plan.pace, times.fours, .03], ['calf_' + stays, times.fours, times.kneel, .05], ['foot_' + lead, times.step + .05 * plan.pace, times.stand, .04]]) {
      const start = show(plan, from)[bone];
      for (let t = from; t <= to; t += .05) { const q = show(plan, t)[bone], far = Math.hypot(q.x - start.x, q.z - start.z); assert.ok(far < most, `${name}: ${bone} slides by ${far} m after ${t - plan.from} s`); }
    }
  }
});

// The faults: a jump between the fall and the way up or between that and the walk, and a frame that depends on the one before it.
test('the way up begins as the fall ends, ends as the walk begins, and reads the same in any order', () => {
  const far = (a, b) => Math.max(...Object.keys(a).filter(bone => a[bone].isVector3).map(bone => a[bone].distanceTo(b[bone])));
  for (const [name, plan] of Object.entries(plans)) {
    evaluateFall(skeleton, falls[name], falls[name].duration); human.root.updateMatrixWorld(true);
    assert.ok(far(places(human), show(plan, plan.from)) < .002, `${name}: jumps as the fall ends`);
    const { position, yaw } = plan.stand, end = show(plan, plan.duration);
    evaluateLocomotionPose(skeleton, planFootsteps({ skeleton, startPos: position, startYaw: yaw, targetPos: { x: position.x - 3 * Math.sin(yaw), z: position.z + 3 * Math.cos(yaw) }, ...name === 'uphill' && { ground: { height: (x, z) => slope * z } } }), 0); human.root.updateMatrixWorld(true);
    assert.ok(far(places(human), end) < .005, `${name}: stands ${far(places(human), end)} m off the first moment of a walk`);
    const t = plan.times.fours + .4, once = show(plan, t); show(plan, plan.duration);
    assert.equal(far(once, show(plan, t)), 0);
  }
  const rolls = Object.values(plans).find(plan => plan.times.over), { times, from } = rolls, phases = [from, times.start + .1, times.over + .1, times.fours + .1, times.step + .1, times.kneel + .1, times.stand + .1].map(t => sampleGetUp(rolls, t).phase);
  assert.deepEqual(phases, ['lies', 'rolls', 'rises', 'steps', 'kneels', 'pushes', 'stands']);
});

// The faults: somebody who gets up through the wall they fell against, and one who is slower when young.
// setPose() refuses an alarm or a blink that is no number, and a face that freezes at the start of a fall jumps.
test('the face can follow from the first step to the stand', () => {
  const plan = plans.back; let last;
  for (let t = 0; t <= plan.duration + .5; t += 1 / 30) {
    const told = sampleGetUp(plan, t), { alarm, blink } = told;
    human.setPose({ morphs: { blink: Math.max(blink, .4 * alarm) } });
    assert.ok(alarm >= 0 && alarm <= 1 && blink === 0, JSON.stringify(told));
    assert.equal(sampleFall(plan.before, Math.min(t, plan.from)).alarm >= alarm, true);
    if (last !== undefined) assert.ok(Math.abs(alarm - last) < .4, `the alarm jumps from ${last} to ${alarm} at ${t}`);
    last = alarm;
  }
  assert.equal(last, 0);
});

test('beside a wall one gets up clear of it, and older people take longer', () => {
  const wall = .9, beside = planGetUp({ skeleton, from: down([900, 0], { obstacles: readObstacles([{ from: { x: wall, z: -3 }, to: { x: wall, z: 14 } }]) }) });
  for (let t = beside.from; t <= beside.duration; t += 1 / 30) for (const [bone, q] of Object.entries(show(beside, t))) if (q.isVector3) assert.ok(q.x < wall + .01, `${bone} is ${q.x - wall} m in the wall after ${t - beside.from} s`);
  const [name, young] = Object.entries(plans).find(([, plan]) => plan.times.over), old = planGetUp({ skeleton, from: falls[name], age: 75 }), takes = plan => plan.times.stand - plan.times.start;
  assert.ok(takes(old) > 1.25 * takes(young));
  // The fault: a healthy adult who gets up as slowly as a patient. Over a side it takes as long as the middle half of the people measured, see docs/get-up.md.
  assert.ok(takes(young) > 3.8 && takes(young) < 5.2, `takes ${takes(young)} s at 35`);
  assert.ok(takes(old) > 5.5 && takes(old) < 7, `takes ${takes(old)} s at 75`);
});

// The fault: a pose that makes no sense in place of an error that says what is missing.
test('stairs, narrow rooms, people who stand, minors and wrong options are refused', () => {
  assert.throws(() => planGetUp({ skeleton, from: down([700, 300], { ground: stairs }) }), /level floor or a gentle slope/);
  human.setPose({ surfaceY: 0 }); human.root.updateMatrixWorld(true);
  assert.throws(() => planGetUp({ skeleton }), /lies on the floor/);
  for (const [wrong, says] of [[{ from: {} }, /planFall/], [{ side: 'up' }, /side/], [{ age: 9 }, /age/], [{ strength: 2 }, /strength/], [{ wait: -1 }, /wait/], [{ speed: 2 }, /option/]]) assert.throws(() => planGetUp({ skeleton, ...wrong }), says);
  const root = new Object3D(), bone = new Bone();
  Object.defineProperty(root, Symbol.for('parametric-human.stage'), { value: 'child' });
  root.add(bone);
  assert.throws(() => planGetUp({ skeleton: { bones: [bone] } }), /adult figures only.*child/);
  assert.throws(() => evaluateGetUp({ bones: [bone] }, plans.back, 3), /adult figures only.*child/);
});
