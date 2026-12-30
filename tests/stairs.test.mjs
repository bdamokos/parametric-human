import assert from 'node:assert/strict';
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { evaluateLocomotionPose, groundSlope, groundStairs, planFootsteps } from 'parametric-human/solvers';
import { soleGap } from './support/soles.mjs';

const folder = process.env.HUMAN_BASES, needs = { skip: !folder && 'set HUMAN_BASES' };
const route = (human, ground, z, seed) => planFootsteps({ skeleton: human.skeleton, targetPos: { x: 0, z }, ground, seed, armSwing: false });

for (const family of ['female', 'male']) {
  // A long approach used to throw the first thigh almost horizontal, then
  // drop the knee back into the regular climbing rhythm before footfall.
  test(family + ' steps onto the first tread without a high knee or a rush upwards', needs, async t => {
    const human = assembleHuman(await loadHuman(join(folder, family + '_base.glb')), { wardrobe: ['oxford_shoes'] });
    t.after(() => human.dispose());
    for (const [rise, run] of [[.10, .35], [.16, .30], [.20, .26]]) {
      const plan = route(human, groundStairs({ rise, run, start: 1.6, count: 6 }), 4.4, 0);
      const flight = plan.steps.filter(step => step.ledge > .06);
      const peaks = [];
      let fastest = 0;
      for (const step of flight.slice(0, 3)) {
        let peak = 0, last;
        for (let time = step.lift; time < step.land; time += 1 / 60) {
          const { hip, knee } = evaluateLocomotionPose(human.skeleton, plan, time).feet[step.side];
          peak = Math.max(peak, Math.atan2(Math.hypot(knee.x - hip.x, knee.z - hip.z), hip.y - knee.y) * 180 / Math.PI);
          if (last && step === flight[0]) fastest = Math.max(fastest, 60 * (knee.y - last.y));
          last = knee;
        }
        peaks.push(peak);
      }
      assert.ok(peaks[0] < Math.max(peaks[1], peaks[2]) + 12, `thigh angles on a ${rise} m rise were ${peaks.join(', ')} degrees`);
      assert.ok(fastest < 2.5, `knee rises at ${fastest} m/s on a ${rise} m rise`);
    }
  });

  // Include all sole points, even when the tread above a toe or heel stands
  // far above it. Discarding deep samples would hide a foot inside a riser.
  test(family + ' toes and heels clear the risers and the ends of ramps', needs, async () => {
    const base = await loadHuman(join(folder, family + '_base.glb'));
    for (const build of ['lean', undefined, 'broad']) {
      const human = assembleHuman(base, { build, wardrobe: ['oxford_shoes'] });
      try {
        for (const sign of [-1, 1]) for (const stairs of [true, false]) {
          const ground = stairs ? groundStairs({ rise: sign * .17, run: .29, count: 5 }) : groundSlope({ pitch: sign * 10, start: .6, length: 2.5 });
          const plan = route(human, ground, 4, 2);
          for (let time = 0; time < plan.duration; time += 1 / 60) {
            const { feet } = evaluateLocomotionPose(human.skeleton, plan, time);
            for (const side of ['left', 'right']) {
              const gap = soleGap(human, side, feet[side], plan.ground);
              assert.ok(gap > -.002, `${build ?? 'average'} ${side} shoe ${-1000 * gap} mm inside ${stairs ? 'stairs' : 'ramp'} at ${time} s`);
            }
          }
        }
      } finally { human.dispose(); }
    }
  });
}
