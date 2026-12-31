import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { planFootsteps } from 'parametric-human/solvers';
import { evaluateBalanceRecovery, planBalanceRecovery, sampleBalanceRecovery } from 'parametric-human/solvers/recovery';
import { places, smooth } from './support/continuity.mjs';
import { syntheticHuman } from './support/synthetic.mjs';

const human = assembleHuman(syntheticHuman()), { skeleton } = human, sides = ['left', 'right'];
const at = name => human.bones[name].getWorldPosition(new Vector3());
const route = planFootsteps({ skeleton, targetPos: { x: 0, z: 18 }, gait: 'auto', speed: 3.2 });
const frights = { trip: { type: 'trip' }, slip: { type: 'slip' }, aside: { type: 'push', force: { x: 150 } }, back: { type: 'push', force: { z: -150 } }, ahead: { type: 'push', force: { z: 150 } } };
const plan = (event, t) => planBalanceRecovery({ skeleton, route, events: [{ ...event, at: t }] });

// The faults: a runner who hangs in the air while the clock of the run waits, a foot that races through the air at 15 m/s
// (the run itself has 7.5), hips that sink to the knees, and a shoe that slides or goes into the floor.
test('somebody who runs catches a trip, a slip and a shove, and runs on', () => {
  for (const [name, event] of Object.entries(frights)) for (const t of [3.6, 3.7, 3.8]) {
    const p = plan(event, t), said = `${name} at ${t}: `, from = p.events[0].at, slips = name === 'slip' && p.events[0].side, last = {}, flat = {};
    let hangs = 0, least = Infinity;
    for (let s = from; s < from + 2; s += 1 / 60) {
      const { feet, planted, pelvis } = evaluateBalanceRecovery(skeleton, p, s); human.root.updateMatrixWorld(true);
      hangs = planted.left || planted.right ? 0 : hangs + 1 / 60;
      assert.ok(hangs < .2, said + `both feet are in the air for ${hangs.toFixed(2)} s after ${(s - from).toFixed(2)} s`);
      least = Math.min(least, pelvis.y);
      for (const side of sides) {
        const ball = at('ball_' + side[0]), ankle = at('foot_' + side[0]), firm = planted[side] && Math.abs(feet[side].pitch) < .01;
        assert.ok(ball.y > -.002, said + `the ${side} foot is ${-ball.y} m in the floor`);
        if (last[side]) assert.ok(ankle.distanceTo(last[side]) * 60 < 13, said + `the ${side} foot goes at ${ankle.distanceTo(last[side]) * 60} m/s after ${(s - from).toFixed(2)} s`);
        if (firm && flat[side] && side !== slips) assert.ok(ball.distanceTo(flat[side]) < .002, said + `the ${side} shoe slides`);
        last[side] = ankle; flat[side] = firm ? ball : null;
      }
    }
    assert.ok(least > .7 * route.legLength, said + `the hips sink to ${least} m`);
    assert.ok(sampleBalanceRecovery(p, from + 2).alarm < .3, said + 'the balance is not back after two seconds');
  }
});

test('a stumble in a run is the same at any time in any order, and nothing jumps', () => {
  for (const event of [frights.trip, frights.aside]) {
    const p = plan(event, 3.7);
    smooth(event.type + ' in a run', t => { evaluateBalanceRecovery(skeleton, p, t); human.root.updateMatrixWorld(true); return places(human); }, { from: 3.6, to: 5.2, step: 1 / 30, jump: 2e-3 });
  }
});

test('planning over a run leaves the figure as it was, and nobody waits in one', () => {
  const pose = () => skeleton.bones.flatMap(b => [...b.position.toArray(), ...b.quaternion.toArray()]);
  human.setPose({}); const before = pose();
  plan(frights.trip, 3.7);
  assert.deepEqual(pose(), before);
  assert.throws(() => plan({ type: 'wait' }, 3.7), RangeError);
});
