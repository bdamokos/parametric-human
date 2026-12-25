import assert from 'node:assert/strict';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { createHairPhysics } from 'parametric-human/solvers';
import { shrugging, turning } from '../support/hair-moves.mjs';
import { syntheticHuman } from '../support/synthetic.mjs';
import { slowness, spent } from '../support/work.mjs';

test('a step stays within the frame budget', () => {
  const human = assembleHuman(syntheticHuman(), { hair: 'long' }), physics = createHairPhysics(human);
  const poses = [...turning(2)];
  const time = () => {
    const start = spent();
    for (const [, pose] of poses) human.setPose(pose);
    const posing = spent() - start;
    for (const [dt, pose] of poses) {
      human.setPose(pose);
      physics.step(dt || 1 / 60);
    }
    return (spent() - start - 2 * posing) / poses.length;
  };
  time();
  const cost = Math.min(...[1, 2, 3].map(() => time() / slowness()));
  assert.ok(cost < 1, cost.toFixed(3) + ' ms a step');
  physics.dispose();
  human.dispose();
});

test('a step with every worn collider stays within the frame budget', () => {
  const human = assembleHuman(syntheticHuman(), {
    hair: 'long', wardrobe: ['hoodie'],
    accessories: ['backpack', 'knit_scarf', 'headphones_everyday', { id: 'cochlear_implant', socket: 'ear_r' }],
  });
  const physics = createHairPhysics(human), poses = [...shrugging(2)];
  assert.ok(physics.colliders.filter(c => c.kind).length > 6 && physics.surface.wraps);
  const time = () => {
    let elapsed = 0;
    for (const [dt, pose] of poses) {
      human.setPose(pose);
      const start = spent();
      physics.step(dt);
      elapsed += spent() - start;
    }
    return elapsed / poses.length;
  };
  time();
  // The quickest of a few runs, so that a busy machine does not fail the budget.
  let cost = Infinity;
  for (let run = 0; run < 8 && cost >= 1; run++) cost = Math.min(cost, time() / slowness());
  console.log('Dressed hair', cost.toFixed(3), 'ms/step');
  assert.ok(cost < 1, cost.toFixed(3) + ' ms a step');
  physics.dispose();
  human.dispose();
});
