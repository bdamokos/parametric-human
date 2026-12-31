import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateBalanceRecovery, planBalanceRecovery, sampleBalanceRecovery } from 'parametric-human/solvers/recovery';
import { readObstacles } from 'parametric-human/solvers/obstacles';
import { near, readRoom } from '../src/solvers/recovery-room.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human;
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 9 }, seed: 3 });
const plan = (event, ...obstacles) => planBalanceRecovery({ skeleton, route, events: [{ at: 2.4, ...event }], obstacles: readObstacles(obstacles) });
const pose = (p, t) => { evaluateBalanceRecovery(skeleton, p, t); human.root.updateMatrixWorld(true); };
const at = name => human.bones[name].getWorldPosition(new Vector3());
const along = (x, more) => ({ from: { x, z: 0 }, to: { x, z: 9 }, ...more });
const parts = ['l', 'r'].flatMap(s => ['ball_', 'foot_', 'calf_', 'thigh_', 'lowerarm_', 'hand_', 'middle_03_'].map(name => name + s)).concat('head', 'spine_03', 'pelvis');

test('nobody who falls towards a wall goes into it with a foot, a hand or the head', () => {
  for (const x of [.55, .75, 1]) for (const force of [120, 200]) {
    const wall = along(x), room = readRoom([wall]), p = plan({ type: 'push', force: { x: force } }, wall);
    for (let t = 2.3; t < 5; t += 1 / 30) {
      pose(p, t);
      const hip = at('pelvis');
      for (const name of parts) { const q = at(name), { gap } = near(room[0], [q.x, q.z], [hip.x, hip.z]); assert.ok(gap > .005, `${name} is ${gap} from a wall at ${x} m, ${(t - 2.4).toFixed(2)} s after ${force} N`); }
    }
  }
});

// The palm can turn on a wall, but stays where it is.
test('a hand that has found the wall or a rail stays on its place until it lets go', () => {
  for (const [event, thing, way] of [[{ type: 'push', force: { x: 200 } }, along(.75), 'pushes'], [{ type: 'push', force: { x: 200 } }, along(.6, { rail: true }), 'holds'], [{ type: 'slip' }, along(.4, { rail: true }), 'holds']]) {
    const p = plan(event, thing), [hold] = p.hands;
    assert.ok(hold, `${way}: nothing is taken`);
    assert.equal(hold.way, way);
    assert.ok(hold.touch - 2.4 > .2 && hold.touch - 2.4 < .7, 'touches after ' + (hold.touch - 2.4));
    let from;
    for (let t = hold.touch + .02; t < hold.leave; t += 1 / 60) { pose(p, t); const palm = at('hand_' + hold.side[0]); if (way === 'pushes') palm.lerp(at('middle_01_' + hold.side[0]), .55); from ??= palm; assert.ok(palm.distanceTo(from) < .025, `${way}: the hand slides by ${palm.distanceTo(from)}`); }
    // Nobody hangs on for longer than the fright lasts.
    assert.ok(hold.leave - hold.touch < 2, `${way}: holds on for ${hold.leave - hold.touch} s`);
  }
});

test('with a rail to hold a shove moves the walker less than without', () => {
  const far = p => { let most = 0; for (let t = 2.4; t < 5; t += .05) most = Math.max(most, Math.abs(sampleBalanceRecovery(p, t).away.x)); return most; }, event = { type: 'push', force: { x: 200 } };
  const [free, held] = [far(plan(event)), far(plan(event, along(.6, { rail: true })))];
  assert.ok(held < .8 * free, `${held} against ${free}`);
});

test('obstacles far away change nothing, and a wrong one is refused', () => {
  const event = { type: 'push', force: { x: 150 } }, [free, far] = [plan(event), plan(event, along(4), { x: -3, z: 4, radius: .3 })];
  for (let t = 2.4; t < 5; t += .1) assert.deepEqual(sampleBalanceRecovery(far, t), sampleBalanceRecovery(free, t));
  for (const wrong of [{ x: 1 }, { from: { x: 0, z: 0 }, to: { x: 0, z: 0 } }, { x: 0, z: 1, radius: .2, rail: true }, { from: { x: 1, z: 0 }, to: { x: 1, z: 3 }, hight: 1 }]) assert.throws(() => plan(event, wrong), /Expected/);
  // The fault: a walker who strides on through a wall or a table.
  for (const across of [{ from: { x: -1, z: 4 }, to: { x: 1, z: 4 } }, { x: .1, z: 4, size: [1, .6] }]) assert.throws(() => plan(event, across), /route clear of the obstacles.*z (3\.[6-9]|4)/);
  // A bare list says what to import.
  assert.throws(() => planBalanceRecovery({ skeleton, route, events: [{ at: 2.4, ...event }], obstacles: [along(4)] }), /readObstacles.*parametric-human\/solvers\/obstacles/);
});
