import test from 'node:test';
import assert from 'node:assert/strict';
import { assembleHuman } from 'parametric-human';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { planFall } from 'parametric-human/solvers/fall';
import { evaluateGetUp, planGetUp, sampleGetUp } from 'parametric-human/solvers/get-up';
import { planBalanceRecovery } from 'parametric-human/solvers/recovery';
import { places } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human;
const down = (x, z, slope = 0) => {
  human.setPose({ surfaceY: 0 }); human.root.updateMatrixWorld(true);
  const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3, ...slope && { ground: { height: (x, z) => slope * z } } });
  try { planBalanceRecovery({ skeleton, route, events: [{ type: 'push', at: 2.3, force: { x, z } }] }); } catch (error) { if (error.fall) return planFall({ skeleton, fall: error.fall }); throw error; }
  assert.fail('somebody caught it');
};
const show = (plan, t) => { evaluateGetUp(skeleton, plan, t); human.root.updateMatrixWorld(true); return places(human); };
const back = down(-150, -850), plans = { level: planGetUp({ skeleton, from: back, way: 'crouch' }), uphill: planGetUp({ skeleton, from: down(-150, -850, .08), way: 'crouch' }) };

// The faults: a foot that slides under the crouch, a hand that slides while the trunk leans on it, a limb that jumps or goes through the floor, and a stand that is not where the walk begins.
test('from the back one sits up, crouches and stands on feet that stay where they were put', () => {
  for (const [name, plan] of Object.entries(plans)) {
    const { times } = plan, floor = z => name === 'uphill' ? .08 * z : 0; let last;
    for (let t = plan.from - .05; t <= plan.duration; t += 1 / 60) {
      const now = show(plan, t);
      for (const [bone, q] of Object.entries(now)) if (q.isVector3) {
        assert.ok(q.y - floor(q.z) > -.05, `${name}: ${bone} is ${floor(q.z) - q.y} m in the floor after ${t - plan.from} s`);
        if (last) assert.ok(q.distanceTo(last[bone]) * 60 < 5, `${name}: ${bone} goes at ${q.distanceTo(last[bone]) * 60} m/s after ${t - plan.from} s`);
      }
      last = now;
    }
    const sits = show(plan, times.sit), props = sits.hand_l.y - floor(sits.hand_l.z) < sits.hand_r.y - floor(sits.hand_r.z) ? 'hand_l' : 'hand_r';
    for (const [bone, to] of [['foot_l', times.stand], ['foot_r', times.stand], [props, times.sit + .22 * (times.crouch - times.sit)]]) for (let t = times.sit; t <= to; t += .05) {
      const q = show(plan, t)[bone], far = Math.hypot(q.x - sits[bone].x, q.z - sits[bone].z); assert.ok(far < .04, `${name}: ${bone} slides by ${far} m after ${t - plan.from} s`);
    }
    const { position, yaw } = plan.stand, end = show(plan, plan.duration);
    evaluateLocomotionPose(skeleton, planFootsteps({ skeleton, startPos: position, startYaw: yaw, targetPos: { x: position.x - 3 * Math.sin(yaw), z: position.z + 3 * Math.cos(yaw) }, ...name === 'uphill' && { ground: { height: (x, z) => .08 * z } } }), 0); human.root.updateMatrixWorld(true);
    for (const [bone, q] of Object.entries(places(human))) if (q.isVector3) assert.ok(q.distanceTo(end[bone]) < .005, `${name}: ${bone} stands ${q.distanceTo(end[bone])} m off the first moment of a walk`);
  }
  const { times, from } = plans.level;
  assert.deepEqual([from, times.start + .1, times.sit + .1, times.crouch + .1, times.stand + .1].map(t => sampleGetUp(plans.level, t).phase), ['lies', 'sits up', 'crouches', 'rises', 'stands']);
  // The fault: somebody who springs up faster than the young people who were measured, see docs/get-up.md.
  assert.ok(times.stand - times.start > 3.8, `takes ${times.stand - times.start} s`);
});

// The fault: somebody frail, or shaken by a hard fall, who springs up out of a crouch, and one who does it from the front.
test('the crouch is for the fit who lie on the back', () => {
  const way = options => planGetUp({ skeleton, from: back, ...options }).times.sit ? 'crouch' : 'knees';
  assert.equal(way({}), 'crouch');
  assert.equal(way({ way: 'knees' }), 'knees');
  assert.equal(way({ strength: .2 }), 'knees');
  assert.equal(way({ from: { ...back, touches: [...back.touches, { part: 'head', at: back.until.at, speed: 4 }] } }), 'knees');
  assert.throws(() => planGetUp({ skeleton, from: down(0, 800), way: 'crouch' }), /on the back/);
  assert.throws(() => planGetUp({ skeleton, from: back, way: 'jump' }), /crouch.*knees/);
});
