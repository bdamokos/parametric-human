// Everyday postures and gestures under the check of continuity.test.mjs. They
// lie on the skin and the clothes of a real figure, so they need the bases.
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { createIdleLife } from 'parametric-human/solvers';
import { planFixture } from 'parametric-human/solvers/fixtures';
import { PHYSIO_GESTURES, planGesture } from 'parametric-human/solvers/gestures-physio';
import { daily, posing, smooth, touching } from './support/continuity.mjs';

const folder = process.env.HUMAN_BASES, options = { skip: !folder && 'set HUMAN_BASES to the folder with the GLB files' };
const wardrobe = ['oxford_shirt', 'chinos', 'court_sneaker'];
async function dressed(run, sex = 'female') {
  const human = assembleHuman(await loadHuman(join(folder, sex + '_base.glb')), { wardrobe });
  try { await run(human, posing(human)); } finally { human.dispose(); }
}

test('yawns, coughs, sneezes and stretches are continuous', options, () => dressed((human, posed) => {
  for (const kind of PHYSIO_GESTURES) {
    const plan = planGesture(human, { kind, pose: { surfaceY: 0 } });
    // The head and the arm of a sneeze are quicker than daily movements.
    smooth(kind, posed(t => human.setPose(plan.pose(t))), { to: plan.duration, step: 1 / 20, ...touching, fastest: 5 });
  }
}));

test('idle life at a fixture is continuous', options, () => dressed((human, posed) => {
  const life = createIdleLife({ seed: 2 });
  for (const fixture of ['toilet', 'basin']) {
    const { pose } = planFixture(human, { fixture });
    smooth(fixture, posed(t => human.setPose(life.sample(t, { pose }).pose)), { to: 2, step: 1 / 10, ...daily });
  }
}));
