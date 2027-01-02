import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { Vector3 } from 'three';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, planFootsteps } from 'parametric-human/solvers';
import { syntheticHuman } from './support/synthetic.mjs';

// Fault: a knee jerked when its foot lifted. At every lift from the third step on it went
// from 1.8 to 2.65 m/s within three milliseconds: the swing began with a fixed rate of
// flexion instead of the rate the knee had on the ground. A knee of a walking person is
// continuous in speed: a push-off starts a swing, it does not kick it.
// Measured as speed over three milliseconds on either side of the event.
const SMOOTH = .3;

for (const [name, walker] of Object.entries({
  'stand-in': () => assembleHuman(syntheticHuman(), { level: 'crowd' }),
  ...process.env.HUMAN_BASES && Object.fromEntries(['female', 'male'].map(sex => [sex, async () =>
    assembleHuman(await loadHuman(join(process.env.HUMAN_BASES, sex + '_base.glb')), { level: 'live' })])),
})) test(`a knee does not jump in speed at a lift or landing of a walk: ${name}`, async t => {
  const human = await walker(), { skeleton, bones } = human;
  try {
    const plan = planFootsteps({ skeleton, targetPos: { x: 0, z: 6 } });
    const cache = new Map();
    const knees = time => {
      const key = Math.round(time * 1e6);
      if (!cache.has(key)) {
        evaluateLocomotionPose(skeleton, plan, key / 1e6);
        cache.set(key, ['l', 'r'].map(s => bones['calf_' + s].getWorldPosition(new Vector3())));
      }
      return cache.get(key);
    };
    const speed = (time, span, side) => knees(time + span)[side].clone().sub(knees(time)[side]).divideScalar(span);
    const jumps = steps => steps.map(([i, step, event]) => {
      const side = step.side === 'left' ? 0 : 1, before = speed(step[event] - .004, .003, side), after = speed(step[event] + .001, .003, side);
      return `step ${i + 1} ${step.side} ${event}s at ${step[event].toFixed(3)} s: its knee changes speed by ${after.clone().sub(before).length().toFixed(2)} m/s, from ${before.length().toFixed(2)} to ${after.length().toFixed(2)} m/s`;
    }).filter(fault => +fault.match(/by ([\d.]+)/)[1] >= SMOOTH);
    await t.test('at every lift from the third step on', () => assert.deepEqual(jumps(plan.steps.flatMap((step, i) => i > 1 ? [[i, step, 'lift']] : [])), []));
    // Open: before its first lift that leg bends only to 15 or 23 degrees, because the first
    // step raises its heel 26 degrees where a later one raises 61. Its knee changes speed by
    // 0.8 to 1.2 m/s there.
    await t.test('at the first lift of the second foot', { todo: 'that leg hardly bends on the ground before its first lift' }, () => assert.deepEqual(jumps([[1, plan.steps[1], 'lift']]), []));
    await t.test('at every landing', () => assert.deepEqual(jumps(plan.steps.map((step, i) => [i, step, 'land'])), []));
  } finally { human.dispose(); }
});
