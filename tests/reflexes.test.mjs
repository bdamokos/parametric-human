import assert from 'node:assert/strict';
import test from 'node:test';
import { breathCloud, planReflex, REFLEXES, reflexFluids, sampleReflex, withReflex } from '../src/physiology/reflexes.mjs';
import { FACIAL_EXPRESSION_KEYS } from '../src/solvers/facial-expression.mjs';
import { planFluid, playFluidEvents, sampleFluid } from '../src/solvers/biofluids.mjs';

const mouth = { at: [0, 1.55, 0], direction: [0, -.1, 1] };

test('every reflex starts and ends at rest and moves without a jump', () => {
  for (const kind of Object.keys(REFLEXES)) for (const seed of [1, 2, 3]) {
    const plan = planReflex(kind, { seed, strength: 1, start: 2 });
    for (const t of [0, 2, plan.end, plan.end + 5]) assert.deepEqual(sampleReflex(plan, t).morphs, {}, kind);
    let last = null;
    for (let t = 2; t < plan.end; t += 1 / 240) {
      const { morphs, joints } = sampleReflex(plan, t), now = { ...morphs, spine: joints.spine.lean / 45, head: joints.head.pitch / 45 };
      for (const name in morphs) assert.ok((/^blink$/.test(name) || FACIAL_EXPRESSION_KEYS.includes(name) || name === 'expr_lip_pucker') && morphs[name] <= 1, name);
      if (last) for (const name of new Set([...Object.keys(now), ...Object.keys(last)])) assert.ok(Math.abs((now[name] ?? 0) - (last[name] ?? 0)) < .32, `${kind} ${name} at ${t}`);
      last = now;
    }
  }
});

test('air and sound come with the burst, in order', () => {
  const plan = planReflex('cough', { times: 3 }), told = [];
  playFluidEvents(plan, -1, plan.end, { onSound: e => told.push(e), onExertionBreath: e => told.push(e) });
  assert.equal(told.length, plan.events.length);
  assert.equal(told.filter(e => e.sound === 'cough').length, 3);
  assert.deepEqual(told.map(e => e.t), told.map(e => e.t).sort((a, b) => a - b));
  for (const { t } of plan.bursts) assert.ok(sampleReflex(plan, t + .04).flow > .4 && sampleReflex(plan, t - .05).flow < .1);
  assert.ok(planReflex('flatulence').events.some(e => e.kind === 'gas' && e.volume > 0));
});

test('a sneeze carries its small drops along and lets the large ones fall', () => {
  const plan = planReflex('sneeze', { strength: 1 }), [fine, coarse] = reflexFluids(plan, { mouth }).map(planFluid), [{ t }] = plan.bursts, drops = sampleFluid(fine, t + .5).drops;
  const sorted = [...drops].sort((a, b) => a.diameter - b.diameter), fall = list => list.reduce((sum, d) => sum + 1.55 - d.point[1], 0) / list.length, third = drops.length / 3 | 0;
  assert.ok(fall(sorted.slice(-third)) > fall(sorted.slice(0, third)) + .02);
  // In half a second the cloud has come between 0.3 and 1.5 m.
  const front = drops.map(d => d.point[2]).sort((a, b) => a - b)[Math.floor(.9 * drops.length)];
  assert.ok(front > .3 && front < 1.5, String(front));
  assert.ok(sampleFluid(coarse, t + .1).drops.length > 20);
  const cloud = breathCloud({ ...mouth, speed: 14, opening: .016 });
  assert.ok(Math.hypot(...cloud([0, 1.55, .1], .1)) > Math.hypot(...cloud([0, 1.55, .3], .1)) && Math.hypot(...cloud([0, 1.55, -.1], .1)) === 0);
});

test('reflexes without liquid ask for none, and a pose keeps what it had', () => {
  assert.deepEqual(reflexFluids(planReflex('belch')), []);
  assert.throws(() => reflexFluids(planReflex('spit')), /mouth/);
  assert.throws(() => planReflex('hiccup'), /not one of spit/);
  const pose = { morphs: { blink: .2 }, joints: { spine: { lean: 5, twist: 3 } } }, before = structuredClone(pose), plan = planReflex('sneeze'), out = withReflex(pose, plan, plan.bursts[0].t + .05);
  assert.deepEqual(pose, before);
  assert.ok(out.joints.spine.lean > 10 && out.joints.spine.twist === 3 && out.morphs.blink > .9);
});
