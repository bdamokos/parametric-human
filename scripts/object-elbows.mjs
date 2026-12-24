// Run with node --test scripts/object-elbows.mjs and HUMAN_BASES set.
// This dense check samples every millisecond. Routine contact tests use
// short intervals on the same poses to keep their per-figure cost low.
import { join } from 'node:path';
import test from 'node:test';
import { assembleHuman } from 'parametric-human';
import { loadHuman } from 'parametric-human/node';
import { OBJECTS } from 'parametric-human/props/objects';
import { diningObject } from 'parametric-human/props/dining';
import { planDining, planManipulation } from 'parametric-human/solvers';
import { checkElbows } from '../tests/support/arm-speed.mjs';

const dining = { fork: 'seated', spoon: 'seated', cut: 'seated', snack: 'standing',
  mug: 'seated', glass: 'seated', bottle: 'walking', takeaway: 'walking' };
const examples = [
  ...Object.keys(OBJECTS).map(name => ({ name })),
  ...Object.entries(dining).map(([name, mode]) => ({ name, mode })),
];
for (const { name, mode } of examples) {
  test(`${mode ?? 'standing'} ${name} has a continuous elbow path`, async t => {
    const hand = ['key', 'jam', 'glass', 'switch', 'tumbler', 'snack'].includes(name) ? 'left' : 'right';
    const male = ['key', 'jam', 'glass', 'cut', 'fork', 'spoon', 'mug'].includes(name);
    const base = await loadHuman(join(process.env.HUMAN_BASES, male ? 'male_base.glb' : 'female_base.glb'));
    const human = assembleHuman(base, {
      build: male ? 'athletic' : 'lean', level: { name: 'crowd', body: 'full' }, wardrobe: ['long_sleeve', 'trousers'],
    });
    t.after(() => human.dispose());
    const plan = mode ? planDining(human, diningObject(name, hand), { mode, hand })
      : planManipulation(human, OBJECTS[name], { hand });
    const { speed, acceleration } = checkElbows(human, plan);
    t.diagnostic(`Peak ${speed.toFixed(2)} m/s and ${acceleration.toFixed(2)} m/s²`);
  });
}
